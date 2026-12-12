import { Router, type Request, type RequestHandler } from 'express';
import { z } from 'zod';
import type { MedTraceDb } from '../db';
import type { AppConfig } from '../config';
import type { AuthUser, Language } from '../types';
import { assertPatientAccess, getPatientScope, resolvePatientId, scopeClause } from '../access';
import { asyncRoute, requireRole, requireWrite, validateBody } from '../middleware';
import { ROLE_DEFINITIONS } from '../roles';
import { getAnalyticsOverview, getAnalyticsTrends } from '../analytics';
import { AI_PIPELINE_STAGES, AI_TOOLS, getAiStatus, runAiChat } from '../ai';
import { getOcrStatus } from '../ocr';
import { getSmsStatus } from '../sms';
import { buildReportData, csvReport, pdfReport, recordReport, type ReportFormat, type ReportType } from '../reports';
import { logAudit, notifyRoles, type Row } from '../services';
import { tableNames } from '../db';
import { createError, id, jsonParse, jsonString, nowIso, paginate, pairKey, slugify, transaction } from '../utils';

const ruleCandidateSchema = z.object({
  ingredientA: z.string().trim().min(2).max(100),
  ingredientB: z.string().trim().min(2).max(100),
  proposedSeverity: z.enum(['high', 'moderate', 'caution', 'review']),
  rationale: z.string().trim().min(8).max(1000),
  evidenceSource: z.string().trim().min(2).max(200),
  referenceUrl: z.string().max(400).optional(),
});
const reviewSchema = z.object({ reviewNote: z.string().trim().min(3).max(500) });
const roleSchema = z.object({ role: z.enum(['patient', 'caregiver', 'clinical_reviewer', 'admin']) });
const activeSchema = z.object({ active: z.boolean() });
const conversationSchema = z.object({
  language: z.enum(['en', 'hi', 'mr']).optional(),
  title: z.string().trim().min(2).max(120).optional(),
  patientId: z.string().optional(),
});
const chatSchema = z.object({
  conversationId: z.string().optional(),
  message: z.string().trim().min(1).max(1000),
  language: z.enum(['en', 'hi', 'mr']).optional(),
  patientId: z.string().optional(),
});

function routeParam(req: Request, key = 'id'): string {
  const value = req.params[key];
  return Array.isArray(value) ? String(value[0] || '') : String(value || '');
}

