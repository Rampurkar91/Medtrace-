import type { MedTraceDb } from './db';
import type { AppConfig } from './config';
import type { AuthUser, PatientScope, Role, Tier } from './types';
import { assertPatientAccess, getPatientScope, resolvePatientId, scopeClause } from './access';
import {
  createError, displayIngredients, id, jsonParse, jsonString, nowIso, pairKey, round,
  sha256, splitIngredients, todayInTimeZone, transaction,
} from './utils';

export type Row = Record<string, any>;

export function logAudit(
  db: MedTraceDb,
  actor: AuthUser | null,
  action: string,
  entityType: string,
  entityId: string | null,
  details: unknown = {},
  ip?: string,
): void {
  db.prepare(`INSERT INTO audit_logs (id,actor_id,actor_role,action,entity_type,entity_id,details,ip,created_at) VALUES (?,?,?,?,?,?,?,?,?)`)
    .run(id('audit'), actor?.id ?? null, actor?.role ?? null, action, entityType, entityId, jsonString(details), ip ?? null, nowIso());
}

export interface NotificationInput {
  title: string;
  body: string;
  type?: string;
  severity?: 'info' | 'success' | 'warning' | 'high';
  actionUrl?: string | null;
  patientId?: string | null;
}

export function notifyUser(db: MedTraceDb, userId: string, input: NotificationInput): void {
  db.prepare(`INSERT INTO notifications (id,user_id,patient_id,title,body,type,severity,action_url,created_at) VALUES (?,?,?,?,?,?,?,?,?)`)
    .run(id('note'), userId, input.patientId ?? null, input.title, input.body, input.type ?? 'info', input.severity ?? 'info', input.actionUrl ?? null, nowIso());
}

export function notifyRoles(db: MedTraceDb, roles: Role[], input: NotificationInput): void {
  if (!roles.length) return;
  const placeholders = roles.map(() => '?').join(',');
  const users = db.prepare(`SELECT id FROM users WHERE role IN (${placeholders}) AND active = 1`).all(...roles) as { id: string }[];
  for (const user of users) notifyUser(db, user.id, input);
}

export function addPrescriptionEvent(
  db: MedTraceDb,
  prescriptionId: string,
  eventType: string,
  fromStatus: string | null,
  toStatus: string | null,
  details: unknown,
  actorId: string | null,
): void {
  db.prepare(`INSERT INTO prescription_events (id,prescription_id,event_type,from_status,to_status,details,actor_id,created_at) VALUES (?,?,?,?,?,?,?,?)`)
    .run(id('rxevent'), prescriptionId, eventType, fromStatus, toStatus, jsonString(details), actorId, nowIso());
}

export interface RegimenItem extends Row {
  id: string;
  patient_id: string;
  prescription_id: string;
  brand_name: string;
  ingredients: string;
  dosage: string | null;
  frequency: string | null;
  verified_at: string;
}

export function getVerifiedRegimen(db: MedTraceDb, patientId: string): RegimenItem[] {
  return db.prepare(`
    SELECT * FROM patient_medicines
    WHERE patient_id = ? AND status = 'verified' AND end_date IS NULL
    ORDER BY created_at
  `).all(patientId) as RegimenItem[];
}

export function unverifiedCandidateCount(db: MedTraceDb, patientId: string): number {
  const row = db.prepare(`
    SELECT COUNT(*) AS c FROM ocr_candidates c
    JOIN prescriptions p ON p.id = c.prescription_id
    WHERE p.patient_id = ? AND c.status = 'pending'
  `).get(patientId) as { c: number };
  return Number(row.c);
}

