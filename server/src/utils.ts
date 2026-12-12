import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { ApiError } from './types';

export function nowIso(): string {
  return new Date().toISOString();
}

export function isoDaysAgo(days: number, hour = 9, minute = 0): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - days);
  d.setUTCHours(hour, minute, 0, 0);
  return d.toISOString();
}

export function dateDaysAgo(days: number): string {
  return isoDaysAgo(days).slice(0, 10);
}

export function id(prefix: string): string {
  return `${prefix}-${crypto.randomUUID()}`;
}

export function sha256(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

export function hashToken(value: string): string {
  return sha256(value);
}

export function createError(status: number, message: string, details?: unknown): ApiError {
  const error = new Error(message) as ApiError;
  error.status = status;
  error.details = details;
  return error;
}

export function transaction<T>(db: DatabaseSync, fn: () => T): T {
  // SAVEPOINT works both at top level and inside an existing transaction, so a
  // composite operation (e.g. seeding + screening + snapshots) stays atomic.
  const name = `medtrace_sp_${crypto.randomUUID().replace(/-/g, '')}`;
  db.exec(`SAVEPOINT ${name}`);
  try {
    const result = fn();
    db.exec(`RELEASE ${name}`);
    return result;
  } catch (error) {
    try { db.exec(`ROLLBACK TO ${name}`); } catch { /* savepoint may already be rolled back */ }
    try { db.exec(`RELEASE ${name}`); } catch { /* savepoint may already be released */ }
    throw error;
  }
}

export function jsonParse<T>(value: unknown, fallback: T): T {
  if (typeof value !== 'string' || !value) return fallback;
  try { return JSON.parse(value) as T; } catch { return fallback; }
}

export function jsonString(value: unknown): string {
  return JSON.stringify(value ?? null);
}

export function normalizeIngredient(value: string): string {
  return value.toLowerCase().trim().replace(/\s+/g, ' ');
}

export function splitIngredients(value: string | null | undefined): string[] {
  if (!value) return [];
  return value
    .split(/[|+]/)
    .map((part) => normalizeIngredient(part))
    .filter(Boolean);
}

export function displayIngredients(value: string | null | undefined): string {
  if (!value) return '';
  return value.split('|').map((part) => part.trim()).join(' + ');
}

export function pairKey(a: string, b: string): string {
  return [normalizeIngredient(a), normalizeIngredient(b)].sort().join('|');
}

export function slugify(value: string): string {
  return value.toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '') || 'record';
}

export function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function escapeCsv(value: unknown): string {
  const text = value === null || value === undefined ? '' : String(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function toCsv(columns: string[], rows: unknown[][]): string {
  const lines = [columns.map(escapeCsv).join(',')];
  for (const row of rows) lines.push(row.map(escapeCsv).join(','));
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

export function parseCsv(text: string): Record<string, string>[] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  const input = text.replace(/^\uFEFF/, '');

  for (let i = 0; i < input.length; i += 1) {
    const char = input[i];
    if (inQuotes) {
      if (char === '"' && input[i + 1] === '"') { field += '"'; i += 1; }
      else if (char === '"') inQuotes = false;
      else field += char;
    } else if (char === '"') {
      inQuotes = true;
    } else if (char === ',') {
      row.push(field); field = '';
    } else if (char === '\n') {
      row.push(field); rows.push(row); row = []; field = '';
    } else if (char !== '\r') {
      field += char;
    }
  }
  if (field.length || row.length) { row.push(field); rows.push(row); }
  const headers = (rows.shift() || []).map((h) => h.trim());
  return rows
    .filter((cells) => cells.some((cell) => cell.trim() !== ''))
    .map((cells) => Object.fromEntries(headers.map((header, index) => [header, (cells[index] || '').trim()])));
}

export interface SniffResult { mime: string | null; extension: string | null }

export function sniffMime(buffer: Buffer): SniffResult {
  if (buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return { mime: 'image/png', extension: '.png' };
  }
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { mime: 'image/jpeg', extension: '.jpg' };
  }
  if (buffer.length >= 5 && buffer.subarray(0, 5).toString('latin1') === '%PDF-') {
    return { mime: 'application/pdf', extension: '.pdf' };
  }
  return { mime: null, extension: null };
}

export function safeJsonObject(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  return value as Record<string, unknown>;
}

export function asString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

export function asNumber(value: unknown, fallback = 0): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

export function paginate(pageValue: unknown, limitValue: unknown, maxLimit = 100) {
  const page = Math.max(1, Math.floor(asNumber(pageValue, 1)));
  const limit = Math.min(maxLimit, Math.max(1, Math.floor(asNumber(limitValue, 12))));
  return { page, limit, offset: (page - 1) * limit };
}

export function round(value: number, digits = 0): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

export function monthKeys(count = 6): string[] {
  const result: string[] = [];
  const d = new Date();
  d.setUTCDate(1);
  d.setUTCHours(0, 0, 0, 0);
  for (let i = count - 1; i >= 0; i -= 1) {
    const m = new Date(d);
    m.setUTCMonth(d.getUTCMonth() - i);
    result.push(m.toISOString().slice(0, 7));
  }
  return result;
}

export function todayInTimeZone(timeZone = 'Asia/Kolkata'): string {
  // en-CA renders YYYY-MM-DD in Node's ICU implementation.
  const value = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  return value.includes('/') ? nowIso().slice(0, 10) : value;
}

export function truncate(value: string, max = 120): string {
  const text = String(value || '');
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}
