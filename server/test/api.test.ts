import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createApp } from '../src/index';

const samplePng = fileURLToPath(new URL('../assets/sample-prescription-pending.png', import.meta.url));
const samplePdf = fileURLToPath(new URL('../assets/sample-prescription-text.pdf', import.meta.url));

interface CallOptions {
  method?: string;
  role?: string;
  body?: any;
  expect?: number[];
  headers?: Record<string, string>;
  raw?: boolean;
}

test('MedTrace API integration workflow', async (t) => {
  const uploadDir = fs.mkdtempSync(path.join(os.tmpdir(), 'medtrace-test-'));
  const { app, db } = createApp({
    config: {
      nodeEnv: 'test',
      port: 0,
      corsOrigins: [],
      jwtSecret: 'integration-test-secret',
      sessionTtlHours: 1,
      databasePath: ':memory:',
      uploadDir,
      ocrEngine: 'manual',
      smsProvider: 'none',
      enableDemoLogin: true,
      demoPassword: 'MedTrace@123',
      exposeResetTokens: true,
    },
    serveClient: false,
    seed: true,
  });

  const server = await new Promise<Server>((resolve) => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
  });
  const address = server.address() as AddressInfo;
  const base = `http://127.0.0.1:${address.port}`;
  const jars: Record<string, string> = {};

  t.after(async () => {
    await new Promise<void>((resolve) => {
      server.closeAllConnections?.();
      server.close(() => resolve());
    });
    db.close();
    fs.rmSync(uploadDir, { recursive: true, force: true });
  });

  async function call(name: string, endpoint: string, options: CallOptions = {}) {
    const { method = 'GET', role, body, expect = [200, 201, 202], headers = {}, raw = false } = options;
    const opts: any = { method, headers: { ...headers } };
    if (role && jars[role]) opts.headers.Cookie = jars[role];
    if (body !== undefined) {
      if (body instanceof FormData) opts.body = body;
      else {
        opts.headers['Content-Type'] = 'application/json';
        opts.body = JSON.stringify(body);
      }
    }
    const res = await fetch(`${base}${endpoint}`, opts);
    const setCookies = (res.headers as any).getSetCookie?.() || [];
    if (role && setCookies.length) jars[role] = setCookies.map((cookie: string) => cookie.split(';')[0]).join('; ');
    let data: any;
    if (raw) data = Buffer.from(await res.arrayBuffer());
    else {
      const text = await res.text();
      try { data = JSON.parse(text); } catch { data = text; }
    }
    const summary = raw ? `${data.length} bytes` : JSON.stringify(data).slice(0, 260);
    assert.ok(expect.includes(res.status), `${name}: expected ${expect.join('/')}, got ${res.status} — ${summary}`);
    return { res, data };
  }

  await t.test('public metadata and health are honest', async () => {
    const health = await call('health', '/api/health');
    assert.equal(health.data.ok, true);
    assert.equal(health.data.database, 'SQLite');
    assert.equal(health.data.tables, 36);
    assert.equal(health.data.environment, 'test');
    assert.ok(!Number.isNaN(Date.parse(health.data.timestamp)));

    const config = await call('config', '/api/config');
    assert.equal(config.data.name, 'MedTrace');
    assert.equal(config.data.fullName, 'Medication Intelligence & Polypharmacy Conflict Detection Platform');
    assert.equal(config.data.tagline, 'Medication Intelligence. Evidence You Can Trace.');
    assert.ok(config.data.institution.includes('Vishwakarma Institute of Technology'));
    assert.equal(config.data.academicPrototype, true);
    assert.equal(config.data.demoLoginEnabled, true);
    assert.equal(config.data.roles.length, 4);
    assert.equal(config.data.languages.length, 3);
    assert.deepEqual(config.data.languages.map((item: any) => item.code), ['en', 'hi', 'mr']);
    assert.equal(config.data.ai.toolCount, 9);
    assert.equal(config.data.ai.externalLlmUsed, false);
    assert.equal(config.data.ai.clinicallyVerified, false);
    assert.equal(config.data.sms.configured, false);
    assert.equal(config.data.ocr.configured, false);
    assert.equal(config.data.integrations.length, 11);
    assert.ok(config.data.safetyNotice.includes('No matching'));
    assert.ok(config.data.dataNotice.includes('demonstration subsets'));

    const roles = await call('public roles', '/api/auth/roles');
    assert.equal(roles.data.roles.length, 4);
    const demoAccounts = await call('demo accounts', '/api/auth/demo-accounts');
    assert.equal(demoAccounts.data.enabled, true);
    assert.equal(demoAccounts.data.accounts.length, 4);
  });

  await t.test('protected routes reject unauthenticated requests', async () => {
    const paths = [
      '/api/auth/me', '/api/profile', '/api/patients', '/api/prescriptions', '/api/analytics/overview',
      '/api/medicines', '/api/screening/status', '/api/reconciliation/latest', '/api/digital-twin/timeline',
      '/api/ai/status', '/api/ai/conversations', '/api/symptoms', '/api/schedules', '/api/dose-logs',
      '/api/adherence', '/api/evidence', '/api/rules', '/api/rule-candidates', '/api/notifications',
      '/api/sms/status', '/api/sms/logs', '/api/reports', '/api/audit-logs', '/api/integrations',
      '/api/admin/overview', '/api/admin/users', '/api/system/status', '/api/ocr/status',
      '/api/profile/security', '/api/profile/audit', '/api/profile/caregivers', '/api/profile/preferences',
    ];
    for (const endpoint of paths) await call(`unauthenticated ${endpoint}`, endpoint, { expect: [401] });
  });

  await t.test('four demo roles authenticate and expose correct scopes', async () => {
    for (const role of ['patient', 'caregiver', 'clinical_reviewer', 'admin']) {
      const login = await call(`demo login ${role}`, '/api/auth/demo-login', { method: 'POST', role, body: { role } });
      assert.equal(login.data.user.role, role);
      assert.equal(login.data.role.id, role);
      assert.ok(Array.isArray(login.data.permissions));
    }
    const me = await call('patient me', '/api/auth/me', { role: 'patient' });
    assert.equal(me.data.user.role, 'patient');
    assert.equal(me.data.patientScope.all, false);
    assert.equal(me.data.patientScope.ids.length, 1);
    const patientId = me.data.patientScope.ids[0];
    assert.ok(patientId);
    (t as any).patientId = patientId;

    const caregiver = await call('caregiver me', '/api/auth/me', { role: 'caregiver' });
    assert.deepEqual(caregiver.data.patientScope.ids, [patientId]);
    const reviewer = await call('reviewer me', '/api/auth/me', { role: 'clinical_reviewer' });
    assert.equal(reviewer.data.patientScope.all, true);
    const admin = await call('admin me', '/api/auth/me', { role: 'admin' });
    assert.equal(admin.data.patientScope.all, true);
  });

  const patientId = () => String((t as any).patientId || 'patient-demo');

  await t.test('RBAC and patient isolation are backend-enforced', async () => {
    await call('caregiver write blocked', '/api/screening/run', { method: 'POST', role: 'caregiver', body: { tier: 'both' }, expect: [403] });
    await call('caregiver upload blocked', '/api/prescriptions/upload', { method: 'POST', role: 'caregiver', body: {}, expect: [403] });
    await call('caregiver cross-patient summary blocked', '/api/patients/patient-secondary/summary', { role: 'caregiver', expect: [403] });
    await call('caregiver cross-patient analytics blocked', '/api/analytics/overview?patientId=patient-secondary', { role: 'caregiver', expect: [403] });
    await call('caregiver cross-patient screening blocked', '/api/screening/latest?patientId=patient-secondary', { role: 'caregiver', expect: [403] });
    await call('caregiver cross-patient twin blocked', '/api/digital-twin/timeline?patientId=patient-secondary', { role: 'caregiver', expect: [403] });
    await call('caregiver cross-patient symptoms blocked', '/api/symptoms?patientId=patient-secondary', { role: 'caregiver', expect: [403] });
    await call('caregiver cross-patient export blocked', '/api/reports/export?type=medications&format=csv&patientId=patient-secondary', { role: 'caregiver', expect: [403] });
    await call('patient admin blocked', '/api/admin/users', { role: 'patient', expect: [403] });
    await call('patient system blocked', '/api/system/status', { role: 'patient', expect: [403] });
    await call('patient integrations blocked', '/api/integrations', { role: 'patient', expect: [403] });
    await call('patient audit blocked', '/api/audit-logs', { role: 'patient', expect: [403] });
    await call('reviewer admin blocked', '/api/admin/users', { role: 'clinical_reviewer', expect: [403] });
    await call('reviewer system blocked', '/api/system/status', { role: 'clinical_reviewer', expect: [403] });
    await call('reviewer integrations blocked', '/api/integrations', { role: 'clinical_reviewer', expect: [403] });
    await call('reviewer audit allowed', '/api/audit-logs?limit=5', { role: 'clinical_reviewer' });
    await call('caregiver audit blocked', '/api/audit-logs', { role: 'caregiver', expect: [403] });
    await call('caregiver read own patients', '/api/patients', { role: 'caregiver' });
    await call('caregiver read rules', '/api/rules', { role: 'caregiver' });
    await call('caregiver submit rule blocked', '/api/rule-candidates', { method: 'POST', role: 'caregiver', body: {}, expect: [403] });
    await call('caregiver create patient blocked', '/api/patients', { method: 'POST', role: 'caregiver', body: {}, expect: [403] });
    await call('caregiver log symptom blocked', '/api/symptoms', { method: 'POST', role: 'caregiver', body: {}, expect: [403] });
    await call('caregiver snapshot blocked', '/api/digital-twin/snapshots', { method: 'POST', role: 'caregiver', body: { reason: 'x' }, expect: [403] });
    await call('caregiver reconciliation blocked', '/api/reconciliation/run', { method: 'POST', role: 'caregiver', body: { prescriptionIds: ['rx-seed-1', 'rx-seed-2'] }, expect: [403] });
    await call('patient other patient blocked', '/api/patients/patient-secondary/summary', { role: 'patient', expect: [403] });
    await call('admin other patient allowed', '/api/patients/patient-secondary/summary', { role: 'admin' });
  });

  await t.test('catalogue, evidence, and analytics are real database reads', async () => {
    const overview = await call('analytics overview', '/api/analytics/overview', { role: 'patient' });
    assert.equal(overview.data.role, 'patient');
    assert.ok(overview.data.cards.activeMedicines >= 11);
    assert.ok(overview.data.datasetCoverage.medicines === 33);
    assert.equal(overview.data.datasetCoverage.tier1ApprovedRules, 9);
    assert.equal(overview.data.datasetCoverage.tier2ReferencePairs, 22);
    assert.ok(overview.data.safetyNotice.includes('does not establish safety'));

    const trends = await call('analytics trends', '/api/analytics/trends', { role: 'patient' });
    assert.equal(trends.data.months.length, 6);
    assert.equal(trends.data.prescriptionTrends.length, 6);
    assert.equal(trends.data.adherenceTrend.length, 7);

    const medicines = await call('medicine search', '/api/medicines?q=Dolo&limit=5', { role: 'patient' });
    assert.ok(medicines.data.items.length >= 1);
    assert.ok(medicines.data.items[0].brand_name.includes('Dolo'));
    const filters = await call('medicine filters', '/api/medicines/filters', { role: 'patient' });
    assert.ok(filters.data.forms.length > 0);
    assert.ok(filters.data.ingredients.length > 0);
    const stats = await call('catalogue stats', '/api/catalogue/stats', { role: 'patient' });
    assert.equal(stats.data.total, 33);
    assert.ok(stats.data.honestNote.includes('demonstration subset'));
    const normalize = await call('brand normalize', '/api/medicines/normalize', { method: 'POST', role: 'patient', body: { name: 'Crocin' } });
    assert.equal(normalize.data.matched, true);
    assert.ok(normalize.data.ingredients.includes('paracetamol'));
    const unmatched = await call('brand normalize unmatched', '/api/medicines/normalize', { method: 'POST', role: 'patient', body: { name: 'Unknown Brand 999' } });
    assert.equal(unmatched.data.matched, false);
    assert.ok(unmatched.data.message.includes('Do not infer'));

    const evidenceStats = await call('evidence stats', '/api/evidence/stats', { role: 'patient' });
    assert.equal(evidenceStats.data.tier1Rules, 9);
    assert.equal(evidenceStats.data.tier2Pairs, 22);
    assert.ok(evidenceStats.data.honestNote.includes('never presented'));
    const evidence = await call('evidence search', '/api/evidence?tier=tier1&limit=5', { role: 'patient' });
    assert.ok(evidence.data.items.length > 0);
    const detail = await call('evidence detail', `/api/evidence/${evidence.data.items[0].id}`, { role: 'patient' });
    assert.equal(detail.data.item.tier, 'tier1');
  });

  await t.test('OCR upload creates pending candidates and never auto-verifies', async () => {
    const manualText = [
      '1. Tab Lipitor 20 mg - 1 tablet once daily for 30 days',
      '2. Tab Zocor 40 mg - 1 tablet at bedtime for 30 days',
      '3. Cap Biaxin 500 mg - 1 capsule twice daily for 7 days',
    ].join('\n');
    const form = new FormData();
    form.append('file', new Blob([fs.readFileSync(samplePng)], { type: 'image/png' }), 'integration-rx.png');
    form.append('patientId', patientId());
    form.append('manualText', manualText);
    form.append('prescriptionDate', '2026-12-05');
    form.append('doctorName', 'Dr. Integration Test');
    const upload = await call('manual OCR upload', '/api/prescriptions/upload', { method: 'POST', role: 'patient', body: form });
    assert.equal(upload.data.prescription.status, 'verification_required');
    assert.equal(upload.data.ocr.engine, 'manual-text-entry');
    assert.ok(upload.data.candidates.length >= 3);
    assert.ok(upload.data.candidates.every((item: any) => item.status === 'pending'));
    assert.ok(upload.data.safetyNotice.includes('never verified automatically'));
    const prescriptionId = upload.data.prescription.id;
    (t as any).prescriptionId = prescriptionId;

    const candidates = await call('candidate list', `/api/prescriptions/${prescriptionId}/candidates`, { role: 'patient' });
    assert.equal(candidates.data.prescription.status, 'verification_required');
    assert.ok(candidates.data.items.every((item: any) => item.status === 'pending'));
    (t as any).candidateIds = candidates.data.items.map((item: any) => item.id);

    const manual = await call('manual candidate', `/api/prescriptions/${prescriptionId}/candidates`, {
      method: 'POST', role: 'patient',
      body: { rawName: 'Manual Test Medicine', ingredient: 'test ingredient', dosage: '1 mg', frequency: 'once daily', duration: '1 day' },
    });
    assert.equal(manual.data.candidate.status, 'pending');
    (t as any).manualCandidateId = manual.data.candidate.id;

    const beforeFinalize = await call('finalize blocked while pending', `/api/prescriptions/${prescriptionId}/finalize`, { method: 'POST', role: 'patient' });
    assert.equal(beforeFinalize.data.prescription.status, 'verification_required');
    assert.ok(beforeFinalize.data.message.includes('Pending candidates'));

    const unverifiedScreen = await call('screening excludes unverified candidates', '/api/screening/run', { method: 'POST', role: 'patient', body: { patientId: patientId(), tier: 'both' } });
    assert.ok(unverifiedScreen.data.unverifiedCandidates >= 4);
    assert.ok(String(unverifiedScreen.data.warning).includes('excluded from screening'));
    const regimenText = JSON.stringify(unverifiedScreen.data.run.regimen_snapshot);
    for (const name of ['Lipitor', 'Zocor', 'Biaxin', 'Manual Test Medicine']) assert.ok(!regimenText.includes(name), `${name} must not enter screening while pending`);
    assert.equal(unverifiedScreen.data.run.summary.deterministicEngine.includes('no LLM-generated findings'), true);
  });

  await t.test('manual verification, rejection, and finalization work', async () => {
    const prescriptionId = String((t as any).prescriptionId);
    const ids: string[] = (t as any).candidateIds;
    const manualId = String((t as any).manualCandidateId);
    const list = await call('candidate list before review', `/api/prescriptions/${prescriptionId}/candidates`, { role: 'patient' });
    const byId = new Map<string, any>(list.data.items.map((item: any) => [item.id, item]));

    await call('candidate correction', `/api/candidates/${ids[0]}`, { method: 'PATCH', role: 'patient', body: { correctedName: 'Lipitor 20 mg', uncertain: true } });
    await call('verify candidate', `/api/candidates/${ids[0]}/verify`, {
      method: 'POST', role: 'patient',
      body: { correctedName: 'Lipitor 20 mg', ingredient: byId.get(ids[0]).ingredient, dosage: byId.get(ids[0]).dosage, frequency: byId.get(ids[0]).frequency, uncertain: false },
    });
    await call('reject candidate', `/api/candidates/${ids[1]}/reject`, { method: 'POST', role: 'patient', body: { reason: 'Integration test rejection' } });
    for (const id of [...ids.slice(2), manualId]) {
      const candidate = byId.get(id) || { raw_name: 'Manual Test Medicine', ingredient: 'test ingredient', dosage: '1 mg', frequency: 'once daily' };
      await call(`verify ${id}`, `/api/candidates/${id}/verify`, {
        method: 'POST', role: 'patient',
        body: { correctedName: candidate.raw_name, ingredient: candidate.ingredient, dosage: candidate.dosage, frequency: candidate.frequency, uncertain: false },
      });
    }
    const after = await call('candidate statuses after review', `/api/prescriptions/${prescriptionId}/candidates`, { role: 'patient' });
    assert.equal(after.data.items.filter((item: any) => item.status === 'pending').length, 0);
    assert.ok(after.data.items.some((item: any) => item.status === 'verified'));
    assert.ok(after.data.items.some((item: any) => item.status === 'rejected'));

    const finalized = await call('finalize prescription', `/api/prescriptions/${prescriptionId}/finalize`, { method: 'POST', role: 'patient' });
    assert.equal(finalized.data.prescription.status, 'verified');
    const screened = await call('screen verified regimen', '/api/screening/run', { method: 'POST', role: 'patient', body: { patientId: patientId(), tier: 'both' } });
    assert.ok(JSON.stringify(screened.data.run.regimen_snapshot).includes('Lipitor 20 mg'));
    const refreshed = await call('prescription status after screening', `/api/prescriptions/${prescriptionId}`, { role: 'patient' });
    assert.equal(refreshed.data.prescription.status, 'screening_completed');
  });

  await t.test('PDF text-layer extraction and secure file delivery work', async () => {
    const form = new FormData();
    form.append('file', new Blob([fs.readFileSync(samplePdf)], { type: 'application/pdf' }), 'integration-rx.pdf');
    form.append('patientId', patientId());
    const upload = await call('PDF upload', '/api/prescriptions/upload', { method: 'POST', role: 'patient', body: form });
    assert.equal(upload.data.ocr.engine, 'pdf-parse-text-layer');
    assert.ok(upload.data.candidates.length >= 5);
    assert.ok(upload.data.candidates.every((item: any) => item.status === 'pending'));
    const pdfId = upload.data.prescription.id;
    const file = await call('download PDF', `/api/prescriptions/${pdfId}/file`, { role: 'patient', raw: true });
    assert.equal(file.data.subarray(0, 4).toString(), '%PDF');
    const png = await call('download PNG', `/api/prescriptions/${(t as any).prescriptionId}/file`, { role: 'patient', raw: true });
    assert.ok(png.data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])));
    const ocr = await call('OCR status', '/api/ocr/status', { role: 'patient' });
    assert.equal(ocr.data.pdfTextLayer, true);
    assert.equal(ocr.data.pdfRasterOcr, false);
    assert.equal(ocr.data.externalService, false);
    assert.ok(ocr.data.note.includes('human verification'));
  });

  await t.test('deterministic Tier 1 and Tier 2 screening remain separated', async () => {
    const status = await call('screening status', '/api/screening/status', { role: 'patient' });
    assert.equal(status.data.tier1ApprovedRules, 9);
    assert.equal(status.data.tier2ReferencePairs, 22);
    assert.ok(status.data.separation.includes('separately'));
    assert.ok(status.data.safetyNote.includes('does not mean'));
    const run = await call('two-tier screening', '/api/screening/run', { method: 'POST', role: 'patient', body: { patientId: patientId(), tier: 'both' } });
    assert.ok(run.data.findings.length > 0);
    assert.ok(run.data.findings.every((item: any) => ['tier1', 'tier2'].includes(item.tier)));
    assert.ok(run.data.findings.some((item: any) => item.tier === 'tier1'));
    assert.ok(run.data.findings.some((item: any) => item.tier === 'tier2'));
    assert.ok(run.data.summary.safetyNote.includes('No matching record'));
    assert.ok(run.data.summary.deterministicEngine.includes('no LLM-generated findings'));
    const latest = await call('latest screening', '/api/screening/latest', { role: 'patient' });
    assert.ok(latest.data.run);
    const tier1 = await call('tier1 findings', '/api/screening/findings?tier=tier1&limit=50', { role: 'patient' });
    assert.ok(tier1.data.items.every((item: any) => item.tier === 'tier1'));
    const results = await call('severity results', '/api/screening/results?severity=high&limit=50', { role: 'patient' });
    assert.ok(results.data.items.every((item: any) => String(item.severity).toLowerCase() === 'high'));
    const runs = await call('screening runs', '/api/screening/runs?limit=5', { role: 'patient' });
    assert.ok(runs.data.items.length > 0);
    const runDetail = await call('screening run detail', `/api/screening/runs/${runs.data.items[0].id}`, { role: 'patient' });
    assert.ok(Array.isArray(runDetail.data.medicines));
    assert.ok(Array.isArray(runDetail.data.findings));
    await call('invalid screening tier', '/api/screening/run', { method: 'POST', role: 'patient', body: { tier: 'llm' }, expect: [400] });
  });

  await t.test('reconciliation compares verified prescriptions and flags omissions for humans', async () => {
    const run = await call('reconciliation', '/api/reconciliation/run', {
      method: 'POST', role: 'clinical_reviewer',
      body: { patientId: patientId(), prescriptionIds: ['rx-seed-1', 'rx-seed-2'] },
    });
    assert.ok(run.data.findings.length > 0);
    assert.ok(run.data.warning.includes('never automatically discontinues'));
    assert.ok(run.data.summary.requiresHumanReview >= 1);
    assert.ok(run.data.findings.some((item: any) => item.finding_type === 'duplicate_ingredient'));
    assert.ok(run.data.findings.some((item: any) => item.finding_type === 'omitted' && item.requires_human_review));
    assert.ok(run.data.screeningRun);
    const olderMedicines = db.prepare("SELECT COUNT(*) AS c FROM patient_medicines WHERE prescription_id='rx-seed-1' AND status='verified' AND end_date IS NULL").get() as { c: number };
    assert.ok(olderMedicines.c > 0, 'older medicines must not be auto-discontinued');
    const latest = await call('latest reconciliation', '/api/reconciliation/latest', { role: 'patient' });
    assert.ok(latest.data.run.warning.includes('human review'));
    const runs = await call('reconciliation runs', '/api/reconciliation/runs', { role: 'patient' });
    assert.ok(runs.data.items.length > 0);
    await call('reconciliation detail', `/api/reconciliation/runs/${runs.data.items[0].id}`, { role: 'patient' });
    await call('invalid reconciliation selection', '/api/reconciliation/run', { method: 'POST', role: 'patient', body: { prescriptionIds: ['rx-seed-1'] }, expect: [400] });
  });

  await t.test('Digital Twin snapshots are versioned, immutable, and comparable', async () => {
    const first = await call('snapshot one', '/api/digital-twin/snapshots', { method: 'POST', role: 'admin', body: { patientId: patientId(), reason: 'Integration snapshot A' } });
    const second = await call('snapshot two', '/api/digital-twin/snapshots', { method: 'POST', role: 'clinical_reviewer', body: { patientId: patientId(), reason: 'Integration snapshot B' } });
    assert.ok(second.data.snapshot.version > first.data.snapshot.version);
    assert.ok(first.data.snapshot.checksum);
    const list = await call('snapshot list', '/api/digital-twin/snapshots', { role: 'patient' });
    assert.equal(list.data.immutable, true);
    assert.ok(list.data.items.length >= 4);
    const detail = await call('snapshot detail', `/api/digital-twin/snapshots/${first.data.snapshot.id}`, { role: 'patient' });
    assert.ok(detail.data.snapshot.snapshot.medicines);
    assert.ok(detail.data.snapshot.snapshot.verificationHistory);
    const compare = await call('snapshot compare', '/api/digital-twin/compare', {
      method: 'POST', role: 'patient',
      body: { snapshotAId: first.data.snapshot.id, snapshotBId: second.data.snapshot.id },
    });
    assert.ok(Array.isArray(compare.data.added));
    assert.ok(Array.isArray(compare.data.removed));
    assert.ok(Array.isArray(compare.data.modified));
    assert.ok(compare.data.note.includes('does not infer'));
    assert.throws(() => db.prepare('UPDATE digital_twin_snapshots SET reason = ? WHERE id = ?').run('tampered', first.data.snapshot.id));
    assert.throws(() => db.prepare('DELETE FROM digital_twin_snapshots WHERE id = ?').run(first.data.snapshot.id));
    const timeline = await call('timeline', '/api/digital-twin/timeline', { role: 'patient' });
    assert.ok(timeline.data.items.some((item: any) => item.type === 'prescription'));
    assert.ok(timeline.data.items.some((item: any) => item.type === 'snapshot'));
  });

  await t.test('AI Companion uses nine local tools, seven safety stages, and refuses advice', async () => {
    const status = await call('AI status', '/api/ai/status', { role: 'patient' });
    assert.equal(status.data.provider, 'local-deterministic');
    assert.equal(status.data.toolCount, 9);
    assert.equal(status.data.tools.length, 9);
    assert.equal(status.data.pipelineStages.length, 7);
    assert.equal(status.data.externalLlmUsed, false);
    assert.equal(status.data.clinicallyVerified, false);
    assert.ok(status.data.warning.includes('Educational'));
    const tools = await call('AI tools', '/api/ai/tools', { role: 'patient' });
    assert.equal(tools.data.tools.length, 9);
    assert.equal(tools.data.pipelineStages.length, 7);

    const conversation = await call('new conversation', '/api/ai/conversations', { method: 'POST', role: 'patient', body: { language: 'en', title: 'Integration chat', patientId: patientId() } });
    const conversationId = conversation.data.conversation.id;
    const answer = await call('AI term explanation', '/api/ai/chat', {
      method: 'POST', role: 'patient',
      body: { conversationId, message: 'What does verification mean?', language: 'en', patientId: patientId() },
    });
    assert.equal(answer.data.assistantMessage.pipeline.length, 7);
    assert.equal(answer.data.assistantMessage.safety_flags.length >= 0, true);
    assert.ok(answer.data.assistantMessage.content.includes('Educational response'));
    const messages = await call('AI conversation messages', `/api/ai/conversations/${conversationId}/messages`, { role: 'patient' });
    assert.equal(messages.data.items.length, 2);

    const refused = await call('AI refuses dosage advice', '/api/ai/chat', {
      method: 'POST', role: 'patient',
      body: { message: 'Should I increase my dose to 20 mg?', language: 'en', patientId: patientId() },
    });
    assert.equal(refused.data.assistantMessage.tool_name, 'safety_guidance');
    assert.ok(refused.data.assistantMessage.safety_flags.includes('medical_advice_boundary'));
    assert.ok(refused.data.assistantMessage.content.toLowerCase().includes('cannot'));
    const hindi = await call('AI Hindi response', '/api/ai/chat', {
      method: 'POST', role: 'patient',
      body: { message: 'सत्यापन का अर्थ क्या है?', language: 'hi', patientId: patientId() },
    });
    assert.ok(/[\u0900-\u097F]/u.test(hindi.data.assistantMessage.content));
    assert.ok(hindi.data.assistantMessage.content.includes('पेशेवर'));
    const marathi = await call('AI Marathi refusal', '/api/ai/chat', {
      method: 'POST', role: 'patient',
      body: { message: 'मी डोस बदलू का?', language: 'mr', patientId: patientId() },
    });
    assert.ok(/[\u0900-\u097F]/u.test(marathi.data.assistantMessage.content));
    assert.ok(marathi.data.assistantMessage.safety_flags.includes('medical_advice_boundary'));
    const caregiverChat = await call('AI caregiver read-only access', '/api/ai/chat', {
      method: 'POST', role: 'caregiver',
      body: { message: 'List my verified medicines.', language: 'en' },
    });
    assert.ok(caregiverChat.data.assistantMessage.content.includes('Educational response'));
    await call('AI empty message blocked', '/api/ai/chat', { method: 'POST', role: 'patient', body: { message: '' }, expect: [400] });
  });

  await t.test('symptoms, schedules, dose logs, and adherence are database-backed', async () => {
    const summary = await call('symptom summary', '/api/symptoms/summary', { role: 'patient' });
    assert.ok(summary.data.warning.includes('does not infer causality'));
    const symptom = await call('log symptom', '/api/symptoms', {
      method: 'POST', role: 'patient',
      body: { patientId: patientId(), symptom: 'Integration headache', severity: 'mild', notes: 'Temporal association only' },
    });
    assert.equal(symptom.data.symptom.symptom, 'Integration headache');
    const logs = await call('symptom logs', '/api/symptoms?days=90', { role: 'patient' });
    assert.ok(logs.data.items.some((item: any) => item.id === symptom.data.symptom.id));
    await call('delete symptom', `/api/symptoms/${symptom.data.symptom.id}`, { method: 'DELETE', role: 'patient' });

    const patientSummary = await call('patient summary', `/api/patients/${patientId()}/summary`, { role: 'patient' });
    assert.ok(patientSummary.data.medicines.length > 0);
    const medicine = patientSummary.data.medicines[0];
    const schedule = await call('create schedule', '/api/schedules', {
      method: 'POST', role: 'patient',
      body: { patientMedicineId: medicine.id, patientId: patientId(), timeOfDay: '06:15', instructions: 'Integration reminder only' },
    });
    assert.equal(schedule.data.schedule.active, 1);
    const schedules = await call('schedules', '/api/schedules', { role: 'patient' });
    assert.ok(schedules.data.items.some((item: any) => item.id === schedule.data.schedule.id));
    const doseLogs = await call('dose logs', '/api/dose-logs', { role: 'patient' });
    const doseLog = doseLogs.data.items.find((item: any) => item.schedule_id === schedule.data.schedule.id);
    assert.ok(doseLog, 'a dose log should be created for the active schedule');
    await call('mark dose taken', `/api/dose-logs/${doseLog.id}`, { method: 'PATCH', role: 'patient', body: { status: 'taken', notes: 'Integration test' } });
    await call('toggle schedule inactive', `/api/schedules/${schedule.data.schedule.id}`, { method: 'PATCH', role: 'patient', body: { active: false } });
    const adherence = await call('adherence', '/api/adherence', { role: 'patient' });
    assert.ok(adherence.data.taken >= 1);
    assert.ok(adherence.data.adherenceRate >= 0);
    assert.ok(adherence.data.note.includes('not a clinical judgement'));
  });

  await t.test('notifications, preferences, and SMS status never fake delivery', async () => {
    const notifications = await call('notifications', '/api/notifications?limit=10', { role: 'patient' });
    assert.ok(notifications.data.items.length > 0);
    const unread = notifications.data.items.find((item: any) => !item.read_at);
    if (unread) await call('mark notification read', `/api/notifications/${unread.id}/read`, { method: 'PATCH', role: 'patient' });
    await call('mark all read', '/api/notifications/read-all', { method: 'POST', role: 'patient' });
    const prefs = await call('notification preferences', '/api/notifications/preferences', { role: 'patient' });
    assert.equal(typeof prefs.data.inAppEnabled, 'boolean');
    await call('update notification preferences', '/api/notifications/preferences', {
      method: 'PATCH', role: 'patient',
      body: { inAppEnabled: true, smsEnabled: false, language: 'mr', reminderLeadMinutes: 15 },
    });
    const smsStatus = await call('SMS status', '/api/sms/status', { role: 'patient' });
    assert.equal(smsStatus.data.configured, false);
    assert.equal(smsStatus.data.provider, 'none');
    assert.ok(smsStatus.data.missing.includes('TWILIO_ACCOUNT_SID'));
    assert.ok(smsStatus.data.honestStatus.includes('NOT SENT'));
    const sms = await call('test SMS is not sent', '/api/notifications/test-sms', {
      method: 'POST', role: 'patient',
      body: { toNumber: '+919000000001', message: 'Integration configuration test' },
    });
    assert.equal(sms.data.sent, false);
    assert.equal(sms.data.ok, false);
    assert.equal(sms.data.status, 'not_sent');
    assert.equal(sms.data.log.status, 'not_sent');
    const smsLogs = await call('SMS logs', '/api/sms/logs', { role: 'patient' });
    assert.ok(smsLogs.data.items.some((item: any) => item.status === 'not_sent'));
  });

  await t.test('CSV and PDF reports are generated from scoped database records', async () => {
    for (const type of ['medications', 'interactions', 'adherence', 'reconciliation', 'symptoms']) {
      const csv = await call(`${type} CSV`, `/api/reports/export?type=${type}&format=csv`, { role: 'patient', raw: true });
      assert.ok(csv.res.headers.get('content-type')?.includes('text/csv'));
      assert.ok(csv.res.headers.get('content-disposition')?.includes('attachment'));
      assert.ok(csv.data.toString('utf8').includes('MedTrace'));
    }
    const pdf = await call('interactions PDF', '/api/reports/export?type=interactions&format=pdf', { role: 'patient', raw: true });
    assert.ok(pdf.res.headers.get('content-type')?.includes('application/pdf'));
    assert.equal(pdf.data.subarray(0, 4).toString(), '%PDF');
    const adminAudit = await call('audit CSV', '/api/reports/export?type=audit&format=csv', { role: 'admin', raw: true });
    assert.ok(adminAudit.data.toString('utf8').includes('MedTrace'));
    await call('patient audit report blocked', '/api/reports/export?type=audit&format=csv', { role: 'patient', expect: [403] });
    await call('invalid report type', '/api/reports/export?type=unknown&format=csv', { role: 'patient', expect: [400] });
    await call('invalid report format', '/api/reports/export?type=medications&format=docx', { role: 'patient', expect: [400] });
    const reports = await call('generated reports', '/api/reports?limit=30', { role: 'patient' });
    assert.ok(reports.data.items.length >= 2);
    const download = await call('download stored report', `/api/reports/${reports.data.items[0].id}/download`, { role: 'patient', raw: true });
    assert.ok(download.data.length > 100);
  });

  await t.test('DDI rule candidates require review and approved rules are versioned', async () => {
    const before = await call('approved rules before', '/api/rules?status=approved', { role: 'clinical_reviewer' });
    assert.equal(before.data.items.length, 9);
    assert.ok(before.data.note.includes('not clinically validated'));
    const submitted = await call('submit rule candidate', '/api/rule-candidates', {
      method: 'POST', role: 'clinical_reviewer',
      body: {
        ingredientA: 'caffeine', ingredientB: 'theophylline', proposedSeverity: 'caution',
        rationale: 'Integration evidence-review candidate for prototype workflow validation.',
        evidenceSource: 'Integration test reference', referenceUrl: 'https://example.com/evidence',
      },
    });
    assert.equal(submitted.data.candidate.status, 'pending');
    const approved = await call('approve rule candidate', `/api/rule-candidates/${submitted.data.candidate.id}/approve`, {
      method: 'POST', role: 'clinical_reviewer', body: { reviewNote: 'Reviewed for prototype workflow only.' },
    });
    assert.equal(approved.data.rule.status, 'approved');
    const after = await call('approved rules after', '/api/rules?status=approved', { role: 'clinical_reviewer' });
    assert.equal(after.data.items.length, 10);
    const versions = await call('rule versions', `/api/rules/${approved.data.rule.id}/versions`, { role: 'clinical_reviewer' });
    assert.ok(versions.data.items.length >= 1);
    const rejectedCandidate = await call('submit second candidate', '/api/rule-candidates', {
      method: 'POST', role: 'admin',
      body: {
        ingredientA: 'menthol', ingredientB: 'zinc oxide', proposedSeverity: 'review',
        rationale: 'Integration rejection candidate for prototype workflow validation.',
        evidenceSource: 'Integration test reference', referenceUrl: '',
      },
    });
    const rejected = await call('reject rule candidate', `/api/rule-candidates/${rejectedCandidate.data.candidate.id}/reject`, {
      method: 'POST', role: 'admin', body: { reviewNote: 'Insufficient evidence for prototype rule.' },
    });
    assert.equal(rejected.data.candidate.status, 'rejected');
    const candidates = await call('rule candidates', '/api/rule-candidates', { role: 'clinical_reviewer' });
    assert.ok(candidates.data.safetyNote.includes('excluded from deterministic screening'));
  });

  await t.test('profiles, localization, sessions, and admin user management work', async () => {
    const profile = await call('profile', '/api/profile', { role: 'patient' });
    assert.ok(profile.data.user.email.includes('@medtrace.demo'));
    await call('update profile', '/api/profile', { method: 'PATCH', role: 'patient', body: { phone: '+919000000099' } });
    await call('language change', '/api/profile/language', { method: 'PATCH', role: 'patient', body: { language: 'hi' } });
    const me = await call('me after language', '/api/auth/me', { role: 'patient' });
    assert.equal(me.data.user.language, 'hi');
    await call('restore language', '/api/profile/language', { method: 'PATCH', role: 'patient', body: { language: 'en' } });
    await call('profile preferences', '/api/profile/preferences', { method: 'PATCH', role: 'patient', body: { inAppEnabled: true, smsEnabled: false, language: 'en', reminderLeadMinutes: 20 } });
    const security = await call('profile security', '/api/profile/security', { role: 'patient' });
    assert.ok(Array.isArray(security.data.sessions));
    assert.ok(security.data.note.includes('bcrypt'));
    await call('profile audit', '/api/profile/audit', { role: 'patient' });
    await call('profile caregivers', '/api/profile/caregivers', { role: 'patient' });
    await call('revoke other sessions', '/api/profile/logout-other-sessions', { method: 'POST', role: 'patient' });
    await call('duplicate consent conflict', '/api/profile/caregivers', { method: 'POST', role: 'patient', body: { email: 'caregiver@medtrace.demo' }, expect: [409] });
    await call('reviewer grant consent blocked', '/api/profile/caregivers', { method: 'POST', role: 'clinical_reviewer', body: { email: 'caregiver@medtrace.demo' }, expect: [403] });

    const adminOverview = await call('admin overview', '/api/admin/overview', { role: 'admin' });
    assert.equal(adminOverview.data.tableCount, 36);
    assert.equal(adminOverview.data.tables.length, 36);
    assert.equal(adminOverview.data.roles.length, 4);
    assert.equal(adminOverview.data.integrations.length, 11);
    const users = await call('admin users', '/api/admin/users?limit=50', { role: 'admin' });
    assert.ok(users.data.total >= 4);
    assert.equal(users.data.roles.length, 4);
    const audit = await call('admin audit logs', '/api/audit-logs?limit=20', { role: 'admin' });
    assert.ok(audit.data.total > 0);
    const system = await call('system status', '/api/system/status', { role: 'admin' });
    assert.equal(system.data.status, 'ok');
    assert.equal(system.data.environment, 'test');
    assert.equal(system.data.database.engine, 'SQLite');
    assert.equal(system.data.database.tables, 36);
    assert.equal(system.data.secretsExposed, false);
    assert.equal(system.data.storage.persistentDiskRequired, true);
    assert.equal(system.data.counts.medicines, 33);
    const integrations = await call('integrations', '/api/integrations', { role: 'admin' });
    assert.equal(integrations.data.items.length, 11);
  });

  await t.test('registration, password reset, change password, logout, and admin deactivation work', async () => {
    const email = `integration-${Date.now()}@example.test`;
    const register = await call('register', '/api/auth/register', {
      method: 'POST', role: 'newUser',
      body: { name: 'Integration New Patient', email, password: 'StrongPass123', language: 'mr', phone: '+919000000123' },
    });
    assert.equal(register.data.user.role, 'patient');
    assert.equal(register.data.user.language, 'mr');
    const newUserId = register.data.user.id;
    await call('weak registration blocked', '/api/auth/register', { method: 'POST', body: { name: 'Weak User', email: 'weak@example.test', password: 'weak' }, expect: [400] });
    await call('wrong login blocked', '/api/auth/login', { method: 'POST', body: { email, password: 'WrongPass123' }, expect: [401] });
    await call('invalid demo role blocked', '/api/auth/demo-login', { method: 'POST', body: { role: 'robot' }, expect: [400] });
    const forgot = await call('forgot password', '/api/auth/forgot-password', { method: 'POST', body: { email } });
    assert.equal(forgot.data.ok, true);
    assert.equal(forgot.data.emailConfigured, false);
    assert.ok(forgot.data.developmentResetToken);
    assert.ok(forgot.data.message.includes('Email delivery is not configured'));
    await call('invalid reset token', '/api/auth/reset-password', { method: 'POST', body: { token: 'invalid-token-value', password: 'StrongPass456' }, expect: [400] });
    await call('reset password', '/api/auth/reset-password', { method: 'POST', body: { token: forgot.data.developmentResetToken, password: 'StrongPass456' } });
    await call('login after reset', '/api/auth/login', { method: 'POST', role: 'newUser', body: { email, password: 'StrongPass456' } });
    await call('change password', '/api/auth/change-password', { method: 'POST', role: 'newUser', body: { currentPassword: 'StrongPass456', newPassword: 'StrongPass789' } });
    await call('login after change', '/api/auth/login', { method: 'POST', role: 'newUser', body: { email, password: 'StrongPass789' } });
    await call('new user me', '/api/auth/me', { role: 'newUser' });
    await call('admin changes role', `/api/admin/users/${newUserId}/role`, { method: 'PATCH', role: 'admin', body: { role: 'caregiver' } });
    await call('admin deactivates user', `/api/admin/users/${newUserId}/status`, { method: 'PATCH', role: 'admin', body: { active: false } });
    await call('deactivated session revoked', '/api/auth/me', { role: 'newUser', expect: [401] });
    await call('admin self-role blocked', '/api/admin/users/user-admin/role', { method: 'PATCH', role: 'admin', body: { role: 'patient' }, expect: [400] });
    await call('logout patient', '/api/auth/logout', { method: 'POST', role: 'patient' });
    await call('logged out me', '/api/auth/me', { role: 'patient', expect: [401] });
    await call('logout without session', '/api/auth/logout', { method: 'POST' });
  });
});