function queryString(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function messagePayload(row: Row) {
  return {
    ...row,
    safety_flags: jsonParse(row.safety_flags, []),
    sources: jsonParse(row.sources, []),
    pipeline: jsonParse(row.pipeline, []),
  };
}

function reportType(value: unknown): ReportType {
  const allowed: ReportType[] = ['medications', 'interactions', 'adherence', 'reconciliation', 'symptoms', 'audit'];
  const type = queryString(value) as ReportType;
  if (!allowed.includes(type)) throw createError(400, 'Choose a valid report type.');
  return type;
}

function reportFormat(value: unknown): ReportFormat {
  const format = (queryString(value) || 'csv') as ReportFormat;
  if (!['csv', 'pdf'].includes(format)) throw createError(400, 'Choose csv or pdf format.');
  return format;
}

async function streamReport(db: MedTraceDb, cfg: AppConfig, user: AuthUser, res: Parameters<RequestHandler>[1], type: ReportType, format: ReportFormat, patientId?: string) {
  const data = buildReportData(db, cfg, user, type, patientId || undefined);
  recordReport(db, user, data, type, format);
  const filename = `medtrace-${type}-${new Date().toISOString().slice(0, 10)}.${format}`;
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  if (format === 'csv') {
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    return res.send(csvReport(data));
  }
  const buffer = await pdfReport(data);
  res.setHeader('Content-Type', 'application/pdf');
  return res.send(buffer);
}

export function knowledgeRoutes(db: MedTraceDb, cfg: AppConfig, limiters: { ai: RequestHandler }): Router {
  const router = Router();

  router.get('/evidence/stats', (_req, res) => {
    const byTier = db.prepare('SELECT tier,COUNT(*) AS count FROM evidence_sources GROUP BY tier').all();
    const byType = db.prepare('SELECT source_type,COUNT(*) AS count FROM evidence_sources GROUP BY source_type').all();
    res.json({
      total: Number((db.prepare('SELECT COUNT(*) AS c FROM evidence_sources').get() as { c: number }).c),
      byTier, byType,
      tier1Rules: Number((db.prepare("SELECT COUNT(*) AS c FROM interaction_rules WHERE status='approved'").get() as { c: number }).c),
      tier2Pairs: Number((db.prepare('SELECT COUNT(*) AS c FROM interaction_pairs').get() as { c: number }).c),
      honestNote: 'Tier 2 records are external-reference demonstration data and are never presented as approved MedTrace rules.',
    });
  });

  router.get('/evidence/:id', (req, res) => {
    const row = db.prepare('SELECT * FROM evidence_sources WHERE id = ?').get(routeParam(req));
    if (!row) throw createError(404, 'Evidence source not found.');
    res.json({ item: row });
  });

  router.get('/evidence', (req, res) => {
    const q = queryString(req.query.q).trim();
    const tier = queryString(req.query.tier).trim();
    const sourceType = queryString(req.query.type).trim();
    const where = ['1=1'];
    const params: any[] = [];
    if (q) { where.push('(title LIKE ? OR description LIKE ? OR provenance LIKE ?)'); params.push(`%${q}%`, `%${q}%`, `%${q}%`); }
    if (tier) { where.push('tier = ?'); params.push(tier); }
    if (sourceType) { where.push('source_type = ?'); params.push(sourceType); }
    const { page, limit, offset } = paginate(req.query.page, req.query.limit, 30);
    const clause = where.join(' AND ');
    const total = Number((db.prepare(`SELECT COUNT(*) AS c FROM evidence_sources WHERE ${clause}`).get(...params) as { c: number }).c);
    const items = db.prepare(`SELECT * FROM evidence_sources WHERE ${clause} ORDER BY tier,title LIMIT ? OFFSET ?`).all(...params, limit, offset);
    res.json({ items, total, page, limit, pages: Math.ceil(total / limit) });
  });

  router.get('/rules', (req, res) => {
    const status = queryString(req.query.status) || 'approved';
    const items = db.prepare('SELECT * FROM interaction_rules WHERE status = ? ORDER BY severity,pair_key').all(status);
    res.json({ items, note: 'Prototype-only local approval. These rules are not clinically validated.' });
  });

  router.get('/rule-candidates', (req, res) => {
    const status = queryString(req.query.status);
    const where = status ? 'WHERE c.status = ?' : '';
    const items = status
      ? db.prepare(`SELECT c.*,u.name AS submitter_name FROM rule_candidates c LEFT JOIN users u ON u.id=c.submitted_by ${where} ORDER BY c.created_at DESC`).all(status)
      : db.prepare(`SELECT c.*,u.name AS submitter_name FROM rule_candidates c LEFT JOIN users u ON u.id=c.submitted_by ORDER BY c.created_at DESC`).all();
    res.json({ items, safetyNote: 'Pending candidates are excluded from deterministic screening.' });
  });

  router.post('/rule-candidates', requireRole('admin', 'clinical_reviewer'), requireWrite(), validateBody(ruleCandidateSchema), asyncRoute((req, res) => {
    const user = req.user as AuthUser;
    const body = req.body as z.infer<typeof ruleCandidateSchema>;
    const candidateId = id('rulecand');
    db.prepare(`INSERT INTO rule_candidates (id,ingredient_a,ingredient_b,proposed_severity,rationale,evidence_source,reference_url,status,submitted_by,created_at) VALUES (?,?,?,?,?,?,?,'pending',?,?)`)
      .run(candidateId, body.ingredientA.toLowerCase(), body.ingredientB.toLowerCase(), body.proposedSeverity, body.rationale, body.evidenceSource, body.referenceUrl || null, user.id, nowIso());
    logAudit(db, user, 'rule.candidate_submitted', 'rule_candidates', candidateId, body, req.ip);
    notifyRoles(db, ['admin', 'clinical_reviewer'], { title: 'DDI rule candidate submitted', body: 'A pending rule candidate is ready for evidence review.', type: 'rules', severity: 'warning', actionUrl: '/app/rules' });
    res.status(201).json({ candidate: db.prepare('SELECT * FROM rule_candidates WHERE id = ?').get(candidateId) });
  }));

  router.post('/rule-candidates/:id/approve', requireRole('admin', 'clinical_reviewer'), requireWrite(), validateBody(reviewSchema.partial()), asyncRoute((req, res) => {
    const user = req.user as AuthUser;
    const candidate = db.prepare('SELECT * FROM rule_candidates WHERE id = ?').get(routeParam(req)) as Row | undefined;
    if (!candidate) throw createError(404, 'Candidate not found.');
    if (candidate.status !== 'pending') throw createError(409, 'Only pending candidates can be approved.');
    const key = pairKey(candidate.ingredient_a, candidate.ingredient_b);
    if (db.prepare("SELECT id FROM interaction_rules WHERE pair_key = ? AND status = 'approved'").get(key)) throw createError(409, 'An approved rule already exists for this ingredient pair.');
    const ruleId = `rule-${slugify(key)}`;
    const note = (req.body as z.infer<typeof reviewSchema>).reviewNote || 'Locally approved after prototype review.';
    transaction(db, () => {
      db.prepare(`INSERT INTO interaction_rules (id,ingredient_a,ingredient_b,pair_key,severity,description,evidence_source,reference_url,status,version,approved_by,approved_at,clinical_approval_note,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,'approved',1,?,?,?,?,?)`)
        .run(ruleId, candidate.ingredient_a, candidate.ingredient_b, key, candidate.proposed_severity, candidate.rationale, candidate.evidence_source, candidate.reference_url, user.id, nowIso(), 'Locally approved in prototype only; not clinically validated.', nowIso(), nowIso());
      db.prepare(`INSERT INTO rule_versions (id,rule_id,version,change_summary,snapshot_json,changed_by,created_at) VALUES (?,?,1,?,?,?,?)`)
        .run(id('rulever'), ruleId, `Approved from candidate ${candidate.id}`, jsonString(candidate), user.id, nowIso());
      db.prepare(`INSERT INTO evidence_sources (id,title,tier,source_type,description,reference_url,dataset_version,provenance,created_at) VALUES (?,?,?,?,?,?,?,?,?)`)
        .run(id('evi'), `Tier 1 rule: ${candidate.ingredient_a} + ${candidate.ingredient_b}`, 'tier1', 'local_rule', candidate.rationale, candidate.reference_url, 'prototype-review-v1', 'Locally approved prototype rule; not clinically validated', nowIso());
      db.prepare("UPDATE rule_candidates SET status='approved',reviewed_by=?,review_note=?,reviewed_at=? WHERE id=?").run(user.id, note, nowIso(), candidate.id);
      logAudit(db, user, 'rule.candidate_approved', 'rule_candidates', candidate.id, { ruleId, note }, req.ip);
    });
    res.json({ rule: db.prepare('SELECT * FROM interaction_rules WHERE id = ?').get(ruleId), candidate: db.prepare('SELECT * FROM rule_candidates WHERE id = ?').get(candidate.id) });
  }));

  router.post('/rule-candidates/:id/reject', requireRole('admin', 'clinical_reviewer'), requireWrite(), validateBody(reviewSchema), asyncRoute((req, res) => {
    const user = req.user as AuthUser;
    const candidate = db.prepare('SELECT * FROM rule_candidates WHERE id = ?').get(routeParam(req)) as Row | undefined;
    if (!candidate) throw createError(404, 'Candidate not found.');
    if (candidate.status !== 'pending') throw createError(409, 'Only pending candidates can be rejected.');
    const { reviewNote } = req.body as z.infer<typeof reviewSchema>;
    db.prepare("UPDATE rule_candidates SET status='rejected',reviewed_by=?,review_note=?,reviewed_at=? WHERE id=?").run(user.id, reviewNote, nowIso(), candidate.id);
    logAudit(db, user, 'rule.candidate_rejected', 'rule_candidates', candidate.id, { reviewNote }, req.ip);
    res.json({ candidate: db.prepare('SELECT * FROM rule_candidates WHERE id = ?').get(candidate.id) });
  }));

  router.get('/rules/:id/versions', (req, res) => {
    const versions = db.prepare('SELECT * FROM rule_versions WHERE rule_id = ? ORDER BY version DESC').all(routeParam(req)) as Row[];
    res.json({ items: versions.map((row) => ({ ...row, snapshot: jsonParse(row.snapshot_json, {}) })) });
  });

  router.get('/ai/status', (_req, res) => res.json(getAiStatus(cfg)));
  router.get('/ai/tools', (_req, res) => res.json({ tools: AI_TOOLS, pipelineStages: AI_PIPELINE_STAGES }));

  router.get('/ai/conversations', (req, res) => {
    const user = req.user as AuthUser;
    const items = db.prepare('SELECT * FROM chat_conversations WHERE user_id = ? ORDER BY updated_at DESC LIMIT 30').all(user.id);
    res.json({ items });
  });

  router.post('/ai/conversations', validateBody(conversationSchema), asyncRoute((req, res) => {
    const user = req.user as AuthUser;
    const body = req.body as z.infer<typeof conversationSchema>;
    const patientId = body.patientId ? resolvePatientId(db, user, body.patientId) : null;
    const conversationId = id('chat');
    db.prepare('INSERT INTO chat_conversations (id,user_id,patient_id,language,title,created_at,updated_at) VALUES (?,?,?,?,?,?,?)')
      .run(conversationId, user.id, patientId, body.language || user.language, body.title || 'Medication education', nowIso(), nowIso());
    res.status(201).json({ conversation: db.prepare('SELECT * FROM chat_conversations WHERE id = ?').get(conversationId) });
  }));

  router.get('/ai/conversations/:id/messages', (req, res) => {
    const user = req.user as AuthUser;
    const conversation = db.prepare('SELECT * FROM chat_conversations WHERE id = ?').get(routeParam(req)) as Row | undefined;
    if (!conversation || conversation.user_id !== user.id) throw createError(404, 'Conversation not found.');
    const items = db.prepare('SELECT * FROM chat_messages WHERE conversation_id = ? ORDER BY created_at').all(conversation.id) as Row[];
    res.json({ conversation, items: items.map(messagePayload) });
  });

  router.post('/ai/chat', limiters.ai, validateBody(chatSchema), asyncRoute((req, res) => {
    const user = req.user as AuthUser;
    const body = req.body as z.infer<typeof chatSchema>;
    let conversation: Row | undefined;
    if (body.conversationId) {
      conversation = db.prepare('SELECT * FROM chat_conversations WHERE id = ?').get(body.conversationId) as Row | undefined;
      if (!conversation || conversation.user_id !== user.id) throw createError(404, 'Conversation not found.');
    } else {
      const patientId = body.patientId ? resolvePatientId(db, user, body.patientId) : null;
      const conversationId = id('chat');
      db.prepare('INSERT INTO chat_conversations (id,user_id,patient_id,language,title,created_at,updated_at) VALUES (?,?,?,?,?,?,?)')
        .run(conversationId, user.id, patientId, body.language || user.language, body.message.slice(0, 70), nowIso(), nowIso());
      conversation = db.prepare('SELECT * FROM chat_conversations WHERE id = ?').get(conversationId) as Row;
    }
    if (body.patientId) assertPatientAccess(db, user, body.patientId);
    const answer = runAiChat(db, cfg, user, { message: body.message, language: (body.language || conversation.language || user.language) as Language, patientId: body.patientId || conversation.patient_id || undefined });
    const userMessageId = id('msg');
    const assistantMessageId = id('msg');
    transaction(db, () => {
      db.prepare(`INSERT INTO chat_messages (id,conversation_id,role,content,language,safety_flags,sources,tool_name,pipeline,created_at) VALUES (?,?, 'user', ?, ?, '[]','[]',NULL,'[]',?)`)
        .run(userMessageId, conversation!.id, body.message, answer.language, nowIso());
      db.prepare(`INSERT INTO chat_messages (id,conversation_id,role,content,language,safety_flags,sources,tool_name,pipeline,created_at) VALUES (?,?, 'assistant', ?, ?, ?, ?, ?, ?, ?)`)
        .run(assistantMessageId, conversation!.id, answer.content, answer.language, jsonString(answer.safetyFlags), jsonString(answer.sources), answer.toolName, jsonString(answer.pipeline), nowIso());
      db.prepare('UPDATE chat_conversations SET updated_at = ? WHERE id = ?').run(nowIso(), conversation!.id);
      logAudit(db, user, 'ai.chat', 'chat_messages', assistantMessageId, { toolName: answer.toolName, safetyFlags: answer.safetyFlags }, req.ip);
    });
    res.json({
      conversationId: conversation.id,
      userMessage: messagePayload(db.prepare('SELECT * FROM chat_messages WHERE id = ?').get(userMessageId) as Row),
      assistantMessage: messagePayload(db.prepare('SELECT * FROM chat_messages WHERE id = ?').get(assistantMessageId) as Row),
      status: getAiStatus(cfg),
    });
  }));

  router.get('/analytics/overview', (req, res) => {
    const user = req.user as AuthUser;
    res.json(getAnalyticsOverview(db, cfg, user, queryString(req.query.patientId) || undefined));
  });

  router.get('/analytics/trends', (req, res) => {
    const user = req.user as AuthUser;
    res.json(getAnalyticsTrends(db, cfg, user, queryString(req.query.patientId) || undefined));
  });

  router.get('/reports/export', asyncRoute(async (req, res) => {
    const user = req.user as AuthUser;
    await streamReport(db, cfg, user, res, reportType(req.query.type || 'medications'), reportFormat(req.query.format), queryString(req.query.patientId) || undefined);
  }));

  router.get('/reports/:id/download', asyncRoute(async (req, res) => {
    const user = req.user as AuthUser;
    const report = db.prepare('SELECT * FROM reports WHERE id = ?').get(routeParam(req)) as Row | undefined;
    if (!report) throw createError(404, 'Report not found.');
    if (report.patient_id) assertPatientAccess(db, user, report.patient_id);
    else if (report.created_by !== user.id && user.role !== 'admin') throw createError(403, 'This report is not available to your account.');
    await streamReport(db, cfg, user, res, report.report_type as ReportType, report.format as ReportFormat, report.patient_id || undefined);
  }));

  router.get('/reports', (req, res) => {
    const user = req.user as AuthUser;
    const scope = getPatientScope(db, user);
    const { page, limit, offset } = paginate(req.query.page, req.query.limit, 30);
    let where = 'created_by = ?';
    const params: any[] = [user.id];
    if (user.role === 'admin') { where = '1=1'; params.length = 0; }
    else {
      const sc = scopeClause(scope, 'patient_id');
      where = `(created_by = ? OR (patient_id IS NOT NULL AND ${sc.clause}))`;
      params.push(...sc.params);
    }
    const total = Number((db.prepare(`SELECT COUNT(*) AS c FROM reports WHERE ${where}`).get(...params) as { c: number }).c);
    const items = db.prepare(`SELECT * FROM reports WHERE ${where} ORDER BY created_at DESC LIMIT ? OFFSET ?`).all(...params, limit, offset) as Row[];
    res.json({ items: items.map((row) => ({ ...row, filters: jsonParse(row.filters_json, {}) })), total, page, limit, pages: Math.ceil(total / limit) });
  });

  router.get('/admin/overview', requireRole('admin'), (req, res) => {
    const user = req.user as AuthUser;
    const overview = getAnalyticsOverview(db, cfg, user);
    res.json({
      ...overview,
      roles: ROLE_DEFINITIONS,
      tables: tableNames(db),
      tableCount: tableNames(db).length,
      integrations: db.prepare('SELECT * FROM integration_status ORDER BY service').all(),
    });
  });

  router.get('/admin/users', requireRole('admin'), (req, res) => {
    const q = queryString(req.query.q).trim();
    const role = queryString(req.query.role).trim();
    const where = ['1=1'];
    const params: any[] = [];
    if (q) { where.push('(name LIKE ? OR email LIKE ?)'); params.push(`%${q}%`, `%${q}%`); }
    if (role) { where.push('role = ?'); params.push(role); }
    const { page, limit, offset } = paginate(req.query.page, req.query.limit, 50);
    const clause = where.join(' AND ');
    const total = Number((db.prepare(`SELECT COUNT(*) AS c FROM users WHERE ${clause}`).get(...params) as { c: number }).c);
    const items = db.prepare(`SELECT id,name,email,role,language,phone,active,created_at,last_login_at FROM users WHERE ${clause} ORDER BY created_at DESC LIMIT ? OFFSET ?`).all(...params, limit, offset);
    res.json({ items, total, page, limit, pages: Math.ceil(total / limit), roles: ROLE_DEFINITIONS });
  });

  router.patch('/admin/users/:id/role', requireRole('admin'), validateBody(roleSchema), asyncRoute((req, res) => {
    const user = req.user as AuthUser;
    const target = db.prepare('SELECT * FROM users WHERE id = ?').get(routeParam(req)) as Row | undefined;
    if (!target) throw createError(404, 'User not found.');
    if (target.id === user.id) throw createError(400, 'You cannot change your own administrator role.');
    const { role } = req.body as z.infer<typeof roleSchema>;
    db.prepare('UPDATE users SET role = ? WHERE id = ?').run(role, target.id);
    db.prepare('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL').run(nowIso(), target.id);
    logAudit(db, user, 'admin.user_role_changed', 'users', target.id, { from: target.role, to: role }, req.ip);
    res.json({ user: db.prepare('SELECT id,name,email,role,language,phone,active,created_at,last_login_at FROM users WHERE id = ?').get(target.id) });
  }));

  router.patch('/admin/users/:id/status', requireRole('admin'), validateBody(activeSchema), asyncRoute((req, res) => {
    const user = req.user as AuthUser;
    const target = db.prepare('SELECT * FROM users WHERE id = ?').get(routeParam(req)) as Row | undefined;
    if (!target) throw createError(404, 'User not found.');
    if (target.id === user.id && !(req.body as z.infer<typeof activeSchema>).active) throw createError(400, 'You cannot deactivate your own account.');
    const { active } = req.body as z.infer<typeof activeSchema>;
    db.prepare('UPDATE users SET active = ? WHERE id = ?').run(Number(active), target.id);
    if (!active) db.prepare('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL').run(nowIso(), target.id);
    logAudit(db, user, 'admin.user_status_changed', 'users', target.id, { active }, req.ip);
    res.json({ user: db.prepare('SELECT id,name,email,role,language,phone,active,created_at,last_login_at FROM users WHERE id = ?').get(target.id) });
  }));

  router.get('/audit-logs', requireRole('admin', 'clinical_reviewer'), (req, res) => {
    const user = req.user as AuthUser;
    const action = queryString(req.query.action).trim();
    const entityType = queryString(req.query.entityType).trim();
    const where = ['1=1'];
    const params: any[] = [];
    if (user.role === 'clinical_reviewer') {
      where.push("entity_type IN ('interaction_rules','rule_candidates','rule_versions','ocr_candidates','prescriptions','screening_runs','reconciliation_runs')");
    }
    if (action) { where.push('action LIKE ?'); params.push(`%${action}%`); }
    if (entityType) { where.push('entity_type = ?'); params.push(entityType); }
    const { page, limit, offset } = paginate(req.query.page, req.query.limit, 50);
    const clause = where.join(' AND ');
    const total = Number((db.prepare(`SELECT COUNT(*) AS c FROM audit_logs WHERE ${clause}`).get(...params) as { c: number }).c);
    const items = db.prepare(`SELECT * FROM audit_logs WHERE ${clause} ORDER BY created_at DESC LIMIT ? OFFSET ?`).all(...params, limit, offset) as Row[];
    res.json({ items: items.map((row) => ({ ...row, details: jsonParse(row.details, {}) })), total, page, limit, pages: Math.ceil(total / limit) });
  });

  router.get('/system/status', requireRole('admin'), (_req, res) => {
    const tables = tableNames(db);
    res.json({
      status: 'ok',
      nodeVersion: process.version,
      environment: cfg.nodeEnv,
      database: { engine: 'SQLite', path: cfg.databasePath, tables: tables.length, tableNames: tables },
      storage: { uploadDir: cfg.uploadDir, persistentDiskRequired: true },
      integrations: db.prepare('SELECT * FROM integration_status ORDER BY service').all(),
      ocr: getOcrStatus(cfg),
      ai: getAiStatus(cfg),
      sms: getSmsStatus(cfg),
      counts: {
        users: Number((db.prepare('SELECT COUNT(*) AS c FROM users').get() as { c: number }).c),
        patients: Number((db.prepare('SELECT COUNT(*) AS c FROM patients').get() as { c: number }).c),
        medicines: Number((db.prepare('SELECT COUNT(*) AS c FROM medicines').get() as { c: number }).c),
        prescriptions: Number((db.prepare('SELECT COUNT(*) AS c FROM prescriptions').get() as { c: number }).c),
        auditLogs: Number((db.prepare('SELECT COUNT(*) AS c FROM audit_logs').get() as { c: number }).c),
      },
      secretsExposed: false,
    });
  });

  router.get('/integrations', requireRole('admin'), (_req, res) => {
    res.json({ items: db.prepare('SELECT * FROM integration_status ORDER BY service').all() });
  });

  return router;
}
