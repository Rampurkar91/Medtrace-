import fs from 'node:fs';
import { createRequire } from 'node:module';
import { createWorker } from 'tesseract.js';
import type { MedTraceDb } from './db';
import type { AppConfig } from './config';
import { escapeRegExp, id, nowIso } from './utils';

const require = createRequire(import.meta.url);
const pdfParse = require('pdf-parse');

export interface OcrExtraction {
  text: string;
  confidence: number;
  engine: string;
  warning: string | null;
  needsManualEntry: boolean;
}

export interface ParsedCandidate {
  id: string;
  prescription_id?: string;
  medicine_id: string | null;
  raw_name: string;
  corrected_name: string | null;
  ingredient: string;
  dosage: string | null;
  frequency: string | null;
  duration: string | null;
  confidence: number;
  uncertain: number;
  line_text: string;
}

export function getOcrStatus(cfg: AppConfig) {
  const languageDataPresent = fs.existsSync(cfg.ocrLangPath);
  return {
    engine: cfg.ocrEngine,
    configured: cfg.ocrEngine === 'tesseract' && languageDataPresent,
    languages: [cfg.ocrLang],
    languageDataPresent,
    imageFormats: ['image/jpeg', 'image/png'],
    pdfTextLayer: true,
    pdfRasterOcr: false,
    externalService: false,
    note: cfg.ocrEngine === 'tesseract'
      ? 'Local Tesseract.js OCR for JPG/PNG. PDF files use an embedded text layer only; scanned PDFs require manual text entry. OCR output is never verified automatically.'
      : 'Automatic OCR is disabled. Use manual text entry; every candidate still requires human verification.',
  };
}

async function recognizeImage(buffer: Buffer, cfg: AppConfig): Promise<OcrExtraction> {
  if (!fs.existsSync(cfg.ocrLangPath)) {
    return { text: '', confidence: 0, engine: 'tesseract-unavailable', warning: 'Local OCR language data is missing.', needsManualEntry: true };
  }
  let worker: Awaited<ReturnType<typeof createWorker>> | null = null;
  try {
    worker = await createWorker(cfg.ocrLang, 1, { langPath: cfg.ocrLangPath, gzip: true });
    const result = await worker.recognize(buffer);
    const text = String(result.data.text || '').trim();
    const confidence = Math.round(Number(result.data.confidence || 0));
    return {
      text,
      confidence,
      engine: 'tesseract.js-local',
      warning: text ? null : 'No text was detected in this image. Add medicine candidates manually.',
      needsManualEntry: !text,
    };
  } catch (error) {
    return {
      text: '',
      confidence: 0,
      engine: 'tesseract-failed',
      warning: `Automatic OCR could not be completed: ${error instanceof Error ? error.message : 'unknown error'}`,
      needsManualEntry: true,
    };
  } finally {
    if (worker) await worker.terminate();
  }
}

async function extractPdfText(buffer: Buffer): Promise<OcrExtraction> {
  try {
    const result = await pdfParse(buffer);
    const text = String(result.text || '').trim();
    return {
      text,
      confidence: text ? 100 : 0,
      engine: 'pdf-parse-text-layer',
      warning: text ? null : 'This PDF has no extractable text layer. Scanned PDF OCR is not configured; add medicine candidates manually.',
      needsManualEntry: !text,
    };
  } catch (error) {
    return {
      text: '',
      confidence: 0,
      engine: 'pdf-parse-failed',
      warning: `PDF text extraction failed: ${error instanceof Error ? error.message : 'unknown error'}`,
      needsManualEntry: true,
    };
  }
}

export async function extractPrescriptionText(buffer: Buffer, mimeType: string, cfg: AppConfig, manualText?: string): Promise<OcrExtraction> {
  if (manualText && manualText.trim()) {
    return { text: manualText.trim(), confidence: 100, engine: 'manual-text-entry', warning: 'Manual text entry was used; extracted candidates still require verification.', needsManualEntry: false };
  }
  if (mimeType === 'application/pdf') return extractPdfText(buffer);
  if ((mimeType === 'image/jpeg' || mimeType === 'image/png') && cfg.ocrEngine === 'tesseract') return recognizeImage(buffer, cfg);
  return { text: '', confidence: 0, engine: 'not-configured', warning: 'Automatic extraction is not configured for this file type.', needsManualEntry: true };
}

