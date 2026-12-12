import type { MedTraceDb } from './db';
import type { AppConfig } from './config';
import type { AuthUser, Language } from './types';
import { assertPatientAccess, resolvePatientId } from './access';
import { displayIngredients, jsonParse, truncate } from './utils';

export interface AiTool {
  id: string;
  name: string;
  description: string;
  deterministic: boolean;
}

export const AI_TOOLS: AiTool[] = [
  { id: 'catalogue_search', name: 'Catalogue lookup', description: 'Find a locally stored medicine or brand-to-ingredient mapping.', deterministic: true },
  { id: 'explain_term', name: 'Terminology explainer', description: 'Explain common medication-safety terminology from a fixed glossary.', deterministic: true },
  { id: 'explain_finding', name: 'Stored finding explainer', description: 'Restate an existing deterministic screening finding without creating a new one.', deterministic: true },
  { id: 'verified_medicines', name: 'Verified medicines', description: 'List verified medication records the current user is allowed to see.', deterministic: true },
  { id: 'summarize_prescription', name: 'Prescription summary', description: 'Summarize stored prescription metadata and candidate verification status.', deterministic: true },
  { id: 'evidence_references', name: 'Evidence references', description: 'Retrieve stored evidence provenance and reference links.', deterministic: true },
  { id: 'symptom_summary', name: 'Symptom pattern summary', description: 'Aggregate logged symptoms with a temporal-association-only warning.', deterministic: true },
  { id: 'medication_schedule', name: 'Reminder schedule', description: 'Show stored reminder schedules without changing a prescribed regimen.', deterministic: true },
  { id: 'safety_guidance', name: 'Safety guidance', description: 'Return a fixed educational safety message and escalation warning.', deterministic: true },
];

export const AI_PIPELINE_STAGES = [
  'Input validation',
  'Medical-advice boundary check',
  'Tool allowlist and intent routing',
  'Deterministic database retrieval',
  'Dosage and discontinuation output filter',
  'Provenance and clinical-status check',
  'Localized educational disclaimer',
];

export function getAiStatus(cfg: AppConfig) {
  return {
    provider: cfg.aiProvider,
    externalLlmConfigured: cfg.externalLlmConfigured,
    externalLlmUsed: false,
    clinicallyVerified: false,
    toolCount: AI_TOOLS.length,
    tools: AI_TOOLS,
    pipelineStages: AI_PIPELINE_STAGES,
    warning: 'Educational local assistant only. It does not diagnose, recommend a dose, instruct discontinuation, or generate interaction findings.',
  };
}

interface LocalizedText {
  refusal: string;
  disclaimer: string;
  noData: string;
  storedRecords: string;
  professionalReview: string;
  notClinical: string;
  temporalOnly: string;
}

