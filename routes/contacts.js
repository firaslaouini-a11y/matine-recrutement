/* « Contacts prioritaires » (preliminary CV score) and archiving, recruiter only — see score-store.js.
   GET  /api/admin/contacts                       every application: score, detail, correction, archiving
   POST /api/admin/contacts/corriger { key, score | null, motif }   correction of the score (journaled)
   POST /api/admin/archiver { keys:[…], archive:true|false }        archive / unarchive (journaled; never deletes)
   Archiving is not reported to Odoo: writing to Odoo is not active (lot 9). */
export async function routeContacts(ctx, req, res, url, p, who) {
  const { fail, json, readJson, SCORES, APP_KEY_RE, ADMIN_USER, bump } = ctx;
  if (!who.admin) return fail(res, 401, "not_granted");
  const par = String(ADMIN_USER || "recruteur").slice(0, 80);
  if (p === "/api/admin/contacts" && req.method === "GET") return json(res, 200, { items: SCORES.liste(), bareme: { ecole: 30, conseil: 25, diplome: 15, offre: 20, langues: 10 } });
  if (p === "/api/admin/contacts/corriger" && req.method === "POST") {
    const b = await readJson(req, 4096), key = String(b.key || "");
    if (!APP_KEY_RE.test(key)) return fail(res, 400, "invalid_argument");
    const r = SCORES.corriger(key, { score: b.score === null ? null : b.score, motif: b.motif, par });
    if (r.erreur) return json(res, 400, { error: { code: "invalid_argument", message: r.erreur } });
    bump(); return json(res, 200, r);
  }
  /* the recruiter erases an application (Matine policy: the candidate asks, the recruiter deletes). Everything goes on
     the server: the dossier, its evaluation, its files (CV, identity photos), its opinion, link, booking, score, pipeline;
     the whole person when it was their only application. Journaled; the log keeps no identifier. */
  if (p === "/api/admin/dossier/supprimer" && req.method === "POST") {
    const { db, docData, q, deleteCandidate, deleteAssetsOf, deleteAssetIds, journal, opaqueId, ADMIN_PASSWORD, LOG } = ctx;
    const b = await readJson(req, 4096), key = String(b.key || ""), m = APP_KEY_RE.exec(key);
    if (!m) return fail(res, 400, "invalid_argument");
    const [, uid, camp] = m, pth = `dossiers/${uid}/c/${camp}`, d = docData(pth);
    if (!d) return fail(res, 404, "not_found");
    const autres = db.prepare("SELECT COUNT(*) AS n FROM docs WHERE path GLOB ? AND path NOT GLOB ? AND path != ?").get(`dossiers/${uid}/c/*`, `dossiers/${uid}/c/*/*`, pth).n;
    let n;
    if (!autres) n = deleteCandidate(db, uid, deleteAssetsOf);
    else {
      const ids = [d.cvAsset, ...(d.identite?.photos || []).map(x => x.id), ...((d.transcript || d.iv?.log || []).map(x => x.clip))].filter(Boolean);
      deleteAssetIds(ids);
      n = db.prepare("DELETE FROM docs WHERE path = ? OR path GLOB ? OR path = ?").run(pth, pth + "/*", "evaluations/" + key).changes;
      for (const t of ["avis_cv", "avis_historique", "liens_candidat", "rdv_lina", "score_cv", "archives", "pipeline_state", "email_queue", "stage_feedback", "stage_decision", "pipeline_history", "stage_assignment"]) { try { db.prepare(`DELETE FROM ${t} WHERE key = ?`).run(key); } catch {} }
      const ix = docData(`dossiers/${uid}`); if (ix?.etats) { const etats = { ...ix.etats }; delete etats[camp]; q.put.run(`dossiers/${uid}`, "dossiers", JSON.stringify({ ...ix, etats, maj: new Date().toISOString() }), Date.now()); }
    }
    bump();
    LOG.log("info", "candidate_deleted", { docs: n, par: "recruteur" }); // no identifier kept
    journal(par, "suppression_dossier", opaqueId(key, ADMIN_PASSWORD), `dossier supprimé par le recruteur (${autres ? "cette candidature" : "toute la personne"}, fichiers compris)`);
    return json(res, 200, { ok: true, supprimes: n, personneEntiere: !autres });
  }
  if (p === "/api/admin/archiver" && req.method === "POST") {
    const b = await readJson(req, 65536);
    if (!Array.isArray(b.keys) || !b.keys.length || typeof b.archive !== "boolean") return fail(res, 400, "invalid_argument");
    const r = SCORES.archiver(b.keys.map(String).filter(k => APP_KEY_RE.test(k)), b.archive, par); bump();
    return json(res, 200, r);
  }
  return fail(res, 404, "not_found");
}