export function maybeFinalizePrescription(db: MedTraceDb, prescriptionId: string, actor: AuthUser | null): Row | null {
  const prescription = db.prepare('SELECT * FROM prescriptions WHERE id = ?').get(prescriptionId) as Row | undefined;
  if (!prescription) return null;
  const counts = db.prepare(`
    SELECT
      SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) AS pending,
      SUM(CASE WHEN status = 'verified' THEN 1 ELSE 0 END) AS verified,
      SUM(CASE WHEN status = 'rejected' THEN 1 ELSE 0 END) AS rejected
    FROM ocr_candidates WHERE prescription_id = ?
  `).get(prescriptionId) as { pending: number | null; verified: number | null; rejected: number | null };
  const pending = Number(counts.pending || 0);
  const verified = Number(counts.verified || 0);
  if (pending > 0) return prescription;
  const nextStatus = verified > 0 ? 'verified' : (Number(counts.rejected || 0) > 0 ? 'rejected' : 'verification_required');
  if (prescription.status === nextStatus) return prescription;
  db.prepare('UPDATE prescriptions SET status = ?, finalized_at = ?, updated_at = ? WHERE id = ?')
    .run(nextStatus, nowIso(), nowIso(), prescriptionId);
  addPrescriptionEvent(db, prescriptionId, 'status_changed', prescription.status, nextStatus, { verified, rejected: Number(counts.rejected || 0) }, actor?.id ?? null);
  notifyRoles(db, ['clinical_reviewer', 'admin'], {
    title: 'Prescription verification complete',
    body: `Prescription ${prescription.file_name} is ${nextStatus.replace('_', ' ')}.`,
    type: 'verification',
    severity: nextStatus === 'rejected' ? 'warning' : 'success',
    actionUrl: '/app/prescriptions',
    patientId: prescription.patient_id,
  });
  return db.prepare('SELECT * FROM prescriptions WHERE id = ?').get(prescriptionId) as Row;
}

export interface CandidateCorrection {
  correctedName?: string;
  ingredient?: string;
  dosage?: string;
  frequency?: string;
  duration?: string;
  uncertain?: boolean;
}

export function verifyCandidate(db: MedTraceDb, user: AuthUser, candidateId: string, correction: CandidateCorrection = {}, ip?: string) {
  const candidate = db.prepare(`
    SELECT c.*, p.patient_id, p.file_name FROM ocr_candidates c
    JOIN prescriptions p ON p.id = c.prescription_id WHERE c.id = ?
  `).get(candidateId) as Row | undefined;
  if (!candidate) throw createError(404, 'OCR candidate not found.');
  assertPatientAccess(db, user, candidate.patient_id);
  if (candidate.status !== 'pending') throw createError(409, 'This candidate has already been reviewed.');
  const name = (correction.correctedName || candidate.corrected_name || candidate.raw_name || '').trim();
  const ingredient = (correction.ingredient || candidate.ingredient || '').trim();
  if (!name) throw createError(400, 'A medicine name is required before verification.');
  if (!ingredient) throw createError(400, 'At least one active ingredient is required before verification.');
  const now = nowIso();
  return transaction(db, () => {
    db.prepare(`UPDATE ocr_candidates SET corrected_name=?, ingredient=?, dosage=?, frequency=?, duration=?, uncertain=?, status='verified', reviewed_by=?, reviewed_at=? WHERE id=?`)
      .run(
        name,
        ingredient,
        correction.dosage ?? candidate.dosage ?? null,
        correction.frequency ?? candidate.frequency ?? null,
        correction.duration ?? candidate.duration ?? null,
        correction.uncertain === undefined ? Number(candidate.uncertain || 0) : Number(correction.uncertain),
        user.id,
        now,
        candidateId,
      );
    const patientMedicineId = id('pm');
    db.prepare(`
      INSERT INTO patient_medicines (id,patient_id,prescription_id,candidate_id,medicine_id,brand_name,ingredients,dosage,frequency,status,start_date,verified_by,verified_at,created_at)
      VALUES (?,?,?,?,?,?,?,?,?,'verified',?,?,?,?)
    `).run(
      patientMedicineId, candidate.patient_id, candidate.prescription_id, candidate.id, candidate.medicine_id ?? null,
      name, ingredient, correction.dosage ?? candidate.dosage ?? null, correction.frequency ?? candidate.frequency ?? null,
      now.slice(0, 10), user.id, now, now,
    );
    addPrescriptionEvent(db, candidate.prescription_id, 'candidate_verified', null, 'verified', { candidateId, name, ingredient }, user.id);
    const prescription = maybeFinalizePrescription(db, candidate.prescription_id, user);
    logAudit(db, user, 'ocr.candidate_verified', 'ocr_candidates', candidateId, { name, ingredient, prescriptionId: candidate.prescription_id }, ip);
    return {
      candidate: db.prepare('SELECT * FROM ocr_candidates WHERE id = ?').get(candidateId),
      patientMedicine: db.prepare('SELECT * FROM patient_medicines WHERE id = ?').get(patientMedicineId),
      prescription,
    };
  });
}

