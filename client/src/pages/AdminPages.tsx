import { useEffect, useState, type FormEvent } from 'react';
import {
  Activity, BellRing, BookOpen, Check, CircleAlert, CircleCheck, Database, Download,
  ExternalLink, FileDown, FileText, GitBranch, HardDrive, History, KeyRound, Languages,
  LockKeyhole, LogOut, Mail, Phone, Plus, RefreshCw, Save, Send, Server, Settings2,
  ShieldAlert, ShieldCheck, Trash2, UserCog, UsersRound, Wifi, WifiOff, X,
} from 'lucide-react';
import { api, downloadFile, errorMessage, formatDateTime, makeQuery, titleCase, useAsyncData } from '../api';
import { useAuth } from '../auth';
import {
  Alert, Badge, Button, Card, EmptyState, Field, KeyValue, Modal, PageHeader,
  SafeExternalLink, SeverityPill, StatCard, StatusPill, Tabs, TierBadge, TimeStamp, useToast,
} from '../components';
import { useI18n, type Language } from '../i18n';
import { DataTable, IngredientTags, PageState, Pagination, RefreshButton, SafetyBanner } from './common';

export function EvidencePage() {
  const { t } = useI18n();
  const [input, setInput] = useState('');
  const [tier, setTier] = useState('');
  const [sourceType, setSourceType] = useState('');
  const [filters, setFilters] = useState({ q: '', tier: '', type: '', page: 1 });
  const [detailId, setDetailId] = useState<string | null>(null);
  const stats = useAsyncData<any>(() => api('/evidence/stats'), []);
  const evidence = useAsyncData<any>(() => api(`/evidence${makeQuery({ ...filters, limit: 20 })}`), [filters.q, filters.tier, filters.type, filters.page]);
  const detail = useAsyncData<any>(() => detailId ? api(`/evidence/${detailId}`) : Promise.resolve(null), [detailId]);

  return (
    <div className="page-enter">
      <PageHeader icon={<BookOpen size={24} />} title={t('evidenceTitle')} subtitle={t('evidenceSubtitle')} actions={<Badge tone="green">{stats.data?.total || 0} {t('totalRows').toLowerCase()}</Badge>} />
      <SafetyBanner compact />
      <div className="stat-grid">
        <StatCard icon={<ShieldCheck size={20} />} tone="green" label={t('tier1')} value={stats.data?.tier1Rules ?? 0} />
        <StatCard icon={<ExternalLink size={20} />} tone="brown" label={t('tier2')} value={stats.data?.tier2Pairs ?? 0} />
        <StatCard icon={<Database size={20} />} tone="yellow" label={t('evidenceStats')} value={stats.data?.total ?? 0} />
      </div>
      <Card title={t('evidenceSearch')} icon={<BookOpen size={19} />}><form className="catalogue-search" onSubmit={(event) => { event.preventDefault(); setFilters({ q: input, tier, type: sourceType, page: 1 }); }}><div className="form-grid three"><Field label={t('search')}><input className="input" value={input} onChange={(event) => setInput(event.target.value)} /></Field><Field label={t('tierFilter')}><select className="select" value={tier} onChange={(event) => setTier(event.target.value)}><option value="">{t('all')}</option><option value="tier1">{t('tier1')}</option><option value="tier2">{t('tier2')}</option><option value="external">{t('externalReference')}</option></select></Field><Field label={t('typeFilter')}><select className="select" value={sourceType} onChange={(event) => setSourceType(event.target.value)}><option value="">{t('all')}</option><option value="local_rule">{t('localRule')}</option><option value="external_reference_subset">{t('externalReference')}</option><option value="reference_portal">{t('referencePortal')}</option></select></Field></div><div className="form-actions"><Button type="submit" icon={<BookOpen size={15} />}>{t('search')}</Button><Button type="button" variant="ghost" onClick={() => { setInput(''); setTier(''); setSourceType(''); setFilters({ q: '', tier: '', type: '', page: 1 }); }}>{t('clear')}</Button></div></form></Card>
      <PageState loading={evidence.loading} error={evidence.error} onRetry={evidence.reload}>
        <Card title={`${evidence.data?.total || 0} ${t('totalRows').toLowerCase()}`} icon={<Database size={19} />}><DataTable headers={[t('name'), t('tierFilter'), t('typeFilter'), t('provenance'), t('datasetVersion'), t('reference'), t('actions')]} empty={!evidence.data?.items?.length}>{evidence.data?.items?.map((item: any) => <tr key={item.id}><td><strong>{item.title}</strong><small className="table-subtext">{item.description}</small></td><td><TierBadge tier={item.tier} /></td><td>{titleCase(item.source_type)}</td><td>{item.provenance || '—'}</td><td>{item.dataset_version || '—'}</td><td><SafeExternalLink href={item.reference_url}>{t('view')}</SafeExternalLink></td><td><Button size="sm" variant="outline" onClick={() => setDetailId(item.id)}>{t('details')}</Button></td></tr>)}</DataTable><Pagination page={evidence.data?.page || 1} pages={evidence.data?.pages || 1} onPage={(page) => setFilters((current) => ({ ...current, page }))} /></Card>
      </PageState>
      <Modal open={Boolean(detailId)} onClose={() => setDetailId(null)} title={t('details')} footer={<Button variant="outline" onClick={() => setDetailId(null)}>{t('close')}</Button>}><PageState loading={detail.loading} error={detail.error} onRetry={detail.reload}>{detail.data?.item && <><KeyValue items={[{ label: t('name'), value: detail.data.item.title }, { label: t('tierFilter'), value: <TierBadge tier={detail.data.item.tier} /> }, { label: t('typeFilter'), value: titleCase(detail.data.item.source_type) }, { label: t('provenance'), value: detail.data.item.provenance }, { label: t('datasetVersion'), value: detail.data.item.dataset_version || '—' }, { label: t('reference'), value: <SafeExternalLink href={detail.data.item.reference_url}>{t('view')}</SafeExternalLink> }]} /><Alert tone="info">{detail.data.item.description}</Alert><Alert tone="safety">{stats.data?.honestNote}</Alert></>}</PageState></Modal>
    </div>
  );
}

