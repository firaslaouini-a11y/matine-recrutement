/* Versioned, idempotent database migrations.
   - Each migration runs once, inside a transaction, and is recorded in schema_migrations (id, applied).
   - A migration NEVER deletes data: it only adds tables, columns, indexes, or adds fields to documents.
   - Each one must also be safe to run on a database where its change already exists (idempotent).
   - Test a new migration on a copy of the production database first:
       node scripts/migrate.js chemin\vers\copie.sqlite
   Append new migrations at the end; never edit or reorder one that has already been deployed. */

import fs from "node:fs";
import { GRID9, GRID_CDI } from "./evaluation.js";
import { estDocCandidat, avecNomMajuscules } from "./noms.js";

const hasColumn =(db, table, col) => db.prepare(`PRAGMA table_info(${table})`).all().some(c => c.name === col);
const addColumn = (db, table, col, type) => { if (!hasColumn(db, table, col)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${type}`); };

export const MIGRATIONS = [
  {
    id: "000-baseline",
    // the tables of version 1 (all IF NOT EXISTS: a no-op on the production database, which already has them)
    up(db) {
      db.exec(`
        CREATE TABLE IF NOT EXISTS docs (path TEXT PRIMARY KEY, parent TEXT NOT NULL, data TEXT NOT NULL, updated INTEGER NOT NULL);
        CREATE INDEX IF NOT EXISTS docs_parent ON docs(parent);
        CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, expires INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS leases (path TEXT PRIMARY KEY, holder TEXT NOT NULL, expires INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS assets (id TEXT PRIMARY KEY, owner TEXT NOT NULL, type TEXT NOT NULL, size INTEGER NOT NULL, created INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS api_keys (id TEXT PRIMARY KEY, name TEXT NOT NULL, hash TEXT NOT NULL UNIQUE, prefix TEXT NOT NULL, created INTEGER NOT NULL, last_used INTEGER, revoked INTEGER);
        CREATE TABLE IF NOT EXISTS settings (k TEXT PRIMARY KEY, v TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS webhook_log (id TEXT PRIMARY KEY, event TEXT NOT NULL, url TEXT NOT NULL, status TEXT NOT NULL, code INTEGER, attempts INTEGER NOT NULL, created INTEGER NOT NULL, updated INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS cand_accounts (email TEXT PRIMARY KEY, uid TEXT NOT NULL UNIQUE, salt TEXT NOT NULL, hash TEXT NOT NULL, created INTEGER NOT NULL, last_login INTEGER);
      `);
    },
  },
  {
    id: "001-cand-accounts-verification",
    // e-mail verification and password reset columns (previously added by ad-hoc ALTER statements)
    up(db) { for (const [c, t] of [["verified", "INTEGER"], ["vhash", "TEXT"], ["vexp", "INTEGER"], ["rhash", "TEXT"], ["rexp", "INTEGER"]]) addColumn(db, "cand_accounts", c, t); },
  },
  {
    id: "002-campaign-contract-type",
    // lot B: every campaign gets a contract type; the campaigns of version 1 were all PFE internships
    up(db) {
      const rows = db.prepare("SELECT path, data FROM docs WHERE parent = 'campagnes'").all();
      const put = db.prepare("UPDATE docs SET data = ? WHERE path = ?");
      for (const r of rows) {
        const d = JSON.parse(r.data);
        if (!d.typeContrat) { d.typeContrat = "stage_pfe"; put.run(JSON.stringify(d), r.path); }
      }
    },
  },
  {
    id: "003-oral-quota",
    // lot C: oral interviews started per day (reserved atomically), and the spending of paid providers per month
    up(db) {
      db.exec(`
        CREATE TABLE IF NOT EXISTS oral_sessions (key TEXT PRIMARY KEY, day TEXT NOT NULL, camp TEXT NOT NULL, uid TEXT NOT NULL, started INTEGER NOT NULL, released INTEGER);
        CREATE INDEX IF NOT EXISTS oral_sessions_day ON oral_sessions(day);
        CREATE TABLE IF NOT EXISTS provider_usage (month TEXT NOT NULL, provider TEXT NOT NULL, cost_cents INTEGER NOT NULL DEFAULT 0, units INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (month, provider));
      `);
    },
  },
  {
    id: "004-journal-ecritures",
    // v3: one journal for sensitive actions — writes made through the MCP tools (lot B) and each opening of a hidden
    // identity photo (lot A2): when, who, which tool or action, which target (opaque id), a short summary (no content)
    up(db) {
      db.exec(`
        CREATE TABLE IF NOT EXISTS journal_ecritures (id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, par TEXT NOT NULL, outil TEXT NOT NULL, cible TEXT NOT NULL, resume TEXT NOT NULL);
        CREATE INDEX IF NOT EXISTS journal_ecritures_at ON journal_ecritures(at);
      `);
    },
  },
  {
    id: "005-grille-obligatoire-souhaitable",
    // v3 lot C: the grid copied into each campaign gets « obligatoire / souhaitable » and its hints, from the standard
    // criterion with the same id; a criterion that already has a level, or an unknown one, is left as it is
    up(db) {
      const std = new Map([...GRID9, ...GRID_CDI].map(g => [g.id, g]));
      const rows = db.prepare("SELECT path, data FROM docs WHERE parent = 'campagnes' OR parent = 'modeles'").all();
      const put = db.prepare("UPDATE docs SET data = ? WHERE path = ?");
      for (const r of rows) {
        const d = JSON.parse(r.data), g = r.path.startsWith("modeles/") ? d.grille : d.modele?.grille;
        if (!Array.isArray(g)) continue;
        let changed = false;
        for (const c of g) { const s = std.get(c?.id); if (s && !c.niveau) { c.niveau = s.niveau; c.indices ??= s.indices; changed = true; } }
        if (changed) put.run(JSON.stringify(d), r.path);
      }
    },
  },
  {
    id: "006-banque-logique",
    // v3 lot D: the answer keys of the reasoning-test bank (banques/logique.json) are added to config/logique;
    // a key already present in the database is never changed
    up(db) {
      let items = [];
      try { items = JSON.parse(fs.readFileSync(new URL("./banques/logique.json", import.meta.url), "utf8")).items || []; } catch { return; }
      const r = db.prepare("SELECT data FROM docs WHERE path = 'config/logique'").get();
      const d = r ? JSON.parse(r.data) : {}; d.cles ??= {};
      let n = 0; for (const it of items) if (typeof it.r === "number" && typeof d.cles[it.id] !== "number") { d.cles[it.id] = it.r; n++; }
      // (added with migration 007: a fresh database records which order of the options its keys follow)
      if (!r) d.banqueVersion = JSON.parse(fs.readFileSync(new URL("./banques/logique.json", import.meta.url), "utf8")).version;
      if (!n && r) return;
      db.prepare("INSERT INTO docs(path, parent, data, updated) VALUES('config/logique', 'config', ?, ?) ON CONFLICT(path) DO UPDATE SET data = excluded.data, updated = excluded.updated").run(JSON.stringify(d), Date.now());
    },
  },
  {
    id: "007-banque-logique-ordre",
    // v3, final review: in bank version 2 the right answer was most often the 2nd option (28 questions out of 44).
    // Bank version 3 spreads it evenly (11 per position). Everything that stored an index in the OLD order is converted
    // with NEW_POS[id][old index]: the keys in config/logique, the answers of earlier dossiers (logique.reponses and an
    // unfinished lt.answers), and the server draws (ltServeur.perm, whose served answers themselves do not change).
    // A database whose keys already follow version 3 (banqueVersion 3, a fresh install) is left as it is.
    up(db) {
      const NEW_POS = {"S1":[1,0,2,3],"S2":[0,1,2,3],"S3":[0,2,1,3],"S4":[0,3,1,2],"S5":[1,0,2,3],"S6":[1,0,2,3],"S7":[0,2,1,3],"S8":[0,3,1,2],"S9":[1,0,2,3],"S10":[0,2,1,3],"S11":[2,0,1,3],"N1":[0,1,2,3],"N2":[2,0,1,3],"N3":[0,3,1,2],"N4":[1,0,2,3],"N5":[0,1,2,3],"N6":[2,0,1,3],"N7":[0,3,1,2],"N8":[1,0,2,3],"N9":[0,2,1,3],"N10":[0,2,1,3],"N11":[0,3,1,2],"P1":[0,1,2,3],"P2":[0,3,1,2],"P3":[0,1,2,3],"P4":[0,1,2,3],"P5":[0,1,2,3],"P6":[0,3,1,2],"P7":[1,0,2,3],"P8":[0,2,1,3],"P9":[2,0,1,3],"P10":[0,3,1,2],"P11":[0,1,2,3],"V1":[0,3,1,2],"V2":[1,2,3,0],"V3":[0,1,2,3],"V4":[0,2,1,3],"V5":[0,3,1,2],"V6":[1,0,2,3],"V7":[0,1,2,3],"V8":[2,0,1,3],"V9":[0,1,2,3],"V10":[1,0,2,3],"V11":[0,2,3,1]};
      const conv = (id, i) => Number.isInteger(i) && NEW_POS[id] ? NEW_POS[id][i] ?? i : i;
      const r = db.prepare("SELECT data FROM docs WHERE path = 'config/logique'").get();
      const cfg = r ? JSON.parse(r.data) : null;
      if (cfg?.banqueVersion >= 3) return;
      const put = db.prepare("UPDATE docs SET data = ? WHERE path = ?");
      if (cfg) { for (const id of Object.keys(cfg.cles || {})) cfg.cles[id] = conv(id, cfg.cles[id]); cfg.banqueVersion = 3; put.run(JSON.stringify(cfg), "config/logique"); }
      for (const row of db.prepare("SELECT path, data FROM docs WHERE path LIKE 'dossiers/%/c/%'").all()) {
        const d = JSON.parse(row.data); let ch = false;
        if (Array.isArray(d.ltServeur?.items)) { for (const it of d.ltServeur.items) if (Array.isArray(it.perm)) { it.perm = it.perm.map(i => conv(it.id, i)); ch = true; } }
        else {
          for (const a of d.logique?.reponses || []) if (Number.isInteger(a?.choix)) { a.choix = conv(a.id, a.choix); ch = true; }
          for (const a of d.lt?.answers || []) if (Number.isInteger(a?.choix)) { a.choix = conv(a.id, a.choix); ch = true; }
        }
        if (ch) put.run(JSON.stringify(d), row.path);
      }
    },
  },
  {
    id: "008-pipeline-v2",
    // part 1: the recruitment pipeline in its OWN tables (the candidate never reads feedback or decisions). The v3 stage of
    // each application is carried over (« Dossier en cours d'étude » → Évaluation, manager / partner / proposition /
    // embauché unchanged, non retenu unchanged). An application at the v3 « Entretien RH » (which came AFTER partner) or
    // at an unknown custom stage is NOT moved: it is listed for a manual decision (a_decider). Nothing is deleted.
    up(db) {
      db.exec(`
        CREATE TABLE IF NOT EXISTS pipeline_state (key TEXT PRIMARY KEY, uid TEXT NOT NULL, camp TEXT NOT NULL, etape TEXT, entered_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, a_decider TEXT);
        CREATE TABLE IF NOT EXISTS pipeline_history (id INTEGER PRIMARY KEY AUTOINCREMENT, key TEXT NOT NULL, from_etape TEXT, to_etape TEXT NOT NULL, motif TEXT, saut INTEGER NOT NULL DEFAULT 0, par TEXT NOT NULL, at INTEGER NOT NULL);
        CREATE INDEX IF NOT EXISTS pipeline_history_key ON pipeline_history(key);
        CREATE TABLE IF NOT EXISTS stage_feedback (id INTEGER PRIMARY KEY AUTOINCREMENT, key TEXT NOT NULL, etape TEXT NOT NULL, intervieweur TEXT NOT NULL, version INTEGER NOT NULL, data TEXT NOT NULL, auteur TEXT NOT NULL, source TEXT NOT NULL DEFAULT 'saisie', brouillon INTEGER NOT NULL DEFAULT 0, remplace_par INTEGER, at INTEGER NOT NULL);
        CREATE INDEX IF NOT EXISTS stage_feedback_key ON stage_feedback(key, etape);
        CREATE TABLE IF NOT EXISTS stage_decision (id INTEGER PRIMARY KEY AUTOINCREMENT, key TEXT NOT NULL, etape TEXT NOT NULL, decision TEXT NOT NULL, motif TEXT, par TEXT NOT NULL, at INTEGER NOT NULL);
        CREATE INDEX IF NOT EXISTS stage_decision_key ON stage_decision(key, etape);
        CREATE TABLE IF NOT EXISTS email_queue (id INTEGER PRIMARY KEY AUTOINCREMENT, key TEXT NOT NULL, modele TEXT NOT NULL, destinataire TEXT, objet TEXT, corps TEXT, statut TEXT NOT NULL, cree_par TEXT NOT NULL, cree_at INTEGER NOT NULL, maj_at INTEGER NOT NULL, envoye_at INTEGER, par_envoi TEXT, ref_externe TEXT);
        CREATE INDEX IF NOT EXISTS email_queue_statut ON email_queue(statut);
        CREATE TABLE IF NOT EXISTS interviewers (id TEXT PRIMARY KEY, login TEXT NOT NULL UNIQUE, nom TEXT NOT NULL, role TEXT NOT NULL, salt TEXT NOT NULL, hash TEXT NOT NULL, actif INTEGER NOT NULL DEFAULT 1, created INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS interviewer_sessions (token TEXT PRIMARY KEY, interviewer TEXT NOT NULL, expires INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS stage_assignment (key TEXT NOT NULL, etape TEXT NOT NULL, interviewer TEXT NOT NULL, par TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (key, etape, interviewer));
      `);
      const MAP = { "Dossier en cours d’étude": "evaluation", "Entretien manager": "entretien_manager", "Entretien partner": "entretien_partner", "Proposition d’embauche": "proposition", "Embauché": "embauche", "Non retenu": "non_retenu" };
      const has = db.prepare("SELECT 1 FROM pipeline_state WHERE key = ?"), ins = db.prepare("INSERT INTO pipeline_state(key, uid, camp, etape, entered_at, updated_at, a_decider) VALUES(?, ?, ?, ?, ?, ?, ?)");
      const hist = db.prepare("INSERT INTO pipeline_history(key, from_etape, to_etape, motif, saut, par, at) VALUES(?, NULL, ?, ?, 0, 'migration 008', ?)");
      for (const r of db.prepare("SELECT path, data FROM docs WHERE path LIKE 'dossiers/%/c/%'").all()) {
        const d = JSON.parse(r.data); if (!d.etape?.label) continue;
        const [, uid, , camp] = r.path.split("/"), key = uid + "__" + camp;
        if (has.get(key)) continue;
        const at = Date.parse(d.etape.at || "") || Date.now(), to = MAP[d.etape.label] || null;
        ins.run(key, uid, camp, to, at, Date.now(), to ? null : `étape v3 « ${d.etape.label} » : à décider (l’ordre est désormais RH, puis manager, puis partner)`);
        if (to) hist.run(key, to, `reprise de l’étape v3 « ${d.etape.label} »`, at);
      }
    },
  },
  {
    id: "009-odoo-recueil",
    // part 2, lot 2.1: applications collected from Odoo (read only, by the ATS). odoo_links: one row per Odoo applicant
    // (its ATS dossier once imported, or why it waits: job not linked to a campaign yet, CV not attached yet);
    // odoo_stages: the stage changes seen in Odoo (traceability; the ATS stays the source of truth of its own pipeline);
    // odoo_events: a technical log WITHOUT personal data (ids, counts, error messages). New tables only.
    up(db) {
      db.exec(`
        CREATE TABLE IF NOT EXISTS odoo_links (odoo_id INTEGER PRIMARY KEY, key TEXT, statut TEXT NOT NULL, job_id INTEGER, job_nom TEXT, cv_att INTEGER, odoo_etape TEXT, odoo_write TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
        CREATE INDEX IF NOT EXISTS odoo_links_key ON odoo_links(key);
        CREATE INDEX IF NOT EXISTS odoo_links_statut ON odoo_links(statut);
        CREATE TABLE IF NOT EXISTS odoo_stages (id INTEGER PRIMARY KEY AUTOINCREMENT, odoo_id INTEGER NOT NULL, de TEXT, vers TEXT NOT NULL, odoo_at TEXT, vu_at INTEGER NOT NULL);
        CREATE INDEX IF NOT EXISTS odoo_stages_id ON odoo_stages(odoo_id);
        CREATE TABLE IF NOT EXISTS odoo_events (id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, type TEXT NOT NULL, odoo_id INTEGER, statut TEXT NOT NULL, detail TEXT);
        CREATE INDEX IF NOT EXISTS odoo_events_at ON odoo_events(at);
      `);
    },
  },
  {
    id: "010-avis-cv",
    // lot 2: the opinion on the CV (eligibility), PROPOSED by the platform and VALIDATED by the recruiter. Kept apart from
    // the dossier (which the candidate can read): the candidate never sees the internal reasons. avis_historique: every
    // validation or correction (who, when, former and new value, reason). New tables only.
    up(db) {
      db.exec(`
        CREATE TABLE IF NOT EXISTS avis_cv (key TEXT PRIMARY KEY, propose TEXT, propose_at INTEGER, valide TEXT, valide_par TEXT, valide_at INTEGER, motif TEXT);
        CREATE INDEX IF NOT EXISTS avis_cv_valide ON avis_cv(valide);
        CREATE TABLE IF NOT EXISTS avis_historique (id INTEGER PRIMARY KEY AUTOINCREMENT, key TEXT NOT NULL, de TEXT, vers TEXT NOT NULL, propose TEXT, par TEXT NOT NULL, at INTEGER NOT NULL, motif TEXT);
        CREATE INDEX IF NOT EXISTS avis_historique_key ON avis_historique(key);
      `);
    },
  },
  {
    id: "011-parcours-lina",
    // lot 4: the personal link of a candidate received from Odoo (no account) and the booking of the interview with Lina
    // (« libre » today, or « rdv » in one of the campaign's slots). New tables only.
    up(db) {
      db.exec(`
        CREATE TABLE IF NOT EXISTS liens_candidat (token TEXT PRIMARY KEY, key TEXT NOT NULL, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, ouvert_at INTEGER);
        CREATE INDEX IF NOT EXISTS liens_candidat_key ON liens_candidat(key);
        CREATE TABLE IF NOT EXISTS rdv_lina (key TEXT PRIMARY KEY, mode TEXT NOT NULL, debut INTEGER NOT NULL, fin INTEGER NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, annule_at INTEGER);
        CREATE INDEX IF NOT EXISTS rdv_lina_debut ON rdv_lina(debut);
      `);
    },
  },
  {
    id: "012-rdv-confirmation",
    // the recruiter opened the confirmation e-mail of the booked slot (reset when the candidate changes his slot). New column.
    up(db) {
      const cols = db.prepare("PRAGMA table_info(rdv_lina)").all().map(c => c.name);
      if (!cols.includes("confirmation_at")) db.exec("ALTER TABLE rdv_lina ADD COLUMN confirmation_at INTEGER");
    },
  },
  {
    id: "013-lien-revocation",
    // a personal link renewed by the recruiter is revoked: every browser that opened it loses access. New column.
    up(db) {
      const cols = db.prepare("PRAGMA table_info(liens_candidat)").all().map(c => c.name);
      if (!cols.includes("revoque_at")) db.exec("ALTER TABLE liens_candidat ADD COLUMN revoque_at INTEGER");
    },
  },
  {
    id: "014-demandes-suppression",
    // the candidate asks for the erasure of his data, a recruiter handles it (no more self-service deletion). New table.
    up(db) {
      db.exec(`CREATE TABLE IF NOT EXISTS demandes_suppression (id INTEGER PRIMARY KEY AUTOINCREMENT, uid TEXT NOT NULL, at INTEGER NOT NULL,
        statut TEXT NOT NULL DEFAULT 'ouverte', message TEXT, traite_at INTEGER, traite_par TEXT, motif TEXT);
        CREATE INDEX IF NOT EXISTS demandes_suppression_uid ON demandes_suppression(uid);`);
    },
  },
  {
    id: "015-score-cv-archives",
    // preliminary CV score by rules (computed, then possibly corrected by the recruiter) and the recruiter's archiving.
    // New tables only: nothing existing changes.
    up(db) {
      db.exec(`CREATE TABLE IF NOT EXISTS score_cv (key TEXT PRIMARY KEY, score INTEGER NOT NULL, detail TEXT NOT NULL, sig TEXT, calcule_at INTEGER NOT NULL,
        corrige INTEGER, corrige_par TEXT, corrige_at INTEGER, motif TEXT);
        CREATE TABLE IF NOT EXISTS archives (key TEXT PRIMARY KEY, at INTEGER NOT NULL, par TEXT);`);
    },
  },
  {
    id: "016-noms-majuscules",
    // candidate surnames in capitals (« Ben Salah » → « BEN SALAH »), as every new one is stored from 4.12.0. Only the `nom`
    // field of candidate documents (candidats/<key>, dossiers/<uid>/c/<campagne>) changes; first names stay as typed.
    up(db) {
      const rows = db.prepare(`SELECT path, data FROM docs WHERE (path LIKE 'candidats/%' OR path LIKE 'dossiers/%/c/%') AND json_type(data, '$.nom') = 'text'`).all();
      const put = db.prepare("UPDATE docs SET data = ? WHERE path = ?");
      for (const r of rows) {
        if (!estDocCandidat(r.path)) continue;
        const d = JSON.parse(r.data), n = avecNomMajuscules(d);
        if (n !== d) put.run(JSON.stringify(n), r.path);
      }
    },
  },
];

export function migrate(db, { log = () => {}, list = MIGRATIONS } = {}) {
  db.exec("CREATE TABLE IF NOT EXISTS schema_migrations (id TEXT PRIMARY KEY, applied INTEGER NOT NULL)");
  const done = new Set(db.prepare("SELECT id FROM schema_migrations").all().map(r => r.id));
  const mark = db.prepare("INSERT INTO schema_migrations(id, applied) VALUES(?, ?)");
  const applied = [];
  for (const m of list) {
    if (done.has(m.id)) continue;
    db.exec("BEGIN IMMEDIATE");
    try { m.up(db); mark.run(m.id, Date.now()); db.exec("COMMIT"); }
    catch (e) { db.exec("ROLLBACK"); throw new Error(`migration ${m.id} échouée : ${e.message}`); }
    applied.push(m.id); log("migration appliquée : " + m.id);
  }
  return applied;
}