export function rejectCandidate(db: MedTraceDb, user: AuthUser, candidateId: string, reason: string, ip?: string) {
  if (!reason || reason.trim().length < 3) throw createError(400, 'Please provide a short rejection reason.');
  const candidate = db.prepare(`
    SELECT c.*, p.patient_id FROM ocr_candidates c JOIN prescriptions p ON p.id = c.prescription_id WHERE c.id = ?
  `).get(candidateId) as Row | undefined;
  if (!candidate) throw createError(404, 'OCR candidate not found.');
  assertPatientAccess(db, user, candidate.patient_id);
  if (candidate.status !== 'pending') throw createError(409, 'This candidate has already been reviewed.');
  return transaction(db, () => {
    db.prepare(`UPDATE ocr_candidates SET status='rejected', rejection_reason=?, reviewed_by=?, reviewed_at=? WHERE id=?`)
      .run(reason.trim(), user.id, nowIso(), candidateId);
    addPrescriptionEvent(db, candidate.prescription_id, 'candidate_rejected', null, 'rejected', { candidateId, reason }, user.id);
    const prescription = maybeFinalizePrescription(db, candidate.prescription_id, user);
    logAudit(db, user, 'ocr.candidate_rejected', 'ocr_candidates', candidateId, { reason, prescriptionId: candidate.prescription_id }, ip);
    return { candidate: db.prepare('SELECT * FROM ocr_candidates WHERE id = ?').get(candidateId), prescription };
  });
}

export function addManualCandidate(db: MedTraceDb, user: AuthUser, prescriptionId: string, payload: Record<string, unknown>, ip?: string) {
  const prescription = db.prepare('SELECT * FROM prescriptions WHERE id = ?').get(prescriptionId) as Row | undefined;
  if (!prescription) throw createError(404, 'Prescription not found.');
  assertPatientAccess(db, user, prescription.patient_id);
  const name = String(payload.rawName || '').trim();
  const ingredient = String(payload.ingredient || '').trim();
  if (!name || !ingredient) throw createError(400, 'Medicine name and active ingredient are required.');
  const candidateId = id('cand');
  db.prepare(`
    INSERT INTO ocr_candidates (id,prescription_id,raw_name,corrected_name,ingredient,dosage,frequency,duration,confidence,uncertain,status,line_text,created_at)
    VALUES (?,?,?,?,?,?,?,?,100,0,'pending',?,?)
  `).run(
    candidateId, prescriptionId, name, name, ingredient,
    payload.dosage ? String(payload.dosage) : null,
    payload.frequency ? String(payload.frequency) : null,
    payload.duration ? String(payload.duration) : null,
    'Manual entry — requires human verification.', nowIso(),
  );
  db.prepare('UPDATE prescriptions SET status = ?, updated_at = ? WHERE id = ?').run('verification_required', nowIso(), prescriptionId);
  addPrescriptionEvent(db, prescriptionId, 'candidate_added_manually', null, 'verification_required', { candidateId, name }, user.id);
  logAudit(db, user, 'ocr.candidate_added', 'ocr_candidates', candidateId, { name, ingredient }, ip);
  return db.prepare('SELECT * FROM ocr_candidates WHERE id = ?').get(candidateId);
}

export interface ScreeningOptions {
  patientId?: string;
  tier?: Tier;
  context?: string;
}