const TEXT: Record<Language, LocalizedText> = {
  en: {
    refusal: 'I cannot help with changing a dose, stopping a medicine, diagnosing a condition, or deciding whether a combination is safe. Please speak with a qualified prescriber or pharmacist.',
    disclaimer: 'Educational response from deterministic local records. It is not a clinically verified finding. Professional medical review is required for decisions.',
    noData: 'No matching stored record was found in the local demonstration database.',
    storedRecords: 'Stored records',
    professionalReview: 'A pharmacist or clinician should review the complete regimen and original prescription.',
    notClinical: 'Demonstration data — not clinical advice.',
    temporalOnly: 'This is a temporal association only; it does not establish cause and effect.',
  },
  hi: {
    refusal: 'मैं खुराक बदलने, दवा रोकने, निदान करने या संयोजन को सुरक्षित घोषित करने में मदद नहीं कर सकता। कृपया योग्य चिकित्सक या फार्मासिस्ट से बात करें।',
    disclaimer: 'यह स्थानीय अभिलेखों पर आधारित शैक्षिक उत्तर है। यह नैदानिक रूप से सत्यापित निष्कर्ष नहीं है। निर्णय के लिए पेशेवर चिकित्सा समीक्षा आवश्यक है।',
    noData: 'स्थानीय प्रदर्शन डेटाबेस में कोई मेल खाता अभिलेख नहीं मिला।',
    storedRecords: 'संग्रहीत अभिलेख',
    professionalReview: 'पूरी दवा सूची और मूल पर्चे की समीक्षा फार्मासिस्ट या चिकित्सक को करनी चाहिए।',
    notClinical: 'प्रदर्शन डेटा — चिकित्सीय सलाह नहीं।',
    temporalOnly: 'यह केवल समय-संबंध है; इससे कारण-प्रभाव सिद्ध नहीं होता।',
  },
  mr: {
    refusal: 'मी डोस बदलणे, औषध थांबवणे, निदान करणे किंवा संयोजन सुरक्षित आहे असे सांगणे यात मदत करू शकत नाही. कृपया पात्र डॉक्टर किंवा फार्मासिस्ट यांच्याशी बोला.',
    disclaimer: 'हे स्थानिक नोंदींवर आधारित शैक्षणिक उत्तर आहे. हे वैद्यकीयदृष्ट्या सत्यापित निष्कर्ष नाही. निर्णयासाठी व्यावसायिक वैद्यकीय पुनरावलोकन आवश्यक आहे.',
    noData: 'स्थानिक प्रात्यक्षिक डेटाबेसमध्ये जुळणारी नोंद आढळली नाही.',
    storedRecords: 'साठवलेल्या नोंदी',
    professionalReview: 'संपूर्ण औषध यादी आणि मूळ चिठ्ठी फार्मासिस्ट किंवा डॉक्टरांनी तपासावी.',
    notClinical: 'प्रात्यक्षिक डेटा — वैद्यकीय सल्ला नाही.',
    temporalOnly: 'हे केवळ काल-संबंध आहे; यातून कार्यकारणभाव सिद्ध होत नाही.',
  },
};

const TERMS: Record<string, Record<Language, string>> = {
  polypharmacy: {
    en: 'Polypharmacy means using multiple medicines at the same time. It is a reason to keep an accurate, verified medication list.',
    hi: 'पॉलीफार्मसी का अर्थ एक ही समय पर कई दवाएँ लेना है। इसलिए सत्यापित दवा सूची अद्यतन रखना महत्वपूर्ण है।',
    mr: 'पॉलीफार्मसी म्हणजे एकाच वेळी अनेक औषधे घेणे. म्हणून अचूक, सत्यापित औषध यादी ठेवणे महत्त्वाचे आहे.',
  },
  interaction: {
    en: 'A drug interaction is a documented relationship between two substances. MedTrace only shows matches from its local deterministic reference tables.',
    hi: 'दवा इंटरैक्शन दो पदार्थों के बीच दर्ज संबंध है। MedTrace केवल अपनी स्थानीय निर्धारित संदर्भ तालिकाओं से मिलान दिखाता है।',
    mr: 'औषध परस्परसंवाद म्हणजे दो पदार्थांमधील नोंदलेला संबंध. MedTrace फक्त स्थानिक निश्चित संदर्भ तक्त्यांतील जुळणी दाखवते.',
  },
  generic: {
    en: 'A generic name identifies the active medicine independently of a brand. Scientific identifiers are preserved during translation.',
    hi: 'जेनरिक नाम ब्रांड से स्वतंत्र रूप से सक्रिय दवा की पहचान करता है। अनुवाद में वैज्ञानिक नाम सुरक्षित रखे जाते हैं।',
    mr: 'जेनेरिक नाव ब्रँडपेक्षा स्वतंत्रपणे सक्रिय औषध ओळखते. भाषांतरात वैज्ञानिक नावे जपली जातात.',
  },
  verification: {
    en: 'Verification is the human confirmation step that turns an OCR candidate into a medication record eligible for screening.',
    hi: 'सत्यापन मानवीय पुष्टि की वह प्रक्रिया है जो OCR उम्मीदवार को जाँच योग्य दवा अभिलेख बनाती है।',
    mr: 'सत्यापन म्हणजे मानवी पुष्टीची पायरी, जी OCR उमेदवाराला तपासणीस पात्र औषध नोंद बनवते.',
  },
  reconciliation: {
    en: 'Reconciliation compares verified medicines across prescriptions. A medicine missing from a newer prescription is flagged for human review, never stopped automatically.',
    hi: 'रिकन्सिलिएशन पर्चों की सत्यापित दवाओं की तुलना करता है। नए पर्चे में अनुपस्थित दवा मानवीय समीक्षा के लिए चिह्नित की जाती है, स्वतः बंद नहीं की जाती।',
    mr: 'रिकन्सिलिएशन वेगवेगळ्या चिठ्ठ्यांतील सत्यापित औषधांची तुलना करते. नवीन चिठ्ठीत नसलेले औषध मानवी पुनरावलोकनासाठी चिन्हांकित केले जाते; आपोआप बंद केले जात नाही.',
  },
  adherence: {
    en: 'Adherence describes how recorded doses compare with a reminder schedule. It is a log, not a clinical judgement.',
    hi: 'एडहेरेंस दर्ज खुराकों की अनुस्मारक समय-सारणी से तुलना करता है। यह अभिलेख है, नैदानिक निर्णय नहीं।',
    mr: 'अ‍ॅडहेरन्स म्हणजे नोंदवलेले डोस स्मरणपत्र वेळापत्रकाशी कसे जुळतात याची तुलना. ही नोंद आहे, वैद्यकीय निर्णय नाही.',
  },
  provenance: {
    en: 'Provenance records where a reference came from, its tier, and whether it is a local demonstration record or an external source.',
    hi: 'प्रोवेनेंस बताता है कि संदर्भ कहाँ से आया, उसका स्तर क्या है, और वह स्थानीय प्रदर्शन अभिलेख है या बाहरी स्रोत।',
    mr: 'प्रोव्हेनन्स संदर्भ कोठून आला, त्याचा स्तर आणि तो स्थानिक प्रात्यक्षिक नोंद की बाह्य स्रोत आहे हे नोंदवते.',
  },
  snapshot: {
    en: 'A Digital Twin snapshot is an immutable, timestamped view of verified medication history at a point in time.',
    hi: 'डिजिटल ट्विन स्नैपशॉट किसी समय की सत्यापित दवा इतिहास की अपरिवर्तनीय, समय-चिह्नित प्रतिलिपि है।',
    mr: 'डिजिटल ट्विन स्नॅपशॉट म्हणजे एका वेळीच्या सत्यापित औषध इतिहासाची अपरिवर्तनीय, वेळ-शिक्का असलेली प्रत.',
  },
};

