import 'express';

export type Role = 'patient' | 'caregiver' | 'clinical_reviewer' | 'admin';
export type Language = 'en' | 'hi' | 'mr';
export type Tier = 'tier1' | 'tier2' | 'both';

export interface AuthUser {
  id: string;
  name: string;
  email: string;
  role: Role;
  language: Language;
  phone: string | null;
  avatar_color: string | null;
  active: number;
  created_at: string;
  last_login_at: string | null;
}

export interface PatientScope {
  all: boolean;
  ids: string[];
}

export interface ApiError extends Error {
  status?: number;
  details?: unknown;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

export {};
