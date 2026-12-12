import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api, ApiError } from './api';
import { syncLanguageFromSession, type Language } from './i18n';

export type Role = 'patient' | 'caregiver' | 'clinical_reviewer' | 'admin';

export interface AuthUser {
  id: string;
  name: string;
  email: string;
  role: Role;
  language: Language;
  phone: string | null;
  avatarColor: string;
  active: number | boolean;
  createdAt: string;
  lastLoginAt: string | null;
}

export interface Session {
  user: AuthUser;
  role: { id: Role; label: string; shortLabel: string; description: string; readOnly: boolean; permissions: string[] };
  permissions: string[];
  patientScope: { all: boolean; ids: string[] };
  patient: Record<string, unknown> | null;
  demoLoginEnabled: boolean;
}

export interface LoginInput { email: string; password: string }
export interface RegisterInput { name: string; email: string; password: string; language: Language; phone?: string }

interface AuthValue {
  session: Session | null;
  loading: boolean;
  refresh: () => Promise<Session | null>;
  login: (input: LoginInput) => Promise<Session>;
  register: (input: RegisterInput) => Promise<Session>;
  demoLogin: (role: Role) => Promise<Session>;
  logout: () => Promise<void>;
  forgotPassword: (email: string) => Promise<any>;
  resetPassword: (token: string, password: string) => Promise<any>;
  changePassword: (currentPassword: string, newPassword: string) => Promise<any>;
  canWrite: boolean;
  hasRole: (...roles: Role[]) => boolean;
  hasPermission: (permission: string) => boolean;
}

const AuthContext = createContext<AuthValue | null>(null);

function useSessionLanguage(session: Session | null) {
  if (session?.user?.language) syncLanguageFromSession(session.user.language);
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    try {
      const result = await api<Session>('/auth/me');
      setSession(result);
      useSessionLanguage(result);
      return result;
    } catch (error) {
      if (!(error instanceof ApiError) || error.status !== 401) console.warn('Session check failed:', error);
      setSession(null);
      return null;
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  const accept = useCallback((result: Session) => {
    setSession(result);
    useSessionLanguage(result);
    return result;
  }, []);

  const login = useCallback(async (input: LoginInput) => accept(await api<Session>('/auth/login', { method: 'POST', body: input })), [accept]);
  const register = useCallback(async (input: RegisterInput) => accept(await api<Session>('/auth/register', { method: 'POST', body: input })), [accept]);
  const demoLogin = useCallback(async (role: Role) => accept(await api<Session>('/auth/demo-login', { method: 'POST', body: { role } })), [accept]);
  const logout = useCallback(async () => {
    await api('/auth/logout', { method: 'POST' }).catch(() => undefined);
    setSession(null);
  }, []);
  const forgotPassword = useCallback((email: string) => api('/auth/forgot-password', { method: 'POST', body: { email } }), []);
  const resetPassword = useCallback((token: string, password: string) => api('/auth/reset-password', { method: 'POST', body: { token, password } }), []);
  const changePassword = useCallback((currentPassword: string, newPassword: string) => api('/auth/change-password', { method: 'POST', body: { currentPassword, newPassword } }), []);

  const value = useMemo<AuthValue>(() => ({
    session, loading, refresh, login, register, demoLogin, logout, forgotPassword, resetPassword, changePassword,
    canWrite: Boolean(session && !session.role.readOnly),
    hasRole: (...roles) => Boolean(session && roles.includes(session.user.role)),
    hasPermission: (permission) => Boolean(session && (session.permissions.includes('*') || session.permissions.includes(permission))),
  }), [session, loading, refresh, login, register, demoLogin, logout, forgotPassword, resetPassword, changePassword]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthValue {
  const value = useContext(AuthContext);
  if (!value) throw new Error('AuthProvider is missing.');
  return value;
}
