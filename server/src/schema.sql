-- MedTrace SQLite schema — 36 tables.
-- This is a new academic prototype schema: the source repository contained no database.
-- All timestamps are ISO-8601 UTC strings. Medical data in the seed is clearly labelled
-- as demonstration data and must not be used for clinical decisions.

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('patient','caregiver','clinical_reviewer','admin')),
  language TEXT NOT NULL DEFAULT 'en' CHECK (language IN ('en','hi','mr')),
  phone TEXT,
  avatar_color TEXT DEFAULT '#A8D5A2',
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  last_login_at TEXT
);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  revoked_at TEXT,
  user_agent TEXT,
  ip TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id, expires_at);

CREATE TABLE IF NOT EXISTS password_resets (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  used_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS patients (
  id TEXT PRIMARY KEY,
  user_id TEXT UNIQUE REFERENCES users(id) ON DELETE SET NULL,
  patient_code TEXT NOT NULL UNIQUE,
  full_name TEXT NOT NULL,
  date_of_birth TEXT,
  blood_group TEXT,
  allergies TEXT DEFAULT '[]',
  conditions TEXT DEFAULT '[]',
  emergency_contact TEXT,
  notes TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','inactive','archived')),
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS caregiver_consents (
  id TEXT PRIMARY KEY,
  patient_id TEXT NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  caregiver_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','revoked','expired')),
  scope TEXT NOT NULL DEFAULT '["read"]',
  granted_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  granted_at TEXT,
  expires_at TEXT,
  revoked_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (patient_id, caregiver_user_id)
);

CREATE TABLE IF NOT EXISTS prescriptions (
  id TEXT PRIMARY KEY,
  patient_id TEXT NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  uploaded_by TEXT NOT NULL REFERENCES users(id),
  file_name TEXT NOT NULL,
  file_path TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  file_size INTEGER NOT NULL DEFAULT 0,
  prescription_date TEXT,
  doctor_name TEXT,
  notes TEXT,
  status TEXT NOT NULL DEFAULT 'processing' CHECK (status IN ('processing','verification_required','verified','rejected','screening_completed')),
  ocr_engine TEXT,
  ocr_confidence REAL,
  raw_text TEXT,
  source_type TEXT NOT NULL DEFAULT 'upload' CHECK (source_type IN ('upload','manual','seed')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  finalized_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_prescriptions_patient_date ON prescriptions(patient_id, prescription_date, created_at);

CREATE TABLE IF NOT EXISTS prescription_events (
  id TEXT PRIMARY KEY,
  prescription_id TEXT NOT NULL REFERENCES prescriptions(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL,
  from_status TEXT,
  to_status TEXT,
  details TEXT,
  actor_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS ocr_candidates (
  id TEXT PRIMARY KEY,
  prescription_id TEXT NOT NULL REFERENCES prescriptions(id) ON DELETE CASCADE,
  medicine_id TEXT REFERENCES medicines(id) ON DELETE SET NULL,
  raw_name TEXT NOT NULL,
  corrected_name TEXT,
  ingredient TEXT NOT NULL DEFAULT '',
  dosage TEXT,
  frequency TEXT,
  duration TEXT,
  confidence REAL NOT NULL DEFAULT 0,
  uncertain INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','verified','rejected')),
  rejection_reason TEXT,
  line_text TEXT,
  reviewed_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_candidates_prescription_status ON ocr_candidates(prescription_id, status);

CREATE TABLE IF NOT EXISTS medicines (
  id TEXT PRIMARY KEY,
  brand_name TEXT NOT NULL,
  generic_name TEXT NOT NULL,
  ingredients TEXT NOT NULL,
  form TEXT,
  strength TEXT,
  manufacturer TEXT,
  source_reference TEXT,
  reference_url TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  provenance TEXT NOT NULL DEFAULT 'demonstration',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (brand_name, strength)
);
CREATE INDEX IF NOT EXISTS idx_medicines_brand ON medicines(brand_name COLLATE NOCASE);
CREATE INDEX IF NOT EXISTS idx_medicines_ingredients ON medicines(ingredients COLLATE NOCASE);

CREATE TABLE IF NOT EXISTS medicine_aliases (
  id TEXT PRIMARY KEY,
  medicine_id TEXT NOT NULL REFERENCES medicines(id) ON DELETE CASCADE,
  alias TEXT NOT NULL COLLATE NOCASE,
  alias_type TEXT NOT NULL DEFAULT 'brand',
  normalized_ingredients TEXT NOT NULL,
  confidence REAL NOT NULL DEFAULT 0.9,
  source TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (alias, medicine_id)
);
CREATE INDEX IF NOT EXISTS idx_aliases_alias ON medicine_aliases(alias COLLATE NOCASE);

CREATE TABLE IF NOT EXISTS medicine_sources (
  id TEXT PRIMARY KEY,
  medicine_id TEXT NOT NULL REFERENCES medicines(id) ON DELETE CASCADE,
  source_name TEXT NOT NULL,
  source_type TEXT NOT NULL,
  reference_url TEXT,
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS patient_medicines (
  id TEXT PRIMARY KEY,
  patient_id TEXT NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  prescription_id TEXT NOT NULL REFERENCES prescriptions(id) ON DELETE CASCADE,
  candidate_id TEXT UNIQUE REFERENCES ocr_candidates(id) ON DELETE SET NULL,
  medicine_id TEXT REFERENCES medicines(id) ON DELETE SET NULL,
  brand_name TEXT NOT NULL,
  ingredients TEXT NOT NULL,
  dosage TEXT,
  frequency TEXT,
  status TEXT NOT NULL DEFAULT 'verified' CHECK (status IN ('verified','historical')),
  start_date TEXT,
  end_date TEXT,
  verified_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  verified_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_patient_medicines_patient_status ON patient_medicines(patient_id, status, created_at);

CREATE TABLE IF NOT EXISTS interaction_rules (
  id TEXT PRIMARY KEY,
  ingredient_a TEXT NOT NULL,
  ingredient_b TEXT NOT NULL,
  pair_key TEXT NOT NULL UNIQUE,
  severity TEXT NOT NULL CHECK (severity IN ('high','moderate','caution','review')),
  description TEXT NOT NULL,
  evidence_source TEXT NOT NULL,
  reference_url TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','retired')),
  version INTEGER NOT NULL DEFAULT 1,
  approved_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  approved_at TEXT,
  clinical_approval_note TEXT NOT NULL DEFAULT 'Prototype-only local approval; not clinically validated.',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS rule_candidates (
  id TEXT PRIMARY KEY,
  ingredient_a TEXT NOT NULL,
  ingredient_b TEXT NOT NULL,
  proposed_severity TEXT NOT NULL,
  rationale TEXT NOT NULL,
  evidence_source TEXT,
  reference_url TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  submitted_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  reviewed_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  review_note TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  reviewed_at TEXT
);

CREATE TABLE IF NOT EXISTS rule_versions (
  id TEXT PRIMARY KEY,
  rule_id TEXT NOT NULL REFERENCES interaction_rules(id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  change_summary TEXT NOT NULL,
  snapshot_json TEXT NOT NULL,
  changed_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS interaction_pairs (
  id TEXT PRIMARY KEY,
  drug_a TEXT NOT NULL,
  drug_b TEXT NOT NULL,
  pair_key TEXT NOT NULL,
  severity TEXT NOT NULL DEFAULT 'review',
  description TEXT NOT NULL,
  source TEXT NOT NULL,
  dataset_version TEXT NOT NULL DEFAULT 'demo-subset-v1',
  reference_url TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (pair_key, dataset_version)
);
CREATE INDEX IF NOT EXISTS idx_interaction_pairs_key ON interaction_pairs(pair_key);

CREATE TABLE IF NOT EXISTS screening_runs (
  id TEXT PRIMARY KEY,
  patient_id TEXT NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  requested_by TEXT NOT NULL REFERENCES users(id),
  tier TEXT NOT NULL CHECK (tier IN ('tier1','tier2','both')),
  context TEXT NOT NULL DEFAULT 'manual',
  status TEXT NOT NULL DEFAULT 'completed' CHECK (status IN ('running','completed','failed')),
  regimen_snapshot TEXT NOT NULL DEFAULT '[]',
  summary TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  completed_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_screening_runs_patient ON screening_runs(patient_id, created_at);

CREATE TABLE IF NOT EXISTS screening_run_medicines (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL REFERENCES screening_runs(id) ON DELETE CASCADE,
  patient_medicine_id TEXT NOT NULL,
  brand_name TEXT NOT NULL,
  ingredients TEXT NOT NULL,
  dosage TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS screening_findings (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL REFERENCES screening_runs(id) ON DELETE CASCADE,
  medicine_a TEXT NOT NULL,
  medicine_b TEXT NOT NULL,
  ingredient_a TEXT NOT NULL,
  ingredient_b TEXT NOT NULL,
  severity TEXT NOT NULL,
  description TEXT NOT NULL,
  tier TEXT NOT NULL CHECK (tier IN ('tier1','tier2')),
  evidence_source TEXT NOT NULL,
  reference_url TEXT,
  source_record_id TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_findings_run_tier ON screening_findings(run_id, tier, severity);

CREATE TABLE IF NOT EXISTS reconciliation_runs (
  id TEXT PRIMARY KEY,
  patient_id TEXT NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  prescription_ids TEXT NOT NULL DEFAULT '[]',
  older_prescription_id TEXT,
  newer_prescription_id TEXT,
  summary TEXT NOT NULL DEFAULT '{}',
  warning TEXT NOT NULL DEFAULT 'Omitted medicines require explicit human review. This tool does not discontinue therapy.',
  status TEXT NOT NULL DEFAULT 'completed',
  screening_run_id TEXT REFERENCES screening_runs(id) ON DELETE SET NULL,
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS reconciliation_findings (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL REFERENCES reconciliation_runs(id) ON DELETE CASCADE,
  finding_type TEXT NOT NULL CHECK (finding_type IN ('duplicate_ingredient','newly_added','continuing','omitted','overlapping')),
  ingredient TEXT NOT NULL,
  medicine_a TEXT,
  medicine_b TEXT,
  description TEXT NOT NULL,
  requires_human_review INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS digital_twin_snapshots (
  id TEXT PRIMARY KEY,
  patient_id TEXT NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  reason TEXT NOT NULL,
  snapshot_json TEXT NOT NULL,
  checksum TEXT NOT NULL,
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (patient_id, version)
);
CREATE TRIGGER IF NOT EXISTS digital_twin_snapshots_no_update
BEFORE UPDATE ON digital_twin_snapshots
BEGIN SELECT RAISE(ABORT, 'Digital Twin snapshots are immutable'); END;
CREATE TRIGGER IF NOT EXISTS digital_twin_snapshots_no_delete
BEFORE DELETE ON digital_twin_snapshots
BEGIN SELECT RAISE(ABORT, 'Digital Twin snapshots are immutable'); END;

CREATE TABLE IF NOT EXISTS symptoms (
  id TEXT PRIMARY KEY,
  patient_id TEXT NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  symptom TEXT NOT NULL,
  severity TEXT NOT NULL CHECK (severity IN ('mild','moderate','severe')),
  notes TEXT,
  logged_at TEXT NOT NULL,
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_symptoms_patient_date ON symptoms(patient_id, logged_at);

CREATE TABLE IF NOT EXISTS symptom_medicine_links (
  id TEXT PRIMARY KEY,
  symptom_id TEXT NOT NULL REFERENCES symptoms(id) ON DELETE CASCADE,
  patient_medicine_id TEXT NOT NULL REFERENCES patient_medicines(id) ON DELETE CASCADE,
  relationship TEXT NOT NULL DEFAULT 'temporal_association_only',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS schedules (
  id TEXT PRIMARY KEY,
  patient_id TEXT NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  patient_medicine_id TEXT REFERENCES patient_medicines(id) ON DELETE SET NULL,
  medicine_name TEXT NOT NULL,
  dosage TEXT,
  time_of_day TEXT NOT NULL,
  instructions TEXT,
  timezone TEXT NOT NULL DEFAULT 'Asia/Kolkata',
  active INTEGER NOT NULL DEFAULT 1,
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS dose_logs (
  id TEXT PRIMARY KEY,
  schedule_id TEXT NOT NULL REFERENCES schedules(id) ON DELETE CASCADE,
  patient_id TEXT NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  scheduled_for TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','taken','missed')),
  logged_at TEXT,
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (schedule_id, scheduled_for)
);
CREATE INDEX IF NOT EXISTS idx_dose_logs_patient_date ON dose_logs(patient_id, scheduled_for);

CREATE TABLE IF NOT EXISTS notifications (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  patient_id TEXT REFERENCES patients(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  type TEXT NOT NULL DEFAULT 'info',
  severity TEXT NOT NULL DEFAULT 'info' CHECK (severity IN ('info','success','warning','high')),
  action_url TEXT,
  read_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_notifications_user_read ON notifications(user_id, read_at, created_at);

CREATE TABLE IF NOT EXISTS notification_preferences (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  in_app_enabled INTEGER NOT NULL DEFAULT 1,
  sms_enabled INTEGER NOT NULL DEFAULT 0,
  language TEXT NOT NULL DEFAULT 'en' CHECK (language IN ('en','hi','mr')),
  reminder_lead_minutes INTEGER NOT NULL DEFAULT 30,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS notification_templates (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL,
  language TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (code, language)
);

CREATE TABLE IF NOT EXISTS sms_logs (
  id TEXT PRIMARY KEY,
  user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  to_number TEXT NOT NULL,
  message TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('not_sent','queued','sent','failed')),
  provider TEXT NOT NULL DEFAULT 'none',
  provider_message_sid TEXT,
  error TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS chat_conversations (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  patient_id TEXT REFERENCES patients(id) ON DELETE CASCADE,
  language TEXT NOT NULL DEFAULT 'en',
  title TEXT NOT NULL DEFAULT 'Medication education',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS chat_messages (
  id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL REFERENCES chat_conversations(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('user','assistant','system')),
  content TEXT NOT NULL,
  language TEXT NOT NULL DEFAULT 'en',
  safety_flags TEXT NOT NULL DEFAULT '[]',
  sources TEXT NOT NULL DEFAULT '[]',
  tool_name TEXT,
  pipeline TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_chat_messages_conversation ON chat_messages(conversation_id, created_at);

CREATE TABLE IF NOT EXISTS evidence_sources (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  tier TEXT NOT NULL CHECK (tier IN ('tier1','tier2','catalogue','external')),
  source_type TEXT NOT NULL,
  description TEXT NOT NULL,
  reference_url TEXT,
  dataset_version TEXT,
  provenance TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id TEXT PRIMARY KEY,
  actor_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  actor_role TEXT,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT,
  details TEXT,
  ip TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON audit_logs(created_at, actor_id);

CREATE TABLE IF NOT EXISTS reports (
  id TEXT PRIMARY KEY,
  patient_id TEXT REFERENCES patients(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  report_type TEXT NOT NULL,
  format TEXT NOT NULL CHECK (format IN ('csv','pdf')),
  filters_json TEXT NOT NULL DEFAULT '{}',
  row_count INTEGER NOT NULL DEFAULT 0,
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS integration_status (
  service TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  status TEXT NOT NULL,
  detail TEXT NOT NULL,
  configured INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
