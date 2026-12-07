/* Interviewers (managers, partners, RH): login, the dossiers assigned to them, their own feedback (pipeline v2).
   Routes moved out of server.js unchanged (part 1D/2: the code is organised by actor). The shared helpers come from
   server.js through the context object CTX; the response is sent here, server.js only dispatches. */
export async function routeIntervieweur(ctx, req, res, url, p, who) {
  const { ADMIN_PASSWORD, ADMIN_USER, PL, cookies, crypto, db, fail, ipOf, journal, json, limited, opaqueId, plDossier, plFeedback, plSaveFeedback, plState, readJson, setCookie } = ctx;
  const intOf = (req) => { const t = cookies(req).mc_int; if (!t) return null; const s = db.prepare("SELECT interviewer, expires FROM interviewer_sessions WHERE token = ?").get(t); if (!s || s.expires < Date.now()) return null; return db.prepare("SELECT id, login, nom, role, actif FROM interviewers WHERE id = ? AND actif = 1").get(s.interviewer) || null; };
  const assigned = (iv) => db.prepare("SELECT key, etape FROM stage_assignment WHERE interviewer = ?").all(iv.id);
  const by = who.admin ? (ADMIN_USER || "recruteur") : null;
  /* ---- interviewer (manager, partner): login, the dossiers assigned to them, their own feedback only */
  if (p === "/api/int/login" && req.method === "POST") {
    if (limited("intlogin:" + ipOf(req), 10, 15 * 60000)) return fail(res, 429, "rate_limited");
    const b = await readJson(req, 4096), login = String(b.login || "").trim().toLowerCase().slice(0, 200);
    if (limited("intlogin-id:" + login, 10, 15 * 60000)) return fail(res, 429, "rate_limited"); // per account too, whatever the address
    const iv = db.prepare("SELECT * FROM interviewers WHERE login = ? AND actif = 1").get(login);
    // the password is always checked (against a dummy hash for an unknown login): the reply time never tells which logins exist
    const good = PL.checkPw(b.password || "", iv?.salt || "00".repeat(16), iv?.hash || "00".repeat(64)) && !!iv;
    if (!good) return fail(res, 401, "not_granted");
    const t = crypto.randomBytes(32).toString("hex"); db.prepare("INSERT INTO interviewer_sessions(token, interviewer, expires) VALUES(?, ?, ?)").run(t, iv.id, Date.now() + 12 * 3600e3);
    return json(res, 200, { nom: iv.nom, role: iv.role }, { "set-cookie": setCookie("mc_int", t, 12 * 3600) });
  }
  if (p === "/api/int/logout" && req.method === "POST") { const t = cookies(req).mc_int; if (t) db.prepare("DELETE FROM interviewer_sessions WHERE token = ?").run(t); return json(res, 200, { ok: true }, { "set-cookie": setCookie("mc_int", "", 0) }); }
  if (p.startsWith("/api/int/")) {
    const iv = intOf(req); if (!iv) return fail(res, 401, "not_granted");
    if (p === "/api/int/me") return json(res, 200, { nom: iv.nom, role: iv.role });
    if (p === "/api/int/dossiers" && req.method === "GET") {
      // only what an interviewer needs: identity, the position, the CV text and the interview answers; no score
      // details, no integrity data, no export, no other interviewer's feedback
      const out = [];
      for (const a of assigned(iv)) {
        const x = plDossier(a.key); if (!x) continue;
        const mine = plFeedback(a.key).filter(f => f.auteur === iv.id && f.etape === a.etape);
        const log = (x.d.transcript?.length ? x.d.transcript : x.d.iv?.log || []);
        out.push({ key: a.key, etape: a.etape, etapeLabel: PL.stageLabel(x.c, a.etape), etapeActuelle: PL.stageLabel(x.c, plState(x).etape), prenom: x.d.prenom || "", nom: x.d.nom || "", poste: x.c.titre || x.d.campagne || "",
          cvTexte: x.d.cvTexte || "", reponses: log.map(m => ({ qui: m.who === "ai" ? "Lina" : "Candidat", texte: m.text })), grille: PL.gridOfStage(x.c, a.etape), mesFeedbacks: mine });
      }
      return json(res, 200, { nom: iv.nom, dossiers: out });
    }
    if (p === "/api/int/feedback" && req.method === "POST") {
      const b = await readJson(req, 64 * 1024);
      if (!assigned(iv).some(a => a.key === b.key && a.etape === b.etape)) return fail(res, 403, "not_granted");
      const x = plDossier(b.key); if (!x) return fail(res, 404, "not_found");
      const r = plSaveFeedback(x, b.etape, { ...b, intervieweur: iv.nom }, iv.id);
      if (r.error) return json(res, 400, { error: { code: "invalid_argument", message: r.error } });
      journal(iv.nom + " (intervieweur)", "pipeline_feedback", opaqueId(x.key, ADMIN_PASSWORD), `${PL.stageLabel(x.c, b.etape)} : feedback v${r.version}`);
      return json(res, 200, r);
    }
    return fail(res, 404, "not_found");
  }
  return fail(res, 404, "not_found");
}
