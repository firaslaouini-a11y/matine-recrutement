/* Lot 4, candidate side: booking of the interview with Lina for a candidate received from Odoo (personal link, no account).
   The candidate only reaches his own dossier (cookie mc_id set by /l/<token>). Nothing is sent, nothing is written to Odoo. */
export async function routeLina(ctx, req, res, url, p, who) {
  const { PARCOURS, docData, fail, json, limited, readJson, SEC_HEADERS } = ctx;
  if (!who.id) return fail(res, 401, "not_granted");
  const campOf = (v) => /^[A-Za-z0-9_-]{1,64}$/.test(String(v || "")) ? String(v) : null;
  const own = (camp) => { const d = camp && docData(`dossiers/${who.id}/c/${camp}`); return d && d.source === "odoo" ? d : null; };
  // the slots and the candidate's booking
  if (p === "/api/lina" && req.method === "GET") {
    const camp = campOf(url.searchParams.get("camp")); if (!own(camp)) return fail(res, 404, "not_found");
    const key = who.id + "__" + camp;
    return json(res, 200, { rdv: PARCOURS.rdvOf(key), peutCommencer: PARCOURS.peutCommencer(key), ...PARCOURS.creneaux(camp) });
  }
  if (p === "/api/lina/reserver" && req.method === "POST") {
    if (limited("lina:" + who.id, 20, 3600000)) return fail(res, 429, "rate_limited");
    const b = await readJson(req, 2048), camp = campOf(b.camp); if (!own(camp)) return fail(res, 404, "not_found");
    const r = PARCOURS.reserver(who.id + "__" + camp, { mode: b.mode, debut: b.debut, jour: b.jour });
    if (r.erreur) return json(res, 409, { error: { code: r.erreur, message: r.message || r.erreur } });
    return json(res, 200, r);
  }
  // calendar file: « Ajouter à mon agenda »
  if (p === "/api/lina/ics" && req.method === "GET") {
    const camp = campOf(url.searchParams.get("camp")); const d = own(camp); if (!d) return fail(res, 404, "not_found");
    const key = who.id + "__" + camp, lien = PARCOURS.lienDe(key);
    const txt = PARCOURS.ics(key, { titre: "Entretien avec Lina · Matine Consulting" + (d.odooPoste ? " · " + d.odooPoste : ""), lien: lien ? PARCOURS.lienPour(key).url : "" });
    if (!txt) return fail(res, 404, "not_found");
    res.writeHead(200, { "content-type": "text/calendar; charset=utf-8", "content-disposition": 'attachment; filename="entretien-matine.ics"', "cache-control": "no-store", ...SEC_HEADERS });
    return res.end(txt);
  }
  return fail(res, 404, "not_found");
}
