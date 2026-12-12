import { config } from './config';
import { createDatabase, tableNames } from './db';
import { seedDatabase } from './seed';

const db = createDatabase(config);
const result = seedDatabase(db, config);
console.log(result.seeded ? 'MedTrace demonstration data seeded.' : 'MedTrace database already contained users; integration status refreshed.');
console.log(`SQLite tables: ${tableNames(db).length}`);
db.close();
