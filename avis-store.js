/* Avis sur le CV (lot 2), stored apart from the dossier (tables avis_cv and avis_historique, migration 010): the candidate
   can read his dossier, never the internal opinion. The platform PROPOSES (avis-cv.js, no AI); the recruiter VALIDATES or
   CORRECTS, one by one or in a batch; every validation is kept (who, when, former and new value, reason) and journalled. */
import { avisCv, loadReferentiels, STATUTS, AVIS_VERSION } from "./avis-cv.js";

const KEY_RE = /^([a-f0-9]{32})__([A-Za-z0-9_-]{1,64})$/;
export const FINAUX = ["eligible", "non_eligible"]; // a validated opinion is one of these; « à vérifier » is only proposed

export function makeAvisStore({ db, docData, dataDir, now = () => Date.now(), journal = () => {}, opaque = (k) => k, onValide = () => {} }) {
  let REF = loadReferentiels(dataDir);
  const row = (key) => {
    const r = db.prepare("SELECT * FROM avis_cv WHERE key = ?").get(key); if (!r) return null;
    return { key, propose: r.propose ? JSON.parse(r.propose) : null, proposeAt: r.propose_at, valide: r.valide, validePar: r.valide_par, valideAt: r.valide_at, motif: r.motif };
  };
  const dossierOf = (key) => { const m = KEY_RE.exec(String(key || "")); return m ? docData(`dossiers/${m[1]}/c/${m[2]}`) : null; };
  // the proposal: computed once, again when the CV text changes (force) or when the referentials change (version)
  function proposer(key, { force = false } = {}) {
    const d = dossierOf(key); if (!d) return null;
    const cur = row(key), sig = "v" + AVIS_VERSION + ":" + String(d.cvTexte || "").length + ":" + (d.odooAnneesConseil || 0) + ":" + (REF.ecoles?.version || "") + ":" + (REF.structures?.version || "");
    if (cur?.propose && !force && cur.propose.sig === sig) return cur;
    const p = { ...avisCv({ texte: d.cvTexte, odoo: { anneesConseil: d.odooAnneesConseil } }, REF), sig };
    db.prepare("INSERT INTO avis_cv(key, propose, propose_at) VALUES(?, ?, ?) ON CONFLICT(key) DO UPDATE SET propose = excluded.propose, propose_at = excluded.propose_at").run(key, JSON.stringify(p), now());
    return row(key);
  }
  // every application of the platform (demo ones excepted) with its opinion, proposed on the fly when missing
  function liste() {
    const out = [];
    for (const r of db.prepare("SELECT path, data FROM docs WHERE path GLOB 'dossiers/*/c/*' AND path NOT GLOB 'dossiers/*/c/*/*'").all()) {
      let d; try { d = JSON.parse(r.data); } catch { continue; }
      if (d.demo || d.anonymiseAt) continue;
      const [, uid, , camp] = r.path.split("/"), key = uid + "__" + camp;
      const a = proposer(key); if (a) out.push(a);
    }
    return out;
  }
  // validation by the recruiter: statut given (correction) or the proposal confirmed (only if it is final)
  function valider(key, { statut = null, motif = "", par = "recruteur" } = {}) {
    if (!KEY_RE.test(String(key || ""))) return { key, erreur: "dossier invalide" };
    const a = row(key) || proposer(key); if (!a) return { key, erreur: "dossier introuvable" };
    const vers = statut || a.propose?.statut;
    if (!FINAUX.includes(vers)) return { key, erreur: "avis « à vérifier » : choisissez Éligible ou Non éligible" };
    const t = now(), m = String(motif || "").replace(/\s+/g, " ").trim().slice(0, 500) || null, de = a.valide || null;
    if (de === vers && !m) return { key, ok: true, inchange: true, valide: vers };
    db.prepare("UPDATE avis_cv SET valide = ?, valide_par = ?, valide_at = ?, motif = ? WHERE key = ?").run(vers, par, t, m, key);
    db.prepare("INSERT INTO avis_historique(key, de, vers, propose, par, at, motif) VALUES(?, ?, ?, ?, ?, ?, ?)").run(key, de, vers, a.propose?.statut || null, par, t, m);
    journal(par, "avis_cv", opaque(key), `avis sur le CV : ${de ? STATUTS[de] : "—"} → ${STATUTS[vers]} (proposé : ${STATUTS[a.propose?.statut] || "—"})${m ? " · motif : " + m : ""}`);
    try { onValide(key, vers, de); } catch {}
    return { key, ok: true, valide: vers, de };
  }
  const historique = (key) => db.prepare("SELECT de, vers, propose, par, at, motif FROM avis_historique WHERE key = ? ORDER BY id").all(key);
  const referentiels = () => ({ ecoles: { version: REF.ecoles?.version || null, source: REF.ecoles?.source || null, n: REF.ecoles?.ecoles?.length || 0, reconnues: (REF.ecoles?.ecoles || []).filter(e => e.reconnue).map(e => e.nom) },
    structures: { version: REF.structures?.version || null, source: REF.structures?.source || null, n: REF.structures?.structures?.length || 0 }, regle: REF.ecoles?.regle || "" });
  const recharger = () => { REF = loadReferentiels(dataDir); return referentiels(); };
  return { proposer, liste, valider, row, historique, referentiels, recharger };
}