export function performScreening(db: MedTraceDb, cfg: AppConfig, user: AuthUser, options: ScreeningOptions = {}, ip?: string) {
  const patientId = resolvePatientId(db, user, options.patientId);
  const tier = options.tier || 'both';
  const regimen = getVerifiedRegimen(db, patientId);
  const unverified = unverifiedCandidateCount(db, patientId);
  if (regimen.length < 2) {
    throw createError(409, 'At least two verified medicines are required. Unverified OCR candidates are never screened.');
  }

  const ingredientToMedicines = new Map<string, string[]>();
  for (const item of regimen) {
    for (const ingredient of splitIngredients(item.ingredients)) {
      const list = ingredientToMedicines.get(ingredient) || [];
      list.push(item.brand_name);
      ingredientToMedicines.set(ingredient, list);
    }
  }
  const ingredients = Array.from(ingredientToMedicines.keys()).sort();
  const findings: Row[] = [];
  const now = nowIso();

  for (let i = 0; i < ingredients.length; i += 1) {
    for (let j = i + 1; j < ingredients.length; j += 1) {
      const a = ingredients[i];
      const b = ingredients[j];
      const key = pairKey(a, b);
      const medicinesA = ingredientToMedicines.get(a) || [a];
      const medicinesB = ingredientToMedicines.get(b) || [b];
      if (tier === 'tier1' || tier === 'both') {
        const rule = db.prepare(`SELECT * FROM interaction_rules WHERE pair_key = ? AND status = 'approved'`).get(key) as Row | undefined;
        if (rule) {
          findings.push({
            id: id('finding'), run_id: '', medicine_a: medicinesA[0], medicine_b: medicinesB[0],
            ingredient_a: a, ingredient_b: b, severity: rule.severity, description: rule.description,
            tier: 'tier1', evidence_source: rule.evidence_source, reference_url: rule.reference_url,
            source_record_id: rule.id, created_at: now,
          });
        }
      }
      if (tier === 'tier2' || tier === 'both') {
        const pair = db.prepare(`SELECT * FROM interaction_pairs WHERE pair_key = ? ORDER BY created_at DESC LIMIT 1`).get(key) as Row | undefined;
        if (pair) {
          findings.push({
            id: id('finding'), run_id: '', medicine_a: medicinesA[0], medicine_b: medicinesB[0],
            ingredient_a: a, ingredient_b: b, severity: String(pair.severity || 'review').toLowerCase(),
            description: pair.description, tier: 'tier2', evidence_source: pair.source,
            reference_url: pair.reference_url, source_record_id: pair.id, created_at: now,
          });
        }
      }
    }
  }

  const tier1Count = findings.filter((f) => f.tier === 'tier1').length;
  const tier2Count = findings.filter((f) => f.tier === 'tier2').length;
  const highCount = findings.filter((f) => ['high', 'red'].includes(String(f.severity).toLowerCase())).length;
  const summary = {
    totalFindings: findings.length,
    tier1: tier1Count,
    tier2: tier2Count,
    highPriority: highCount,
    verifiedMedicines: regimen.length,
    unverifiedCandidates: unverified,
    noMatchingRecord: findings.length === 0,
    safetyNote: 'No matching record in these local datasets does not mean the medication combination is safe. A qualified professional must review the full regimen.',
    deterministicEngine: 'SQLite pair lookup over verified active ingredients; no LLM-generated findings.',
  };
  const runId = id('screen');

  transaction(db, () => {
    db.prepare(`INSERT INTO screening_runs (id,patient_id,requested_by,tier,context,status,regimen_snapshot,summary,created_at,completed_at) VALUES (?,?,?,?,?,'completed',?,?,?,?)`)
      .run(runId, patientId, user.id, tier, options.context || 'manual', jsonString(regimen), jsonString(summary), now, now);
    for (const item of regimen) {
      db.prepare(`INSERT INTO screening_run_medicines (id,run_id,patient_medicine_id,brand_name,ingredients,dosage,created_at) VALUES (?,?,?,?,?,?,?)`)
        .run(id('srm'), runId, item.id, item.brand_name, item.ingredients, item.dosage ?? null, now);
    }
    for (const finding of findings) {
      finding.run_id = runId;
      db.prepare(`INSERT INTO screening_findings (id,run_id,medicine_a,medicine_b,ingredient_a,ingredient_b,severity,description,tier,evidence_source,reference_url,source_record_id,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`)
        .run(finding.id, runId, finding.medicine_a, finding.medicine_b, finding.ingredient_a, finding.ingredient_b,
          finding.severity, finding.description, finding.tier, finding.evidence_source, finding.reference_url ?? null,
          finding.source_record_id ?? null, now);
    }
    // Only prescriptions with no pending candidates advance to screening completed.
    db.prepare(`
      UPDATE prescriptions SET status = 'screening_completed', updated_at = ?
      WHERE patient_id = ? AND status = 'verified'
        AND id IN (SELECT prescription_id FROM patient_medicines WHERE patient_id = ? AND status = 'verified')
        AND id NOT IN (SELECT prescription_id FROM ocr_candidates WHERE status = 'pending')
    `).run(now, patientId, patientId);
    if (highCount > 0) {
      const patient = db.prepare('SELECT user_id FROM patients WHERE id = ?').get(patientId) as { user_id: string | null } | undefined;
      if (patient?.user_id) notifyUser(db, patient.user_id, {
        title: 'High-priority screening finding',
        body: `${highCount} high-priority reference finding(s) were recorded. Review evidence with a pharmacist.`,
        type: 'screening', severity: 'high', actionUrl: '/app/screening', patientId,
      });
      notifyRoles(db, ['clinical_reviewer', 'admin'], {
        title: 'High-priority screening finding',
        body: `${highCount} high-priority finding(s) require professional review.`,
        type: 'screening', severity: 'high', actionUrl: '/app/screening', patientId,
      });
    }
    logAudit(db, user, 'screening.run', 'screening_runs', runId, { patientId, tier, findings: findings.length }, ip);
  });

  const run = db.prepare('SELECT * FROM screening_runs WHERE id = ?').get(runId) as Row;
  return {
    run: { ...run, regimen_snapshot: jsonParse(run.regimen_snapshot, []), summary: jsonParse(run.summary, {}) },
    findings,
    summary,
    unverifiedCandidates: unverified,
    warning: unverified > 0 ? `${unverified} OCR candidate(s) remain unverified and were excluded from screening.` : null,
  };
}