export function extractPrescriptionMetadata(text: string): { prescriptionDate: string | null; doctorName: string | null } {
  const dateMatch = text.match(/Date\s*:\s*(\d{4}-\d{2}-\d{2})/i);
  const doctorMatch = text.match(/(Dr\.?\s+[^|\n]+?)(?=\s*\||\s{2,}|$)/im);
  return {
    prescriptionDate: dateMatch?.[1] || null,
    doctorName: doctorMatch?.[1]?.trim().replace(/\s*\(Demo\)\s*$/i, '').trim() || null,
  };
}

const dosagePattern = /(\d+(?:\.\d+)?\s?(?:mg|mcg|g|ml|iu|units?))\b/i;
const frequencyPattern = /(once daily|twice daily|thrice daily|four times daily|every \d+ hours|as needed|at bedtime|before meals|after meals|1-0-1|1-1-1|\bBD\b|\bTDS\b|\bOD\b|\bQID\b|\bSOS\b)/i;
const durationPattern = /(?:for|x)\s*(\d+\s*(?:days?|weeks?|months?))/i;

export function parseCandidatesFromText(db: MedTraceDb, text: string, ocrConfidence: number): ParsedCandidate[] {
  const aliases = db.prepare(`
    SELECT a.alias, a.normalized_ingredients, a.confidence AS alias_confidence,
           m.id AS medicine_id, m.brand_name, m.generic_name, m.ingredients
    FROM medicine_aliases a JOIN medicines m ON m.id = a.medicine_id
    WHERE m.is_active = 1
  `).all() as Record<string, any>[];
  const sortedAliases = [...aliases].sort((a, b) => String(b.alias).length - String(a.alias).length);
  const candidates: ParsedCandidate[] = [];
  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);

  for (const line of lines) {
    const seen = new Set<string>();
    for (const alias of sortedAliases) {
      const aliasText = String(alias.alias);
      const medicineId = String(alias.medicine_id);
      if (seen.has(medicineId)) continue;
      const pattern = new RegExp(`(^|[^a-z0-9])${escapeRegExp(aliasText)}(?=$|[^a-z0-9])`, 'i');
      if (!pattern.test(line)) continue;
      seen.add(medicineId);
      const dosage = line.match(dosagePattern)?.[1] || null;
      const frequency = line.match(frequencyPattern)?.[1] || null;
      const duration = line.match(durationPattern)?.[1] || null;
      const aliasConfidence = Number(alias.alias_confidence || 0.9) * 100;
      const confidence = Math.min(99, Math.round((ocrConfidence + aliasConfidence) / 2));
      const uncertain = ocrConfidence < 75 || !dosage || !frequency || aliasConfidence < 90;
      candidates.push({
        id: id('cand'),
        medicine_id: medicineId,
        raw_name: aliasText,
        corrected_name: null,
        ingredient: String(alias.normalized_ingredients || alias.ingredients || ''),
        dosage,
        frequency,
        duration,
        confidence,
        uncertain: uncertain ? 1 : 0,
        line_text: line,
      });
      break;
    }
  }
  return candidates;
}

export function insertParsedCandidates(db: MedTraceDb, prescriptionId: string, candidates: ParsedCandidate[]): void {
  for (const candidate of candidates) {
    db.prepare(`
      INSERT INTO ocr_candidates (id,prescription_id,medicine_id,raw_name,corrected_name,ingredient,dosage,frequency,duration,confidence,uncertain,status,line_text,created_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,'pending',?,?)
    `).run(
      candidate.id, prescriptionId, candidate.medicine_id, candidate.raw_name, candidate.corrected_name,
      candidate.ingredient, candidate.dosage, candidate.frequency, candidate.duration,
      candidate.confidence, candidate.uncertain, candidate.line_text, nowIso(),
    );
  }
}
