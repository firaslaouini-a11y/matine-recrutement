/* Reclassification of an application into the internship campaign (10 December 2026). The candidate applied on
   mymatine.com to a job (Analyst, Senior…) but asks for an internship (stage-detect.js, or a proposal prepared with
   Claude Code and checked by the recruiter). On the recruiter's click:
     1. Odoo first: the applicant's job becomes the internship job (odoo-ecriture.js, checked by reading it back);
        if Odoo refuses, nothing moves;
     2. the platform: the dossier moves to the internship campaign (same person, same Odoo link), with everything keyed
        on the application (opinion, personal link, booking, score, archiving, pipeline, evaluation), in one transaction;
        the opinion and the preliminary score are computed again for the new campaign.
   Refused once the interview has started. Journaled. Never automatic. */
import { detecterStage } from "./stage-detect.js";

const KEY_RE = /^([a-f0-9]{32})__([A-Za-z0-9_-]{1,64})$/;
const TABLES = ["avis_cv", "avis_historique", "liens_candidat", "rdv_lina", "archives", "odoo_links",
  "pipeline_state", "email_queue", "stage_feedback", "stage_decision", "pipeline_history", "stage_assignment"];

export function makeReclassement({ db, docData, putDoc, delDoc, bump = () => {}, journal = () => {}, opaque = (k) => k, ecriture, jobIntern = 41,
  avis = null, scores = null, now = () => Date.now() }) {
  // the internship campaign: the one linked to the Odoo internship job
  const cible = () => {
    for (const r of db.prepare("SELECT path, data FROM docs WHERE path GLOB 'campagnes/*' AND path NOT GLOB 'campagnes/*/*'").all()) { const c = JSON.parse(r.data); if (c.odooJobId === jobIntern) return { id: r.path.split("/")[1], c }; }
    const c = docData("campagnes/odoo-" + jobIntern); return c ? { id: "odoo-" + jobIntern, c } : null;
  };
  const commence = (d) => !!(d.ivServeur || d.iv?.log?.length || d.transcript?.length || ["entretien", "termine"].includes(d.statut));
  // every application received from Odoo, in a non-internship campaign, interview not started: the rules' verdict and
  // the proposal prepared with Claude Code (evaluations/<key>.propositionStage)
  function liste() {
    const out = [], T = cible();
    for (const r of db.prepare("SELECT path, data FROM docs WHERE path GLOB 'dossiers/*/c/*' AND path NOT GLOB 'dossiers/*/c/*/*'").all()) {
      const [, uid, , campId] = r.path.split("/"), key = uid + "__" + campId; let d; try { d = JSON.parse(r.data); } catch { continue; }
      if (d.demo || d.anonymiseAt || d.source !== "odoo" || (T && campId === T.id)) continue;
      const camp = docData("campagnes/" + campId); if (camp?.typeContrat === "stage_pfe") continue;
      const v = detecterStage({ motivation: d.odooMotivation || "", cv: d.cvTexte || "", camp });
      const prop = docData("evaluations/" + key)?.propositionStage || null;
      if (!v.vise && !prop?.vise) continue;
      out.push({ key, regles: v, proposition: prop, poste: d.odooPoste || camp?.titre || campId, commence: commence(d), motivationLue: d.odooMotivation !== undefined });
    }
    return { items: out, cible: T ? { id: T.id, titre: T.c.titre } : null, odooEcriture: !!ecriture?.actif() };
  }
  async function reclasser(key, { par = "recruteur", simulation = false, odooAussi = true, memeCommence = false } = {}) {
    const m = KEY_RE.exec(String(key || "")); if (!m) return { key, erreur: "dossier invalide" };
    const [, uid, from] = m, path = `dossiers/${uid}/c/${from}`, d = docData(path);
    if (!d) return { key, erreur: "dossier introuvable" };
    if (d.source !== "odoo" || !Number.isInteger(d.odooId)) return { key, erreur: "dossier non reçu d’Odoo" };
    if (commence(d) && !memeCommence) return { key, erreur: "l’entretien a déjà commencé : reclassement refusé" };
    const T = cible(); if (!T) return { key, erreur: "campagne Intern introuvable (poste Odoo " + jobIntern + ")" };
    if (T.id === from) return { key, erreur: "déjà dans la campagne Intern" };
    if (docData(`dossiers/${uid}/c/${T.id}`)) return { key, erreur: "un dossier existe déjà dans la campagne Intern pour cette candidature" };
    const to = uid + "__" + T.id;
    if (simulation) return { key, simulation: true, de: d.odooPoste || from, vers: T.c.titre, odoo: !!ecriture?.actif() };
    // 1. Odoo first (unless the platform alone regroups: ODOO_TOUT_EN_INTERN keeps the Odoo job as it is)
    let odoo = { job: d.odooPoste || null, inchange: true };
    if (odooAussi) {
      try { odoo = await ecriture.changerPoste(d.odooId, jobIntern); }
      catch (e) { journal(par, "reclassement_refuse", opaque(key), "Odoo : " + String(e.message).slice(0, 160)); return { key, erreur: "Odoo : " + e.message }; }
    }
    // 2. the platform, in one transaction
    const at = new Date(now()).toISOString();
    db.exec("BEGIN");
    try {
      const nd = { ...d, campagneId: T.id, campagne: T.c.titre || T.id, odooPoste: odoo.job || d.odooPoste, reclasse: { de: from, dePoste: d.odooPoste || null, at, par, odoo: !odoo.inchange } };
      putDoc(`dossiers/${uid}/c/${T.id}`, JSON.stringify(nd)); delDoc(path);
      const ix = docData(`dossiers/${uid}`) || { createdAt: at, etats: {} }, etats = { ...(ix.etats || {}) }; etats[T.id] = etats[from] || d.statut || "invite"; delete etats[from];
      putDoc(`dossiers/${uid}`, JSON.stringify({ ...ix, etats, maj: at }));
      const ev = docData("evaluations/" + key); if (ev) { putDoc("evaluations/" + to, JSON.stringify(ev)); delDoc("evaluations/" + key); }
      for (const t of TABLES) { try { db.prepare(`UPDATE ${t} SET key = ? WHERE key = ?`).run(to, key); } catch {} }
      if (!odoo.inchange) { try { db.prepare("UPDATE odoo_links SET job_id = ?, job_nom = ? WHERE key = ?").run(jobIntern, odoo.job || null, to); } catch {} }
      try { db.prepare("DELETE FROM score_cv WHERE key = ?").run(key); } catch {}
      db.exec("COMMIT");
    } catch (e) { db.exec("ROLLBACK"); journal(par, "reclassement_erreur", opaque(key), "plateforme : " + String(e.message).slice(0, 160) + " (Odoo déjà modifié : à vérifier)"); return { key, erreur: "plateforme : " + e.message + " (le poste a été changé dans Odoo : à vérifier)" }; }
    try { avis?.proposer(to, { force: true }); } catch {}
    try { scores?.calculer(to, { force: true }); } catch {}
    bump();
    journal(par, odoo.inchange ? "regroupement_intern" : "reclassement", opaque(to), odoo.inchange ? `candidature regroupée en stage sur la plateforme : ${d.odooPoste || from} → ${T.c.titre} (poste Odoo inchangé)` : `candidature reclassée en stage : ${d.odooPoste || from} → ${T.c.titre} (poste changé dans Odoo : ${odoo.job})`);
    return { key, ok: true, nouvelleCle: to, vers: T.c.titre };
  }
  /* automatic mode (decided by the administrator on 10 December 2026): every application with a STRONG signal (the
     motivation or the CV objective asks for an internship) or a proposal « vise un stage » prepared with Claude Code
     is reclassified at once; a mere hint (« Stage ? ») stays for the recruiter. One run at a time. */
  let busy = false;
  async function auto({ par = "automatique (règles)" } = {}) {
    if (busy) return { enCours: true };
    if (!ecriture?.actif()) return { reclasses: 0, desactive: true };
    busy = true; const out = { reclasses: 0, refuses: 0, erreurs: [] };
    try {
      for (const x of liste().items) {
        if (x.commence || !(x.regles?.niveau === "fort" || x.proposition?.vise === true)) continue;
        const r = await reclasser(x.key, { par });
        if (r.ok) out.reclasses++; else { out.refuses++; out.erreurs.push(r.erreur); }
      }
    } finally { busy = false; }
    return out;
  }
  // manual reclassification of ANY application received from Odoo (no signal needed): the recruiter's judgement
  function reclassable(key) {
    const m = KEY_RE.exec(String(key || "")); if (!m) return false;
    const d = docData(`dossiers/${m[1]}/c/${m[2]}`), T = cible();
    return !!(d && d.source === "odoo" && !commence(d) && T && T.id !== m[2] && docData("campagnes/" + m[2])?.typeContrat !== "stage_pfe");
  }
  /* ODOO_TOUT_EN_INTERN: every application received from Odoo goes to the internship campaign, on the platform only (the
     Odoo job is left as it is). Since 4.15.0 (administrator, 10 December 2026: « nobody applied as analyst or senior »)
     every application is regrouped, interview started or passed included: the dossier keeps its interview, evaluation and
     pipeline step. */
  let busyTout = false;
  async function toutEnIntern({ par = "automatique (tout en Intern)" } = {}) {
    if (busyTout) return { enCours: true };
    const T = cible(); if (!T) return { regroupes: 0, erreur: "campagne Intern introuvable" };
    busyTout = true; const out = { regroupes: 0, laisses: 0 };
    try {
      for (const r of db.prepare("SELECT path, data FROM docs WHERE path GLOB 'dossiers/*/c/*' AND path NOT GLOB 'dossiers/*/c/*/*'").all()) {
        const [, uid, , campId] = r.path.split("/"); if (campId === T.id) continue;
        let d; try { d = JSON.parse(r.data); } catch { continue; }
        if (d.demo || d.anonymiseAt || d.source !== "odoo") continue;
        const x = await reclasser(uid + "__" + campId, { par, odooAussi: false, memeCommence: true });
        if (x.ok) out.regroupes++; else out.laisses++;
      }
    } finally { busyTout = false; }
    return out;
  }
  return { liste, reclasser, cible, auto, reclassable, toutEnIntern };
}