export interface ReconciliationOptions {
  patientId?: string;
  prescriptionIds?: string[];
}

export function performReconciliation(db: MedTraceDb, cfg: AppConfig, user: AuthUser, options: ReconciliationOptions = {}, ip?: string) {
  const patientId = resolvePatientId(db, user, options.patientId);
  let prescriptions: Row[] = [];
  if (Array.isArray(options.prescriptionIds) && options.prescriptionIds.length >= 2) {
    const placeholders = options.prescriptionIds.map(() => '?').join(',');
    prescriptions = db.prepare(`SELECT * FROM prescriptions WHERE patient_id = ? AND id IN (${placeholders}) ORDER BY prescription_date, created_at`)
      .all(patientId, ...options.prescriptionIds) as Row[];
  } else {
    prescriptions = db.prepare(`
      SELECT p.* FROM prescriptions p
      JOIN patient_medicines pm ON pm.prescription_id = p.id
      WHERE p.patient_id = ? AND pm.status = 'verified'
      GROUP BY p.id HAVING COUNT(pm.id) > 0
      ORDER BY p.prescription_date, p.created_at LIMIT 2
    `).all(patientId) as Row[];
  }
  if (prescriptions.length < 2) throw createError(409, 'At least two prescriptions with verified medicines are required for reconciliation.');
  const older = prescriptions[0];
  const newer = prescriptions[prescriptions.length - 1];
  const olderMeds = db.prepare(`SELECT * FROM patient_medicines WHERE prescription_id = ? AND status = 'verified'`).all(older.id) as Row[];
  const newerMeds = db.prepare(`SELECT * FROM patient_medicines WHERE prescription_id = ? AND status = 'verified'`).all(newer.id) as Row[];
  const consolidated = getVerifiedRegimen(db, patientId);

  const ingredientMap = new Map<string, string[]>();
  for (const item of consolidated) {
    for (const ingredient of splitIngredients(item.ingredients)) {
      ingredientMap.set(ingredient, [...(ingredientMap.get(ingredient) || []), item.brand_name]);
    }
  }
  const ingredientSet = (items: Row[]) => {
    const set = new Set<string>();
    for (const item of items) for (const ingredient of splitIngredients(item.ingredients)) set.add(ingredient);
    return set;
  };
  const olderIngredients = ingredientSet(olderMeds);
  const newerIngredients = ingredientSet(newerMeds);
  const findings: Row[] = [];
  const now = nowIso();
  const warning = 'Omitted medicines require explicit human review. MedTrace never automatically discontinues an older medicine because it is absent from a newer prescription.';

  for (const [ingredient, brands] of ingredientMap.entries()) {
    if (brands.length > 1) findings.push({
      id: id('recfind'), finding_type: 'duplicate_ingredient', ingredient,
      medicine_a: brands[0], medicine_b: brands[1],
      description: `${displayIngredients(ingredient)} appears in ${brands.length} active verified entries (${brands.join(', ')}). Check for overlapping therapy.`,
      requires_human_review: 1,
    });
  }
  for (const ingredient of newerIngredients) {
    if (!olderIngredients.has(ingredient)) findings.push({
      id: id('recfind'), finding_type: 'newly_added', ingredient,
      medicine_a: (ingredientMap.get(ingredient) || [ingredient])[0], medicine_b: null,
      description: `${displayIngredients(ingredient)} appears in the newer prescription but not the older prescription.`,
      requires_human_review: 0,
    });
  }
  for (const ingredient of olderIngredients) {
    if (newerIngredients.has(ingredient)) {
      const oldBrands = olderMeds.filter((m) => splitIngredients(m.ingredients).includes(ingredient)).map((m) => m.brand_name);
      const newBrands = newerMeds.filter((m) => splitIngredients(m.ingredients).includes(ingredient)).map((m) => m.brand_name);
      findings.push({
        id: id('recfind'), finding_type: 'continuing', ingredient,
        medicine_a: oldBrands[0] || null, medicine_b: newBrands[0] || null,
        description: `${displayIngredients(ingredient)} is present in both selected prescriptions.`,
        requires_human_review: 0,
      });
      if (new Set([...oldBrands, ...newBrands]).size > 1) findings.push({
        id: id('recfind'), finding_type: 'overlapping', ingredient,
        medicine_a: oldBrands[0] || null, medicine_b: newBrands[0] || null,
        description: `${displayIngredients(ingredient)} is represented by more than one brand across the selected prescriptions.`,
        requires_human_review: 1,
      });
    } else {
      findings.push({
        id: id('recfind'), finding_type: 'omitted', ingredient,
        medicine_a: (ingredientMap.get(ingredient) || [ingredient])[0], medicine_b: null,
        description: `${displayIngredients(ingredient)} was in the older prescription but not the newer one. Human review is required; no medicine was discontinued automatically.`,
        requires_human_review: 1,
      });
    }
  }

  const summary = {
    selectedPrescriptions: prescriptions.length,
    olderPrescriptionId: older.id,
    newerPrescriptionId: newer.id,
    consolidatedMedicines: consolidated.length,
    duplicateIngredients: findings.filter((f) => f.finding_type === 'duplicate_ingredient').length,
    newlyAdded: findings.filter((f) => f.finding_type === 'newly_added').length,
    continuing: findings.filter((f) => f.finding_type === 'continuing').length,
    omitted: findings.filter((f) => f.finding_type === 'omitted').length,
    overlapping: findings.filter((f) => f.finding_type === 'overlapping').length,
    requiresHumanReview: findings.filter((f) => f.requires_human_review).length,
  };
  const runId = id('recon');
  transaction(db, () => {
    db.prepare(`INSERT INTO reconciliation_runs (id,patient_id,prescription_ids,older_prescription_id,newer_prescription_id,summary,warning,status,created_by,created_at) VALUES (?,?,?,?,?,?,?,'completed',?,?)`)
      .run(runId, patientId, jsonString(prescriptions.map((p) => p.id)), older.id, newer.id, jsonString(summary), warning, user.id, now);
    for (const finding of findings) {
      db.prepare(`INSERT INTO reconciliation_findings (id,run_id,finding_type,ingredient,medicine_a,medicine_b,description,requires_human_review,created_at) VALUES (?,?,?,?,?,?,?,?,?)`)
        .run(finding.id, runId, finding.finding_type, finding.ingredient, finding.medicine_a ?? null, finding.medicine_b ?? null, finding.description, finding.requires_human_review, now);
    }
    logAudit(db, user, 'reconciliation.run', 'reconciliation_runs', runId, summary, ip);
  });

  let screeningRun: Row | null = null;
  let screeningError: string | null = null;
  try {
    const result = performScreening(db, cfg, user, { patientId, tier: 'both', context: 'reconciliation' }, ip);
    screeningRun = result.run;
    db.prepare('UPDATE reconciliation_runs SET screening_run_id = ? WHERE id = ?').run(String(screeningRun.id), runId);
  } catch (error) {
    screeningError = error instanceof Error ? error.message : 'Screening was not run.';
  }

  const run = db.prepare('SELECT * FROM reconciliation_runs WHERE id = ?').get(runId) as Row;
  return {
    run: { ...run, prescription_ids: jsonParse(run.prescription_ids, []), summary: jsonParse(run.summary, {}), screening_error: screeningError },
    findings,
    summary,
    warning,
    screeningRun,
  };
}

