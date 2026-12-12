import type { ReactNode } from 'react';
import { ChevronLeft, ChevronRight, LockKeyhole, RefreshCw, ShieldAlert } from 'lucide-react';
import { useAuth } from '../auth';
import { Alert, Button, ErrorState, LoadingState } from '../components';
import { useI18n } from '../i18n';

export function PageState({ loading, error, onRetry, children }: { loading: boolean; error?: string | null; onRetry?: () => void; children: ReactNode }) {
  if (loading) return <LoadingState />;
  if (error) return <ErrorState message={error} onRetry={onRetry} />;
  return <>{children}</>;
}

export function ReadOnlyBanner() {
  const { canWrite } = useAuth();
  const { t } = useI18n();
  if (canWrite) return null;
  return <Alert tone="warning" icon={<LockKeyhole size={18} />} title={t('readOnly')}>{t('noPermission')}</Alert>;
}

export function SafetyBanner({ compact = false }: { compact?: boolean }) {
  const { t } = useI18n();
  return <Alert tone="safety" icon={<ShieldAlert size={18} />} title={compact ? undefined : t('safetyNotice')}>{t('noMatchSafety')} {t('professionalWarning')}{!compact && ` ${t('demoData')}`}</Alert>;
}

export function RefreshButton({ onClick, loading }: { onClick: () => void; loading?: boolean }) {
  const { t } = useI18n();
  return <Button variant="outline" size="sm" icon={<RefreshCw size={15} className={loading ? 'spin' : ''} />} onClick={onClick} disabled={loading}>{t('refresh')}</Button>;
}

export function Pagination({ page, pages, onPage }: { page: number; pages: number; onPage: (page: number) => void }) {
  const { t } = useI18n();
  if (!pages || pages <= 1) return null;
  return (
    <div className="pagination">
      <Button variant="ghost" size="sm" icon={<ChevronLeft size={15} />} disabled={page <= 1} onClick={() => onPage(page - 1)}>{t('back')}</Button>
      <span>{t('page')} {page} {t('of')} {pages}</span>
      <Button variant="ghost" size="sm" disabled={page >= pages} onClick={() => onPage(page + 1)}>{t('next')}<ChevronRight size={15} /></Button>
    </div>
  );
}

export function StatusFlow({ status }: { status: unknown }) {
  const { t } = useI18n();
  const value = String(status || '').toLowerCase();
  const index = value === 'processing' ? 0 : value === 'verification_required' ? 1 : value === 'verified' || value === 'rejected' ? 2 : value === 'screening_completed' ? 3 : 1;
  const steps = [t('workflow1'), t('workflow2'), t('workflow3'), t('workflow4')];
  return (
    <div className="status-flow">
      {steps.map((step, stepIndex) => <div key={step} className={`status-flow-step ${stepIndex <= index ? 'status-flow-done' : ''} ${stepIndex === index ? 'status-flow-current' : ''}`}><span>{stepIndex + 1}</span><small>{step}</small></div>)}
    </div>
  );
}

export function IngredientTags({ value }: { value: unknown }) {
  const items = String(value || '').split(/[|+]/).map((item) => item.trim()).filter(Boolean);
  if (!items.length) return <span className="muted">—</span>;
  return <div className="ingredient-tags">{items.map((item) => <span key={item} className="ingredient-tag">{item}</span>)}</div>;
}

export function DataTable({ headers, children, empty }: { headers: string[]; children: ReactNode; empty?: boolean }) {
  const { t } = useI18n();
  return (
    <div className="table-wrap">
      <table className="data-table"><thead><tr>{headers.map((header) => <th key={header}>{header}</th>)}</tr></thead><tbody>{children}</tbody></table>
      {empty && <div className="table-empty">{t('noData')}</div>}
    </div>
  );
}
