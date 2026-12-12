import type { NextFunction, Request, RequestHandler, Response } from 'express';
import rateLimit from 'express-rate-limit';
import jwt from 'jsonwebtoken';
import type { MedTraceDb } from './db';
import type { AppConfig } from './config';
import type { AuthUser, Role } from './types';
import { hashToken } from './utils';
import { hasPermission, isReadOnly } from './roles';

export function tokenFromRequest(req: Request): string | null {
  const header = req.headers.authorization;
  if (header?.startsWith('Bearer ')) return header.slice(7).trim();
  const cookie = (req as Request & { cookies?: Record<string, string> }).cookies?.medtrace_session;
  return cookie || null;
}

export function authenticate(db: MedTraceDb, cfg: AppConfig): RequestHandler {
  return (req, res, next) => {
    try {
      const token = tokenFromRequest(req);
      if (!token) return res.status(401).json({ error: 'Authentication required.' });
      const payload = jwt.verify(token, cfg.jwtSecret) as jwt.JwtPayload;
      const session = db.prepare('SELECT * FROM sessions WHERE token_hash = ?').get(hashToken(token)) as Record<string, unknown> | undefined;
      if (!session || session.revoked_at || new Date(String(session.expires_at)) < new Date() || session.id !== payload.sid) {
        return res.status(401).json({ error: 'Session expired or revoked.' });
      }
      const user = db.prepare(`SELECT id,name,email,role,language,phone,avatar_color,active,created_at,last_login_at FROM users WHERE id = ? AND active = 1`)
        .get(String(payload.sub)) as AuthUser | undefined;
      if (!user) return res.status(401).json({ error: 'Account is unavailable.' });
      req.user = user;
      return next();
    } catch {
      return res.status(401).json({ error: 'Invalid session.' });
    }
  };
}

export function requireRole(...roles: Role[]): RequestHandler {
  return (req, res, next) => {
    if (!req.user) return res.status(401).json({ error: 'Authentication required.' });
    if (!roles.includes(req.user.role)) return res.status(403).json({ error: 'This action is not permitted for your role.' });
    return next();
  };
}

export function requireWrite(): RequestHandler {
  return (req, res, next) => {
    if (!req.user) return res.status(401).json({ error: 'Authentication required.' });
    if (isReadOnly(req.user.role)) return res.status(403).json({ error: 'Caregiver access is read-only.' });
    return next();
  };
}

export function requirePermission(permission: string): RequestHandler {
  return (req, res, next) => {
    if (!req.user) return res.status(401).json({ error: 'Authentication required.' });
    if (!hasPermission(req.user.role, permission)) return res.status(403).json({ error: 'Permission denied.' });
    return next();
  };
}

export function asyncRoute(fn: (req: Request, res: Response, next: NextFunction) => unknown): RequestHandler {
  return ((req: Request, res: Response, next: NextFunction) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  }) as RequestHandler;
}

interface SafeParseSchema { safeParse: (value: unknown) => { success: boolean; data?: unknown; error?: { issues: unknown[] } } }

export function validateBody(schema: SafeParseSchema): RequestHandler {
  return (req, res, next) => {
    const result = schema.safeParse(req.body || {});
    if (!result.success) return res.status(400).json({ error: 'Please check the submitted fields.', details: result.error?.issues });
    req.body = { ...(req.body || {}), ...((result.data || {}) as Record<string, unknown>) };
    return next();
  };
}

export function rateLimiters(cfg: AppConfig) {
  const skip = cfg.isTest || cfg.nodeEnv === 'development';
  return {
    auth: rateLimit({ windowMs: 15 * 60 * 1000, limit: 60, standardHeaders: true, legacyHeaders: false, skip: () => skip }),
    upload: rateLimit({ windowMs: 60 * 60 * 1000, limit: 40, standardHeaders: true, legacyHeaders: false, skip: () => skip }),
    ai: rateLimit({ windowMs: 15 * 60 * 1000, limit: 100, standardHeaders: true, legacyHeaders: false, skip: () => skip }),
  };
}

export function errorHandler(cfg: AppConfig) {
  return (error: Record<string, unknown> & Error, _req: Request, res: Response, _next: NextFunction) => {
    const status = Number(error.status || error.statusCode || 500);
    if (status >= 500) console.error('[MedTrace API]', error);
    const safeMessage = status >= 500 && cfg.isProduction ? 'An internal error occurred.' : (error.message || 'Request failed.');
    res.status(status).json({
      error: safeMessage,
      ...(error.details ? { details: error.details } : {}),
      ...(!cfg.isProduction && status >= 500 ? { stack: error.stack } : {}),
    });
  };
}
