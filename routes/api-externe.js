/* REST API v1 for an external ATS or HR tool (bearer key only, never a cookie).
   Routes moved out of server.js unchanged (part 1D/2: the code is organised by actor). The shared helpers come from
   server.js through the context object CTX; the response is sent here, server.js only dispatches. */
export function apiV1(ctx, req, res, url, body) {
  const { DECISIONS, KEY_RE, bump, candidateView, detectEvents, docData, fail, json, limited, path, q, sha } = ctx;
  const m = KEY_RE.exec(String(req.headers.authorization || ""));
  const k = m ? q.keyByHash.get(sha(m[1]).toString("hex")) : null;
  if (!k) return fail(res, 401, "unauthorized");
  if (limited("api:" + k.id, 120, 60000)) return fail(res, 429, "rate_limited");
  q.keyTouch.run(Date.now(), k.id);
  const p = url.pathname, sp = url.searchParams;
  if (req.method === "GET" && p === "/api/v1/campaigns") {
    const camps = q.list.all("campagnes").map(r => { const c = JSON.parse(r.data); return { id: r.path.split("/")[1], title: c.titre, description: c.description || "", active: c.active !== false, visibility: c.visibilite || "publique", specialties: c.specialites || [], weights: c.poids || null, thresholds: c.seuils || null, created_at: c.createdAt || null, demo: !!c.demo }; });
    return json(res, 200, { data: camps });
  }
  if (req.method === "GET" && p === "/api/v1/candidates") {
    const since = sp.get("updated_since") ? Date.parse(sp.get("updated_since")) : null;
    const limit = Math.min(500, Math.max(1, Number(sp.get("limit")) || 100));
    const out = [];
    for (const r of q.allDossiers.all()) {
      const s = r.path.split("/"), key = s[1] + "__" + s[3];
      const evRow = q.getRow.get("evaluations/" + key);
      if (since && Math.max(r.updated, evRow?.updated || 0) < since) continue;
      const v = candidateView(key); if (!v) continue;
      if (sp.get("campaign") && v.campaign.id !== sp.get("campaign")) continue;
      if (sp.get("status") && v.status !== sp.get("status")) continue;
      if (sp.get("recommendation") && v.recommendation.code !== sp.get("recommendation")) continue;
      out.push(v); if (out.length >= limit) break;
    }
    return json(res, 200, { data: out, count: out.length });
  }
  const one = /^\/api\/v1\/candidates\/([A-Za-z0-9_\-.~:@+]+)(\/decision)?$/.exec(p);
  if (one && req.method === "GET" && !one[2]) {
    const v = candidateView(one[1], { transcript: sp.get("include") === "transcript" });
    return v ? json(res, 200, { data: v }) : fail(res, 404, "not_found");
  }
  if (one && one[2] && (req.method === "PATCH" || req.method === "POST")) {
    if (!candidateView(one[1])) return fail(res, 404, "not_found");
    if (!DECISIONS.includes(body?.status)) return json(res, 400, { error: { code: "invalid_argument", allowed: DECISIONS } });
    const path = "evaluations/" + one[1], prev = docData(path);
    const next = { ...(prev || { createdAt: new Date().toISOString() }) };
    next.decision = { ...(prev?.decision || {}), statut: body.status, at: new Date().toISOString(), source: "api:" + k.name };
    if (typeof body.comment === "string") next.decision.commentaire = body.comment.slice(0, 5000);
    q.put.run(path, "evaluations", JSON.stringify(next), Date.now()); bump();
    detectEvents(path, prev, next);
    return json(res, 200, { data: candidateView(one[1]) });
  }
  return fail(res, 404, "not_found");
}
