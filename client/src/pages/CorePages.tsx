import { useMemo, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Activity, AlarmClock, ArrowRight, Bot, CalendarDays, Database, Eye, FileText,
  History, LayoutDashboard, Pill, Plus, ScanLine, ShieldAlert, ShieldCheck,
  Sparkles, UsersRound,
} from 'lucide-react';
import { API_BASE, api, errorMessage, formatDate, formatDateTime, ingredientsDisplay, makeQuery, titleCase, useAsyncData } from '../api';
import { useAuth } from '../auth';
import { AdherenceLineChart, DonutChart, SeverityBarChart, TrendAreaChart } from '../charts';
import {
  Alert, Badge, Button, Card, EmptyState, Field, KeyValue, Modal, PageHeader,
  SafeExternalLink, SeverityPill, StatCard, StatusPill, TierBadge, TimeStamp, useToast,
} from '../components';
import { useI18n } from '../i18n';
import { DataTable, PageState, Pagination, ReadOnlyBanner, RefreshButton, SafetyBanner, StatusFlow } from './common';

function asList(value: unknown): string[] {
  if (Array.isArray(value)) return value.map(String);
  if (typeof value === 'string' && value) return value.split(',').map((item) => item.trim()).filter(Boolean);
  return [];
}

export function OverviewPage() {
  const { session, canWrite } = useAuth();
  const { t, language } = useI18n();
  const { showToast } = useToast();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const state = useAsyncData<{ overview: any; trends: any }>(async () => {
    const [overview, trends] = await Promise.all([api('/analytics/overview'), api('/analytics/trends')]);
    return { overview, trends };
  }, []);
  const overview = state.data?.overview;
  const trends = state.data?.trends;
  const cards = overview?.cards || {};

  async function runScreening() {
    setBusy(true);
    try {
      const result = await api('/screening/run', { method: 'POST', body: { tier: 'both' } });
      showToast(`${t('screeningCompleted')} · ${result.summary?.totalFindings ?? 0} ${t('statFindings').toLowerCase()}`, 'success');
      state.reload();
    } catch (error) { showToast(errorMessage(error), 'error'); }
    finally { setBusy(false); }
  }

  const verificationData = (trends?.verificationStatus || []).map((row: any) => ({ ...row, status: titleCase(row.status) }));
  const severityData = (trends?.interactionSeverity || []).map((row: any) => ({ ...row, severity: titleCase(row.severity) }));
  const adherenceData = (trends?.adherenceTrend || []).map((row: any) => ({ ...row, label: new Date(`${row.day}T00:00:00Z`).toLocaleDateString(language === 'hi' ? 'hi-IN' : language === 'mr' ? 'mr-IN' : 'en-IN', { weekday: 'short', timeZone: 'UTC' }) }));

  return (
    <div className="page-enter">
      <PageHeader
        eyebrow={t('academicPrototype')}
        icon={<LayoutDashboard size={24} />}
        title={`${t('overviewTitle')} · ${session?.user?.name?.split(' ')[0] || ''}`}
        subtitle={t('overviewSubtitle')}
        actions={<><Badge tone={session?.role.readOnly ? 'yellow' : 'green'} dot>{session?.role.label}</Badge><RefreshButton onClick={state.reload} loading={state.loading} /></>}
      />
      <SafetyBanner compact />
      <ReadOnlyBanner />
      <PageState loading={state.loading} error={state.error} onRetry={state.reload}>
        <div className="stat-grid">
          <StatCard tone="green" icon={<Pill size={21} />} label={t('statActiveMedicines')} value={cards.activeMedicines ?? 0} hint={t('verified')} onClick={() => navigate('/app/catalogue')} />
          <StatCard tone="yellow" icon={<ScanLine size={21} />} label={t('statPendingVerifications')} value={cards.pendingVerifications ?? 0} hint={t('mandatoryVerification')} onClick={() => navigate('/app/scanner')} />
          <StatCard tone="brown" icon={<FileText size={21} />} label={t('statPrescriptions')} value={cards.prescriptions ?? 0} onClick={() => navigate('/app/prescriptions')} />
          <StatCard tone="red" icon={<ShieldAlert size={21} />} label={t('statHighPriority')} value={cards.highFindings ?? 0} hint={`${cards.findings ?? 0} ${t('statFindings').toLowerCase()}`} onClick={() => navigate('/app/screening')} />
          <StatCard tone="blue" icon={<Activity size={21} />} label={t('statSymptoms')} value={cards.symptoms ?? 0} onClick={() => navigate('/app/symptoms')} />
          <StatCard tone="gold" icon={<History size={21} />} label={t('statSnapshots')} value={cards.snapshots ?? 0} onClick={() => navigate('/app/twin')} />
          <StatCard tone="green" icon={<AlarmClock size={21} />} label={t('statAdherence')} value={`${cards.adherenceRate ?? 0}%`} hint={`${cards.missedDoses ?? 0} ${t('missed').toLowerCase()}`} onClick={() => navigate('/app/doses')} />
          <StatCard tone="neutral" icon={<Database size={21} />} label={t('datasetCoverage')} value={overview?.datasetCoverage?.medicines ?? 0} hint={t('demoData')} onClick={() => navigate('/app/evidence')} />
        </div>

        <div className="chart-grid">
          <TrendAreaChart title={t('chartPrescriptionTrends')} data={trends?.prescriptionTrends || []} />
          <DonutChart title={t('chartVerificationStatus')} data={verificationData} />
          <SeverityBarChart title={t('chartSeverity')} data={severityData} />
          <AdherenceLineChart title={t('chartAdherence')} data={adherenceData} />
        </div>

        <div className="content-grid two">
          <Card title={t('recentPrescriptions')} icon={<FileText size={19} />} actions={<Button variant="ghost" size="sm" onClick={() => navigate('/app/prescriptions')}>{t('view')}<ArrowRight size={14} /></Button>}>
            {overview?.recentPrescriptions?.length ? <div className="list-stack">{overview.recentPrescriptions.map((item: any) => <button key={item.id} type="button" className="list-row" onClick={() => navigate(`/app/scanner?prescriptionId=${item.id}`)}><span className="list-icon"><FileText size={17} /></span><span><strong>{item.file_name}</strong><small>{formatDate(item.prescription_date, language)} · {item.doctor_name || '—'}</small></span><StatusPill value={item.status} /></button>)}</div> : <EmptyState title={t('noData')} />}
          </Card>
          <Card title={t('recentFindings')} icon={<ShieldCheck size={19} />} actions={<Button variant="ghost" size="sm" onClick={() => navigate('/app/screening')}>{t('view')}<ArrowRight size={14} /></Button>}>
            {overview?.recentFindings?.length ? <div className="list-stack">{overview.recentFindings.map((item: any) => <div key={item.id} className="list-row"><span className="list-icon"><ShieldAlert size={17} /></span><span><strong>{item.medicine_a} + {item.medicine_b}</strong><small>{ingredientsDisplay(item.ingredient_a)} + {ingredientsDisplay(item.ingredient_b)}</small></span><TierBadge tier={item.tier} /><SeverityPill value={item.severity} /></div>)}</div> : <EmptyState title={t('noFindings')} description={t('noMatchSafety')} />}
          </Card>
        </div>

        <div className="content-grid two">
          <Card title={t('upcomingSchedule')} icon={<AlarmClock size={19} />}>
            {overview?.upcomingSchedule?.length ? <div className="list-stack">{overview.upcomingSchedule.map((item: any) => <div key={item.id} className="list-row"><span className="list-icon"><Pill size={17} /></span><span><strong>{item.medicine_name}</strong><small>{item.time_of_day} · {item.dosage || '—'}</small></span><Badge tone={item.active ? 'green' : 'neutral'} dot>{item.active ? t('active') : t('inactive')}</Badge></div>)}</div> : <EmptyState title={t('noData')} />}
          </Card>
          <Card title={t('quickActions')} icon={<Sparkles size={19} />}>
            <div className="quick-actions">
              {canWrite && <Button variant="primary" icon={<ScanLine size={16} />} onClick={() => navigate('/app/scanner')}>{t('uploadPrescription')}</Button>}
              {canWrite && <Button variant="secondary" icon={<ShieldCheck size={16} />} loading={busy} onClick={runScreening}>{t('runScreening')}</Button>}
              <Button variant="outline" icon={<Bot size={16} />} onClick={() => navigate('/app/ai')}>{t('navAI')}</Button>
              <Button variant="outline" icon={<FileText size={16} />} onClick={() => navigate('/app/reports')}>{t('viewReports')}</Button>
            </div>
            {session?.user.role === 'clinical_reviewer' && <Alert tone="info" title={t('reviewQueue')}><KeyValue items={[{ label: t('statPendingVerifications'), value: overview?.roleSpecific?.pendingCandidates ?? 0 }, { label: t('pendingCandidates'), value: overview?.roleSpecific?.ruleCandidates ?? 0 }, { label: t('duplicateIngredients'), value: overview?.roleSpecific?.duplicateIngredientAlerts ?? 0 }]} /></Alert>}
            {session?.user.role === 'admin' && <Alert tone="info" title={t('userManagement')}><KeyValue items={[{ label: t('active'), value: overview?.roleSpecific?.activeUsers ?? 0 }, { label: t('navMyPatients'), value: overview?.roleSpecific?.patients ?? 0 }, { label: t('auditReport'), value: overview?.roleSpecific?.auditEvents ?? 0 }]} /><Button size="sm" variant="ghost" onClick={() => navigate('/app/settings')}>{t('adminSettings')}<ArrowRight size={14} /></Button></Alert>}
            {session?.user.role === 'caregiver' && <Alert tone="warning" title={t('consentAccess')}>{t('readOnly')} · {overview?.roleSpecific?.authorizedPatients ?? 0}</Alert>}
          </Card>
        </div>

        <div className="content-grid two">
          <Card title={t('recentActivity')} icon={<History size={19} />}>
            {overview?.recentActivity?.length ? <div className="timeline compact-timeline">{overview.recentActivity.map((item: any) => <div key={item.id} className="timeline-item"><span className="timeline-marker" /><div className="timeline-content"><strong>{titleCase(item.action)}</strong><small>{titleCase(item.entity_type)} · <TimeStamp value={item.created_at} /></small></div></div>)}</div> : <EmptyState title={t('noData')} />}
          </Card>
          <Card title={t('integrationStatus')} icon={<Database size={19} />}>
            <div className="integration-list">{(overview?.integrationStatus || []).map((item: any) => <div key={item.service} className="integration-row"><span><strong>{item.label}</strong><small>{item.detail}</small></span><Badge tone={item.configured ? 'green' : item.status === 'not_configured' ? 'yellow' : 'neutral'} dot>{titleCase(item.status)}</Badge></div>)}</div>
            <Alert tone="info" title={t('datasetCoverage')}>{overview?.datasetCoverage?.provenance}</Alert>
          </Card>
        </div>
      </PageState>
    </div>
  );
}

