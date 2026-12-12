import type { MedTraceDb } from './db';
import type { AppConfig } from './config';
import type { AuthUser } from './types';
import { logAudit } from './services';
import { id, nowIso } from './utils';

export function getSmsStatus(cfg: AppConfig) {
  const missing: string[] = [];
  if (!cfg.twilioAccountSid) missing.push('TWILIO_ACCOUNT_SID');
  if (!cfg.twilioAuthToken) missing.push('TWILIO_AUTH_TOKEN');
  if (!cfg.twilioFromNumber) missing.push('TWILIO_FROM_NUMBER');
  return {
    provider: cfg.smsProvider,
    configured: cfg.smsConfigured,
    missing,
    honestStatus: cfg.smsConfigured ? 'Twilio credentials are present; delivery has not been verified in this environment.' : 'SMS is not configured. Test requests are recorded as NOT SENT.',
  };
}

function insertLog(db: MedTraceDb, user: AuthUser, toNumber: string, message: string, status: 'not_sent' | 'queued' | 'sent' | 'failed', provider: string, providerSid: string | null, error: string | null) {
  const logId = id('sms');
  db.prepare(`INSERT INTO sms_logs (id,user_id,to_number,message,status,provider,provider_message_sid,error,created_at) VALUES (?,?,?,?,?,?,?,?,?)`)
    .run(logId, user.id, toNumber, message, status, provider, providerSid, error, nowIso());
  return db.prepare('SELECT * FROM sms_logs WHERE id = ?').get(logId);
}

export async function sendTestSms(db: MedTraceDb, cfg: AppConfig, user: AuthUser, toNumberInput: unknown, messageInput: unknown, ip?: string) {
  const toNumber = String(toNumberInput || user.phone || '').trim();
  const message = String(messageInput || 'MedTrace reminder: this is a configuration test.').trim().slice(0, 480);
  const validNumber = /^\+?[1-9]\d{7,14}$/.test(toNumber.replace(/[\s-]/g, ''));
  const status = getSmsStatus(cfg);

  if (!status.configured || !validNumber) {
    const error = !status.configured
      ? `SMS provider is not configured (${status.missing.join(', ') || 'SMS_PROVIDER=none'}). No message was sent.`
      : 'A valid E.164 recipient number was not provided. No message was sent.';
    const log = insertLog(db, user, toNumber || '(missing)', message, 'not_sent', cfg.smsProvider, null, error);
    logAudit(db, user, 'sms.test_not_sent', 'sms_logs', String((log as Record<string, unknown>).id), { reason: error }, ip);
    return { ok: false, sent: false, status: 'not_sent', message: error, log };
  }

  try {
    const auth = Buffer.from(`${cfg.twilioAccountSid}:${cfg.twilioAuthToken}`).toString('base64');
    const body = new URLSearchParams({ To: toNumber, From: cfg.twilioFromNumber, Body: message });
    const response = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(cfg.twilioAccountSid)}/Messages.json`, {
      method: 'POST',
      headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
      signal: AbortSignal.timeout(10000),
    });
    const payload = await response.json().catch(() => ({})) as Record<string, unknown>;
    if (!response.ok) {
      const error = String(payload.message || `Twilio returned HTTP ${response.status}.`);
      const log = insertLog(db, user, toNumber, message, 'failed', 'twilio', null, error);
      logAudit(db, user, 'sms.test_failed', 'sms_logs', String((log as Record<string, unknown>).id), { error }, ip);
      return { ok: false, sent: false, status: 'failed', message: error, log };
    }
    const sid = typeof payload.sid === 'string' ? payload.sid : null;
    const log = insertLog(db, user, toNumber, message, String(payload.status || 'queued') === 'sent' ? 'sent' : 'queued', 'twilio', sid, null);
    logAudit(db, user, 'sms.test_submitted', 'sms_logs', String((log as Record<string, unknown>).id), { providerStatus: payload.status || 'queued' }, ip);
    return { ok: true, sent: false, status: 'queued', message: 'The provider accepted the request. Delivery is not confirmed by this endpoint.', log };
  } catch (error) {
    const reason = error instanceof Error ? error.message : 'Unknown provider error.';
    const log = insertLog(db, user, toNumber, message, 'failed', 'twilio', null, reason);
    logAudit(db, user, 'sms.test_failed', 'sms_logs', String((log as Record<string, unknown>).id), { reason }, ip);
    return { ok: false, sent: false, status: 'failed', message: `Provider request failed: ${reason}`, log };
  }
}
