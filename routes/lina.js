/* Lot 4, candidate side: booking of the interview with Lina for a candidate received from Odoo (personal link, no account).
   The candidate only reaches his own dossier (cookie mc_id set by /l/<token>). Nothing is sent, nothing is written to Odoo. */
export async function routeLina(ctx, req, res, url, p, who) {
  const { PARCOURS, docData, fail, json, limited, readJson, SEC_HEADERS } = ctx;
  if (!who.id) return fail(res, 401, "not_granted");
  const campOf = (v) => /^[A-Za-z0-9_-]{1,64}$/.test(String(v || "")) ? String(v) : null;
  // the platform campaign, never the Odoo job (the candidate's « Poste » since 4.12.1)
  const posteDe = (camp, d) => String(docData("campagnes/" + camp)?.titre || d.campagne || "").replace(/^Odoo\s*·\s*/, "").trim();
  const own = (camp) => { const d = camp && docData(`dossiers/${who.id}/c/${camp}`); return d && d.source === "odoo" ? d : null; };
  // the slots and the candidate's booking
  if (p === "/api/lina" && req.method === "GET") {
    const camp = campOf(url.searchParams.get("camp")); if (!own(camp)) return fail(res, 404, "not_found");
    const key = who.id + "__" + camp;
    const r = PARCOURS.rdvOf(key); // what the candidate sees of his booking (not the recruiter's internal follow-up)
    // the same person already passed the interview in another dossier: no second booking (unless the recruiter allowed it)
    const d = own(camp), dp = `dossiers/${who.id}/c/${camp}`;
    const dejaPasse = !d.ivServeur && !d.doublonAutorise && !!ctx.autresDossiers?.(dp, d).some(x => x.d.ivServeur);
    return json(res, 200, { rdv: r && { mode: r.mode, debut: r.debut, fin: r.fin }, peutCommencer: PARCOURS.peutCommencer(key), dejaPasse, ...PARCOURS.creneaux(camp) });
  }
  if (p === "/api/lina/reserver" && req.method === "POST") {
    if (limited("lina:" + who.id, 20, 3600000)) return fail(res, 429, "rate_limited");
    const b = await readJson(req, 2048), camp = campOf(b.camp), d = own(camp); if (!d) return fail(res, 404, "not_found");
    if (!d.ivServeur && !d.doublonAutorise && ctx.autresDossiers?.(`dossiers/${who.id}/c/${camp}`, d).some(x => x.d.ivServeur))
      return json(res, 409, { error: { code: "deja_passe", message: "Vous avez déjà passé votre entretien avec Lina pour une autre candidature." } });
    const r = PARCOURS.reserver(who.id + "__" + camp, { mode: b.mode, debut: b.debut, jour: b.jour });
    if (r.erreur) return json(res, 409, { error: { code: r.erreur, message: r.message || r.erreur } });
    return json(res, 200, { ok: true, rdv: r.rdv && { mode: r.rdv.mode, debut: r.rdv.debut, fin: r.rdv.fin } });
  }
  // calendar file: « Ajouter à mon agenda »
  if (p === "/api/lina/ics" && req.method === "GET") {
    const camp = campOf(url.searchParams.get("camp")); const d = own(camp); if (!d) return fail(res, 404, "not_found");
    const key = who.id + "__" + camp, lien = PARCOURS.lienDe(key);
    const base = ctx.publicBase ? ctx.publicBase(req).replace(/\/+$/, "") : ""; // the current link only: never a new one, never an expired one
    const txt = PARCOURS.ics(key, { titre: "Entretien avec Lina · Matine Consulting" + (posteDe(camp, d) ? " · " + posteDe(camp, d) : ""), lien: lien && lien.expires_at > Date.now() && !lien.revoque_at ? base + "/l/" + lien.token : "" });
    if (!txt) return fail(res, 404, "not_found");
    res.writeHead(200, { "content-type": "text/calendar; charset=utf-8", "content-disposition": 'attachment; filename="entretien-matine.ics"', "cache-control": "no-store", ...SEC_HEADERS });
    return res.end(txt);
  }
  return fail(res, 404, "not_found");
}
