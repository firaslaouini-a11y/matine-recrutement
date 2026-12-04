// Imports the data of the claude.ai version (campaigns + candidates exported as JSON files) into the local database.
// Usage: node import-artefact.js [folder]   (default: data/import-artefact, with sub-folders campagnes/ and candidats/)
// Existing documents are never overwritten. Candidates keep the former model ("candidats" collection),
// which the recruiter space shows next to the new dossiers.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";

const HERE = path.dirname(fileURLToPath(import.meta.url));
if (fs.existsSync(path.join(HERE, ".env"))) process.loadEnvFile(path.join(HERE, ".env"));
const DATA_DIR = path.resolve(HERE, process.env.DATA_DIR || "data");
const SRC = path.resolve(HERE, process.argv[2] || path.join("data", "import-artefact"));
const SEG = /^[A-Za-z0-9_\-.~:@+]{1,200}$/;

fs.mkdirSync(DATA_DIR, { recursive: true });
const db = new DatabaseSync(path.join(DATA_DIR, "recrutement.sqlite"));
db.exec("PRAGMA journal_mode = WAL; CREATE TABLE IF NOT EXISTS docs (path TEXT PRIMARY KEY, parent TEXT NOT NULL, data TEXT NOT NULL, updated INTEGER NOT NULL); CREATE INDEX IF NOT EXISTS docs_parent ON docs(parent);");
const exists = db.prepare("SELECT 1 FROM docs WHERE path = ?");
const put = db.prepare("INSERT INTO docs(path, parent, data, updated) VALUES(?, ?, ?, ?)");

const report = {};
for (const col of ["campagnes", "candidats"]) {
  const dir = path.join(SRC, col);
  report[col] = { imported: 0, skipped: 0, invalid: 0 };
  if (!fs.existsSync(dir)) continue;
  for (const f of fs.readdirSync(dir).filter(x => x.endsWith(".json"))) {
    const id = f.slice(0, -5);
    let data;
    try { data = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")); } catch { report[col].invalid++; continue; }
    if (!SEG.test(id) || !data || typeof data !== "object" || Array.isArray(data)) { report[col].invalid++; continue; }
    const p = col + "/" + id;
    if (exists.get(p)) { report[col].skipped++; continue; }
    put.run(p, col, JSON.stringify({ ...data, importeDe: "claude.ai" }), Date.now());
    report[col].imported++;
  }
}
console.log(JSON.stringify(report));