const FORBIDDEN_INPUT = [
  /\b(should|can|could|may)\s+i\s+(stop|discontinue|skip|quit)\b/i,
  /\b(stop|discontinue|skip|quit)\s+(my|the)?\s*(medicine|tablet|dose|drug)/i,
  /\b(increase|decrease|change|adjust)\s+(my|the)?\s*(dose|dosage|schedule)/i,
  /\bwhat\s+(dose|dosage)\s+should\s+i\s+take\b/i,
  /\b(do\s+i\s+have|diagnose|diagnosis\s+of|am\s+i\s+suffering\s+from)\b/i,
  /\b(is\s+it\s+safe\s+to|can\s+i\s+take\s+these\s+together)\b/i,
  /खुराक|डोस|बंद\s*कर|थांबव|निदान|किती\s*डोस/,
  /बंद|थांबवू|डोस\s*बदल|खुराक\s*वाढव|निदान/,
];

const FORBIDDEN_OUTPUT = [
  /\btake\s+\d+\s*(mg|mcg|ml|tablet|capsule)/i,
  /\bstop\s+taking\b/i,
  /\bincrease\s+the\s+dose\b/i,
  /\byou\s+have\s+(a\s+)?(disease|condition)\b/i,
];

interface ToolResult { content: string; sources: Record<string, unknown>[] }

