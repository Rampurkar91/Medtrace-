import type { ReactNode } from 'react';
import { Link, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { ArrowRight, LockKeyhole } from 'lucide-react';
import { useAuth, type Role } from './auth';
import { Alert, Button, LoadingState, PageHeader } from './components';
import { useI18n } from './i18n';
import { AppShell } from './layout';
import {
  ForgotPasswordPage, Landing, LoginPage, NotFoundPage, RegisterPage, ResetPasswordPage,
} from './pages/PublicPages';
import { OverviewPage, PatientsPage, PrescriptionsPage } from './pages/CorePages';
import { CataloguePage, DigitalTwinPage, ReconciliationPage, ScannerPage, ScreeningPage } from './pages/ClinicalPages';
import { AICompanionPage, DoseGuardianPage, SymptomsPage } from './pages/CompanionPages';
import { EvidencePage, NotificationsPage, ReportsPage, RulesPage, SettingsPage } from './pages/AdminPages';

function ProtectedRoute({ children, roles }: { children: ReactNode; roles?: Role[] }) {
  const { session, loading } = useAuth();
  const { t } = useI18n();
  const location = useLocation();
  if (loading) return <div className="full-page-loading"><LoadingState /></div>;
  if (!session) return <Navigate to="/login" state={{ from: location.pathname }} replace />;
  if (roles && !roles.includes(session.user.role)) {
    return (
      <div className="page-enter">
        <PageHeader icon={<LockKeyhole size={24} />} title={t('noPermissionTitle')} subtitle={t('noPermission')} />
        <Alert tone="warning">{t('readOnly')} · {session.role.label}</Alert>
        <Link className="btn btn-primary" to="/app/overview">{t('viewDashboard')}<ArrowRight size={16} /></Link>
      </div>
    );
  }
  return <>{children}</>;
}

export default function App() {
  return (
    <Routes>
      <Route path="/" element={<Landing />} />
      <Route path="/login" element={<LoginPage />} />
      <Route path="/register" element={<RegisterPage />} />
      <Route path="/forgot-password" element={<ForgotPasswordPage />} />
      <Route path="/reset-password" element={<ResetPasswordPage />} />
      <Route path="/app" element={<ProtectedRoute><AppShell /></ProtectedRoute>}>
        <Route index element={<Navigate to="/app/overview" replace />} />
        <Route path="overview" element={<OverviewPage />} />
        <Route path="patients" element={<PatientsPage />} />
        <Route path="prescriptions" element={<PrescriptionsPage />} />
        <Route path="scanner" element={<ProtectedRoute roles={['patient', 'clinical_reviewer', 'admin']}><ScannerPage /></ProtectedRoute>} />
        <Route path="catalogue" element={<CataloguePage />} />
        <Route path="screening" element={<ScreeningPage />} />
        <Route path="reconciliation" element={<ReconciliationPage />} />
        <Route path="twin" element={<DigitalTwinPage />} />
        <Route path="ai" element={<AICompanionPage />} />
        <Route path="symptoms" element={<SymptomsPage />} />
        <Route path="doses" element={<DoseGuardianPage />} />
        <Route path="evidence" element={<EvidencePage />} />
        <Route path="rules" element={<ProtectedRoute roles={['clinical_reviewer', 'admin']}><RulesPage /></ProtectedRoute>} />
        <Route path="notifications" element={<NotificationsPage />} />
        <Route path="reports" element={<ReportsPage />} />
        <Route path="settings" element={<SettingsPage />} />
      </Route>
      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  );
}
