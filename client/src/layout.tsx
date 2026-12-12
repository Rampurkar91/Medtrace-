import { useEffect, useMemo, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  Activity, AlarmClock, BellRing, BookOpen, Bot, ChevronDown, ChevronLeft, ChevronRight,
  FileText, GitBranch, GitCompareArrows, Globe, History, LayoutDashboard, LogOut, Menu,
  PanelLeftClose, PanelLeftOpen, Pill, ScanLine, Search, Settings2, ShieldCheck, ShieldPlus,
  UsersRound, X,
} from 'lucide-react';
import { api, errorMessage, useAsyncData } from './api';
import { useAuth, type Role } from './auth';
import { Badge, Button, LoadingState, StatusPill } from './components';
import { useI18n } from './i18n';

interface NavItem {
  path: string;
  key: string;
  icon: typeof LayoutDashboard;
  roles?: Role[];
  end?: boolean;
}

const NAV: NavItem[] = [
  { path: '/app/overview', key: 'navOverview', icon: LayoutDashboard, end: true },
  { path: '/app/patients', key: 'navMyPatients', icon: UsersRound },
  { path: '/app/prescriptions', key: 'navPrescriptions', icon: FileText },
  { path: '/app/scanner', key: 'navScanner', icon: ScanLine, roles: ['patient', 'clinical_reviewer', 'admin'] },
  { path: '/app/catalogue', key: 'navCatalogue', icon: Pill },
  { path: '/app/screening', key: 'navScreening', icon: ShieldCheck },
  { path: '/app/reconciliation', key: 'navReconciliation', icon: GitCompareArrows },
  { path: '/app/twin', key: 'navTwin', icon: History },
  { path: '/app/ai', key: 'navAI', icon: Bot },
  { path: '/app/symptoms', key: 'navSymptoms', icon: Activity },
  { path: '/app/doses', key: 'navDoses', icon: AlarmClock },
  { path: '/app/evidence', key: 'navEvidence', icon: BookOpen },
  { path: '/app/rules', key: 'navRules', icon: GitBranch, roles: ['clinical_reviewer', 'admin'] },
  { path: '/app/notifications', key: 'navNotifications', icon: BellRing },
  { path: '/app/reports', key: 'navReports', icon: FileText },
  { path: '/app/settings', key: 'navSettings', icon: Settings2 },
];

function LanguageSwitcher({ compact = false }: { compact?: boolean }) {
  const { language, setLanguage, languages } = useI18n();
  return (
    <label className={`language-switcher ${compact ? 'language-compact' : ''}`} title="Language">
      <Globe size={16} />
      <select aria-label="Language" value={language} onChange={(event) => setLanguage(event.target.value as 'en' | 'hi' | 'mr')}>
        {languages.map((item) => <option key={item.code} value={item.code}>{item.native}</option>)}
      </select>
      <ChevronDown size={14} className="language-chevron" />
    </label>
  );
}

export function PublicLanguageSwitcher() {
  return <LanguageSwitcher />;
}

function roleLabel(role: Role | undefined, t: (key: string) => string): string {
  if (!role) return '';
  if (role === 'patient') return t('demoPatient');
  if (role === 'caregiver') return t('demoCaregiver');
  if (role === 'clinical_reviewer') return t('demoReviewer');
  return t('demoAdmin');
}

function notificationText(item: any, t: (key: string) => string): { title: string; body: string } {
  const title = String(item.title || '');
  const type = String(item.type || '');
  if (/verification/i.test(title)) return { title: t('verificationRequired'), body: t('mandatoryVerification') };
  if (/high-priority/i.test(title)) return { title: t('statHighPriority'), body: t('professionalWarning') };
  if (/access granted|authorized/i.test(title)) return { title: t('consentAccess'), body: t('readOnly') };
  if (/candidate/i.test(title)) return { title: t('pendingCandidates'), body: t('pendingExcluded') };
  if (/integration/i.test(title)) return { title: t('integrationStatus'), body: t('demoData') };
  if (type === 'screening') return { title: t('screeningTitle'), body: t('noMatchSafety') };
  if (type === 'welcome') return { title: t('welcomeBack'), body: t('viewDashboard') };
  return { title: title || t('info'), body: String(item.body || '') };
}

