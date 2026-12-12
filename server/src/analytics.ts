import type { MedTraceDb } from './db';
import type { AppConfig } from './config';
import type { AuthUser, PatientScope } from './types';
import { assertPatientAccess, getPatientScope, scopeClause } from './access';
import { adherenceStats, ensureTodayDoseLogs, type Row } from './services';
import { dateDaysAgo, displayIngredients, jsonParse, monthKeys, splitIngredients } from './utils';

function scoped(db: MedTraceDb, user: AuthUser, patientId?: string): PatientScope {
  if (patientId) {
    assertPatientAccess(db, user, patientId);
    return { all: false, ids: [patientId] };
  }
  return getPatientScope(db, user);
}

function count(db: MedTraceDb, sql: string, params: any[] = []): number {
  const row = db.prepare(sql).get(...params) as { c: number | bigint };
  return Number(row.c || 0);
}

function groupRows(db: MedTraceDb, sql: string, params: any[] = []): Row[] {
  return db.prepare(sql).all(...params) as Row[];
}

function monthLabel(key: string): string {
  return new Date(`${key}-01T00:00:00Z`).toLocaleString('en', { month: 'short', timeZone: 'UTC' });
}

function fillMonths(rows: Row[], months: string[]): { month: string; label: string; count: number }[] {
  const map = new Map(rows.map((row) => [String(row.month), Number(row.count || 0)]));
  return months.map((month) => ({ month, label: monthLabel(month), count: map.get(month) || 0 }));
}