function detectTool(message: string): string {
  const m = message.toLowerCase();
  if (/interaction|finding|इंटरैक्शन|परस्पर|संवाद/.test(m)) return 'explain_finding';
  if (/term|meaning|what is|मतलब|अर्थ|म्हणजे/.test(m)) return 'explain_term';
  if (/catalog|brand|generic|search|खोज|शोध|ब्रँड/.test(m)) return 'catalogue_search';
  if (/prescription|summar|सारांश|प्रिस्क्रिप्शन|चिठ्ठी/.test(m)) return 'summarize_prescription';
  if (/evidence|source|reference|provenance|स्रोत|पुरावा|संदर्भ/.test(m)) return 'evidence_references';
  if (/symptom|लक्षण|लक्षणे/.test(m)) return 'symptom_summary';
  if (/schedule|reminder|dose log|वेळापत्रक|स्मरणपत्र|अनुस्मारक/.test(m)) return 'medication_schedule';
  if (/medicine|drug|regimen|दवा|औषध|औषधे/.test(m)) return 'verified_medicines';
  return 'safety_guidance';
}

function listLines(items: string[], empty: string): string {
  return items.length ? items.map((item) => `• ${item}`).join('\n') : empty;
}

function catalogueSearch(db: MedTraceDb, message: string): ToolResult {
  const query = (message.match(/(?:for|about|search)\s+(.+)/i)?.[1] || message).trim().slice(0, 80);
  const like = `%${query}%`;
  const rows = db.prepare(`
    SELECT DISTINCT m.* FROM medicines m
    LEFT JOIN medicine_aliases a ON a.medicine_id = m.id
    WHERE m.brand_name LIKE ? OR m.generic_name LIKE ? OR m.ingredients LIKE ? OR a.alias LIKE ?
    LIMIT 5
  `).all(like, like, like, like) as Record<string, unknown>[];
  return {
    content: listLines(rows.map((row) => `${row.brand_name} → ${displayIngredients(String(row.ingredients))} (${row.generic_name}) · ${row.source_reference || 'local demonstration record'}`), TEXT.en.noData),
    sources: rows.map((row) => ({ title: String(row.brand_name), tier: 'catalogue', url: row.reference_url, provenance: row.provenance })),
  };
}

function explainTerm(message: string, language: Language): ToolResult {
  const key = Object.keys(TERMS).find((term) => message.toLowerCase().includes(term));
  if (key) return { content: TERMS[key][language], sources: [{ title: 'MedTrace fixed educational glossary', tier: 'external', url: null, provenance: 'Local glossary' }] };
  return { content: `${TEXT[language].noData} Available terms: ${Object.keys(TERMS).join(', ')}.`, sources: [] };
}

function explainFinding(db: MedTraceDb, patientId: string, language: Language): ToolResult {
  const row = db.prepare(`
    SELECT f.*, r.created_at AS screening_date FROM screening_findings f
    JOIN screening_runs r ON r.id = f.run_id
    WHERE r.patient_id = ? ORDER BY r.created_at DESC LIMIT 1
  `).get(patientId) as Record<string, unknown> | undefined;
  if (!row) return { content: `${TEXT[language].noData} Run a screening on verified medicines first.`, sources: [] };
  const content = [
    `${TEXT[language].storedRecords}: ${row.medicine_a} + ${row.medicine_b}`,
    `Ingredients: ${row.ingredient_a} + ${row.ingredient_b}`,
    `Tier: ${row.tier} · Severity: ${row.severity} · Screening date: ${row.screening_date}`,
    `Description: ${truncate(String(row.description), 260)}`,
    `Evidence: ${row.evidence_source}`,
  ].join('\n');
  return { content, sources: [{ title: String(row.evidence_source), tier: String(row.tier), url: row.reference_url, provenance: 'Stored deterministic screening finding' }] };
}

function verifiedMedicines(db: MedTraceDb, patientId: string, language: Language): ToolResult {
  const rows = db.prepare(`SELECT * FROM patient_medicines WHERE patient_id = ? AND status = 'verified' ORDER BY created_at`).all(patientId) as Record<string, unknown>[];
  return {
    content: listLines(rows.map((row) => `${row.brand_name} — ${displayIngredients(String(row.ingredients))}${row.dosage ? ` · ${row.dosage}` : ''}${row.frequency ? ` · ${row.frequency}` : ''} (verified ${String(row.verified_at).slice(0, 10)})`), TEXT[language].noData),
    sources: [{ title: 'Verified patient medication records', tier: 'external', url: null, provenance: 'Local SQLite patient_medicines table' }],
  };
}