export function AppShell() {
  const { session, logout, canWrite } = useAuth();
  const { t } = useI18n();
  const navigate = useNavigate();
  const location = useLocation();
  const [collapsed, setCollapsed] = useState(() => window.localStorage.getItem('medtrace-sidebar-collapsed') === 'true');
  const [mobileOpen, setMobileOpen] = useState(false);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [globalSearch, setGlobalSearch] = useState('');
  const notifications = useAsyncData<any>(() => api('/notifications?limit=6'), [location.pathname]);

  useEffect(() => { setMobileOpen(false); setNotificationsOpen(false); setProfileOpen(false); }, [location.pathname]);
  useEffect(() => { window.localStorage.setItem('medtrace-sidebar-collapsed', String(collapsed)); }, [collapsed]);

  const visibleNav = useMemo(() => NAV.filter((item) => !item.roles || (session && item.roles.includes(session.user.role))), [session]);
  const unread = Number(notifications.data?.unread || 0);
  const items = notifications.data?.items || [];
  const user = session?.user;

  async function markRead(id: string) {
    try {
      await api(`/notifications/${id}/read`, { method: 'PATCH' });
      notifications.reload();
    } catch (error) { console.warn(error); }
  }

  async function markAllRead() {
    try {
      await api('/notifications/read-all', { method: 'POST' });
      notifications.reload();
    } catch (error) { console.warn(error); }
  }

  async function handleLogout() {
    await logout();
    navigate('/', { replace: true });
  }

  return (
    <div className={`app-shell ${collapsed ? 'sidebar-collapsed' : ''} ${mobileOpen ? 'mobile-nav-open' : ''}`}>
      <aside className="sidebar" aria-label="Main navigation">
        <div className="sidebar-brand">
          <NavLink to="/app/overview" className="brand-mark" aria-label="MedTrace dashboard"><ShieldPlus size={24} /></NavLink>
          <div className="brand-copy"><strong>MedTrace</strong><span>{t('academicPrototype')}</span></div>
          <button type="button" className="sidebar-mobile-close" aria-label={t('close')} onClick={() => setMobileOpen(false)}><X size={20} /></button>
        </div>
        <div className="sidebar-role">
          <span className={`role-avatar role-${user?.role || 'patient'}`}>{String(user?.name || '?').split(' ').map((part) => part[0]).join('').slice(0, 2)}</span>
          <div><strong>{user?.name}</strong><span>{roleLabel(user?.role, t)}</span></div>
          {!canWrite && <Badge tone="yellow">{t('readOnly')}</Badge>}
        </div>
        <nav className="sidebar-nav">
          {visibleNav.map((item, index) => (
            <div key={item.path} className={index === 4 || index === 8 || index === 11 || index === 13 ? 'nav-group-break' : ''}>
              <NavLink to={item.path} end={item.end} className={({ isActive }) => `nav-link ${isActive ? 'nav-link-active' : ''}`} title={collapsed ? t(item.key) : undefined}>
                <item.icon size={19} />
                <span>{t(item.key)}</span>
              </NavLink>
            </div>
          ))}
        </nav>
        <div className="sidebar-footer">
          <button type="button" className="nav-link logout-link" onClick={handleLogout}><LogOut size={19} /><span>{t('navLogout')}</span></button>
          <div className="sidebar-institution"><ShieldCheck size={16} /><span>VIT Pune</span></div>
        </div>
      </aside>

      {mobileOpen && <button type="button" className="mobile-overlay" aria-label={t('close')} onClick={() => setMobileOpen(false)} />}

      <div className="app-main">
        <header className="topbar">
          <div className="topbar-left">
            <button type="button" className="icon-button mobile-menu" aria-label="Open navigation" onClick={() => setMobileOpen(true)}><Menu size={20} /></button>
            <button type="button" className="icon-button collapse-button" aria-label="Toggle sidebar" onClick={() => setCollapsed((value) => !value)}>{collapsed ? <PanelLeftOpen size={19} /> : <PanelLeftClose size={19} />}</button>
            <form className="global-search" onSubmit={(event) => { event.preventDefault(); navigate(`/app/catalogue${globalSearch.trim() ? `?q=${encodeURIComponent(globalSearch.trim())}` : ''}`); }}>
              <Search size={17} />
              <input value={globalSearch} onChange={(event) => setGlobalSearch(event.target.value)} placeholder={`${t('search')} ${t('navCatalogue').toLowerCase()}…`} aria-label={t('search')} />
            </form>
          </div>
          <div className="topbar-right">
            <LanguageSwitcher compact />
            <div className="topbar-popover-wrap">
              <button type="button" className="icon-button notification-button" aria-label={t('navNotifications')} onClick={() => { setNotificationsOpen((value) => !value); setProfileOpen(false); }}>
                <BellRing size={19} />
                {unread > 0 && <span className="notification-count">{unread > 9 ? '9+' : unread}</span>}
              </button>
              {notificationsOpen && (
                <div className="popover notification-popover">
                  <div className="popover-header"><strong>{t('navNotifications')}</strong><button type="button" className="text-button" onClick={markAllRead}>{t('markAllRead')}</button></div>
                  {notifications.loading ? <LoadingState /> : items.length === 0 ? <p className="popover-empty">{t('noData')}</p> : (
                    <div className="notification-list">
                      {items.map((item: any) => {
                        const text = notificationText(item, t);
                        return (
                          <button key={item.id} type="button" className={`notification-item ${item.read_at ? '' : 'notification-unread'}`} onClick={() => { void markRead(item.id); if (item.action_url?.startsWith('/app')) navigate(item.action_url); }}>
                            <span className={`notification-dot severity-${item.severity || 'info'}`} />
                            <span><strong>{text.title}</strong><small>{text.body}</small></span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                  <button type="button" className="popover-footer" onClick={() => navigate('/app/notifications')}>{t('view')} {t('navNotifications')}</button>
                </div>
              )}
            </div>
            <div className="topbar-popover-wrap">
              <button type="button" className="profile-trigger" onClick={() => { setProfileOpen((value) => !value); setNotificationsOpen(false); }}>
                <span className={`role-avatar role-${user?.role || 'patient'}`}>{String(user?.name || '?').split(' ').map((part) => part[0]).join('').slice(0, 2)}</span>
                <span className="profile-name"><strong>{user?.name}</strong><small>{roleLabel(user?.role, t)}</small></span>
                <ChevronDown size={15} />
              </button>
              {profileOpen && (
                <div className="popover profile-popover">
                  <div className="profile-popover-head"><strong>{user?.name}</strong><span>{user?.email}</span><StatusPill value={user?.active ? 'active' : 'inactive'} /></div>
                  <button type="button" onClick={() => navigate('/app/settings')}><Settings2 size={16} />{t('navSettings')}</button>
                  <button type="button" onClick={() => navigate('/app/reports')}><FileText size={16} />{t('navReports')}</button>
                  <button type="button" className="danger-text" onClick={handleLogout}><LogOut size={16} />{t('navLogout')}</button>
                </div>
              )}
            </div>
          </div>
        </header>
        <main className="app-content" key={location.pathname}>
          <Outlet />
        </main>
        <footer className="app-footer"><span>{t('safetyNotice')}</span><span>{t('demoData')}</span></footer>
      </div>
    </div>
  );
}
