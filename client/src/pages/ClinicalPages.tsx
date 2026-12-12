import { useEffect, useMemo, useState, type DragEvent, type FormEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  ArrowRight, BookOpen, Check, CircleCheck, CircleHelp, Clock3, Database, ExternalLink,
  FileText, GitBranch, GitCompareArrows, History, Layers, Pill, Plus, RefreshCw,
  ScanLine, Search, ShieldAlert, ShieldCheck, Sparkles, TriangleAlert, Upload, X,
} from 'lucide-react';
import {
  API_BASE, api, errorMessage, formatDate, formatDateTime, ingredientsDisplay,
  makeQuery, titleCase, useAsyncData,
} from '../api';
import { useAuth } from '../auth';
import {
  Alert, Badge, Button, Card, EmptyState, Field, KeyValue, Modal, PageHeader,
  ProgressBar, SafeExternalLink, SeverityPill, StatCard, StatusPill, TierBadge,
  TimeStamp, useToast,
} from '../components';
import { useI18n } from '../i18n';
import { DataTable, IngredientTags, PageState, Pagination, ReadOnlyBanner, SafetyBanner, StatusFlow } from './common';

function uploadWithProgress(form: FormData, onProgress: (value: number) => void): Promise<any> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `${API_BASE}/prescriptions/upload`);
    xhr.withCredentials = true;
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress(Math.min(95, Math.round((event.loaded / event.total) * 90) + 5));
      else onProgress(55);
    };
    xhr.onload = () => {
      let payload: any = {};
      try { payload = JSON.parse(xhr.responseText || '{}'); } catch { payload = { error: 'Upload failed.' }; }
      if (xhr.status >= 200 && xhr.status < 300) { onProgress(100); resolve(payload); }
      else reject(new Error(payload.error || `Upload failed (${xhr.status})`));
    };
    xhr.onerror = () => reject(new Error('Network error during upload.'));
    xhr.send(form);
  });
}

