// Restores a backup made by the server (lot E) into a data folder.
//   node scripts/restore.cjs <backup> <data-folder> [--force]
// <backup> = a daily backup folder (…/2026-12-04, containing recrutement.sqlite.gz and uploads/), or a .sqlite.gz file.
// From the encrypted archive of the PC: first extract it with 7-Zip (password in the Windows credential store, see
// docs/EXPLOITATION.md), then point this script at the extracted day folder.
// The database is checked (PRAGMA integrity_check) BEFORE anything is replaced; an existing database in the target is
// kept aside as recrutement.sqlite.avant-restauration-<date> (and the target is refused without --force).
// On the server: stop the site in the alwaysdata admin, run this script with the target recrutement/data, start the site.
const fs = require("fs"), path = require("path"), zlib = require("zlib");
const { DatabaseSync } = require("node:sqlite");
const [src, target] = process.argv.slice(2).filter(a => !a.startsWith("--")), force = process.argv.includes("--force");
if (!src || !target) { console.error("Usage : node scripts/restore.cjs <dossier-de-sauvegarde | fichier.sqlite.gz> <dossier-data> [--force]"); process.exit(1); }
const dir = fs.statSync(src).isDirectory() ? src : path.dirname(src);
const gz = fs.statSync(src).isDirectory() ? path.join(src, "recrutement.sqlite.gz") : src;
if (!fs.existsSync(gz)) { console.error("Sauvegarde introuvable : " + gz); process.exit(1); }
fs.mkdirSync(target, { recursive: true });
const tmp = path.join(target, "restauration-en-cours.sqlite");
fs.writeFileSync(tmp, zlib.gunzipSync(fs.readFileSync(gz)));
const db = new DatabaseSync(tmp);
const ok = db.prepare("PRAGMA integrity_check").get();
const docs = db.prepare("SELECT COUNT(*) AS n FROM docs").get().n;
db.close();
if (Object.values(ok)[0] !== "ok") { fs.rmSync(tmp); console.error("Base de la sauvegarde endommagée : rien n'a été remplacé."); process.exit(2); }
const dest = path.join(target, "recrutement.sqlite");
if (fs.existsSync(dest)) {
  if (!force) { fs.rmSync(tmp); console.error("Une base existe déjà dans " + target + " : relancez avec --force pour la remplacer (elle sera gardée de côté)."); process.exit(3); }
  const keep = dest + ".avant-restauration-" + new Date().toISOString().replace(/[:.]/g, "-");
  fs.renameSync(dest, keep); console.log("Ancienne base gardée : " + path.basename(keep));
  for (const x of ["-wal", "-shm"]) fs.rmSync(dest + x, { force: true });
}
fs.renameSync(tmp, dest);
let photos = 0; const up = path.join(dir, "uploads");
// attachments are flat files named by their id; anything else (a stray sub-folder…) is skipped, never a crash
if (fs.existsSync(up)) { fs.mkdirSync(path.join(target, "uploads"), { recursive: true }); for (const e of fs.readdirSync(up, { withFileTypes: true })) { if (!e.isFile()) { console.log("Ignoré (pas un fichier joint) : uploads/" + e.name); continue; } fs.copyFileSync(path.join(up, e.name), path.join(target, "uploads", e.name)); photos++; } }
console.log(`Restauration faite : ${docs} documents, ${photos} photo(s), base vérifiée (integrity_check = ok).`);
