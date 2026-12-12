import { Router, type Request, type RequestHandler, type Response } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import type { MedTraceDb } from './db';
import type { AppConfig } from './config';
import type { AuthUser, Role } from './types';
import { ROLE_DEFINITIONS, permissionsFor, roleDefinition } from './roles';
import { getPatientScope } from './access';
import { asyncRoute, authenticate, tokenFromRequest, validateBody } from './middleware';
import { logAudit, notifyUser } from './services';
import { createError, hashToken, id, jsonString, nowIso, transaction } from './utils';

const COOKIE_NAME = 'medtrace_session';

const registerSchema = z.object({
  name: z.string().trim().min(2).max(100),
  email: z.email().max(160),
  password: z.string().min(8).max(128).regex(/[A-Z]/).regex(/[a-z]/).regex(/[0-9]/),
  language: z.enum(['en', 'hi', 'mr']).default('en'),
  phone: z.string().trim().max(30).optional(),
});

const loginSchema = z.object({ email: z.email(), password: z.string().min(1) });
const demoSchema = z.object({ role: z.enum(['patient', 'caregiver', 'clinical_reviewer', 'admin']) });
const forgotSchema = z.object({ email: z.email() });
const resetSchema = z.object({ token: z.string().min(10), password: z.string().min(8).max(128).regex(/[A-Z]/).regex(/[a-z]/).regex(/[0-9]/) });
const changePasswordSchema = z.object({
  currentPassword: z.string().min(1),
  newPassword: z.string().min(8).max(128).regex(/[A-Z]/).regex(/[a-z]/).regex(/[0-9]/),
});

export function publicUser(user: AuthUser | Record<string, unknown>) {
  const u = user as Record<string, unknown>;
  return {
    id: u.id,
    name: u.name,
    email: u.email,
    role: u.role,
    language: u.language,
    phone: u.phone ?? null,
    avatarColor: u.avatar_color ?? '#A8D5A2',
    active: Number(u.active ?? 1),
    createdAt: u.created_at,
    lastLoginAt: u.last_login_at ?? null,
  };
}

export function createSession(db: MedTraceDb, cfg: AppConfig, user: AuthUser, req?: Request): string {
  const sessionId = id('sess');
  const expiresAt = new Date(Date.now() + cfg.sessionTtlHours * 3600 * 1000).toISOString();
  const token = jwt.sign({ sub: user.id, sid: sessionId }, cfg.jwtSecret, { expiresIn: cfg.sessionTtlHours * 3600 });
  db.prepare(`INSERT INTO sessions (id,user_id,token_hash,expires_at,user_agent,ip,created_at) VALUES (?,?,?,?,?,?,?)`)
    .run(sessionId, user.id, hashToken(token), expiresAt, req?.headers['user-agent'] || null, req?.ip || null, nowIso());
  return token;
}

export function setSessionCookie(res: Response, cfg: AppConfig, token: string): void {
  const crossSite = cfg.isProduction && cfg.corsOrigins.length > 0;
  res.cookie(COOKIE_NAME, token, {
    httpOnly: true,
    secure: cfg.isProduction,
    sameSite: crossSite ? 'none' : 'lax',
    path: '/',
    maxAge: cfg.sessionTtlHours * 3600 * 1000,
  });
}

export function clearSessionCookie(res: Response, cfg: AppConfig): void {
  const crossSite = cfg.isProduction && cfg.corsOrigins.length > 0;
  res.clearCookie(COOKIE_NAME, { httpOnly: true, secure: cfg.isProduction, sameSite: crossSite ? 'none' : 'lax', path: '/' });
}

export function revokeCurrentSession(db: MedTraceDb, cfg: AppConfig, req: Request): void {
  const token = tokenFromRequest(req);
  if (!token) return;
  db.prepare('UPDATE sessions SET revoked_at = ? WHERE token_hash = ?').run(nowIso(), hashToken(token));
}

function findUserByEmail(db: MedTraceDb, email: string): (AuthUser & { password_hash: string }) | undefined {
  return db.prepare('SELECT * FROM users WHERE email = ? COLLATE NOCASE').get(email) as (AuthUser & { password_hash: string }) | undefined;
}

