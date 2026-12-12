import { Router, type Request } from 'express';
import { z } from 'zod';
import type { MedTraceDb } from '../db';
import type { AppConfig } from '../config';
import type { AuthUser } from '../types';
import { assertPatientAccess, getPatientScope, resolvePatientId, scopeClause } from '../access';
import { publicUser } from '../auth';
import { asyncRoute, requireRole, requireWrite, tokenFromRequest, validateBody } from '../middleware';
import { getSmsStatus, sendTestSms } from '../sms';
import { adherenceStats, ensureTodayDoseLogs, getTimeline, logAudit, notifyUser, type Row } from '../services';
import { createError, hashToken, id, jsonParse, jsonString, nowIso, paginate } from '../utils';

const profileSchema = z.object({
  name: z.string().trim().min(2).max(100).optional(),
  email: z.email().max(160).optional(),
  phone: z.string().trim().max(30).nullable().optional(),
});
const languageSchema = z.object({ language: z.enum(['en', 'hi', 'mr']) });
const preferencesSchema = z.object({
  inAppEnabled: z.boolean().optional(),
  smsEnabled: z.boolean().optional(),
  language: z.enum(['en', 'hi', 'mr']).optional(),
  reminderLeadMinutes: z.number().int().min(0).max(240).optional(),
});
const caregiverSchema = z.object({
  email: z.email(),
  patientId: z.string().optional(),
  expiresAt: z.string().optional(),
});
const patientSchema = z.object({
  fullName: z.string().trim().min(2).max(120),
  userId: z.string().optional(),
  dateOfBirth: z.string().optional(),
  bloodGroup: z.string().max(10).optional(),
  allergies: z.array(z.string()).optional().default([]),
  conditions: z.array(z.string()).optional().default([]),
  emergencyContact: z.string().max(120).optional(),
  notes: z.string().max(500).optional(),
});
const patientPatchSchema = patientSchema.partial().omit({ userId: true }).extend({ status: z.enum(['active', 'inactive', 'archived']).optional() });
const testSmsSchema = z.object({ toNumber: z.string().max(30).optional(), message: z.string().max(480).optional() });

function routeParam(req: Request, key = 'id'): string {
  const value = req.params[key];
  return Array.isArray(value) ? String(value[0] || '') : String(value || '');
}

function ensurePreferences(db: MedTraceDb, user: AuthUser): Row {
  let row = db.prepare('SELECT * FROM notification_preferences WHERE user_id = ?').get(user.id) as Row | undefined;
  if (!row) {
    db.prepare(`INSERT OR IGNORE INTO notification_preferences (user_id,in_app_enabled,sms_enabled,language,reminder_lead_minutes,updated_at) VALUES (?,1,0,?,30,?)`)
      .run(user.id, user.language, nowIso());
    row = db.prepare('SELECT * FROM notification_preferences WHERE user_id = ?').get(user.id) as Row;
  }
  return row;
}

function preferencesPayload(row: Row) {
  return {
    inAppEnabled: Boolean(row.in_app_enabled),
    smsEnabled: Boolean(row.sms_enabled),
    language: row.language,
    reminderLeadMinutes: Number(row.reminder_lead_minutes),
    updatedAt: row.updated_at,
  };
}

function updatePreferences(db: MedTraceDb, user: AuthUser, body: z.infer<typeof preferencesSchema>): Row {
  const current = ensurePreferences(db, user);
  db.prepare(`UPDATE notification_preferences SET in_app_enabled=?, sms_enabled=?, language=?, reminder_lead_minutes=?, updated_at=? WHERE user_id=?`)
    .run(
      body.inAppEnabled === undefined ? current.in_app_enabled : Number(body.inAppEnabled),
      body.smsEnabled === undefined ? current.sms_enabled : Number(body.smsEnabled),
      body.language || current.language,
      body.reminderLeadMinutes ?? current.reminder_lead_minutes,
      nowIso(),
      user.id,
    );
  return db.prepare('SELECT * FROM notification_preferences WHERE user_id = ?').get(user.id) as Row;
}

function patientPayload(row: Row) {
  return { ...row, allergies: jsonParse(row.allergies, []), conditions: jsonParse(row.conditions, []) };
}

