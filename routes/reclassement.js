/* Reclassification of applications that ask for an internship (reclassement.js), recruiter only.
   GET  /api/admin/reclassement               the applications concerned (rules + proposals prepared with Claude Code);
                                              reads first, READ ONLY, the motivations not yet read from Odoo
   POST /api/admin/reclassement { keys, simulation }   reclassify (Odoo then the platform), one by one; journaled */
let lu = 0;
export async function routeReclassement(ctx, req, res, url, p, who) {
  const { fail, json, readJson, RECLASS, ODOO_SYNC, APP_KEY_RE, ADMIN_USER } = ctx;
  if (!who.admin) return fail(res, 401, "not_granted");
  if (!RECLASS) return fail(res, 404, "not_found");
  if (req.method === "GET") {
    if (ODOO_SYNC?.configured() && Date.now() - lu > 10 * 60e3) { lu = Date.now(); try { await ODOO_SYNC.lireMotivations(300); } catch {} }
    return json(res, 200, { ...RECLASS.liste(), auto: !!ctx.RECLASS_AUTO });
  }
  // « reclasser tout » : every application with a strong signal, now (the recruiter's click; the same as the automatic mode)
  if (p === "/api/admin/reclassement/auto" && req.method === "POST") {
    if (ODOO_SYNC?.configured()) { try { await ODOO_SYNC.lireMotivations(300); } catch {} }
    return json(res, 200, await RECLASS.auto({ par: String(ADMIN_USER || "recruteur").slice(0, 80) + " (reclassement groupé)" }));
  }
  if (req.method === "POST") {
    const b = await readJson(req, 65536);
    const keys = (Array.isArray(b.keys) ? b.keys : []).map(String).filter(k => APP_KEY_RE.test(k)).slice(0, 100);
    if (!keys.length) return fail(res, 400, "invalid_argument");
    const out = [];
    for (const k of keys) out.push(await RECLASS.reclasser(k, { par: String(ADMIN_USER || "recruteur").slice(0, 80), simulation: b.simulation === true }));
    return json(res, 200, { resultats: out, reclasses: out.filter(r => r.ok).length });
  }
  return fail(res, 404, "not_found");
}