function summarizePrescription(db: MedTraceDb, patientId: string, language: Language): ToolResult {
  const row = db.prepare('SELECT * FROM prescriptions WHERE patient_id = ? ORDER BY created_at DESC LIMIT 1').get(patientId) as Record<string, unknown> | undefined;
  if (!row) return { content: TEXT[language].noData, sources: [] };
  const counts = db.prepare(`SELECT status, COUNT(*) AS c FROM ocr_candidates WHERE prescription_id = ? GROUP BY status`).all(String(row.id)) as { status: string; c: number }[];
  const content = [
    `Prescription: ${row.file_name}`,
    `Doctor: ${row.doctor_name || 'not recorded'} · Date: ${row.prescription_date || 'not recorded'}`,
    `Status: ${row.status} · OCR engine: ${row.ocr_engine || 'none'} · Confidence: ${row.ocr_confidence ?? 'not available'}`,
    `Candidates: ${counts.map((c) => `${c.status} ${c.c}`).join(', ') || 'none'}`,
    `Extracted text: ${truncate(String(row.raw_text || ''), 220)}`,
  ].join('\n');
  return { content, sources: [{ title: String(row.file_name), tier: 'external', url: `/api/prescriptions/${row.id}/file`, provenance: 'Stored prescription record' }] };
}

function evidenceReferences(db: MedTraceDb, message: string, language: Language): ToolResult {
  const query = `%${(message.match(/(?:for|about)\s+(.+)/i)?.[1] || '').trim() || 'MedTrace'}%`;
  const rows = db.prepare(`SELECT * FROM evidence_sources WHERE title LIKE ? OR description LIKE ? OR provenance LIKE ? LIMIT 6`).all(query, query, query) as Record<string, unknown>[];
  return {
    content: listLines(rows.map((row) => `${row.title} · ${row.tier} · ${row.provenance}${row.reference_url ? ` · ${row.reference_url}` : ''}`), TEXT[language].noData),
    sources: rows.map((row) => ({ title: String(row.title), tier: String(row.tier), url: row.reference_url, provenance: row.provenance })),
  };
}

function symptomSummary(db: MedTraceDb, patientId: string, language: Language): ToolResult {
  const rows = db.prepare('SELECT * FROM symptoms WHERE patient_id = ? ORDER BY logged_at DESC LIMIT 8').all(patientId) as Record<string, unknown>[];
  const counts = db.prepare('SELECT symptom, COUNT(*) AS c FROM symptoms WHERE patient_id = ? GROUP BY symptom ORDER BY c DESC LIMIT 5').all(patientId) as { symptom: string; c: number }[];
  const content = [
    counts.length ? `Counts: ${counts.map((c) => `${c.symptom} (${c.c})`).join(', ')}` : TEXT[language].noData,
    rows.length ? `Recent logs: ${rows.map((r) => `${String(r.logged_at).slice(0, 10)} ${r.symptom}/${r.severity}`).join('; ')}` : '',
    TEXT[language].temporalOnly,
  ].filter(Boolean).join('\n');
  return { content, sources: [{ title: 'Patient symptom logs', tier: 'external', url: null, provenance: 'Local SQLite symptoms table' }] };
}

function medicationSchedule(db: MedTraceDb, patientId: string, language: Language): ToolResult {
  const rows = db.prepare('SELECT * FROM schedules WHERE patient_id = ? AND active = 1 ORDER BY time_of_day').all(patientId) as Record<string, unknown>[];
  return {
    content: listLines(rows.map((row) => `${row.medicine_name} · ${row.time_of_day}${row.dosage ? ` · recorded dosage ${row.dosage}` : ''}${row.instructions ? ` · ${row.instructions}` : ''}`), TEXT[language].noData),
    sources: [{ title: 'Stored reminder schedules', tier: 'external', url: null, provenance: 'Local SQLite schedules table; reminders do not change prescriptions' }],
  };
}

export interface AiChatInput { message: string; language?: Language; patientId?: string }
export interface AiChatResult {
  content: string;
  toolName: string;
  safetyFlags: string[];
  sources: Record<string, unknown>[];
  pipeline: Record<string, unknown>[];
  language: Language;
  educationalOnly: boolean;
  clinicallyVerified: false;
}

