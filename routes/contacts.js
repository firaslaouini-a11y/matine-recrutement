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
  if (p === "/api/admin/archiver" && req.method === "POST") {
    const b = await readJson(req, 65536);
    if (!Array.isArray(b.keys) || !b.keys.length || typeof b.archive !== "boolean") return fail(res, 400, "invalid_argument");
    const r = SCORES.archiver(b.keys.map(String).filter(k => APP_KEY_RE.test(k)), b.archive, par); bump();
    return json(res, 200, r);
  }
  return fail(res, 404, "not_found");
}
