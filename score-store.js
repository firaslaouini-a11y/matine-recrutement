/* Preliminary CV score (score-cv.js) and archiving by the recruiter, stored apart from the dossier (migration 015):
   the candidate never reads them. The score is computed when the dossier arrives (Odoo synchronisation), again when the
   CV text, the offer or the rules change; a correction by the recruiter is kept as such (and journaled), the computed
   detail stays visible. Archiving hides a dossier from the default lists, never deletes it, and is journaled. */
import { scoreCv, SCORE_VERSION, motsOffre } from "./score-cv.js";
import { loadReferentiels } from "./avis-cv.js";

const KEY_RE = /^([a-f0-9]{32})__([A-Za-z0-9_-]{1,64})$/;
export function makeScoreStore({ db, docData, dataDir, now = () => Date.now(), journal = () => {}, opaque = (k) => k }) {
  let REF = loadReferentiels(dataDir);
  const parse = (r) => r && { key: r.key, calcule: r.score, score: r.corrige ?? r.score, corrige: r.corrige, correction: r.corrige == null ? null : { par: r.corrige_par, at: r.corrige_at, motif: r.motif }, detail: JSON.parse(r.detail), calculeAt: r.calcule_at };
  const row = (key) => parse(db.prepare("SELECT * FROM score_cv WHERE key = ?").get(key));
  function calculer(key, { force = false } = {}) {
    const m = KEY_RE.exec(String(key || "")); if (!m) return null;
    const d = docData(`dossiers/${m[1]}/c/${m[2]}`); if (!d || d.demo || d.anonymiseAt) return null;
    const camp = docData("campagnes/" + m[2]);
    const sig = "v" + SCORE_VERSION + ":" + String(d.cvTexte || "").length + ":" + (d.odooAnneesConseil || 0) + ":" + motsOffre(camp).join(",").length + ":" + (REF.ecoles?.version || "") + ":" + (REF.structures?.version || "");
    const cur = db.prepare("SELECT sig FROM score_cv WHERE key = ?").get(key);
    if (cur && cur.sig === sig && !force) return row(key);
    const r = scoreCv({ texte: d.cvTexte, odoo: { anneesConseil: d.odooAnneesConseil }, camp }, REF);
    // a recomputation keeps the recruiter's correction
    db.prepare("INSERT INTO score_cv(key, score, detail, sig, calcule_at) VALUES(?, ?, ?, ?, ?) ON CONFLICT(key) DO UPDATE SET score = excluded.score, detail = excluded.detail, sig = excluded.sig, calcule_at = excluded.calcule_at")
      .run(key, r.total, JSON.stringify(r), sig, now());
    return row(key);
  }
  // every application (demo and anonymised ones excepted), with its score computed on the fly when missing or outdated
  function liste() {
    const arch = new Map(db.prepare("SELECT key, at, par FROM archives").all().map(a => [a.key, a]));
    const out = [];
    for (const r of db.prepare("SELECT path FROM docs WHERE path GLOB 'dossiers/*/c/*' AND path NOT GLOB 'dossiers/*/c/*/*'").all()) {
      const [, uid, , camp] = r.path.split("/"), key = uid + "__" + camp;
      const s = calculer(key); if (!s) continue;
      const a = arch.get(key);
      out.push({ key, score: s.score, calcule: s.calcule, corrige: s.corrige, correction: s.correction, criteres: s.detail.criteres, lisible: s.detail.lisible !== false, archive: a ? { at: a.at, par: a.par } : null });
    }
    return out;
  }
  function corriger(key, { score, motif = "", par = "recruteur" }) {
    const cur = calculer(key); if (!cur) return { erreur: "dossier introuvable" };
    const t = now(), m = String(motif || "").replace(/\s+/g, " ").trim().slice(0, 300) || null;
    if (score === null) {
      db.prepare("UPDATE score_cv SET corrige = NULL, corrige_par = NULL, corrige_at = NULL, motif = NULL WHERE key = ?").run(key);
      journal(par, "score_cv", opaque(key), `score préliminaire : correction retirée (score calculé ${cur.calcule}/100)`);
      return { ok: true, score: cur.calcule };
    }
    const v = Math.round(Number(score)); if (!(v >= 0 && v <= 100)) return { erreur: "score attendu entre 0 et 100" };
    if (!m) return { erreur: "motif de la correction attendu" };
    db.prepare("UPDATE score_cv SET corrige = ?, corrige_par = ?, corrige_at = ?, motif = ? WHERE key = ?").run(v, par, t, m, key);
    journal(par, "score_cv", opaque(key), `score préliminaire corrigé : ${cur.score} → ${v}/100 (calculé ${cur.calcule}) · motif : ${m}`);
    return { ok: true, score: v };
  }
  function archiver(keys, archive, par = "recruteur") {
    const t = now(); let n = 0;
    for (const key of [...new Set(keys)].slice(0, 500)) {
      const m = KEY_RE.exec(String(key || "")); if (!m || !docData(`dossiers/${m[1]}/c/${m[2]}`)) continue;
      const was = !!db.prepare("SELECT 1 FROM archives WHERE key = ?").get(key);
      if (archive === was) continue;
      if (archive) db.prepare("INSERT INTO archives(key, at, par) VALUES(?, ?, ?)").run(key, t, par);
      else db.prepare("DELETE FROM archives WHERE key = ?").run(key);
      journal(par, archive ? "archivage" : "desarchivage", opaque(key), archive ? "dossier archivé (masqué des listes, rien n’est supprimé)" : "dossier désarchivé");
      n++;
    }
    return { ok: true, modifies: n };
  }
  const archives = () => db.prepare("SELECT key, at, par FROM archives").all();
  const recharger = () => { REF = loadReferentiels(dataDir); };
  return { calculer, liste, row, corriger, archiver, archives, recharger };
}