export function ScannerPage() {
  const { session, canWrite } = useAuth();
  const { t, language } = useI18n();
  const { showToast } = useToast();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const selectedId = params.get('prescriptionId') || '';
  const prescriptions = useAsyncData<any>(() => api('/prescriptions?limit=50'), []);
  const patients = useAsyncData<any>(() => api('/patients?limit=50'), []);
  const ocrStatus = useAsyncData<any>(() => api('/ocr/status'), []);
  const candidates = useAsyncData<any>(() => selectedId ? api(`/prescriptions/${selectedId}/candidates`) : Promise.resolve(null), [selectedId]);
  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [patientId, setPatientId] = useState(session?.patientScope.ids[0] || '');
  const [prescriptionDate, setPrescriptionDate] = useState('');
  const [doctorName, setDoctorName] = useState('');
  const [manualText, setManualText] = useState('');
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [dragActive, setDragActive] = useState(false);
  const [edits, setEdits] = useState<Record<string, any>>({});
  const [rejecting, setRejecting] = useState<any>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [manualOpen, setManualOpen] = useState(false);
  const [manualForm, setManualForm] = useState<any>({ rawName: '', ingredient: '', dosage: '', frequency: '', duration: '' });
  const [busy, setBusy] = useState(false);
  const [reextractText, setReextractText] = useState('');

  const selectedRx = useMemo(() => prescriptions.data?.items?.find((item: any) => item.id === selectedId), [prescriptions.data, selectedId]);
  const candidateItems = candidates.data?.items || [];
  const pending = candidateItems.filter((item: any) => item.status === 'pending');
  const reviewed = candidateItems.filter((item: any) => item.status !== 'pending');

  useEffect(() => {
    if (!file) { setPreviewUrl(null); return undefined; }
    if (!file.type.startsWith('image/')) { setPreviewUrl(null); return undefined; }
    const url = URL.createObjectURL(file);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  useEffect(() => {
    const next: Record<string, any> = {};
    for (const candidate of candidateItems) next[candidate.id] = {
      correctedName: candidate.corrected_name || candidate.raw_name || '',
      ingredient: candidate.ingredient || '', dosage: candidate.dosage || '',
      frequency: candidate.frequency || '', duration: candidate.duration || '', uncertain: Boolean(candidate.uncertain),
    };
    setEdits(next);
    setReextractText(String(candidates.data?.prescription?.raw_text || ''));
  }, [candidates.data]);

  function chooseFile(next: File | null) {
    if (!next) return;
    const extension = next.name.split('.').pop()?.toLowerCase();
    if (!['jpg', 'jpeg', 'png', 'pdf'].includes(extension || '')) { showToast(t('supportedFormats'), 'error'); return; }
    if (next.size > 8 * 1024 * 1024) { showToast(t('supportedFormats'), 'error'); return; }
    setFile(next);
  }

  function onDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault(); setDragActive(false);
    chooseFile(event.dataTransfer.files?.[0] || null);
  }

  async function upload(event?: FormEvent) {
    event?.preventDefault();
    if (!file) { showToast(t('selectFile'), 'warning'); return; }
    setUploading(true); setProgress(5);
    try {
      const form = new FormData();
      form.append('file', file);
      if (patientId) form.append('patientId', patientId);
      if (prescriptionDate) form.append('prescriptionDate', prescriptionDate);
      if (doctorName) form.append('doctorName', doctorName);
      if (manualText.trim()) form.append('manualText', manualText);
      const result = await uploadWithProgress(form, setProgress);
      setParams({ prescriptionId: result.prescription.id });
      prescriptions.reload();
      showToast(`${t('upload')} · ${result.candidates?.length || 0} ${t('candidates').toLowerCase()}`, 'success');
      setFile(null); setManualText('');
    } catch (error) { showToast(errorMessage(error), 'error'); }
    finally { setUploading(false); window.setTimeout(() => setProgress(0), 800); }
  }

  function updateEdit(id: string, key: string, value: unknown) {
    setEdits((current) => ({ ...current, [id]: { ...(current[id] || {}), [key]: value } }));
  }

  async function verify(candidate: any) {
    setBusy(true);
    try {
      await api(`/candidates/${candidate.id}/verify`, { method: 'POST', body: edits[candidate.id] || {} });
      showToast(t('saveVerified'), 'success'); candidates.reload(); prescriptions.reload();
    } catch (error) { showToast(errorMessage(error), 'error'); }
    finally { setBusy(false); }
  }

  async function reject(event: FormEvent) {
    event.preventDefault(); setBusy(true);
    try {
      await api(`/candidates/${rejecting.id}/reject`, { method: 'POST', body: { reason: rejectReason } });
      showToast(t('success'), 'success'); setRejecting(null); setRejectReason(''); candidates.reload(); prescriptions.reload();
    } catch (error) { showToast(errorMessage(error), 'error'); }
    finally { setBusy(false); }
  }

  async function addManual(event: FormEvent) {
    event.preventDefault(); setBusy(true);
    try {
      await api(`/prescriptions/${selectedId}/candidates`, { method: 'POST', body: manualForm });
      showToast(t('success'), 'success'); setManualOpen(false); setManualForm({ rawName: '', ingredient: '', dosage: '', frequency: '', duration: '' }); candidates.reload();
    } catch (error) { showToast(errorMessage(error), 'error'); }
    finally { setBusy(false); }
  }

  async function reextract(event: FormEvent) {
    event.preventDefault(); setBusy(true);
    try {
      await api(`/prescriptions/${selectedId}/reextract`, { method: 'POST', body: { text: reextractText } });
      showToast(t('success'), 'success'); candidates.reload(); prescriptions.reload();
    } catch (error) { showToast(errorMessage(error), 'error'); }
    finally { setBusy(false); }
  }

  async function runScreening() {
    if (pending.length) { showToast(t('unresolvedCandidates'), 'warning'); return; }
    setBusy(true);
    try {
      await api('/screening/run', { method: 'POST', body: { patientId: selectedRx?.patient_id, tier: 'both' } });
      showToast(t('screeningCompleted'), 'success');
      navigate('/app/screening');
    } catch (error) { showToast(errorMessage(error), 'error'); }
    finally { setBusy(false); }
  }

  return (
    <div className="page-enter">
      <PageHeader icon={<ScanLine size={24} />} title={t('scannerTitle')} subtitle={t('scannerSubtitle')} actions={<><Badge tone={ocrStatus.data?.configured ? 'green' : 'yellow'} dot>{ocrStatus.data?.configured ? t('ocrConfigured') : t('ocrNotConfigured')}</Badge><select className="select" value={selectedId} onChange={(event) => setParams(event.target.value ? { prescriptionId: event.target.value } : {})}><option value="">{t('selectPrescription') || t('prescriptionsTitle')}</option>{(prescriptions.data?.items || []).map((item: any) => <option key={item.id} value={item.id}>{item.file_name} · {formatDate(item.prescription_date, language)}</option>)}</select></>} />
      <Alert tone="warning" icon={<ShieldAlert size={18} />} title={t('mandatoryVerification')}>{t('excludedUnverified')} {t('professionalWarning')}</Alert>
      <ReadOnlyBanner />
      <div className="content-grid scanner-grid">
        <Card title={t('upload')} icon={<Upload size={19} />} subtitle={t('supportedFormats')}>
          <form onSubmit={upload} className="scanner-form">
            <div className={`dropzone ${dragActive ? 'dropzone-active' : ''}`} onDragOver={(event) => { event.preventDefault(); setDragActive(true); }} onDragLeave={() => setDragActive(false)} onDrop={onDrop}>
              {previewUrl ? <img src={previewUrl} alt={t('chooseFile')} /> : file ? <div className="file-placeholder"><FileText size={34} /><strong>{file.name}</strong><small>{(file.size / 1024).toFixed(0)} KB</small></div> : <><Upload size={30} /><strong>{t('dragDrop')}</strong><span>{t('supportedFormats')}</span></>}
              <input type="file" accept=".jpg,.jpeg,.png,.pdf,image/jpeg,image/png,application/pdf" onChange={(event) => chooseFile(event.target.files?.[0] || null)} aria-label={t('chooseFile')} />
            </div>
            {uploading && <ProgressBar value={progress} label={t('upload')} tone="green" />}
            <div className="form-grid two">
              <Field label={t('patient')}><select className="select" value={patientId} onChange={(event) => setPatientId(event.target.value)}><option value="">{t('patientRecord')}</option>{(patients.data?.items || []).map((item: any) => <option key={item.id} value={item.id}>{item.full_name}</option>)}</select></Field>
              <Field label={t('prescriptionDate')}><input className="input" type="date" value={prescriptionDate} onChange={(event) => setPrescriptionDate(event.target.value)} /></Field>
              <Field label={t('doctorName')}><input className="input" value={doctorName} onChange={(event) => setDoctorName(event.target.value)} /></Field>
              <Field label={t('manualText')}><textarea className="textarea" rows={2} value={manualText} onChange={(event) => setManualText(event.target.value)} placeholder={t('manualEntry')} /></Field>
            </div>
            <div className="scanner-actions"><label className="file-button"><Upload size={15} />{t('chooseFile')}<input type="file" accept=".jpg,.jpeg,.png,.pdf" onChange={(event) => chooseFile(event.target.files?.[0] || null)} /></label><Button type="submit" loading={uploading} disabled={!canWrite || !file} icon={<ScanLine size={16} />}>{t('upload')}</Button></div>
            <div className="sample-links"><span>{t('sampleDownload')}:</span>{['sample-prescription-1.png', 'sample-prescription-2.png', 'sample-prescription-pending.png', 'sample-prescription-text.pdf'].map((name) => <a key={name} href={`/samples/${name}`} download><FileText size={13} />{name.includes('pdf') ? 'PDF' : name.split('-').pop()?.replace('.png', '')}</a>)}</div>
          </form>
          <Card className="ocr-status-card" title={t('ocrStatus')} icon={<Database size={17} />}><KeyValue items={[{ label: t('ocrEngine'), value: ocrStatus.data?.engine || '—' }, { label: t('ocrConfigured'), value: ocrStatus.data?.configured ? t('yes') : t('no') }, { label: t('supportedFormats'), value: (ocrStatus.data?.imageFormats || []).join(', ') + ' · PDF' }]} /><p>{ocrStatus.data?.note}</p></Card>
        </Card>

        <div className="scanner-results">
          <PageState loading={candidates.loading && Boolean(selectedId)} error={candidates.error} onRetry={candidates.reload}>
            {!selectedId ? <Card><EmptyState icon={<ScanLine size={26} />} title={t('noData')} description={t('dragDrop')} /></Card> : <>
              <Card title={candidates.data?.prescription?.file_name || t('prescriptionsTitle')} icon={<FileText size={19} />} actions={<StatusPill value={candidates.data?.prescription?.status} />}>
                <StatusFlow status={candidates.data?.prescription?.status} />
                <KeyValue items={[{ label: t('ocrEngine'), value: candidates.data?.prescription?.ocr_engine || '—' }, { label: t('ocrConfidence'), value: candidates.data?.prescription?.ocr_confidence != null ? `${candidates.data.prescription.ocr_confidence}%` : '—' }, { label: t('prescriptionDate'), value: formatDate(candidates.data?.prescription?.prescription_date, language) }, { label: t('doctorName'), value: candidates.data?.prescription?.doctor_name || '—' }]} />
                {candidates.data?.ocrStatus?.note && <Alert tone="info">{candidates.data.ocrStatus.note}</Alert>}
              </Card>

              <Card title={`${t('candidates')} · ${pending.length} ${t('pending').toLowerCase()}`} icon={<Pill size={19} />} actions={<><Button size="sm" variant="outline" icon={<Plus size={14} />} disabled={!canWrite} onClick={() => setManualOpen(true)}>{t('manualAdd')}</Button><Button size="sm" variant="ghost" icon={<RefreshCw size={14} />} disabled={!canWrite} onClick={() => candidates.reload()}>{t('refresh')}</Button></>}>
                {candidateItems.length === 0 ? <EmptyState title={t('noCandidates')} icon={<CircleHelp size={26} />} /> : <div className="candidate-list">
                  {pending.map((candidate: any) => <div key={candidate.id} className="candidate-card">
                    <div className="candidate-head"><span className="candidate-number">{candidate.line_text?.trim().slice(0, 1) || '•'}</span><div><strong>{candidate.raw_name}</strong><small>{candidate.line_text}</small></div><Badge tone={candidate.uncertain ? 'yellow' : 'blue'} dot>{candidate.confidence}%</Badge></div>
                    <div className="form-grid two candidate-fields">
                      <Field label={t('correctedName')}><input className="input" value={edits[candidate.id]?.correctedName || ''} disabled={!canWrite} onChange={(event) => updateEdit(candidate.id, 'correctedName', event.target.value)} /></Field>
                      <Field label={t('ingredients')}><input className="input" value={edits[candidate.id]?.ingredient || ''} disabled={!canWrite} onChange={(event) => updateEdit(candidate.id, 'ingredient', event.target.value)} /></Field>
                      <Field label={t('dosage')}><input className="input" value={edits[candidate.id]?.dosage || ''} disabled={!canWrite} onChange={(event) => updateEdit(candidate.id, 'dosage', event.target.value)} /></Field>
                      <Field label={t('frequency')}><input className="input" value={edits[candidate.id]?.frequency || ''} disabled={!canWrite} onChange={(event) => updateEdit(candidate.id, 'frequency', event.target.value)} /></Field>
                      <Field label={t('duration')}><input className="input" value={edits[candidate.id]?.duration || ''} disabled={!canWrite} onChange={(event) => updateEdit(candidate.id, 'duration', event.target.value)} /></Field>
                      <label className="checkbox-row candidate-uncertain"><input type="checkbox" checked={Boolean(edits[candidate.id]?.uncertain)} disabled={!canWrite} onChange={(event) => updateEdit(candidate.id, 'uncertain', event.target.checked)} /><span>{t('uncertain')}</span></label>
                    </div>
                    <div className="candidate-actions"><Button size="sm" variant="primary" icon={<Check size={14} />} loading={busy} disabled={!canWrite} onClick={() => verify(candidate)}>{t('verify')}</Button><Button size="sm" variant="danger" icon={<X size={14} />} disabled={!canWrite} onClick={() => setRejecting(candidate)}>{t('reject')}</Button></div>
                  </div>)}
                  {reviewed.length > 0 && <div className="reviewed-list"><h4>{t('verificationHistory')}</h4>{reviewed.map((candidate: any) => <div key={candidate.id} className="reviewed-row"><StatusPill value={candidate.status} /><span><strong>{candidate.corrected_name || candidate.raw_name}</strong><small>{ingredientsDisplay(candidate.ingredient)}</small></span>{candidate.rejection_reason && <small>{candidate.rejection_reason}</small>}</div>)}</div>}
                </div>}
                <div className="verification-footer"><Alert tone={pending.length ? 'warning' : 'success'}>{pending.length ? t('unresolvedCandidates') : t('allCandidatesReviewed')}</Alert><Button variant="secondary" icon={<ShieldCheck size={16} />} loading={busy} disabled={!canWrite || pending.length > 0 || candidateItems.length === 0} onClick={runScreening}>{t('runScreeningButton')}</Button></div>
              </Card>

              <Card title={t('rawText')} icon={<BookOpen size={19} />}><pre className="raw-text">{candidates.data?.prescription?.raw_text || t('noData')}</pre><form onSubmit={reextract} className="reextract-form"><Field label={t('manualEntry')}><textarea className="textarea" rows={4} value={reextractText} disabled={!canWrite} onChange={(event) => setReextractText(event.target.value)} /></Field><Button type="submit" variant="outline" size="sm" loading={busy} disabled={!canWrite || reextractText.trim().length < 3}>{t('refresh')} OCR</Button></form></Card>
            </>}
          </PageState>
        </div>
      </div>

      <Modal open={Boolean(rejecting)} onClose={() => setRejecting(null)} title={t('reject')} footer={<><Button variant="ghost" onClick={() => setRejecting(null)}>{t('cancel')}</Button><Button variant="danger" loading={busy} onClick={() => { const element = document.getElementById('reject-form') as HTMLFormElement | null; element?.requestSubmit(); }}>{t('reject')}</Button></>}>
        <form id="reject-form" onSubmit={reject}><Alert tone="warning">{rejecting?.raw_name}</Alert><Field label={t('rejectReason')}><textarea className="textarea" rows={3} required minLength={3} value={rejectReason} onChange={(event) => setRejectReason(event.target.value)} /></Field></form>
      </Modal>

      <Modal open={manualOpen} onClose={() => setManualOpen(false)} title={t('manualAdd')} footer={<><Button variant="ghost" onClick={() => setManualOpen(false)}>{t('cancel')}</Button><Button loading={busy} onClick={() => { const element = document.getElementById('manual-candidate-form') as HTMLFormElement | null; element?.requestSubmit(); }}>{t('add')}</Button></>}>
        <form id="manual-candidate-form" className="form-grid two" onSubmit={addManual}>
          <Field label={t('rawName')}><input className="input" required value={manualForm.rawName} onChange={(event) => setManualForm({ ...manualForm, rawName: event.target.value })} /></Field>
          <Field label={t('ingredients')}><input className="input" required value={manualForm.ingredient} onChange={(event) => setManualForm({ ...manualForm, ingredient: event.target.value })} /></Field>
          <Field label={t('dosage')}><input className="input" value={manualForm.dosage} onChange={(event) => setManualForm({ ...manualForm, dosage: event.target.value })} /></Field>
          <Field label={t('frequency')}><input className="input" value={manualForm.frequency} onChange={(event) => setManualForm({ ...manualForm, frequency: event.target.value })} /></Field>
          <Field label={t('duration')}><input className="input" value={manualForm.duration} onChange={(event) => setManualForm({ ...manualForm, duration: event.target.value })} /></Field>
        </form>
      </Modal>
    </div>
  );
}

export function CataloguePage() {
  const { t } = useI18n();
  const { showToast } = useToast();
  const [params] = useSearchParams();
  const [input, setInput] = useState(params.get('q') || '');
  const [ingredient, setIngredient] = useState('');
  const [formFilter, setFormFilter] = useState('');
  const [filters, setFilters] = useState({ q: params.get('q') || '', ingredient: '', form: '', page: 1 });
  const [detailsId, setDetailsId] = useState<string | null>(null);
  const [normalizeName, setNormalizeName] = useState('');
  const [normalizeResult, setNormalizeResult] = useState<any>(null);
  const [normalizeBusy, setNormalizeBusy] = useState(false);
  const filterData = useAsyncData<any>(() => api('/medicines/filters'), []);
  const stats = useAsyncData<any>(() => api('/catalogue/stats'), []);
  const medicines = useAsyncData<any>(() => api(`/medicines${makeQuery({ ...filters, limit: 12 })}`), [filters.q, filters.ingredient, filters.form, filters.page]);
  const details = useAsyncData<any>(() => detailsId ? api(`/medicines/${detailsId}`) : Promise.resolve(null), [detailsId]);

  async function normalize(event: FormEvent) {
    event.preventDefault(); setNormalizeBusy(true);
    try { setNormalizeResult(await api('/medicines/normalize', { method: 'POST', body: { name: normalizeName } })); }
    catch (error) { showToast(errorMessage(error), 'error'); }
    finally { setNormalizeBusy(false); }
  }

  return (
    <div className="page-enter">
      <PageHeader icon={<Pill size={24} />} title={t('catalogueTitle')} subtitle={t('catalogueSubtitle')} actions={<Badge tone="yellow">{stats.data?.total || 0} {t('totalRows').toLowerCase()}</Badge>} />
      <Alert tone="info">{stats.data?.honestNote}</Alert>
      <div className="content-grid two">
        <Card title={t('search')} icon={<Search size={19} />}>
          <form className="catalogue-search" onSubmit={(event) => { event.preventDefault(); setFilters({ q: input, ingredient, form: formFilter, page: 1 }); }}>
            <div className="form-grid two">
              <Field label={t('search')}><input className="input" value={input} onChange={(event) => setInput(event.target.value)} placeholder="Dolo, Paracetamol, aspirin…" /></Field>
              <Field label={t('ingredients')}><select className="select" value={ingredient} onChange={(event) => setIngredient(event.target.value)}><option value="">{t('all')}</option>{(filterData.data?.ingredients || []).map((item: string) => <option key={item} value={item}>{item}</option>)}</select></Field>
              <Field label={t('form')}><select className="select" value={formFilter} onChange={(event) => setFormFilter(event.target.value)}><option value="">{t('all')}</option>{(filterData.data?.forms || []).map((item: string) => <option key={item} value={item}>{item}</option>)}</select></Field>
            </div>
            <div className="form-actions"><Button type="submit" icon={<Search size={15} />}>{t('search')}</Button><Button type="button" variant="ghost" onClick={() => { setInput(''); setIngredient(''); setFormFilter(''); setFilters({ q: '', ingredient: '', form: '', page: 1 }); }}>{t('clear')}</Button></div>
          </form>
        </Card>
        <Card title={t('brand') + ' → ' + t('ingredients')} icon={<GitBranch size={19} />}>
          <form onSubmit={normalize} className="normalize-form"><Field label={t('rawName')}><input className="input" required value={normalizeName} onChange={(event) => setNormalizeName(event.target.value)} placeholder="Crocin" /></Field><Button type="submit" loading={normalizeBusy} icon={<ArrowRight size={15} />}>{t('search')}</Button></form>
          {normalizeResult && <Alert tone={normalizeResult.matched ? 'success' : 'warning'}><strong>{normalizeResult.input}</strong> → {normalizeResult.matched ? <><strong>{normalizeResult.ingredientsDisplay}</strong><small> · {normalizeResult.brandName} / {normalizeResult.genericName} · {Math.round(normalizeResult.confidence * 100)}%</small><small>{normalizeResult.provenance}</small></> : normalizeResult.message}</Alert>}
        </Card>
      </div>
      <PageState loading={medicines.loading} error={medicines.error} onRetry={medicines.reload}>
        <Card title={`${medicines.data?.total || 0} ${t('totalRows').toLowerCase()}`} icon={<Database size={19} />}>
          <DataTable headers={[t('brand'), t('generic'), t('ingredients'), t('form'), t('strength') || 'Strength', t('provenance'), t('actions')]} empty={!medicines.data?.items?.length}>
            {medicines.data?.items?.map((item: any) => <tr key={item.id}><td><strong>{item.brand_name}</strong><small className="table-subtext">{item.manufacturer || '—'}</small></td><td>{item.generic_name}</td><td><IngredientTags value={item.ingredients} /></td><td>{item.form || '—'}</td><td>{item.strength || '—'}</td><td><small>{item.source_reference || '—'}</small><SafeExternalLink href={item.reference_url}>{t('reference')}</SafeExternalLink></td><td><Button size="sm" variant="outline" onClick={() => setDetailsId(item.id)}>{t('details')}</Button></td></tr>)}
          </DataTable>
          <Pagination page={medicines.data?.page || 1} pages={medicines.data?.pages || 1} onPage={(page) => setFilters((current) => ({ ...current, page }))} />
        </Card>
      </PageState>
      <Modal open={Boolean(detailsId)} onClose={() => setDetailsId(null)} title={details.data?.medicine?.brand_name || t('details')} size="lg" footer={<Button variant="outline" onClick={() => setDetailsId(null)}>{t('close')}</Button>}>
        <PageState loading={details.loading} error={details.error} onRetry={details.reload}>
          {details.data?.medicine && <>
            <KeyValue items={[{ label: t('generic'), value: details.data.medicine.generic_name }, { label: t('ingredients'), value: details.data.medicine.ingredientsDisplay }, { label: t('form'), value: details.data.medicine.form }, { label: t('strength') || 'Strength', value: details.data.medicine.strength }, { label: t('provenance'), value: details.data.medicine.provenance }]} />
            <div className="content-grid two"><Card title={t('aliases') || 'Aliases'}>{details.data.medicine.aliases?.length ? <div className="chip-row">{details.data.medicine.aliases.map((alias: any) => <span key={alias.alias} className="chip">{alias.alias}<small>{alias.alias_type}</small></span>)}</div> : <EmptyState title={t('noData')} />}</Card><Card title={t('source')}>{details.data.medicine.sources?.map((source: any) => <div key={source.id} className="list-row"><span className="list-icon"><BookOpen size={16} /></span><span><strong>{source.source_name}</strong><small>{source.notes}</small></span><SafeExternalLink href={source.reference_url}>{t('reference')}</SafeExternalLink></div>)}</Card></div>
          </>}
        </PageState>
      </Modal>
    </div>
  );
}

export function ScreeningPage() {
  const { canWrite } = useAuth();
  const { t, language } = useI18n();
  const { showToast } = useToast();
  const [tier, setTier] = useState('both');
  const [resultTier, setResultTier] = useState('');
  const [busy, setBusy] = useState(false);
  const state = useAsyncData<any>(async () => {
    const [status, latest, runs, findings] = await Promise.all([
      api('/screening/status'), api('/screening/latest'), api('/screening/runs?limit=12'), api('/screening/findings?limit=100'),
    ]);
    return { status, latest, runs, findings };
  }, []);
  const findings = (state.data?.findings?.items || []).filter((item: any) => !resultTier || item.tier === resultTier);

  async function runScreening() {
    setBusy(true);
    try {
      const result = await api('/screening/run', { method: 'POST', body: { tier } });
      showToast(`${t('screeningCompleted')} · ${result.summary?.totalFindings ?? 0}`, 'success'); state.reload();
    } catch (error) { showToast(errorMessage(error), 'error'); }
    finally { setBusy(false); }
  }

  return (
    <div className="page-enter">
      <PageHeader icon={<ShieldCheck size={24} />} title={t('screeningTitle')} subtitle={t('screeningSubtitle')} actions={<><select className="select" value={tier} onChange={(event) => setTier(event.target.value)}><option value="both">{t('both')}</option><option value="tier1">{t('tier1')}</option><option value="tier2">{t('tier2')}</option></select>{canWrite && <Button loading={busy} icon={<ShieldCheck size={16} />} onClick={runScreening}>{t('runScreeningButton')}</Button>}</>} />
      <SafetyBanner />
      <ReadOnlyBanner />
      <PageState loading={state.loading} error={state.error} onRetry={state.reload}>
        <div className="tier-grid">
          <Card className="tier-card tier1-card" tone="green" title={t('tier1Panel')} icon={<ShieldCheck size={20} />} actions={<TierBadge tier="tier1" />}><strong className="tier-number">{state.data?.status?.tier1ApprovedRules ?? 0}</strong><p>{t('tier1Note')}</p><p>{t('approvedRulesCount')}: {state.data?.status?.tier1ApprovedRules ?? 0}</p></Card>
          <Card className="tier-card tier2-card" tone="brown" title={t('tier2Panel')} icon={<ExternalLink size={20} />} actions={<TierBadge tier="tier2" />}><strong className="tier-number">{state.data?.status?.tier2ReferencePairs ?? 0}</strong><p>{t('tier2Note')}</p><p>{t('externalPairs')}: {state.data?.status?.tier2ReferencePairs ?? 0}</p></Card>
          <Card className="tier-card" tone="yellow" title={t('deterministicNote')} icon={<Database size={20} />}><strong className="tier-number">{state.data?.status?.findings ?? 0}</strong><p>{t('deterministicNote')}</p><p>{t('unverifiedCandidates')}: {state.data?.status?.unverifiedCandidates ?? 0}</p></Card>
        </div>
        {Number(state.data?.status?.unverifiedCandidates || 0) > 0 && <Alert tone="warning" icon={<TriangleAlert size={18} />}>{state.data.status.unverifiedCandidates} {t('unverifiedCandidates').toLowerCase()} · {t('excludedUnverified')}</Alert>}
        {state.data?.latest?.run && <Card title={t('screeningHistory')} icon={<Clock3 size={19} />}><KeyValue items={[{ label: t('screeningDate'), value: formatDateTime(state.data.latest.run.created_at, language) }, { label: t('screeningTier'), value: state.data.latest.run.tier }, { label: t('statFindings'), value: state.data.latest.run.summary?.totalFindings ?? 0 }, { label: t('statHighPriority'), value: state.data.latest.run.summary?.highPriority ?? 0 }]} /><Alert tone="safety">{state.data.latest.run.summary?.safetyNote || t('noMatchSafety')}</Alert></Card>}
        <Card title={t('findingsTable')} icon={<ShieldAlert size={19} />} actions={<select className="select" value={resultTier} onChange={(event) => setResultTier(event.target.value)}><option value="">{t('all')}</option><option value="tier1">{t('tier1')}</option><option value="tier2">{t('tier2')}</option></select>}>
          <div className="severity-legend"><span><i className="severity-dot green" />{t('low')}</span><span><i className="severity-dot yellow" />{t('caution')}</span><span><i className="severity-dot orange" />{t('moderate')}</span><span><i className="severity-dot red" />{t('high')}</span></div>
          <DataTable headers={[t('medicineA'), t('medicineB'), t('ingredients'), t('severity'), t('tier1'), t('evidenceSource'), t('screeningDate'), t('reference')]} empty={!findings.length}>
            {findings.map((item: any) => <tr key={item.id}><td><strong>{item.medicine_a}</strong></td><td><strong>{item.medicine_b}</strong></td><td><IngredientTags value={`${item.ingredient_a}|${item.ingredient_b}`} /></td><td><SeverityPill value={item.severity} /></td><td><TierBadge tier={item.tier} /></td><td><strong>{item.evidence_source}</strong><small className="table-subtext">{item.description}</small></td><td>{formatDateTime(item.screening_date, language)}</td><td><SafeExternalLink href={item.reference_url}>{t('view')}</SafeExternalLink></td></tr>)}
          </DataTable>
          {!findings.length && <Alert tone="warning" title={t('noFindings')}>{t('noMatchSafety')}</Alert>}
        </Card>
        <Card title={t('screeningHistory')} icon={<History size={19} />}>{state.data?.runs?.items?.length ? <div className="list-stack">{state.data.runs.items.map((run: any) => <div key={run.id} className="list-row"><span className="list-icon"><ShieldCheck size={17} /></span><span><strong>{titleCase(run.tier)} · {run.summary?.totalFindings ?? 0} {t('statFindings').toLowerCase()}</strong><small><TimeStamp value={run.created_at} /> · {run.context}</small></span><StatusPill value={run.status} /></div>)}</div> : <EmptyState title={t('noData')} />}</Card>
      </PageState>
    </div>
  );
}

export function ReconciliationPage() {
  const { canWrite } = useAuth();
  const navigate = useNavigate();
  const { t, language } = useI18n();
  const { showToast } = useToast();
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const state = useAsyncData<any>(async () => {
    const [prescriptions, latest, runs] = await Promise.all([api('/prescriptions?limit=50'), api('/reconciliation/latest'), api('/reconciliation/runs')]);
    return { prescriptions, latest, runs };
  }, []);
  const prescriptions = state.data?.prescriptions?.items || [];
  const findings = state.data?.latest?.findings || [];
  const grouped = useMemo(() => {
    const result: Record<string, any[]> = { duplicate_ingredient: [], newly_added: [], continuing: [], overlapping: [], omitted: [] };
    for (const item of findings) if (result[item.finding_type]) result[item.finding_type].push(item);
    return result;
  }, [findings]);

  useEffect(() => {
    if (selectedIds.length || !state.data) return;
    const latestIds = state.data.latest?.run?.prescription_ids || [];
    if (latestIds.length >= 2) setSelectedIds(latestIds);
    else setSelectedIds(prescriptions.filter((item: any) => ['verified', 'screening_completed'].includes(item.status)).slice(0, 2).map((item: any) => item.id));
  }, [state.data, selectedIds.length, prescriptions]);

  function toggle(id: string) {
    setSelectedIds((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id]);
  }

  async function run() {
    if (selectedIds.length < 2) { showToast(t('selectPrescriptions'), 'warning'); return; }
    setBusy(true);
    try {
      const result = await api('/reconciliation/run', { method: 'POST', body: { prescriptionIds: selectedIds } });
      showToast(`${t('screeningCompleted')} · ${result.summary?.consolidatedMedicines ?? 0} ${t('statActiveMedicines').toLowerCase()}`, 'success'); state.reload();
    } catch (error) { showToast(errorMessage(error), 'error'); }
    finally { setBusy(false); }
  }

  return (
    <div className="page-enter">
      <PageHeader icon={<GitCompareArrows size={24} />} title={t('reconciliationTitle')} subtitle={t('reconciliationSubtitle')} actions={<>{canWrite && <Button loading={busy} disabled={selectedIds.length < 2} icon={<GitCompareArrows size={16} />} onClick={run}>{t('comparePrescriptions')}</Button>}</>} />
      <Alert tone="safety" title={t('omittedWarning')}>{t('noAutoDiscontinue')} {t('professionalWarning')}</Alert>
      <ReadOnlyBanner />
      <PageState loading={state.loading} error={state.error} onRetry={state.reload}>
        <Card title={t('selectPrescriptions')} icon={<FileText size={19} />}><div className="prescription-select-list">{prescriptions.map((item: any) => <label key={item.id} className={`prescription-select ${selectedIds.includes(item.id) ? 'prescription-select-active' : ''}`}><input type="checkbox" checked={selectedIds.includes(item.id)} disabled={!canWrite} onChange={() => toggle(item.id)} /><span className="list-icon"><FileText size={17} /></span><span><strong>{item.file_name}</strong><small>{formatDate(item.prescription_date, language)} · {item.doctor_name || '—'}</small></span><StatusPill value={item.status} /></label>)}</div></Card>
        {state.data?.latest?.run && <>
          <div className="stat-grid">
            <StatCard icon={<Pill size={20} />} tone="green" label={t('consolidatedRegimen')} value={state.data.latest.run.summary?.consolidatedMedicines ?? 0} />
            <StatCard icon={<Layers size={20} />} tone="yellow" label={t('duplicateIngredients')} value={state.data.latest.run.summary?.duplicateIngredients ?? 0} />
            <StatCard icon={<Plus size={20} />} tone="blue" label={t('newlyAdded')} value={state.data.latest.run.summary?.newlyAdded ?? 0} />
            <StatCard icon={<TriangleAlert size={20} />} tone="red" label={t('omitted')} value={state.data.latest.run.summary?.omitted ?? 0} hint={t('humanReview')} />
            <StatCard icon={<ShieldCheck size={20} />} tone="brown" label={t('humanReview')} value={state.data.latest.run.summary?.requiresHumanReview ?? 0} />
          </div>
          <div className="reconciliation-groups">
            {Object.entries(grouped).map(([type, items]) => <Card key={type} className={`recon-card recon-${type}`} title={t(reconKey(type))} icon={type === 'omitted' ? <TriangleAlert size={18} /> : <GitBranch size={18} />}><div className="list-stack">{items.length ? items.map((item: any) => <div key={item.id} className="recon-row"><IngredientTags value={item.ingredient} /><p>{item.description}</p>{item.requires_human_review ? <Badge tone="red" dot>{t('humanReview')}</Badge> : <Badge tone="green">{t('info')}</Badge>}</div>) : <EmptyState title={t('noData')} />}</div></Card>)}
          </div>
          <Alert tone="info" title={t('consolidatedRegimen')}>{state.data.latest.run.warning} {state.data.latest.run.screening_run_id && <Button size="sm" variant="ghost" onClick={() => navigate('/app/screening')}>{t('view')} {t('navScreening')}<ArrowRight size={14} /></Button>}</Alert>
        </>}
        <Card title={t('reconciliationHistory')} icon={<History size={19} />}>{state.data?.runs?.items?.length ? <div className="list-stack">{state.data.runs.items.map((run: any) => <div key={run.id} className="list-row"><span className="list-icon"><GitCompareArrows size={17} /></span><span><strong>{run.summary?.selectedPrescriptions ?? 0} {t('prescriptionsTitle').toLowerCase()} · {run.summary?.consolidatedMedicines ?? 0} {t('statActiveMedicines').toLowerCase()}</strong><small><TimeStamp value={run.created_at} /></small></span><StatusPill value={run.status} /></div>)}</div> : <EmptyState title={t('noData')} />}</Card>
      </PageState>
    </div>
  );
}

function reconKey(type: string): string {
  const map: Record<string, string> = { duplicate_ingredient: 'duplicateIngredients', newly_added: 'newlyAdded', continuing: 'continuing', overlapping: 'overlapping', omitted: 'omitted' };
  return map[type] || type;
}

export function DigitalTwinPage() {
  const { canWrite } = useAuth();
  const { t, language } = useI18n();
  const { showToast } = useToast();
  const [reason, setReason] = useState('');
  const [reasonOpen, setReasonOpen] = useState(false);
  const [snapshotA, setSnapshotA] = useState('');
  const [snapshotB, setSnapshotB] = useState('');
  const [comparison, setComparison] = useState<any>(null);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const state = useAsyncData<any>(async () => {
    const [timeline, snapshots] = await Promise.all([api('/digital-twin/timeline'), api('/digital-twin/snapshots')]);
    return { timeline, snapshots };
  }, []);
  const detail = useAsyncData<any>(() => detailId ? api(`/digital-twin/snapshots/${detailId}`) : Promise.resolve(null), [detailId]);
  const snapshots = state.data?.snapshots?.items || [];

  useEffect(() => {
    if (!snapshots.length || snapshotA || snapshotB) return;
    setSnapshotA(snapshots[snapshots.length - 1]?.id || '');
    setSnapshotB(snapshots[0]?.id || '');
  }, [snapshots, snapshotA, snapshotB]);

  async function create(event: FormEvent) {
    event.preventDefault(); setBusy(true);
    try { await api('/digital-twin/snapshots', { method: 'POST', body: { reason } }); showToast(t('success'), 'success'); setReasonOpen(false); setReason(''); state.reload(); }
    catch (error) { showToast(errorMessage(error), 'error'); }
    finally { setBusy(false); }
  }

  async function compare() {
    if (!snapshotA || !snapshotB || snapshotA === snapshotB) { showToast(t('selectPrescriptions'), 'warning'); return; }
    setBusy(true);
    try { setComparison(await api('/digital-twin/compare', { method: 'POST', body: { snapshotAId: snapshotA, snapshotBId: snapshotB } })); }
    catch (error) { showToast(errorMessage(error), 'error'); }
    finally { setBusy(false); }
  }

  return (
    <div className="page-enter">
      <PageHeader icon={<History size={24} />} title={t('twinTitle')} subtitle={t('twinSubtitle')} actions={<>{canWrite && <Button icon={<Plus size={16} />} onClick={() => setReasonOpen(true)}>{t('createSnapshot')}</Button>}</>} />
      <Alert tone="info" icon={<Layers size={18} />}>{t('immutableSnapshots')} · {t('verificationHistory')} · {t('demoData')}</Alert>
      <ReadOnlyBanner />
      <PageState loading={state.loading} error={state.error} onRetry={state.reload}>
        <div className="content-grid two">
          <Card title={t('compareSnapshots')} icon={<GitCompareArrows size={19} />}>
            <div className="form-grid two"><Field label={t('snapshotA')}><select className="select" value={snapshotA} onChange={(event) => setSnapshotA(event.target.value)}>{snapshots.map((item: any) => <option key={item.id} value={item.id}>v{item.version} · {formatDate(item.created_at, language)}</option>)}</select></Field><Field label={t('snapshotB')}><select className="select" value={snapshotB} onChange={(event) => setSnapshotB(event.target.value)}>{snapshots.map((item: any) => <option key={item.id} value={item.id}>v{item.version} · {formatDate(item.created_at, language)}</option>)}</select></Field></div>
            <Button variant="secondary" loading={busy} icon={<GitCompareArrows size={15} />} onClick={compare}>{t('compare')}</Button>
            {comparison && <div className="comparison-result"><KeyValue items={[{ label: t('version'), value: `v${comparison.snapshotA.version} → v${comparison.snapshotB.version}` }, { label: t('prescriptionCountDelta'), value: comparison.prescriptionCountDelta }, { label: t('added'), value: comparison.added?.length || 0 }, { label: t('removed'), value: comparison.removed?.length || 0 }, { label: t('modified'), value: comparison.modified?.length || 0 }]} /><Alert tone="info">{comparison.note}</Alert><div className="content-grid three">{[['added', comparison.added], ['removed', comparison.removed], ['modified', comparison.modified]].map(([label, items]: any) => <Card key={label} title={t(String(label))}>{items?.length ? items.map((item: any, index: number) => <div key={index} className="list-row"><span className="list-icon"><Pill size={15} /></span><span><strong>{item.brandName || item.after?.brandName || '—'}</strong><small>{item.before ? `${item.before.dosage || '—'} → ${item.after?.dosage || '—'}` : ingredientsDisplay((item.ingredients || []).join('|'))}</small></span></div>) : <EmptyState title={t('noChanges')} />}</Card>)}</div></div>}
          </Card>
          <Card title={t('immutableSnapshots')} icon={<Database size={19} />}>{snapshots.length ? <div className="snapshot-list">{snapshots.map((item: any) => <div key={item.id} className="snapshot-row"><span className="snapshot-version">v{item.version}</span><span><strong>{item.reason}</strong><small><TimeStamp value={item.created_at} /> · {String(item.checksum).slice(0, 12)}…</small></span><Button size="sm" variant="ghost" onClick={() => setDetailId(item.id)}>{t('view')}</Button></div>)}</div> : <EmptyState title={t('noData')} />}</Card>
        </div>
        <Card title={t('timeline')} icon={<History size={19} />}>{state.data?.timeline?.items?.length ? <div className="timeline">{state.data.timeline.items.map((item: any, index: number) => <div key={`${item.type}-${item.entityId}-${index}`} className="timeline-item"><span className={`timeline-marker timeline-${item.type}`}>{timelineIcon(item.type)}</span><div className="timeline-content"><strong>{item.title}</strong><p>{item.description}</p><small><TimeStamp value={item.timestamp} /> · {item.entityId}</small></div><StatusPill value={item.status} /></div>)}</div> : <EmptyState title={t('noData')} />}</Card>
      </PageState>

      <Modal open={reasonOpen} onClose={() => setReasonOpen(false)} title={t('createSnapshot')} footer={<><Button variant="ghost" onClick={() => setReasonOpen(false)}>{t('cancel')}</Button><Button loading={busy} onClick={() => { const element = document.getElementById('snapshot-form') as HTMLFormElement | null; element?.requestSubmit(); }}>{t('create')}</Button></>}><form id="snapshot-form" onSubmit={create}><Field label={t('snapshotReason')}><input className="input" required minLength={2} value={reason} onChange={(event) => setReason(event.target.value)} /></Field><Alert tone="info">{t('immutableSnapshots')}</Alert></form></Modal>
      <Modal open={Boolean(detailId)} onClose={() => setDetailId(null)} title={t('snapshotDetails')} size="xl" footer={<Button variant="outline" onClick={() => setDetailId(null)}>{t('close')}</Button>}>
        <PageState loading={detail.loading} error={detail.error} onRetry={detail.reload}>
          {detail.data?.snapshot && <>
            <KeyValue items={[{ label: t('version'), value: `v${detail.data.snapshot.version}` }, { label: t('checksum'), value: <code>{detail.data.snapshot.checksum}</code> }, { label: t('snapshotReason'), value: detail.data.snapshot.reason }, { label: t('patientRecord'), value: detail.data.snapshot.snapshot?.patient?.fullName }]} />
            <div className="content-grid two"><Card title={t('statActiveMedicines')}>{detail.data.snapshot.snapshot?.medicines?.map((item: any) => <div key={item.id} className="list-row"><span className="list-icon"><Pill size={16} /></span><span><strong>{item.brandName}</strong><small>{ingredientsDisplay((item.ingredients || []).join('|'))} · {item.dosage || '—'}</small></span></div>)}</Card><Card title={t('verificationHistory')}>{detail.data.snapshot.snapshot?.verificationHistory?.slice(0, 8).map((item: any) => <div key={item.id} className="list-row"><StatusPill value={item.status} /><span><strong>{item.corrected_name || item.raw_name}</strong><small>{ingredientsDisplay(item.ingredient)}</small></span></div>)}</Card></div>
            <Alert tone="info">{detail.data.snapshot.snapshot?.provenance}</Alert>
          </>}
        </PageState>
      </Modal>
    </div>
  );
}

function timelineIcon(type: string) {
  if (type === 'prescription') return <FileText size={14} />;
  if (type === 'verification') return <Check size={14} />;
  if (type === 'screening') return <ShieldCheck size={14} />;
  if (type === 'reconciliation') return <GitCompareArrows size={14} />;
  if (type === 'snapshot') return <History size={14} />;
  return <Sparkles size={14} />;
}
