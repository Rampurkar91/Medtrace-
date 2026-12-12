import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import type { AppConfig } from './config';

export type MedTraceDb = DatabaseSync;

const schemaPath = fileURLToPath(new URL('./schema.sql', import.meta.url));

export function createDatabase(cfg: Pick<AppConfig, 'databasePath'>): MedTraceDb {
  if (cfg.databasePath !== ':memory:') fs.mkdirSync(path.dirname(cfg.databasePath), { recursive: true });
  const db = new DatabaseSync(cfg.databasePath);
  db.exec('PRAGMA foreign_keys = ON;');
  if (cfg.databasePath !== ':memory:') db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA busy_timeout = 5000;');
  db.exec(fs.readFileSync(schemaPath, 'utf8'));
  return db;
}

export function tableNames(db: MedTraceDb): string[] {
  return (db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all() as { name: string }[])
    .map((row) => row.name);
}

export function countRows(db: MedTraceDb, table: string): number {
  const safe = table.replace(/[^a-zA-Z0-9_]/g, '');
  return Number((db.prepare(`SELECT COUNT(*) AS c FROM ${safe}`).get() as { c: number }).c);
}
