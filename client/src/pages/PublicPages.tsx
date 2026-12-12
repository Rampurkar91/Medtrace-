import { useState, type FormEvent, type ReactNode } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import {
  ArrowRight, Bot, Check, ChevronRight, Cpu, Database, Eye, EyeOff, GitCompareArrows,
  GraduationCap, HeartPulse, History, Languages, LockKeyhole, Pill, ScanLine,
  ShieldCheck, ShieldPlus, Sparkles, Stethoscope, Workflow,
} from 'lucide-react';
import { api, errorMessage, useAsyncData } from '../api';
import { useAuth, type Role } from '../auth';
import { Alert, Badge, Button, Card, Field, LoadingState, useToast } from '../components';
import { useI18n, type Language } from '../i18n';
import { PublicLanguageSwitcher } from '../layout';

function PublicHeader() {
  const { session } = useAuth();
  const { t } = useI18n();
  return (
    <header className="public-header">
      <div className="public-container public-nav">
        <Link to="/" className="public-brand"><span className="brand-mark"><ShieldPlus size={23} /></span><span><strong>MedTrace</strong><small>VIT Pune</small></span></Link>
        <nav className="public-nav-links">
          <a href="#features">{t('landingFeatures')}</a>
          <a href="#how">{t('landingHow')}</a>
          <a href="#security">{t('landingSecurity')}</a>
          <a href="#technology">{t('landingTechnology')}</a>
        </nav>
        <div className="public-nav-actions">
          <PublicLanguageSwitcher />
          {session ? <Link className="btn btn-primary btn-sm" to="/app/overview">{t('viewDashboard')}<ArrowRight size={15} /></Link> : <><Link className="btn btn-ghost btn-sm" to="/login">{t('signIn')}</Link><Link className="btn btn-primary btn-sm" to="/register">{t('getStarted')}<ArrowRight size={15} /></Link></>}
        </div>
      </div>
    </header>
  );
}

