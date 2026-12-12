import PDFDocument from 'pdfkit';
import type { MedTraceDb } from './db';
import type { AppConfig } from './config';
import type { AuthUser, PatientScope } from './types';
import { assertPatientAccess, getPatientScope, scopeClause } from './access';
import { createError, displayIngredients, id, nowIso, toCsv, truncate } from './utils';
import type { Row } from './services';

export type ReportType = 'medications' | 'interactions' | 'adherence' | 'reconciliation' | 'symptoms' | 'audit';
export type ReportFormat = 'csv' | 'pdf';

export interface ReportData {
  title: string;
  columns: string[];
  rows: unknown[][];
  patientId: string | null;
  scope: PatientScope;
  disclaimer: string;
}

function scoped(db: MedTraceDb, user: AuthUser, patientId?: string): PatientScope {
  if (patientId) {
    assertPatientAccess(db, user, patientId);
    return { all: false, ids: [patientId] };
  }
  return getPatientScope(db, user);
}

export function buildReportData(db: MedTraceDb, cfg: AppConfig, user: AuthUser, type: ReportType, patientId?: string): ReportData {
  const scope = scoped(db, user, patientId);
  const resolvedPatientId = patientId || (scope.ids.length === 1 ? scope.ids[0] : null);
  const patient = resolvedPatientId ? db.prepare('SELECT full_name,patient_code FROM patients WHERE id = ?').get(resolvedPatientId) as Row | undefined : undefined;
  const subject = patient ? `${patient.full_name} (${patient.patient_code})` : (scope.all ? 'All authorized patient records' : 'Authorized patient records');
  const disclaimer = 'MedTrace academic prototype — demonstration data. Not clinical advice. No matching record does not establish safety.';
  const title = `MedTrace ${type.replace('_', ' ')} report — ${subject}`;
  const pm = scopeClause(scope, 'pm.patient_id');
  const p = scopeClause(scope, 'p.patient_id');
  const r = scopeClause(scope, 'r.patient_id');
  const dl = scopeClause(scope, 'dl.patient_id');
  const sym = scopeClause(scope, 'patient_id');
  const rec = scopeClause(scope, 'r.patient_id');

  if (type === 'medications') {
    const rows = db.prepare(`
      SELECT pm.brand_name,pm.ingredients,pm.dosage,pm.frequency,p.file_name,p.prescription_date,pm.verified_at,pm.status
      FROM patient_medicines pm JOIN prescriptions p ON p.id=pm.prescription_id
      WHERE ${pm.clause} ORDER BY pm.created_at DESC
    `).all(...pm.params) as Row[];
    return {
      title, patientId: resolvedPatientId, scope, disclaimer,
      columns: ['Brand', 'Active ingredients', 'Dosage', 'Frequency', 'Prescription', 'Prescription date', 'Verified at', 'Status'],
      rows: rows.map((row) => [row.brand_name, displayIngredients(String(row.ingredients)), row.dosage, row.frequency, row.file_name, row.prescription_date, row.verified_at, row.status]),
    };
  }
  if (type === 'interactions') {
    const rows = db.prepare(`
      SELECT r.created_at AS screening_date,f.tier,f.medicine_a,f.medicine_b,f.ingredient_a,f.ingredient_b,f.severity,f.description,f.evidence_source,f.reference_url
      FROM screening_findings f JOIN screening_runs r ON r.id=f.run_id
      WHERE ${r.clause} ORDER BY r.created_at DESC,f.created_at DESC
    `).all(...r.params) as Row[];
    return {
      title, patientId: resolvedPatientId, scope, disclaimer,
      columns: ['Screening date', 'Tier', 'Medicine A', 'Medicine B', 'Ingredient A', 'Ingredient B', 'Severity', 'Description', 'Evidence source', 'Reference'],
      rows: rows.map((row) => [row.screening_date, row.tier, row.medicine_a, row.medicine_b, row.ingredient_a, row.ingredient_b, row.severity, row.description, row.evidence_source, row.reference_url]),
    };
  }
  if (type === 'adherence') {
    const rows = db.prepare(`
      SELECT dl.scheduled_for,s.medicine_name,s.dosage,dl.status,dl.logged_at,dl.notes
      FROM dose_logs dl JOIN schedules s ON s.id=dl.schedule_id
      WHERE ${dl.clause} ORDER BY dl.scheduled_for DESC
    `).all(...dl.params) as Row[];
    return {
      title, patientId: resolvedPatientId, scope, disclaimer,
      columns: ['Scheduled for', 'Medicine', 'Recorded dosage', 'Status', 'Logged at', 'Notes'],
      rows: rows.map((row) => [row.scheduled_for, row.medicine_name, row.dosage, row.status, row.logged_at, row.notes]),
    };
  }
  if (type === 'reconciliation') {
    const rows = db.prepare(`
      SELECT r.created_at,f.finding_type,f.ingredient,f.medicine_a,f.medicine_b,f.description,f.requires_human_review,r.warning
      FROM reconciliation_findings f JOIN reconciliation_runs r ON r.id=f.run_id
      WHERE ${rec.clause} ORDER BY r.created_at DESC,f.created_at DESC
    `).all(...rec.params) as Row[];
    return {
      title, patientId: resolvedPatientId, scope, disclaimer,
      columns: ['Run date', 'Finding', 'Ingredient', 'Medicine A', 'Medicine B', 'Description', 'Human review', 'Warning'],
      rows: rows.map((row) => [row.created_at, row.finding_type, displayIngredients(String(row.ingredient)), row.medicine_a, row.medicine_b, row.description, row.requires_human_review ? 'Required' : 'No', row.warning]),
    };
  }
  if (type === 'symptoms') {
    const rows = db.prepare(`SELECT logged_at,symptom,severity,notes,created_at FROM symptoms WHERE ${sym.clause} ORDER BY logged_at DESC`).all(...sym.params) as Row[];
    return {
      title, patientId: resolvedPatientId, scope, disclaimer,
      columns: ['Logged at', 'Symptom', 'Severity', 'Notes', 'Created at'],
      rows: rows.map((row) => [row.logged_at, row.symptom, row.severity, row.notes, row.created_at]),
    };
  }
  if (user.role !== 'admin') throw createError(403, 'Only administrators can export audit reports.');
  const rows = db.prepare(`SELECT created_at,actor_role,action,entity_type,entity_id,details,ip FROM audit_logs ORDER BY created_at DESC LIMIT 1000`).all() as Row[];
  return {
    title, patientId: null, scope, disclaimer,
    columns: ['Created at', 'Actor role', 'Action', 'Entity type', 'Entity ID', 'Details', 'IP'],
    rows: rows.map((row) => [row.created_at, row.actor_role, row.action, row.entity_type, row.entity_id, row.details, row.ip]),
  };
}