export function PatientsPage() {
  const { canWrite, hasRole } = useAuth();
  const { t, language } = useI18n();
  const { showToast } = useToast();
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<any>(null);
  const [editing, setEditing] = useState<any>(null);
  const [creating, setCreating] = useState(false);
  const [busy, setBusy] = useState(false);
  const state = useAsyncData<any>(() => api('/patients?limit=50'), []);
  const summary = useAsyncData<any>(() => selected ? api(`/patients/${selected.id}/summary`) : Promise.resolve(null), [selected?.id]);
  const [form, setForm] = useState<any>({});
  const [createForm, setCreateForm] = useState<any>({ allergies: '', conditions: '', status: 'active' });

  const patients = useMemo(() => (state.data?.items || []).filter((item: any) => `${item.full_name} ${item.patient_code}`.toLowerCase().includes(query.toLowerCase())), [state.data, query]);

  function openEdit(patient: any) {
    setEditing(patient);
    setForm({
      fullName: patient.full_name || '', dateOfBirth: patient.date_of_birth || '', bloodGroup: patient.blood_group || '',
      allergies: asList(patient.allergies).join(', '), conditions: asList(patient.conditions).join(', '),
      emergencyContact: patient.emergency_contact || '', notes: patient.notes || '', status: patient.status || 'active',
    });
  }

  async function saveEdit(event: FormEvent) {
    event.preventDefault(); setBusy(true);
    try {
      await api(`/patients/${editing.id}`, { method: 'PATCH', body: { ...form, allergies: asList(form.allergies), conditions: asList(form.conditions) } });
      showToast(t('success'), 'success'); setEditing(null); state.reload(); if (selected?.id === editing.id) summary.reload();
    } catch (error) { showToast(errorMessage(error), 'error'); }
    finally { setBusy(false); }
  }

  async function createPatient(event: FormEvent) {
    event.preventDefault(); setBusy(true);
    try {
      await api('/patients', { method: 'POST', body: { ...createForm, allergies: asList(createForm.allergies), conditions: asList(createForm.conditions) } });
      showToast(t('success'), 'success'); setCreating(false); setCreateForm({ allergies: '', conditions: '', status: 'active' }); state.reload();
    } catch (error) { showToast(errorMessage(error), 'error'); }
    finally { setBusy(false); }
  }

  return (
    <div className="page-enter">
      <PageHeader icon={<UsersRound size={24} />} title={t('patientsTitle')} subtitle={t('patientsSubtitle')} actions={<><div className="inline-search"><input className="input" placeholder={t('search')} value={query} onChange={(event) => setQuery(event.target.value)} /></div>{canWrite && hasRole('admin', 'clinical_reviewer') && <Button icon={<Plus size={16} />} onClick={() => setCreating(true)}>{t('create')}</Button>}<RefreshButton onClick={state.reload} loading={state.loading} /></>} />
      <ReadOnlyBanner />
      <PageState loading={state.loading} error={state.error} onRetry={state.reload}>
        <div className="patient-grid">
          {patients.length ? patients.map((patient: any) => (
            <Card key={patient.id} className="patient-card" tone="green">
              <div className="patient-card-head"><span className="patient-avatar">{String(patient.full_name || '?').split(' ').map((part: string) => part[0]).join('').slice(0, 2)}</span><div><strong>{patient.full_name}</strong><small>{patient.patient_code}</small></div><StatusPill value={patient.status} /></div>
              <KeyValue items={[{ label: t('statActiveMedicines'), value: patient.active_medicines ?? 0 }, { label: t('statPrescriptions'), value: patient.prescriptions ?? 0 }, { label: t('date'), value: formatDate(patient.date_of_birth, language) }, { label: t('bloodGroup') || 'Blood group', value: patient.blood_group || '—' }]} />
              <div className="card-button-row"><Button size="sm" variant="outline" icon={<Eye size={15} />} onClick={() => setSelected(patient)}>{t('view')}</Button>{canWrite && <Button size="sm" variant="ghost" onClick={() => openEdit(patient)}>{t('edit')}</Button>}</div>
            </Card>
          )) : <EmptyState title={t('noData')} icon={<UsersRound size={26} />} />}
        </div>
      </PageState>

      <Modal open={Boolean(selected)} onClose={() => setSelected(null)} title={selected?.full_name || t('patientsTitle')} subtitle={selected?.patient_code} size="lg" footer={<Button variant="outline" onClick={() => setSelected(null)}>{t('close')}</Button>}>
        <PageState loading={summary.loading} error={summary.error} onRetry={summary.reload}>
          {summary.data && <>
            <div className="stat-grid mini-stat-grid">
              <StatCard icon={<Pill size={18} />} label={t('statActiveMedicines')} value={summary.data.medicines?.length ?? 0} tone="green" />
              <StatCard icon={<FileText size={18} />} label={t('statPrescriptions')} value={summary.data.prescriptions?.length ?? 0} tone="brown" />
              <StatCard icon={<ShieldAlert size={18} />} label={t('statFindings')} value={summary.data.findings?.length ?? 0} tone="red" />
              <StatCard icon={<History size={18} />} label={t('statSnapshots')} value={summary.data.snapshots?.length ?? 0} tone="gold" />
            </div>
            <div className="content-grid two">
              <Card title={t('statActiveMedicines')}>{summary.data.medicines?.length ? <div className="list-stack">{summary.data.medicines.map((item: any) => <div key={item.id} className="list-row"><span className="list-icon"><Pill size={16} /></span><span><strong>{item.brand_name}</strong><small>{ingredientsDisplay(item.ingredients)} · {item.dosage || '—'}</small></span></div>)}</div> : <EmptyState title={t('noData')} />}</Card>
              <Card title={t('timeline')}>{summary.data.timeline?.length ? <div className="timeline compact-timeline">{summary.data.timeline.slice(0, 8).map((item: any) => <div key={item.id || `${item.type}-${item.timestamp}`} className="timeline-item"><span className="timeline-marker" /><div className="timeline-content"><strong>{titleCase(item.type || item.event_type)}</strong><small>{item.title || item.description} · <TimeStamp value={item.timestamp || item.created_at} /></small></div></div>)}</div> : <EmptyState title={t('noData')} />}</Card>
            </div>
            <Alert tone="info">{t('adherenceRate')}: {summary.data.adherence?.adherenceRate ?? 0}% · {t('reminderNote')}</Alert>
          </>}
        </PageState>
      </Modal>

      <Modal open={Boolean(editing)} onClose={() => setEditing(null)} title={t('edit')} size="lg" footer={<><Button variant="ghost" onClick={() => setEditing(null)}>{t('cancel')}</Button><Button loading={busy} onClick={() => { const formElement = document.getElementById('patient-edit-form') as HTMLFormElement | null; formElement?.requestSubmit(); }}>{t('save')}</Button></>}>
        <form id="patient-edit-form" className="form-grid two" onSubmit={saveEdit}>
          <Field label={t('fullName')}><input className="input" required value={form.fullName || ''} onChange={(event) => setForm({ ...form, fullName: event.target.value })} /></Field>
          <Field label={t('date')}><input className="input" type="date" value={form.dateOfBirth || ''} onChange={(event) => setForm({ ...form, dateOfBirth: event.target.value })} /></Field>
          <Field label={t('bloodGroup') || 'Blood group'}><input className="input" value={form.bloodGroup || ''} onChange={(event) => setForm({ ...form, bloodGroup: event.target.value })} /></Field>
          <Field label={t('status')}><select className="select" value={form.status || 'active'} onChange={(event) => setForm({ ...form, status: event.target.value })}><option value="active">{t('active')}</option><option value="inactive">{t('inactive')}</option><option value="archived">Archived</option></select></Field>
          <Field label={t('allergies') || 'Allergies'}><input className="input" value={form.allergies || ''} onChange={(event) => setForm({ ...form, allergies: event.target.value })} /></Field>
          <Field label={t('conditions') || 'Conditions'}><input className="input" value={form.conditions || ''} onChange={(event) => setForm({ ...form, conditions: event.target.value })} /></Field>
          <Field label={t('emergencyContact') || 'Emergency contact'}><input className="input" value={form.emergencyContact || ''} onChange={(event) => setForm({ ...form, emergencyContact: event.target.value })} /></Field>
          <Field label={t('notes')}><textarea className="textarea" rows={3} value={form.notes || ''} onChange={(event) => setForm({ ...form, notes: event.target.value })} /></Field>
        </form>
      </Modal>

      <Modal open={creating} onClose={() => setCreating(false)} title={t('create')} size="lg" footer={<><Button variant="ghost" onClick={() => setCreating(false)}>{t('cancel')}</Button><Button loading={busy} onClick={() => { const formElement = document.getElementById('patient-create-form') as HTMLFormElement | null; formElement?.requestSubmit(); }}>{t('create')}</Button></>}>
        <form id="patient-create-form" className="form-grid two" onSubmit={createPatient}>
          <Field label={t('fullName')}><input className="input" required value={createForm.fullName || ''} onChange={(event) => setCreateForm({ ...createForm, fullName: event.target.value })} /></Field>
          <Field label={t('userId') || 'Linked patient account ID'} hint={t('optional')}><input className="input" value={createForm.userId || ''} onChange={(event) => setCreateForm({ ...createForm, userId: event.target.value })} /></Field>
          <Field label={t('date')}><input className="input" type="date" value={createForm.dateOfBirth || ''} onChange={(event) => setCreateForm({ ...createForm, dateOfBirth: event.target.value })} /></Field>
          <Field label={t('bloodGroup') || 'Blood group'}><input className="input" value={createForm.bloodGroup || ''} onChange={(event) => setCreateForm({ ...createForm, bloodGroup: event.target.value })} /></Field>
          <Field label={t('allergies') || 'Allergies'}><input className="input" value={createForm.allergies || ''} onChange={(event) => setCreateForm({ ...createForm, allergies: event.target.value })} /></Field>
          <Field label={t('conditions') || 'Conditions'}><input className="input" value={createForm.conditions || ''} onChange={(event) => setCreateForm({ ...createForm, conditions: event.target.value })} /></Field>
          <Field label={t('emergencyContact') || 'Emergency contact'}><input className="input" value={createForm.emergencyContact || ''} onChange={(event) => setCreateForm({ ...createForm, emergencyContact: event.target.value })} /></Field>
          <Field label={t('notes')}><textarea className="textarea" rows={3} value={createForm.notes || ''} onChange={(event) => setCreateForm({ ...createForm, notes: event.target.value })} /></Field>
        </form>
      </Modal>
    </div>
  );
}

