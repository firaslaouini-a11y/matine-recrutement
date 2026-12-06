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
import { makeLogger, dirSize, backupNow, listBackups, retentionScan, anonymiseApplication, deleteCandidate } from "./ops.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
if (fs.existsSync(path.join(HERE, ".env"))) process.loadEnvFile(path.join(HERE, ".env"));

const PORT = Number(process.env.PORT) || 3000;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || "";
const ADMIN_USER = (process.env.ADMIN_USER || "").trim(); // optional recruiter username, checked with the password
// switches of the next parts (docs/NON-REGRESSION.md), OFF by default: while off, the platform behaves exactly as v3
const FLAG = (v) => /^(1|true|yes|oui)$/i.test(String(v || "").trim());
const PIPELINE_V2 = FLAG(process.env.PIPELINE_V2_ENABLED), ODOO = FLAG(process.env.ODOO_ENABLED);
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
function whoOf(req) {
  const c = cookies(req);
  const id = ID_RE.test(c.mc_id || "") ? c.mc_id : null;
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
  if (!checkPath(p, true)) return [400, "invalid_argument"];
  const parent = p.split("/").slice(0, -1).join("/");
  if (op === "get") {
    if (!canRead(p, who)) return [200, { exists: false }];
    const r = q.get.get(p); return [200, r ? { exists: true, data: JSON.parse(r.data) } : { exists: false }];
  }
  if (!canWrite(p, who)) return [403, "invalid_argument"];
  if (op === "delete") {
    // a candidate never deletes an application document here (that would drop the server-owned stage, interview clock
    // and test draw, then a re-created copy would start afresh): « Supprimer mes données » goes through /api/cand/delete-me
    if (!who.admin && DOSSIER_RE.test(p)) return [403, "not_granted"];
    q.del.run(p); bump();
    // the recruiter deletes a candidate's whole dossier (its index document): the candidate account goes with it (RGPD)
    const m = /^dossiers\/([a-f0-9]{32})$/.exec(p); if (m && who.admin) q.accDel.run(m[1]);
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
  if (!who.admin) guardInterview(p, prev, data); // may restore or drop fields: before the document is serialised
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
  // the recruitment stage is moved by the recruiter only: a candidate's write can never change it
  if (prev?.etape) data.etape = prev.etape; else delete data.etape;
  // the questions of the reasoning test are drawn by the server (/api/lt/start): never chosen by the candidate
  if (prev?.ltServeur) data.ltServeur = prev.ltServeur; else delete data.ltServeur;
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
  storage_quota_mb:                         { def: 100, min: 10, max: 100000 }, // hosting quota, for the storage gauge (alert at 80 %)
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
function detectEvents(p, prev, next) {
  const s = p.split("/");
  if (s[0] === "dossiers" && s[2] === "c" && s.length === 4) {
    const key = s[1] + "__" + s[3];
    if (next.statut === "termine" && prev?.statut !== "termine") emit("candidate.completed", key);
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
function apiV1(req, res, url, body) {
  const m = KEY_RE.exec(String(req.headers.authorization || ""));
  const k = m ? q.keyByHash.get(sha(m[1]).toString("hex")) : null;
  if (!k) return fail(res, 401, "unauthorized");
  if (limited("api:" + k.id, 120, 60000)) return fail(res, 429, "rate_limited");
  q.keyTouch.run(Date.now(), k.id);
  const p = url.pathname, sp = url.searchParams;
  if (req.method === "GET" && p === "/api/v1/campaigns") {
    const camps = q.list.all("campagnes").map(r => { const c = JSON.parse(r.data); return { id: r.path.split("/")[1], title: c.titre, description: c.description || "", active: c.active !== false, visibility: c.visibilite || "publique", specialties: c.specialites || [], weights: c.poids || null, thresholds: c.seuils || null, created_at: c.createdAt || null, demo: !!c.demo }; });
    return json(res, 200, { data: camps });
  }
  if (req.method === "GET" && p === "/api/v1/candidates") {
    const since = sp.get("updated_since") ? Date.parse(sp.get("updated_since")) : null;
    const limit = Math.min(500, Math.max(1, Number(sp.get("limit")) || 100));
    const out = [];
    for (const r of q.allDossiers.all()) {
      const s = r.path.split("/"), key = s[1] + "__" + s[3];
      const evRow = q.getRow.get("evaluations/" + key);
      if (since && Math.max(r.updated, evRow?.updated || 0) < since) continue;
      const v = candidateView(key); if (!v) continue;
      if (sp.get("campaign") && v.campaign.id !== sp.get("campaign")) continue;
      if (sp.get("status") && v.status !== sp.get("status")) continue;
      if (sp.get("recommendation") && v.recommendation.code !== sp.get("recommendation")) continue;
      out.push(v); if (out.length >= limit) break;
    }
    return json(res, 200, { data: out, count: out.length });
  }
  const one = /^\/api\/v1\/candidates\/([A-Za-z0-9_\-.~:@+]+)(\/decision)?$/.exec(p);
  if (one && req.method === "GET" && !one[2]) {
    const v = candidateView(one[1], { transcript: sp.get("include") === "transcript" });
    return v ? json(res, 200, { data: v }) : fail(res, 404, "not_found");
  }
  if (one && one[2] && (req.method === "PATCH" || req.method === "POST")) {
    if (!candidateView(one[1])) return fail(res, 404, "not_found");
    if (!DECISIONS.includes(body?.status)) return json(res, 400, { error: { code: "invalid_argument", allowed: DECISIONS } });
    const path = "evaluations/" + one[1], prev = docData(path);
    const next = { ...(prev || { createdAt: new Date().toISOString() }) };
    next.decision = { ...(prev?.decision || {}), statut: body.status, at: new Date().toISOString(), source: "api:" + k.name };
    if (typeof body.comment === "string") next.decision.commentaire = body.comment.slice(0, 5000);
    q.put.run(path, "evaluations", JSON.stringify(next), Date.now()); bump();
    detectEvents(path, prev, next);
    return json(res, 200, { data: candidateView(one[1]) });
  }
  return fail(res, 404, "not_found");
}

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
const APP_KEY_RE = /^([a-f0-9]{32})__([A-Za-z0-9_-]{1,64})$/; // « uid__campaign »
function plDossier(key) {
  const m = APP_KEY_RE.exec(String(key || "")); if (!m) return null;
  const d = docData(`dossiers/${m[1]}/c/${m[2]}`); if (!d) return null;
  return { key, uid: m[1], camp: m[2], d, c: docData("campagnes/" + m[2]) || {} };
}
const plState = (x) => db.prepare("SELECT * FROM pipeline_state WHERE key = ?").get(x.key) || { key: x.key, etape: PL.defaultStage(x.d), entered_at: Date.parse(x.d.termineAt || x.d.candidatureAt || x.d.createdAt || 0) || Date.now(), a_decider: null, derive: true };
const plDecision = (key, etape) => db.prepare("SELECT decision, motif, par, at FROM stage_decision WHERE key = ? AND etape = ? ORDER BY id DESC LIMIT 1").get(key, etape) || null;
function plTemplates() { const t = docData("config/emails")?.modeles || {}; const out = {}; for (const [k, v] of Object.entries(PL.EMAIL_TEMPLATES_DEF)) out[k] = { ...v, ...(t[k] || {}) }; return out; }
function plPrepareEmail(x, modele, par, extra = {}) {
  if (!modele) return null; const t = plTemplates()[modele]; if (!t) return null;
  const lien = (PUBLIC_URL || "").replace(/\/$/, "") + "/#espace";
  const f = PL.fillTemplate(t, { prenom: x.d.prenom || "", poste: x.c.titre || x.d.campagne || "", lien, etape: extra.etape || "", date: extra.date || "" });
  const r = db.prepare("INSERT INTO email_queue(key, modele, destinataire, objet, corps, statut, cree_par, cree_at, maj_at) VALUES(?, ?, ?, ?, ?, 'brouillon', ?, ?, ?)").run(x.key, modele, x.d.email || null, f.objet, f.corps, par, Date.now(), Date.now());
  return Number(r.lastInsertRowid);
}
// the stage the candidate sees in « Mon espace candidat » (a mirror in the dossier; « etape » is server-owned)
function plMirror(x, to, at) {
  const L = PL.candidateStages(x.c), index = to === PL.NON_RETENU.id ? -1 : L.findIndex(s => s.id === to), label = PL.stageLabel(x.c, to);
  const cur = docData(`dossiers/${x.uid}/c/${x.camp}`) || x.d, iso = new Date(at).toISOString();
  cur.etape = { index, label, at: iso, v2: to, historique: [...(cur.etape?.historique || []), { index, label, at: iso }].slice(-30) };
  const p = `dossiers/${x.uid}/c/${x.camp}`; q.put.run(p, p.split("/").slice(0, -1).join("/"), JSON.stringify(cur), Date.now());
  const ix = docData("dossiers/" + x.uid); if (ix) q.put.run("dossiers/" + x.uid, "dossiers", JSON.stringify({ ...ix, maj: iso }), Date.now());
  bump();
}
function plMove(x, to, { motif, par, decision }) {
  const st = plState(x), from = st.etape, dec = decision || plDecision(x.key, from)?.decision;
  const err = PL.checkMove(x.c, from, to, { decision: dec, motif });
  if (err) return { error: err };
  const S = PL.stagesOf(x.c), i = S.findIndex(s => s.id === from), j = S.findIndex(s => s.id === to), now = Date.now();
  db.exec("BEGIN IMMEDIATE");
  try {
    db.prepare("INSERT INTO pipeline_state(key, uid, camp, etape, entered_at, updated_at, a_decider) VALUES(?, ?, ?, ?, ?, ?, NULL) ON CONFLICT(key) DO UPDATE SET etape = excluded.etape, entered_at = excluded.entered_at, updated_at = excluded.updated_at, a_decider = NULL").run(x.key, x.uid, x.camp, to, now, now);
    db.prepare("INSERT INTO pipeline_history(key, from_etape, to_etape, motif, saut, par, at) VALUES(?, ?, ?, ?, ?, ?, ?)").run(x.key, from, to, String(motif || "").trim() || null, i >= 0 && j > i + 1 ? 1 : 0, par, now);
    db.exec("COMMIT");
  } catch (e) { try { db.exec("ROLLBACK"); } catch {} throw e; }
  plMirror(x, to, now);
  const emailId = plPrepareEmail(x, PL.templateForMove(to), par, { etape: PL.stageLabel(x.c, to) });
  journal(par, "pipeline_etape", opaqueId(x.key, ADMIN_PASSWORD), `${PL.stageLabel(x.c, from)} → ${PL.stageLabel(x.c, to)}${i >= 0 && j > i + 1 ? " (étape sautée : motif saisi)" : ""}`);
  return { ok: true, etape: to, emailId };
}
const plFeedback = (key) => db.prepare("SELECT id, etape, intervieweur, version, data, auteur, source, brouillon, remplace_par, at FROM stage_feedback WHERE key = ? ORDER BY etape, intervieweur, version").all(key).map(r => ({ ...r, data: JSON.parse(r.data) }));
function plSaveFeedback(x, etape, f, auteur, { source = "saisie", brouillon = 0 } = {}) {
  const S = PL.stagesOf(x.c); if (!S.some(s => s.id === etape && s.entretien)) return { error: "étape sans entretien" };
  const errs = PL.checkFeedback(f, PL.gridOfStage(x.c, etape)); if (errs.length) return { error: errs.join(" ; ") };
  const prev = db.prepare("SELECT id, version FROM stage_feedback WHERE key = ? AND etape = ? AND intervieweur = ? AND remplace_par IS NULL ORDER BY version DESC LIMIT 1").get(x.key, etape, f.intervieweur);
  const data = { date: f.date, mode: f.mode, notes: f.notes, forts: f.forts || "", vigilance: f.vigilance || "", commentaire: f.commentaire || "", decision: f.decision, motif: String(f.motif || "").trim() };
  db.exec("BEGIN IMMEDIATE");
  try {
    const r = db.prepare("INSERT INTO stage_feedback(key, etape, intervieweur, version, data, auteur, source, brouillon, at) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?)").run(x.key, etape, String(f.intervieweur).slice(0, 80), (prev?.version || 0) + 1, JSON.stringify(data), auteur, source, brouillon ? 1 : 0, Date.now());
    if (prev) db.prepare("UPDATE stage_feedback SET remplace_par = ? WHERE id = ?").run(Number(r.lastInsertRowid), prev.id); // the older version stays, marked as replaced
    db.exec("COMMIT");
    return { ok: true, id: Number(r.lastInsertRowid), version: (prev?.version || 0) + 1 };
  } catch (e) { try { db.exec("ROLLBACK"); } catch {} throw e; }
}
function plDecide(x, etape, decision, motif, par) {
  if (!Object.hasOwn(PL.DECISIONS, decision)) return { error: "décision : passe, ne_passe_pas ou en_attente" };
  if (decision !== "passe" && String(motif || "").trim().length < 3) return { error: "motif obligatoire pour « Ne passe pas » ou « En attente »" };
  db.prepare("INSERT INTO stage_decision(key, etape, decision, motif, par, at) VALUES(?, ?, ?, ?, ?, ?)").run(x.key, etape, decision, String(motif || "").trim() || null, par, Date.now());
  journal(par, "pipeline_decision", opaqueId(x.key, ADMIN_PASSWORD), `${PL.stageLabel(x.c, etape)} : ${PL.DECISIONS[decision]}`);
  if (decision === "ne_passe_pas") return plMove(x, PL.NON_RETENU.id, { motif, par });
  return { ok: true };
}
const intOf = (req) => { const t = cookies(req).mc_int; if (!t) return null; const s = db.prepare("SELECT interviewer, expires FROM interviewer_sessions WHERE token = ?").get(t); if (!s || s.expires < Date.now()) return null; return db.prepare("SELECT id, login, nom, role, actif FROM interviewers WHERE id = ? AND actif = 1").get(s.interviewer) || null; };
const assigned = (iv) => db.prepare("SELECT key, etape FROM stage_assignment WHERE interviewer = ?").all(iv.id);
async function pipelineRoute(req, res, url, p, who) {
  const by = who.admin ? (ADMIN_USER || "recruteur") : null;
  /* ---- interviewer (manager, partner): login, the dossiers assigned to them, their own feedback only */
  if (p === "/api/int/login" && req.method === "POST") {
    if (limited("intlogin:" + ipOf(req), 10, 15 * 60000)) return fail(res, 429, "rate_limited");
    const b = await readJson(req, 4096), iv = db.prepare("SELECT * FROM interviewers WHERE login = ? AND actif = 1").get(String(b.login || "").trim().toLowerCase());
    if (!iv || !PL.checkPw(b.password || "", iv.salt, iv.hash)) return fail(res, 401, "not_granted");
    const t = crypto.randomBytes(32).toString("hex"); db.prepare("INSERT INTO interviewer_sessions(token, interviewer, expires) VALUES(?, ?, ?)").run(t, iv.id, Date.now() + 12 * 3600e3);
    return json(res, 200, { nom: iv.nom, role: iv.role }, { "set-cookie": setCookie("mc_int", t, 12 * 3600) });
  }
  if (p === "/api/int/logout" && req.method === "POST") { const t = cookies(req).mc_int; if (t) db.prepare("DELETE FROM interviewer_sessions WHERE token = ?").run(t); return json(res, 200, { ok: true }, { "set-cookie": setCookie("mc_int", "", 0) }); }
  if (p.startsWith("/api/int/")) {
    const iv = intOf(req); if (!iv) return fail(res, 401, "not_granted");
    if (p === "/api/int/me") return json(res, 200, { nom: iv.nom, role: iv.role });
    if (p === "/api/int/dossiers" && req.method === "GET") {
      // only what an interviewer needs: identity, the position, the CV text and the interview answers; no score
      // details, no integrity data, no export, no other interviewer's feedback
      const out = [];
      for (const a of assigned(iv)) {
        const x = plDossier(a.key); if (!x) continue;
        const mine = plFeedback(a.key).filter(f => f.auteur === iv.id && f.etape === a.etape);
        const log = (x.d.transcript?.length ? x.d.transcript : x.d.iv?.log || []);
        out.push({ key: a.key, etape: a.etape, etapeLabel: PL.stageLabel(x.c, a.etape), etapeActuelle: PL.stageLabel(x.c, plState(x).etape), prenom: x.d.prenom || "", nom: x.d.nom || "", poste: x.c.titre || x.d.campagne || "",
          cvTexte: x.d.cvTexte || "", reponses: log.map(m => ({ qui: m.who === "ai" ? "Lina" : "Candidat", texte: m.text })), grille: PL.gridOfStage(x.c, a.etape), mesFeedbacks: mine });
      }
      return json(res, 200, { nom: iv.nom, dossiers: out });
    }
    if (p === "/api/int/feedback" && req.method === "POST") {
      const b = await readJson(req, 64 * 1024);
      if (!assigned(iv).some(a => a.key === b.key && a.etape === b.etape)) return fail(res, 403, "not_granted");
      const x = plDossier(b.key); if (!x) return fail(res, 404, "not_found");
      const r = plSaveFeedback(x, b.etape, { ...b, intervieweur: iv.nom }, iv.id);
      if (r.error) return json(res, 400, { error: { code: "invalid_argument", message: r.error } });
      journal(iv.nom + " (intervieweur)", "pipeline_feedback", opaqueId(x.key, ADMIN_PASSWORD), `${PL.stageLabel(x.c, b.etape)} : feedback v${r.version}`);
      return json(res, 200, r);
    }
    return fail(res, 404, "not_found");
  }
  /* ---- recruiter */
  if (!who.admin) return fail(res, 401, "not_granted");
  if (p === "/api/admin/pipeline" && req.method === "GET") {
    const fbCount = new Map(db.prepare("SELECT key, etape, COUNT(*) AS n FROM stage_feedback WHERE remplace_par IS NULL AND brouillon = 0 GROUP BY key, etape").all().map(r => [r.key + "|" + r.etape, r.n]));
    const asg = db.prepare("SELECT a.key, a.etape, i.nom FROM stage_assignment a JOIN interviewers i ON i.id = a.interviewer").all();
    const items = [];
    for (const r of db.prepare("SELECT path, data FROM docs WHERE path LIKE 'dossiers/%/c/%'").all()) {
      const [, uid, , camp] = r.path.split("/"), x = { key: uid + "__" + camp, uid, camp, d: JSON.parse(r.data), c: null };
      if (x.d.demo) continue;
      const st = plState(x), who2 = asg.filter(a => a.key === x.key && a.etape === st.etape).map(a => a.nom);
      const dec = st.etape ? plDecision(x.key, st.etape) : null;
      items.push({ key: x.key, etape: st.etape, depuis: new Date(st.entered_at).toISOString(), aDecider: st.a_decider || null, decision: dec?.decision || null,
        intervieweurs: who2, feedbackEnAttente: who2.length > (fbCount.get(x.key + "|" + st.etape) || 0), brouillons: db.prepare("SELECT COUNT(*) AS n FROM stage_feedback WHERE key = ? AND brouillon = 1 AND remplace_par IS NULL").get(x.key).n });
    }
    return json(res, 200, { etapesDefaut: PL.STAGES_DEF, nonRetenu: PL.NON_RETENU, items });
  }
  if (p === "/api/admin/pipeline/dossier" && req.method === "GET") {
    const x = plDossier(url.searchParams.get("key")); if (!x) return fail(res, 404, "not_found");
    const st = plState(x);
    return json(res, 200, { etapes: PL.stagesOf(x.c), etape: st.etape, depuis: new Date(st.entered_at).toISOString(), aDecider: st.a_decider || null,
      historique: db.prepare("SELECT from_etape, to_etape, motif, saut, par, at FROM pipeline_history WHERE key = ? ORDER BY id").all(x.key),
      decisions: db.prepare("SELECT etape, decision, motif, par, at FROM stage_decision WHERE key = ? ORDER BY id").all(x.key),
      feedback: plFeedback(x.key), grilles: Object.fromEntries(PL.stagesOf(x.c).filter(s => s.entretien).map(s => [s.id, PL.gridOfStage(x.c, s.id)])),
      assignations: db.prepare("SELECT a.etape, a.interviewer, i.nom, i.role FROM stage_assignment a JOIN interviewers i ON i.id = a.interviewer WHERE a.key = ?").all(x.key),
      emails: db.prepare("SELECT id, modele, statut, objet, cree_at, envoye_at, par_envoi FROM email_queue WHERE key = ? ORDER BY id").all(x.key) });
  }
  if (req.method !== "GET" && req.method !== "PUT" && req.method !== "POST" && req.method !== "DELETE") return fail(res, 405, "invalid_argument");
  const b = req.method === "GET" ? {} : await readJson(req, 64 * 1024);
  const bad = (msg) => json(res, 400, { error: { code: "invalid_argument", message: msg } });
  if (p === "/api/admin/pipeline/move" && req.method === "POST") {
    const x = plDossier(b.key); if (!x) return fail(res, 404, "not_found");
    const r = plMove(x, String(b.to || ""), { motif: b.motif, par: by }); return r.error ? json(res, 409, { error: { code: "refused", message: r.error } }) : json(res, 200, r);
  }
  if (p === "/api/admin/pipeline/decision" && req.method === "POST") {
    const x = plDossier(b.key); if (!x) return fail(res, 404, "not_found");
    const r = plDecide(x, String(b.etape || plState(x).etape), b.decision, b.motif, by); return r.error ? bad(r.error) : json(res, 200, r);
  }
  if (p === "/api/admin/pipeline/feedback" && req.method === "POST") {
    const x = plDossier(b.key); if (!x) return fail(res, 404, "not_found");
    const r = plSaveFeedback(x, String(b.etape || ""), b, by); if (r.error) return bad(r.error);
    // a draft (e.g. from Claude Code) validated by the recruiter: the draft row is replaced by the validated version
    if (Number.isInteger(b.brouillonId)) db.prepare("UPDATE stage_feedback SET remplace_par = ? WHERE id = ? AND key = ? AND brouillon = 1").run(r.id, b.brouillonId, x.key);
    journal(by, "pipeline_feedback", opaqueId(x.key, ADMIN_PASSWORD), `${PL.stageLabel(x.c, b.etape)} : feedback de ${b.intervieweur} v${r.version}`);
    return json(res, 200, r);
  }
  if (p === "/api/admin/pipeline/assign" && req.method === "POST") {
    const x = plDossier(b.key); if (!x) return fail(res, 404, "not_found");
    if (!PL.stagesOf(x.c).some(s => s.id === b.etape && s.entretien)) return bad("étape sans entretien");
    if (!db.prepare("SELECT 1 FROM interviewers WHERE id = ? AND actif = 1").get(String(b.interviewer || ""))) return bad("intervieweur inconnu");
    if (b.retirer) db.prepare("DELETE FROM stage_assignment WHERE key = ? AND etape = ? AND interviewer = ?").run(x.key, b.etape, b.interviewer);
    else db.prepare("INSERT OR IGNORE INTO stage_assignment(key, etape, interviewer, par, at) VALUES(?, ?, ?, ?, ?)").run(x.key, b.etape, b.interviewer, by, Date.now());
    return json(res, 200, { ok: true });
  }
  if (p === "/api/admin/interviewers" && req.method === "GET") return json(res, 200, { intervieweurs: db.prepare("SELECT id, login, nom, role, actif, created FROM interviewers ORDER BY nom").all() });
  if (p === "/api/admin/interviewers" && req.method === "POST") {
    const login = String(b.login || "").trim().toLowerCase(), nom = String(b.nom || "").trim(), role = ["manager", "partner", "rh"].includes(b.role) ? b.role : null;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(login) || nom.length < 2 || nom.length > 80 || !role) return bad("e-mail, nom (2 à 80 caractères) et rôle (manager, partner ou rh) requis");
    if (db.prepare("SELECT 1 FROM interviewers WHERE login = ?").get(login)) return json(res, 409, { error: { code: "exists", message: "un intervieweur a déjà cet identifiant" } });
    const pw = PL.tempPassword(), h = PL.hashPw(pw), id = crypto.randomBytes(8).toString("hex");
    db.prepare("INSERT INTO interviewers(id, login, nom, role, salt, hash, actif, created) VALUES(?, ?, ?, ?, ?, ?, 1, ?)").run(id, login, nom, role, h.salt, h.hash, Date.now());
    journal(by, "intervieweur_cree", id, `compte ${role} créé`);
    return json(res, 200, { id, login, nom, role, motDePasseProvisoire: pw }); // shown once
  }
  let m;
  if ((m = /^\/api\/admin\/interviewers\/([a-f0-9]{16})\/(reset|desactiver)$/.exec(p)) && req.method === "POST") {
    if (m[2] === "desactiver") { db.prepare("UPDATE interviewers SET actif = 0 WHERE id = ?").run(m[1]); db.prepare("DELETE FROM interviewer_sessions WHERE interviewer = ?").run(m[1]); return json(res, 200, { ok: true }); }
    const pw = PL.tempPassword(), h = PL.hashPw(pw); db.prepare("UPDATE interviewers SET salt = ?, hash = ? WHERE id = ?").run(h.salt, h.hash, m[1]); db.prepare("DELETE FROM interviewer_sessions WHERE interviewer = ?").run(m[1]);
    return json(res, 200, { motDePasseProvisoire: pw });
  }
  /* ---- prepared e-mails: the ATS never sends them */
  if (p === "/api/admin/emails" && req.method === "GET") {
    const statut = url.searchParams.get("statut");
    const rows = db.prepare(`SELECT id, key, modele, destinataire, objet, corps, statut, cree_par, cree_at, maj_at, envoye_at, par_envoi FROM email_queue${statut ? " WHERE statut = ?" : ""} ORDER BY id DESC LIMIT 300`).all(...(statut ? [statut] : []));
    // once sent or cancelled, the body is not shown again (the chronology keeps the event, not a copy of the text)
    return json(res, 200, { envoiParOdoo: ODOO, emails: rows.map(r => ({ ...r, corps: r.statut === "brouillon" ? r.corps : null })) });
  }
  if ((m = /^\/api\/admin\/emails\/(\d+)(?:\/(annuler|envoye-manuel|envoyer))?$/.exec(p))) {
    const e = db.prepare("SELECT * FROM email_queue WHERE id = ?").get(Number(m[1])); if (!e) return fail(res, 404, "not_found");
    if (e.statut !== "brouillon") return json(res, 409, { error: { code: "refused", message: "cet e-mail n’est plus un brouillon" } });
    if (!m[2] && req.method === "PUT") {
      const objet = String(b.objet ?? e.objet).slice(0, 200), corps = String(b.corps ?? e.corps).slice(0, 8000);
      db.prepare("UPDATE email_queue SET objet = ?, corps = ?, maj_at = ? WHERE id = ?").run(objet, corps, Date.now(), e.id); return json(res, 200, { ok: true });
    }
    if (m[2] === "annuler") { db.prepare("UPDATE email_queue SET statut = 'annule', corps = NULL, maj_at = ? WHERE id = ?").run(Date.now(), e.id); journal(by, "email_annule", opaqueId(e.key, ADMIN_PASSWORD), e.modele); return json(res, 200, { ok: true }); }
    if (m[2] === "envoye-manuel") { db.prepare("UPDATE email_queue SET statut = 'envoye_manuel', corps = NULL, envoye_at = ?, par_envoi = ?, maj_at = ? WHERE id = ?").run(Date.now(), by, Date.now(), e.id); journal(by, "email_envoye_manuel", opaqueId(e.key, ADMIN_PASSWORD), e.modele); return json(res, 200, { ok: true }); }
    if (m[2] === "envoyer") return json(res, 409, { error: { code: "odoo_inactif", message: "L’envoi passe par Odoo (partie 2), pas encore activé : copiez le texte puis marquez l’e-mail comme envoyé manuellement." } });
  }
  if (p === "/api/admin/email-templates" && req.method === "GET") return json(res, 200, { modeles: plTemplates(), variables: ["{prenom}", "{poste}", "{date}", "{lien}", "{etape}"] });
  if (p === "/api/admin/email-templates" && req.method === "PUT") {
    const cur = docData("config/emails") || {}, mod = { ...(cur.modeles || {}) };
    for (const [k, v] of Object.entries(b.modeles || {})) {
      if (!PL.EMAIL_TEMPLATES_DEF[k] || typeof v?.objet !== "string" || typeof v?.corps !== "string" || v.objet.length > 200 || v.corps.length > 8000) return bad("modèle inconnu ou texte trop long : " + k);
      if (/\{(?!(prenom|poste|date|lien|etape)\})/.test(v.objet + v.corps)) return bad("variable inconnue dans « " + k + " » (variables : {prenom} {poste} {date} {lien} {etape})");
      mod[k] = { objet: v.objet, corps: v.corps };
    }
    q.put.run("config/emails", "config", JSON.stringify({ ...cur, modeles: mod }), Date.now()); bump();
    return json(res, 200, { modeles: plTemplates() });
  }
  return fail(res, 404, "not_found");
}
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

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://x"); const p = url.pathname;
  try {
    if (req.method === "GET" && (p === "/" || p === "/index.html")) return servePage(res);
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
    if (req.method === "GET" && p === "/api/config/public") return json(res, 200, { cv_max_mb: setting("cv_max_mb"), retention_months: setting("retention_months"), retention_months_vivier: setting("retention_months_vivier"), avatar: avatarFile()?.v || null, pipelineV2: PIPELINE_V2, odoo: ODOO });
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
      res.writeHead(302, { location: "/?candidat" + (camp ? "#c-" + camp : "#postuler"), "cache-control": "no-store", ...SEC_HEADERS,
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
    if (!p.startsWith("/api/")) { res.writeHead(404, SEC_HEADERS); return res.end("Not found"); }
    if (p.startsWith("/api/odoo/") && !ODOO) return fail(res, 404, "not_found"); // part 2, off by default
    // REST API for ATS / HR tools: bearer key only (cookies are never accepted there, so no CSRF exposure)
    if (p.startsWith("/api/v1/")) {
      const body = req.method === "GET" ? null : await readJson(req, 64 * 1024);
      return apiV1(req, res, url, body);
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

    /* recruitment pipeline v2 (part 1): recruiter routes and interviewer routes, only when PIPELINE_V2_ENABLED is on */
    if (p.startsWith("/api/int/") || /^\/api\/admin\/(pipeline|interviewers|emails|email-templates)(\/|$)/.test(p)) {
      if (!PIPELINE_V2) return fail(res, 404, "not_found");
      return pipelineRoute(req, res, url, p, who);
    }

    /* recruiter-only integration settings */
    if (p.startsWith("/api/admin/")) {
      if (!who.admin) return fail(res, 401, "not_granted");
      if (p === "/api/admin/keys" && req.method === "GET") return json(res, 200, { keys: q.keyList.all() });
      /* settings (caps, behaviours, budget) and today's usage */
      if (p === "/api/admin/settings" && req.method === "GET") return json(res, 200, { settings: allSettings(), timezone: TZ_REF });
      if (p === "/api/admin/settings" && req.method === "PUT") {
        const b = await readJson(req, 8192);
        for (const [k, v] of Object.entries(b || {})) {
          const d = SETTINGS[k]; if (!d) return fail(res, 400, "invalid_argument");
          if (d.values ? !d.values.includes(v) : !(Number.isFinite(Number(v)) && Number(v) >= d.min && Number(v) <= d.max)) return fail(res, 400, "invalid_argument");
        }
        for (const [k, v] of Object.entries(b)) q.setPut.run("cfg:" + k, String(v));
        return json(res, 200, { settings: allSettings() });
      }
      /* system status (lot E): version, storage, backups, retention, recent errors */
      if (p === "/api/admin/system" && req.method === "GET") {
        const r = retentionScan(db, { months: setting("retention_months"), monthsPool: setting("retention_months_vivier"), now: nowMs() });
        const ev = LOG.recent(86400000), bk = BACKUP_DIR ? listBackups(BACKUP_DIR) : [];
        return json(res, 200, { version: VERSION, startedAt: new Date(STARTED).toISOString(), timezone: TZ_REF, storage: storage(), interrupteurs: { PIPELINE_V2_ENABLED: PIPELINE_V2, ODOO_ENABLED: ODOO },
          backups: { enabled: !!BACKUP_DIR, last: bk.at(-1) || null, count: bk.length, list: bk.slice(-11).reverse() },
          retention: { months: setting("retention_months"), monthsPool: setting("retention_months_vivier"), dueNow: r.due.length, soon: r.soon.slice(0, 50) },
          errors24h: ev.filter(e => e.level === "error").length, mailErrors24h: ev.filter(e => e.event === "mail_failed").length,
          recentErrors: ev.filter(e => e.level === "error").slice(-10).map(e => ({ t: e.t, event: e.event })) });
      }
      /* identity photo opened before the score is validated: journaled, then visible for one hour (lot A2) */
      if (p === "/api/admin/photo/reveal" && req.method === "POST") {
        const b = await readJson(req, 4096), [uid, camp] = String(b.key || "").split("__"), dp = `dossiers/${uid}/c/${camp}`;
        if (!uid || !camp || !checkPath(dp, true) || !q.get.get(dp)) return fail(res, 400, "invalid_argument");
        photoReveals.set(uid + "__" + camp, Date.now() + 3600000);
        journal(ADMIN_USER || "recruteur", "afficher_photo", opaqueId(uid + "__" + camp, ADMIN_PASSWORD), scoreValidated(uid, camp) ? "photo d’identité affichée (score validé)" : "photo d’identité affichée AVANT validation du score");
        return json(res, 200, { ok: true, until: new Date(Date.now() + 3600000).toISOString() });
      }
      /* « Évaluer via claude.ai » (v3 lot C): the SAME instructions (prompts/evaluation.md) and the SAME anonymised
         dossier as the batch evaluation; the pasted answer goes through the same schema and quote check */
      if (p === "/api/admin/eval-dossier" && req.method === "GET") {
        const [uid, camp] = String(url.searchParams.get("key") || "").split("__"), dp = `dossiers/${uid}/c/${camp}`;
        if (!uid || !camp || !checkPath(dp, true)) return fail(res, 400, "invalid_argument");
        const cur = q.get.get(dp); if (!cur) return fail(res, 404, "not_found");
        const d = JSON.parse(cur.data), cr = q.get.get("campagnes/" + camp), c = cr ? JSON.parse(cr.data) : null, kr = q.get.get("config/logique");
        let prompt = ""; try { prompt = fs.readFileSync(path.join(HERE, "prompts", "evaluation.md"), "utf8"); } catch { return fail(res, 500, "unavailable"); }
        const dossier = anonymisedDossier({ key: uid + "__" + camp, d, camp: c, logic: d.logique ? scoreLogic(d.logique, kr ? JSON.parse(kr.data).cles : null, d.ltServeur) : null, secret: ADMIN_PASSWORD });
        return json(res, 200, { prompt, dossier });
      }
      if (p === "/api/admin/eval-import" && req.method === "POST") {
        const b = await readJson(req, 256 * 1024), [uid, camp] = String(b.key || "").split("__"), dp = `dossiers/${uid}/c/${camp}`;
        if (!uid || !camp || !checkPath(dp, true)) return fail(res, 400, "invalid_argument");
        const cur = q.get.get(dp); if (!cur) return fail(res, 404, "not_found");
        const d = JSON.parse(cur.data), cr = q.get.get("campagnes/" + camp), c = cr ? JSON.parse(cr.data) : null, grille = gridOf(c);
        const r = b.result && typeof b.result === "object" ? { ...b.result } : null; if (r) delete r.id;
        const errs = r ? validateEvaluation(r, grille) : ["le résultat doit être un objet JSON"];
        if (!errs.length) errs.push(...verifyQuotes(r, anonymisedDossier({ key: uid + "__" + camp, d, camp: c, logic: null, secret: ADMIN_PASSWORD })));
        if (errs.length) return json(res, 422, { error: "invalid_result", details: errs });
        const ep = `evaluations/${uid}__${camp}`, er = q.get.get(ep), ev = er ? JSON.parse(er.data) : { uid, campagneId: camp };
        if (!replaceable(ev.eval) && !b.force) return json(res, 409, { error: "exists", details: ["une évaluation existe déjà pour ce dossier"] });
        ev.eval = toStoredEval(r, grille, ORIGINES.manuel);
        if (r.cv) ev.cv = { adequation: r.cv.adequation, formation_experience: r.cv.formation_experience, score10: Math.round(r.cv.adequation) / 10, resume: r.cv.resume || "", origine: ORIGINES.manuel, at: new Date().toISOString() };
        ev.erreur = null; ev.manuel = true;
        q.put.run(ep, "evaluations", JSON.stringify(ev), Date.now()); bump();
        journal(ADMIN_USER || "recruteur", "submit_evaluation", opaqueId(uid + "__" + camp, ADMIN_PASSWORD), `évaluation claude.ai « IA, à valider » : score ${r.score}, recommandation ${r.recommandation}${b.force ? " (remplacement)" : ""}`);
        return json(res, 200, { ok: true });
      }
      /* journal of sensitive actions (MCP writes, photo openings): the last 100, or all as CSV */
      if (p === "/api/admin/journal" && req.method === "GET") {
        const csv = url.searchParams.get("format") === "csv";
        const rows = db.prepare(`SELECT at, par, outil, cible, resume FROM journal_ecritures ORDER BY id DESC${csv ? "" : " LIMIT 100"}`).all().map(r => ({ ...r, at: new Date(r.at).toISOString() }));
        if (!csv) return json(res, 200, { entries: rows });
        const cell = (v) => { let s = String(v ?? ""); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return '"' + s.replace(/"/g, '""') + '"'; };
        res.writeHead(200, { "content-type": "text/csv; charset=utf-8", "content-disposition": "attachment; filename=journal-ecritures.csv", "cache-control": "no-store", ...SEC_HEADERS });
        return res.end("﻿" + ["date;par;outil;cible;resume", ...rows.map(r => [r.at, r.par, r.outil, r.cible, r.resume].map(cell).join(";"))].join("\r\n"));
      }
      if (p === "/api/admin/backup" && req.method === "POST") {
        if (!BACKUP_DIR) return fail(res, 400, "not_configured");
        const r = runBackup(); return r?.error ? fail(res, 500, "unavailable") : json(res, 200, r);
      }
      if (p === "/api/admin/avatar" && req.method === "POST") {
        const type = String(req.headers["content-type"] || "").split(";")[0].trim().toLowerCase();
        const data = await readBody(req, 1.5 * 1048576);
        if (!IMAGE.test(type) || realImageType(data) !== type) return fail(res, 400, "invalid_argument");
        fs.mkdirSync(AVATAR_DIR, { recursive: true });
        for (const f of fs.readdirSync(AVATAR_DIR)) fs.rmSync(path.join(AVATAR_DIR, f));
        fs.writeFileSync(path.join(AVATAR_DIR, "portrait." + type.split("/")[1]), data);
        LOG.log("info", "avatar_portrait_set", { bytes: data.length }); bump();
        return json(res, 200, { v: avatarFile()?.v });
      }
      if (p === "/api/admin/avatar" && req.method === "DELETE") { fs.rmSync(AVATAR_DIR, { recursive: true, force: true }); bump(); return json(res, 200, { ok: true }); }
      if (p === "/api/admin/retention/run" && req.method === "POST") { const r = runRetention(); return json(res, 200, { anonymised: r.due.length }); }
      if (p === "/api/admin/retention/hold" && req.method === "POST") {
        // the recruiter keeps an application longer (e.g. a candidate kept for a future offer)
        const b = await readJson(req, 4096), [uid, camp] = String(b.key || "").split("__"), months = Math.min(24, Math.max(1, Number(b.months) || 6));
        const dp = `dossiers/${uid}/c/${camp}`; if (!uid || !camp || !checkPath(dp, true)) return fail(res, 400, "invalid_argument");
        const cur = q.get.get(dp); if (!cur) return fail(res, 404, "not_found");
        const d = JSON.parse(cur.data); d.conservationJusqua = new Date(nowMs() + months * 30.44 * 864e5).toISOString();
        q.put.run(dp, dp.split("/").slice(0, -1).join("/"), JSON.stringify(d), Date.now()); bump();
        LOG.log("info", "retention_hold", { key: b.key, months }); return json(res, 200, { until: d.conservationJusqua });
      }
      if (p === "/api/admin/usage" && req.method === "GET") {
        const now = nowMs(), day = dayOf(now); sweepOral(now);
        return json(res, 200, { day, timezone: TZ_REF, oral: { used: qo.countDay.get(day).n, max: setting("oral_interviews_max_per_day"), maxPerCampaign: setting("oral_interviews_max_per_campaign_per_day"), byCampaign: qo.byCamp.all(day) },
          month: monthOf(now), budgetCapEuros: setting("monthly_budget_cap"), providers: qp.month.all(monthOf(now)) });
      }
      if (p === "/api/admin/keys" && req.method === "POST") {
        const { name } = await readJson(req, 4096);
        const label = String(name || "").trim().slice(0, 60);
        if (!label) return fail(res, 400, "invalid_argument");
        const key = "mk_" + crypto.randomBytes(20).toString("hex"), id = crypto.randomBytes(8).toString("hex");
        q.keyPut.run(id, label, sha(key).toString("hex"), key.slice(0, 7) + "…" + key.slice(-4), Date.now());
        return json(res, 200, { id, name: label, key }); // shown once, never stored in clear
      }
      const del = /^\/api\/admin\/keys\/([a-f0-9]{16})$/.exec(p);
      if (del && req.method === "DELETE") { q.keyRevoke.run(Date.now(), del[1]); return json(res, 200, { ok: true }); }
      if (p === "/api/admin/webhook" && req.method === "GET") {
        const wh = getSetting("webhook") || {};
        return json(res, 200, { url: wh.url || "", events: wh.events || [], active: !!wh.active, hasSecret: !!wh.secret, allEvents: WEBHOOK_EVENTS });
      }
      if (p === "/api/admin/webhook" && req.method === "PUT") {
        const b = await readJson(req, 8192), cur = getSetting("webhook") || {};
        const urlv = String(b.url || "").trim();
        if (urlv && !validWebhookUrl(urlv)) return json(res, 400, { error: { code: "invalid_argument", message: "URL HTTPS requise" } });
        const next = { url: urlv, events: (Array.isArray(b.events) ? b.events : []).filter(e => WEBHOOK_EVENTS.includes(e)), active: !!b.active && !!urlv, secret: cur.secret };
        let secret = null;
        if (!next.secret || b.regenerateSecret) secret = next.secret = "whsec_" + crypto.randomBytes(24).toString("hex");
        q.setPut.run("webhook", JSON.stringify(next));
        return json(res, 200, { ok: true, secret }); // a new secret is shown once
      }
      if (p === "/api/admin/webhook/test" && req.method === "POST") return json(res, emit("ping", null, true) ? 200 : 400, { ok: true });
      if (p === "/api/admin/webhook/log" && req.method === "GET") return json(res, 200, { deliveries: q.logList.all() });
      // candidate account of a dossier, and password reset (no e-mail is sent: the recruiter passes it on)
      const ra = /^\/api\/admin\/cand-account\/([a-f0-9]{32})(\/reset)?$/.exec(p);
      if (ra) {
        const a = q.accByUid.get(ra[1]);
        if (!ra[2] && req.method === "GET") return json(res, 200, { email: a?.email || null });
        if (ra[2] && req.method === "POST") {
          if (!a) return fail(res, 404, "not_found");
          const pw = crypto.randomBytes(9).toString("base64url"), salt = crypto.randomBytes(16).toString("hex");
          q.accPass.run(salt, passHash(pw, salt), ra[1]); qa.verified.run(ra[1]); // the recruiter vouches for the address
          return json(res, 200, { email: a.email, password: pw }); // shown once to the recruiter
        }
      }
      return fail(res, 404, "not_found");
    }

    if (p === "/api/me" && req.method === "GET") {
      if (who.id) return json(res, 200, { id: who.id, admin: who.admin });
      // generous: a whole campus or company can share one public IP address
      if (limited("newid:" + ipOf(req), 400, 3600000)) return fail(res, 429, "rate_limited");
      const id = crypto.randomBytes(16).toString("hex");
      return json(res, 200, { id, admin: who.admin }, { "set-cookie": setCookie("mc_id", id, 180 * 86400) });
    }
    /* ---- the candidate deletes all their data (right to erasure, loi organique 2004-63 / RGPD): immediate */
    if (p === "/api/cand/delete-me" && req.method === "POST") {
      const b = await readJson(req, 1024);
      if (!who.id || b.confirm !== "SUPPRIMER") return fail(res, 400, "invalid_argument");
      if (limited("delme:" + ipOf(req), 10, 3600000)) return fail(res, 429, "rate_limited");
      const n = deleteCandidate(db, who.id, deleteAssetsOf); bump();
      LOG.log("info", "candidate_deleted", { docs: n }); // no identifier kept
      return json(res, 200, { deleted: n }, { "set-cookie": setCookie("mc_id", "", 0) });
    }
    /* ---- interview clock: starts it once (or returns the existing one) and gives the server time to the page */
    if (p === "/api/iv/start" && req.method === "POST") {
      const b = await readJson(req, 4096), dp = `dossiers/${who.id}/c/${String(b.camp || "")}`;
      if (!who.id || !checkPath(dp, true)) return fail(res, 400, "invalid_argument");
      const cur = q.get.get(dp); if (!cur) return fail(res, 404, "not_found");
      const d = JSON.parse(cur.data);
      if (!d.ivServeur) { d.ivServeur = ivStamp(String(b.camp)); q.put.run(dp, dp.split("/").slice(0, -1).join("/"), JSON.stringify(d), Date.now()); bump(); }
      return json(res, 200, { ...d.ivServeur, now: nowMs(), graceMs: IV_GRACE_MS });
    }
    /* ---- reasoning test: the server draws the questions once (a resume gets the same ones, same option order) */
    if (p === "/api/lt/start" && req.method === "POST") {
      const b = await readJson(req, 4096), camp = String(b.camp || ""), dp = `dossiers/${who.id}/c/${camp}`;
      if (!who.id || !checkPath(dp, true)) return fail(res, 400, "invalid_argument");
      const cur = q.get.get(dp); if (!cur) return fail(res, 404, "not_found");
      const d = JSON.parse(cur.data);
      if (!d.ltServeur?.items?.length) { d.ltServeur = drawTest(docData("campagnes/" + camp), d); q.put.run(dp, dp.split("/").slice(0, -1).join("/"), JSON.stringify(d), Date.now()); bump(); }
      return json(res, 200, { niveau: d.ltServeur.niveau, items: servedItems(d.ltServeur) });
    }
    /* ---- oral interview: reserve today's place (or reuse it), give it back if abandoned at the very start */
    if ((p === "/api/oral/reserve" || p === "/api/oral/release") && req.method === "POST") {
      const b = await readJson(req, 4096), camp = String(b.camp || "");
      if (!who.id || !checkPath(`dossiers/${who.id}/c/${camp}`, true) || !q.get.get(`dossiers/${who.id}/c/${camp}`)) return fail(res, 400, "invalid_argument");
      if (limited("oral:" + who.id, 30, 3600000)) return fail(res, 429, "rate_limited");
      return json(res, 200, p.endsWith("reserve") ? reserveOral(who.id, camp) : { released: releaseOral(who.id, camp) });
    }
    if (TEST_CLOCK && p === "/api/test/clock" && req.method === "POST") {
      const b = await readJson(req, 1024); clockOffset = Number(b.offsetMs) || 0; return json(res, 200, { now: nowMs() });
    }
    /* ---- candidate accounts */
    if (p === "/api/cand/me" && req.method === "GET") {
      const a = who.id ? q.accByUid.get(who.id) : null, st = a ? qa.state.get(a.email) : null;
      return json(res, 200, { id: who.id, email: a?.email || null, verified: a ? (!!st?.verified || !MAIL_ON) : null, mail: MAIL_ON });
    }
    // link from the confirmation e-mail: activates the account and logs this browser in
    if (p === "/api/cand/verify" && req.method === "GET") {
      const a = qa.byVerify.get(sha(String(url.searchParams.get("t") || "")).toString("hex"));
      if (!a || a.vexp < Date.now()) { res.writeHead(302, { location: "/?lien-expire#espace", "cache-control": "no-store", ...SEC_HEADERS }); return res.end(); }
      qa.verified.run(a.uid); q.accLogin.run(Date.now(), a.uid);
      res.writeHead(302, { location: "/?compte-active#espace", "cache-control": "no-store", ...SEC_HEADERS, "set-cookie": setCookie("mc_id", a.uid, 180 * 86400) });
      return res.end();
    }
    // the replies below never say whether an address has an account (no account enumeration)
    if (p === "/api/cand/resend" && req.method === "POST") {
      const b = await readJson(req, 4096), email = String(b.email || "").trim().toLowerCase();
      if (limited("cmail:" + ipOf(req), 10, 3600000) || limited("cmail:" + email, 3, 3600000)) return fail(res, 429, "rate_limited");
      const a = qa.state.get(email);
      if (a && !a.verified && MAIL_ON) await sendVerify(req, a.uid, a.email);
      return json(res, 200, { ok: true });
    }
    if (p === "/api/cand/forgot" && req.method === "POST") {
      const b = await readJson(req, 4096), email = String(b.email || "").trim().toLowerCase();
      if (limited("cmail:" + ipOf(req), 10, 3600000) || limited("cmail:" + email, 3, 3600000)) return fail(res, 429, "rate_limited");
      const a = qa.state.get(email);
      if (a && MAIL_ON) {
        const [t, h] = newToken(); qa.setReset.run(h, Date.now() + 2 * 3600000, a.uid);
        await sendMail(a.email, "Réinitialisation de votre mot de passe - Matine Consulting",
          `Bonjour,\n\nPour choisir un nouveau mot de passe pour votre compte candidat Matine Consulting, cliquez sur ce lien (valable 2 heures) :\n\n${publicBase(req)}/?nouveau-mdp=${t}#espace\n\nSi vous n’avez rien demandé, ignorez ce message : votre mot de passe actuel reste valable.\n\nL’équipe recrutement de Matine Consulting\n(message automatique, merci de ne pas y répondre)`);
      }
      return json(res, 200, { ok: true, mail: MAIL_ON });
    }
    if (p === "/api/cand/reset" && req.method === "POST") {
      if (limited("creset:" + ipOf(req), 20, 3600000)) return fail(res, 429, "rate_limited");
      const b = await readJson(req, 4096), pw = String(b.password || "");
      const a = qa.byReset.get(sha(String(b.token || "")).toString("hex"));
      if (!a || a.rexp < Date.now()) return json(res, 400, { error: { code: "expired", message: "Ce lien a expiré ou a déjà servi. Demandez un nouveau lien." } });
      if (pw.length < 8 || pw.length > 200) return json(res, 400, { error: { code: "invalid_argument", message: "Le mot de passe doit contenir au moins 8 caractères." } });
      const salt = crypto.randomBytes(16).toString("hex");
      qa.resetDone.run(salt, passHash(pw, salt), a.uid); q.accLogin.run(Date.now(), a.uid);
      return json(res, 200, { ok: true }, { "set-cookie": setCookie("mc_id", a.uid, 180 * 86400) });
    }
    if (p === "/api/cand/register" && req.method === "POST") {
      if (limited("creg:" + ipOf(req), 20, 3600000)) return fail(res, 429, "rate_limited");
      if (!who.id) return fail(res, 401, "not_granted");
      const b = await readJson(req, 4096), email = String(b.email || "").trim().toLowerCase(), pw = String(b.password || "");
      if (!EMAIL_RE.test(email)) return json(res, 400, { error: { code: "invalid_argument", message: "Adresse e-mail invalide." } });
      if (pw.length < 8 || pw.length > 200) return json(res, 400, { error: { code: "invalid_argument", message: "Le mot de passe doit contenir au moins 8 caractères." } });
      if (q.accByUid.get(who.id)) return json(res, 409, { error: { code: "already_exists", message: "Un compte est déjà associé à cette candidature." } });
      if (q.accByEmail.get(email)) return json(res, 409, { error: { code: "already_exists", message: "Cette adresse a déjà un compte : connectez-vous." } });
      const salt = crypto.randomBytes(16).toString("hex");
      q.accPut.run(email, who.id, salt, passHash(pw, salt), Date.now());
      if (!MAIL_ON) { qa.verified.run(who.id); return json(res, 200, { ok: true, email, verified: true }); }
      const sent = await sendVerify(req, who.id, email);
      return json(res, 200, { ok: true, email, verified: false, sent });
    }
    if (p === "/api/cand/login" && req.method === "POST") {
      const b = await readJson(req, 4096), email = String(b.email || "").trim().toLowerCase();
      if (limited("clogin:" + ipOf(req), 15, 15 * 60000) || limited("clogin:" + email, 8, 15 * 60000)) return fail(res, 429, "rate_limited");
      const a = q.accByEmail.get(email);
      // the hash is computed even for an unknown address, so the reply time does not reveal which accounts exist
      const good = passOk(b.password || "", a?.salt || "00", a?.hash || "0".repeat(64)) && !!a;
      if (!good) return json(res, 401, { error: { code: "not_granted", message: "Adresse e-mail ou mot de passe incorrect." } });
      if (MAIL_ON && !qa.state.get(email)?.verified) return json(res, 403, { error: { code: "not_verified", message: "Confirmez d’abord votre adresse e-mail en cliquant sur le lien reçu (pensez aux courriers indésirables)." } });
      q.accLogin.run(Date.now(), a.uid);
      return json(res, 200, { ok: true }, { "set-cookie": setCookie("mc_id", a.uid, 180 * 86400) });
    }
    if (p === "/api/cand/logout" && req.method === "POST") {
      return json(res, 200, { ok: true }, { "set-cookie": setCookie("mc_id", "", 0) });
    }
    if (p === "/api/login" && req.method === "POST") {
      if (limited("login:" + ipOf(req), 10, 15 * 60000)) return fail(res, 429, "rate_limited");
      const { password, user } = await readJson(req, 4096);
      // both checks always run, in constant time, so a reply never tells which of the two was wrong
      const userOk = !ADMIN_USER || crypto.timingSafeEqual(sha(String(user || "").trim().toLowerCase()), sha(ADMIN_USER.toLowerCase()));
      const passOk = typeof password === "string" && crypto.timingSafeEqual(sha(password), sha(ADMIN_PASSWORD));
      if (!(userOk && passOk)) return fail(res, 401, "not_granted");
      const token = crypto.randomBytes(32).toString("hex");
      q.sessPut.run(token, Date.now() + 12 * 3600000);
      return json(res, 200, { ok: true }, { "set-cookie": setCookie("mc_admin", token, 12 * 3600) });
    }
    if (p === "/api/logout" && req.method === "POST") {
      const t = cookies(req).mc_admin; if (t) q.sessDel.run(t);
      return json(res, 200, { ok: true }, { "set-cookie": setCookie("mc_admin", "", 0) });
    }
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