export function getAnalyticsOverview(db: MedTraceDb, cfg: AppConfig, user: AuthUser, patientId?: string) {
  const scope = scoped(db, user, patientId);
  const pm = scopeClause(scope, 'patient_id');
  const p = scopeClause(scope, 'patient_id');
  const r = scopeClause(scope, 'r.patient_id');
  const prx = scopeClause(scope, 'p.patient_id');
  const dl = scopeClause(scope, 'patient_id');
  const sym = scopeClause(scope, 'patient_id');
  const snap = scopeClause(scope, 'patient_id');

  // Create today's pending logs for active schedules so adherence reflects real reminder state.
  const patientIds = scope.all
    ? (db.prepare('SELECT id FROM patients WHERE status != ? LIMIT 100').all('archived') as { id: string }[]).map((row) => row.id)
    : scope.ids;
  for (const id of patientIds) ensureTodayDoseLogs(db, id);

  const activeMedicines = count(db, `SELECT COUNT(*) AS c FROM patient_medicines WHERE status='verified' AND end_date IS NULL AND ${pm.clause}`, pm.params);
  const pendingVerifications = count(db, `SELECT COUNT(*) AS c FROM ocr_candidates c JOIN prescriptions p ON p.id=c.prescription_id WHERE c.status='pending' AND ${prx.clause}`, prx.params);
  const prescriptions = count(db, `SELECT COUNT(*) AS c FROM prescriptions WHERE ${p.clause}`, p.params);
  const findings = count(db, `SELECT COUNT(*) AS c FROM screening_findings f JOIN screening_runs r ON r.id=f.run_id WHERE ${r.clause}`, r.params);
  const highFindings = count(db, `SELECT COUNT(*) AS c FROM screening_findings f JOIN screening_runs r ON r.id=f.run_id WHERE LOWER(f.severity) IN ('high','red') AND ${r.clause}`, r.params);
  const symptoms = count(db, `SELECT COUNT(*) AS c FROM symptoms WHERE ${sym.clause}`, sym.params);
  const snapshots = count(db, `SELECT COUNT(*) AS c FROM digital_twin_snapshots WHERE ${snap.clause}`, snap.params);
  const adherence = adherenceStats(db, scope);
  const verificationBreakdown = groupRows(db, `SELECT c.status, COUNT(*) AS count FROM ocr_candidates c JOIN prescriptions p ON p.id=c.prescription_id WHERE ${prx.clause} GROUP BY c.status`, prx.params);
  const findingsBySeverity = groupRows(db, `SELECT LOWER(f.severity) AS severity, COUNT(*) AS count FROM screening_findings f JOIN screening_runs r ON r.id=f.run_id WHERE ${r.clause} GROUP BY LOWER(f.severity)`, r.params);

  const recentPrescriptions = groupRows(db, `SELECT id,file_name,prescription_date,doctor_name,status,ocr_engine,ocr_confidence,created_at FROM prescriptions WHERE ${p.clause} ORDER BY created_at DESC LIMIT 6`, p.params);
  const upcomingSchedule = groupRows(db, `SELECT id,medicine_name,dosage,time_of_day,instructions,active FROM schedules WHERE active=1 AND ${dl.clause} ORDER BY time_of_day LIMIT 6`, dl.params);
  const recentFindings = groupRows(db, `SELECT f.*,r.created_at AS screening_date FROM screening_findings f JOIN screening_runs r ON r.id=f.run_id WHERE ${r.clause} ORDER BY r.created_at DESC, f.created_at DESC LIMIT 6`, r.params);

  const recentActivityWhere = user.role === 'admin' || user.role === 'clinical_reviewer' ? '1=1' : 'actor_id = ?';
  const recentActivityParams = user.role === 'admin' || user.role === 'clinical_reviewer' ? [] : [user.id];
  const recentActivity = groupRows(db, `SELECT id,actor_role,action,entity_type,entity_id,details,created_at FROM audit_logs WHERE ${recentActivityWhere} ORDER BY created_at DESC LIMIT 8`, recentActivityParams)
    .map((row) => ({ ...row, details: jsonParse(row.details, {}) }));

  const medicineRows = db.prepare('SELECT ingredients FROM medicines WHERE is_active=1').all() as { ingredients: string }[];
  const uniqueIngredients = new Set<string>();
  for (const row of medicineRows) for (const ingredient of splitIngredients(row.ingredients)) uniqueIngredients.add(ingredient);
  const datasetCoverage = {
    medicines: count(db, 'SELECT COUNT(*) AS c FROM medicines WHERE is_active=1'),
    uniqueIngredients: uniqueIngredients.size,
    tier1ApprovedRules: count(db, "SELECT COUNT(*) AS c FROM interaction_rules WHERE status='approved'"),
    tier2ReferencePairs: count(db, 'SELECT COUNT(*) AS c FROM interaction_pairs'),
    provenance: 'Local demonstration subsets; full external datasets are not bundled.',
  };

  const integrationStatus = groupRows(db, 'SELECT service,label,status,configured,detail,updated_at FROM integration_status ORDER BY service');
  let roleSpecific: Row = {};
  if (user.role === 'admin') {
    roleSpecific = {
      users: count(db, 'SELECT COUNT(*) AS c FROM users'),
      activeUsers: count(db, 'SELECT COUNT(*) AS c FROM users WHERE active=1'),
      patients: count(db, 'SELECT COUNT(*) AS c FROM patients'),
      auditEvents: count(db, 'SELECT COUNT(*) AS c FROM audit_logs'),
      userRoleCounts: groupRows(db, 'SELECT role, COUNT(*) AS count FROM users GROUP BY role'),
      userManagement: groupRows(db, 'SELECT id,name,email,role,active,created_at,last_login_at FROM users ORDER BY created_at LIMIT 8'),
      systemActivity: recentActivity,
    };
  } else if (user.role === 'clinical_reviewer') {
    roleSpecific = {
      pendingCandidates: pendingVerifications,
      approvedRules: datasetCoverage.tier1ApprovedRules,
      ruleCandidates: count(db, "SELECT COUNT(*) AS c FROM rule_candidates WHERE status='pending'"),
      reconciliationRuns: count(db, `SELECT COUNT(*) AS c FROM reconciliation_runs WHERE ${scopeClause(scope, 'patient_id').clause}`, scopeClause(scope, 'patient_id').params),
      duplicateIngredientAlerts: count(db, `SELECT COUNT(*) AS c FROM reconciliation_findings f JOIN reconciliation_runs r ON r.id=f.run_id WHERE f.finding_type='duplicate_ingredient' AND ${r.clause}`, r.params),
    };
  } else if (user.role === 'caregiver') {
    roleSpecific = { authorizedPatients: scope.ids.length, accessMode: 'Read-only, consent-scoped' };
  } else {
    roleSpecific = { ownPatientRecords: scope.ids.length, accessMode: 'Own record' };
  }

  return {
    role: user.role,
    scope,
    cards: {
      activeMedicines, pendingVerifications, prescriptions, findings, highFindings,
      symptoms, snapshots, missedDoses: adherence.missed, adherenceRate: adherence.adherenceRate,
    },
    adherence,
    verificationBreakdown,
    findingsBySeverity,
    recentPrescriptions,
    recentFindings,
    upcomingSchedule,
    recentActivity,
    datasetCoverage,
    integrationStatus,
    roleSpecific,
    safetyNotice: 'Academic decision-support prototype. Absence of a matching reference record does not establish safety.',
    generatedAt: new Date().toISOString(),
  };
}