export function PrescriptionsPage() {
  const { canWrite } = useAuth();
  const { t, language } = useI18n();
  const { showToast } = useToast();
  const navigate = useNavigate();
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [preview, setPreview] = useState<any>(null);
  const [editing, setEditing] = useState<any>(null);
  const [form, setForm] = useState<any>({});
  const [busy, setBusy] = useState(false);
  const state = useAsyncData<any>(() => api(`/prescriptions${makeQuery({ status, page, limit: 20 })}`), [status, page]);

  function openEdit(item: any) {
    setEditing(item);
    setForm({ prescriptionDate: item.prescription_date || '', doctorName: item.doctor_name || '', notes: item.notes || '', status: item.status || 'processing' });
  }

  async function saveEdit(event: FormEvent) {
    event.preventDefault(); setBusy(true);
    try { await api(`/prescriptions/${editing.id}`, { method: 'PATCH', body: form }); showToast(t('success'), 'success'); setEditing(null); state.reload(); }
    catch (error) { showToast(errorMessage(error), 'error'); }
    finally { setBusy(false); }
  }

  async function finalize(item: any) {
    setBusy(true);
    try { const result = await api(`/prescriptions/${item.id}/finalize`, { method: 'POST' }); showToast(result.message || t('success'), 'info'); state.reload(); }
    catch (error) { showToast(errorMessage(error), 'error'); }
    finally { setBusy(false); }
  }

  return (
    <div className="page-enter">
      <PageHeader icon={<FileText size={24} />} title={t('prescriptionsTitle')} subtitle={t('prescriptionsSubtitle')} actions={<><select className="select" value={status} onChange={(event) => { setStatus(event.target.value); setPage(1); }}><option value="">{t('all')}</option>{['processing', 'verification_required', 'verified', 'rejected', 'screening_completed'].map((item) => <option key={item} value={item}>{t(statusLabelKey(item))}</option>)}</select>{canWrite && <Button icon={<ScanLine size={16} />} onClick={() => navigate('/app/scanner')}>{t('upload')}</Button>}<RefreshButton onClick={state.reload} loading={state.loading} /></>} />
      <ReadOnlyBanner />
      <PageState loading={state.loading} error={state.error} onRetry={state.reload}>
        <Card title={`${state.data?.total || 0} ${t('prescriptionsTitle').toLowerCase()}`} icon={<CalendarDays size={19} />}>
          <DataTable headers={[t('name'), t('date'), t('doctorName'), t('status'), t('candidates'), t('ocrConfidence'), t('actions')]} empty={!state.data?.items?.length}>
            {state.data?.items?.map((item: any) => <tr key={item.id}>
              <td><strong>{item.file_name}</strong><small className="table-subtext">{formatDateTime(item.created_at, language)}</small></td>
              <td>{formatDate(item.prescription_date, language)}</td><td>{item.doctor_name || '—'}</td><td><StatusPill value={item.status} /></td>
              <td><div className="candidate-counts"><Badge tone="yellow">{item.pending_candidates || 0} {t('pending')}</Badge><Badge tone="green">{item.verified_candidates || 0} {t('verified')}</Badge><Badge tone="red">{item.rejected_candidates || 0} {t('rejected')}</Badge></div></td>
              <td>{item.ocr_confidence != null ? `${item.ocr_confidence}%` : '—'}<small className="table-subtext">{item.ocr_engine || '—'}</small></td>
              <td><div className="table-actions"><Button size="sm" variant="ghost" icon={<Eye size={14} />} onClick={() => setPreview(item)}>{t('view')}</Button><Button size="sm" variant="outline" onClick={() => navigate(`/app/scanner?prescriptionId=${item.id}`)}>{t('candidates')}</Button>{canWrite && <Button size="sm" variant="ghost" onClick={() => openEdit(item)}>{t('edit')}</Button>}{canWrite && Number(item.pending_candidates || 0) === 0 && item.status === 'verification_required' && <Button size="sm" variant="ghost" loading={busy} onClick={() => finalize(item)}>{t('finalStatus')}</Button>}</div></td>
            </tr>)}
          </DataTable>
          <Pagination page={state.data?.page || 1} pages={state.data?.pages || 1} onPage={setPage} />
        </Card>
        {state.data?.items?.some((item: any) => item.status === 'verification_required') && <StatusFlow status="verification_required" />}
      </PageState>

      <Modal open={Boolean(preview)} onClose={() => setPreview(null)} title={preview?.file_name || t('prescriptionsTitle')} subtitle={`${t('finalStatus')}: ${preview ? t(statusLabelKey(preview.status)) : ''}`} size="xl" footer={<Button variant="outline" onClick={() => setPreview(null)}>{t('close')}</Button>}>
        {preview && <div className="file-preview">{String(preview.mime_type).startsWith('image/') ? <img src={`${API_BASE}/prescriptions/${preview.id}/file`} alt={preview.file_name} /> : <iframe title={preview.file_name} src={`${API_BASE}/prescriptions/${preview.id}/file`} />}</div>}
      </Modal>

      <Modal open={Boolean(editing)} onClose={() => setEditing(null)} title={t('edit')} footer={<><Button variant="ghost" onClick={() => setEditing(null)}>{t('cancel')}</Button><Button loading={busy} onClick={() => { const element = document.getElementById('prescription-edit-form') as HTMLFormElement | null; element?.requestSubmit(); }}>{t('save')}</Button></>}>
        <form id="prescription-edit-form" className="form-grid" onSubmit={saveEdit}>
          <Field label={t('prescriptionDate')}><input className="input" type="date" value={form.prescriptionDate || ''} onChange={(event) => setForm({ ...form, prescriptionDate: event.target.value })} /></Field>
          <Field label={t('doctorName')}><input className="input" value={form.doctorName || ''} onChange={(event) => setForm({ ...form, doctorName: event.target.value })} /></Field>
          <Field label={t('status')}><select className="select" value={form.status || 'processing'} onChange={(event) => setForm({ ...form, status: event.target.value })}>{['processing', 'verification_required', 'verified', 'rejected', 'screening_completed'].map((item) => <option key={item} value={item}>{t(statusLabelKey(item))}</option>)}</select></Field>
          <Field label={t('notes')}><textarea className="textarea" rows={3} value={form.notes || ''} onChange={(event) => setForm({ ...form, notes: event.target.value })} /></Field>
        </form>
      </Modal>
    </div>
  );
}

function statusLabelKey(value: string): string {
  const map: Record<string, string> = {
    processing: 'processing', verification_required: 'verificationRequired', verified: 'verified', rejected: 'rejected', screening_completed: 'screeningCompleted',
  };
  return map[value] || value;
}
