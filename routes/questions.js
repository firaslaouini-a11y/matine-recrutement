/* Personalised interview questions (QUESTIONS_PERSO_ENABLED, lot 8) — see questions-perso.js.
   Candidate: GET /api/cand/questions-perso?camp=<id> → the questions of HIS interview (validated ones only) and the tree.
   Recruiter: GET /api/admin/questions-perso?key=<uid__camp> → CV questions, the prepared draft or validated list;
              POST /api/admin/questions-perso { key, action: "valider" | "retirer" | "auto", items } (journaled).
   The draft prepared with Claude Code arrives through the MCP server (scripts/mcp-remote.js questions-draft). */
import { questionsFor, autoQuestions, validItems } from "../questions-perso.js";
import { loadReferentiels } from "../avis-cv.js";

let REF = null;
export async function routeQuestions(ctx, req, res, url, p, who) {
  const { fail, json, readJson, docData, q, bump, journal, opaqueId, ADMIN_PASSWORD } = ctx;
  if (!ctx.QUESTIONS_PERSO) return fail(res, 404, "not_found");
  REF ??= loadReferentiels(ctx.DATA_DIR);
  if (p === "/api/cand/questions-perso" && req.method === "GET") {
    if (!who.id) return fail(res, 401, "not_granted");
    const camp = String(url.searchParams.get("camp") || "");
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(camp)) return fail(res, 400, "invalid_argument");
    const d = docData(`dossiers/${who.id}/c/${camp}`); if (!d) return fail(res, 404, "not_found");
    return json(res, 200, questionsFor({ d, ev: docData(`evaluations/${who.id}__${camp}`), camp: docData("campagnes/" + camp), ref: REF }));
  }
  if (!who.admin) return fail(res, 401, "not_granted");
  if (p === "/api/admin/questions-perso") {
    const key = String(req.method === "GET" ? url.searchParams.get("key") || "" : "");
    if (req.method === "GET") {
      if (!ctx.APP_KEY_RE.test(key)) return fail(res, 400, "invalid_argument");
      const [uid, camp] = key.split("__"), d = docData(`dossiers/${uid}/c/${camp}`); if (!d) return fail(res, 404, "not_found");
      const ev = docData("evaluations/" + key) || {};
      return json(res, 200, { auto: autoQuestions(d.cvTexte || "", REF), perso: ev.questionsPerso || null, utilisees: questionsFor({ d, ev, camp: docData("campagnes/" + camp), ref: REF }).items });
    }
    if (req.method === "POST") {
      const b = await readJson(req, 32768), k = String(b.key || "");
      if (!ctx.APP_KEY_RE.test(k)) return fail(res, 400, "invalid_argument");
      const [uid, camp] = k.split("__"); if (!docData(`dossiers/${uid}/c/${camp}`)) return fail(res, 404, "not_found");
      const path = "evaluations/" + k, ev = docData(path) || {}, par = String(ctx.ADMIN_USER || "recruteur").slice(0, 80), at = new Date().toISOString();
      let P;
      if (b.action === "valider") { const v = validItems(b.items); if (v.error) return json(res, 400, { error: { code: "invalid_argument", message: v.error } }); P = { ...(ev.questionsPerso || {}), statut: "validees", items: v.items, valideAt: at, validePar: par, source: ev.questionsPerso?.source || "recruteur" }; }
      else if (b.action === "retirer") P = { ...(ev.questionsPerso || {}), statut: "retirees", retireAt: at, retirePar: par };
      else if (b.action === "auto") P = null; // back to the questions taken from the CV
      else return fail(res, 400, "invalid_argument");
      const next = { ...ev, ...(ev.createdAt ? {} : { createdAt: at }) }; if (P) next.questionsPerso = P; else delete next.questionsPerso;
      q.put.run(path, "evaluations", JSON.stringify(next), Date.now()); bump();
      journal(par, "questions_perso", opaqueId(k, ADMIN_PASSWORD), b.action === "valider" ? `${P.items.length} question(s) personnalisée(s) validée(s)` : b.action === "retirer" ? "questions personnalisées retirées" : "retour aux questions tirées du CV");
      return json(res, 200, { ok: true, perso: P });
    }
  }
  return fail(res, 404, "not_found");
}
