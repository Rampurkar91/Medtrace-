import fs from 'node:fs';
import path from 'node:path';
import { config } from '../src/config';
import { createDatabase } from '../src/db';
import { parseCsv, slugify } from '../src/utils';

const input = process.argv[2] ? path.resolve(process.cwd(), process.argv[2]) : path.join(config.dataDir, 'medicines-demo.csv');
if (!fs.existsSync(input)) throw new Error(`CSV not found: ${input}`);
const rows = parseCsv(fs.readFileSync(input, 'utf8'));
const db = createDatabase(config);
let imported = 0;
db.exec('BEGIN IMMEDIATE');
try {
  for (const row of rows) {
    const brand = row.brand_name || row.brandName || row.BrandName;
    const generic = row.generic_name || row.genericName || row.GenericName || brand;
    const ingredients = row.ingredients || row.active_ingredients || row.Ingredients || generic;
    if (!brand || !ingredients) continue;
    const strength = row.strength || '';
    const medicineId = `med-${slugify(`${brand}-${strength || 'standard'}`)}`;
    db.prepare(`INSERT INTO medicines (id,brand_name,generic_name,ingredients,form,strength,manufacturer,source_reference,reference_url,is_active,provenance,created_at,updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,1,?,datetime('now'),datetime('now'))
      ON CONFLICT(brand_name,strength) DO UPDATE SET generic_name=excluded.generic_name,ingredients=excluded.ingredients,form=excluded.form,source_reference=excluded.source_reference,reference_url=excluded.reference_url,provenance=excluded.provenance,updated_at=datetime('now')`)
      .run(medicineId, brand, generic, ingredients, row.form || null, strength || null, row.manufacturer || null, row.source_reference || 'User-supplied catalogue', row.reference_url || null, process.env.MEDICINE_SOURCE_NAME || 'User-supplied CSV');
    const current = db.prepare('SELECT id FROM medicines WHERE brand_name = ? AND strength = ?').get(brand, strength || null) as { id: string };
    const aliases = (row.aliases || `${brand}|${generic}|${ingredients}`).split('|').map((a: string) => a.trim()).filter(Boolean);
    for (const alias of aliases) {
      db.prepare(`INSERT OR IGNORE INTO medicine_aliases (id,medicine_id,alias,alias_type,normalized_ingredients,confidence,source,created_at) VALUES (?,?,?,?,?,?,?,datetime('now'))`)
        .run(`alias-${current.id}-${slugify(alias)}`, current.id, alias, alias === brand ? 'brand' : 'alias', ingredients, 0.95, 'User-supplied CSV');
    }
    db.prepare(`INSERT OR IGNORE INTO medicine_sources (id,medicine_id,source_name,source_type,reference_url,notes,created_at) VALUES (?,?,?,?,?,?,datetime('now'))`)
      .run(`msrc-${current.id}`, current.id, row.source_reference || 'User-supplied catalogue', 'reference_portal', row.reference_url || null, 'Imported from user-supplied CSV; verify provenance.');
    imported += 1;
  }
  db.prepare(`INSERT INTO integration_status (service,label,status,detail,configured,updated_at) VALUES ('medicine_catalogue_full','Full medicine catalogue',?,?,1,datetime('now'))
    ON CONFLICT(service) DO UPDATE SET status=excluded.status,detail=excluded.detail,configured=1,updated_at=excluded.updated_at`)
    .run('user_imported', `User-supplied CSV imported; ${imported} rows processed. Verify licence and attribution before deployment.`);
  db.exec('COMMIT');
} catch (error) {
  db.exec('ROLLBACK');
  throw error;
}
console.log(`Imported ${imported} medicine rows from ${input}.`);
db.close();