export function createSnapshot(db: MedTraceDb, user: AuthUser, patientId: string | undefined, reason: string, ip?: string) {
  const resolvedPatientId = resolvePatientId(db, user, patientId);
  const patient = db.prepare('SELECT * FROM patients WHERE id = ?').get(resolvedPatientId) as Row | undefined;
  if (!patient) throw createError(404, 'Patient not found.');
  const versionRow = db.prepare('SELECT COALESCE(MAX(version),0) + 1 AS version FROM digital_twin_snapshots WHERE patient_id = ?').get(resolvedPatientId) as { version: number };
  const version = Number(versionRow.version);
  const snapshot = {
    generatedAt: nowIso(),
    version,
    reason,
    patient: {
      id: patient.id, patientCode: patient.patient_code, fullName: patient.full_name,
      dateOfBirth: patient.date_of_birth, bloodGroup: patient.blood_group,
      allergies: jsonParse(patient.allergies, []), conditions: jsonParse(patient.conditions, []),
    },
    medicines: getVerifiedRegimen(db, resolvedPatientId).map((m) => ({
      id: m.id, brandName: m.brand_name, ingredients: splitIngredients(m.ingredients),
      dosage: m.dosage, frequency: m.frequency, prescriptionId: m.prescription_id, verifiedAt: m.verified_at,
    })),
    prescriptions: db.prepare('SELECT id,file_name,prescription_date,doctor_name,status,created_at FROM prescriptions WHERE patient_id = ? ORDER BY created_at').all(resolvedPatientId),
    verificationHistory: db.prepare(`
      SELECT c.id,c.raw_name,c.corrected_name,c.ingredient,c.status,c.reviewed_at,c.rejection_reason,p.id AS prescription_id
      FROM ocr_candidates c JOIN prescriptions p ON p.id = c.prescription_id
      WHERE p.patient_id = ? AND c.status != 'pending' ORDER BY c.reviewed_at
    `).all(resolvedPatientId),
    reconciliationHistory: db.prepare('SELECT id,created_at,summary FROM reconciliation_runs WHERE patient_id = ? ORDER BY created_at').all(resolvedPatientId),
    screeningHistory: db.prepare('SELECT id,tier,created_at,summary FROM screening_runs WHERE patient_id = ? ORDER BY created_at').all(resolvedPatientId),
    provenance: 'Immutable local SQLite snapshot of verified records and event history. Demonstration data only.',
  };
  const snapshotJson = jsonString(snapshot);
  const snapshotId = id('snapshot');
  db.prepare(`INSERT INTO digital_twin_snapshots (id,patient_id,version,reason,snapshot_json,checksum,created_by,created_at) VALUES (?,?,?,?,?,?,?,?)`)
    .run(snapshotId, resolvedPatientId, version, reason || 'Manual snapshot', snapshotJson, sha256(snapshotJson), user.id, snapshot.generatedAt);
  logAudit(db, user, 'digital_twin.snapshot_created', 'digital_twin_snapshots', snapshotId, { version, reason }, ip);
  const row = db.prepare('SELECT * FROM digital_twin_snapshots WHERE id = ?').get(snapshotId) as Row;
  return { ...row, snapshot: jsonParse(row.snapshot_json, {}) };
}

