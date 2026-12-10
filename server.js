// Matine Consulting · Recrutement IA — self-hosted server.
// Replaces the claude.ai artifact runtime: document store with access rules, recruiter login,
// candidate identity, Claude API proxy, video storage. Serves the app page and claude-shim.js.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import os from "node:os";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { scoreCandidate, RECO, DECISIONS } from "./scoring.js";
import { migrate } from "./migrations.js";
import { opaqueId, anonymisedDossier, gridOf, validateEvaluation, verifyQuotes, toStoredEval, ORIGINES, replaceable } from "./evaluation.js";
import { scoreLogic } from "./scoring.js";
import * as PL from "./pipeline.js";
import { makeStore } from "./pipeline-store.js";
import { makeOdooSync } from "./odoo-sync.js";
import { routeIntervieweur } from "./routes/intervieweur.js";
import { routeRecruteur, routeRecruteurPipeline } from "./routes/recruteur.js";
import { routeOdoo } from "./routes/odoo.js";
import { routeAvis } from "./routes/avis.js";
import { routeSuppression } from "./routes/suppression.js";
import { routeQuestions } from "./routes/questions.js";
import { routeContacts } from "./routes/contacts.js";
import { makeScoreStore } from "./score-store.js";
import { makeOdooEcriture } from "./odoo-ecriture.js";
import { makeReclassement } from "./reclassement.js";
import { routeReclassement } from "./routes/reclassement.js";
import { makeAvisStore } from "./avis-store.js";
import { makeParcours } from "./parcours.js";
import { routeLina } from "./routes/lina.js";
import { routeCandidat } from "./routes/candidat.js";
import { estDocCandidat, avecNomMajuscules } from "./noms.js";
import { makeSuivi } from "./suivi-entretiens.js";
import { modelesDe } from "./modeles-email.js";
import { apiV1 } from "./routes/api-externe.js";
import { makeLogger, dirSize, backupNow, listBackups, retentionScan, anonymiseApplication, deleteCandidate, purgePipelineOfUid } from "./ops.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
if (fs.existsSync(path.join(HERE, ".env"))) process.loadEnvFile(path.join(HERE, ".env"));

const PORT = Number(process.env.PORT) || 3000;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || "";
const ADMIN_USER = (process.env.ADMIN_USER || "").trim(); // optional recruiter username, checked with the password
// switches of the next parts (docs/NON-REGRESSION.md), OFF by default: while off, the platform behaves exactly as v3
const FLAG = (v) => /^(1|true|yes|oui)$/i.test(String(v || "").trim());
const PIPELINE_V2 = FLAG(process.env.PIPELINE_V2_ENABLED);
// Odoo: ODOO_SYNC_ENABLED (new name) decides whether dossiers are created; when it is set, even to false, the Odoo tab
// stays available for the dry run (« à blanc »). Without it, the former ODOO_ENABLED keeps its meaning (both on or off).
const ODOO_SYNC_SET = /\S/.test(process.env.ODOO_SYNC_ENABLED || "");
// interviewer accounts and the human interviews (RH, manager, partner): archived while INTERVIEWERS_ENABLED=false
// (hidden and closed, data kept). Unset: unchanged (on with the pipeline v2).
const INTERVIEWERS_ON = /\S/.test(process.env.INTERVIEWERS_ENABLED || "") ? FLAG(process.env.INTERVIEWERS_ENABLED) : true;
// candidates reach their dossier only through their personal link (14 days, revocable): no account (register, login,
// password reset refused; existing accounts disabled, dossiers kept) and no self-service deletion, replaced by a
// « demande de suppression » handled by a recruiter. Off by default.
const LIEN_SEUL = FLAG(process.env.CANDIDAT_LIEN_SEUL_ENABLED);
// the oral interview in any browser with speech recognition (Microsoft Edge…): without a local model, the browser's own
// voice service transcribes (the sound goes to Microsoft or Google during the answer; the platform records none).
// Off by default: on-device recognition only, as before.
const DICTEE_CLOUD = FLAG(process.env.DICTEE_CLOUD_ENABLED);
// personalised interview questions without AI during the interview (CV, questions prepared with Claude Code and
// validated by the recruiter, keyword tree): routes/questions.js, questions-perso.js. Off by default.
const QUESTIONS_PERSO = FLAG(process.env.QUESTIONS_PERSO_ENABLED);
const ODOO = FLAG(process.env.ODOO_ENABLED) || ODOO_SYNC_SET, ODOO_SYNC_ON = ODOO_SYNC_SET ? FLAG(process.env.ODOO_SYNC_ENABLED) : FLAG(process.env.ODOO_ENABLED);
const MODEL = process.env.CLAUDE_MODEL || "claude-opus-5-5";
const USE_FALLBACKS = process.env.CLAUDE_FALLBACKS !== "off";
const COOKIE_SECURE = process.env.COOKIE_SECURE !== "false";
const TRUST_PROXY = process.env.TRUST_PROXY === "true";
const DATA_DIR = path.resolve(HERE, process.env.DATA_DIR || "data");
const UPLOADS = path.join(DATA_DIR, "uploads");
// The page's name contains "·", which some archive tools mangle on the way to a Linux server: find it by pattern if needed.
const APP_FILE = (() => {
  const want = "Matine Consulting · Recrutement IA.html";
  if (fs.existsSync(path.join(HERE, want))) return path.join(HERE, want);
  const f = fs.readdirSync(HERE).find(n => /^Matine Consulting.*Recrutement IA\.html$/.test(n) && !/original/i.test(n));
  return path.join(HERE, f || want);
})();
const SHIM_FILE = path.join(HERE, "claude-shim.js");

if (ADMIN_PASSWORD.length < 12) { console.error("ADMIN_PASSWORD manquant ou trop court (12 caractères minimum). Voir .env.example."); process.exit(1); }
if (!process.env.ANTHROPIC_API_KEY && !process.env.ANTHROPIC_AUTH_TOKEN) console.warn("Attention : ANTHROPIC_API_KEY absent, les fonctions IA renverront une erreur.");
process.umask(0o007); // files written by the site stay readable and writable by its group (the deployment account)
fs.mkdirSync(UPLOADS, { recursive: true });
const LOG = makeLogger(path.join(DATA_DIR, "logs")); // structured logs, rotated, without personal data (ops.js)
// version shown in the "Système" tab: VERSION is written by the deployment script (commit and date)
const VERSION = (() => { try { return fs.readFileSync(path.join(HERE, "VERSION"), "utf8").trim(); } catch { try { return JSON.parse(fs.readFileSync(path.join(HERE, "package.json"), "utf8")).version; } catch { return "?"; } } })();
const BACKUP_DIR = process.env.BACKUP_DIR ? path.resolve(HERE, process.env.BACKUP_DIR) : ""; // daily backups (empty: off)

/* ------------------------------------------------------------------ storage */
const db = new DatabaseSync(path.join(DATA_DIR, "recrutement.sqlite"));
db.exec("PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;"); // WAL: the SSH evaluation import writes while the site runs
migrate(db, { log: console.log }); // all tables and schema changes: see migrations.js
const q = {
  get: db.prepare("SELECT data FROM docs WHERE path = ?"),
  put: db.prepare("INSERT INTO docs(path, parent, data, updated) VALUES(?, ?, ?, ?) ON CONFLICT(path) DO UPDATE SET data = excluded.data, updated = excluded.updated"),
  del: db.prepare("DELETE FROM docs WHERE path = ?"),
  list: db.prepare("SELECT path, data FROM docs WHERE parent = ? ORDER BY path"),
  countPrefix: db.prepare("SELECT COUNT(*) AS n FROM docs WHERE path = ? OR path LIKE ? ESCAPE '\\'"),
  ownDossiers: db.prepare("SELECT data FROM docs WHERE parent = ?"),
  sessGet: db.prepare("SELECT expires FROM sessions WHERE token = ?"),
  sessPut: db.prepare("INSERT INTO sessions(token, expires) VALUES(?, ?)"),
  sessDel: db.prepare("DELETE FROM sessions WHERE token = ?"),
  sessGc: db.prepare("DELETE FROM sessions WHERE expires < ?"),
  leaseGet: db.prepare("SELECT holder, expires FROM leases WHERE path = ?"),
  leasePut: db.prepare("INSERT INTO leases(path, holder, expires) VALUES(?, ?, ?) ON CONFLICT(path) DO UPDATE SET holder = excluded.holder, expires = excluded.expires"),
  assetPut: db.prepare("INSERT INTO assets(id, owner, type, size, created) VALUES(?, ?, ?, ?, ?)"),
  assetGet: db.prepare("SELECT id, owner, type, size, created FROM assets WHERE id = ?"),
  assetDel: db.prepare("DELETE FROM assets WHERE id = ?"),
  assetsOf: db.prepare("SELECT id, type, size, created FROM assets WHERE owner = ? ORDER BY created"),
  assetsAll: db.prepare("SELECT id, type, size, created FROM assets ORDER BY created"),
  assetCount: db.prepare("SELECT COUNT(*) AS n FROM assets WHERE owner = ?"),
  allDossiers: db.prepare("SELECT path, data, updated FROM docs WHERE path LIKE 'dossiers/%/c/%' ORDER BY updated DESC"),
  keyByHash: db.prepare("SELECT id, name FROM api_keys WHERE hash = ? AND revoked IS NULL"),
  keyTouch: db.prepare("UPDATE api_keys SET last_used = ? WHERE id = ?"),
  keyPut: db.prepare("INSERT INTO api_keys(id, name, hash, prefix, created) VALUES(?, ?, ?, ?, ?)"),
  keyList: db.prepare("SELECT id, name, prefix, created, last_used, revoked FROM api_keys ORDER BY created DESC"),
  keyRevoke: db.prepare("UPDATE api_keys SET revoked = ? WHERE id = ?"),
  setGet: db.prepare("SELECT v FROM settings WHERE k = ?"),
  setPut: db.prepare("INSERT INTO settings(k, v) VALUES(?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v"),
  logPut: db.prepare("INSERT INTO webhook_log(id, event, url, status, code, attempts, created, updated) VALUES(?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET status = excluded.status, code = excluded.code, attempts = excluded.attempts, updated = excluded.updated"),
  logList: db.prepare("SELECT id, event, url, status, code, attempts, created, updated FROM webhook_log ORDER BY created DESC LIMIT 30"),
  getRow: db.prepare("SELECT data, updated FROM docs WHERE path = ?"),
  accByEmail: db.prepare("SELECT email, uid, salt, hash FROM cand_accounts WHERE email = ?"),
  accByUid: db.prepare("SELECT email, uid FROM cand_accounts WHERE uid = ?"),
  accPut: db.prepare("INSERT INTO cand_accounts(email, uid, salt, hash, created) VALUES(?, ?, ?, ?, ?)"),
  accPass: db.prepare("UPDATE cand_accounts SET salt = ?, hash = ? WHERE uid = ?"),
  accLogin: db.prepare("UPDATE cand_accounts SET last_login = ? WHERE uid = ?"),
  accDel: db.prepare("DELETE FROM cand_accounts WHERE uid = ?"),
};
/* candidate accounts: email + password (scrypt, per-account salt) linked to the candidate identity (mc_id),
   so that a candidate can follow their application and come back from another device */