function mePayload(db: MedTraceDb, user: AuthUser) {
  const scope = getPatientScope(db, user);
  const patient = scope.ids.length
    ? db.prepare('SELECT id,patient_code,full_name,date_of_birth,blood_group,allergies,conditions,emergency_contact,notes,status FROM patients WHERE id = ?').get(scope.ids[0])
    : (scope.all ? db.prepare('SELECT id,patient_code,full_name,date_of_birth,blood_group,allergies,conditions,emergency_contact,notes,status FROM patients ORDER BY created_at LIMIT 1').get() : null);
  return {
    user: publicUser(user),
    role: roleDefinition(user.role),
    permissions: permissionsFor(user.role),
    patientScope: scope,
    patient: patient || null,
    demoLoginEnabled: false,
  };
}

export function authRouter(db: MedTraceDb, cfg: AppConfig, authLimiter: RequestHandler): Router {
  const router = Router();

  router.get('/roles', (_req, res) => res.json({ roles: ROLE_DEFINITIONS }));

  router.get('/demo-accounts', (_req, res) => res.json({
    enabled: cfg.enableDemoLogin,
    accounts: cfg.enableDemoLogin ? ROLE_DEFINITIONS.map((role) => ({
      role: role.id,
      label: role.label,
      email: `${role.id === 'clinical_reviewer' ? 'reviewer' : role.id}@medtrace.demo`,
    })) : [],
    note: cfg.enableDemoLogin ? 'One-click demo login is enabled on this local/development instance.' : 'Demo login is disabled.',
  }));

  router.post('/register', authLimiter, validateBody(registerSchema), asyncRoute((req, res) => {
    const body = req.body as z.infer<typeof registerSchema>;
    if (findUserByEmail(db, body.email)) throw createError(409, 'An account with this email already exists.');
    const userId = id('user');
    const patientId = id('patient');
    const patientCode = `MT-P-${userId.slice(-8).toUpperCase()}`;
    const createdAt = nowIso();
    const user = transaction(db, () => {
      db.prepare(`INSERT INTO users (id,name,email,password_hash,role,language,phone,avatar_color,active,created_at) VALUES (?,?,?,?,?,?,?,?,1,?)`)
        .run(userId, body.name, body.email.toLowerCase(), bcrypt.hashSync(body.password, 10), 'patient', body.language, body.phone || null, '#A8D5A2', createdAt);
      db.prepare(`INSERT INTO patients (id,user_id,patient_code,full_name,allergies,conditions,notes,created_by,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)`)
        .run(patientId, userId, patientCode, body.name, '[]', '[]', 'Self-registered patient profile.', userId, createdAt, createdAt);
      db.prepare(`INSERT INTO notification_preferences (user_id,in_app_enabled,sms_enabled,language,reminder_lead_minutes,updated_at) VALUES (?,1,0,?,30,?)`)
        .run(userId, body.language, createdAt);
      notifyUser(db, userId, { title: 'Welcome to MedTrace', body: 'Your patient workspace is ready. Upload a prescription to begin the verification workflow.', type: 'welcome', severity: 'success', actionUrl: '/app/scanner', patientId });
      const row = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as unknown as AuthUser;
      logAudit(db, row, 'auth.register', 'users', userId, { role: 'patient', language: body.language }, req.ip);
      return row;
    });
    const token = createSession(db, cfg, user, req);
    setSessionCookie(res, cfg, token);
    return res.status(201).json({ ...mePayload(db, user), demoLoginEnabled: cfg.enableDemoLogin });
  }));

  router.post('/login', authLimiter, validateBody(loginSchema), asyncRoute((req, res) => {
    const body = req.body as z.infer<typeof loginSchema>;
    const user = findUserByEmail(db, body.email);
    if (!user || !bcrypt.compareSync(body.password, user.password_hash)) throw createError(401, 'Invalid email or password.');
    if (!user.active) throw createError(403, 'This account has been deactivated.');
    db.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').run(nowIso(), user.id);
    const refreshed = db.prepare('SELECT * FROM users WHERE id = ?').get(user.id) as unknown as AuthUser;
    const token = createSession(db, cfg, refreshed, req);
    setSessionCookie(res, cfg, token);
    logAudit(db, refreshed, 'auth.login', 'users', refreshed.id, {}, req.ip);
    return res.json({ ...mePayload(db, refreshed), demoLoginEnabled: cfg.enableDemoLogin });
  }));

  router.post('/demo-login', authLimiter, validateBody(demoSchema), asyncRoute((req, res) => {
    if (!cfg.enableDemoLogin) throw createError(403, 'Demo login is disabled on this deployment.');
    const body = req.body as z.infer<typeof demoSchema>;
    const email = `${body.role === 'clinical_reviewer' ? 'reviewer' : body.role}@medtrace.demo`;
    const user = findUserByEmail(db, email);
    if (!user || !user.active) throw createError(404, 'The seeded demo account is unavailable.');
    db.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').run(nowIso(), user.id);
    const refreshed = db.prepare('SELECT * FROM users WHERE id = ?').get(user.id) as unknown as AuthUser;
    const token = createSession(db, cfg, refreshed, req);
    setSessionCookie(res, cfg, token);
    logAudit(db, refreshed, 'auth.demo_login', 'users', refreshed.id, { role: body.role }, req.ip);
    return res.json({ ...mePayload(db, refreshed), demoLoginEnabled: true });
  }));

  router.post('/logout', (req, res) => {
    revokeCurrentSession(db, cfg, req);
    clearSessionCookie(res, cfg);
    res.json({ ok: true, message: 'Signed out.' });
  });

  router.get('/me', authenticate(db, cfg), (req, res) => {
    const user = req.user as AuthUser;
    res.json({ ...mePayload(db, user), demoLoginEnabled: cfg.enableDemoLogin });
  });

  router.post('/forgot-password', authLimiter, validateBody(forgotSchema), asyncRoute((req, res) => {
    const body = req.body as z.infer<typeof forgotSchema>;
    const user = findUserByEmail(db, body.email);
    let resetToken: string | null = null;
    if (user) {
      resetToken = id('reset') + '-' + Math.random().toString(36).slice(2);
      db.prepare(`INSERT INTO password_resets (id,user_id,token_hash,expires_at,created_at) VALUES (?,?,?,?,?)`)
        .run(id('pwreset'), user.id, hashToken(resetToken), new Date(Date.now() + 60 * 60 * 1000).toISOString(), nowIso());
      logAudit(db, user, 'auth.password_reset_requested', 'users', user.id, { emailDelivery: 'not_configured' }, req.ip);
    }
    return res.json({
      ok: true,
      message: 'If an account exists, a reset token has been issued. Email delivery is not configured in this prototype.',
      emailConfigured: cfg.emailConfigured,
      ...(resetToken && cfg.exposeResetTokens ? { developmentResetToken: resetToken, resetUrl: `/reset-password?token=${encodeURIComponent(resetToken)}` } : {}),
    });
  }));

  router.post('/reset-password', authLimiter, validateBody(resetSchema), asyncRoute((req, res) => {
    const body = req.body as z.infer<typeof resetSchema>;
    const reset = db.prepare('SELECT * FROM password_resets WHERE token_hash = ?').get(hashToken(body.token)) as Record<string, unknown> | undefined;
    if (!reset || reset.used_at || new Date(String(reset.expires_at)) < new Date()) throw createError(400, 'This reset link is invalid or expired.');
    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(String(reset.user_id)) as AuthUser | undefined;
    if (!user) throw createError(400, 'This reset link is invalid.');
    transaction(db, () => {
      db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(bcrypt.hashSync(body.password, 10), user.id);
      db.prepare('UPDATE password_resets SET used_at = ? WHERE id = ?').run(nowIso(), String(reset.id));
      db.prepare('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL').run(nowIso(), user.id);
      logAudit(db, user, 'auth.password_reset', 'users', user.id, {}, req.ip);
    });
    clearSessionCookie(res, cfg);
    return res.json({ ok: true, message: 'Password updated. Please sign in.' });
  }));

  router.post('/change-password', authenticate(db, cfg), validateBody(changePasswordSchema), asyncRoute((req, res) => {
    const user = req.user as AuthUser;
    const body = req.body as z.infer<typeof changePasswordSchema>;
    const row = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(user.id) as { password_hash: string } | undefined;
    if (!row || !bcrypt.compareSync(body.currentPassword, row.password_hash)) throw createError(400, 'Current password is incorrect.');
    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(bcrypt.hashSync(body.newPassword, 10), user.id);
    logAudit(db, user, 'auth.password_changed', 'users', user.id, {}, req.ip);
    return res.json({ ok: true, message: 'Password updated.' });
  }));

  return router;
}