export function getAnalyticsTrends(db: MedTraceDb, cfg: AppConfig, user: AuthUser, patientId?: string) {
  const scope = scoped(db, user, patientId);
  const months = monthKeys(6);
  const p = scopeClause(scope, 'patient_id');
  const r = scopeClause(scope, 'patient_id');
  const rec = scopeClause(scope, 'patient_id');
  const pm = scopeClause(scope, 'patient_id');
  const prx = scopeClause(scope, 'p.patient_id');
  const fr = scopeClause(scope, 'r.patient_id');
  const dl = scopeClause(scope, 'patient_id');

  const prescriptionTrends = fillMonths(groupRows(db, `SELECT substr(created_at,1,7) AS month, COUNT(*) AS count FROM prescriptions WHERE ${p.clause} GROUP BY month`, p.params), months);
  const screeningTrends = fillMonths(groupRows(db, `SELECT substr(created_at,1,7) AS month, COUNT(*) AS count FROM screening_runs WHERE ${r.clause} GROUP BY month`, r.params), months);
  const reconciliationTrends = fillMonths(groupRows(db, `SELECT substr(created_at,1,7) AS month, COUNT(*) AS count FROM reconciliation_runs WHERE ${rec.clause} GROUP BY month`, rec.params), months);
  const medicationChanges = fillMonths(groupRows(db, `SELECT substr(created_at,1,7) AS month, COUNT(*) AS count FROM patient_medicines WHERE ${pm.clause} GROUP BY month`, pm.params), months);
  const verificationStatus = groupRows(db, `SELECT c.status, COUNT(*) AS count FROM ocr_candidates c JOIN prescriptions p ON p.id=c.prescription_id WHERE ${prx.clause} GROUP BY c.status`, prx.params);
  const interactionSeverity = groupRows(db, `SELECT LOWER(f.severity) AS severity, COUNT(*) AS count FROM screening_findings f JOIN screening_runs r ON r.id=f.run_id WHERE ${fr.clause} GROUP BY LOWER(f.severity)`, fr.params);

  const days = Array.from({ length: 7 }, (_, index) => dateDaysAgo(6 - index));
  const adherenceRows = groupRows(db, `SELECT substr(scheduled_for,1,10) AS day, status, COUNT(*) AS count FROM dose_logs WHERE ${dl.clause} GROUP BY day,status`, dl.params);
  const adherenceTrend = days.map((day) => ({
    day,
    label: new Date(`${day}T00:00:00Z`).toLocaleDateString('en', { weekday: 'short', timeZone: 'UTC' }),
    taken: Number(adherenceRows.find((row) => row.day === day && row.status === 'taken')?.count || 0),
    missed: Number(adherenceRows.find((row) => row.day === day && row.status === 'missed')?.count || 0),
    pending: Number(adherenceRows.find((row) => row.day === day && row.status === 'pending')?.count || 0),
  }));

  const symptomTrends = fillMonths(groupRows(db, `SELECT substr(logged_at,1,7) AS month, COUNT(*) AS count FROM symptoms WHERE ${scopeClause(scope, 'patient_id').clause} GROUP BY month`, scopeClause(scope, 'patient_id').params), months);
  return { months, prescriptionTrends, screeningTrends, reconciliationTrends, medicationChanges, verificationStatus, interactionSeverity, adherenceTrend, symptomTrends };
}

export function displayIngredientList(value: string): string {
  return displayIngredients(value);
}
