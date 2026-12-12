import type { MedTraceDb } from './db';
import type { AuthUser, PatientScope } from './types';
import { createError } from './utils';

export function getPatientScope(db: MedTraceDb, user: AuthUser): PatientScope {
  if (user.role === 'admin' || user.role === 'clinical_reviewer') return { all: true, ids: [] };
  if (user.role === 'patient') {
    const rows = db.prepare('SELECT id FROM patients WHERE user_id = ? AND status != ?').all(user.id, 'archived') as { id: string }[];
    return { all: false, ids: rows.map((row) => row.id) };
  }
  const rows = db.prepare(`
    SELECT patient_id AS id FROM caregiver_consents
    WHERE caregiver_user_id = ? AND status = 'approved'
      AND (expires_at IS NULL OR expires_at > ?)
  `).all(user.id, new Date().toISOString()) as { id: string }[];
  return { all: false, ids: rows.map((row) => row.id) };
}

export function scopeClause(scope: PatientScope, column = 'patient_id'): { clause: string; params: string[] } {
  if (scope.all) return { clause: '1=1', params: [] };
  if (!scope.ids.length) return { clause: '0=1', params: [] };
  return { clause: `${column} IN (${scope.ids.map(() => '?').join(',')})`, params: [...scope.ids] };
}

export function canAccessPatient(db: MedTraceDb, user: AuthUser, patientId: string): boolean {
  const scope = getPatientScope(db, user);
  if (scope.all) return true;
  return scope.ids.includes(patientId);
}

export function assertPatientAccess(db: MedTraceDb, user: AuthUser, patientId: string): void {
  if (!canAccessPatient(db, user, patientId)) {
    throw createError(403, 'You do not have permission to access this patient record.');
  }
}

export function resolvePatientId(db: MedTraceDb, user: AuthUser, requested?: unknown): string {
  const scope = getPatientScope(db, user);
  if (typeof requested === 'string' && requested) {
    assertPatientAccess(db, user, requested);
    return requested;
  }
  if (scope.all) {
    const first = db.prepare('SELECT id FROM patients WHERE status != ? ORDER BY created_at LIMIT 1').get('archived') as { id: string } | undefined;
    if (!first) throw createError(404, 'No patient record is available.');
    return first.id;
  }
  if (!scope.ids.length) throw createError(403, 'No authorized patient record is available for this account.');
  return scope.ids[0];
}
