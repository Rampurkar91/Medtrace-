import fs from 'node:fs';
import path from 'node:path';
import { Router, type Request, type RequestHandler } from 'express';
import multer from 'multer';
import { z } from 'zod';
import type { MedTraceDb } from '../db';
import type { AppConfig } from '../config';
import type { AuthUser, PatientScope, Tier } from '../types';
import { assertPatientAccess, getPatientScope, resolvePatientId, scopeClause } from '../access';
import { asyncRoute, requireWrite, validateBody } from '../middleware';
import { extractPrescriptionMetadata, extractPrescriptionText, getOcrStatus, insertParsedCandidates, parseCandidatesFromText } from '../ocr';
import {
  addManualCandidate, addPrescriptionEvent, adherenceStats, compareSnapshots, createSnapshot,
  ensureTodayDoseLogs, getTimeline, getVerifiedRegimen, logAudit, maybeFinalizePrescription,
  notifyRoles, notifyUser, performReconciliation, performScreening, rejectCandidate,
  unverifiedCandidateCount, verifyCandidate, type Row,
} from '../services';
import {
  createError, dateDaysAgo, displayIngredients, id, jsonParse, jsonString, nowIso,
  paginate, sniffMime, splitIngredients,
} from '../utils';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 8 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    const allowed: Record<string, string[]> = {
      '.jpg': ['image/jpeg'], '.jpeg': ['image/jpeg'], '.png': ['image/png'],
      '.pdf': ['application/pdf', 'application/octet-stream'],
    };
    if (!allowed[ext] || !allowed[ext].includes(file.mimetype)) return cb(new Error('Only JPG, JPEG, PNG, and PDF prescription files are accepted.'));
    return cb(null, true);
  },
});

const uploadMiddleware: RequestHandler = (req, res, next) => {
  upload.single('file')(req, res, (error) => {
    if (error) return next(createError(400, error.message));
    return next();
  });
};

const prescriptionPatchSchema = z.object({
  prescriptionDate: z.string().max(20).optional(),
  doctorName: z.string().max(120).optional(),
  notes: z.string().max(1000).optional(),
  status: z.enum(['processing', 'verification_required', 'verified', 'rejected', 'screening_completed']).optional(),
});
const candidatePatchSchema = z.object({
  correctedName: z.string().max(120).optional(),
  ingredient: z.string().max(200).optional(),
  dosage: z.string().max(80).optional(),
  frequency: z.string().max(80).optional(),
  duration: z.string().max(80).optional(),
  uncertain: z.boolean().optional(),
});
const verifyCandidateSchema = candidatePatchSchema;
const rejectCandidateSchema = z.object({ reason: z.string().trim().min(3).max(300) });
const manualCandidateSchema = z.object({
  rawName: z.string().trim().min(1).max(120),
  ingredient: z.string().trim().min(1).max(200),
  dosage: z.string().max(80).optional(),
  frequency: z.string().max(80).optional(),
  duration: z.string().max(80).optional(),
});
const reextractSchema = z.object({ text: z.string().trim().min(3).max(20000) });
const normalizeSchema = z.object({ name: z.string().trim().min(1).max(120) });
const screeningSchema = z.object({ patientId: z.string().optional(), tier: z.enum(['tier1', 'tier2', 'both']).default('both') });
const reconciliationSchema = z.object({ patientId: z.string().optional(), prescriptionIds: z.array(z.string()).min(2).max(10).optional() });
const snapshotSchema = z.object({ patientId: z.string().optional(), reason: z.string().trim().min(2).max(200).default('Manual snapshot') });
const compareSchema = z.object({ snapshotAId: z.string(), snapshotBId: z.string() });
const symptomSchema = z.object({
  patientId: z.string().optional(),
  symptom: z.string().trim().min(2).max(100),
  severity: z.enum(['mild', 'moderate', 'severe']),
  notes: z.string().max(500).optional(),
  loggedAt: z.string().optional(),
});
const scheduleSchema = z.object({
  patientMedicineId: z.string(),
  patientId: z.string().optional(),
  timeOfDay: z.string().regex(/^\d{2}:\d{2}$/),
  instructions: z.string().max(300).optional(),
});
const schedulePatchSchema = z.object({
  active: z.boolean().optional(),
  timeOfDay: z.string().regex(/^\d{2}:\d{2}$/).optional(),
  instructions: z.string().max(300).optional(),
});
const doseLogSchema = z.object({
  scheduleId: z.string(),
  scheduledFor: z.string().min(10).max(30),
  status: z.enum(['pending', 'taken', 'missed']).default('pending'),
  notes: z.string().max(300).optional(),
});
const doseLogPatchSchema = z.object({ status: z.enum(['pending', 'taken', 'missed']), notes: z.string().max(300).optional() });

function routeParam(req: Request, key = 'id'): string {
  const value = req.params[key];
  return Array.isArray(value) ? String(value[0] || '') : String(value || '');
}

