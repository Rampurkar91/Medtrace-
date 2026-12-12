import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  Activity, AlarmClock, ArrowRight, Bot, CalendarDays, Check, CircleCheck, CircleHelp,
  Clock3, Database, HeartPulse, MessageCircle, Pill, Plus, RefreshCw, Send, ShieldAlert,
  Sparkles, Trash2, TriangleAlert, Workflow, X,
} from 'lucide-react';
import { api, errorMessage, formatDateTime, ingredientsDisplay, titleCase, useAsyncData } from '../api';
import { useAuth } from '../auth';
import { AdherenceLineChart, SimpleBarChart } from '../charts';
import {
  Alert, Badge, Button, Card, EmptyState, Field, KeyValue, Modal, PageHeader,
  ProgressBar, SeverityPill, StatCard, StatusPill, TimeStamp, useToast,
} from '../components';
import { useI18n } from '../i18n';
import { DataTable, IngredientTags, PageState, ReadOnlyBanner, RefreshButton } from './common';

export function AICompanionPage() {
  const { session } = useAuth();
  const { t, language } = useI18n();
  const { showToast } = useToast();
  const [activeConversation, setActiveConversation] = useState<string | null>(null);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [showPipeline, setShowPipeline] = useState(false);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const status = useAsyncData<any>(() => api('/ai/status'), []);
  const conversations = useAsyncData<any>(() => api('/ai/conversations'), []);
  const messages = useAsyncData<any>(() => activeConversation ? api(`/ai/conversations/${activeConversation}/messages`) : Promise.resolve(null), [activeConversation]);
  const suggestions = [t('aiQ1'), t('aiQ2'), t('aiQ3'), t('aiQ4')];
  const patientId = session?.patientScope.ids[0] || undefined;

  useEffect(() => {
    if (!activeConversation && conversations.data?.items?.length) setActiveConversation(conversations.data.items[0].id);
  }, [conversations.data, activeConversation]);

  useEffect(() => { bottomRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' }); }, [messages.data, sending]);

  async function send(messageText = input) {
    const message = messageText.trim();
    if (!message || sending) return;
    setSending(true);
    try {
      const result = await api('/ai/chat', { method: 'POST', body: { conversationId: activeConversation || undefined, message, language, patientId } });
      setActiveConversation(result.conversationId);
      setInput('');
      messages.setData((current: any) => ({
        conversation: current?.conversation || { id: result.conversationId },
        items: [...(activeConversation ? (current?.items || []) : []), result.userMessage, result.assistantMessage],
      }));
      conversations.reload();
    } catch (error) { showToast(errorMessage(error), 'error'); }
    finally { setSending(false); }
  }

  async function newConversation() {
    try {
      const result = await api('/ai/conversations', { method: 'POST', body: { language, title: t('newConversation'), patientId } });
      setActiveConversation(result.conversation.id); setInput(''); conversations.reload();
    } catch (error) { showToast(errorMessage(error), 'error'); }
  }

  const pipelineStages = status.data?.pipelineStages || [];
  const tools = status.data?.tools || [];

  return (
    <div className="page-enter">
      <PageHeader icon={<Bot size={24} />} title={t('aiTitle')} subtitle={t('aiSubtitle')} actions={<><Badge tone="green" dot>{t('localTools')}</Badge><Button variant="outline" size="sm" icon={<Plus size={15} />} onClick={newConversation}>{t('newConversation')}</Button></>} />
      <Alert tone="safety" icon={<ShieldAlert size={18} />} title={t('aiDisclaimer')}>{t('noExternalLLM')} {t('professionalWarning')}</Alert>
      <div className="content-grid ai-grid">
        <div className="ai-sidebar">
          <Card title={t('conversationHistory')} icon={<MessageCircle size={18} />} actions={<RefreshButton onClick={conversations.reload} loading={conversations.loading} />}>
            {conversations.data?.items?.length ? <div className="conversation-list">{conversations.data.items.map((item: any) => <button key={item.id} type="button" className={`conversation-item ${activeConversation === item.id ? 'conversation-active' : ''}`} onClick={() => setActiveConversation(item.id)}><span><MessageCircle size={15} /></span><span><strong>{item.title}</strong><small>{item.language.toUpperCase()} · <TimeStamp value={item.updated_at} /></small></span></button>)}</div> : <EmptyState title={t('noData')} />}
          </Card>
          <Card title={t('toolsPipeline')} icon={<Workflow size={18} />} actions={<Button size="sm" variant="ghost" onClick={() => setShowPipeline((value) => !value)}>{showPipeline ? t('close') : t('view')}</Button>}>
            <div className="stat-grid mini-stat-grid"><StatCard icon={<Database size={17} />} tone="green" label={t('tools')} value={tools.length} /><StatCard icon={<Workflow size={17} />} tone="yellow" label={t('pipeline')} value={pipelineStages.length} /></div>
            {showPipeline && <><h4>{t('tools')}</h4><div className="tool-list">{tools.map((tool: any) => <div key={tool.id} className="tool-row"><CircleCheck size={14} /><span><strong>{tool.name}</strong><small>{tool.description}</small></span></div>)}</div><h4>{t('pipeline')}</h4><div className="pipeline-list">{pipelineStages.map((stage: string, index: number) => <div key={stage} className="pipeline-row"><span>{index + 1}</span>{stage}</div>)}</div></>}
            <Alert tone="info">{status.data?.warning}</Alert>
          </Card>
        </div>
        <Card className="chat-card" title={t('aiTitle')} icon={<Bot size={19} />} actions={<Badge tone="yellow">{language.toUpperCase()}</Badge>}>
          <PageState loading={messages.loading && Boolean(activeConversation)} error={messages.error} onRetry={messages.reload}>
            <div className="chat-window">
              {(messages.data?.items || []).length === 0 && <EmptyState icon={<Bot size={26} />} title={t('suggestedQuestions')} description={t('aiDisclaimer')} />}
              {(messages.data?.items || []).map((message: any) => <div key={message.id} className={`chat-bubble ${message.role === 'user' ? 'chat-user' : 'chat-assistant'}`}>
                <span className="chat-avatar">{message.role === 'user' ? <HeartPulse size={16} /> : <Bot size={16} />}</span>
                <div className="chat-message"><p>{message.content}</p><small><TimeStamp value={message.created_at} />{message.tool_name && ` · ${titleCase(message.tool_name)}`}</small>
                  {Array.isArray(message.sources) && message.sources.length > 0 && <details className="chat-details"><summary>{t('sources')} ({message.sources.length})</summary>{message.sources.map((source: any, index: number) => <div key={index}><strong>{source.title}</strong><small>{source.provenance || source.tier}</small></div>)}</details>}
                  {Array.isArray(message.pipeline) && message.pipeline.length > 0 && <details className="chat-details"><summary>{t('pipeline')} ({message.pipeline.length})</summary>{message.pipeline.map((stage: any, index: number) => <div key={index}><strong>{stage.stage}. {stage.name}</strong><small>{stage.status}{stage.detail ? ` · ${stage.detail}` : ''}</small></div>)}</details>}
                  {Array.isArray(message.safety_flags) && message.safety_flags.length > 0 && <div className="chat-flags">{message.safety_flags.map((flag: string) => <Badge key={flag} tone="yellow">{titleCase(flag)}</Badge>)}</div>}
                </div>
              </div>)}
              {sending && <div className="chat-bubble chat-assistant typing-bubble"><span className="chat-avatar"><Bot size={16} /></span><div className="typing-dots"><i /><i /><i /></div><small>{t('typing')}</small></div>}
              <div ref={bottomRef} />
            </div>
          </PageState>
          <div className="suggested-row">{suggestions.map((question) => <button key={question} type="button" className="suggested-chip" disabled={sending} onClick={() => void send(question)}>{question}</button>)}</div>
          <form className="chat-input" onSubmit={(event) => { event.preventDefault(); void send(); }}><input className="input" value={input} onChange={(event) => setInput(event.target.value)} placeholder={t('askPlaceholder')} maxLength={1000} disabled={sending} /><Button type="submit" loading={sending} icon={<Send size={16} />}>{t('send')}</Button></form>
        </Card>
      </div>
    </div>
  );
}

export function SymptomsPage() {
  const { canWrite, session } = useAuth();
  const { t, language } = useI18n();
  const { showToast } = useToast();
  const [form, setForm] = useState<any>({ symptom: '', severity: 'mild', notes: '', loggedAt: '' });
  const [busy, setBusy] = useState(false);
  const summary = useAsyncData<any>(() => api('/symptoms/summary'), []);
  const logs = useAsyncData<any>(() => api('/symptoms?days=90'), []);
  const bySymptom = (summary.data?.bySymptom || []).map((item: any) => ({ ...item, label: item.symptom }));
  const bySeverity = (summary.data?.bySeverity || []).map((item: any) => ({ ...item, label: titleCase(item.severity) }));

  async function logSymptom(event: FormEvent) {
    event.preventDefault(); setBusy(true);
    try {
      await api('/symptoms', { method: 'POST', body: { ...form, patientId: session?.patientScope.ids[0] || undefined, loggedAt: form.loggedAt || undefined } });
      showToast(t('success'), 'success'); setForm({ symptom: '', severity: 'mild', notes: '', loggedAt: '' }); summary.reload(); logs.reload();
    } catch (error) { showToast(errorMessage(error), 'error'); }
    finally { setBusy(false); }
  }

  async function remove(id: string) {
    setBusy(true);
    try { await api(`/symptoms/${id}`, { method: 'DELETE' }); showToast(t('success'), 'success'); summary.reload(); logs.reload(); }
    catch (error) { showToast(errorMessage(error), 'error'); }
    finally { setBusy(false); }
  }

  return (
    <div className="page-enter">
      <PageHeader icon={<Activity size={24} />} title={t('symptomsTitle')} subtitle={t('symptomsSubtitle')} actions={<RefreshButton onClick={() => { summary.reload(); logs.reload(); }} loading={summary.loading || logs.loading} />} />
      <Alert tone="warning" icon={<TriangleAlert size={18} />}>{t('temporalWarning')}</Alert>
      <ReadOnlyBanner />
      <PageState loading={summary.loading || logs.loading} error={summary.error || logs.error} onRetry={() => { summary.reload(); logs.reload(); }}>
        <div className="stat-grid">
          <StatCard icon={<Activity size={20} />} tone="green" label={t('recentSymptoms')} value={summary.data?.recent?.length ?? 0} />
          <StatCard icon={<HeartPulse size={20} />} tone="yellow" label={t('bySymptom')} value={summary.data?.bySymptom?.length ?? 0} />
          <StatCard icon={<ShieldAlert size={20} />} tone="red" label={t('bySeverity')} value={summary.data?.bySeverity?.length ?? 0} />
          <StatCard icon={<Pill size={20} />} tone="brown" label={t('statActiveMedicines')} value={summary.data?.medicines?.length ?? 0} />
        </div>
        <div className="chart-grid"><SimpleBarChart title={t('bySymptom')} data={bySymptom} xKey="label" color="#245C3A" /><SimpleBarChart title={t('bySeverity')} data={bySeverity} xKey="label" color="#E9B949" /></div>
        <div className="content-grid two">
          {canWrite && <Card title={t('logSymptom')} icon={<Plus size={19} />}><form className="form-grid" onSubmit={logSymptom}><div className="form-grid two"><Field label={t('symptomName')}><input className="input" required value={form.symptom} onChange={(event) => setForm({ ...form, symptom: event.target.value })} /></Field><Field label={t('symptomSeverity')}><select className="select" value={form.severity} onChange={(event) => setForm({ ...form, severity: event.target.value })}><option value="mild">{t('low')}</option><option value="moderate">{t('moderate')}</option><option value="severe">{t('high')}</option></select></Field></div><Field label={t('date')}><input className="input" type="datetime-local" value={form.loggedAt} onChange={(event) => setForm({ ...form, loggedAt: event.target.value })} /></Field><Field label={t('symptomNotes')}><textarea className="textarea" rows={3} value={form.notes} onChange={(event) => setForm({ ...form, notes: event.target.value })} /></Field><Button type="submit" loading={busy} icon={<Plus size={15} />}>{t('logSymptom')}</Button></form></Card>}
          <Card title={t('statActiveMedicines')} icon={<Pill size={19} />}><p className="muted">{t('temporalWarning')}</p>{summary.data?.medicines?.length ? <div className="chip-row">{summary.data.medicines.map((item: any) => <span key={`${item.brand_name}-${item.ingredients}`} className="chip"><strong>{item.brand_name}</strong><small>{ingredientsDisplay(item.ingredients)}</small></span>)}</div> : <EmptyState title={t('noData')} />}</Card>
        </div>
        <Card title={t('recentSymptoms')} icon={<CalendarDays size={19} />}><DataTable headers={[t('symptomName'), t('symptomSeverity'), t('date'), t('symptomNotes'), t('actions')]} empty={!logs.data?.items?.length}>{logs.data?.items?.map((item: any) => <tr key={item.id}><td><strong>{item.symptom}</strong></td><td><SeverityPill value={item.severity} /></td><td>{formatDateTime(item.logged_at, language)}</td><td>{item.notes || '—'}</td><td>{canWrite && <Button size="sm" variant="ghost" icon={<Trash2 size={14} />} loading={busy} onClick={() => remove(item.id)}>{t('delete')}</Button>}</td></tr>)}</DataTable></Card>
      </PageState>
    </div>
  );
}

export function DoseGuardianPage() {
  const { canWrite } = useAuth();
  const { t, language } = useI18n();
  const { showToast } = useToast();
  const [form, setForm] = useState<any>({ patientMedicineId: '', timeOfDay: '08:00', instructions: '' });
  const [busy, setBusy] = useState(false);
  const state = useAsyncData<any>(async () => {
    const [patients, schedules, doseLogs, adherence] = await Promise.all([api('/patients?limit=1'), api('/schedules'), api('/dose-logs'), api('/adherence')]);
    const patientId = patients.items?.[0]?.id;
    const summary = patientId ? await api(`/patients/${patientId}/summary`) : null;
    return { patients, schedules, doseLogs, adherence, summary };
  }, []);
  const medicines = state.data?.summary?.medicines || [];
  const adherence = state.data?.adherence || {};
  const trend = useMemo(() => (adherence.trend || []).map((item: any) => ({ ...item, label: new Date(`${item.day}T00:00:00Z`).toLocaleDateString(language === 'hi' ? 'hi-IN' : language === 'mr' ? 'mr-IN' : 'en-IN', { weekday: 'short', timeZone: 'UTC' }), pending: 0 })), [adherence.trend, language]);

  async function addSchedule(event: FormEvent) {
    event.preventDefault(); setBusy(true);
    try { await api('/schedules', { method: 'POST', body: form }); showToast(t('success'), 'success'); setForm({ patientMedicineId: '', timeOfDay: '08:00', instructions: '' }); state.reload(); }
    catch (error) { showToast(errorMessage(error), 'error'); }
    finally { setBusy(false); }
  }

  async function markDose(id: string, status: string) {
    setBusy(true);
    try { await api(`/dose-logs/${id}`, { method: 'PATCH', body: { status } }); state.reload(); }
    catch (error) { showToast(errorMessage(error), 'error'); }
    finally { setBusy(false); }
  }

  async function toggleSchedule(item: any) {
    setBusy(true);
    try { await api(`/schedules/${item.id}`, { method: 'PATCH', body: { active: !Boolean(item.active) } }); state.reload(); }
    catch (error) { showToast(errorMessage(error), 'error'); }
    finally { setBusy(false); }
  }

  return (
    <div className="page-enter">
      <PageHeader icon={<AlarmClock size={24} />} title={t('dosesTitle')} subtitle={t('dosesSubtitle')} actions={<RefreshButton onClick={state.reload} loading={state.loading} />} />
      <Alert tone="info" icon={<Pill size={18} />}>{t('reminderNote')}</Alert>
      <ReadOnlyBanner />
      <PageState loading={state.loading} error={state.error} onRetry={state.reload}>
        <div className="stat-grid">
          <StatCard icon={<Check size={20} />} tone="green" label={t('taken')} value={adherence.taken ?? 0} />
          <StatCard icon={<X size={20} />} tone="red" label={t('missed')} value={adherence.missed ?? 0} />
          <StatCard icon={<Clock3 size={20} />} tone="yellow" label={t('pendingDoses')} value={adherence.pending ?? 0} />
          <StatCard icon={<Activity size={20} />} tone="blue" label={t('adherenceRate')} value={`${adherence.adherenceRate ?? 0}%`} hint={t('reminderNote')} />
        </div>
        <AdherenceLineChart title={t('chartAdherence')} data={trend} />
        <div className="content-grid two">
          {canWrite && <Card title={t('addSchedule')} icon={<Plus size={19} />}><form className="form-grid" onSubmit={addSchedule}><Field label={t('medicine')}><select className="select" required value={form.patientMedicineId} onChange={(event) => setForm({ ...form, patientMedicineId: event.target.value })}><option value="">{t('medicine')}</option>{medicines.map((item: any) => <option key={item.id} value={item.id}>{item.brand_name} · {item.dosage || '—'}</option>)}</select></Field><div className="form-grid two"><Field label={t('scheduleTime')}><input className="input" type="time" required value={form.timeOfDay} onChange={(event) => setForm({ ...form, timeOfDay: event.target.value })} /></Field><Field label={t('instructions')}><input className="input" value={form.instructions} onChange={(event) => setForm({ ...form, instructions: event.target.value })} /></Field></div><Button type="submit" loading={busy} icon={<Plus size={15} />}>{t('addSchedule')}</Button></form></Card>}
          <Card title={t('schedules')} icon={<AlarmClock size={19} />}>{state.data?.schedules?.items?.length ? <div className="list-stack">{state.data.schedules.items.map((item: any) => <div key={item.id} className="list-row"><span className="list-icon"><Pill size={17} /></span><span><strong>{item.medicine_name}</strong><small>{item.time_of_day} · {item.dosage || '—'} · {item.instructions}</small></span><Button size="sm" variant={item.active ? 'ghost' : 'outline'} loading={busy} disabled={!canWrite} onClick={() => toggleSchedule(item)}>{item.active ? t('inactive') : t('active')}</Button></div>)}</div> : <EmptyState title={t('noData')} />}</Card>
        </div>
        <Card title={t('doseLogs')} icon={<CalendarDays size={19} />}><DataTable headers={[t('scheduledFor'), t('medicine'), t('dosage'), t('doseStatus'), t('date'), t('notes'), t('actions')]} empty={!state.data?.doseLogs?.items?.length}>{state.data?.doseLogs?.items?.map((item: any) => <tr key={item.id}><td>{formatDateTime(item.scheduled_for, language)}</td><td><strong>{item.medicine_name}</strong></td><td>{item.dosage || '—'}</td><td><StatusPill value={item.status} /></td><td>{item.logged_at ? formatDateTime(item.logged_at, language) : '—'}</td><td>{item.notes || '—'}</td><td><div className="table-actions">{canWrite && ['taken', 'missed', 'pending'].map((status) => <Button key={status} size="sm" variant={item.status === status ? 'primary' : 'ghost'} loading={busy} onClick={() => markDose(item.id, status)}>{t(status === 'taken' ? 'markTaken' : status === 'missed' ? 'markMissed' : 'markPending')}</Button>)}</div></td></tr>)}</DataTable></Card>
      </PageState>
    </div>
  );
}
