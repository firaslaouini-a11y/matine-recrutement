/* Candidates: anonymous id, account (register, login, e-mail check, password reset), right to erasure, start of the interview and of the reasoning test.
   Routes moved out of server.js unchanged (part 1D/2: the code is organised by actor). The shared helpers come from
   server.js through the context object CTX; the response is sent here, server.js only dispatches. */
export async function routeCandidat(ctx, req, res, url, p, who) {
  const { EMAIL_RE, IV_GRACE_MS, LOG, MAIL_ON, TEST_CLOCK, bump, checkPath, crypto, db, deleteAssetsOf, deleteCandidate, docData, drawTest, fail, ipOf, ivStamp, json, limited, newToken, nowMs, passHash, passOk, publicBase, q, qa, readJson, releaseOral, reserveOral, sendMail, sendVerify, servedItems, setClockOffset, setCookie, sha, SEC_HEADERS } = ctx;
    if (p === "/api/me" && req.method === "GET") {
      if (who.id) return json(res, 200, { id: who.id, admin: who.admin });
      // generous: a whole campus or company can share one public IP address
      if (limited("newid:" + ipOf(req), 400, 3600000)) return fail(res, 429, "rate_limited");
      const id = crypto.randomBytes(16).toString("hex");
      return json(res, 200, { id, admin: who.admin }, { "set-cookie": setCookie("mc_id", id, 180 * 86400) });
    }
    /* ---- personal link only (CANDIDAT_LIEN_SEUL_ENABLED): no candidate account any more, no self-service deletion (a
       « demande de suppression » handled by a recruiter, routes/suppression.js). Existing accounts stay in the database,
       unused: their dossiers are kept, the recruiter follows them. */
    // Matine policy (10 December 2026): a candidate never deletes their application, whatever the settings; erasure is a
    // « demande de suppression » handled by a recruiter
    if (p === "/api/cand/delete-me") return json(res, 410, { error: { code: "suppression_par_demande", message: "La suppression de vos données se fait par une demande traitée par l’équipe recrutement de Matine Consulting : utilisez « Demander la suppression de mes données » dans « Mon espace candidat », ou écrivez-nous." } });
    if (ctx.LIEN_SEUL && /^\/api\/cand\/(register|login|resend|forgot|reset)$/.test(p))
      return json(res, 410, { error: { code: "comptes_retires", message: "Les comptes candidats sont remplacés par votre lien personnel, reçu par e-mail. Pour la suppression de vos données, utilisez « Demander la suppression de mes données »." } });
    if (ctx.LIEN_SEUL && p === "/api/cand/verify" && req.method === "GET") { res.writeHead(302, { location: "/#espace", "cache-control": "no-store", ...SEC_HEADERS }); return res.end(); }
    /* ---- the candidate deletes all their data (right to erasure, loi organique 2004-63 / RGPD): immediate */
    if (p === "/api/cand/delete-me" && req.method === "POST") {
      const b = await readJson(req, 1024);
      if (!who.id || b.confirm !== "SUPPRIMER") return fail(res, 400, "invalid_argument");
      if (limited("delme:" + ipOf(req), 10, 3600000)) return fail(res, 429, "rate_limited");
      const n = deleteCandidate(db, who.id, deleteAssetsOf); bump();
      LOG.log("info", "candidate_deleted", { docs: n }); // no identifier kept
      return json(res, 200, { deleted: n }, { "set-cookie": setCookie("mc_id", "", 0) });
    }
    /* ---- interview clock: starts it once (or returns the existing one) and gives the server time to the page */
    if (p === "/api/iv/start" && req.method === "POST") {
      const b = await readJson(req, 4096), dp = `dossiers/${who.id}/c/${String(b.camp || "")}`;
      if (!who.id || !checkPath(dp, true)) return fail(res, 400, "invalid_argument");
      const cur = q.get.get(dp); if (!cur) return fail(res, 404, "not_found");
      const d = JSON.parse(cur.data);
      if (!d.ivServeur) { d.ivServeur = ivStamp(String(b.camp)); q.put.run(dp, dp.split("/").slice(0, -1).join("/"), JSON.stringify(d), Date.now()); bump(); }
      return json(res, 200, { ...d.ivServeur, now: nowMs(), graceMs: IV_GRACE_MS });
    }
    /* ---- reasoning test: the server draws the questions once (a resume gets the same ones, same option order) */
    if (p === "/api/lt/start" && req.method === "POST") {
      const b = await readJson(req, 4096), camp = String(b.camp || ""), dp = `dossiers/${who.id}/c/${camp}`;
      if (!who.id || !checkPath(dp, true)) return fail(res, 400, "invalid_argument");
      const cur = q.get.get(dp); if (!cur) return fail(res, 404, "not_found");
      const d = JSON.parse(cur.data);
      if (!d.ltServeur?.items?.length) { d.ltServeur = drawTest(docData("campagnes/" + camp), d); q.put.run(dp, dp.split("/").slice(0, -1).join("/"), JSON.stringify(d), Date.now()); bump(); }
      return json(res, 200, { niveau: d.ltServeur.niveau, items: servedItems(d.ltServeur) });
    }
    /* ---- oral interview: reserve today's place (or reuse it), give it back if abandoned at the very start */
    if ((p === "/api/oral/reserve" || p === "/api/oral/release") && req.method === "POST") {
      const b = await readJson(req, 4096), camp = String(b.camp || "");
      if (!who.id || !checkPath(`dossiers/${who.id}/c/${camp}`, true) || !q.get.get(`dossiers/${who.id}/c/${camp}`)) return fail(res, 400, "invalid_argument");
      if (limited("oral:" + who.id, 30, 3600000)) return fail(res, 429, "rate_limited");
      // one interview with Lina per person: refused when the same person (same e-mail or phone) already started one in
      // another dossier, unless the recruiter allowed a second one (doublonAutorise)
      if (p.endsWith("reserve") && ctx.autresDossiers) {
        const dp = `dossiers/${who.id}/c/${camp}`, d0 = JSON.parse(q.get.get(dp).data);
        if (!d0.ivServeur && !d0.doublonAutorise && ctx.autresDossiers(dp, d0).some(x => x.d.ivServeur))
          return json(res, 409, { error: { code: "deja_passe", message: "Vous avez déjà passé votre entretien avec Lina pour une autre candidature : l’équipe Matine Consulting étudie votre dossier et reviendra vers vous." } });
      }
      // lot 4: a candidate received from Odoo starts the interview only once booked, and during the booked slot
      if (p.endsWith("reserve") && ctx.PARCOURS) {
        const d = JSON.parse(q.get.get(`dossiers/${who.id}/c/${camp}`).data);
        if (d.source === "odoo") { const ok = ctx.PARCOURS.peutCommencer(who.id + "__" + camp); if (!ok.ok) return json(res, 409, { error: { code: ok.raison, message: ok.raison === "pas_de_rdv" ? "Réservez d’abord votre entretien." : ok.raison === "trop_tot" ? "Votre entretien n’a pas encore commencé." : "Le créneau réservé est passé : choisissez-en un autre." }, debut: ok.debut || null }); }
      }
      return json(res, 200, p.endsWith("reserve") ? reserveOral(who.id, camp) : { released: releaseOral(who.id, camp) });
    }
    if (TEST_CLOCK && p === "/api/test/clock" && req.method === "POST") {
      const b = await readJson(req, 1024); setClockOffset(b.offsetMs); return json(res, 200, { now: nowMs() });
    }
    /* ---- candidate accounts */
    if (p === "/api/cand/me" && req.method === "GET") {
      const a = who.id ? q.accByUid.get(who.id) : null, st = a ? qa.state.get(a.email) : null;
      if (ctx.LIEN_SEUL) return json(res, 200, { id: who.id, email: null, verified: null, mail: false, lienSeul: true });
      return json(res, 200, { id: who.id, email: a?.email || null, verified: a ? (!!st?.verified || !MAIL_ON) : null, mail: MAIL_ON });
    }
    // link from the confirmation e-mail: activates the account and logs this browser in
    if (p === "/api/cand/verify" && req.method === "GET") {
      const a = qa.byVerify.get(sha(String(url.searchParams.get("t") || "")).toString("hex"));
      if (!a || a.vexp < Date.now()) { res.writeHead(302, { location: "/?lien-expire#espace", "cache-control": "no-store", ...SEC_HEADERS }); return res.end(); }
      qa.verified.run(a.uid); q.accLogin.run(Date.now(), a.uid);
      res.writeHead(302, { location: "/?compte-active#espace", "cache-control": "no-store", ...SEC_HEADERS, "set-cookie": setCookie("mc_id", a.uid, 180 * 86400) });
      return res.end();
    }
    // the replies below never say whether an address has an account (no account enumeration)
    if (p === "/api/cand/resend" && req.method === "POST") {
      const b = await readJson(req, 4096), email = String(b.email || "").trim().toLowerCase();
      if (limited("cmail:" + ipOf(req), 10, 3600000) || limited("cmail:" + email, 3, 3600000)) return fail(res, 429, "rate_limited");
      const a = qa.state.get(email);
      if (a && !a.verified && MAIL_ON) await sendVerify(req, a.uid, a.email);
      return json(res, 200, { ok: true });
    }
    if (p === "/api/cand/forgot" && req.method === "POST") {
      const b = await readJson(req, 4096), email = String(b.email || "").trim().toLowerCase();
      if (limited("cmail:" + ipOf(req), 10, 3600000) || limited("cmail:" + email, 3, 3600000)) return fail(res, 429, "rate_limited");
      const a = qa.state.get(email);
      if (a && MAIL_ON) {
        const [t, h] = newToken(); qa.setReset.run(h, Date.now() + 2 * 3600000, a.uid);
        await sendMail(a.email, "Réinitialisation de votre mot de passe - Matine Consulting",
          `Bonjour,\n\nPour choisir un nouveau mot de passe pour votre compte candidat Matine Consulting, cliquez sur ce lien (valable 2 heures) :\n\n${publicBase(req)}/?nouveau-mdp=${t}#espace\n\nSi vous n’avez rien demandé, ignorez ce message : votre mot de passe actuel reste valable.\n\nL’équipe recrutement de Matine Consulting\n(message automatique, merci de ne pas y répondre)`);
      }
      return json(res, 200, { ok: true, mail: MAIL_ON });
    }
    if (p === "/api/cand/reset" && req.method === "POST") {
      if (limited("creset:" + ipOf(req), 20, 3600000)) return fail(res, 429, "rate_limited");
      const b = await readJson(req, 4096), pw = String(b.password || "");
      const a = qa.byReset.get(sha(String(b.token || "")).toString("hex"));
      if (!a || a.rexp < Date.now()) return json(res, 400, { error: { code: "expired", message: "Ce lien a expiré ou a déjà servi. Demandez un nouveau lien." } });
      if (pw.length < 8 || pw.length > 200) return json(res, 400, { error: { code: "invalid_argument", message: "Le mot de passe doit contenir au moins 8 caractères." } });
      const salt = crypto.randomBytes(16).toString("hex");
      qa.resetDone.run(salt, passHash(pw, salt), a.uid); q.accLogin.run(Date.now(), a.uid);
      return json(res, 200, { ok: true }, { "set-cookie": setCookie("mc_id", a.uid, 180 * 86400) });
    }
    if (p === "/api/cand/register" && req.method === "POST") {
      if (limited("creg:" + ipOf(req), 20, 3600000)) return fail(res, 429, "rate_limited");
      if (!who.id) return fail(res, 401, "not_granted");
      const b = await readJson(req, 4096), email = String(b.email || "").trim().toLowerCase(), pw = String(b.password || "");
      if (!EMAIL_RE.test(email)) return json(res, 400, { error: { code: "invalid_argument", message: "Adresse e-mail invalide." } });
      if (pw.length < 8 || pw.length > 200) return json(res, 400, { error: { code: "invalid_argument", message: "Le mot de passe doit contenir au moins 8 caractères." } });
      if (q.accByUid.get(who.id)) return json(res, 409, { error: { code: "already_exists", message: "Un compte est déjà associé à cette candidature." } });
      if (q.accByEmail.get(email)) return json(res, 409, { error: { code: "already_exists", message: "Cette adresse a déjà un compte : connectez-vous." } });
      const salt = crypto.randomBytes(16).toString("hex");
      q.accPut.run(email, who.id, salt, passHash(pw, salt), Date.now());
      if (!MAIL_ON) { qa.verified.run(who.id); return json(res, 200, { ok: true, email, verified: true }); }
      const sent = await sendVerify(req, who.id, email);
      return json(res, 200, { ok: true, email, verified: false, sent });
    }
    if (p === "/api/cand/login" && req.method === "POST") {
      const b = await readJson(req, 4096), email = String(b.email || "").trim().toLowerCase();
      if (limited("clogin:" + ipOf(req), 15, 15 * 60000) || limited("clogin:" + email, 8, 15 * 60000)) return fail(res, 429, "rate_limited");
      const a = q.accByEmail.get(email);
      // the hash is computed even for an unknown address, so the reply time does not reveal which accounts exist
      const good = passOk(b.password || "", a?.salt || "00", a?.hash || "0".repeat(64)) && !!a;
      if (!good) return json(res, 401, { error: { code: "not_granted", message: "Adresse e-mail ou mot de passe incorrect." } });
      if (MAIL_ON && !qa.state.get(email)?.verified) return json(res, 403, { error: { code: "not_verified", message: "Confirmez d’abord votre adresse e-mail en cliquant sur le lien reçu (pensez aux courriers indésirables)." } });
      q.accLogin.run(Date.now(), a.uid);
      return json(res, 200, { ok: true }, { "set-cookie": setCookie("mc_id", a.uid, 180 * 86400) });
    }
    if (p === "/api/cand/logout" && req.method === "POST") {
      return json(res, 200, { ok: true }, { "set-cookie": setCookie("mc_id", "", 0) });
    }
}