export function Landing() {
  const { t, language, setLanguage, languages } = useI18n();
  const { session } = useAuth();
  const features = [
    { icon: <ScanLine size={23} />, title: t('feature1Title'), desc: t('feature1Desc'), tone: 'green' },
    { icon: <ShieldCheck size={23} />, title: t('feature2Title'), desc: t('feature2Desc'), tone: 'yellow' },
    { icon: <GitCompareArrows size={23} />, title: t('feature3Title'), desc: t('feature3Desc'), tone: 'brown' },
    { icon: <History size={23} />, title: t('feature4Title'), desc: t('feature4Desc'), tone: 'blue' },
    { icon: <Bot size={23} />, title: t('feature5Title'), desc: t('feature5Desc'), tone: 'gold' },
    { icon: <LockKeyhole size={23} />, title: t('feature6Title'), desc: t('feature6Desc'), tone: 'green' },
  ];
  const steps = [
    { icon: <ScanLine size={20} />, title: t('how1Title'), desc: t('how1Desc') },
    { icon: <Check size={20} />, title: t('how2Title'), desc: t('how2Desc') },
    { icon: <ShieldCheck size={20} />, title: t('how3Title'), desc: t('how3Desc') },
    { icon: <History size={20} />, title: t('how4Title'), desc: t('how4Desc') },
  ];
  return (
    <div className="landing-page">
      <PublicHeader />
      <main>
        <section className="hero-section">
          <div className="public-container hero-grid">
            <div className="hero-copy">
              <Badge tone="green" className="hero-badge"><GraduationCap size={14} />{t('institution')}</Badge>
              <h1>{t('heroHeading')}</h1>
              <p className="hero-subtitle">{t('heroSubtitle')}</p>
              <div className="hero-actions">
                <Link className="btn btn-primary" to={session ? '/app/overview' : '/register'}>{t('getStarted')}<ArrowRight size={17} /></Link>
                <a className="btn btn-outline" href="#features">{t('exploreFeatures')}<ChevronRight size={17} /></a>
              </div>
              <div className="hero-trust-row">
                <span><ShieldCheck size={16} /> {t('workflow2')}</span>
                <span><Database size={16} /> SQLite</span>
                <span><Languages size={16} /> EN · हिंदी · मराठी</span>
              </div>
            </div>
            <div className="hero-visual">
              <div className="hero-orb hero-orb-one" /><div className="hero-orb hero-orb-two" />
              <img src="/images/hero-care.png" alt="MedTrace healthcare medication intelligence illustration" />
              <div className="hero-float-card hero-float-top"><span className="floating-icon green"><Pill size={18} /></span><div><strong>{t('statActiveMedicines')}</strong><small>{t('verified')}</small></div><Badge tone="green">12</Badge></div>
              <div className="hero-float-card hero-float-bottom"><span className="floating-icon gold"><ShieldCheck size={18} /></span><div><strong>{t('tier1')}</strong><small>{t('deterministicNote')}</small></div></div>
            </div>
          </div>
        </section>

        <section className="landing-section" id="features">
          <div className="public-container">
            <div className="landing-section-head"><Badge tone="yellow"><Sparkles size={14} />{t('landingFeatures')}</Badge><h2>{t('landingFeatures')}</h2><p>{t('overviewSubtitle')}</p></div>
            <div className="feature-grid">{features.map((feature) => <Card key={feature.title} className={`feature-card feature-${feature.tone}`}><span className="feature-icon">{feature.icon}</span><h3>{feature.title}</h3><p>{feature.desc}</p><span className="feature-arrow"><ArrowRight size={17} /></span></Card>)}</div>
          </div>
        </section>

        <section className="landing-section cream-section" id="how">
          <div className="public-container">
            <div className="landing-section-head"><Badge tone="green"><Workflow size={14} />{t('landingHow')}</Badge><h2>{t('landingHow')}</h2><p>{t('deterministicNote')}</p></div>
            <div className="steps-grid">{steps.map((step, index) => <div key={step.title} className="step-card"><span className="step-number">0{index + 1}</span><span className="step-icon">{step.icon}</span><h3>{step.title}</h3><p>{step.desc}</p></div>)}</div>
            <div className="benefit-strip">{[t('benefit1'), t('benefit2'), t('benefit3'), t('benefit4')].map((benefit) => <div key={benefit}><Check size={17} /><strong>{benefit}</strong></div>)}</div>
          </div>
        </section>

        <section className="landing-section" id="languages">
          <div className="public-container language-showcase">
            <div><Badge tone="brown"><Languages size={14} />{t('landingLanguages')}</Badge><h2>{t('languageGuidance')}</h2><p>{t('aiDisclaimer')}</p><div className="language-pills">{languages.map((item) => <button key={item.code} type="button" className={`language-pill ${language === item.code ? 'language-pill-active' : ''}`} onClick={() => setLanguage(item.code as Language)}>{item.native}<small>{item.label}</small></button>)}</div></div>
            <Card className="language-preview" tone="green"><div className="preview-top"><span className="floating-icon green"><Bot size={18} /></span><strong>MedTrace AI</strong><Badge tone="green">EN / हिंदी / मराठी</Badge></div><div className="preview-bubble">{t('aiDisclaimer')}</div><div className="preview-bubble user-bubble">{t('suggestedQuestions')}: {t('verified')}</div><div className="preview-bubble">{t('mandatoryVerification')}</div></Card>
          </div>
        </section>

        <section className="landing-section cream-section" id="security">
          <div className="public-container">
            <div className="landing-section-head"><Badge tone="green"><LockKeyhole size={14} />{t('landingSecurity')}</Badge><h2>{t('landingSecurity')}</h2><p>{t('professionalWarning')}</p></div>
            <div className="security-grid">
              <Card icon={<LockKeyhole size={21} />} title={t('security1Title')}><p>{t('security1Desc')}</p></Card>
              <Card icon={<HeartPulse size={21} />} title={t('security2Title')}><p>{t('security2Desc')}</p></Card>
              <Card icon={<ShieldCheck size={21} />} title={t('security3Title')}><p>{t('security3Desc')}</p></Card>
            </div>
            <Alert tone="safety" title={t('safetyNotice')}>{t('noMatchSafety')} {t('demoData')}</Alert>
          </div>
        </section>

        <section className="landing-section" id="technology">
          <div className="public-container technology-grid">
            <div><Badge tone="yellow"><Cpu size={14} />{t('landingTechnology')}</Badge><h2>{t('landingTechnology')}</h2><p>{t('deterministicNote')}</p><div className="stack-list">{[t('tech1'), t('tech2'), t('tech3'), t('tech4')].map((item) => <span key={item}><Check size={15} />{item}</span>)}</div></div>
            <div className="tech-visual"><span><Stethoscope size={28} /></span><span><Database size={28} /></span><span><ScanLine size={28} /></span><span><ShieldPlus size={34} /></span><span><Pill size={28} /></span><span><Workflow size={28} /></span></div>
          </div>
        </section>
      </main>
      <footer className="public-footer"><div className="public-container footer-grid"><div><Link to="/" className="public-brand"><span className="brand-mark"><ShieldPlus size={22} /></span><span><strong>MedTrace</strong><small>{t('tagline')}</small></span></Link><p>{t('footerNote')}</p></div><div><strong>{t('landingFeatures')}</strong><a href="#features">{t('landingFeatures')}</a><a href="#how">{t('landingHow')}</a><a href="#security">{t('landingSecurity')}</a></div><div><strong>{t('academicPrototype')}</strong><span>{t('institution')}</span><span>{t('demoData')}</span></div></div><div className="public-container footer-bottom"><span>© {new Date().getFullYear()} MedTrace · VIT Pune</span><span>{t('tagline')}</span></div></footer>
    </div>
  );
}

