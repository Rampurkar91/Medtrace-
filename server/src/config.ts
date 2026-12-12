import dotenv from 'dotenv';
import path from 'node:path';
import crypto from 'node:crypto';

const cwd = process.cwd();
export const ROOT_DIR = path.basename(cwd) === 'server' ? path.dirname(cwd) : cwd;

// Load the root .env first, then allow a workspace-local override.
dotenv.config({ path: path.join(ROOT_DIR, '.env') });
dotenv.config({ path: path.join(cwd, '.env') });

export function resolveFromRoot(value: string): string {
  return path.isAbsolute(value) ? value : path.resolve(ROOT_DIR, value);
}

export interface AppConfig {
  rootDir: string;
  nodeEnv: string;
  isProduction: boolean;
  isTest: boolean;
  port: number;
  corsOrigins: string[];
  jwtSecret: string;
  sessionTtlHours: number;
  databasePath: string;
  uploadDir: string;
  clientDistPath: string;
  assetsDir: string;
  dataDir: string;
  ocrEngine: 'tesseract' | 'manual';
  ocrLang: string;
  ocrLangPath: string;
  aiProvider: string;
  externalLlmConfigured: boolean;
  smsProvider: 'none' | 'twilio';
  twilioAccountSid: string;
  twilioAuthToken: string;
  twilioFromNumber: string;
  smsConfigured: boolean;
  emailConfigured: boolean;
  enableDemoLogin: boolean;
  demoPassword: string;
  exposeResetTokens: boolean;
  maxUploadBytes: number;
}

const nodeEnv = process.env.NODE_ENV || 'development';
const isProduction = nodeEnv === 'production';
const jwtSecret = process.env.JWT_SECRET || (isProduction
  ? crypto.randomBytes(48).toString('hex')
  : 'medtrace-local-development-secret-change-me');

const twilioAccountSid = process.env.TWILIO_ACCOUNT_SID || '';
const twilioAuthToken = process.env.TWILIO_AUTH_TOKEN || '';
const twilioFromNumber = process.env.TWILIO_FROM_NUMBER || '';
const smsProvider = (process.env.SMS_PROVIDER || 'none') as AppConfig['smsProvider'];

export const config: AppConfig = {
  rootDir: ROOT_DIR,
  nodeEnv,
  isProduction,
  isTest: nodeEnv === 'test',
  port: Number(process.env.PORT || 4000),
  corsOrigins: (process.env.CORS_ORIGIN || '')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean),
  jwtSecret,
  sessionTtlHours: Number(process.env.SESSION_TTL_HOURS || 12),
  databasePath: resolveFromRoot(process.env.DATABASE_PATH || './server/data/medtrace.db'),
  uploadDir: resolveFromRoot(process.env.UPLOAD_DIR || './server/data/uploads'),
  clientDistPath: path.join(ROOT_DIR, 'client', 'dist'),
  assetsDir: path.join(ROOT_DIR, 'server', 'assets'),
  dataDir: path.join(ROOT_DIR, 'server', 'data'),
  ocrEngine: (process.env.OCR_ENGINE || 'tesseract') as AppConfig['ocrEngine'],
  ocrLang: process.env.OCR_LANG || 'eng',
  ocrLangPath: resolveFromRoot(process.env.OCR_LANG_PATH || './node_modules/@tesseract.js-data/eng/4.0.0_best_int'),
  aiProvider: process.env.AI_PROVIDER || 'local-deterministic',
  externalLlmConfigured: Boolean(process.env.EXTERNAL_LLM_API_KEY),
  smsProvider: smsProvider === 'twilio' ? 'twilio' : 'none',
  twilioAccountSid,
  twilioAuthToken,
  twilioFromNumber,
  smsConfigured: smsProvider === 'twilio' && Boolean(twilioAccountSid && twilioAuthToken && twilioFromNumber),
  emailConfigured: false,
  enableDemoLogin: process.env.ENABLE_DEMO_LOGIN !== 'false',
  demoPassword: process.env.DEMO_PASSWORD || 'MedTrace@123',
  exposeResetTokens: process.env.EXPOSE_RESET_TOKENS === 'true' || !isProduction,
  maxUploadBytes: 8 * 1024 * 1024,
};

export function withConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  const next = { ...config, ...overrides };
  next.isProduction = next.nodeEnv === 'production';
  next.isTest = next.nodeEnv === 'test';
  return next;
}