export function compareSnapshots(db: MedTraceDb, user: AuthUser, snapshotAId: string, snapshotBId: string) {
  const a = db.prepare('SELECT * FROM digital_twin_snapshots WHERE id = ?').get(snapshotAId) as Row | undefined;
  const b = db.prepare('SELECT * FROM digital_twin_snapshots WHERE id = ?').get(snapshotBId) as Row | undefined;
  if (!a || !b) throw createError(404, 'One or both snapshots were not found.');
  assertPatientAccess(db, user, a.patient_id);
  assertPatientAccess(db, user, b.patient_id);
  if (a.patient_id !== b.patient_id) throw createError(400, 'Snapshots must belong to the same patient.');
  const snapA = jsonParse<Row>(a.snapshot_json, {});
  const snapB = jsonParse<Row>(b.snapshot_json, {});
  const map = (snapshot: Row): Map<string, Row> => new Map<string, Row>(
    ((snapshot.medicines || []) as Row[]).map((m: Row) => [
      `${(m.ingredients || []).join('|')}::${m.brandName}`, m,
    ] as [string, Row]),
  );
  const mapA = map(snapA);
  const mapB = map(snapB);
  const added = Array.from(mapB.keys()).filter((key) => !mapA.has(key)).map((key) => mapB.get(key));
  const removed = Array.from(mapA.keys()).filter((key) => !mapB.has(key)).map((key) => mapA.get(key));
  const modified: Row[] = [];
  for (const [key, valueB] of mapB.entries()) {
    const valueA = mapA.get(key);
    if (valueA && (valueA.dosage !== valueB.dosage || valueA.frequency !== valueB.frequency)) {
      modified.push({ before: valueA, after: valueB });
    }
  }
  return {
    snapshotA: { id: a.id, version: a.version, createdAt: a.created_at, checksum: a.checksum },
    snapshotB: { id: b.id, version: b.version, createdAt: b.created_at, checksum: b.checksum },
    added, removed, modified,
    prescriptionCountDelta: (snapB.prescriptions || []).length - (snapA.prescriptions || []).length,
    note: 'Snapshot comparison describes recorded changes only. It does not infer why a medicine changed or recommend an action.',
  };
}