function AuthAside() {
  const { t } = useI18n();
  return (
    <aside className="auth-aside">
      <div className="auth-aside-content">
        <Badge tone="green"><ShieldPlus size={14} />{t('institution')}</Badge>
        <h2>{t('tagline')}</h2>
        <p>{t('heroSubtitle')}</p>
        <div className="auth-aside-points">
          <span><ScanLine size={18} />{t('mandatoryVerification')}</span>
          <span><ShieldCheck size={18} />{t('deterministicNote')}</span>
          <span><History size={18} />{t('immutableSnapshots')}</span>
        </div>
        <img src="/images/hero-care.png" alt="MedTrace secure medication intelligence illustration" />
      </div>
    </aside>
  );
}

function AuthShell({ children, title, subtitle }: { children: ReactNode; title: string; subtitle: string }) {
  const { t } = useI18n();
  return (
    <div className="auth-page">
      <div className="auth-panel">
        <div className="auth-top"><Link to="/" className="public-brand"><span className="brand-mark"><ShieldPlus size={22} /></span><span><strong>MedTrace</strong><small>VIT Pune</small></span></Link><PublicLanguageSwitcher /></div>
        <div className="auth-form-wrap"><Badge tone="yellow"><Sparkles size={13} />{t('academicPrototype')}</Badge><h1>{title}</h1><p>{subtitle}</p>{children}</div>
        <p className="auth-footnote">{t('safetyNotice')}</p>
      </div>
      <AuthAside />
    </div>
  );
}