export function RulesPage() {
  const { canWrite, hasRole } = useAuth();
  const { t, language } = useI18n();
  const { showToast } = useToast();
  const [candidate, setCandidate] = useState<any>({ ingredientA: '', ingredientB: '', proposedSeverity: 'caution', rationale: '', evidenceSource: '', referenceUrl: '' });
  const [reviewing, setReviewing] = useState<any>(null);
  const [reviewNote, setReviewNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [versionsRule, setVersionsRule] = useState<any>(null);
  const state = useAsyncData<any>(async () => {
    const [rules, candidates, audit] = await Promise.all([api('/rules?status=approved'), api('/rule-candidates'), api('/audit-logs?entityType=interaction_rules&limit=20')]);
    return { rules, candidates, audit };
  }, []);
  const versions = useAsyncData<any>(() => versionsRule ? api(`/rules/${versionsRule.id}/versions`) : Promise.resolve(null), [versionsRule?.id]);

  async function submitCandidate(event: FormEvent) {
    event.preventDefault(); setBusy(true);
    try { await api('/rule-candidates', { method: 'POST', body: candidate }); showToast(t('success'), 'success'); setCandidate({ ingredientA: '', ingredientB: '', proposedSeverity: 'caution', rationale: '', evidenceSource: '', referenceUrl: '' }); state.reload(); }
    catch (error) { showToast(errorMessage(error), 'error'); }
    finally { setBusy(false); }
  }

  async function review(action: 'approve' | 'reject', event: FormEvent) {
    event.preventDefault(); setBusy(true);
    try { await api(`/rule-candidates/${reviewing.id}/${action}`, { method: 'POST', body: { reviewNote } }); showToast(t('success'), 'success'); setReviewing(null); setReviewNote(''); state.reload(); }
    catch (error) { showToast(errorMessage(error), 'error'); }
    finally { setBusy(false); }
  }

  return (
    <div className="page-enter">
      <PageHeader icon={<GitBranch size={24} />} title={t('rulesTitle')} subtitle={t('rulesSubtitle')} actions={<><Badge tone="green">{state.data?.rules?.items?.length || 0} {t('approvedRules').toLowerCase()}</Badge><RefreshButton onClick={state.reload} loading={state.loading} /></>} />
      <Alert tone="warning" icon={<ShieldAlert size={18} />}>{t('localApprovalNote')} {t('pendingExcluded')}</Alert>
      <PageState loading={state.loading} error={state.error} onRetry={state.reload}>
        <Card title={t('approvedRules')} icon={<ShieldCheck size={19} />}><DataTable headers={[t('rulePair'), t('severity'), t('description'), t('ruleEvidence'), t('reference'), t('status'), t('actions')]} empty={!state.data?.rules?.items?.length}>{state.data?.rules?.items?.map((rule: any) => <tr key={rule.id}><td><IngredientTags value={`${rule.ingredient_a}|${rule.ingredient_b}`} /></td><td><SeverityPill value={rule.severity} /></td><td>{rule.description}</td><td>{rule.evidence_source}</td><td><SafeExternalLink href={rule.reference_url}>{t('view')}</SafeExternalLink></td><td><StatusPill value={rule.status} /></td><td><Button size="sm" variant="ghost" onClick={() => setVersionsRule(rule)}>{t('ruleVersions')}</Button></td></tr>)}</DataTable></Card>
        <div className="content-grid two">
          <Card title={t('pendingCandidates')} icon={<GitBranch size={19} />}>{state.data?.candidates?.items?.length ? <div className="list-stack">{state.data.candidates.items.map((item: any) => <div key={item.id} className="candidate-review-row"><span><strong>{item.ingredient_a} + {item.ingredient_b}</strong><small>{item.rationale}</small><small>{item.evidence_source} · <StatusPill value={item.status} /></small></span>{canWrite && item.status === 'pending' && <div className="table-actions"><Button size="sm" variant="primary" onClick={() => { setReviewing({ ...item, action: 'approve' }); setReviewNote(''); }}>{t('approve')}</Button><Button size="sm" variant="danger" onClick={() => { setReviewing({ ...item, action: 'reject' }); setReviewNote(''); }}>{t('reject')}</Button></div>}</div>)}</div> : <EmptyState title={t('noData')} />}</Card>
          {canWrite && <Card title={t('submitCandidate')} icon={<Plus size={19} />}><form className="form-grid" onSubmit={submitCandidate}><div className="form-grid two"><Field label={t('ingredientA') || 'Ingredient A'}><input className="input" required value={candidate.ingredientA} onChange={(event) => setCandidate({ ...candidate, ingredientA: event.target.value })} /></Field><Field label={t('ingredientB') || 'Ingredient B'}><input className="input" required value={candidate.ingredientB} onChange={(event) => setCandidate({ ...candidate, ingredientB: event.target.value })} /></Field></div><div className="form-grid two"><Field label={t('proposedSeverity')}><select className="select" value={candidate.proposedSeverity} onChange={(event) => setCandidate({ ...candidate, proposedSeverity: event.target.value })}><option value="high">{t('high')}</option><option value="moderate">{t('moderate')}</option><option value="caution">{t('caution')}</option><option value="review">{t('review')}</option></select></Field><Field label={t('referenceUrl')}><input className="input" type="url" value={candidate.referenceUrl} onChange={(event) => setCandidate({ ...candidate, referenceUrl: event.target.value })} /></Field></div><Field label={t('ruleEvidence')}><input className="input" required value={candidate.evidenceSource} onChange={(event) => setCandidate({ ...candidate, evidenceSource: event.target.value })} /></Field><Field label={t('rationale')}><textarea className="textarea" rows={3} required minLength={8} value={candidate.rationale} onChange={(event) => setCandidate({ ...candidate, rationale: event.target.value })} /></Field><Button type="submit" loading={busy} icon={<Plus size={15} />}>{t('submitCandidate')}</Button></form></Card>}
        </div>
        <Card title={t('recentActivity')} icon={<History size={19} />}>{state.data?.audit?.items?.length ? <div className="timeline compact-timeline">{state.data.audit.items.slice(0, 8).map((item: any) => <div key={item.id} className="timeline-item"><span className="timeline-marker" /><div className="timeline-content"><strong>{titleCase(item.action)}</strong><small><TimeStamp value={item.created_at} /> · {titleCase(item.entity_type)}</small></div></div>)}</div> : <EmptyState title={t('noData')} />}</Card>
      </PageState>
      <Modal open={Boolean(reviewing)} onClose={() => setReviewing(null)} title={reviewing?.action === 'approve' ? t('approve') : t('rejectCandidate')} footer={<><Button variant="ghost" onClick={() => setReviewing(null)}>{t('cancel')}</Button><Button variant={reviewing?.action === 'approve' ? 'primary' : 'danger'} loading={busy} onClick={() => { const element = document.getElementById('review-form') as HTMLFormElement | null; element?.requestSubmit(); }}>{t('submit')}</Button></>}><form id="review-form" onSubmit={(event) => review(reviewing.action, event)}><Alert tone="warning">{reviewing?.ingredient_a} + {reviewing?.ingredient_b}</Alert><Field label={t('reviewNote')}><textarea className="textarea" rows={3} required minLength={3} value={reviewNote} onChange={(event) => setReviewNote(event.target.value)} /></Field><p>{t('localApprovalNote')}</p></form></Modal>
      <Modal open={Boolean(versionsRule)} onClose={() => setVersionsRule(null)} title={t('ruleVersions')} footer={<Button variant="outline" onClick={() => setVersionsRule(null)}>{t('close')}</Button>}><PageState loading={versions.loading} error={versions.error} onRetry={versions.reload}>{versions.data?.items?.length ? versions.data.items.map((item: any) => <Card key={item.id} title={`v${item.version}`}><p>{item.change_summary}</p><pre className="raw-text">{JSON.stringify(item.snapshot, null, 2)}</pre><small><TimeStamp value={item.created_at} /></small></Card>) : <EmptyState title={t('noData')} />}</PageState></Modal>
    </div>
  );
}

function localizedNotification(item: any, t: (key: string) => string) {
  const title = String(item.title || '');
  if (/verification/i.test(title)) return { title: t('verificationRequired'), body: t('mandatoryVerification') };
  if (/high-priority/i.test(title)) return { title: t('statHighPriority'), body: t('professionalWarning') };
  if (/integration/i.test(title)) return { title: t('integrationStatus'), body: t('demoData') };
  if (/candidate/i.test(title)) return { title: t('pendingCandidates'), body: t('pendingExcluded') };
  if (/access granted|authorized/i.test(title)) return { title: t('consentAccess'), body: t('readOnly') };
  return { title: title || t('info'), body: String(item.body || '') };
}

export function NotificationsPage() {
  const { t, language, setLanguage } = useI18n();
  const { showToast } = useToast();
  const [page, setPage] = useState(1);
  const [prefs, setPrefs] = useState<any>({ inAppEnabled: true, smsEnabled: false, language, reminderLeadMinutes: 30 });
  const [smsForm, setSmsForm] = useState({ toNumber: '', message: 'MedTrace reminder: this is a configuration test.' });
  const [busy, setBusy] = useState(false);
  const [smsResult, setSmsResult] = useState<any>(null);
  const state = useAsyncData<any>(async () => {
    const [notifications, preferences, smsStatus, smsLogs] = await Promise.all([api(`/notifications?limit=20&page=${page}`), api('/notifications/preferences'), api('/sms/status'), api('/sms/logs')]);
    return { notifications, preferences, smsStatus, smsLogs };
  }, [page]);

  useEffect(() => { if (state.data?.preferences) setPrefs(state.data.preferences); }, [state.data]);

  async function markRead(id: string) { try { await api(`/notifications/${id}/read`, { method: 'PATCH' }); state.reload(); } catch (error) { showToast(errorMessage(error), 'error'); } }
  async function markAll() { try { await api('/notifications/read-all', { method: 'POST' }); showToast(t('success'), 'success'); state.reload(); } catch (error) { showToast(errorMessage(error), 'error'); } }
  async function savePrefs(event: FormEvent) {
    event.preventDefault(); setBusy(true);
    try { await api('/notifications/preferences', { method: 'PATCH', body: prefs }); if (prefs.language) setLanguage(prefs.language as Language, false); showToast(t('success'), 'success'); state.reload(); }
    catch (error) { showToast(errorMessage(error), 'error'); }
    finally { setBusy(false); }
  }
  async function testSms(event: FormEvent) {
    event.preventDefault(); setBusy(true);
    try { const result = await api('/notifications/test-sms', { method: 'POST', body: smsForm }); setSmsResult(result); showToast(result.message, result.sent ? 'success' : result.ok ? 'info' : 'warning'); state.reload(); }
    catch (error) { showToast(errorMessage(error), 'error'); }
    finally { setBusy(false); }
  }

  return (
    <div className="page-enter">
      <PageHeader icon={<BellRing size={24} />} title={t('notificationsTitle')} subtitle={t('notificationsSubtitle')} actions={<><Badge tone="yellow">{state.data?.notifications?.unread || 0} {t('pending').toLowerCase()}</Badge><Button variant="outline" size="sm" onClick={markAll}>{t('markAllRead')}</Button></>} />
      <PageState loading={state.loading} error={state.error} onRetry={state.reload}>
        <div className="content-grid two">
          <Card title={t('preferences')} icon={<Settings2 size={19} />}><form className="form-grid" onSubmit={savePrefs}><label className="checkbox-row"><input type="checkbox" checked={Boolean(prefs.inAppEnabled)} onChange={(event) => setPrefs({ ...prefs, inAppEnabled: event.target.checked })} /><span>{t('inAppEnabled')}</span></label><label className="checkbox-row"><input type="checkbox" checked={Boolean(prefs.smsEnabled)} onChange={(event) => setPrefs({ ...prefs, smsEnabled: event.target.checked })} /><span>{t('smsEnabled')}</span></label><div className="form-grid two"><Field label={t('language')}><select className="select" value={prefs.language || language} onChange={(event) => setPrefs({ ...prefs, language: event.target.value })}><option value="en">English</option><option value="hi">हिंदी</option><option value="mr">मराठी</option></select></Field><Field label={t('reminderLeadMinutes')}><input className="input" type="number" min={0} max={240} value={prefs.reminderLeadMinutes ?? 30} onChange={(event) => setPrefs({ ...prefs, reminderLeadMinutes: Number(event.target.value) })} /></Field></div><Button type="submit" loading={busy} icon={<Save size={15} />}>{t('save')}</Button></form></Card>
          <Card title={t('smsStatus')} icon={state.data?.smsStatus?.configured ? <Wifi size={19} /> : <WifiOff size={19} />}><KeyValue items={[{ label: t('smsProvider'), value: state.data?.smsStatus?.provider || 'none' }, { label: t('ocrConfigured'), value: state.data?.smsStatus?.configured ? t('yes') : t('no') }, { label: t('warning'), value: state.data?.smsStatus?.honestStatus || '—' }]} /><Alert tone={state.data?.smsStatus?.configured ? 'info' : 'warning'}>{state.data?.smsStatus?.honestStatus}</Alert><form className="sms-form" onSubmit={testSms}><div className="form-grid two"><Field label={t('recipientNumber')}><input className="input" value={smsForm.toNumber} onChange={(event) => setSmsForm({ ...smsForm, toNumber: event.target.value })} placeholder="+919000000001" /></Field><Field label={t('testMessage')}><input className="input" value={smsForm.message} onChange={(event) => setSmsForm({ ...smsForm, message: event.target.value })} /></Field></div><Button type="submit" loading={busy} icon={<Send size={15} />}>{t('testSms')}</Button></form>{smsResult && <Alert tone={smsResult.status === 'not_sent' || smsResult.status === 'failed' ? 'warning' : 'info'}>{smsResult.message} · <strong>{smsResult.status}</strong></Alert>}</Card>
        </div>
        <div className="content-grid two">
          <Card title={t('navNotifications')} icon={<BellRing size={19} />}>{state.data?.notifications?.items?.length ? <div className="notification-page-list">{state.data.notifications.items.map((item: any) => { const text = localizedNotification(item, t); return <div key={item.id} className={`notification-page-row ${item.read_at ? '' : 'notification-unread'}`}><span className={`notification-dot severity-${item.severity || 'info'}`} /><span><strong>{text.title}</strong><small>{text.body}</small><small><TimeStamp value={item.created_at} /></small></span>{!item.read_at && <Button size="sm" variant="ghost" onClick={() => markRead(item.id)}>{t('markRead')}</Button>}</div>; })}</div> : <EmptyState title={t('noData')} />}<Pagination page={state.data?.notifications?.page || 1} pages={state.data?.notifications?.pages || 1} onPage={setPage} /></Card>
          <Card title={t('smsLogs')} icon={<History size={19} />}><DataTable headers={[t('date'), t('smsRecipient'), t('doseStatus'), t('smsProvider'), t('smsError')]} empty={!state.data?.smsLogs?.items?.length}>{state.data?.smsLogs?.items?.map((item: any) => <tr key={item.id}><td>{formatDateTime(item.created_at, language)}</td><td>{item.to_number}</td><td><StatusPill value={item.status} /></td><td>{item.provider}</td><td>{item.error || '—'}</td></tr>)}</DataTable></Card>
        </div>
      </PageState>
    </div>
  );
}

export function ReportsPage() {
  const { hasRole } = useAuth();
  const { t, language } = useI18n();
  const { showToast } = useToast();
  const [type, setType] = useState('medications');
  const [format, setFormat] = useState('csv');
  const [patientId, setPatientId] = useState('');
  const [busy, setBusy] = useState(false);
  const state = useAsyncData<any>(async () => {
    const [reports, analytics, patients] = await Promise.all([api('/reports?limit=30'), api('/analytics/overview'), api('/patients?limit=50')]);
    return { reports, analytics, patients };
  }, []);
  const reportTypes = [
    ['medications', 'medicationsReport'], ['interactions', 'interactionsReport'], ['adherence', 'adherenceReport'],
    ['reconciliation', 'reconciliationReport'], ['symptoms', 'symptomsReport'], ...(hasRole('admin') ? [['audit', 'auditReport']] : []),
  ];

  async function generate() {
    setBusy(true);
    try { await downloadFile(`/reports/export${makeQuery({ type, format, patientId })}`, `medtrace-${type}.${format}`); showToast(t('reportGenerated'), 'success'); state.reload(); }
    catch (error) { showToast(errorMessage(error), 'error'); }
    finally { setBusy(false); }
  }
  async function download(id: string, reportType: string, reportFormat: string) {
    setBusy(true);
    try { await downloadFile(`/reports/${id}/download`, `medtrace-${reportType}.${reportFormat}`); showToast(t('download'), 'success'); }
    catch (error) { showToast(errorMessage(error), 'error'); }
    finally { setBusy(false); }
  }

  return (
    <div className="page-enter">
      <PageHeader icon={<FileDown size={24} />} title={t('reportsTitle')} subtitle={t('reportsSubtitle')} actions={<Badge tone="green">{state.data?.reports?.total || 0} {t('generatedReports').toLowerCase()}</Badge>} />
      <SafetyBanner compact />
      <div className="content-grid two">
        <Card title={t('generateReport')} icon={<FileDown size={19} />}><div className="form-grid three"><Field label={t('reportType')}><select className="select" value={type} onChange={(event) => setType(event.target.value)}>{reportTypes.map(([value, key]) => <option key={value} value={value}>{t(key)}</option>)}</select></Field><Field label={t('reportFormat')}><select className="select" value={format} onChange={(event) => setFormat(event.target.value)}><option value="csv">CSV</option><option value="pdf">PDF</option></select></Field>{hasRole('admin', 'clinical_reviewer') && <Field label={t('patient')}><select className="select" value={patientId} onChange={(event) => setPatientId(event.target.value)}><option value="">{t('all')}</option>{(state.data?.patients?.items || []).map((item: any) => <option key={item.id} value={item.id}>{item.full_name}</option>)}</select></Field>}</div><Button loading={busy} icon={<Download size={15} />} onClick={generate}>{t('generateReport')}</Button><Alert tone="info">{t('demoData')}</Alert></Card>
        <Card title={t('datasetCoverage')} icon={<Database size={19} />}><KeyValue items={[{ label: t('totalRows'), value: state.data?.analytics?.datasetCoverage?.medicines ?? 0 }, { label: t('uniqueIngredients'), value: state.data?.analytics?.datasetCoverage?.uniqueIngredients ?? 0 }, { label: t('approvedRulesCount'), value: state.data?.analytics?.datasetCoverage?.tier1ApprovedRules ?? 0 }, { label: t('externalPairs'), value: state.data?.analytics?.datasetCoverage?.tier2ReferencePairs ?? 0 }]} /><Alert tone="warning">{state.data?.analytics?.datasetCoverage?.provenance}</Alert></Card>
      </div>
      <PageState loading={state.loading} error={state.error} onRetry={state.reload}>
        <Card title={t('generatedReports')} icon={<FileText size={19} />}><DataTable headers={[t('name'), t('reportType'), t('reportFormat'), t('totalRows'), t('date'), t('actions')]} empty={!state.data?.reports?.items?.length}>{state.data?.reports?.items?.map((item: any) => <tr key={item.id}><td><strong>{item.title}</strong></td><td>{titleCase(item.report_type)}</td><td><Badge tone="blue">{String(item.format).toUpperCase()}</Badge></td><td>{item.row_count}</td><td>{formatDateTime(item.created_at, language)}</td><td><Button size="sm" variant="outline" icon={<Download size={14} />} loading={busy} onClick={() => download(item.id, item.report_type, item.format)}>{t('download')}</Button></td></tr>)}</DataTable></Card>
      </PageState>
    </div>
  );
}

export function SettingsPage() {
  const { session, refresh, logout, canWrite, hasRole } = useAuth();
  const { t, language, setLanguage } = useI18n();
  const { showToast } = useToast();
  const [tab, setTab] = useState('profile');
  const [profile, setProfile] = useState<any>({ name: '', email: '', phone: '' });
  const [password, setPassword] = useState({ currentPassword: '', newPassword: '' });
  const [prefs, setPrefs] = useState<any>({ inAppEnabled: true, smsEnabled: false, language, reminderLeadMinutes: 30 });
  const [caregiverEmail, setCaregiverEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const state = useAsyncData<any>(async () => {
    const requests: Promise<any>[] = [api('/profile'), api('/profile/security'), api('/profile/caregivers'), api('/profile/audit'), api('/profile/preferences')];
    if (session?.user.role === 'admin') requests.push(api('/system/status'), api('/integrations'), api('/admin/users?limit=50'));
    const [profileData, security, consents, audit, preferences, system, integrations, users] = await Promise.all(requests);
    return { profile: profileData, security, consents, audit, preferences, system, integrations, users };
  }, [session?.user.role]);

  useEffect(() => {
    if (state.data?.profile?.user) setProfile({ name: state.data.profile.user.name, email: state.data.profile.user.email, phone: state.data.profile.user.phone || '' });
    if (state.data?.preferences) setPrefs(state.data.preferences);
  }, [state.data]);

  async function saveProfile(event: FormEvent) {
    event.preventDefault(); setBusy(true);
    try { await api('/profile', { method: 'PATCH', body: profile }); await refresh(); showToast(t('success'), 'success'); state.reload(); }
    catch (error) { showToast(errorMessage(error), 'error'); }
    finally { setBusy(false); }
  }
  async function changePassword(event: FormEvent) {
    event.preventDefault(); setBusy(true);
    try { await api('/auth/change-password', { method: 'POST', body: password }); showToast(t('success'), 'success'); setPassword({ currentPassword: '', newPassword: '' }); }
    catch (error) { showToast(errorMessage(error), 'error'); }
    finally { setBusy(false); }
  }
  async function savePrefs(event: FormEvent) {
    event.preventDefault(); setBusy(true);
    try { await api('/profile/preferences', { method: 'PATCH', body: prefs }); if (prefs.language) setLanguage(prefs.language as Language, false); showToast(t('success'), 'success'); state.reload(); }
    catch (error) { showToast(errorMessage(error), 'error'); }
    finally { setBusy(false); }
  }
  async function grantConsent(event: FormEvent) {
    event.preventDefault(); setBusy(true);
    try { await api('/profile/caregivers', { method: 'POST', body: { email: caregiverEmail } }); showToast(t('success'), 'success'); setCaregiverEmail(''); state.reload(); }
    catch (error) { showToast(errorMessage(error), 'error'); }
    finally { setBusy(false); }
  }
  async function revokeConsent(id: string) {
    setBusy(true);
    try { await api(`/profile/caregivers/${id}`, { method: 'DELETE' }); showToast(t('success'), 'success'); state.reload(); }
    catch (error) { showToast(errorMessage(error), 'error'); }
    finally { setBusy(false); }
  }
  async function revokeSessions() {
    setBusy(true);
    try { const result = await api('/profile/logout-other-sessions', { method: 'POST' }); showToast(`${result.revoked} ${t('revokeOtherSessions').toLowerCase()}`, 'success'); state.reload(); }
    catch (error) { showToast(errorMessage(error), 'error'); }
    finally { setBusy(false); }
  }
  async function updateUser(id: string, body: any) {
    setBusy(true);
    try { await api(`/admin/users/${id}/${Object.prototype.hasOwnProperty.call(body, 'role') ? 'role' : 'status'}`, { method: 'PATCH', body }); showToast(t('success'), 'success'); state.reload(); }
    catch (error) { showToast(errorMessage(error), 'error'); }
    finally { setBusy(false); }
  }

  const tabs = [
    { id: 'profile', label: t('profileSettings'), icon: <UserCog size={15} /> },
    { id: 'security', label: t('securitySettings'), icon: <LockKeyhole size={15} /> },
    { id: 'consents', label: t('consentSettings'), icon: <UsersRound size={15} /> },
    { id: 'preferences', label: t('preferences'), icon: <BellRing size={15} /> },
    ...(hasRole('admin') ? [{ id: 'admin', label: t('adminSettings'), icon: <Server size={15} /> }] : []),
  ];

  return (
    <div className="page-enter">
      <PageHeader icon={<Settings2 size={24} />} title={t('settingsTitle')} subtitle={t('settingsSubtitle')} actions={<><Badge tone="green">{session?.user.role.replace('_', ' ')}</Badge><Button variant="ghost" size="sm" icon={<LogOut size={15} />} onClick={async () => { await logout(); window.location.assign('/'); }}>{t('navLogout')}</Button></>} />
      <Tabs items={tabs} active={tab} onChange={setTab} />
      <PageState loading={state.loading} error={state.error} onRetry={state.reload}>
        {tab === 'profile' && <div className="content-grid two"><Card title={t('profileSettings')} icon={<UserCog size={19} />}><form className="form-grid" onSubmit={saveProfile}><Field label={t('fullName')}><input className="input" required value={profile.name || ''} onChange={(event) => setProfile({ ...profile, name: event.target.value })} /></Field><Field label={t('email')}><input className="input" type="email" required value={profile.email || ''} onChange={(event) => setProfile({ ...profile, email: event.target.value })} /></Field><Field label={t('phone')}><input className="input" value={profile.phone || ''} onChange={(event) => setProfile({ ...profile, phone: event.target.value })} /></Field><Button type="submit" loading={busy} icon={<Save size={15} />}>{t('save')}</Button></form></Card><Card title={t('language')} icon={<Languages size={19} />}><p>{t('languageGuidance')}</p><div className="language-pills">{[['en', 'English'], ['hi', 'हिंदी'], ['mr', 'मराठी']].map(([code, label]) => <button key={code} type="button" className={`language-pill ${language === code ? 'language-pill-active' : ''}`} onClick={() => setLanguage(code as Language)}>{label}</button>)}</div><Alert tone="info">{t('tagline')}</Alert><KeyValue items={[{ label: t('institution'), value: 'VIT Pune' }, { label: t('patientRecord'), value: (state.data?.profile?.patient as any)?.full_name || '—' }, { label: t('readOnly'), value: canWrite ? t('no') : t('yes') }]} /></Card></div>}

        {tab === 'security' && <div className="content-grid two"><Card title={t('changePassword')} icon={<KeyRound size={19} />}><form className="form-grid" onSubmit={changePassword}><Field label={t('currentPassword')}><input className="input" type="password" required value={password.currentPassword} onChange={(event) => setPassword({ ...password, currentPassword: event.target.value })} /></Field><Field label={t('newPassword')} hint={t('passwordHint')}><input className="input" type="password" required value={password.newPassword} onChange={(event) => setPassword({ ...password, newPassword: event.target.value })} /></Field><Button type="submit" loading={busy} icon={<KeyRound size={15} />}>{t('changePassword')}</Button></form><Alert tone="info">{t('passwordHashNote')}</Alert></Card><Card title={t('securitySettings')} icon={<LockKeyhole size={19} />}><KeyValue items={[{ label: t('email'), value: session?.user.email }, { label: t('lastLoginAt'), value: session?.user.lastLoginAt ? formatDateTime(session.user.lastLoginAt, language) : '—' }, { label: t('accountActive'), value: session?.user.active ? t('yes') : t('no') }, { label: t('passwordResetEmail') || 'Password reset email', value: state.data?.security?.passwordResetEmail || 'not_configured' }, { label: t('twoFactorAuth') || 'Two-factor authentication', value: state.data?.security?.twoFactorAuth || 'not_configured' }]} /><Button variant="outline" loading={busy} icon={<LogOut size={15} />} onClick={revokeSessions}>{t('revokeOtherSessions')}</Button><h4>{t('conversationHistory')}</h4><div className="list-stack">{(state.data?.security?.sessions || []).map((item: any) => <div key={item.id} className="list-row"><span className="list-icon"><KeyRound size={16} /></span><span><strong>{item.user_agent || 'Session'}</strong><small>{item.ip || '—'} · {formatDateTime(item.created_at, language)}</small></span><StatusPill value={item.revoked_at ? 'revoked' : 'active'} /></div>)}</div></Card></div>}

        {tab === 'consents' && <div className="content-grid two"><Card title={t('grantConsent')} icon={<UsersRound size={19} />}>{canWrite && (hasRole('patient', 'admin') ? <form className="form-grid" onSubmit={grantConsent}><Field label={t('caregiverEmail')}><input className="input" type="email" required value={caregiverEmail} onChange={(event) => setCaregiverEmail(event.target.value)} placeholder="caregiver@medtrace.demo" /></Field><Button type="submit" loading={busy} icon={<Plus size={15} />}>{t('grantConsent')}</Button></form> : <Alert tone="info">{t('noPermission')}</Alert>)}<Alert tone="warning">{t('readOnly')} · {t('consentAccess')}</Alert></Card><Card title={t('consentSettings')} icon={<ShieldCheck size={19} />}>{state.data?.consents?.items?.length ? <div className="list-stack">{state.data.consents.items.map((item: any) => <div key={item.id} className="list-row"><span className="list-icon"><UsersRound size={17} /></span><span><strong>{item.caregiver_name || item.name}</strong><small>{item.caregiver_email || item.email} · {t('consentExpires')}: {item.expires_at || '—'}</small></span><StatusPill value={item.status} />{canWrite && item.status === 'approved' && <Button size="sm" variant="ghost" icon={<Trash2 size={14} />} loading={busy} onClick={() => revokeConsent(item.id)}>{t('revokeConsent')}</Button>}</div>)}</div> : <EmptyState title={t('noData')} />}</Card></div>}

        {tab === 'preferences' && <Card title={t('preferences')} icon={<BellRing size={19} />}><form className="form-grid" onSubmit={savePrefs}><label className="checkbox-row"><input type="checkbox" checked={Boolean(prefs.inAppEnabled)} onChange={(event) => setPrefs({ ...prefs, inAppEnabled: event.target.checked })} /><span>{t('inAppEnabled')}</span></label><label className="checkbox-row"><input type="checkbox" checked={Boolean(prefs.smsEnabled)} onChange={(event) => setPrefs({ ...prefs, smsEnabled: event.target.checked })} /><span>{t('smsEnabled')}</span></label><div className="form-grid two"><Field label={t('language')}><select className="select" value={prefs.language || language} onChange={(event) => setPrefs({ ...prefs, language: event.target.value })}><option value="en">English</option><option value="hi">हिंदी</option><option value="mr">मराठी</option></select></Field><Field label={t('reminderLeadMinutes')}><input className="input" type="number" min={0} max={240} value={prefs.reminderLeadMinutes ?? 30} onChange={(event) => setPrefs({ ...prefs, reminderLeadMinutes: Number(event.target.value) })} /></Field></div><Button type="submit" loading={busy} icon={<Save size={15} />}>{t('save')}</Button></form></Card>}

        {tab === 'admin' && hasRole('admin') && <>
          <div className="stat-grid"><StatCard icon={<Server size={20} />} tone="green" label={t('systemNode')} value={state.data?.system?.nodeVersion || '—'} /><StatCard icon={<Database size={20} />} tone="brown" label={t('databaseTables')} value={state.data?.system?.database?.tables || 0} /><StatCard icon={<UsersRound size={20} />} tone="yellow" label={t('userManagement')} value={state.data?.system?.counts?.users || 0} /><StatCard icon={<History size={20} />} tone="blue" label={t('auditReport')} value={state.data?.system?.counts?.auditLogs || 0} /></div>
          <div className="content-grid two"><Card title={t('systemStatus')} icon={<HardDrive size={19} />}><KeyValue items={[{ label: t('databaseTables'), value: state.data?.system?.database?.tables }, { label: t('uploadDirectory'), value: state.data?.system?.storage?.uploadDir }, { label: t('secretsExposed'), value: state.data?.system?.secretsExposed ? t('yes') : t('no') }]} /><Alert tone="info">{t('demoData')}</Alert></Card><Card title={t('integrations')} icon={<Wifi size={19} />}>{(state.data?.integrations?.items || []).map((item: any) => <div key={item.service} className="integration-row"><span><strong>{item.label}</strong><small>{item.detail}</small></span><Badge tone={item.configured ? 'green' : 'yellow'} dot>{titleCase(item.status)}</Badge></div>)}</Card></div>
          <Card title={t('userManagement')} icon={<UsersRound size={19} />}><DataTable headers={[t('name'), t('email'), t('userRole'), t('language'), t('lastLoginAt'), t('accountActive'), t('actions')]} empty={!state.data?.users?.items?.length}>{state.data?.users?.items?.map((user: any) => <tr key={user.id}><td><strong>{user.name}</strong></td><td>{user.email}</td><td><select className="select select-compact" value={user.role} disabled={busy || user.id === session?.user.id} onChange={(event) => updateUser(user.id, { role: event.target.value })}>{['patient', 'caregiver', 'clinical_reviewer', 'admin'].map((role) => <option key={role} value={role}>{titleCase(role)}</option>)}</select></td><td>{user.language.toUpperCase()}</td><td>{user.last_login_at ? formatDateTime(user.last_login_at, language) : '—'}</td><td><StatusPill value={user.active ? 'active' : 'inactive'} /></td><td><Button size="sm" variant={user.active ? 'ghost' : 'outline'} loading={busy} disabled={user.id === session?.user.id} onClick={() => updateUser(user.id, { active: !Boolean(user.active) })}>{user.active ? t('inactive') : t('active')}</Button></td></tr>)}</DataTable></Card>
        </>}
      </PageState>
    </div>
  );
}