export function getTimeline(db: MedTraceDb, user: AuthUser, patientId?: string, limit = 100): Row[] {
  const resolved = resolvePatientId(db, user, patientId);
  const events: Row[] = [];
  const prescriptions = db.prepare('SELECT * FROM prescriptions WHERE patient_id = ? ORDER BY created_at DESC LIMIT 50').all(resolved) as Row[];
  for (const p of prescriptions) events.push({
    type: 'prescription', title: `Prescription ${p.status.replace('_', ' ')}`, description: `${p.file_name} · ${p.doctor_name || 'Doctor not recorded'}`,
    timestamp: p.created_at, status: p.status, entityId: p.id,
  });
  const verifications = db.prepare(`
    SELECT c.*, p.id AS prescription_id FROM ocr_candidates c JOIN prescriptions p ON p.id = c.prescription_id
    WHERE p.patient_id = ? AND c.status != 'pending' ORDER BY c.reviewed_at DESC LIMIT 80
  `).all(resolved) as Row[];
  for (const c of verifications) events.push({
    type: 'verification', title: `Medicine ${c.status}`, description: `${c.corrected_name || c.raw_name} · ${displayIngredients(c.ingredient)}`,
    timestamp: c.reviewed_at || c.created_at, status: c.status, entityId: c.id,
  });
  for (const r of db.prepare('SELECT * FROM screening_runs WHERE patient_id = ? ORDER BY created_at DESC LIMIT 40').all(resolved) as Row[]) {
    const summary = jsonParse<Row>(r.summary, {});
    events.push({ type: 'screening', title: 'Interaction screening', description: `${summary.totalFindings || 0} deterministic finding(s) · ${r.tier}`, timestamp: r.created_at, status: r.status, entityId: r.id });
  }
  for (const r of db.prepare('SELECT * FROM reconciliation_runs WHERE patient_id = ? ORDER BY created_at DESC LIMIT 40').all(resolved) as Row[]) {
    events.push({ type: 'reconciliation', title: 'Reconciliation report', description: 'Verified prescriptions compared; omitted medicines flagged for human review.', timestamp: r.created_at, status: r.status, entityId: r.id });
  }
  for (const s of db.prepare('SELECT * FROM digital_twin_snapshots WHERE patient_id = ? ORDER BY created_at DESC LIMIT 40').all(resolved) as Row[]) {
    events.push({ type: 'snapshot', title: `Snapshot v${s.version}`, description: s.reason, timestamp: s.created_at, status: 'immutable', entityId: s.id });
  }
  for (const s of db.prepare('SELECT * FROM symptoms WHERE patient_id = ? ORDER BY logged_at DESC LIMIT 40').all(resolved) as Row[]) {
    events.push({ type: 'symptom', title: `Symptom logged`, description: `${s.symptom} · ${s.severity}`, timestamp: s.logged_at, status: s.severity, entityId: s.id });
  }
  return events.sort((a, b) => String(b.timestamp).localeCompare(String(a.timestamp))).slice(0, limit);
}

export function ensureTodayDoseLogs(db: MedTraceDb, patientId: string): Row[] {
  const date = todayInTimeZone();
  const schedules = db.prepare('SELECT * FROM schedules WHERE patient_id = ? AND active = 1').all(patientId) as Row[];
  for (const schedule of schedules) {
    const time = /^\d{2}:\d{2}$/.test(schedule.time_of_day) ? schedule.time_of_day : '09:00';
    db.prepare(`
      INSERT OR IGNORE INTO dose_logs (id,schedule_id,patient_id,scheduled_for,status,created_at)
      VALUES (?,?,?,?,'pending',?)
    `).run(id('dose'), schedule.id, patientId, `${date}T${time}:00`, nowIso());
  }
  return db.prepare(`SELECT * FROM dose_logs WHERE patient_id = ? AND scheduled_for LIKE ? ORDER BY scheduled_for`).all(patientId, `${date}%`) as Row[];
}

export function adherenceStats(db: MedTraceDb, scope: PatientScope) {
  const { clause, params } = scopeClause(scope);
  const counts = db.prepare(`SELECT
      SUM(CASE WHEN status = 'taken' THEN 1 ELSE 0 END) AS taken,
      SUM(CASE WHEN status = 'missed' THEN 1 ELSE 0 END) AS missed,
      SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) AS pending
    FROM dose_logs WHERE ${clause}`).get(...params) as Row;
  const taken = Number(counts.taken || 0);
  const missed = Number(counts.missed || 0);
  const pending = Number(counts.pending || 0);
  const decided = taken + missed;
  return { taken, missed, pending, adherenceRate: decided ? round((taken / decided) * 100, 1) : 0 };
}