const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/;
const passHash = (pw, salt) => crypto.scryptSync(String(pw), salt, 32).toString("hex");
const passOk = (pw, salt, hash) => { const h = Buffer.from(passHash(pw, salt), "hex"), ref = Buffer.from(hash, "hex"); return h.length === ref.length && crypto.timingSafeEqual(h, ref); };
// e-mail verification and password reset: one-time tokens, only their sha256 is stored
const qa = {
  setVerify: db.prepare("UPDATE cand_accounts SET vhash = ?, vexp = ? WHERE uid = ?"),
  byVerify: db.prepare("SELECT uid, email, vexp FROM cand_accounts WHERE vhash = ?"),
  verified: db.prepare("UPDATE cand_accounts SET verified = 1, vhash = NULL, vexp = NULL WHERE uid = ?"),
  setReset: db.prepare("UPDATE cand_accounts SET rhash = ?, rexp = ? WHERE uid = ?"),
  byReset: db.prepare("SELECT uid, email, rexp FROM cand_accounts WHERE rhash = ?"),
  resetDone: db.prepare("UPDATE cand_accounts SET salt = ?, hash = ?, rhash = NULL, rexp = NULL, verified = 1 WHERE uid = ?"),
  state: db.prepare("SELECT email, uid, verified FROM cand_accounts WHERE email = ?"),
};
const newToken = () => { const t = crypto.randomBytes(32).toString("base64url"); return [t, sha(t).toString("hex")]; };

/* ---- outgoing e-mail
   Production (alwaysdata, Linux): the system "sendmail" relays it. Tests: MAIL_OUTBOX=<folder> writes .eml files.
   Without either, e-mail is off and accounts are activated at once (local use). */
const SENDMAIL = ["/usr/sbin/sendmail", "/usr/lib/sendmail"].find(f => { try { fs.accessSync(f, fs.constants.X_OK); return true; } catch { return false; } });
const MAIL_OUTBOX = process.env.MAIL_OUTBOX || "";
const MAIL_ON = !!(SENDMAIL || MAIL_OUTBOX);
// alwaysdata relays mail sent as <account>@alwaysdata.net (the address its relay uses for the envelope)
const MAIL_FROM = process.env.MAIL_FROM || (SENDMAIL ? os.userInfo().username + "@alwaysdata.net" : "noreply@localhost");
const MAIL_NAME = process.env.MAIL_NAME || "Matine Consulting - Recrutement";
const PUBLIC_URL = (process.env.PUBLIC_URL || "").replace(/\/+$/, "");
const publicBase = (req) => PUBLIC_URL || ((TRUST_PROXY && req.headers["x-forwarded-proto"] === "https" ? "https" : "http") + "://" + String(req.headers.host || "localhost"));
const hdr = (s) => /^[\x20-\x7e]*$/.test(s) ? s : "=?UTF-8?B?" + Buffer.from(s).toString("base64") + "?=";
function sendMail(to, subject, text) {
  if (!/^[^\s@<>"]+@[^\s@<>"]+$/.test(to)) return Promise.resolve(false); // no header injection
  const msg = [`From: ${hdr(MAIL_NAME)} <${MAIL_FROM}>`, `To: <${to}>`, `Subject: ${hdr(subject)}`, `Date: ${new Date().toUTCString()}`,
    `Message-ID: <${crypto.randomBytes(12).toString("hex")}@${MAIL_FROM.split("@")[1]}>`,
    ...(process.env.MAIL_REPLY_TO ? [`Reply-To: <${process.env.MAIL_REPLY_TO}>`] : []),
    "MIME-Version: 1.0", "Content-Type: text/plain; charset=UTF-8", "Content-Transfer-Encoding: 8bit", "", text, ""].join("\r\n");
  if (MAIL_OUTBOX) { fs.mkdirSync(MAIL_OUTBOX, { recursive: true }); fs.writeFileSync(path.join(MAIL_OUTBOX, Date.now() + "-" + crypto.randomBytes(3).toString("hex") + ".eml"), msg); return Promise.resolve(true); }
  if (!SENDMAIL) return Promise.resolve(false);
  return new Promise(resolve => {
    const p = spawn(SENDMAIL, ["-t", "-i"], { stdio: ["pipe", "ignore", "pipe"] });
    let err = ""; p.stderr.on("data", d => err += d);
    p.on("error", () => resolve(false));
    p.on("close", code => { if (code !== 0) LOG.log("error", "mail_failed", { code, detail: err.replace(/[^\s@<>]+@[^\s@<>]+/g, "<adresse>").slice(0, 200) }); resolve(code === 0); });
    p.stdin.end(msg);
  });
}
async function sendVerify(req, uid, email) {
  const [t, h] = newToken(); qa.setVerify.run(h, Date.now() + 48 * 3600000, uid);
  return sendMail(email, "Confirmez votre adresse e-mail - Matine Consulting",
    `Bonjour,\n\nVous avez créé un compte candidat sur la plateforme de recrutement de Matine Consulting.\nPour l’activer, cliquez sur ce lien (valable 48 heures) :\n\n${publicBase(req)}/api/cand/verify?t=${t}\n\nVous pourrez ensuite suivre votre candidature depuis n’importe quel appareil, dans « Mon espace candidat ».\n\nSi vous n’êtes pas à l’origine de cette demande, ignorez ce message.\n\nL’équipe recrutement de Matine Consulting\n(message automatique, merci de ne pas y répondre)`);
}
const getSetting = (k) => { const r = q.setGet.get(k); return r ? JSON.parse(r.v) : null; };
const docData = (p) => { const r = q.get.get(p); return r ? JSON.parse(r.data) : null; };
let REV = Date.now(); // bumped on every write; clients poll it to refresh their listeners
const bump = () => { REV++; };

// The reasoning-test answer key lives server-side only (editors read it through the rules below).
// (migration 006 creates it from banques/logique.json; this only covers a database where it was deleted by hand)
if (!q.get.get("config/logique")) {
  try { const b = JSON.parse(fs.readFileSync(path.join(HERE, "banques", "logique.json"), "utf8"));
    q.put.run("config/logique", "config", JSON.stringify({ cles: Object.fromEntries(b.items.map(it => [it.id, it.r])), banqueVersion: b.version }), Date.now()); } catch {}
}

/* ------------------------------------------------------------- access rules
   Same rules as declared for the artifact version:
   ""                 read admin, write admin
   campagnes          read everyone, write admin
   dossiers           read admin, write admin
   dossiers/{self}    the candidate reads and writes their own subtree */
const SEG = /^[A-Za-z0-9_\-.~:@+]{1,200}$/;
function checkPath(p, wantDoc) {
  if (typeof p !== "string" || p.length > 1000) return false;
  const s = p.split("/");
  if (s.length > 16 || s.some(x => !SEG.test(x) || x === "." || x === "..")) return false;
  return wantDoc ? s.length % 2 === 0 : s.length % 2 === 1;
}
const isOwn = (s, who) => !!who.id && s[0] === "dossiers" && s[1] === who.id;
function canRead(p, who) { if (who.admin) return true; const s = p.split("/"); return s[0] === "campagnes" || isOwn(s, who); }
function canWrite(p, who) { if (who.admin) return true; return isOwn(p.split("/"), who); }

/* ------------------------------------------------------------------ helpers */
const MAX_DOC = 256 * 1024;
const json = (res, code, obj, headers = {}) => { const b = JSON.stringify(obj); res.writeHead(code, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers }); res.end(b); };
const fail = (res, code, err) => json(res, code, { error: { code: err } });
function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = []; let n = 0;
    req.on("data", c => { n += c.length; if (n > limit) { reject(Object.assign(new Error("too large"), { status: 413 })); req.destroy(); } else chunks.push(c); });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}
async function readJson(req, limit) { const b = await readBody(req, limit); try { return JSON.parse(b.toString("utf8") || "{}"); } catch { throw Object.assign(new Error("bad json"), { status: 400 }); } }
function cookies(req) { const out = {}; (req.headers.cookie || "").split(";").forEach(c => { const i = c.indexOf("="); if (i > 0) out[c.slice(0, i).trim()] = decodeURIComponent(c.slice(i + 1).trim()); }); return out; }
function setCookie(name, value, maxAgeSec) {
  return `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSec}` + (COOKIE_SECURE ? "; Secure" : "");
}
// behind a proxy, the LAST X-Forwarded-For entry is the one the proxy added; earlier ones can be forged by the client
const ipOf = (req) => (TRUST_PROXY && String(req.headers["x-forwarded-for"] || "").split(",").pop().trim()) || req.socket.remoteAddress || "?";
const ID_RE = /^[a-f0-9]{32}$/;
/* the same person in several dossiers (applied twice in Odoo, or to two offers): same e-mail, or same phone (8 last digits).
   Used to keep ONE interview with Lina per person: a second one is refused unless the recruiter allows it (doublonAutorise). */
const normMail = (e) => String(e || "").trim().toLowerCase();
const normTel = (t) => { const x = String(t || "").replace(/\D/g, ""); return x.length >= 8 ? x.slice(-8) : ""; };
function autresDossiers(path, d) {
  const m = normMail(d?.email), t = normTel(d?.tel); if (!m && !t) return [];
  return db.prepare("SELECT path, data FROM docs WHERE path GLOB 'dossiers/*/c/*' AND path NOT GLOB 'dossiers/*/c/*/*' AND path != ?").all(path)
    .map(r => { try { return { path: r.path, d: JSON.parse(r.data) }; } catch { return null; } })
    .filter(x => x && !x.d.demo && !x.d.anonymiseAt && ((m && normMail(x.d.email) === m) || (t && normTel(x.d.tel) === t)));
}
const isOdooUid = (uid) => !!db.prepare("SELECT 1 FROM docs WHERE path GLOB ? AND json_extract(data, '$.source') = 'odoo' LIMIT 1").get(`dossiers/${uid}/c/*`);
function whoOf(req) {
  const c = cookies(req);
  let id = ID_RE.test(c.mc_id || "") ? c.mc_id : null;
  // a candidate received from Odoo is reached only through a personal link that was not revoked (cookie mc_lien)
  if (id && isOdooUid(id) && !PARCOURS.accesValide(id, c.mc_lien)) id = null;
  let admin = false;
  if (c.mc_admin) { const r = q.sessGet.get(c.mc_admin); admin = !!r && r.expires > Date.now(); }
  return { id, admin };
}
// small in-memory rate limiter: key -> timestamps
const hits = new Map();
function limited(key, max, windowMs) {
  const now = Date.now(), arr = (hits.get(key) || []).filter(t => now - t < windowMs);
  if (arr.length >= max) { hits.set(key, arr); return true; }
  arr.push(now); hits.set(key, arr); return false;
}
setInterval(() => { const now = Date.now(); for (const [k, v] of hits) if (!v.some(t => now - t < 86400000)) hits.delete(k); q.sessGc.run(now); }, 3600000).unref();
const isPlainObject = (v) => v && typeof v === "object" && !Array.isArray(v);
// "__proto__", "constructor", "prototype" are never merged: JSON.parse makes "__proto__" an own key, and merging it
// would modify Object.prototype for the whole process (prototype pollution by any candidate)
const UNSAFE_KEYS = new Set(["__proto__", "constructor", "prototype"]);
function merge(a, b) { for (const k of Object.keys(b)) { if (UNSAFE_KEYS.has(k)) continue; const v = b[k]; if (isPlainObject(v) && Object.hasOwn(a, k) && isPlainObject(a[k])) merge(a[k], v); else a[k] = v; } return a; }
const sha = (s) => crypto.createHash("sha256").update(s).digest();