export function LoginPage() {
  const { session, login, demoLogin } = useAuth();
  const { t } = useI18n();
  const { showToast } = useToast();
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const demoAccounts = useAsyncData<any>(() => api('/auth/demo-accounts'), []);
  if (session) return <Navigate to="/app/overview" replace />;

  async function submit(event: FormEvent) {
    event.preventDefault(); setBusy(true); setError('');
    try { await login({ email, password }); showToast(t('welcomeBack'), 'success'); navigate('/app/overview', { replace: true }); }
    catch (err) { setError(errorMessage(err)); }
    finally { setBusy(false); }
  }

  async function demo(role: Role) {
    setBusy(true); setError('');
    try { await demoLogin(role); showToast(`${t('demoLogin')}: ${role}`, 'success'); navigate('/app/overview', { replace: true }); }
    catch (err) { setError(errorMessage(err)); }
    finally { setBusy(false); }
  }

  const roles: { role: Role; key: string; icon: ReactNode }[] = [
    { role: 'patient', key: 'demoPatient', icon: <HeartPulse size={17} /> },
    { role: 'caregiver', key: 'demoCaregiver', icon: <ShieldCheck size={17} /> },
    { role: 'clinical_reviewer', key: 'demoReviewer', icon: <Stethoscope size={17} /> },
    { role: 'admin', key: 'demoAdmin', icon: <LockKeyhole size={17} /> },
  ];

  return (
    <AuthShell title={t('loginTitle')} subtitle={t('loginSubtitle')}>
      <form className="auth-form" onSubmit={submit}>
        <Field label={t('email')}><input className="input" type="email" autoComplete="email" required value={email} onChange={(event) => setEmail(event.target.value)} placeholder="patient@medtrace.demo" /></Field>
        <Field label={t('password')}><div className="password-field"><input className="input" type={visible ? 'text' : 'password'} autoComplete="current-password" required value={password} onChange={(event) => setPassword(event.target.value)} placeholder="MedTrace@123" /><button type="button" aria-label={visible ? t('hidePassword') : t('showPassword')} onClick={() => setVisible((value) => !value)}>{visible ? <EyeOff size={17} /> : <Eye size={17} />}</button></div></Field>
        <div className="auth-form-row"><label className="checkbox-row"><input type="checkbox" defaultChecked /> <span>{t('signIn')}</span></label><Link to="/forgot-password">{t('forgotPassword')}</Link></div>
        {error && <Alert tone="danger">{error}</Alert>}
        <Button type="submit" loading={busy} block icon={<ArrowRight size={16} />}>{t('signIn')}</Button>
      </form>
      <div className="auth-divider"><span>{t('demoLogin')}</span></div>
      {demoAccounts.loading ? <LoadingState /> : demoAccounts.data?.enabled && <div className="demo-grid">{roles.map((item) => <button key={item.role} type="button" disabled={busy} onClick={() => void demo(item.role)}><span>{item.icon}</span><strong>{t(item.key)}</strong><small>{item.role.replace('_', ' ')}</small></button>)}</div>}
      <p className="auth-switch">{t('createAccount')} <Link to="/register">{t('register')}</Link></p>
    </AuthShell>
  );
}

export function RegisterPage() {
  const { session, register } = useAuth();
  const { t, language, setLanguage } = useI18n();
  const { showToast } = useToast();
  const navigate = useNavigate();
  const [form, setForm] = useState({ name: '', email: '', phone: '', password: '', confirm: '', language: language as Language });
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (session) return <Navigate to="/app/overview" replace />;

  function update(key: string, value: string) { setForm((current) => ({ ...current, [key]: value })); }

  async function submit(event: FormEvent) {
    event.preventDefault(); setError('');
    if (form.password !== form.confirm) { setError(t('confirmPassword') + ' — ' + t('error')); return; }
    if (!/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d).{8,}$/.test(form.password)) { setError(t('passwordHint')); return; }
    setBusy(true);
    try {
      await register({ name: form.name, email: form.email, password: form.password, language: form.language, phone: form.phone || undefined });
      setLanguage(form.language, false);
      showToast(t('success'), 'success');
      navigate('/app/overview', { replace: true });
    } catch (err) { setError(errorMessage(err)); }
    finally { setBusy(false); }
  }

  return (
    <AuthShell title={t('createAccount')} subtitle={t('loginSubtitle')}>
      <form className="auth-form" onSubmit={submit}>
        <Field label={t('fullName')}><input className="input" required minLength={2} value={form.name} onChange={(event) => update('name', event.target.value)} /></Field>
        <div className="form-grid two"><Field label={t('email')}><input className="input" type="email" required value={form.email} onChange={(event) => update('email', event.target.value)} /></Field><Field label={t('phone')} hint={t('optional')}><input className="input" value={form.phone} onChange={(event) => update('phone', event.target.value)} /></Field></div>
        <Field label={t('language')}><select className="select" value={form.language} onChange={(event) => update('language', event.target.value)}><option value="en">English</option><option value="hi">हिंदी</option><option value="mr">मराठी</option></select></Field>
        <div className="form-grid two"><Field label={t('password')} hint={t('passwordHint')}><div className="password-field"><input className="input" type={visible ? 'text' : 'password'} required value={form.password} onChange={(event) => update('password', event.target.value)} /><button type="button" aria-label={visible ? t('hidePassword') : t('showPassword')} onClick={() => setVisible((value) => !value)}>{visible ? <EyeOff size={17} /> : <Eye size={17} />}</button></div></Field><Field label={t('confirmPassword')}><input className="input" type={visible ? 'text' : 'password'} required value={form.confirm} onChange={(event) => update('confirm', event.target.value)} /></Field></div>
        {error && <Alert tone="danger">{error}</Alert>}
        <Button type="submit" loading={busy} block icon={<ArrowRight size={16} />}>{t('register')}</Button>
      </form>
      <p className="auth-switch">{t('loginTitle')} <Link to="/login">{t('signIn')}</Link></p>
    </AuthShell>
  );
}

