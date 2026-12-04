// Applies pending migrations to a database file, e.g. a COPY of the production database:
//   node scripts/migrate.js chemin\vers\copie.sqlite        (applies, then lists what was done)
//   node scripts/migrate.js chemin\vers\copie.sqlite --dry  (only lists pending migrations)
// The server applies the same migrations by itself at startup.
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import { MIGRATIONS, migrate } from "../migrations.js";

const file = process.argv[2], dry = process.argv.includes("--dry");
if (!file || !fs.existsSync(file)) { console.error("Usage : node scripts/migrate.js <fichier.sqlite> [--dry]"); process.exit(1); }
const db = new DatabaseSync(file);
const count = () => { try { return db.prepare("SELECT COUNT(*) AS n FROM docs").get().n; } catch { return 0; } };
const before = count();
let done = new Set();
try { done = new Set(db.prepare("SELECT id FROM schema_migrations").all().map(r => r.id)); } catch {}
const pending = MIGRATIONS.filter(m => !done.has(m.id)).map(m => m.id);
console.log("en attente :", pending.length ? pending.join(", ") : "aucune");
if (!dry) {
  const applied = migrate(db, { log: console.log });
  const again = migrate(db); // must be a no-op: migrations are idempotent and recorded
  const after = count();
  console.log(`appliquées : ${applied.length}, second passage : ${again.length}, documents avant/après : ${before}/${after}`);
  if (again.length || after < before) { console.error("ÉCHEC : migration non idempotente ou perte de documents"); process.exit(1); }
}
db.close();