/* --------------------------------------------------------------------- db api */
function dbOp(body, who) {
  const { op, path: p } = body;
  if (op === "list") {
    if (!checkPath(p, false)) return [400, "invalid_argument"];
    const docs = q.list.all(p).filter(r => canRead(r.path, who)).map(r => ({ id: r.path.split("/").pop(), data: JSON.parse(r.data) }));
    return [200, { docs }];
  }
  if (op === "getMany") {
    if (!who.admin) return [403, "not_granted"];
    const paths = body.paths;
    if (!Array.isArray(paths) || paths.length > 100 || paths.some(p => typeof p !== "string" || !checkPath(p, true))) return [400, "invalid_argument"];
    const docs = paths.map(path => {
      const r = q.get.get(path);
      return r ? { path, exists: true, data: JSON.parse(r.data) } : { path, exists: false };
    });
    return [200, { docs }];
  }
  if (!checkPath(p, true)) return [400, "invalid_argument"];
  const parent = p.split("/").slice(0, -1).join("/");
  if (op === "get") {
    if (!canRead(p, who)) return [200, { exists: false }];
    const r = q.get.get(p); return [200, r ? { exists: true, data: JSON.parse(r.data) } : { exists: false }];
  }
  if (!canWrite(p, who)) return [403, "invalid_argument"];
  if (op === "delete") {
    // Matine policy: a candidate never deletes anything of their application (dossier, its index, any sub-document);
    // erasure is a « demande de suppression » handled by a recruiter (routes/suppression.js). The candidate page never
    // deletes: only the recruiter space does.
    if (!who.admin) return [403, "not_granted"];
    q.del.run(p); bump();
    // the recruiter deletes a candidate's whole dossier (its index document): the candidate account goes with it (RGPD)
    const m = /^dossiers\/([a-f0-9]{32})$/.exec(p); if (m && who.admin) { q.accDel.run(m[1]); purgePipelineOfUid(db, m[1]); }
    return [200, { ok: true }];
  }
  if (op === "acquire") {
    const now = Date.now(), ttl = Math.min(600000, Math.max(1000, Number(body.ttlMs) || 30000)), holder = String(body.holder || "").slice(0, 100);
    const l = q.leaseGet.get(p);
    if (l && l.expires > now && l.holder !== holder) return [200, { acquired: false, expiresAt: new Date(l.expires).toISOString() }];
    q.leasePut.run(p, holder, now + ttl); return [200, { acquired: true, holder, expiresAt: new Date(now + ttl).toISOString() }];
  }
  if (op !== "set" && op !== "update") return [400, "invalid_argument"];
  if (!isPlainObject(body.data)) return [400, "invalid_argument"];
  const cur = q.get.get(p);
  const prev = cur ? JSON.parse(cur.data) : null;
  let data;
  if (op === "update") { if (!cur) return [400, "invalid_argument"]; data = merge(JSON.parse(cur.data), body.data); }
  else data = body.data;
  if (!who.admin && !rdvChangeAllowed(prev, data)) return [400, "invalid_argument"];
  // the candidate's index (dossiers/<uid>) lists their applications for the recruiter: a candidate may add or update an
  // entry, never remove one (rewriting the index empty would hide an application)
  if (!who.admin && /^dossiers\/[a-f0-9]{32}$/.test(p) && prev?.etats) data = { ...data, etats: { ...prev.etats, ...(isPlainObject(data.etats) ? data.etats : {}) } };
  if (!who.admin) guardInterview(p, prev, data); // may restore or drop fields: before the document is serialised
  if (estDocCandidat(p)) data = avecNomMajuscules(data); // the candidate's surname is stored in capitals, whoever writes it
  const text = JSON.stringify(data);
  if (text.length > MAX_DOC) return [400, "invalid_argument"];
  if (!cur && !who.admin) { // a candidate may hold at most 20 documents
    const base = "dossiers/" + who.id;
    if (q.countPrefix.get(base, base.replace(/[\\%_]/g, "\\$&") + "/%").n >= 20) return [400, "quota_exceeded"];
  }
  q.put.run(p, parent, text, Date.now()); bump();
  detectEvents(p, prev, data);
  return [200, { ok: true }];
}

/* A candidate may only pick one of the slots the recruiter proposed: nothing else in the appointment can change. */
function rdvChangeAllowed(prev, next) {
  const a = prev?.rdv ?? null, b = next?.rdv ?? null;
  if (JSON.stringify(a) === JSON.stringify(b)) return true;
  if (!a || !b || a.statut !== "propose" || b.statut !== "confirme") return false;
  const free = new Set(["choisi", "statut", "confirmeAt"]);
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const k of keys) if (!free.has(k) && JSON.stringify(a[k]) !== JSON.stringify(b[k])) return false;
  return Array.isArray(a.creneaux) && a.creneaux.includes(b.choisi);
}

/* ------------------------------------------------------------ interview time limit (enforced here, not by the browser)
   The interview clock belongs to the server: "ivServeur" = { debut, fin, maxMin } (ms), set once, when the interview
   starts, and never changed by the candidate (a reload or a network cut does not restart it).
   After fin + a small network grace, no new answer is accepted: answers beyond those already stored are dropped and
   counted (reponsesRefusees), and the stored answers cannot be rewritten. Closing the interview stays possible.
   Settings: campaign field dureeMaxEntretienMin, else INTERVIEW_MAX_MIN (20); INTERVIEW_GRACE_SEC (30). */
const IV_MAX_MIN = Number(process.env.INTERVIEW_MAX_MIN) || 20;
const IV_GRACE_MS = (Number(process.env.INTERVIEW_GRACE_SEC) || 30) * 1000;
const TEST_CLOCK = process.env.TEST_CLOCK === "1"; // automated tests only: lets a test move the server clock forward
let clockOffset = 0;
const nowMs = () => Date.now() + clockOffset;
const setClockOffset = (ms) => { clockOffset = Number(ms) || 0; }; // the test clock (TEST_CLOCK), set from routes/candidat.js
const DOSSIER_RE = /^dossiers\/([a-f0-9]{32})\/c\/([^/]+)$/;
function ivMaxMin(campId) {
  const v = Number(docData("campagnes/" + campId)?.dureeMaxEntretienMin);
  return v >= 5 && v <= 90 ? v : IV_MAX_MIN;
}
const ivStamp = (campId) => { const debut = nowMs(), maxMin = ivMaxMin(campId); return { debut, fin: debut + maxMin * 60000, maxMin }; };
const ivLog = (d) => Array.isArray(d?.transcript) && d.transcript.length ? d.transcript : Array.isArray(d?.iv?.log) ? d.iv.log : [];
// candidate answers are replaced by the ones already stored (prevAns, same order); any answer beyond them is dropped
function freezeAnswers(log, prevAns) {
  const out = []; let k = 0;
  for (const m of log) {
    if (m?.who !== "cand") out.push(m);
    else if (k < prevAns.length) out.push(prevAns[k++]);
  }
  return out;
}
function guardInterview(p, prev, data) {
  const m = DOSSIER_RE.exec(p); if (!m) return;
  if (prev?.ivServeur) data.ivServeur = { ...prev.ivServeur }; else delete data.ivServeur; // server-owned field
  if (prev?.mailFinParcours) data.mailFinParcours = prev.mailFinParcours; else delete data.mailFinParcours; // server-owned (4.17.0)
  // the recruitment stage is moved by the recruiter only: a candidate's write can never change it
  if (prev?.etape) data.etape = prev.etape; else delete data.etape;
  // the questions of the reasoning test are drawn by the server (/api/lt/start): never chosen by the candidate
  if (prev?.ltServeur) data.ltServeur = prev.ltServeur; else delete data.ltServeur;
  // the provenance of a dossier received from Odoo (and its stored PDF) is written by the server only: a candidate can
  // neither forge an Odoo origin, a link « Ouvrir dans Odoo », another applicant's Odoo id, nor point cvAsset elsewhere
  for (const k of ["doublonAutorise", "source", "odooId", "odooLien", "odooPoste", "odooRecuLe", "odooRetire", "odooSupprime", "odooDiplome", "odooProfil", "odooAnneesExp", "odooAnneesConseil", "odooSource", "cvSource", "cvAsset", "cvTexteSource"]) {
    if (prev && prev[k] !== undefined) data[k] = prev[k]; else if (k === "source" ? data[k] === "odoo" : true) delete data[k];
  }
  if (!data.ivServeur && (data.entretienAt || data.iv || ivLog(data).length)) data.ivServeur = ivStamp(m[2]);
  const S = data.ivServeur;
  if (!S || nowMs() <= S.fin + IV_GRACE_MS) return;
  const prevAns = ivLog(prev).filter(x => x?.who === "cand");
  let refused = 0;
  for (const key of ["transcript", "iv"]) {
    const log = key === "iv" ? data.iv?.log : data.transcript;
    if (!Array.isArray(log)) continue;
    const n = log.filter(x => x?.who === "cand").length;
    refused = Math.max(refused, n - prevAns.length);
    const out = freezeAnswers(log, prevAns);
    if (key === "iv") data.iv.log = out; else data.transcript = out;
  }
  if (refused > 0) { S.reponsesRefusees = (S.reponsesRefusees || 0) + refused; S.dernierRefusAt = nowMs(); }
}

/* ------------------------------------------------------------ settings editable in the recruiter space
   Stored in the "settings" table; each has a default and bounds. Read by the server only. */
