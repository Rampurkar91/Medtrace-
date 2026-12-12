import {
  createContext, useCallback, useContext, useEffect, useMemo, useState,
  type ButtonHTMLAttributes, type ReactNode,
} from 'react';
import {
  BadgeCheck, CircleAlert, CircleCheck, CircleHelp, ExternalLink, Info, LoaderCircle,
  ShieldAlert, TriangleAlert, X,
} from 'lucide-react';
import { formatDateTime, titleCase } from './api';
import { useI18n } from './i18n';

type Tone = 'green' | 'yellow' | 'gold' | 'orange' | 'red' | 'brown' | 'blue' | 'neutral';

interface ToastItem { id: number; message: string; tone: 'success' | 'error' | 'warning' | 'info' }
interface ToastValue { showToast: (message: string, tone?: ToastItem['tone']) => void }
const ToastContext = createContext<ToastValue | null>(null);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const showToast = useCallback((message: string, tone: ToastItem['tone'] = 'info') => {
    const id = Date.now() + Math.random();
    setItems((current) => [...current, { id, message, tone }]);
    window.setTimeout(() => setItems((current) => current.filter((item) => item.id !== id)), 4800);
  }, []);
  const value = useMemo(() => ({ showToast }), [showToast]);
  return (
    <ToastContext.Provider value={value}>
      {children}
      <div className="toast-stack" aria-live="polite">
        {items.map((item) => (
          <div key={item.id} className={`toast toast-${item.tone}`}>
            {item.tone === 'success' ? <CircleCheck size={18} /> : item.tone === 'error' ? <CircleAlert size={18} /> : item.tone === 'warning' ? <TriangleAlert size={18} /> : <Info size={18} />}
            <span>{item.message}</span>
            <button type="button" className="toast-close" aria-label="Dismiss" onClick={() => setItems((current) => current.filter((entry) => entry.id !== item.id))}><X size={15} /></button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  const value = useContext(ToastContext);
  if (!value) throw new Error('ToastProvider is missing.');
  return value;
}

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger' | 'outline' | 'gold';
  size?: 'sm' | 'md';
  loading?: boolean;
  icon?: ReactNode;
  block?: boolean;
}

export function Button({ variant = 'primary', size = 'md', loading = false, icon, block = false, className = '', children, disabled, ...props }: ButtonProps) {
  return (
    <button
      type={props.type || 'button'}
      className={`btn btn-${variant} ${size === 'sm' ? 'btn-sm' : ''} ${block ? 'btn-block' : ''} ${className}`}
      disabled={disabled || loading}
      {...props}
    >
      {loading ? <LoaderCircle className="spin" size={16} /> : icon}
      {children}
    </button>
  );
}

export function Card({ title, subtitle, actions, icon, children, className = '', tone }: { title?: string; subtitle?: string; actions?: ReactNode; icon?: ReactNode; children: ReactNode; className?: string; tone?: Tone }) {
  return (
    <section className={`card ${tone ? `card-${tone}` : ''} ${className}`}>
      {(title || actions || subtitle) && (
        <div className="card-header">
          <div className="card-heading">
            {icon && <span className="card-icon">{icon}</span>}
            <div>
              {title && <h3 className="card-title">{title}</h3>}
              {subtitle && <p className="card-subtitle">{subtitle}</p>}
            </div>
          </div>
          {actions && <div className="card-actions">{actions}</div>}
        </div>
      )}
      <div className="card-body">{children}</div>
    </section>
  );
}

export function PageHeader({ title, subtitle, icon, actions, eyebrow }: { title: string; subtitle?: string; icon?: ReactNode; actions?: ReactNode; eyebrow?: string }) {
  return (
    <header className="page-header">
      <div className="page-heading">
        {icon && <span className="page-icon">{icon}</span>}
        <div>
          {eyebrow && <span className="eyebrow">{eyebrow}</span>}
          <h1 className="page-title">{title}</h1>
          {subtitle && <p className="page-subtitle">{subtitle}</p>}
        </div>
      </div>
      {actions && <div className="page-actions">{actions}</div>}
    </header>
  );
}

export function StatCard({ label, value, hint, icon, tone = 'green', onClick }: { label: string; value: ReactNode; hint?: string; icon: ReactNode; tone?: Tone; onClick?: () => void }) {
  const content = (
    <>
      <div className={`stat-icon tone-${tone}`}>{icon}</div>
      <div className="stat-content">
        <span className="stat-label">{label}</span>
        <strong className="stat-value">{value}</strong>
        {hint && <span className="stat-hint">{hint}</span>}
      </div>
    </>
  );
  if (onClick) return <button type="button" className="stat-card stat-clickable" onClick={onClick}>{content}</button>;
  return <div className="stat-card">{content}</div>;
}

export function Badge({ children, tone = 'neutral', dot = false, className = '' }: { children: ReactNode; tone?: Tone; dot?: boolean; className?: string }) {
  return <span className={`badge badge-${tone} ${className}`}>{dot && <span className="badge-dot" />}{children}</span>;
}

export function Alert({ tone = 'info', title, children, icon }: { tone?: 'info' | 'success' | 'warning' | 'danger' | 'safety'; title?: string; children: ReactNode; icon?: ReactNode }) {
  const chosenIcon = icon || (tone === 'danger' ? <ShieldAlert size={19} /> : tone === 'warning' || tone === 'safety' ? <TriangleAlert size={19} /> : tone === 'success' ? <CircleCheck size={19} /> : <Info size={19} />);
  return (
    <div className={`alert alert-${tone}`} role={tone === 'danger' || tone === 'warning' ? 'alert' : 'status'}>
      <span className="alert-icon">{chosenIcon}</span>
      <div>
        {title && <strong className="alert-title">{title}</strong>}
        <div className="alert-body">{children}</div>
      </div>
    </div>
  );
}

export function EmptyState({ title, description, icon, action }: { title: string; description?: string; icon?: ReactNode; action?: ReactNode }) {
  return (
    <div className="empty-state">
      <span className="empty-icon">{icon || <CircleHelp size={26} />}</span>
      <strong>{title}</strong>
      {description && <p>{description}</p>}
      {action}
    </div>
  );
}

export function LoadingState({ label }: { label?: string }) {
  const { t } = useI18n();
  return <div className="loading-state"><LoaderCircle className="spin" size={24} /><span>{label || t('loading')}</span></div>;
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  const { t } = useI18n();
  return (
    <div className="empty-state error-state">
      <span className="empty-icon"><CircleAlert size={26} /></span>
      <strong>{t('error')}</strong>
      <p>{message}</p>
      {onRetry && <Button variant="outline" size="sm" onClick={onRetry}>{t('refresh')}</Button>}
    </div>
  );
}

export function Modal({ open, onClose, title, subtitle, children, footer, size = 'md' }: { open: boolean; onClose: () => void; title: string; subtitle?: string; children: ReactNode; footer?: ReactNode; size?: 'sm' | 'md' | 'lg' | 'xl' }) {
  const { t } = useI18n();
  useEffect(() => {
    if (!open) return undefined;
    const listener = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    document.addEventListener('keydown', listener);
    document.body.classList.add('modal-open');
    return () => { document.removeEventListener('keydown', listener); document.body.classList.remove('modal-open'); };
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div className={`modal modal-${size}`} role="dialog" aria-modal="true" aria-label={title}>
        <div className="modal-header">
          <div><h2>{title}</h2>{subtitle && <p>{subtitle}</p>}</div>
          <button type="button" className="icon-button" aria-label={t('close')} onClick={onClose}><X size={20} /></button>
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-footer">{footer}</div>}
      </div>
    </div>
  );
}

export function Field({ label, hint, children, className = '' }: { label: string; hint?: string; children: ReactNode; className?: string }) {
  return <label className={`field ${className}`}><span className="field-label">{label}</span>{children}{hint && <span className="field-hint">{hint}</span>}</label>;
}

export function Tabs({ items, active, onChange }: { items: { id: string; label: string; icon?: ReactNode }[]; active: string; onChange: (id: string) => void }) {
  return <div className="tabs" role="tablist">{items.map((item) => <button key={item.id} type="button" role="tab" aria-selected={active === item.id} className={`tab ${active === item.id ? 'tab-active' : ''}`} onClick={() => onChange(item.id)}>{item.icon}{item.label}</button>)}</div>;
}

export function SectionHeader({ title, subtitle, actions }: { title: string; subtitle?: string; actions?: ReactNode }) {
  return <div className="section-header"><div><h2 className="section-title">{title}</h2>{subtitle && <p className="section-subtitle">{subtitle}</p>}</div>{actions && <div className="section-actions">{actions}</div>}</div>;
}

export function ProgressBar({ value, tone = 'green', label }: { value: number; tone?: Tone; label?: string }) {
  const safe = Math.max(0, Math.min(100, Number(value) || 0));
  return (
    <div className="progress-wrap" title={`${safe}%`}>
      {label && <span className="progress-label">{label}</span>}
      <div className="progress-track"><div className={`progress-fill tone-${tone}`} style={{ width: `${safe}%` }} /></div>
      <span className="progress-value">{safe}%</span>
    </div>
  );
}

const statusTone: Record<string, Tone> = {
  processing: 'blue', verification_required: 'yellow', verified: 'green', rejected: 'red', screening_completed: 'green',
  pending: 'yellow', approved: 'green', active: 'green', inactive: 'neutral', revoked: 'red', expired: 'neutral',
  completed: 'green', failed: 'red', not_sent: 'red', queued: 'blue', sent: 'green', taken: 'green', missed: 'red',
  high: 'red', moderate: 'orange', caution: 'yellow', review: 'blue', low: 'green', red: 'red',
};

export function statusLabel(value: unknown): string {
  const key = String(value || '').toLowerCase().replace(/\s+/g, '_');
  const map: Record<string, string> = {
    processing: 'processing', verification_required: 'verificationRequired', verified: 'verified', rejected: 'rejected', screening_completed: 'screeningCompleted',
    pending: 'pending', approved: 'approve', active: 'active', inactive: 'inactive', revoked: 'revokeConsent', completed: 'screeningCompleted', failed: 'error',
    not_sent: 'notSent', queued: 'pending', sent: 'send', taken: 'taken', missed: 'missed', high: 'high', moderate: 'moderate', caution: 'caution', review: 'review', low: 'low',
  };
  return map[key] || key;
}

export function StatusPill({ value }: { value: unknown }) {
  const { t } = useI18n();
  const key = String(value || '').toLowerCase().replace(/\s+/g, '_');
  const translatedKey = statusLabel(value);
  return <Badge tone={statusTone[key] || 'neutral'} dot>{translatedKey === key ? titleCase(value) : t(translatedKey)}</Badge>;
}

export function SeverityPill({ value }: { value: unknown }) {
  const { t } = useI18n();
  const key = String(value || 'review').toLowerCase();
  const tone: Tone = ['high', 'red', 'severe'].includes(key) ? 'red' : ['moderate', 'orange'].includes(key) ? 'orange' : ['caution', 'yellow'].includes(key) ? 'yellow' : key === 'low' ? 'green' : 'blue';
  const label = ['high', 'moderate', 'caution', 'review', 'low', 'red'].includes(key) ? t(key) : titleCase(value);
  return <Badge tone={tone} dot>{label}</Badge>;
}

export function TierBadge({ tier }: { tier: unknown }) {
  const { t } = useI18n();
  const value = String(tier || '').toLowerCase();
  if (value === 'tier1') return <Badge tone="green" className="tier-badge tier1"><BadgeCheck size={13} /> {t('tier1')}</Badge>;
  if (value === 'tier2') return <Badge tone="brown" className="tier-badge tier2"><ExternalLink size={13} /> {t('tier2')}</Badge>;
  return <Badge tone="neutral">{titleCase(value || 'external')}</Badge>;
}

export function SafeExternalLink({ href, children, className = '' }: { href?: string | null; children: ReactNode; className?: string }) {
  if (!href || !/^https?:\/\//i.test(href)) return <span className={`muted ${className}`}>—</span>;
  return <a className={`external-link ${className}`} href={href} target="_blank" rel="noreferrer">{children}<ExternalLink size={13} /></a>;
}

export function KeyValue({ items }: { items: { label: string; value: ReactNode }[] }) {
  return <dl className="key-value">{items.map((item, index) => <div key={`${item.label}-${index}`}><dt>{item.label}</dt><dd>{item.value ?? '—'}</dd></div>)}</dl>;
}

export function TimeStamp({ value }: { value: unknown }) {
  const { language } = useI18n();
  return <time dateTime={String(value || '')}>{formatDateTime(value, language)}</time>;
}
