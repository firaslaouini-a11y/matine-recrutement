/* Right to erasure without self-service deletion (CANDIDAT_LIEN_SEUL_ENABLED): the candidate, identified by his personal
   link (cookie), sends a « demande de suppression »; a recruiter handles it (delete everything, or close it with a reason,
   for instance a legal obligation to keep). Loi organique n° 2004-63: the person keeps the right to have his data erased.
   The request row keeps no personal data once handled (the free message is cleared). */
export async function routeSuppression(ctx, req, res, url, p, who) {
  const { db, fail, json, readJson, limited, bump, deleteCandidate, deleteAssetsOf, journal, opaqueId, ADMIN_PASSWORD, ADMIN_USER } = ctx;
  if (!ctx.LIEN_SEUL) return fail(res, 404, "not_found");
  const opaque = (uid) => opaqueId(uid, ADMIN_PASSWORD);
  // ---- the candidate
  if (p === "/api/cand/demande-suppression") {
    if (!who.id) return fail(res, 401, "not_granted");
    if (!db.prepare("SELECT 1 FROM docs WHERE path GLOB ? LIMIT 1").get(`dossiers/${who.id}/c/*`)) return fail(res, 404, "not_found");
    const cur = () => db.prepare("SELECT id, at, statut FROM demandes_suppression WHERE uid = ? ORDER BY id DESC LIMIT 1").get(who.id);
    if (req.method === "GET") { const c = cur(); return json(res, 200, { demande: c ? { at: c.at, statut: c.statut } : null }); }
    if (req.method === "POST") {
      if (limited("dsup:" + who.id, 5, 3600000)) return fail(res, 429, "rate_limited");
      const b = await readJson(req, 4096); let c = cur();
      if (!c || c.statut !== "ouverte") {
        db.prepare("INSERT INTO demandes_suppression(uid, at, statut, message) VALUES(?, ?, 'ouverte', ?)").run(who.id, Date.now(), String(b.message || "").trim().slice(0, 1000) || null);
        c = cur(); journal("candidat", "demande_suppression", opaque(who.id), "demande de suppression des données reçue"); bump();
      }
      return json(res, 200, { ok: true, demande: { at: c.at, statut: c.statut } });
    }
    return fail(res, 404, "not_found");
  }
  // ---- the recruiter
  if (!who.admin) return fail(res, 401, "not_granted");
  if (p === "/api/admin/suppressions" && req.method === "GET") {
    const keysOf = (uid) => db.prepare("SELECT path FROM docs WHERE path GLOB ? AND path NOT GLOB ?").all(`dossiers/${uid}/c/*`, `dossiers/${uid}/c/*/*`).map(r => uid + "__" + r.path.split("/")[3]);
    const items = db.prepare("SELECT id, uid, at, statut, message, traite_at, traite_par, motif FROM demandes_suppression ORDER BY (statut = 'ouverte') DESC, at DESC LIMIT 500").all()
      .map(r => ({ id: r.id, at: r.at, statut: r.statut, message: r.message, traiteAt: r.traite_at, traitePar: r.traite_par, motif: r.motif, dossiers: r.statut === "ouverte" ? keysOf(r.uid) : [] }));
    return json(res, 200, { items, ouvertes: items.filter(i => i.statut === "ouverte").length });
  }
  if (p === "/api/admin/suppressions/traiter" && req.method === "POST") {
    const b = await readJson(req, 4096), id = Number(b.id), action = String(b.action || ""), motif = String(b.motif || "").trim().slice(0, 300);
    const r = Number.isInteger(id) ? db.prepare("SELECT id, uid, statut FROM demandes_suppression WHERE id = ?").get(id) : null;
    if (!r) return fail(res, 404, "not_found");
    if (r.statut !== "ouverte") return json(res, 409, { error: { code: "deja_traitee", message: "Cette demande est déjà traitée." } });
    if (!["supprimer", "clore"].includes(action)) return json(res, 400, { error: { code: "invalid_argument", message: "action : supprimer ou clore" } });
    if (action === "clore" && !motif) return json(res, 400, { error: { code: "invalid_argument", message: "Indiquez le motif de la clôture sans suppression." } });
    const par = ADMIN_USER || "recruteur";
    let n = 0;
    if (action === "supprimer") { n = deleteCandidate(db, r.uid, deleteAssetsOf); bump(); }
    db.prepare("UPDATE demandes_suppression SET statut = ?, traite_at = ?, traite_par = ?, motif = ?, message = NULL WHERE id = ?").run(action === "supprimer" ? "supprimee" : "close", Date.now(), par, motif || null, id);
    journal(par, "demande_suppression_traitee", opaque(r.uid), action === "supprimer" ? `données supprimées (${n} documents)` : "demande close sans suppression : " + motif);
    return json(res, 200, { ok: true, statut: action === "supprimer" ? "supprimee" : "close", documents: n });
  }
  return fail(res, 404, "not_found");
}