export function profileRoutes(db: MedTraceDb, cfg: AppConfig): Router {
  const router = Router();

  router.get('/profile', (req, res) => {
    const user = req.user as AuthUser;
    const scope = getPatientScope(db, user);
    const patient = scope.ids.length ? db.prepare('SELECT * FROM patients WHERE id = ?').get(scope.ids[0]) : null;
    res.json({ user: publicUser(user), patient: patient ? patientPayload(patient as Row) : null, patientScope: scope, preferences: preferencesPayload(ensurePreferences(db, user)) });
  });

  router.patch('/profile', validateBody(profileSchema), asyncRoute((req, res) => {
    const user = req.user as AuthUser;
    const body = req.body as z.infer<typeof profileSchema>;
    if (body.email) {
      const existing = db.prepare('SELECT id FROM users WHERE email = ? COLLATE NOCASE AND id != ?').get(body.email, user.id);
      if (existing) throw createError(409, 'That email is already in use.');
    }
    db.prepare('UPDATE users SET name=?, email=?, phone=? WHERE id=?')
      .run(body.name ?? user.name, (body.email ?? user.email).toLowerCase(), body.phone === undefined ? user.phone : body.phone, user.id);
    const refreshed = db.prepare('SELECT * FROM users WHERE id = ?').get(user.id) as unknown as AuthUser;
    logAudit(db, refreshed, 'profile.updated', 'users', user.id, { fields: Object.keys(body) }, req.ip);
    res.json({ user: publicUser(refreshed) });
  }));

  router.patch('/profile/language', validateBody(languageSchema), asyncRoute((req, res) => {
    const user = req.user as AuthUser;
    const { language } = req.body as z.infer<typeof languageSchema>;
    db.prepare('UPDATE users SET language = ? WHERE id = ?').run(language, user.id);
    db.prepare('UPDATE notification_preferences SET language = ?, updated_at = ? WHERE user_id = ?').run(language, nowIso(), user.id);
    const refreshed = db.prepare('SELECT * FROM users WHERE id = ?').get(user.id) as unknown as AuthUser;
    logAudit(db, refreshed, 'profile.language_changed', 'users', user.id, { language }, req.ip);
    res.json({ user: publicUser(refreshed), language });
  }));

  router.get('/profile/preferences', (req, res) => {
    const user = req.user as AuthUser;
    res.json(preferencesPayload(ensurePreferences(db, user)));
  });

  router.patch('/profile/preferences', validateBody(preferencesSchema), asyncRoute((req, res) => {
    const user = req.user as AuthUser;
    const row = updatePreferences(db, user, req.body as z.infer<typeof preferencesSchema>);
    logAudit(db, user, 'profile.preferences_updated', 'notification_preferences', user.id, req.body, req.ip);
    res.json(preferencesPayload(row));
  }));

  router.get('/profile/security', (req, res) => {
    const user = req.user as AuthUser;
    const sessions = db.prepare('SELECT id,user_agent,ip,created_at,expires_at,revoked_at FROM sessions WHERE user_id = ? ORDER BY created_at DESC LIMIT 12').all(user.id);
    const audit = db.prepare('SELECT id,action,entity_type,created_at FROM audit_logs WHERE actor_id = ? ORDER BY created_at DESC LIMIT 8').all(user.id);
    res.json({
      user: publicUser(user),
      sessions,
      recentActivity: audit,
      passwordResetEmail: cfg.emailConfigured ? 'configured' : 'not_configured',
      twoFactorAuth: 'not_configured',
      note: 'Passwords are stored as bcrypt hashes. Sessions are server-side and revocable.',
    });
  });

  router.post('/profile/logout-other-sessions', (req, res) => {
    const user = req.user as AuthUser;
    const token = tokenFromRequest(req as Request);
    const currentHash = token ? hashToken(token) : '';
    const result = db.prepare('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL AND token_hash != ?').run(nowIso(), user.id, currentHash);
    logAudit(db, user, 'auth.revoked_other_sessions', 'sessions', user.id, { revoked: Number(result.changes) }, req.ip);
    res.json({ ok: true, revoked: Number(result.changes) });
  });

  router.get('/profile/audit', (req, res) => {
    const user = req.user as AuthUser;
    const logs = db.prepare('SELECT * FROM audit_logs WHERE actor_id = ? ORDER BY created_at DESC LIMIT 50').all(user.id) as Row[];
    res.json({ items: logs.map((log) => ({ ...log, details: jsonParse(log.details, {}) })) });
  });

  router.get('/profile/caregivers', (req, res) => {
    const user = req.user as AuthUser;
    const scope = getPatientScope(db, user);
    const { clause, params } = scopeClause(scope, 'c.patient_id');
    const rows = db.prepare(`
      SELECT c.*,u.name AS caregiver_name,u.email AS caregiver_email,p.full_name AS patient_name
      FROM caregiver_consents c JOIN users u ON u.id=c.caregiver_user_id JOIN patients p ON p.id=c.patient_id
      WHERE ${clause} ORDER BY c.created_at DESC
    `).all(...params);
    res.json({ items: rows });
  });

  router.post('/profile/caregivers', requireRole('patient', 'admin'), requireWrite(), validateBody(caregiverSchema), asyncRoute((req, res) => {
    const user = req.user as AuthUser;
    const body = req.body as z.infer<typeof caregiverSchema>;
    const caregiver = db.prepare("SELECT * FROM users WHERE email = ? COLLATE NOCASE AND role = 'caregiver' AND active = 1").get(body.email) as AuthUser | undefined;
    if (!caregiver) throw createError(404, 'No active caregiver account was found with that email.');
    const patientId = resolvePatientId(db, user, body.patientId);
    const duplicate = db.prepare("SELECT id FROM caregiver_consents WHERE patient_id = ? AND caregiver_user_id = ? AND status = 'approved'").get(patientId, caregiver.id);
    if (duplicate) throw createError(409, 'This caregiver already has approved access.');
    const consentId = id('consent');
    db.prepare(`INSERT INTO caregiver_consents (id,patient_id,caregiver_user_id,status,scope,granted_by,granted_at,expires_at,created_at) VALUES (?,?,?,'approved',?,?,?,?,?)`)
      .run(consentId, patientId, caregiver.id, jsonString(['read']), user.id, nowIso(), body.expiresAt || null, nowIso());
    notifyUser(db, caregiver.id, { title: 'Caregiver access granted', body: 'You now have read-only access to an authorized patient record.', type: 'consent', severity: 'success', actionUrl: '/app/patients', patientId });
    logAudit(db, user, 'consent.granted', 'caregiver_consents', consentId, { patientId, caregiverId: caregiver.id }, req.ip);
    res.status(201).json({ consent: db.prepare('SELECT * FROM caregiver_consents WHERE id = ?').get(consentId) });
  }));

  router.delete('/profile/caregivers/:id', requireRole('patient', 'admin'), requireWrite(), asyncRoute((req, res) => {
    const user = req.user as AuthUser;
    const consent = db.prepare('SELECT * FROM caregiver_consents WHERE id = ?').get(routeParam(req)) as Row | undefined;
    if (!consent) throw createError(404, 'Consent record not found.');
    assertPatientAccess(db, user, consent.patient_id);
    db.prepare("UPDATE caregiver_consents SET status='revoked', revoked_at=? WHERE id=?").run(nowIso(), consent.id);
    logAudit(db, user, 'consent.revoked', 'caregiver_consents', consent.id, {}, req.ip);
    res.json({ ok: true });
  }));

  router.get('/patients', (req, res) => {
    const user = req.user as AuthUser;
    const scope = getPatientScope(db, user);
    const { clause, params } = scopeClause(scope, 'p.id');
    const { page, limit, offset } = paginate(req.query.page, req.query.limit, 50);
    const where = `${clause} AND p.status != 'archived'`;
    const total = Number((db.prepare(`SELECT COUNT(*) AS c FROM patients p WHERE ${where}`).get(...params) as { c: number }).c);
    const rows = db.prepare(`
      SELECT p.*,u.email AS account_email,
        (SELECT COUNT(*) FROM patient_medicines pm WHERE pm.patient_id=p.id AND pm.status='verified' AND pm.end_date IS NULL) AS active_medicines,
        (SELECT COUNT(*) FROM prescriptions rx WHERE rx.patient_id=p.id) AS prescriptions
      FROM patients p LEFT JOIN users u ON u.id=p.user_id WHERE ${where}
      ORDER BY p.created_at DESC LIMIT ? OFFSET ?
    `).all(...params, limit, offset) as Row[];
    res.json({ items: rows.map(patientPayload), total, page, limit, pages: Math.ceil(total / limit), scope });
  });

  router.post('/patients', requireWrite(), validateBody(patientSchema), asyncRoute((req, res) => {
    const user = req.user as AuthUser;
    const body = req.body as z.infer<typeof patientSchema>;
    let userId: string | null = null;
    if (user.role === 'patient') {
      const existing = db.prepare("SELECT id FROM patients WHERE user_id = ? AND status != 'archived'").get(user.id);
      if (existing) throw createError(409, 'Your patient profile already exists. Edit it instead.');
      userId = user.id;
    } else if (body.userId) {
      const account = db.prepare("SELECT id FROM users WHERE id = ? AND role = 'patient' AND active = 1").get(body.userId);
      if (!account) throw createError(400, 'The linked account must be an active patient account.');
      userId = body.userId;
    }
    const patientId = id('patient');
    const code = `MT-P-${patientId.slice(-8).toUpperCase()}`;
    db.prepare(`INSERT INTO patients (id,user_id,patient_code,full_name,date_of_birth,blood_group,allergies,conditions,emergency_contact,notes,status,created_by,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,'active',?,?,?)`)
      .run(patientId, userId, code, body.fullName, body.dateOfBirth || null, body.bloodGroup || null, jsonString(body.allergies || []), jsonString(body.conditions || []), body.emergencyContact || null, body.notes || null, user.id, nowIso(), nowIso());
    logAudit(db, user, 'patient.created', 'patients', patientId, { role: user.role }, req.ip);
    res.status(201).json({ patient: patientPayload(db.prepare('SELECT * FROM patients WHERE id = ?').get(patientId) as Row) });
  }));

  router.get('/patients/:id/summary', asyncRoute((req, res) => {
    const user = req.user as AuthUser;
    const patientId = routeParam(req);
    assertPatientAccess(db, user, patientId);
    ensureTodayDoseLogs(db, patientId);
    const patient = db.prepare('SELECT * FROM patients WHERE id = ?').get(patientId) as Row | undefined;
    if (!patient) throw createError(404, 'Patient not found.');
    const medicines = db.prepare("SELECT * FROM patient_medicines WHERE patient_id = ? AND status='verified' AND end_date IS NULL ORDER BY created_at").all(patientId);
    const prescriptions = db.prepare('SELECT id,file_name,prescription_date,doctor_name,status,created_at FROM prescriptions WHERE patient_id = ? ORDER BY created_at DESC LIMIT 6').all(patientId);
    const findings = db.prepare(`SELECT f.*,r.created_at AS screening_date FROM screening_findings f JOIN screening_runs r ON r.id=f.run_id WHERE r.patient_id = ? ORDER BY r.created_at DESC LIMIT 6`).all(patientId);
    const snapshots = db.prepare('SELECT id,version,reason,created_at,checksum FROM digital_twin_snapshots WHERE patient_id = ? ORDER BY version DESC LIMIT 5').all(patientId);
    const adherence = adherenceStats(db, { all: false, ids: [patientId] });
    res.json({ patient: patientPayload(patient), medicines, prescriptions, findings, snapshots, adherence, timeline: getTimeline(db, user, patientId, 12) });
  }));

  router.get('/patients/:id', asyncRoute((req, res) => {
    const user = req.user as AuthUser;
    const patient = db.prepare('SELECT * FROM patients WHERE id = ?').get(routeParam(req)) as Row | undefined;
    if (!patient) throw createError(404, 'Patient not found.');
    assertPatientAccess(db, user, patient.id);
    const consents = (user.role === 'admin' || user.role === 'clinical_reviewer' || patient.user_id === user.id)
      ? db.prepare(`SELECT c.*,u.name,u.email FROM caregiver_consents c JOIN users u ON u.id=c.caregiver_user_id WHERE c.patient_id = ? ORDER BY c.created_at DESC`).all(patient.id)
      : [];
    res.json({ patient: patientPayload(patient), consents });
  }));

  router.patch('/patients/:id', requireWrite(), validateBody(patientPatchSchema), asyncRoute((req, res) => {
    const user = req.user as AuthUser;
    const current = db.prepare('SELECT * FROM patients WHERE id = ?').get(routeParam(req)) as Row | undefined;
    if (!current) throw createError(404, 'Patient not found.');
    assertPatientAccess(db, user, current.id);
    const body = req.body as z.infer<typeof patientPatchSchema>;
    db.prepare(`UPDATE patients SET full_name=?,date_of_birth=?,blood_group=?,allergies=?,conditions=?,emergency_contact=?,notes=?,status=?,updated_at=? WHERE id=?`)
      .run(
        body.fullName ?? current.full_name,
        body.dateOfBirth ?? current.date_of_birth,
        body.bloodGroup ?? current.blood_group,
        body.allergies === undefined ? current.allergies : jsonString(body.allergies),
        body.conditions === undefined ? current.conditions : jsonString(body.conditions),
        body.emergencyContact ?? current.emergency_contact,
        body.notes ?? current.notes,
        body.status ?? current.status,
        nowIso(), current.id,
      );
    logAudit(db, user, 'patient.updated', 'patients', current.id, { fields: Object.keys(body) }, req.ip);
    res.json({ patient: patientPayload(db.prepare('SELECT * FROM patients WHERE id = ?').get(current.id) as Row) });
  }));

  router.get('/notifications', (req, res) => {
    const user = req.user as AuthUser;
    const { page, limit, offset } = paginate(req.query.page, req.query.limit, 50);
    const unread = Number((db.prepare('SELECT COUNT(*) AS c FROM notifications WHERE user_id = ? AND read_at IS NULL').get(user.id) as { c: number }).c);
    const total = Number((db.prepare('SELECT COUNT(*) AS c FROM notifications WHERE user_id = ?').get(user.id) as { c: number }).c);
    const items = db.prepare('SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT ? OFFSET ?').all(user.id, limit, offset);
    res.json({ items, unread, total, page, limit, pages: Math.ceil(total / limit) });
  });

  router.patch('/notifications/:id/read', (req, res) => {
    const user = req.user as AuthUser;
    const result = db.prepare('UPDATE notifications SET read_at = ? WHERE id = ? AND user_id = ? AND read_at IS NULL').run(nowIso(), routeParam(req), user.id);
    if (!Number(result.changes)) throw createError(404, 'Notification not found or already read.');
    res.json({ ok: true });
  });

  router.post('/notifications/read-all', (req, res) => {
    const user = req.user as AuthUser;
    const result = db.prepare('UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL').run(nowIso(), user.id);
    res.json({ ok: true, updated: Number(result.changes) });
  });

  router.get('/notifications/preferences', (req, res) => {
    const user = req.user as AuthUser;
    res.json(preferencesPayload(ensurePreferences(db, user)));
  });

  router.patch('/notifications/preferences', validateBody(preferencesSchema), (req, res) => {
    const user = req.user as AuthUser;
    res.json(preferencesPayload(updatePreferences(db, user, req.body as z.infer<typeof preferencesSchema>)));
  });

  router.get('/sms/status', (_req, res) => res.json(getSmsStatus(cfg)));

  router.post('/notifications/test-sms', validateBody(testSmsSchema), asyncRoute(async (req, res) => {
    const user = req.user as AuthUser;
    const body = req.body as z.infer<typeof testSmsSchema>;
    const result = await sendTestSms(db, cfg, user, body.toNumber, body.message, req.ip);
    res.status(result.ok ? 202 : 200).json(result);
  }));

  router.get('/sms/logs', (req, res) => {
    const user = req.user as AuthUser;
    const rows = user.role === 'admin'
      ? db.prepare('SELECT * FROM sms_logs ORDER BY created_at DESC LIMIT 50').all()
      : db.prepare('SELECT * FROM sms_logs WHERE user_id = ? ORDER BY created_at DESC LIMIT 50').all(user.id);
    res.json({ items: rows });
  });

  return router;
}