export function ForgotPasswordPage() {
  const { forgotPassword } = useAuth();
  const { t } = useI18n();
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<any>(null);
  const [error, setError] = useState('');
  async function submit(event: FormEvent) {
    event.preventDefault(); setBusy(true); setError('');
    try { setResult(await forgotPassword(email)); } catch (err) { setError(errorMessage(err)); }
    finally { setBusy(false); }
  }
  return (
    <AuthShell title={t('forgotTitle')} subtitle={t('forgotSubtitle')}>
      <Alert tone="warning">{t('noEmailConfigured')}</Alert>
      <form className="auth-form" onSubmit={submit}>
        <Field label={t('email')}><input className="input" type="email" required value={email} onChange={(event) => setEmail(event.target.value)} /></Field>
        {error && <Alert tone="danger">{error}</Alert>}
        <Button type="submit" loading={busy} block>{t('submit')}</Button>
      </form>
      {result && <Card className="reset-token-card" title={t('developmentResetNote')}><p>{result.message}</p>{result.developmentResetToken && <><code>{result.developmentResetToken}</code><Link className="btn btn-outline btn-sm" to={`/reset-password?token=${encodeURIComponent(result.developmentResetToken)}`}>{t('resetPassword')}<ArrowRight size={15} /></Link></>}</Card>}
      <p className="auth-switch"><Link to="/login">{t('back')} · {t('signIn')}</Link></p>
    </AuthShell>
  );
}

export function ResetPasswordPage() {
  const { resetPassword } = useAuth();
  const { t } = useI18n();
  const { showToast } = useToast();
  const [params] = useSearchParams();
  const [token, setToken] = useState(params.get('token') || '');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState('');
  async function submit(event: FormEvent) {
    event.preventDefault(); setError('');
    if (password !== confirm) { setError(t('confirmPassword') + ' — ' + t('error')); return; }
    if (!/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d).{8,}$/.test(password)) { setError(t('passwordHint')); return; }
    setBusy(true);
    try { await resetPassword(token, password); setDone(true); showToast(t('success'), 'success'); }
    catch (err) { setError(errorMessage(err)); }
    finally { setBusy(false); }
  }
  return (
    <AuthShell title={t('resetTitle')} subtitle={t('resetSubtitle')}>
      {done ? <Alert tone="success">{t('success')} · <Link to="/login">{t('signIn')}</Link></Alert> : (
        <form className="auth-form" onSubmit={submit}>
          <Field label={t('developmentResetNote')}><input className="input" required minLength={10} value={token} onChange={(event) => setToken(event.target.value)} /></Field>
          <Field label={t('newPassword')} hint={t('passwordHint')}><div className="password-field"><input className="input" type={visible ? 'text' : 'password'} required value={password} onChange={(event) => setPassword(event.target.value)} /><button type="button" aria-label={visible ? t('hidePassword') : t('showPassword')} onClick={() => setVisible((value) => !value)}>{visible ? <EyeOff size={17} /> : <Eye size={17} />}</button></div></Field>
          <Field label={t('confirmPassword')}><input className="input" type={visible ? 'text' : 'password'} required value={confirm} onChange={(event) => setConfirm(event.target.value)} /></Field>
          {error && <Alert tone="danger">{error}</Alert>}
          <Button type="submit" loading={busy} block>{t('resetPassword')}</Button>
        </form>
      )}
      <p className="auth-switch"><Link to="/login">{t('back')} · {t('signIn')}</Link></p>
    </AuthShell>
  );
}

export function NotFoundPage() {
  const { t } = useI18n();
  const { session } = useAuth();
  return <div className="not-found"><ShieldPlus size={48} /><h1>404</h1><p>{t('noData')}</p><Link className="btn btn-primary" to={session ? '/app/overview' : '/'}>{t('viewDashboard')}</Link></div>;
}