const SETTINGS = {
  oral_interviews_max_per_day:              { def: 20, min: 0, max: 1000 },  // oral interviews STARTED per day, all campaigns (0 = no oral interview)
  oral_interviews_max_per_campaign_per_day: { def: 0,  min: 0, max: 1000 },  // optional cap per campaign (0 = none)
  oral_cap_behavior:                        { def: "ecrit", values: ["ecrit", "report"] }, // when the cap is reached: written interview, or come back tomorrow
  monthly_budget_cap:                       { def: 0,  min: 0, max: 100000 }, // euros per month for paid providers (0 = no paid call at all)
  retention_months:                         { def: 12, min: 1, max: 120 },   // applications not hired: anonymised after this many months without activity
  retention_months_vivier:                  { def: 24, min: 1, max: 120 },   // same, when the candidate asked to be kept for other offers
  cv_max_mb:                                { def: 5,  min: 1, max: 20 },    // largest CV accepted (PDF read in the browser; only its text is kept)
  storage_quota_mb:                         { def: 10240, min: 10, max: 100000 }, // hosting quota, for the storage gauge (alert at 80 %)
};
const TZ_REF = process.env.TZ_REF || "Africa/Tunis"; // the day of the quotas starts at midnight in this time zone
function setting(k) {
  const d = SETTINGS[k], raw = q.setGet.get("cfg:" + k)?.v;
  if (raw === undefined) return d.def;
  if (d.values) return d.values.includes(raw) ? raw : d.def;
  const n = Number(raw); return Number.isFinite(n) ? Math.min(d.max, Math.max(d.min, Math.round(n))) : d.def;
}
const allSettings = () => Object.fromEntries(Object.keys(SETTINGS).map(k => [k, setting(k)]));
const dayOf = (ms) => new Intl.DateTimeFormat("en-CA", { timeZone: TZ_REF, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(ms));

/* ------------------------------------------------------------ daily cap of oral interviews (lot C)
   A place is reserved when an oral interview starts, inside one SQLite transaction (BEGIN IMMEDIATE), so two
   simultaneous starts cannot exceed the cap. Resuming the same interview reuses its place. A session abandoned in its
   first 2 minutes (no answer given) gives its place back. */
const ORAL_FREE_MS = 2 * 60000;
const qo = {
  get: db.prepare("SELECT key, day, started, released FROM oral_sessions WHERE key = ?"),
  put: db.prepare("INSERT INTO oral_sessions(key, day, camp, uid, started) VALUES(?, ?, ?, ?, ?)"),
  reuse: db.prepare("UPDATE oral_sessions SET day = ?, started = ?, released = NULL WHERE key = ?"),
  release: db.prepare("UPDATE oral_sessions SET released = ? WHERE key = ? AND released IS NULL"),
  countDay: db.prepare("SELECT COUNT(*) AS n FROM oral_sessions WHERE day = ? AND released IS NULL"),
  countCamp: db.prepare("SELECT COUNT(*) AS n FROM oral_sessions WHERE day = ? AND camp = ? AND released IS NULL"),
  young: db.prepare("SELECT key, uid, camp, started FROM oral_sessions WHERE day = ? AND released IS NULL AND started > ?"),
  byCamp: db.prepare("SELECT camp, COUNT(*) AS n FROM oral_sessions WHERE day = ? AND released IS NULL GROUP BY camp"),
};
const hasAnswer = (uid, camp) => ivLog(docData(`dossiers/${uid}/c/${camp}`)).some(m => m?.who === "cand");
// sessions started 2 to 10 minutes ago with no answer: abandoned at the start, their place is freed
function sweepOral(now) {
  for (const s of qo.young.all(dayOf(now), now - 10 * 60000)) if (now - s.started > ORAL_FREE_MS && !hasAnswer(s.uid, s.camp)) qo.release.run(now, s.key);
}
function reserveOral(uid, camp) {
  const now = nowMs(), day = dayOf(now), key = uid + "__" + camp;
  sweepOral(now);
  db.exec("BEGIN IMMEDIATE");
  try {
    const cur = qo.get.get(key);
    if (cur && cur.released == null) { db.exec("COMMIT"); return { ok: true, resumed: true }; }
    const max = setting("oral_interviews_max_per_day"), maxCamp = setting("oral_interviews_max_per_campaign_per_day");
    const used = qo.countDay.get(day).n, usedCamp = qo.countCamp.get(day, camp).n;
    if (used >= max || (maxCamp > 0 && usedCamp >= maxCamp)) { db.exec("COMMIT"); return { ok: false, behavior: setting("oral_cap_behavior"), used, max }; }
    if (cur) qo.reuse.run(day, now, key); else qo.put.run(key, day, camp, uid, now);
    db.exec("COMMIT");
    return { ok: true, used: used + 1, max };
  } catch (e) { db.exec("ROLLBACK"); throw e; }
}
function releaseOral(uid, camp) {
  const key = uid + "__" + camp, s = qo.get.get(key);
  if (!s || s.released != null || nowMs() - s.started > ORAL_FREE_MS || hasAnswer(uid, camp)) return false;
  qo.release.run(nowMs(), key); return true;
}
/* paid providers (none today): any future paid call must ask paidAllowed() first and record its cost */
const qp = {
  month: db.prepare("SELECT provider, cost_cents, units FROM provider_usage WHERE month = ?"),
  add: db.prepare("INSERT INTO provider_usage(month, provider, cost_cents, units) VALUES(?, ?, ?, ?) ON CONFLICT(month, provider) DO UPDATE SET cost_cents = cost_cents + excluded.cost_cents, units = units + excluded.units"),
};
const monthOf = (ms) => dayOf(ms).slice(0, 7);
function paidAllowed(estCents) {
  const cap = setting("monthly_budget_cap") * 100, spent = qp.month.all(monthOf(nowMs())).reduce((s, r) => s + r.cost_cents, 0);
  return cap > 0 && spent + estCents <= cap;
}
function recordPaid(provider, cents, units = 1) { qp.add.run(monthOf(nowMs()), provider, Math.round(cents), units); }

/* ------------------------------------------------------------ storage, backups, retention (lot E, see ops.js) */
const deleteAssetsOf = (uid) => { for (const a of q.assetsOf.all(uid)) { try { fs.rmSync(path.join(UPLOADS, a.id), { force: true }); } catch {} q.assetDel.run(a.id); } };
// some files only (one application of a person who has others): CV, identity photos, clips of that application
const deleteAssetIds = (ids) => { for (const id of new Set(ids.filter(x => /^[A-Za-z0-9_-]{6,80}$/.test(String(x || ""))))) { try { fs.rmSync(path.join(UPLOADS, id), { force: true }); } catch {} q.assetDel.run(id); } };
function storage() {
  const dbBytes = ["", "-wal", "-shm"].reduce((s, x) => { try { return s + fs.statSync(path.join(DATA_DIR, "recrutement.sqlite" + x)).size; } catch { return s; } }, 0);
  const uploads = dirSize(UPLOADS), clips = dirSize(CLIPS_DIR), logs = dirSize(LOG.dir);
  const app = dirSize(HERE, (p) => [DATA_DIR, CLIPS_DIR, path.join(HERE, ".git"), path.join(HERE, "tests")].includes(p));
  // backups: the photos are hard links (no extra space), only the compressed databases count
  const backups = BACKUP_DIR ? dirSize(path.dirname(BACKUP_DIR), (p, e) => e.isDirectory() && e.name === "uploads") : 0;
  const parts = { base: dbBytes, photos: uploads, videos_avatar: clips, journaux: logs, application: app, sauvegardes: backups };
  const used = Object.values(parts).reduce((a, b) => a + b, 0), cands = q.allDossiers.all().length;
  return { quotaBytes: setting("storage_quota_mb") * 1048576, usedBytes: used, parts, candidates: cands, perCandidateBytes: cands ? Math.round((dbBytes + uploads) / cands) : null };
}
function runBackup() {
  if (!BACKUP_DIR) return null;
  try { return backupNow({ db, dataDir: DATA_DIR, backupDir: BACKUP_DIR, day: dayOf(nowMs()), log: LOG.log }); }
  catch (e) { return { error: String(e.message).slice(0, 200) }; }
}
function runRetention() {
  const r = retentionScan(db, { months: setting("retention_months"), monthsPool: setting("retention_months_vivier"), now: nowMs() });
  for (const it of r.due) if (anonymiseApplication(db, it, deleteAssetsOf)) LOG.log("info", "retention_anonymised", { key: it.key });
  if (r.due.length) bump();
  return r;
}
/* writes made by another process (scripts/eval-import.js over SSH) are noticed within 2 s: the open pages refresh */
let dataVersion = db.prepare("PRAGMA data_version").get().data_version;
setInterval(() => { try { const v = db.prepare("PRAGMA data_version").get().data_version; if (v !== dataVersion) { dataVersion = v; bump(); } } catch {} }, 2000).unref();
setTimeout(() => { runBackup(); runRetention(); }, 5000).unref();
setInterval(() => { runBackup(); runRetention(); }, 3600000).unref(); // a backup per day (the first check after midnight), retention hourly

/* ------------------------------------------------------------ candidate view (API + webhooks) */
function identityStatus(d) {
  if (d.consentement?.photo === undefined) return { status: "not_applicable" };
  if (!d.consentement.photo) return { status: "declined" };
  const n = (d.identite?.photos || []).length;
  return { status: n ? "photos_to_compare" : d.identite?.cameraIndisponible ? "camera_unavailable" : "pending", photos: n };
}
function candidateView(key, opts = {}) {
  const [uid, campId] = String(key).split("__");
  if (!uid || !campId || !checkPath(`dossiers/${uid}/c/${campId}`, true)) return null;
  const d = docData(`dossiers/${uid}/c/${campId}`); if (!d) return null;
  const ev = docData("evaluations/" + key) || {};
  const camp = docData("campagnes/" + campId);
  const cles = docData("config/logique")?.cles || null;
  const sc = scoreCandidate(d, ev, camp, cles);
  const out = {
    id: key,
    campaign: { id: campId, title: camp?.titre || d.campagne || "", contract_type: camp?.typeContrat || "stage_pfe" },
    experience: d.experience || "", current_position: d.poste || "", notice_period: d.preavis || "",
    first_name: d.prenom || "", last_name: d.nom || "", email: d.email || "", phone: d.tel || "",
    school: d.ecole || "", degree_level: d.niveau || "", specialty: d.specialite || "", subjects: Array.isArray(d.sujets) ? d.sujets : [], source: d.source || "",
    status: d.statut || null, recruitment_stage: d.etape ? { index: d.etape.index, label: d.etape.label, since: d.etape.at } : null, created_at: d.createdAt || null, applied_at: d.candidatureAt || null, completed_at: d.termineAt || null,
    score: { global: sc.score, complete: sc.complete, missing: sc.missing, components: sc.components },
    recommendation: { code: sc.reco, label: RECO[sc.reco] },
    decision: { status: ev.decision?.statut || "En attente", comment: ev.decision?.commentaire || "", updated_at: ev.decision?.at || null },
    manager_interview: d.rdv ? { status: d.rdv.statut, slot: d.rdv.choisi || null, proposed: d.rdv.creneaux || [], duration_min: d.rdv.duree || null, mode: d.rdv.mode || "", location: d.rdv.lieu || "" } : null,
    identity_check: identityStatus(d),
    integrity: d.integrite || {},
  };
  if (ev.eval) out.evaluation = {
    summary: ev.eval.synthese, strengths: ev.eval.forts, watch_points: ev.eval.vigilance, gaps: ev.eval.lacunes,
    argument: ev.eval.argumentaire, manager_questions: ev.eval.questions_manager,
    criteria: (ev.eval.criteres || []).map(c => ({ id: c.id, score: c.note, justification: c.justification })),
  };
  if (opts.transcript) out.transcript = (d.transcript || []).map(m => ({ speaker: m.who === "ai" ? "lina" : "candidate", part: m.part, text: m.text, typed: !!m.typed }));
  return out;
}

/* ---------------------------------------------------------------- webhooks
   Signed POST: header X-Matine-Signature = "sha256=" + HMAC-SHA256(secret, timestamp + "." + body),
   X-Matine-Timestamp = unix seconds (reject old ones to stop replays). Retries after 30 s and 5 min. */
const WEBHOOK_EVENTS = ["candidate.completed", "candidate.evaluated", "candidate.decision", "interview.scheduled"];
const RETRY_DELAYS = [30000, 300000];
function validWebhookUrl(u) {
  try { const x = new URL(u); return x.protocol === "https:" || (process.env.WEBHOOK_ALLOW_HTTP === "true" && x.protocol === "http:"); } catch { return false; }
}
/* 4.17.0 (administrator, 10 December 2026): when a candidate completes the path (interview with Lina and reasoning test),
   the platform itself e-mails a confirmation (template « fin_parcours », editable by the recruiter). Once per dossier
   (field mailFinParcours, server-owned), never for a demo dossier; the outcome is journaled without the address. */
async function mailFinParcours(p) {
  const d = docData(p); if (!d || d.demo || d.mailFinParcours || !MAIL_ON || !EMAIL_RE.test(String(d.email || ""))) return;
  const raw = db.prepare("SELECT v FROM settings WHERE k = 'modeles_email'").get()?.v || null, M = modelesDe(raw), m = M.fin_parcours;
  const camp = docData("campagnes/" + p.split("/")[3]);
  const v = { prenom: String(d.prenom || "").replace(/[\r\n<>]/g, " ").trim().slice(0, 60), poste: String(camp?.titre || d.campagne || "").replace(/^Odoo\s*·\s*/, ""), signature: M.signature };
  const fill = (t) => String(t || "").replace(/\{([a-z_]+)\}/g, (x, k) => v[k] ?? "");
  // marked before sending: a second completion event never sends twice
  const cur = docData(p); if (!cur || cur.mailFinParcours) return;
  q.put.run(p, p.split("/").slice(0, -1).join("/"), JSON.stringify({ ...cur, mailFinParcours: { at: new Date().toISOString(), statut: "en_cours" } }), Date.now());
  const ok = await sendMail(String(d.email).trim(), fill(m.objet), fill(m.corps)).catch(() => false);
  const now2 = docData(p); if (now2) { q.put.run(p, p.split("/").slice(0, -1).join("/"), JSON.stringify({ ...now2, mailFinParcours: { at: new Date().toISOString(), statut: ok ? "envoye" : "echec" } }), Date.now()); bump(); }
  journal("plateforme", "mail_fin_parcours", opaqueId(p.split("/")[1] + "__" + p.split("/")[3], ADMIN_PASSWORD), ok ? "e-mail de fin de parcours envoyé" : "e-mail de fin de parcours : échec de l’envoi");
}
function detectEvents(p, prev, next) {
  const s = p.split("/");
  if (s[0] === "dossiers" && s[2] === "c" && s.length === 4) {
    const key = s[1] + "__" + s[3];
    if (next.statut === "termine" && prev?.statut !== "termine") { emit("candidate.completed", key); mailFinParcours(p).catch(() => {}); }
    if (next.rdv?.statut === "confirme" && prev?.rdv?.statut !== "confirme") emit("interview.scheduled", key);
  }
  if (s[0] === "evaluations" && s.length === 2) {
    if (next.eval?.at && next.eval.at !== prev?.eval?.at) emit("candidate.evaluated", s[1]);
    if (next.decision?.statut && next.decision.statut !== (prev?.decision?.statut || "En attente")) emit("candidate.decision", s[1]);
  }
}
function emit(event, key, force) {
  const wh = getSetting("webhook");
  if (!wh?.url || !(force || (wh.active && (wh.events || []).includes(event)))) return false;
  const data = key ? candidateView(key) : { message: "Test de webhook Matine Recrutement IA" };
  if (!data) return false;
  const id = crypto.randomUUID();
  deliver({ id, event, url: wh.url, secret: wh.secret || "", body: JSON.stringify({ id, event, created_at: new Date().toISOString(), data }), attempt: 1, created: Date.now() });
  return true;
}
async function deliver(job) {
  const ts = String(Math.floor(Date.now() / 1000));
  const sig = crypto.createHmac("sha256", job.secret).update(ts + "." + job.body).digest("hex");
  let code = null, ok = false;
  try {
    const r = await fetch(job.url, { method: "POST", redirect: "manual", signal: AbortSignal.timeout(10000), body: job.body,
      headers: { "content-type": "application/json", "user-agent": "Matine-Recrutement-Webhook/1.0", "x-matine-event": job.event, "x-matine-delivery": job.id, "x-matine-timestamp": ts, "x-matine-signature": "sha256=" + sig } });
    code = r.status; ok = r.status >= 200 && r.status < 300;
  } catch {}
  const last = job.attempt > RETRY_DELAYS.length;
  q.logPut.run(job.id, job.event, job.url, ok ? "delivered" : last ? "failed" : "retrying", code, job.attempt, job.created, Date.now());
  if (!ok && !last) setTimeout(() => deliver({ ...job, attempt: job.attempt + 1 }), RETRY_DELAYS[job.attempt - 1]);
}

/* -------------------------------------------------------------- REST API v1
   Authorization: Bearer mk_<40 hex>. Keys are created in the recruiter space (tab Intégrations) and stored hashed. */
const KEY_RE = /^Bearer\s+(mk_[a-f0-9]{40})$/;
// REST API v1: routes/api-externe.js

/* ---------------------------------------------------------------- claude api */
const HAS_KEY = !!(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN);
// short per-request timeout + one SDK retry: the page retries too, then falls back to scripted questions
// The SDK (about 19 MB) is an optional dependency: it is only installed, and only loaded, when a key is configured.
let Anthropic = null;
if (HAS_KEY) {
  try { Anthropic = (await import("@anthropic-ai/sdk")).default; }
  catch { console.error("Clé API présente mais le SDK @anthropic-ai/sdk n'est pas installé : lancez npm ci (sans --omit=optional). Mode gratuit en attendant."); }
}
const anthropic = Anthropic ? new Anthropic({ timeout: 40000, maxRetries: 1 }) : null;
const MODEL_INTERVIEW = process.env.CLAUDE_MODEL_INTERVIEW || MODEL; // optional faster model for Lina's turns
const EFFORT = { quick: "low", default: "medium", complex: "high" };
const LINA_PREFIX = "Tu es Lina, intervieweuse IA de Matine Consulting";
// A candidate may only drive the interview (Lina's turns), only while their interview is open, and within limits.
function candidateMayAsk(who, prompt) {
  if (!who.id || !prompt.startsWith(LINA_PREFIX) || prompt.length > 60000) return false;
  return q.ownDossiers.all("dossiers/" + who.id + "/c").some(r => JSON.parse(r.data).statut === "presel");
}
function parseJsonText(t) {
  const s = t.indexOf("{"), e = t.lastIndexOf("}");
  if (s < 0 || e <= s) return undefined;
  try { return JSON.parse(t.slice(s, e + 1)); } catch { return undefined; }
}
async function sampleOp(body, who) {
  const prompt = typeof body.prompt === "string" ? body.prompt : "";
  if (!prompt || prompt.length > 300000) return [400, "invalid_argument"];
  if (!anthropic) return [503, "not_configured"]; // no API key: say so instead of a vague network error
  if (!who.admin) {
    if (!candidateMayAsk(who, prompt)) return [403, "not_granted"];
    if (limited("sample:" + who.id, 45, 30 * 60000) || limited("sampleday:" + who.id, 150, 86400000)) return [429, "rate_limited"];
  }
  const tier = EFFORT[body.tier] ? body.tier : "default";
  const params = {
    model: tier === "quick" ? MODEL_INTERVIEW : MODEL,
    max_tokens: tier === "quick" ? 4000 : 16000,
    output_config: { effort: EFFORT[tier] },
    messages: [{ role: "user", content: prompt }],
  };
  if (body.json) params.system = "Réponds uniquement avec un objet JSON valide, sans aucun texte avant ou après et sans bloc de code.";
  let resp;
  try {
    resp = USE_FALLBACKS
      ? await anthropic.beta.messages.create({ ...params, betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" })
      : await anthropic.messages.create(params);
  } catch (e) {
    if (e instanceof Anthropic.RateLimitError) return [429, "rate_limited"];
    if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) { LOG.log("error", "ai_auth_failed"); return [503, "unavailable"]; }
    if (e instanceof Anthropic.BadRequestError) { LOG.log("error", "ai_bad_request", { message: String(e.message).slice(0, 200) }); return [502, "unavailable"]; }
    if (e instanceof Anthropic.APIError) { LOG.log("error", "ai_error", { status: e.status }); return [502, "unavailable"]; }
    LOG.log("error", "ai_unreachable", { message: String(e?.message).slice(0, 120) }); return [502, "unavailable"];
  }
  if (resp.stop_reason === "refusal") return [422, "refusal"];
  const text = resp.content.filter(b => b.type === "text").map(b => b.text).join("").trim();
  if (!text) return [502, "empty"];
  if (!body.json) return [200, { text }];
  const value = parseJsonText(text);
  if (value === undefined) return [502, "invalid_json"];
  return [200, { text, json: value }];
}

/* ------------------------------------------------------------------- assets */
const MAX_ASSET = 20 * 1024 * 1024;
const MEDIA = /^(video|audio)\/[a-z0-9.+-]+$/;
const IMAGE = /^image\/(jpeg|png|webp)$/; // identity-check photos (no SVG: it could carry scripts)
const MAX_IMAGE = 5 * 1024 * 1024;
const AVATAR_DIR = path.join(DATA_DIR, "avatar");
function avatarFile() {
  try {
    const f = fs.readdirSync(AVATAR_DIR).find(n => /^portrait\.(jpeg|png|webp)$/.test(n)); if (!f) return null;
    const file = path.join(AVATAR_DIR, f); return { file, type: "image/" + f.split(".")[1], v: Math.round(fs.statSync(file).mtimeMs).toString(36) };
  } catch { return null; }
}
// type of an image from its first bytes (magic numbers)
function realImageType(b) {
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.length > 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (b.length > 12 && b.subarray(0, 4).toString("latin1") === "RIFF" && b.subarray(8, 12).toString("latin1") === "WEBP") return "image/webp";
  return null;
}
/* Blind review of identity photos (v3, lot A2): for the recruiter, a candidate's identity photo stays hidden until the
   score of that application is validated (or corrected) by a recruiter. Before that, it opens only through an explicit
   « Afficher la photo », journaled (who, when, which application by its opaque id), valid one hour for that application. */
/* reasoning-test bank (banques/logique.json): read once; its keys are copied into config/logique by migration 006 */
let LOGIC_BANK = null;
function logicBank() {
  if (!LOGIC_BANK) { try { LOGIC_BANK = JSON.parse(fs.readFileSync(path.join(HERE, "banques", "logique.json"), "utf8")).items || []; } catch { LOGIC_BANK = []; } }
  return LOGIC_BANK;
}
/* draw of the reasoning test, by the server (v3, security review): N questions balanced across the 4 categories (1 or
   2 each for 6), level from the campaign or the candidate's degree, campaign exclusions applied; the options of each
   question are shuffled for this candidate (perm[served index] = index in the bank). Stored in the dossier as
   « ltServeur », which the candidate cannot write; scoring only counts these questions. */
// at start: a question added to the bank later gets its key in config/logique (an existing key is never changed)
(function syncLogicKeys() {
  try {
    const r = q.get.get("config/logique"), d = r ? JSON.parse(r.data) : {}; d.cles ??= {};
    let n = 0; for (const it of logicBank()) if (typeof it.r === "number" && typeof d.cles[it.id] !== "number") { d.cles[it.id] = it.r; n++; }
    if (n) { q.put.run("config/logique", "config", JSON.stringify(d), Date.now()); LOG.log("info", "logic_keys_added", { n }); }
  } catch (e) { LOG.log("error", "logic_keys_failed", { msg: e.message }); }
})();
const shuffleArr = (a) => { const b = [...a]; for (let i = b.length - 1; i > 0; i--) { const j = crypto.randomInt(i + 1); [b[i], b[j]] = [b[j], b[i]]; } return b; };
function drawTest(camp, d) {
  const n = Math.min(12, Math.max(4, Number(camp?.nbQuestionsTest) || 6));
  const lvl = camp?.niveauTest && camp.niveauTest !== "auto" ? camp.niveauTest : (d?.niveau === "bac5" ? "avance" : "standard");
  const excl = new Set(Array.isArray(camp?.testExclues) ? camp.testExclues : []);
  const cats = shuffleArr(["S", "N", "P", "V"]), pools = {};
  for (const c of cats) for (const l of [1, 2]) pools[c + l] = shuffleArr(logicBank().filter(x => x.cat === c && x.lvl === l && !excl.has(x.id)));
  const out = [];
  for (let k = 0; k < n; k++) { const c = cats[k % 4], want = lvl === "avance" && k % 3 !== 0 ? 2 : 1; const it = pools[c + want].shift() || pools[c + (3 - want)].shift(); if (it) out.push(it); }
  return { items: out.map(it => ({ id: it.id, perm: shuffleArr(it.o.map((_, i) => i)) })), niveau: lvl, at: new Date(nowMs()).toISOString() };
}
const servedItems = (lt) => lt.items.map(({ id, perm }) => { const it = logicBank().find(x => x.id === id); return it ? { id, cat: it.cat, lvl: it.lvl, q: it.q, o: perm.map(i => it.o[i]) } : null; }).filter(Boolean);
/* =================== recruitment pipeline v2 (part 1, PIPELINE_V2_ENABLED) ===================
   Stages, decisions, versioned feedback, prepared e-mails and interviewer accounts live in their own tables
   (migration 008): a candidate can never read them. THE ATS NEVER SENDS AN E-MAIL: drafts wait in a queue, the recruiter
   copies them and marks them sent by hand (part 2: Odoo sends them after the recruiter's click). */
const PS = makeStore({ db, docData, putDoc: (p, data) => q.put.run(p, p.split("/").slice(0, -1).join("/"), data, Date.now()), bump: () => bump(),
  journal: (...a) => journal(...a), opaque: (k) => opaqueId(k, ADMIN_PASSWORD), publicUrl: () => PUBLIC_URL || siteBase() });
/* the site address for the links of prepared e-mails when PUBLIC_URL is not set: the one the recruiter uses (as the
   other links of the platform), remembered in settings so that the MCP scripts (no request) use it too */
let SITE_BASE = null;
const siteBase = () => SITE_BASE ??= (db.prepare("SELECT v FROM settings WHERE k = 'public_base'").get()?.v || "");
function rememberBase(req) {
  if (PUBLIC_URL) return; const b = publicBase(req);
  // https only (http for a local address): this address goes into the links of the e-mails sent to candidates
  if (!/^(https:\/\/[A-Za-z0-9.-]+(:\d+)?|http:\/\/(localhost|127\.0\.0\.1)(:\d+)?)$/.test(b) || b === siteBase()) return;
  SITE_BASE = b; db.prepare("INSERT INTO settings(k, v) VALUES('public_base', ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v").run(b);
}
/* =================== Odoo → platform synchronisation (ODOO_SYNC_ENABLED, read only) ===================
   ODOO_URL, ODOO_DB, ODOO_USER, ODOO_PASSWORD (the administrator fills them in the server's .env), ODOO_SYNC_SINCE (start
   date: only applicants created from then on; former name ODOO_DEPUIS), ODOO_SYNC_MINUTES (default 5; former name
   ODOO_TOUTES_LES_MINUTES). Nothing is ever written to Odoo. */
const ODOO_SINCE = process.env.ODOO_SYNC_SINCE || process.env.ODOO_DEPUIS || "";
const APP_KEY_RE = /^([a-f0-9]{32})__([A-Za-z0-9_-]{1,64})$/; // « uid__campaign »
// opinion on the CV (lot 2): proposed by the platform (avis-cv.js, referentiels/), validated by the recruiter
const AVIS = makeAvisStore({ db, docData, dataDir: DATA_DIR, journal: (...a) => journal(...a), opaque: (k) => opaqueId(k, ADMIN_PASSWORD),
  onValide: (key, vers) => { if (vers === "eligible") PARCOURS.lienPour(key); } }); // an eligible candidate gets a personal link at once
// preliminary CV score (rules, no AI) and archiving by the recruiter: score-store.js, routes/contacts.js
const SCORES = makeScoreStore({ db, docData, dataDir: DATA_DIR, journal: (...a) => journal(...a), opaque: (k) => opaqueId(k, ADMIN_PASSWORD) });
// lot 4: personal link (no account) and booking of the interview with Lina, for the candidates received from Odoo
const SUIVI = { liste: () => makeSuivi({ db, docData, PARCOURS, now: () => nowMs() }).liste() }; // « Suivi des entretiens », read only (PARCOURS is defined just below)
const PARCOURS = makeParcours({ db, docData, now: () => nowMs(), journal: (...a) => journal(...a), opaque: (k) => opaqueId(k, ADMIN_PASSWORD),
  publicBase: () => PUBLIC_URL || (() => { try { return db.prepare("SELECT v FROM settings WHERE k = 'public_base'").get()?.v || ""; } catch { return ""; } })(),
  oralCap: () => setting("oral_interviews_max_per_day") });
const ODOO_SYNC = ODOO ? makeOdooSync({ db, docData, putDoc: (p, data) => q.put.run(p, p.split("/").slice(0, -1).join("/"), data, Date.now()), bump: () => bump(),
  journal: (...a) => journal(...a), opaque: (k) => opaqueId(k, ADMIN_PASSWORD), uploadsDir: UPLOADS, onDossier: (k, o) => { try { AVIS.proposer(k, o); } catch {} try { SCORES.calculer(k, o); } catch {} }, maxCvBytes: (Number(setting("cv_max_mb")) || 5) * 1048576, log: (e, f) => LOG.log("error", e, f),
  cfg: { url: process.env.ODOO_URL || "", db: process.env.ODOO_DB || "", user: process.env.ODOO_USER || "", password: process.env.ODOO_PASSWORD || "",
    enabled: ODOO_SYNC_ON, autoCampagne: !/^(0|false|no|non)$/i.test(String(process.env.ODOO_AUTO_CAMPAGNE || "").trim()), since: /^\d{4}-\d{2}-\d{2}/.test(ODOO_SINCE) ? String(ODOO_SINCE).slice(0, 10) + " 00:00:00" : "",
    pollMin: Math.min(60, Math.max(1, Number(process.env.ODOO_SYNC_MINUTES || process.env.ODOO_TOUTES_LES_MINUTES) || 5)),
    // ODOO_TOUT_EN_INTERN: every applicant received goes to the internship campaign (the Odoo job is left as it is)
    forceCampagne: () => TOUT_INTERN ? (RECLASS?.cible()?.id || null) : null } }) : null;
/* reclassification into the internship campaign (10 December 2026): the ONLY write in Odoo, the applicant's job
   (odoo-ecriture.js), on the recruiter's click. Switch ODOO_RECLASSEMENT_ENABLED, off by default. */
const ODOO_ECRITURE = makeOdooEcriture({ url: process.env.ODOO_URL || "", db: process.env.ODOO_DB || "", user: process.env.ODOO_USER || "", password: process.env.ODOO_PASSWORD || "",
  enabled: ODOO && FLAG(process.env.ODOO_RECLASSEMENT_ENABLED) });
const RECLASS = ODOO ? makeReclassement({ db, docData, putDoc: (p, data) => q.put.run(p, p.split("/").slice(0, -1).join("/"), data, Date.now()), delDoc: (p) => q.del.run(p),
  bump: () => bump(), journal: (...a) => journal(...a), opaque: (k) => opaqueId(k, ADMIN_PASSWORD), ecriture: ODOO_ECRITURE,
  jobIntern: Number(process.env.ODOO_JOB_INTERN) || 41, avis: AVIS, scores: SCORES }) : null;
// automatic reclassification (ODOO_RECLASSEMENT_AUTO, with ODOO_RECLASSEMENT_ENABLED): after each synchronisation, the
// motivations not yet read are read (read only), then every application with a STRONG internship signal is reclassified
const RECLASS_AUTO = !!RECLASS && FLAG(process.env.ODOO_RECLASSEMENT_AUTO);
const TOUT_INTERN = ODOO && FLAG(process.env.ODOO_TOUT_EN_INTERN); // 10 December 2026: every candidate is an intern on the platform
async function syncPuisReclasse() {
  await ODOO_SYNC.run().catch(() => {});
  if (TOUT_INTERN) { try { const r = await RECLASS.toutEnIntern(); if (r.regroupes) LOG.log("info", "tout_en_intern", { regroupes: r.regroupes, laisses: r.laisses }); } catch (e) { LOG.log("error", "tout_en_intern", { msg: String(e.message).slice(0, 200) }); } }
  if (!RECLASS_AUTO) return;
  try { await ODOO_SYNC.lireMotivations(300); } catch {}
  try { const r = await RECLASS.auto(); if (r.reclasses || r.refuses) LOG.log("info", "reclassement_auto", { reclasses: r.reclasses, refuses: r.refuses }); } catch (e) { LOG.log("error", "reclassement_auto", { msg: String(e.message).slice(0, 200) }); }
}
if (ODOO_SYNC?.configured() && ODOO_SYNC_ON) {
  const every = ODOO_SYNC.status().toutesLesMinutes * 60000;
  setTimeout(() => syncPuisReclasse(), 20000).unref();
  setInterval(() => syncPuisReclasse(), every).unref();
}
const { dossier: plDossier, state: plState, decision: plDecision, templates: plTemplates, feedback: plFeedback, saveFeedback: plSaveFeedback } = PS;
const plMove = (x, to, o) => PS.move(x, to, o), plDecide = (x, etape, d, motif, par) => PS.decide(x, etape, d, motif, par);
// interviewer and pipeline routes: routes/intervieweur.js and routes/recruteur.js
const photoReveals = new Map(); // "uid__camp" -> expiry (ms)
function identityPhotoOf(a) {
  if (!/^image\//.test(a.type)) return null;
  const rows = db.prepare("SELECT path, data FROM docs WHERE parent LIKE ? AND path LIKE ?").all(`dossiers/${a.owner}/c`, `dossiers/${a.owner}/c/%`);
  for (const r of rows) { const d = JSON.parse(r.data); if ((d.identite?.photos || []).some(x => x.id === a.id)) return { uid: a.owner, camp: r.path.split("/")[3] }; }
  return null;
}
// validated = explicitly validated or corrected by a recruiter (an evaluation without status is NOT validated)
function scoreValidated(uid, camp) {
  const r = q.get.get(`evaluations/${uid}__${camp}`); if (!r) return false;
  const e = JSON.parse(r.data).eval; return !!e && ["validee", "corrigee"].includes(e.statutValidation);
}
const journal = (par, outil, cible, resume) => { try { db.prepare("INSERT INTO journal_ecritures(at, par, outil, cible, resume) VALUES(?, ?, ?, ?, ?)").run(Date.now(), String(par).slice(0, 80), String(outil).slice(0, 60), String(cible).slice(0, 80), String(resume).slice(0, 300)); } catch (e) { LOG.log("error", "journal_failed", { msg: e.message }); } };
function sendBlob(req, res, a, cache = "private, max-age=3600") { return sendRange(req, res, path.join(UPLOADS, a.id), a.type, cache); }
// a file with HTTP range support (video seeking)
function sendRange(req, res, file, type, cache) {
  if (!fs.existsSync(file)) return fail(res, 404, "not_found");
  const size = fs.statSync(file).size, range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || "");
  const base = { "content-type": type, "accept-ranges": "bytes", "cache-control": cache, "x-content-type-options": "nosniff" };
  if (range) {
    let start = range[1] === "" ? size - Number(range[2]) : Number(range[1]);
    let end = range[1] === "" || range[2] === "" ? size - 1 : Math.min(Number(range[2]), size - 1);
    if (!(start >= 0 && start <= end)) { res.writeHead(416, { "content-range": `bytes */${size}` }); return res.end(); }
    res.writeHead(206, { ...base, "content-range": `bytes ${start}-${end}/${size}`, "content-length": end - start + 1 });
    return fs.createReadStream(file, { start, end }).pipe(res);
  }
  res.writeHead(200, { ...base, "content-length": size });
  fs.createReadStream(file).pipe(res);
}

/* ------------------------------------------------------------------- server */
const SEC_HEADERS = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "same-origin",
  // one page serves candidates and recruiters: camera and microphone allowed for this site only, nothing else
  "permissions-policy": "microphone=(self), camera=(self), geolocation=(), payment=(), usb=(), display-capture=()",
  "x-frame-options": "SAMEORIGIN",
  ...(COOKIE_SECURE ? { "strict-transport-security": "max-age=15552000; includeSubDomains" } : {}),
};
/* Content-Security-Policy of the page: its single inline script is allowed by its hash, other scripts only from this
   site and cdnjs (xlsx, pdf.js, qrcode); 'wasm-unsafe-eval' for the face-presence detector (WebAssembly). */
let cspCache = { mtime: 0, value: "" };
function cspOf(html, mtime) {
  if (cspCache.mtime === mtime) return cspCache.value;
  const hashes = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map(m => "'sha256-" + crypto.createHash("sha256").update(m[1], "utf8").digest("base64") + "'");
  const value = ["default-src 'self'", `script-src 'self' https://cdnjs.cloudflare.com 'wasm-unsafe-eval' ${hashes.join(" ")}`, "worker-src 'self' blob: https://cdnjs.cloudflare.com",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com", "font-src 'self' https://fonts.gstatic.com data:", "img-src 'self' data: blob:", "media-src 'self' blob:",
    "connect-src 'self' blob: https://cdnjs.cloudflare.com", "object-src 'none'", "base-uri 'self'", "form-action 'self'", "frame-ancestors 'self'"].join("; ");
  cspCache = { mtime, value }; return value;
}
function servePage(res) {
  try {
    const st = fs.statSync(APP_FILE), html = fs.readFileSync(APP_FILE, "utf8");
    res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-cache", ...SEC_HEADERS, "content-security-policy": cspOf(html, st.mtimeMs) });
    res.end(html);
  } catch { res.writeHead(500); res.end("Page introuvable"); }
}
// face-presence detector files, copied into vendor/face by scripts/vendor-face.cjs (MediaPipe itself is a dev dependency)
const MP = path.join(HERE, "vendor", "face");
const VENDOR = {
  "vision_bundle.mjs": [path.join(MP, "vision_bundle.mjs"), "text/javascript; charset=utf-8"],
  "wasm/vision_wasm_internal.js": [path.join(MP, "wasm", "vision_wasm_internal.js"), "text/javascript; charset=utf-8"],
  "wasm/vision_wasm_internal.wasm": [path.join(MP, "wasm", "vision_wasm_internal.wasm"), "application/wasm"],
  "face.tflite": [path.join(HERE, "vendor", "blaze_face_short_range.tflite"), "application/octet-stream"]
};
const CLIPS_DIR = path.resolve(HERE, process.env.CLIPS_DIR || "clips");
let clipsSeen = { at: 0, files: new Set() };
function clipFiles() {
  if (Date.now() - clipsSeen.at < 30000) return clipsSeen.files;
  let files = new Set();
  try { const m = JSON.parse(fs.readFileSync(path.join(CLIPS_DIR, "manifest.json"), "utf8")); files = new Set([...(m.clips || []).map(c => c.fichier), m.loop?.fichier].filter(Boolean)); } catch {}
  clipsSeen = { at: Date.now(), files }; return files;
}
function serveFile(res, file, type) {
  try { const b = fs.readFileSync(file); res.writeHead(200, { "content-type": type, "cache-control": "no-cache", ...SEC_HEADERS }); res.end(b); }
  catch { res.writeHead(500); res.end("Fichier introuvable : " + path.basename(file)); }
}

/* CTX (the shared helpers handed to the route modules of each actor, routes/*.js) is built at the end of this file */
let CTX = null;

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://x"); const p = url.pathname;
  try {
    if (req.method === "GET" && (p === "/" || p === "/index.html")) return servePage(res);
    // the recruiter space has its own address (never reachable from the candidate site), not indexed by search engines
    if (req.method === "GET" && (p === "/recruteur" || p === "/recruteur/")) { res.setHeader("x-robots-tag", "noindex, nofollow"); return servePage(res); }
    if (req.method === "GET" && p === "/claude-shim.js") return serveFile(res, SHIM_FILE, "text/javascript; charset=utf-8");
    if (req.method === "GET" && p === "/relances.js") return serveFile(res, path.join(HERE, "relances.js"), "text/javascript; charset=utf-8");
    if (req.method === "GET" && p === "/anonymise.js") return serveFile(res, path.join(HERE, "anonymise.js"), "text/javascript; charset=utf-8");
    if (req.method === "GET" && p === "/evaluation-regles.js") return serveFile(res, path.join(HERE, "evaluation-regles.js"), "text/javascript; charset=utf-8");
    /* v3 lot D: question banks (versioned in banques/). The reasoning test is served WITHOUT its answer keys. */
    // without the keys AND without the options: the candidate's options come from /api/lt/start, shuffled for them
    if (req.method === "GET" && p === "/api/banques/logique") return json(res, 200, { items: logicBank().map(({ id, cat, lvl, q }) => ({ id, cat, lvl, q })) });
    if (req.method === "GET" && p === "/api/banques/relances") { try { return json(res, 200, JSON.parse(fs.readFileSync(path.join(HERE, "banques", "relances.json"), "utf8"))); } catch { return json(res, 200, { textes: {}, questions: {} }); } }
    if (req.method === "GET" && p === "/healthz") return json(res, 200, { ok: true });
    if (req.method === "GET" && p === "/health") {
      let dbOk = false; try { dbOk = db.prepare("SELECT 1 AS x").get().x === 1; } catch {}
      return json(res, dbOk ? 200 : 503, { ok: dbOk, version: VERSION, uptimeSec: Math.round((Date.now() - STARTED) / 1000), db: dbOk ? "ok" : "erreur" });
    }
    if (req.method === "GET" && p === "/api/config/public") return json(res, 200, { cv_max_mb: setting("cv_max_mb"), retention_months: setting("retention_months"), retention_months_vivier: setting("retention_months_vivier"), avatar: avatarFile()?.v || null, pipelineV2: PIPELINE_V2, odoo: ODOO, intervieweurs: PIPELINE_V2 && INTERVIEWERS_ON, kanban: PIPELINE_V2 && !/^(0|false|no|non)$/i.test(String(process.env.KANBAN_ENABLED || "").trim()), postulerUrl: /^https:\/\/[^\s"<>]+$/.test(process.env.POSTULER_URL || "") ? process.env.POSTULER_URL : "",
      stageUrl: /^https:\/\/[^\s"<>]+$/.test(process.env.STAGE_URL || "") ? process.env.STAGE_URL : "https://mymatine.com/jobs/detail/intern-41", lienSeul: LIEN_SEUL, dicteeCloud: DICTEE_CLOUD, questionsPerso: QUESTIONS_PERSO });
    /* portrait of Lina (a real, consenting person) shown instead of the drawn avatar until the videos are filmed */
    if (req.method === "GET" && p === "/avatar") {
      const a = avatarFile(); if (!a) { res.writeHead(404, SEC_HEADERS); return res.end("Not found"); }
      res.writeHead(200, { "content-type": a.type, "cache-control": "public, max-age=86400", ...SEC_HEADERS }); return res.end(fs.readFileSync(a.file));
    }
    /* face-presence detection (MediaPipe, open source) served from here: the candidate's browser never calls a third party */
    /* pre-recorded clips of the avatar (lot D): only the files listed in clips/manifest.json are served */
    if (req.method === "GET" && p === "/clips/manifest.json") {
      const m = path.join(CLIPS_DIR, "manifest.json");
      if (!fs.existsSync(m)) return json(res, 200, { version: 1, provider: "browser-tts", clips: [] }); // no library yet: the browser voice
      res.writeHead(200, { "content-type": "application/json; charset=utf-8", "cache-control": "no-cache", ...SEC_HEADERS }); return res.end(fs.readFileSync(m));
    }
    if (req.method === "GET" && p.startsWith("/clips/")) {
      let name = ""; try { name = decodeURIComponent(p.slice(7)); } catch {}
      if (!/^[A-Za-z0-9_-]{1,64}\.mp4$/.test(name) || !clipFiles().has(name)) { res.writeHead(404, SEC_HEADERS); return res.end("Not found"); }
      return sendRange(req, res, path.join(CLIPS_DIR, name), "video/mp4", "public, max-age=604800");
    }
    if (req.method === "GET" && p.startsWith("/vendor/face/")) {
      const f = VENDOR[p.slice(13)];
      if (!f) { res.writeHead(404, SEC_HEADERS); return res.end("Not found"); }
      try { const b = fs.readFileSync(f[0]); res.writeHead(200, { "content-type": f[1], "cache-control": "public, max-age=86400", ...SEC_HEADERS }); return res.end(b); }
      catch { res.writeHead(404, SEC_HEADERS); return res.end("Not found"); }
    }
    /* Candidate space: every visit starts as a brand-new candidate (new identity), then lands on the offers
       or on one campaign. The recruiter session of the same browser is kept: closing it silently blinded
       the recruiter tab left open next to it. */
    if (req.method === "GET" && p === "/candidat") {
      const camp = /^[A-Za-z0-9_-]{1,64}$/.test(url.searchParams.get("c") || "") ? url.searchParams.get("c") : "";
      // "/?candidat": an address no browser has cached (some kept the host's placeholder page cached for "/")
      res.writeHead(302, { location: "/?candidat" + (camp ? "#c-" + camp : "#accueil"), "cache-control": "no-store", ...SEC_HEADERS,
        "set-cookie": setCookie("mc_id", "", 0) });
      return res.end();
    }
    if (req.method === "GET" && p === "/api/ai-status") return json(res, 200, { configured: !!anthropic });

    if (p.startsWith("/_blob/")) {
      const who = whoOf(req), a = q.assetGet.get(p.slice(7));
      if (!a || !(who.admin || a.owner === who.id)) return fail(res, 404, "not_found");
      if (who.admin && a.owner !== who.id) {
        // every image a candidate uploaded is an identity photo for this rule, listed in a dossier or not
        const ref = identityPhotoOf(a) || (/^image\//.test(a.type) && ID_RE.test(a.owner) ? { uid: a.owner, camp: null } : null);
        const open = ref && (ref.camp ? scoreValidated(ref.uid, ref.camp) || (photoReveals.get(ref.uid + "__" + ref.camp) || 0) > Date.now()
          : [...photoReveals.entries()].some(([k, t]) => k.startsWith(ref.uid + "__") && t > Date.now()));
        if (ref && !open) return fail(res, 403, "photo_masquee");
        // never cached by the recruiter's browser: hiding it again after the hour must really hide it
        if (ref) return sendBlob(req, res, a, "no-store");
      }
      return sendBlob(req, res, a);
    }
    /* lot 4: the personal link of a candidate received from Odoo: ties this browser to the dossier, then the journey */
    if (p.startsWith("/l/") && req.method === "GET") {
      if (limited("lien:" + ipOf(req), 30, 600000)) return fail(res, 429, "rate_limited");
      const r = PARCOURS.ouvrir(decodeURIComponent(p.slice(3)));
      if (r.erreur) { res.writeHead(302, { location: "/#lien-" + (r.erreur === "lien expiré" ? "expire" : "invalide"), "cache-control": "no-store", ...SEC_HEADERS }); return res.end(); }
      res.writeHead(302, { location: "/#c-" + r.camp, "cache-control": "no-store", "referrer-policy": "no-referrer", ...SEC_HEADERS, "set-cookie": [setCookie("mc_id", r.uid, 180 * 86400), setCookie("mc_lien", r.acces, 180 * 86400)] }); return res.end();
    }
    if (!p.startsWith("/api/")) { res.writeHead(404, SEC_HEADERS); return res.end("Not found"); }
    if (p.startsWith("/api/odoo/") && !ODOO) return fail(res, 404, "not_found"); // part 2, off by default
    // REST API for ATS / HR tools: bearer key only (cookies are never accepted there, so no CSRF exposure)
    if (p.startsWith("/api/v1/")) {
      const body = req.method === "GET" ? null : await readJson(req, 64 * 1024);
      return apiV1(CTX, req, res, url, body);
    }
    // CSRF guard: every state-changing call must carry a custom header (forces a CORS preflight cross-site)
    if (req.method !== "GET" && req.headers["x-mc"] !== "1") return fail(res, 403, "not_granted");
    // CSRF, second lock: a browser request from another site is refused (the custom header above is the first)
    if (req.method !== "GET" && req.headers.origin) {
      let oh = ""; try { oh = new URL(req.headers.origin).host; } catch {}
      const ok = [req.headers.host, TRUST_PROXY ? req.headers["x-forwarded-host"] : null, PUBLIC_URL ? new URL(PUBLIC_URL).host : null].filter(Boolean).includes(oh);
      if (!ok) return fail(res, 403, "not_granted");
    }
    const who = whoOf(req);
    if (p === "/api/lina" || p.startsWith("/api/lina/")) { await routeLina(CTX, req, res, url, p, who); if (res.headersSent || res.writableEnded) return; return fail(res, 404, "not_found"); }

    /* recruitment pipeline v2 (part 1): recruiter routes and interviewer routes, only when PIPELINE_V2_ENABLED is on */
    if (p.startsWith("/api/int/")) { if (!PIPELINE_V2 || !INTERVIEWERS_ON) return fail(res, 404, "not_found"); return routeIntervieweur(CTX, req, res, url, p, who); } // routes/intervieweur.js
    if (/^\/api\/admin\/interviewers(\/|$)/.test(p) && !INTERVIEWERS_ON) return fail(res, 404, "not_found"); // archived (lot 2)
    if (/^\/api\/admin\/(pipeline|interviewers|emails|email-templates)(\/|$)/.test(p)) { if (!PIPELINE_V2) return fail(res, 404, "not_found"); return routeRecruteurPipeline(CTX, req, res, url, p, who); } // routes/recruteur.js
    /* Odoo collection (part 2): routes/odoo.js */
    if (p.startsWith("/api/admin/odoo/")) { await routeOdoo(CTX, req, res, url, p, who); if (res.headersSent || res.writableEnded) return; return fail(res, 404, "not_found"); }
    /* opinion on the CV (lot 2): routes/avis.js */
    if (p === "/api/admin/avis" || p.startsWith("/api/admin/avis/") || p === "/api/admin/lien") { await routeAvis(CTX, req, res, url, p, who); if (res.headersSent || res.writableEnded) return; return fail(res, 404, "not_found"); }
    /* erasure on request (CANDIDAT_LIEN_SEUL_ENABLED): routes/suppression.js */
    if (p === "/api/cand/demande-suppression" || p === "/api/admin/suppressions" || p.startsWith("/api/admin/suppressions/")) { await routeSuppression(CTX, req, res, url, p, who); if (res.headersSent || res.writableEnded) return; return fail(res, 404, "not_found"); }

    if (p === "/api/admin/reclassement" || p === "/api/admin/reclassement/auto") { await routeReclassement(CTX, req, res, url, p, who); if (res.headersSent || res.writableEnded) return; return fail(res, 404, "not_found"); }
    if (p === "/api/admin/suivi-entretiens" && req.method === "GET") { if (!who.admin) return fail(res, 401, "not_granted"); return json(res, 200, SUIVI.liste()); }
    if (p === "/api/admin/contacts" || p === "/api/admin/contacts/corriger" || p === "/api/admin/archiver" || p === "/api/admin/dossier/supprimer") { await routeContacts(CTX, req, res, url, p, who); if (res.headersSent || res.writableEnded) return; return fail(res, 404, "not_found"); }
    if (p === "/api/cand/questions-perso" || p === "/api/admin/questions-perso") { await routeQuestions(CTX, req, res, url, p, who); if (res.headersSent || res.writableEnded) return; return fail(res, 404, "not_found"); }
    if (p.startsWith("/api/admin/")) { await routeRecruteur(CTX, req, res, url, p, who); if (res.headersSent || res.writableEnded) return; return fail(res, 404, "not_found"); }

    await routeCandidat(CTX, req, res, url, p, who); if (res.headersSent || res.writableEnded) return; // routes/candidat.js
    for (const route of [routeRecruteur]) { await route(CTX, req, res, url, p, who); if (res.headersSent || res.writableEnded) return; } // routes/recruteur.js
    if (p === "/api/rev" && req.method === "GET") return json(res, 200, { rev: REV });
    if (p === "/api/db" && req.method === "POST") {
      if (!who.id && !who.admin) return fail(res, 401, "not_granted");
      if (!who.admin && limited("db:" + who.id, 600, 60000)) return fail(res, 429, "resource_exhausted");
      const body = await readJson(req, MAX_DOC + 4096);
      const [code, out] = dbOp(body, who);
      return typeof out === "string" ? fail(res, code, out) : json(res, code, out);
    }
    if (p === "/api/sample" && req.method === "POST") {
      const body = await readJson(req, 1024 * 1024);
      const [code, out] = await sampleOp(body, who);
      return typeof out === "string" ? fail(res, code, out) : json(res, code, out);
    }
    if (p === "/api/assets" && req.method === "POST") {
      const owner = who.admin ? "admin" : who.id;
      if (!owner) return fail(res, 401, "not_granted");
      const type = String(req.headers["content-type"] || "").split(";")[0].trim().toLowerCase();
      const isImage = IMAGE.test(type);
      // candidates upload identity photos only (no audio or video is recorded any more); recruiters may store media
      if (!isImage && !(who.admin && MEDIA.test(type))) return fail(res, 400, "invalid_argument");
      if (!who.admin && (q.assetCount.get(owner).n >= 40 || limited("upload:" + owner, 30, 3600000))) return fail(res, 429, "resource_exhausted");
      const data = await readBody(req, isImage ? MAX_IMAGE : MAX_ASSET);
      if (!data.length) return fail(res, 400, "invalid_argument");
      if (isImage && realImageType(data) !== type) return fail(res, 400, "invalid_argument"); // the real type, not the declared one
      const id = crypto.randomBytes(16).toString("hex");
      fs.writeFileSync(path.join(UPLOADS, id), data);
      q.assetPut.run(id, owner, type, data.length, Date.now());
      return json(res, 200, { id, url: "/_blob/" + id, sizeBytes: data.length, contentType: type });
    }
    if (p === "/api/assets" && req.method === "GET") {
      const rows = who.admin ? q.assetsAll.all() : who.id ? q.assetsOf.all(who.id) : [];
      return json(res, 200, { assets: rows.map(r => ({ ...r, url: "/_blob/" + r.id })) });
    }
    if (p.startsWith("/api/assets/") && req.method === "DELETE") {
      const a = q.assetGet.get(p.slice(12));
      if (!a || !(who.admin || a.owner === who.id)) return fail(res, 404, "not_found");
      try { fs.unlinkSync(path.join(UPLOADS, a.id)); } catch {}
      q.assetDel.run(a.id);
      return json(res, 200, { ok: true });
    }
    return fail(res, 404, "not_found");
  } catch (e) {
    if (e?.status) return fail(res, e.status, e.status === 413 ? "invalid_argument" : "invalid_argument");
    LOG.log("error", "request_failed", { path: p.replace(/[a-f0-9]{32}/g, "<id>"), message: String(e?.message).slice(0, 200) }); return fail(res, 500, "unavailable");
  }
});
server.requestTimeout = 180000;
/* Restart on demand: a deployment touches restart.txt; the process exits cleanly and the host
   (alwaysdata, systemd) starts it again with the new code. Needed when the deploy user cannot signal the process. */
const RESTART_FILE = path.join(HERE, "restart.txt"), STARTED = Date.now();
setInterval(() => {
  try { if (fs.statSync(RESTART_FILE).mtimeMs > STARTED) { console.log("restart.txt modifié : redémarrage"); server.close(); setTimeout(() => process.exit(0), 300); } } catch {}
}, 5000).unref();
// IP: listening address given by hosts such as alwaysdata
server.listen(PORT, process.env.HOST || process.env.IP || undefined, () => console.log(`Recrutement IA : http://localhost:${PORT}  (modèle ${MODEL}${MODEL_INTERVIEW !== MODEL ? ", entretien : " + MODEL_INTERVIEW : ""})${HAS_KEY ? "" : "  [IA NON CONFIGURÉE : ajoutez ANTHROPIC_API_KEY dans .env]"}`));

/* the shared helpers handed to the route modules of each actor (routes/*.js) */
CTX = { LIEN_SEUL, QUESTIONS_PERSO, DATA_DIR, SCORES, RECLASS, RECLASS_AUTO, deleteAssetIds, ADMIN_PASSWORD, ADMIN_USER, APP_KEY_RE, AVATAR_DIR, BACKUP_DIR, DECISIONS, EMAIL_RE, HERE, IMAGE, IV_GRACE_MS, KEY_RE, LOG, MAIL_ON, AVIS, PARCOURS, autresDossiers, INTERVIEWERS_ON, ODOO, ODOO_SYNC, ODOO_SYNC_ON, ORIGINES, PIPELINE_V2, PL, SETTINGS, STARTED, TEST_CLOCK, TZ_REF, VERSION, WEBHOOK_EVENTS, allSettings, anonymisedDossier, avatarFile, bump, candidateView, checkPath, cookies, crypto, dayOf, db, deleteAssetsOf, deleteCandidate, detectEvents, docData, drawTest, emit, fail, fs, getSetting, gridOf, ipOf, ivStamp, journal, json, limited, listBackups, monthOf, newToken, nowMs, opaqueId, passHash, passOk, path, photoReveals, plDecide, plDecision, plDossier, plFeedback, plMove, plSaveFeedback, plState, plTemplates, publicBase, q, qa, qo, qp, readBody, readJson, realImageType, releaseOral, rememberBase, replaceable, reserveOral, retentionScan, runBackup, runRetention, scoreLogic, scoreValidated, sendMail, sendVerify, servedItems, setClockOffset, setCookie, setting, sha, storage, sweepOral, toStoredEval, validWebhookUrl, validateEvaluation, SEC_HEADERS, verifyQuotes };
