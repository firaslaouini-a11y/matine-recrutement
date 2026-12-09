import { usableText } from "../pdf-text.js";
/* Odoo collection (part 2, lot 2.1), recruiter side: status, « Synchroniser maintenant », job ↔ campaign table, CV text, Odoo stages.
   Routes moved out of server.js unchanged (part 1D/2: the code is organised by actor). The shared helpers come from
   server.js through the context object CTX; the response is sent here, server.js only dispatches. */
export async function routeOdoo(ctx, req, res, url, p, who) {
  const { ADMIN_USER, APP_KEY_RE, ODOO, ODOO_SYNC, bump, docData, fail, journal, json, limited, plDossier, q, readJson } = ctx;
    /* Odoo collection (part 2, lot 2.1): status, « Synchroniser maintenant », job ↔ campaign table, CV text */
    if (p.startsWith("/api/admin/odoo/")) {
      if (!ODOO) return fail(res, 404, "not_found");
      if (!who.admin) return fail(res, 401, "not_granted");
      if (p === "/api/admin/odoo/status" && req.method === "GET") return json(res, 200, ODOO_SYNC.status());
      if (p === "/api/admin/odoo/sync" && req.method === "POST") {
        if (limited("odoosync", 12, 60000)) return fail(res, 429, "rate_limited");
        const b = await readJson(req, 1024).catch(() => ({})), limite = Number(b?.limite) || 0;
        if (limite && !(Number.isInteger(limite) && limite >= 1 && limite <= 50)) return json(res, 400, { error: { code: "invalid_argument", message: "lot de 1 à 50 candidatures" } });
        const r = await ODOO_SYNC.run({ manuel: true, limite });
        if (limite) journal(ADMIN_USER || "recruteur", "odoo_lot", "-", r.ok ? `lot demandé : ${limite}, reçues : ${r.importes}` : "lot en échec");
        return json(res, 200, r);
      }
      // « à blanc »: counts what a synchronisation would do, creates nothing (allowed while ODOO_SYNC_ENABLED=false)
      if (p === "/api/admin/odoo/a-blanc" && req.method === "POST") { if (limited("odooblanc", 12, 60000)) return fail(res, 429, "rate_limited"); const r = await ODOO_SYNC.aBlanc(); journal(ADMIN_USER || "recruteur", "odoo_a_blanc", "-", r.ok ? `lecture à blanc : ${r.lues} lues, ${r.aCreer} à créer, ${r.enAttentePoste} en attente de poste` : "lecture à blanc en échec"); return json(res, 200, r); }
      if (p === "/api/admin/odoo/postes" && req.method === "PUT") {
        const b = await readJson(req, 4096), job = Number(b.job_id), camp = b.campagne ? String(b.campagne) : "";
        if (!Number.isInteger(job) || job <= 0) return json(res, 400, { error: { code: "invalid_argument", message: "poste Odoo invalide" } });
        if (camp && (!/^[A-Za-z0-9_-]{1,64}$/.test(camp) || !docData("campagnes/" + camp))) return json(res, 400, { error: { code: "invalid_argument", message: "campagne inconnue" } });
        const m = ODOO_SYNC.setPoste(job, camp); journal(ADMIN_USER || "recruteur", "odoo_correspondance", "poste " + job, camp ? "relié à la campagne " + camp : "correspondance retirée");
        return json(res, 200, { correspondances: m });
      }
      // the text of a CV received from Odoo, read by the recruiter's browser (pdf.js) when Odoo had not indexed it
      if (p === "/api/admin/odoo/cv-texte" && req.method === "POST") {
        const b = await readJson(req, 256 * 1024), m = APP_KEY_RE.exec(String(b.key || "")); if (!m) return fail(res, 400, "invalid_argument");
        const dp = `dossiers/${m[1]}/c/${m[2]}`, d = docData(dp);
        if (!d || d.source !== "odoo" || !d.cvAsset) return fail(res, 404, "not_found");
        if (usableText(d.cvTexte)) return json(res, 200, { ok: true, deja: true });
        q.put.run(dp, dp.split("/").slice(0, -1).join("/"), JSON.stringify({ ...d, cvTexte: String(b.texte || "").slice(0, 60000), cvTexteSource: "navigateur" }), Date.now()); bump();
        try { ctx.AVIS.proposer(m[1] + "__" + m[2], { force: true }); } catch {} try { ctx.SCORES.calculer(m[1] + "__" + m[2], { force: true }); } catch {}
        return json(res, 200, { ok: true });
      }
      if (p === "/api/admin/odoo/etapes" && req.method === "GET") {
        const d = plDossier(url.searchParams.get("key")); if (!d || !d.d.odooId) return fail(res, 404, "not_found");
        return json(res, 200, { etapes: ODOO_SYNC.stagesOf(d.d.odooId) });
      }
      return fail(res, 404, "not_found");
    }

}
