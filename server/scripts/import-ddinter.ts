import fs from 'node:fs';
import path from 'node:path';
import { config } from '../src/config';
import { createDatabase } from '../src/db';
import { pairKey, parseCsv, slugify } from '../src/utils';

const input = process.argv[2] ? path.resolve(process.cwd(), process.argv[2]) : path.join(config.dataDir, 'ddinter-demo.csv');
const version = process.env.DDINTER_DATASET_VERSION || 'user-import-v1';
if (!fs.existsSync(input)) throw new Error(`CSV not found: ${input}`);
const rows = parseCsv(fs.readFileSync(input, 'utf8'));
const db = createDatabase(config);
let imported = 0;
db.exec('BEGIN IMMEDIATE');
try {
  for (const row of rows) {
    const a = row.drug_a || row.Drug_A || row.drugA || row.drug1 || row.Drug1;
    const b = row.drug_b || row.Drug_B || row.drugB || row.drug2 || row.Drug2;
    if (!a || !b) continue;
    const key = pairKey(a, b);
    const severity = (row.severity || row.Level || row.level || 'review').toLowerCase();
    const description = row.description || row.Description || row.interaction || 'External reference record. Review the source and consult a pharmacist.';
    const source = row.source || process.env.DDINTER_SOURCE_NAME || 'User-supplied DDInter CSV';
    const referenceUrl = row.reference_url || row.referenceUrl || 'https://ddinter2.scbdd.com/';
    db.prepare(`INSERT INTO interaction_pairs (id,drug_a,drug_b,pair_key,severity,description,source,dataset_version,reference_url,created_at)
      VALUES (?,?,?,?,?,?,?,?,?,datetime('now'))
      ON CONFLICT(pair_key,dataset_version) DO UPDATE SET severity=excluded.severity,description=excluded.description,source=excluded.source,reference_url=excluded.reference_url`)
      .run(`pair-${slugify(key)}-${slugify(version)}`, a, b, key, severity, description, source, version, referenceUrl);
    imported += 1;
  }
  db.prepare(`INSERT INTO integration_status (service,label,status,detail,configured,updated_at) VALUES ('ddinter_full','Full DDInter 2.0 dataset',?,?,1,datetime('now'))
    ON CONFLICT(service) DO UPDATE SET status=excluded.status,detail=excluded.detail,configured=1,updated_at=excluded.updated_at`)
    .run('user_imported', `User-supplied CSV imported as ${version}; ${imported} rows processed. Verify licence and attribution before deployment.`);
  db.exec('COMMIT');
} catch (error) {
  db.exec('ROLLBACK');
  throw error;
}
console.log(`Imported ${imported} interaction rows from ${input} as dataset version ${version}.`);
db.close();