function queryString(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function scoped(db: MedTraceDb, user: AuthUser, patientId?: string): PatientScope {
  if (patientId) {
    assertPatientAccess(db, user, patientId);
    return { all: false, ids: [patientId] };
  }
  return getPatientScope(db, user);
}

function accessiblePrescription(db: MedTraceDb, user: AuthUser, prescriptionId: string): Row {
  const row = db.prepare('SELECT * FROM prescriptions WHERE id = ?').get(prescriptionId) as Row | undefined;
  if (!row) throw createError(404, 'Prescription not found.');
  assertPatientAccess(db, user, row.patient_id);
  return row;
}

function medicinePayload(db: MedTraceDb, row: Row) {
  return {
    ...row,
    isActive: Boolean(row.is_active),
    ingredientsList: splitIngredients(row.ingredients),
    ingredientsDisplay: displayIngredients(row.ingredients),
    aliases: db.prepare('SELECT alias,alias_type,confidence FROM medicine_aliases WHERE medicine_id = ? ORDER BY alias').all(row.id),
    sources: db.prepare('SELECT * FROM medicine_sources WHERE medicine_id = ? ORDER BY created_at').all(row.id),
  };
}

function prescriptionPayload(row: Row) {
  return { ...row, ocrWarning: row.ocr_warning || null };
}

export function clinicalRoutes(db: MedTraceDb, cfg: AppConfig, limiters: { upload: RequestHandler }): Router {
  const router = Router();

  router.get('/ocr/status', (_req, res) => res.json(getOcrStatus(cfg)));

  router.get('/prescriptions', (req, res) => {
    const user = req.user as AuthUser;
    const scope = scoped(db, user, queryString(req.query.patientId) || undefined);
    const { clause, params } = scopeClause(scope, 'patient_id');
    const status = queryString(req.query.status);
    const where = [clause];
    const values: any[] = [...params];
    if (status) { where.push('status = ?'); values.push(status); }
    const { page, limit, offset } = paginate(req.query.page, req.query.limit, 50);
    const total = Number((db.prepare(`SELECT COUNT(*) AS c FROM prescriptions WHERE ${where.join(' AND ')}`).get(...values) as { c: number }).c);
    const items = db.prepare(`
      SELECT p.*,
        (SELECT COUNT(*) FROM ocr_candidates c WHERE c.prescription_id=p.id AND c.status='pending') AS pending_candidates,
        (SELECT COUNT(*) FROM ocr_candidates c WHERE c.prescription_id=p.id AND c.status='verified') AS verified_candidates,
        (SELECT COUNT(*) FROM ocr_candidates c WHERE c.prescription_id=p.id AND c.status='rejected') AS rejected_candidates
      FROM prescriptions p WHERE ${where.join(' AND ')}
      ORDER BY p.prescription_date DESC, p.created_at DESC LIMIT ? OFFSET ?
    `).all(...values, limit, offset) as Row[];
    res.json({ items: items.map(prescriptionPayload), total, page, limit, pages: Math.ceil(total / limit), scope });
  });

  router.post('/prescriptions/upload', limiters.upload, requireWrite(), uploadMiddleware, asyncRoute(async (req, res) => {
    const user = req.user as AuthUser;
    const file = req.file;
    if (!file) throw createError(400, 'Choose a JPG, PNG, or PDF prescription file.');
    const sniffed = sniffMime(file.buffer);
    if (!sniffed.mime || !['image/jpeg', 'image/png', 'application/pdf'].includes(sniffed.mime)) {
      throw createError(400, 'The uploaded file content does not match a supported image or PDF.');
    }
    const ext = path.extname(file.originalname).toLowerCase();
    if (sniffed.mime === 'image/jpeg' && !['.jpg', '.jpeg'].includes(ext)) throw createError(400, 'JPEG file extension does not match file content.');
    if (sniffed.mime === 'image/png' && ext !== '.png') throw createError(400, 'PNG file extension does not match file content.');
    if (sniffed.mime === 'application/pdf' && ext !== '.pdf') throw createError(400, 'PDF file extension does not match file content.');

    const patientId = resolvePatientId(db, user, req.body.patientId);
    fs.mkdirSync(cfg.uploadDir, { recursive: true });
    const safeName = `${id('upload')}${ext}`;
    fs.writeFileSync(path.join(cfg.uploadDir, safeName), file.buffer);
    const prescriptionId = id('rx');
    const createdAt = nowIso();
    db.prepare(`
      INSERT INTO prescriptions (id,patient_id,uploaded_by,file_name,file_path,mime_type,file_size,prescription_date,doctor_name,notes,status,ocr_engine,ocr_confidence,raw_text,source_type,created_at,updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,'processing',NULL,NULL,NULL,'upload',?,?)
    `).run(
      prescriptionId, patientId, user.id, path.basename(file.originalname), safeName, sniffed.mime, file.size,
      req.body.prescriptionDate || null, req.body.doctorName || null, req.body.notes || null, createdAt, createdAt,
    );
    addPrescriptionEvent(db, prescriptionId, 'uploaded', null, 'processing', { fileName: file.originalname, size: file.size }, user.id);

    const extraction = await extractPrescriptionText(file.buffer, sniffed.mime, cfg, queryString(req.body.manualText) || undefined);
    const metadata = extractPrescriptionMetadata(extraction.text);
    const candidates = parseCandidatesFromText(db, extraction.text, extraction.confidence);
    insertParsedCandidates(db, prescriptionId, candidates);
    db.prepare(`UPDATE prescriptions SET status='verification_required', ocr_engine=?, ocr_confidence=?, raw_text=?, prescription_date=COALESCE(?,prescription_date), doctor_name=COALESCE(?,doctor_name), updated_at=? WHERE id=?`)
      .run(extraction.engine, extraction.confidence, extraction.text || null, metadata.prescriptionDate, metadata.doctorName, nowIso(), prescriptionId);
    addPrescriptionEvent(db, prescriptionId, 'ocr_completed', 'processing', 'verification_required', { engine: extraction.engine, candidates: candidates.length, warning: extraction.warning }, user.id);
    notifyUser(db, user.id, { title: 'Verification required', body: `${candidates.length} OCR candidate(s) were extracted from ${file.originalname}. Human verification is mandatory.`, type: 'verification', severity: 'warning', actionUrl: '/app/scanner', patientId });
    notifyRoles(db, ['clinical_reviewer', 'admin'], { title: 'New verification request', body: `${candidates.length} candidate(s) await review for ${file.originalname}.`, type: 'verification', severity: 'warning', actionUrl: '/app/scanner', patientId });
    logAudit(db, user, 'prescription.uploaded', 'prescriptions', prescriptionId, { patientId, engine: extraction.engine, candidates: candidates.length }, req.ip);

    const prescription = db.prepare('SELECT * FROM prescriptions WHERE id = ?').get(prescriptionId) as Row;
    res.status(201).json({
      prescription: prescriptionPayload(prescription),
      candidates: db.prepare('SELECT * FROM ocr_candidates WHERE prescription_id = ? ORDER BY created_at').all(prescriptionId),
      ocr: extraction,
      ocrStatus: getOcrStatus(cfg),
      safetyNotice: 'OCR candidates are never verified automatically. Screening uses only human-verified medicines.',
    });
  }));

  router.get('/prescriptions/:id/file', asyncRoute((req, res) => {
    const user = req.user as AuthUser;
    const prescription = accessiblePrescription(db, user, routeParam(req));
    const absolute = path.join(cfg.uploadDir, path.basename(prescription.file_path));
    if (!fs.existsSync(absolute)) throw createError(404, 'The stored prescription file is unavailable.');
    res.setHeader('Content-Type', prescription.mime_type);
    res.setHeader('Content-Disposition', `inline; filename="${path.basename(prescription.file_name).replace(/["\r\n]/g, '')}"`);
    res.sendFile(absolute);
  }));

  router.get('/prescriptions/:id/candidates', (req, res) => {
    const user = req.user as AuthUser;
    const prescription = accessiblePrescription(db, user, routeParam(req));
    const candidates = db.prepare('SELECT * FROM ocr_candidates WHERE prescription_id = ? ORDER BY created_at').all(prescription.id);
    res.json({ prescription: prescriptionPayload(prescription), items: candidates, ocrStatus: getOcrStatus(cfg) });
  });

  router.patch('/prescriptions/:id', requireWrite(), validateBody(prescriptionPatchSchema), asyncRoute((req, res) => {
    const user = req.user as AuthUser;
    const prescription = accessiblePrescription(db, user, routeParam(req));
    const body = req.body as z.infer<typeof prescriptionPatchSchema>;
    db.prepare('UPDATE prescriptions SET prescription_date=?,doctor_name=?,notes=?,status=?,updated_at=? WHERE id=?')
      .run(body.prescriptionDate ?? prescription.prescription_date, body.doctorName ?? prescription.doctor_name, body.notes ?? prescription.notes, body.status ?? prescription.status, nowIso(), prescription.id);
    if (body.status && body.status !== prescription.status) addPrescriptionEvent(db, prescription.id, 'status_changed', prescription.status, body.status, { manual: true }, user.id);
    logAudit(db, user, 'prescription.updated', 'prescriptions', prescription.id, body, req.ip);
    res.json({ prescription: prescriptionPayload(db.prepare('SELECT * FROM prescriptions WHERE id = ?').get(prescription.id) as Row) });
  }));

  router.post('/prescriptions/:id/finalize', requireWrite(), asyncRoute((req, res) => {
    const user = req.user as AuthUser;
    const prescription = accessiblePrescription(db, user, routeParam(req));
    const updated = maybeFinalizePrescription(db, prescription.id, user);
    logAudit(db, user, 'prescription.finalize_requested', 'prescriptions', prescription.id, {}, req.ip);
    res.json({ prescription: updated ? prescriptionPayload(updated) : null, message: updated?.status === 'verification_required' ? 'Pending candidates must be verified or rejected first.' : 'Prescription status refreshed.' });
  }));

  router.post('/prescriptions/:id/reextract', requireWrite(), validateBody(reextractSchema), asyncRoute((req, res) => {
    const user = req.user as AuthUser;
    const prescription = accessiblePrescription(db, user, routeParam(req));
    const { text } = req.body as z.infer<typeof reextractSchema>;
    db.prepare("DELETE FROM ocr_candidates WHERE prescription_id = ? AND status = 'pending'").run(prescription.id);
    const candidates = parseCandidatesFromText(db, text, 100);
    insertParsedCandidates(db, prescription.id, candidates);
    const metadata = extractPrescriptionMetadata(text);
    db.prepare("UPDATE prescriptions SET status='verification_required', raw_text=?, ocr_engine='manual-text-entry', ocr_confidence=100, prescription_date=COALESCE(?,prescription_date), doctor_name=COALESCE(?,doctor_name), updated_at=? WHERE id=?")
      .run(text, metadata.prescriptionDate, metadata.doctorName, nowIso(), prescription.id);
    addPrescriptionEvent(db, prescription.id, 'manual_text_reparsed', null, 'verification_required', { candidates: candidates.length }, user.id);
    logAudit(db, user, 'ocr.manual_text_reparsed', 'prescriptions', prescription.id, { candidates: candidates.length }, req.ip);
    res.json({ prescription: prescriptionPayload(db.prepare('SELECT * FROM prescriptions WHERE id = ?').get(prescription.id) as Row), items: db.prepare('SELECT * FROM ocr_candidates WHERE prescription_id = ? ORDER BY created_at').all(prescription.id) });
  }));

  router.post('/prescriptions/:id/candidates', requireWrite(), validateBody(manualCandidateSchema), asyncRoute((req, res) => {
    const user = req.user as AuthUser;
    accessiblePrescription(db, user, routeParam(req));
    const candidate = addManualCandidate(db, user, routeParam(req), req.body, req.ip);
    res.status(201).json({ candidate });
  }));

  router.get('/prescriptions/:id', (req, res) => {
    const user = req.user as AuthUser;
    const prescription = accessiblePrescription(db, user, routeParam(req));
    res.json({
      prescription: prescriptionPayload(prescription),
      events: db.prepare('SELECT * FROM prescription_events WHERE prescription_id = ? ORDER BY created_at').all(prescription.id),
      candidates: db.prepare('SELECT * FROM ocr_candidates WHERE prescription_id = ? ORDER BY created_at').all(prescription.id),
    });
  });

  router.patch('/candidates/:id', requireWrite(), validateBody(candidatePatchSchema), asyncRoute((req, res) => {
    const user = req.user as AuthUser;
    const candidate = db.prepare(`SELECT c.*,p.patient_id FROM ocr_candidates c JOIN prescriptions p ON p.id=c.prescription_id WHERE c.id=?`).get(routeParam(req)) as Row | undefined;
    if (!candidate) throw createError(404, 'Candidate not found.');
    assertPatientAccess(db, user, candidate.patient_id);
    if (candidate.status !== 'pending') throw createError(409, 'Only pending candidates can be edited.');
    const body = req.body as z.infer<typeof candidatePatchSchema>;
    db.prepare('UPDATE ocr_candidates SET corrected_name=?,ingredient=?,dosage=?,frequency=?,duration=?,uncertain=? WHERE id=?')
      .run(body.correctedName ?? candidate.corrected_name, body.ingredient ?? candidate.ingredient, body.dosage ?? candidate.dosage,
        body.frequency ?? candidate.frequency, body.duration ?? candidate.duration,
        body.uncertain === undefined ? candidate.uncertain : Number(body.uncertain), candidate.id);
    logAudit(db, user, 'ocr.candidate_corrected', 'ocr_candidates', candidate.id, body, req.ip);
    res.json({ candidate: db.prepare('SELECT * FROM ocr_candidates WHERE id = ?').get(candidate.id) });
  }));

  router.post('/candidates/:id/verify', requireWrite(), validateBody(verifyCandidateSchema), asyncRoute((req, res) => {
    const user = req.user as AuthUser;
    const result = verifyCandidate(db, user, routeParam(req), req.body as z.infer<typeof verifyCandidateSchema>, req.ip);
    res.json(result);
  }));

  router.post('/candidates/:id/reject', requireWrite(), validateBody(rejectCandidateSchema), asyncRoute((req, res) => {
    const user = req.user as AuthUser;
    const { reason } = req.body as z.infer<typeof rejectCandidateSchema>;
    res.json(rejectCandidate(db, user, routeParam(req), reason, req.ip));
  }));

  router.get('/medicines/filters', (_req, res) => {
    const rows = db.prepare('SELECT form,ingredients FROM medicines WHERE is_active=1').all() as Row[];
    const forms = Array.from(new Set(rows.map((row) => row.form).filter(Boolean))).sort();
    const ingredients = Array.from(new Set(rows.flatMap((row) => splitIngredients(row.ingredients)))).sort();
    res.json({ forms, ingredients });
  });

  router.post('/medicines/normalize', validateBody(normalizeSchema), (req, res) => {
    const { name } = req.body as z.infer<typeof normalizeSchema>;
    let row = db.prepare(`
      SELECT m.*,a.alias AS matched_alias,a.confidence FROM medicine_aliases a JOIN medicines m ON m.id=a.medicine_id
      WHERE a.alias = ? COLLATE NOCASE LIMIT 1
    `).get(name) as Row | undefined;
    if (!row) row = db.prepare(`
      SELECT m.*,a.alias AS matched_alias,a.confidence FROM medicine_aliases a JOIN medicines m ON m.id=a.medicine_id
      WHERE a.alias LIKE ? COLLATE NOCASE ORDER BY LENGTH(a.alias) DESC LIMIT 1
    `).get(`%${name}%`) as Row | undefined;
    if (!row) return res.json({ matched: false, input: name, message: 'No local catalogue match. Do not infer an ingredient from an unmatched brand.' });
    return res.json({
      matched: true,
      input: name,
      matchedAlias: row.matched_alias,
      confidence: Number(row.confidence || 0.9),
      brandName: row.brand_name,
      genericName: row.generic_name,
      ingredients: splitIngredients(row.ingredients),
      ingredientsDisplay: displayIngredients(row.ingredients),
      source: row.source_reference,
      provenance: row.provenance,
    });
  });

  router.get('/medicines/:id', (req, res) => {
    const row = db.prepare('SELECT * FROM medicines WHERE id = ?').get(routeParam(req)) as Row | undefined;
    if (!row) throw createError(404, 'Medicine not found.');
    res.json({ medicine: medicinePayload(db, row) });
  });

  router.get('/medicines', (req, res) => {
    const q = queryString(req.query.q).trim();
    const ingredient = queryString(req.query.ingredient).trim();
    const form = queryString(req.query.form).trim();
    const { page, limit, offset } = paginate(req.query.page, req.query.limit, 24);
    const where = ['m.is_active = 1'];
    const params: any[] = [];
    if (q) {
      where.push(`(m.brand_name LIKE ? OR m.generic_name LIKE ? OR m.ingredients LIKE ? OR EXISTS (SELECT 1 FROM medicine_aliases a WHERE a.medicine_id=m.id AND a.alias LIKE ?))`);
      params.push(`%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`);
    }
    if (ingredient) { where.push('m.ingredients LIKE ?'); params.push(`%${ingredient}%`); }
    if (form) { where.push('m.form = ?'); params.push(form); }
    const clause = where.join(' AND ');
    const total = Number((db.prepare(`SELECT COUNT(*) AS c FROM medicines m WHERE ${clause}`).get(...params) as { c: number }).c);
    const rows = db.prepare(`
      SELECT m.*,(SELECT GROUP_CONCAT(a.alias,' | ') FROM medicine_aliases a WHERE a.medicine_id=m.id) AS aliases
      FROM medicines m WHERE ${clause} ORDER BY m.brand_name LIMIT ? OFFSET ?
    `).all(...params, limit, offset) as Row[];
    res.json({ items: rows, total, page, limit, pages: Math.ceil(total / limit) });
  });

  router.get('/catalogue/stats', (_req, res) => {
    const rows = db.prepare('SELECT ingredients,form,source_reference,provenance FROM medicines WHERE is_active=1').all() as Row[];
    const ingredients = new Set<string>();
    for (const row of rows) for (const item of splitIngredients(row.ingredients)) ingredients.add(item);
    res.json({
      total: rows.length,
      uniqueIngredients: ingredients.size,
      forms: Array.from(new Set(rows.map((row) => row.form).filter(Boolean))).sort(),
      sourceReferences: Array.from(new Set(rows.map((row) => row.source_reference).filter(Boolean))),
      provenance: Array.from(new Set(rows.map((row) => row.provenance))),
      honestNote: 'This is a labelled demonstration subset, not the reported 707-medicine catalogue.',
    });
  });

  router.get('/screening/status', (req, res) => {
    const user = req.user as AuthUser;
    const scope = scoped(db, user, queryString(req.query.patientId) || undefined);
    const { clause, params } = scopeClause(scope, 'patient_id');
    const tier1 = Number((db.prepare(`SELECT COUNT(*) AS c FROM interaction_rules WHERE status='approved'`).get() as { c: number }).c);
    const tier2 = Number((db.prepare('SELECT COUNT(*) AS c FROM interaction_pairs').get() as { c: number }).c);
    const runs = Number((db.prepare(`SELECT COUNT(*) AS c FROM screening_runs WHERE ${clause}`).get(...params) as { c: number }).c);
    const findings = Number((db.prepare(`SELECT COUNT(*) AS c FROM screening_findings f JOIN screening_runs r ON r.id=f.run_id WHERE ${scopeClause(scope, 'r.patient_id').clause}`).get(...scopeClause(scope, 'r.patient_id').params) as { c: number }).c);
    const unverified = scope.all
      ? Number((db.prepare("SELECT COUNT(*) AS c FROM ocr_candidates WHERE status='pending'").get() as { c: number }).c)
      : scope.ids.reduce((sum, patientId) => sum + unverifiedCandidateCount(db, patientId), 0);
    res.json({ tier1ApprovedRules: tier1, tier2ReferencePairs: tier2, runs, findings, unverifiedCandidates: unverified, separation: 'Tier 1 locally approved prototype rules and Tier 2 external-reference subsets are stored and displayed separately.', safetyNote: 'No matching record does not mean the combination is safe.' });
  });

  router.post('/screening/run', requireWrite(), validateBody(screeningSchema), asyncRoute((req, res) => {
    const user = req.user as AuthUser;
    const body = req.body as z.infer<typeof screeningSchema>;
    const result = performScreening(db, cfg, user, { patientId: body.patientId, tier: body.tier as Tier }, req.ip);
    res.status(201).json(result);
  }));

  router.get('/screening/runs', (req, res) => {
    const user = req.user as AuthUser;
    const scope = scoped(db, user, queryString(req.query.patientId) || undefined);
    const { clause, params } = scopeClause(scope, 'patient_id');
    const { page, limit, offset } = paginate(req.query.page, req.query.limit, 30);
    const total = Number((db.prepare(`SELECT COUNT(*) AS c FROM screening_runs WHERE ${clause}`).get(...params) as { c: number }).c);
    const items = db.prepare(`SELECT * FROM screening_runs WHERE ${clause} ORDER BY created_at DESC LIMIT ? OFFSET ?`).all(...params, limit, offset) as Row[];
    res.json({ items: items.map((row) => ({ ...row, regimen_snapshot: jsonParse(row.regimen_snapshot, []), summary: jsonParse(row.summary, {}) })), total, page, limit, pages: Math.ceil(total / limit) });
  });

  router.get('/screening/latest', (req, res) => {
    const user = req.user as AuthUser;
    const scope = scoped(db, user, queryString(req.query.patientId) || undefined);
    const { clause, params } = scopeClause(scope, 'patient_id');
    const run = db.prepare(`SELECT * FROM screening_runs WHERE ${clause} ORDER BY created_at DESC LIMIT 1`).get(...params) as Row | undefined;
    if (!run) return res.json({ run: null, findings: [] });
    const findings = db.prepare('SELECT * FROM screening_findings WHERE run_id = ? ORDER BY tier,severity').all(run.id);
    return res.json({ run: { ...run, regimen_snapshot: jsonParse(run.regimen_snapshot, []), summary: jsonParse(run.summary, {}) }, findings });
  });

  router.get('/screening/runs/:id', (req, res) => {
    const user = req.user as AuthUser;
    const run = db.prepare('SELECT * FROM screening_runs WHERE id = ?').get(routeParam(req)) as Row | undefined;
    if (!run) throw createError(404, 'Screening run not found.');
    assertPatientAccess(db, user, run.patient_id);
    res.json({
      run: { ...run, regimen_snapshot: jsonParse(run.regimen_snapshot, []), summary: jsonParse(run.summary, {}) },
      medicines: db.prepare('SELECT * FROM screening_run_medicines WHERE run_id = ?').all(run.id),
      findings: db.prepare('SELECT * FROM screening_findings WHERE run_id = ? ORDER BY tier,severity').all(run.id),
    });
  });

  function screeningFindingsResponse(req: Parameters<RequestHandler>[0], res: Parameters<RequestHandler>[1]) {
    const user = req.user as AuthUser;
    const scope = scoped(db, user, queryString(req.query.patientId) || undefined);
    const fr = scopeClause(scope, 'r.patient_id');
    const where = [fr.clause];
    const params: any[] = [...fr.params];
    const tier = queryString(req.query.tier);
    const severity = queryString(req.query.severity);
    if (tier) { where.push('f.tier = ?'); params.push(tier); }
    if (severity) { where.push('LOWER(f.severity) = LOWER(?)'); params.push(severity); }
    const { page, limit, offset } = paginate(req.query.page, req.query.limit, 50);
    const clause = where.join(' AND ');
    const total = Number((db.prepare(`SELECT COUNT(*) AS c FROM screening_findings f JOIN screening_runs r ON r.id=f.run_id WHERE ${clause}`).get(...params) as { c: number }).c);
    const items = db.prepare(`
      SELECT f.*,r.created_at AS screening_date,r.tier AS run_tier FROM screening_findings f
      JOIN screening_runs r ON r.id=f.run_id WHERE ${clause}
      ORDER BY r.created_at DESC,f.created_at DESC LIMIT ? OFFSET ?
    `).all(...params, limit, offset);
    return { items, total, page, limit, pages: Math.ceil(total / limit), safetyNote: 'No matching record does not mean the combination is safe.' };
  }

  router.get('/screening/findings', (req, res) => res.json(screeningFindingsResponse(req, res)));
  router.get('/screening/results', (req, res) => res.json(screeningFindingsResponse(req, res)));

  router.post('/reconciliation/run', requireWrite(), validateBody(reconciliationSchema), asyncRoute((req, res) => {
    const user = req.user as AuthUser;
    const body = req.body as z.infer<typeof reconciliationSchema>;
    res.status(201).json(performReconciliation(db, cfg, user, { patientId: body.patientId, prescriptionIds: body.prescriptionIds }, req.ip));
  }));

  router.get('/reconciliation/runs', (req, res) => {
    const user = req.user as AuthUser;
    const scope = scoped(db, user, queryString(req.query.patientId) || undefined);
    const { clause, params } = scopeClause(scope, 'patient_id');
    const items = db.prepare(`SELECT * FROM reconciliation_runs WHERE ${clause} ORDER BY created_at DESC LIMIT 30`).all(...params) as Row[];
    res.json({ items: items.map((row) => ({ ...row, prescription_ids: jsonParse(row.prescription_ids, []), summary: jsonParse(row.summary, {}) })) });
  });

  router.get('/reconciliation/latest', (req, res) => {
    const user = req.user as AuthUser;
    const scope = scoped(db, user, queryString(req.query.patientId) || undefined);
    const { clause, params } = scopeClause(scope, 'patient_id');
    const run = db.prepare(`SELECT * FROM reconciliation_runs WHERE ${clause} ORDER BY created_at DESC LIMIT 1`).get(...params) as Row | undefined;
    if (!run) return res.json({ run: null, findings: [] });
    return res.json({ run: { ...run, prescription_ids: jsonParse(run.prescription_ids, []), summary: jsonParse(run.summary, {}) }, findings: db.prepare('SELECT * FROM reconciliation_findings WHERE run_id = ? ORDER BY finding_type').all(run.id) });
  });

  router.get('/reconciliation/runs/:id', (req, res) => {
    const user = req.user as AuthUser;
    const run = db.prepare('SELECT * FROM reconciliation_runs WHERE id = ?').get(routeParam(req)) as Row | undefined;
    if (!run) throw createError(404, 'Reconciliation run not found.');
    assertPatientAccess(db, user, run.patient_id);
    res.json({
      run: { ...run, prescription_ids: jsonParse(run.prescription_ids, []), summary: jsonParse(run.summary, {}) },
      findings: db.prepare('SELECT * FROM reconciliation_findings WHERE run_id = ? ORDER BY finding_type').all(run.id),
      screening: run.screening_run_id ? db.prepare('SELECT * FROM screening_runs WHERE id = ?').get(run.screening_run_id) : null,
    });
  });

  router.get('/digital-twin/timeline', (req, res) => {
    const user = req.user as AuthUser;
    res.json({ items: getTimeline(db, user, queryString(req.query.patientId) || undefined, 100) });
  });

  router.get('/digital-twin/snapshots', (req, res) => {
    const user = req.user as AuthUser;
    const scope = scoped(db, user, queryString(req.query.patientId) || undefined);
    const { clause, params } = scopeClause(scope, 'patient_id');
    const items = db.prepare(`SELECT id,patient_id,version,reason,checksum,created_by,created_at FROM digital_twin_snapshots WHERE ${clause} ORDER BY version DESC`).all(...params);
    res.json({ items, immutable: true });
  });

  router.post('/digital-twin/snapshots', requireWrite(), validateBody(snapshotSchema), asyncRoute((req, res) => {
    const user = req.user as AuthUser;
    const body = req.body as z.infer<typeof snapshotSchema>;
    res.status(201).json({ snapshot: createSnapshot(db, user, body.patientId, body.reason, req.ip) });
  }));

  router.get('/digital-twin/snapshots/:id', (req, res) => {
    const user = req.user as AuthUser;
    const row = db.prepare('SELECT * FROM digital_twin_snapshots WHERE id = ?').get(routeParam(req)) as Row | undefined;
    if (!row) throw createError(404, 'Snapshot not found.');
    assertPatientAccess(db, user, row.patient_id);
    res.json({ snapshot: { ...row, snapshot: jsonParse(row.snapshot_json, {}) } });
  });

  router.post('/digital-twin/compare', validateBody(compareSchema), (req, res) => {
    const user = req.user as AuthUser;
    const body = req.body as z.infer<typeof compareSchema>;
    res.json(compareSnapshots(db, user, body.snapshotAId, body.snapshotBId));
  });

  router.get('/symptoms/summary', (req, res) => {
    const user = req.user as AuthUser;
    const scope = scoped(db, user, queryString(req.query.patientId) || undefined);
    const { clause, params } = scopeClause(scope, 'patient_id');
    const bySymptom = db.prepare(`SELECT symptom,COUNT(*) AS count FROM symptoms WHERE ${clause} GROUP BY symptom ORDER BY count DESC`).all(...params);
    const bySeverity = db.prepare(`SELECT severity,COUNT(*) AS count FROM symptoms WHERE ${clause} GROUP BY severity`).all(...params);
    const recent = db.prepare(`SELECT * FROM symptoms WHERE ${clause} ORDER BY logged_at DESC LIMIT 8`).all(...params);
    const medicines = scope.all
      ? db.prepare("SELECT DISTINCT brand_name,ingredients FROM patient_medicines WHERE status='verified' LIMIT 12").all()
      : db.prepare(`SELECT DISTINCT brand_name,ingredients FROM patient_medicines WHERE ${clause} AND status='verified' LIMIT 12`).all(...params);
    res.json({ bySymptom, bySeverity, recent, medicines, warning: 'Temporal association only. This summary does not infer causality or provide a diagnosis.' });
  });

  router.get('/symptoms', (req, res) => {
    const user = req.user as AuthUser;
    const scope = scoped(db, user, queryString(req.query.patientId) || undefined);
    const { clause, params } = scopeClause(scope, 'patient_id');
    const days = Math.max(1, Math.min(365, Number(req.query.days) || 90));
    const since = dateDaysAgo(days);
    const items = db.prepare(`SELECT * FROM symptoms WHERE ${clause} AND logged_at >= ? ORDER BY logged_at DESC LIMIT 200`).all(...params, since);
    res.json({ items, days });
  });

  router.post('/symptoms', requireWrite(), validateBody(symptomSchema), asyncRoute((req, res) => {
    const user = req.user as AuthUser;
    const body = req.body as z.infer<typeof symptomSchema>;
    const patientId = resolvePatientId(db, user, body.patientId);
    const symptomId = id('symptom');
    const loggedAt = body.loggedAt || nowIso();
    db.prepare('INSERT INTO symptoms (id,patient_id,symptom,severity,notes,logged_at,created_by,created_at) VALUES (?,?,?,?,?,?,?,?)')
      .run(symptomId, patientId, body.symptom, body.severity, body.notes || null, loggedAt, user.id, nowIso());
    for (const medicine of getVerifiedRegimen(db, patientId).slice(0, 8)) {
      db.prepare('INSERT INTO symptom_medicine_links (id,symptom_id,patient_medicine_id,relationship,created_at) VALUES (?,?,?,?,?)')
        .run(id('sml'), symptomId, medicine.id, 'temporal_association_only', nowIso());
    }
    logAudit(db, user, 'symptom.logged', 'symptoms', symptomId, { patientId, severity: body.severity }, req.ip);
    res.status(201).json({ symptom: db.prepare('SELECT * FROM symptoms WHERE id = ?').get(symptomId) });
  }));

  router.delete('/symptoms/:id', requireWrite(), asyncRoute((req, res) => {
    const user = req.user as AuthUser;
    const row = db.prepare('SELECT * FROM symptoms WHERE id = ?').get(routeParam(req)) as Row | undefined;
    if (!row) throw createError(404, 'Symptom log not found.');
    assertPatientAccess(db, user, row.patient_id);
    if (row.created_by !== user.id && !['admin', 'clinical_reviewer'].includes(user.role)) throw createError(403, 'You cannot remove this log.');
    db.prepare('DELETE FROM symptoms WHERE id = ?').run(row.id);
    logAudit(db, user, 'symptom.deleted', 'symptoms', row.id, {}, req.ip);
    res.json({ ok: true });
  }));

  router.get('/schedules', (req, res) => {
    const user = req.user as AuthUser;
    const scope = scoped(db, user, queryString(req.query.patientId) || undefined);
    for (const patientId of (scope.all ? (db.prepare('SELECT id FROM patients').all() as { id: string }[]).map((r) => r.id) : scope.ids)) ensureTodayDoseLogs(db, patientId);
    const { clause, params } = scopeClause(scope, 'patient_id');
    const items = db.prepare(`SELECT * FROM schedules WHERE ${clause} ORDER BY active DESC,time_of_day`).all(...params);
    res.json({ items, note: 'Reminder schedules do not change prescribed doses.' });
  });

  router.post('/schedules', requireWrite(), validateBody(scheduleSchema), asyncRoute((req, res) => {
    const user = req.user as AuthUser;
    const body = req.body as z.infer<typeof scheduleSchema>;
    const medicine = db.prepare("SELECT * FROM patient_medicines WHERE id = ? AND status='verified'").get(body.patientMedicineId) as Row | undefined;
    if (!medicine) throw createError(400, 'Choose a verified medication record.');
    const patientId = resolvePatientId(db, user, body.patientId || medicine.patient_id);
    if (medicine.patient_id !== patientId) throw createError(400, 'The medication does not belong to the selected patient.');
    const scheduleId = id('schedule');
    db.prepare(`INSERT INTO schedules (id,patient_id,patient_medicine_id,medicine_name,dosage,time_of_day,instructions,timezone,active,created_by,created_at,updated_at) VALUES (?,?,?,?,?,?,?,'Asia/Kolkata',1,?,?,?)`)
      .run(scheduleId, patientId, medicine.id, medicine.brand_name, medicine.dosage, body.timeOfDay, body.instructions || 'Reminder only; follow the original prescription.', user.id, nowIso(), nowIso());
    ensureTodayDoseLogs(db, patientId);
    logAudit(db, user, 'schedule.created', 'schedules', scheduleId, { patientId, timeOfDay: body.timeOfDay }, req.ip);
    res.status(201).json({ schedule: db.prepare('SELECT * FROM schedules WHERE id = ?').get(scheduleId) });
  }));

  router.patch('/schedules/:id', requireWrite(), validateBody(schedulePatchSchema), asyncRoute((req, res) => {
    const user = req.user as AuthUser;
    const row = db.prepare('SELECT * FROM schedules WHERE id = ?').get(routeParam(req)) as Row | undefined;
    if (!row) throw createError(404, 'Schedule not found.');
    assertPatientAccess(db, user, row.patient_id);
    const body = req.body as z.infer<typeof schedulePatchSchema>;
    db.prepare('UPDATE schedules SET active=?,time_of_day=?,instructions=?,updated_at=? WHERE id=?')
      .run(body.active === undefined ? row.active : Number(body.active), body.timeOfDay ?? row.time_of_day, body.instructions ?? row.instructions, nowIso(), row.id);
    logAudit(db, user, 'schedule.updated', 'schedules', row.id, body, req.ip);
    res.json({ schedule: db.prepare('SELECT * FROM schedules WHERE id = ?').get(row.id) });
  }));

  router.get('/dose-logs', (req, res) => {
    const user = req.user as AuthUser;
    const scope = scoped(db, user, queryString(req.query.patientId) || undefined);
    for (const patientId of (scope.all ? (db.prepare('SELECT id FROM patients').all() as { id: string }[]).map((r) => r.id) : scope.ids)) ensureTodayDoseLogs(db, patientId);
    const { clause, params } = scopeClause(scope, 'dl.patient_id');
    const date = queryString(req.query.date);
    const where = [clause];
    const values: any[] = [...params];
    if (date) { where.push('substr(dl.scheduled_for,1,10) = ?'); values.push(date); }
    const items = db.prepare(`
      SELECT dl.*,s.medicine_name,s.dosage,s.time_of_day FROM dose_logs dl JOIN schedules s ON s.id=dl.schedule_id
      WHERE ${where.join(' AND ')} ORDER BY dl.scheduled_for DESC LIMIT 200
    `).all(...values);
    res.json({ items });
  });

  router.post('/dose-logs', requireWrite(), validateBody(doseLogSchema), asyncRoute((req, res) => {
    const user = req.user as AuthUser;
    const body = req.body as z.infer<typeof doseLogSchema>;
    const schedule = db.prepare('SELECT * FROM schedules WHERE id = ?').get(body.scheduleId) as Row | undefined;
    if (!schedule) throw createError(404, 'Schedule not found.');
    assertPatientAccess(db, user, schedule.patient_id);
    const logId = id('dose');
    db.prepare(`INSERT INTO dose_logs (id,schedule_id,patient_id,scheduled_for,status,logged_at,created_by,notes,created_at) VALUES (?,?,?,?,?,?,?,?,?)
      ON CONFLICT(schedule_id,scheduled_for) DO UPDATE SET status=excluded.status,logged_at=excluded.logged_at,notes=excluded.notes`)
      .run(logId, schedule.id, schedule.patient_id, body.scheduledFor, body.status, body.status === 'pending' ? null : nowIso(), user.id, body.notes || null, nowIso());
    logAudit(db, user, 'dose.logged', 'dose_logs', logId, { status: body.status }, req.ip);
    res.status(201).json({ ok: true });
  }));

  router.patch('/dose-logs/:id', requireWrite(), validateBody(doseLogPatchSchema), asyncRoute((req, res) => {
    const user = req.user as AuthUser;
    const row = db.prepare('SELECT * FROM dose_logs WHERE id = ?').get(routeParam(req)) as Row | undefined;
    if (!row) throw createError(404, 'Dose log not found.');
    assertPatientAccess(db, user, row.patient_id);
    const body = req.body as z.infer<typeof doseLogPatchSchema>;
    db.prepare('UPDATE dose_logs SET status=?,logged_at=?,notes=?,created_by=? WHERE id=?')
      .run(body.status, body.status === 'pending' ? null : nowIso(), body.notes ?? row.notes, user.id, row.id);
    logAudit(db, user, 'dose.status_updated', 'dose_logs', row.id, body, req.ip);
    res.json({ doseLog: db.prepare('SELECT * FROM dose_logs WHERE id = ?').get(row.id) });
  }));

  router.get('/adherence', (req, res) => {
    const user = req.user as AuthUser;
    const scope = scoped(db, user, queryString(req.query.patientId) || undefined);
    const stats = adherenceStats(db, scope);
    const { clause, params } = scopeClause(scope, 'patient_id');
    const trend = Array.from({ length: 7 }, (_, index) => dateDaysAgo(6 - index)).map((day) => ({
      day,
      taken: Number((db.prepare(`SELECT COUNT(*) AS c FROM dose_logs WHERE ${clause} AND substr(scheduled_for,1,10)=? AND status='taken'`).get(...params, day) as { c: number }).c),
      missed: Number((db.prepare(`SELECT COUNT(*) AS c FROM dose_logs WHERE ${clause} AND substr(scheduled_for,1,10)=? AND status='missed'`).get(...params, day) as { c: number }).c),
    }));
    res.json({ ...stats, trend, note: 'Adherence is a record of logged statuses, not a clinical judgement.' });
  });

  return router;
}
