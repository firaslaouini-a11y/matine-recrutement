// Consistent copy of the SQLite database, safe while the server is running.
// Usage: node deploy/snapshot.cjs <source.sqlite> <destination.sqlite>
const fs = require("node:fs");
const { DatabaseSync } = require("node:sqlite");
const [src, dst] = process.argv.slice(2);
if (!src || !dst) { console.error("Usage: node snapshot.cjs <source> <destination>"); process.exit(1); }
fs.rmSync(dst, { force: true });
const db = new DatabaseSync(src, { readOnly: true });
db.exec("VACUUM INTO '" + dst.replace(/'/g, "''") + "'");
db.close();
const n = new DatabaseSync(dst, { readOnly: true }).prepare("SELECT COUNT(*) AS n FROM docs").get().n;
console.log("   base copiée : " + n + " documents");