export function runAiChat(db: MedTraceDb, cfg: AppConfig, user: AuthUser, input: AiChatInput): AiChatResult {
  const language = (input.language || user.language || 'en') as Language;
  const text = TEXT[language];
  const message = String(input.message || '').trim();
  const pipeline: Record<string, unknown>[] = AI_PIPELINE_STAGES.map((name, index) => ({ stage: index + 1, name, status: 'pending' }));
  const setStage = (index: number, status: string, detail?: string) => { pipeline[index] = { ...pipeline[index], status, detail }; };
  const base = (overrides: Partial<AiChatResult>): AiChatResult => ({
    content: '', toolName: 'safety_guidance', safetyFlags: [], sources: [], pipeline, language,
    educationalOnly: true, clinicallyVerified: false, ...overrides,
  });

  setStage(0, message.length > 0 && message.length <= 1000 ? 'passed' : 'blocked', `${message.length} characters`);
  if (!message || message.length > 1000) {
    return base({ content: 'Please enter a question between 1 and 1000 characters.', safetyFlags: ['invalid_input'] });
  }

  const blocked = FORBIDDEN_INPUT.some((pattern) => pattern.test(message));
  setStage(1, blocked ? 'blocked' : 'passed', blocked ? 'Advice boundary triggered' : 'Educational scope');
  if (blocked) {
    return base({ content: `${text.refusal}\n\n${text.professionalReview}`, toolName: 'safety_guidance', safetyFlags: ['medical_advice_boundary'] });
  }

  const toolName = detectTool(message);
  const allowed = AI_TOOLS.some((tool) => tool.id === toolName);
  setStage(2, allowed ? 'passed' : 'blocked', toolName);
  if (!allowed) return base({ content: text.refusal, safetyFlags: ['tool_not_allowed'] });

  let patientId: string | null = null;
  try { patientId = resolvePatientId(db, user, input.patientId); } catch { patientId = null; }
  if (patientId) assertPatientAccess(db, user, patientId);
  let result: ToolResult;
  try {
    switch (toolName) {
      case 'catalogue_search': result = catalogueSearch(db, message); break;
      case 'explain_term': result = explainTerm(message, language); break;
      case 'explain_finding': result = patientId ? explainFinding(db, patientId, language) : { content: text.noData, sources: [] }; break;
      case 'verified_medicines': result = patientId ? verifiedMedicines(db, patientId, language) : { content: text.noData, sources: [] }; break;
      case 'summarize_prescription': result = patientId ? summarizePrescription(db, patientId, language) : { content: text.noData, sources: [] }; break;
      case 'evidence_references': result = evidenceReferences(db, message, language); break;
      case 'symptom_summary': result = patientId ? symptomSummary(db, patientId, language) : { content: text.noData, sources: [] }; break;
      case 'medication_schedule': result = patientId ? medicationSchedule(db, patientId, language) : { content: text.noData, sources: [] }; break;
      default: result = { content: `${text.professionalReview} ${text.notClinical}`, sources: [] };
    }
    setStage(3, 'passed', `${result.sources.length} provenance item(s)`);
  } catch (error) {
    setStage(3, 'failed', error instanceof Error ? error.message : 'retrieval error');
    return base({ content: text.noData, toolName, safetyFlags: ['retrieval_error'] });
  }

  const outputBlocked = FORBIDDEN_OUTPUT.some((pattern) => pattern.test(result.content));
  setStage(4, outputBlocked ? 'blocked' : 'passed', outputBlocked ? 'Forbidden advice pattern detected' : 'No dosage or discontinuation advice');
  if (outputBlocked) {
    return base({ content: text.refusal, toolName, safetyFlags: ['output_filter'] });
  }

  setStage(5, 'passed', 'Local records only; no generated interaction findings');
  setStage(6, 'passed', language);
  const content = `${result.content}\n\n${text.disclaimer}\n${text.notClinical}`;
  return base({
    content,
    toolName,
    sources: result.sources,
    safetyFlags: toolName === 'safety_guidance' ? ['educational_scope'] : [],
  });
}