export function csvReport(data: ReportData): Buffer {
  const rows = [
    [data.title],
    [data.disclaimer],
    [`Generated at,${nowIso()}`],
    [],
    data.columns,
    ...data.rows,
  ];
  return Buffer.from(toCsv([], rows), 'utf8');
}

export function pdfReport(data: ReportData): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    try {
      const doc = new PDFDocument({ size: 'A4', margin: 40, info: { Title: data.title, Author: 'MedTrace' } });
      const chunks: Buffer[] = [];
      doc.on('data', (chunk: Buffer) => chunks.push(chunk));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);
      doc.rect(0, 0, 595, 82).fill('#245C3A');
      doc.rect(0, 82, 595, 7).fill('#F4D35E');
      doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(18).text('MedTrace', 40, 28);
      doc.font('Helvetica').fontSize(9).text('Medication Intelligence. Evidence You Can Trace.', 40, 54);
      doc.fillColor('#26352C').font('Helvetica-Bold').fontSize(14).text(data.title, 40, 108, { width: 515 });
      doc.font('Helvetica').fontSize(8).fillColor('#8B5E3C').text(data.disclaimer, 40, 138, { width: 515 });
      doc.fillColor('#26352C').text(`Generated: ${nowIso()}    Rows: ${data.rows.length}`, 40, 160);
      doc.moveDown(1);
      doc.font('Helvetica-Bold').fontSize(8).fillColor('#245C3A').text(data.columns.map((c) => truncate(c, 18)).join(' | '), 40, 195, { width: 515 });
      doc.moveTo(40, 212).lineTo(555, 212).strokeColor('#D6B38C').stroke();
      doc.font('Helvetica').fontSize(7).fillColor('#26352C');
      let y = 220;
      for (const row of data.rows.slice(0, 220)) {
        const line = row.map((cell) => truncate(String(cell ?? ''), 28)).join(' | ');
        doc.text(line, 40, y, { width: 515 });
        y += 14;
        if (y > 780) { doc.addPage(); y = 45; }
      }
      if (data.rows.length > 220) doc.text(`… ${data.rows.length - 220} additional rows omitted from PDF preview. Export CSV for the complete dataset.`, 40, y + 8, { width: 515 });
      doc.end();
    } catch (error) { reject(error); }
  });
}

export function recordReport(db: MedTraceDb, user: AuthUser, data: ReportData, type: ReportType, format: ReportFormat): Row {
  const reportId = id('report');
  db.prepare(`INSERT INTO reports (id,patient_id,title,report_type,format,filters_json,row_count,created_by,created_at) VALUES (?,?,?,?,?,?,?,?,?)`)
    .run(reportId, data.patientId, data.title, type, format, JSON.stringify({ scope: data.scope }), data.rows.length, user.id, nowIso());
  return db.prepare('SELECT * FROM reports WHERE id = ?').get(reportId) as Row;
}
