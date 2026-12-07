/* Recruiter space: login and logout, settings, keys, webhooks, journal, photos, retention, evaluation import,
   candidate accounts; and the pipeline v2 (kanban, decisions, feedback, interviewers, e-mails to send, templates).
   Routes moved out of server.js unchanged; the shared helpers come from server.js through CTX. */
export async function routeRecruteurPipeline(ctx, req, res, url, p, who) {
  const { ADMIN_PASSWORD, ADMIN_USER, ODOO, PL, bump, crypto, db, docData, fail, journal, json, opaqueId, path, plDecide, plDecision, plDossier, plFeedback, plMove, plSaveFeedback, plState, plTemplates, q, readJson, rememberBase, SEC_HEADERS, verifyQuotes } = ctx;
  const by = who.admin ? (ADMIN_USER || "recruteur") : null;
  if (who.admin) rememberBase(req);
  /* ---- interviewer (manager, partner): login, the dossiers assigned to them, their own feedback only */
  /* ---- recruiter */
  if (!who.admin) return fail(res, 401, "not_granted");
  if (p === "/api/admin/pipeline" && req.method === "GET") {
    const fbCount = new Map(db.prepare("SELECT key, etape, COUNT(*) AS n FROM stage_feedback WHERE remplace_par IS NULL AND brouillon = 0 GROUP BY key, etape").all().map(r => [r.key + "|" + r.etape, r.n]));
    const asg = db.prepare("SELECT a.key, a.etape, i.nom FROM stage_assignment a JOIN interviewers i ON i.id = a.interviewer").all();
    const items = [];
    for (const r of db.prepare("SELECT path, data FROM docs WHERE path LIKE 'dossiers/%/c/%'").all()) {
      const [, uid, , camp] = r.path.split("/"), x = { key: uid + "__" + camp, uid, camp, d: JSON.parse(r.data), c: null };
      if (x.d.demo) continue;
      const st = plState(x), who2 = asg.filter(a => a.key === x.key && a.etape === st.etape).map(a => a.nom);
      const dec = st.etape ? plDecision(x.key, st.etape) : null;
      items.push({ key: x.key, etape: st.etape, depuis: new Date(st.entered_at).toISOString(), aDecider: st.a_decider || null, decision: dec?.decision || null,
        intervieweurs: who2, feedbackEnAttente: who2.length > (fbCount.get(x.key + "|" + st.etape) || 0), brouillons: db.prepare("SELECT COUNT(*) AS n FROM stage_feedback WHERE key = ? AND brouillon = 1 AND remplace_par IS NULL").get(x.key).n });
    }
    const autres = []; for (const r of db.prepare("SELECT data FROM docs WHERE parent = 'campagnes'").all()) { try { for (const s of PL.stagesOf(JSON.parse(r.data))) if (!PL.STAGES_DEF.some(d => d.id === s.id) && !autres.some(a => a.id === s.id)) autres.push(s); } catch {} }
    return json(res, 200, { etapesDefaut: PL.STAGES_DEF, etapesAutres: autres, nonRetenu: PL.NON_RETENU, items });
  }
  if (p === "/api/admin/pipeline/dossier" && req.method === "GET") {
    const x = plDossier(url.searchParams.get("key")); if (!x) return fail(res, 404, "not_found");
    const st = plState(x);
    return json(res, 200, { etapes: PL.stagesOf(x.c), etape: st.etape, depuis: new Date(st.entered_at).toISOString(), aDecider: st.a_decider || null,
      historique: db.prepare("SELECT from_etape, to_etape, motif, saut, par, at FROM pipeline_history WHERE key = ? ORDER BY id").all(x.key),
      decisions: db.prepare("SELECT etape, decision, motif, par, at FROM stage_decision WHERE key = ? ORDER BY id").all(x.key),
      feedback: plFeedback(x.key), grilles: Object.fromEntries(PL.stagesOf(x.c).filter(s => s.entretien).map(s => [s.id, PL.gridOfStage(x.c, s.id)])),
      assignations: db.prepare("SELECT a.etape, a.interviewer, i.nom, i.role FROM stage_assignment a JOIN interviewers i ON i.id = a.interviewer WHERE a.key = ?").all(x.key),
      emails: db.prepare("SELECT id, modele, statut, objet, cree_at, envoye_at, par_envoi FROM email_queue WHERE key = ? ORDER BY id").all(x.key) });
  }
  if (req.method !== "GET" && req.method !== "PUT" && req.method !== "POST" && req.method !== "DELETE") return fail(res, 405, "invalid_argument");
  const b = req.method === "GET" ? {} : await readJson(req, 64 * 1024);
  const bad = (msg) => json(res, 400, { error: { code: "invalid_argument", message: msg } });
  if (p === "/api/admin/pipeline/move" && req.method === "POST") {
    const x = plDossier(b.key); if (!x) return fail(res, 404, "not_found");
    const r = plMove(x, String(b.to || ""), { motif: b.motif, par: by }); return r.error ? json(res, 409, { error: { code: "refused", message: r.error } }) : json(res, 200, r);
  }
  if (p === "/api/admin/pipeline/decision" && req.method === "POST") {
    const x = plDossier(b.key); if (!x) return fail(res, 404, "not_found");
    const cur = plState(x).etape;
    if (!cur) return bad("ce dossier est « à décider » : placez-le d’abord à une étape (motif)");
    if (b.etape && String(b.etape) !== cur) return json(res, 409, { error: { code: "refused", message: "la décision porte sur l’étape actuelle du dossier (" + PL.stageLabel(x.c, cur) + ") : rechargez la fiche" } });
    const r = plDecide(x, cur, b.decision, b.motif, by); return r.error ? bad(r.error) : json(res, 200, r);
  }
  if (p === "/api/admin/pipeline/feedback" && req.method === "POST") {
    const x = plDossier(b.key); if (!x) return fail(res, 404, "not_found");
    const r = plSaveFeedback(x, String(b.etape || ""), b, by); if (r.error) return bad(r.error);
    // a draft (e.g. from Claude Code) validated by the recruiter: the draft row is replaced by the validated version
    if (Number.isInteger(b.brouillonId)) db.prepare("UPDATE stage_feedback SET remplace_par = ? WHERE id = ? AND key = ? AND brouillon = 1").run(r.id, b.brouillonId, x.key);
    journal(by, "pipeline_feedback", opaqueId(x.key, ADMIN_PASSWORD), `${PL.stageLabel(x.c, b.etape)} : feedback de ${b.intervieweur} v${r.version}`);
    return json(res, 200, r);
  }
  if (p === "/api/admin/pipeline/assign" && req.method === "POST") {
    const x = plDossier(b.key); if (!x) return fail(res, 404, "not_found");
    if (!PL.stagesOf(x.c).some(s => s.id === b.etape && s.entretien)) return bad("étape sans entretien");
    if (!db.prepare("SELECT 1 FROM interviewers WHERE id = ? AND actif = 1").get(String(b.interviewer || ""))) return bad("intervieweur inconnu");
    if (b.retirer) db.prepare("DELETE FROM stage_assignment WHERE key = ? AND etape = ? AND interviewer = ?").run(x.key, b.etape, b.interviewer);
    else db.prepare("INSERT OR IGNORE INTO stage_assignment(key, etape, interviewer, par, at) VALUES(?, ?, ?, ?, ?)").run(x.key, b.etape, b.interviewer, by, Date.now());
    return json(res, 200, { ok: true });
  }
  if (p === "/api/admin/interviewers" && req.method === "GET") return json(res, 200, { intervieweurs: db.prepare("SELECT id, login, nom, role, actif, created FROM interviewers ORDER BY nom").all() });
  if (p === "/api/admin/interviewers" && req.method === "POST") {
    const login = String(b.login || "").trim().toLowerCase(), nom = String(b.nom || "").trim(), role = ["manager", "partner", "rh"].includes(b.role) ? b.role : null;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(login) || nom.length < 2 || nom.length > 80 || !role) return bad("e-mail, nom (2 à 80 caractères) et rôle (manager, partner ou rh) requis");
    if (db.prepare("SELECT 1 FROM interviewers WHERE login = ?").get(login)) return json(res, 409, { error: { code: "exists", message: "un intervieweur a déjà cet identifiant" } });
    const pw = PL.tempPassword(), h = PL.hashPw(pw), id = crypto.randomBytes(8).toString("hex");
    db.prepare("INSERT INTO interviewers(id, login, nom, role, salt, hash, actif, created) VALUES(?, ?, ?, ?, ?, ?, 1, ?)").run(id, login, nom, role, h.salt, h.hash, Date.now());
    journal(by, "intervieweur_cree", id, `compte ${role} créé`);
    return json(res, 200, { id, login, nom, role, motDePasseProvisoire: pw }); // shown once
  }
  let m;
  if ((m = /^\/api\/admin\/interviewers\/([a-f0-9]{16})\/(reset|desactiver)$/.exec(p)) && req.method === "POST") {
    if (m[2] === "desactiver") { db.prepare("UPDATE interviewers SET actif = 0 WHERE id = ?").run(m[1]); db.prepare("DELETE FROM interviewer_sessions WHERE interviewer = ?").run(m[1]); return json(res, 200, { ok: true }); }
    const pw = PL.tempPassword(), h = PL.hashPw(pw); db.prepare("UPDATE interviewers SET salt = ?, hash = ? WHERE id = ?").run(h.salt, h.hash, m[1]); db.prepare("DELETE FROM interviewer_sessions WHERE interviewer = ?").run(m[1]);
    return json(res, 200, { motDePasseProvisoire: pw });
  }
  /* ---- prepared e-mails: the ATS never sends them */
  if (p === "/api/admin/emails" && req.method === "GET") {
    const statut = url.searchParams.get("statut");
    const rows = db.prepare(`SELECT id, key, modele, destinataire, objet, corps, statut, cree_par, cree_at, maj_at, envoye_at, par_envoi FROM email_queue${statut ? " WHERE statut = ?" : ""} ORDER BY id DESC LIMIT 300`).all(...(statut ? [statut] : []));
    // once sent or cancelled, the body is not shown again (the chronology keeps the event, not a copy of the text)
    return json(res, 200, { envoiParOdoo: ODOO, emails: rows.map(r => ({ ...r, corps: r.statut === "brouillon" ? r.corps : null })) });
  }
  if ((m = /^\/api\/admin\/emails\/(\d+)(?:\/(annuler|envoye-manuel|envoyer))?$/.exec(p))) {
    const e = db.prepare("SELECT * FROM email_queue WHERE id = ?").get(Number(m[1])); if (!e) return fail(res, 404, "not_found");
    if (e.statut !== "brouillon") return json(res, 409, { error: { code: "refused", message: "cet e-mail n’est plus un brouillon" } });
    if (!m[2] && req.method === "PUT") {
      const objet = String(b.objet ?? e.objet).slice(0, 200), corps = String(b.corps ?? e.corps).slice(0, 8000);
      db.prepare("UPDATE email_queue SET objet = ?, corps = ?, maj_at = ? WHERE id = ?").run(objet, corps, Date.now(), e.id); return json(res, 200, { ok: true });
    }
    if (m[2] && req.method !== "POST") return fail(res, 405, "method_not_allowed");
    if (m[2] === "annuler") { db.prepare("UPDATE email_queue SET statut = 'annule', corps = NULL, maj_at = ? WHERE id = ?").run(Date.now(), e.id); journal(by, "email_annule", opaqueId(e.key, ADMIN_PASSWORD), e.modele); return json(res, 200, { ok: true }); }
    if (m[2] === "envoye-manuel") { db.prepare("UPDATE email_queue SET statut = 'envoye_manuel', corps = NULL, envoye_at = ?, par_envoi = ?, maj_at = ? WHERE id = ?").run(Date.now(), by, Date.now(), e.id); journal(by, "email_envoye_manuel", opaqueId(e.key, ADMIN_PASSWORD), e.modele); return json(res, 200, { ok: true }); }
    if (m[2] === "envoyer") return json(res, 409, { error: { code: "odoo_inactif", message: "L’envoi passe par Odoo (partie 2), pas encore activé : copiez le texte puis marquez l’e-mail comme envoyé manuellement." } });
  }
  if (p === "/api/admin/email-templates" && req.method === "GET") return json(res, 200, { modeles: plTemplates(), variables: ["{prenom}", "{poste}", "{date}", "{lien}", "{etape}"] });
  if (p === "/api/admin/email-templates" && req.method === "PUT") {
    const cur = docData("config/emails") || {}, mod = { ...(cur.modeles || {}) };
    for (const [k, v] of Object.entries(b.modeles || {})) {
      if (!PL.EMAIL_TEMPLATES_DEF[k] || typeof v?.objet !== "string" || typeof v?.corps !== "string" || v.objet.length > 200 || v.corps.length > 8000) return bad("modèle inconnu ou texte trop long : " + k);
      if (/\{(?!(prenom|poste|date|lien|etape)\})/.test(v.objet + v.corps)) return bad("variable inconnue dans « " + k + " » (variables : {prenom} {poste} {date} {lien} {etape})");
      mod[k] = { objet: v.objet, corps: v.corps };
    }
    q.put.run("config/emails", "config", JSON.stringify({ ...cur, modeles: mod }), Date.now()); bump();
    return json(res, 200, { modeles: plTemplates() });
  }
  return fail(res, 404, "not_found");
}

export async function routeRecruteur(ctx, req, res, url, p, who) {
  const { ADMIN_PASSWORD, ADMIN_USER, AVATAR_DIR, BACKUP_DIR, HERE, IMAGE, LOG, ODOO, ODOO_SYNC, ODOO_SYNC_ON, ORIGINES, PIPELINE_V2, SETTINGS, STARTED, TZ_REF, VERSION, WEBHOOK_EVENTS, allSettings, anonymisedDossier, avatarFile, bump, checkPath, cookies, crypto, dayOf, db, emit, fail, fs, getSetting, gridOf, ipOf, journal, json, limited, listBackups, monthOf, nowMs, opaqueId, passHash, passOk, path, photoReveals, q, qa, qo, qp, readBody, readJson, realImageType, replaceable, retentionScan, runBackup, runRetention, scoreLogic, scoreValidated, setCookie, setting, sha, storage, sweepOral, toStoredEval, validWebhookUrl, validateEvaluation, SEC_HEADERS, verifyQuotes } = ctx;
    if (p === "/api/login" && req.method === "POST") {
      if (limited("login:" + ipOf(req), 10, 15 * 60000)) return fail(res, 429, "rate_limited");
      const { password, user } = await readJson(req, 4096);
      // both checks always run, in constant time, so a reply never tells which of the two was wrong
      const userOk = !ADMIN_USER || crypto.timingSafeEqual(sha(String(user || "").trim().toLowerCase()), sha(ADMIN_USER.toLowerCase()));
      const passOk = typeof password === "string" && crypto.timingSafeEqual(sha(password), sha(ADMIN_PASSWORD));
      if (!(userOk && passOk)) return fail(res, 401, "not_granted");
      const token = crypto.randomBytes(32).toString("hex");
      q.sessPut.run(token, Date.now() + 12 * 3600000);
      return json(res, 200, { ok: true }, { "set-cookie": setCookie("mc_admin", token, 12 * 3600) });
    }
    if (p === "/api/logout" && req.method === "POST") {
      const t = cookies(req).mc_admin; if (t) q.sessDel.run(t);
      return json(res, 200, { ok: true }, { "set-cookie": setCookie("mc_admin", "", 0) });
    }
    /* recruiter-only integration settings */
    if (p.startsWith("/api/admin/")) {
      if (!who.admin) return fail(res, 401, "not_granted");
      if (p === "/api/admin/keys" && req.method === "GET") return json(res, 200, { keys: q.keyList.all() });
      /* settings (caps, behaviours, budget) and today's usage */
      if (p === "/api/admin/settings" && req.method === "GET") return json(res, 200, { settings: allSettings(), timezone: TZ_REF });
      if (p === "/api/admin/settings" && req.method === "PUT") {
        const b = await readJson(req, 8192);
        for (const [k, v] of Object.entries(b || {})) {
          const d = SETTINGS[k]; if (!d) return fail(res, 400, "invalid_argument");
          if (d.values ? !d.values.includes(v) : !(Number.isFinite(Number(v)) && Number(v) >= d.min && Number(v) <= d.max)) return fail(res, 400, "invalid_argument");
        }
        for (const [k, v] of Object.entries(b)) q.setPut.run("cfg:" + k, String(v));
        return json(res, 200, { settings: allSettings() });
      }
      /* system status (lot E): version, storage, backups, retention, recent errors */
      if (p === "/api/admin/system" && req.method === "GET") {
        const r = retentionScan(db, { months: setting("retention_months"), monthsPool: setting("retention_months_vivier"), now: nowMs() });
        const ev = LOG.recent(86400000), bk = BACKUP_DIR ? listBackups(BACKUP_DIR) : [];
        return json(res, 200, { version: VERSION, startedAt: new Date(STARTED).toISOString(), timezone: TZ_REF, storage: storage(), interrupteurs: { PIPELINE_V2_ENABLED: PIPELINE_V2, ODOO_ENABLED: ODOO, ODOO_SYNC_ENABLED: ODOO_SYNC_ON }, odoo: ODOO_SYNC ? (({ actif, configure, dernierSucces, derniereErreur, alerte, compteurs, postesEnAttente }) => ({ actif, configure, dernierSucces, derniereErreur, alerte, compteurs, postesNonRelies: postesEnAttente.length }))(ODOO_SYNC.status()) : null,
          backups: { enabled: !!BACKUP_DIR, last: bk.at(-1) || null, count: bk.length, list: bk.slice(-11).reverse() },
          retention: { months: setting("retention_months"), monthsPool: setting("retention_months_vivier"), dueNow: r.due.length, soon: r.soon.slice(0, 50) },
          errors24h: ev.filter(e => e.level === "error").length, mailErrors24h: ev.filter(e => e.event === "mail_failed").length,
          recentErrors: ev.filter(e => e.level === "error").slice(-10).map(e => ({ t: e.t, event: e.event })) });
      }
      /* identity photo opened before the score is validated: journaled, then visible for one hour (lot A2) */
      if (p === "/api/admin/photo/reveal" && req.method === "POST") {
        const b = await readJson(req, 4096), [uid, camp] = String(b.key || "").split("__"), dp = `dossiers/${uid}/c/${camp}`;
        if (!uid || !camp || !checkPath(dp, true) || !q.get.get(dp)) return fail(res, 400, "invalid_argument");
        photoReveals.set(uid + "__" + camp, Date.now() + 3600000);
        journal(ADMIN_USER || "recruteur", "afficher_photo", opaqueId(uid + "__" + camp, ADMIN_PASSWORD), scoreValidated(uid, camp) ? "photo d’identité affichée (score validé)" : "photo d’identité affichée AVANT validation du score");
        return json(res, 200, { ok: true, until: new Date(Date.now() + 3600000).toISOString() });
      }
      /* « Évaluer via claude.ai » (v3 lot C): the SAME instructions (prompts/evaluation.md) and the SAME anonymised
         dossier as the batch evaluation; the pasted answer goes through the same schema and quote check */
      if (p === "/api/admin/eval-dossier" && req.method === "GET") {
        const [uid, camp] = String(url.searchParams.get("key") || "").split("__"), dp = `dossiers/${uid}/c/${camp}`;
        if (!uid || !camp || !checkPath(dp, true)) return fail(res, 400, "invalid_argument");
        const cur = q.get.get(dp); if (!cur) return fail(res, 404, "not_found");
        const d = JSON.parse(cur.data), cr = q.get.get("campagnes/" + camp), c = cr ? JSON.parse(cr.data) : null, kr = q.get.get("config/logique");
        let prompt = ""; try { prompt = fs.readFileSync(path.join(HERE, "prompts", "evaluation.md"), "utf8"); } catch { return fail(res, 500, "unavailable"); }
        const dossier = anonymisedDossier({ key: uid + "__" + camp, d, camp: c, logic: d.logique ? scoreLogic(d.logique, kr ? JSON.parse(kr.data).cles : null, d.ltServeur) : null, secret: ADMIN_PASSWORD });
        return json(res, 200, { prompt, dossier });
      }
      if (p === "/api/admin/eval-import" && req.method === "POST") {
        const b = await readJson(req, 256 * 1024), [uid, camp] = String(b.key || "").split("__"), dp = `dossiers/${uid}/c/${camp}`;
        if (!uid || !camp || !checkPath(dp, true)) return fail(res, 400, "invalid_argument");
        const cur = q.get.get(dp); if (!cur) return fail(res, 404, "not_found");
        const d = JSON.parse(cur.data), cr = q.get.get("campagnes/" + camp), c = cr ? JSON.parse(cr.data) : null, grille = gridOf(c);
        const r = b.result && typeof b.result === "object" ? { ...b.result } : null; if (r) delete r.id;
        const errs = r ? validateEvaluation(r, grille) : ["le résultat doit être un objet JSON"];
        if (!errs.length) errs.push(...verifyQuotes(r, anonymisedDossier({ key: uid + "__" + camp, d, camp: c, logic: null, secret: ADMIN_PASSWORD })));
        if (errs.length) return json(res, 422, { error: "invalid_result", details: errs });
        const ep = `evaluations/${uid}__${camp}`, er = q.get.get(ep), ev = er ? JSON.parse(er.data) : { uid, campagneId: camp };
        if (!replaceable(ev.eval) && !b.force) return json(res, 409, { error: "exists", details: ["une évaluation existe déjà pour ce dossier"] });
        ev.eval = toStoredEval(r, grille, ORIGINES.manuel);
        if (r.cv) ev.cv = { adequation: r.cv.adequation, formation_experience: r.cv.formation_experience, score10: Math.round(r.cv.adequation) / 10, resume: r.cv.resume || "", origine: ORIGINES.manuel, at: new Date().toISOString() };
        ev.erreur = null; ev.manuel = true;
        q.put.run(ep, "evaluations", JSON.stringify(ev), Date.now()); bump();
        journal(ADMIN_USER || "recruteur", "submit_evaluation", opaqueId(uid + "__" + camp, ADMIN_PASSWORD), `évaluation claude.ai « IA, à valider » : score ${r.score}, recommandation ${r.recommandation}${b.force ? " (remplacement)" : ""}`);
        return json(res, 200, { ok: true });
      }
      /* journal of sensitive actions (MCP writes, photo openings): the last 100, or all as CSV */
      if (p === "/api/admin/journal" && req.method === "GET") {
        const csv = url.searchParams.get("format") === "csv";
        const rows = db.prepare(`SELECT at, par, outil, cible, resume FROM journal_ecritures ORDER BY id DESC${csv ? "" : " LIMIT 100"}`).all().map(r => ({ ...r, at: new Date(r.at).toISOString() }));
        if (!csv) return json(res, 200, { entries: rows });
        const cell = (v) => { let s = String(v ?? ""); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return '"' + s.replace(/"/g, '""') + '"'; };
        res.writeHead(200, { "content-type": "text/csv; charset=utf-8", "content-disposition": "attachment; filename=journal-ecritures.csv", "cache-control": "no-store", ...SEC_HEADERS });
        return res.end("﻿" + ["date;par;outil;cible;resume", ...rows.map(r => [r.at, r.par, r.outil, r.cible, r.resume].map(cell).join(";"))].join("\r\n"));
      }
      if (p === "/api/admin/backup" && req.method === "POST") {
        if (!BACKUP_DIR) return fail(res, 400, "not_configured");
        const r = runBackup(); return r?.error ? fail(res, 500, "unavailable") : json(res, 200, r);
      }
      if (p === "/api/admin/avatar" && req.method === "POST") {
        const type = String(req.headers["content-type"] || "").split(";")[0].trim().toLowerCase();
        const data = await readBody(req, 1.5 * 1048576);
        if (!IMAGE.test(type) || realImageType(data) !== type) return fail(res, 400, "invalid_argument");
        fs.mkdirSync(AVATAR_DIR, { recursive: true });
        for (const f of fs.readdirSync(AVATAR_DIR)) fs.rmSync(path.join(AVATAR_DIR, f));
        fs.writeFileSync(path.join(AVATAR_DIR, "portrait." + type.split("/")[1]), data);
        LOG.log("info", "avatar_portrait_set", { bytes: data.length }); bump();
        return json(res, 200, { v: avatarFile()?.v });
      }
      if (p === "/api/admin/avatar" && req.method === "DELETE") { fs.rmSync(AVATAR_DIR, { recursive: true, force: true }); bump(); return json(res, 200, { ok: true }); }
      if (p === "/api/admin/retention/run" && req.method === "POST") { const r = runRetention(); return json(res, 200, { anonymised: r.due.length }); }
      if (p === "/api/admin/retention/hold" && req.method === "POST") {
        // the recruiter keeps an application longer (e.g. a candidate kept for a future offer)
        const b = await readJson(req, 4096), [uid, camp] = String(b.key || "").split("__"), months = Math.min(24, Math.max(1, Number(b.months) || 6));
        const dp = `dossiers/${uid}/c/${camp}`; if (!uid || !camp || !checkPath(dp, true)) return fail(res, 400, "invalid_argument");
        const cur = q.get.get(dp); if (!cur) return fail(res, 404, "not_found");
        const d = JSON.parse(cur.data); d.conservationJusqua = new Date(nowMs() + months * 30.44 * 864e5).toISOString();
        q.put.run(dp, dp.split("/").slice(0, -1).join("/"), JSON.stringify(d), Date.now()); bump();
        LOG.log("info", "retention_hold", { key: b.key, months }); return json(res, 200, { until: d.conservationJusqua });
      }
      if (p === "/api/admin/usage" && req.method === "GET") {
        const now = nowMs(), day = dayOf(now); sweepOral(now);
        return json(res, 200, { day, timezone: TZ_REF, oral: { used: qo.countDay.get(day).n, max: setting("oral_interviews_max_per_day"), maxPerCampaign: setting("oral_interviews_max_per_campaign_per_day"), byCampaign: qo.byCamp.all(day) },
          month: monthOf(now), budgetCapEuros: setting("monthly_budget_cap"), providers: qp.month.all(monthOf(now)) });
      }
      if (p === "/api/admin/keys" && req.method === "POST") {
        const { name } = await readJson(req, 4096);
        const label = String(name || "").trim().slice(0, 60);
        if (!label) return fail(res, 400, "invalid_argument");
        const key = "mk_" + crypto.randomBytes(20).toString("hex"), id = crypto.randomBytes(8).toString("hex");
        q.keyPut.run(id, label, sha(key).toString("hex"), key.slice(0, 7) + "…" + key.slice(-4), Date.now());
        return json(res, 200, { id, name: label, key }); // shown once, never stored in clear
      }
      const del = /^\/api\/admin\/keys\/([a-f0-9]{16})$/.exec(p);
      if (del && req.method === "DELETE") { q.keyRevoke.run(Date.now(), del[1]); return json(res, 200, { ok: true }); }
      if (p === "/api/admin/webhook" && req.method === "GET") {
        const wh = getSetting("webhook") || {};
        return json(res, 200, { url: wh.url || "", events: wh.events || [], active: !!wh.active, hasSecret: !!wh.secret, allEvents: WEBHOOK_EVENTS });
      }
      if (p === "/api/admin/webhook" && req.method === "PUT") {
        const b = await readJson(req, 8192), cur = getSetting("webhook") || {};
        const urlv = String(b.url || "").trim();
        if (urlv && !validWebhookUrl(urlv)) return json(res, 400, { error: { code: "invalid_argument", message: "URL HTTPS requise" } });
        const next = { url: urlv, events: (Array.isArray(b.events) ? b.events : []).filter(e => WEBHOOK_EVENTS.includes(e)), active: !!b.active && !!urlv, secret: cur.secret };
        let secret = null;
        if (!next.secret || b.regenerateSecret) secret = next.secret = "whsec_" + crypto.randomBytes(24).toString("hex");
        q.setPut.run("webhook", JSON.stringify(next));
        return json(res, 200, { ok: true, secret }); // a new secret is shown once
      }
      if (p === "/api/admin/webhook/test" && req.method === "POST") return json(res, emit("ping", null, true) ? 200 : 400, { ok: true });
      if (p === "/api/admin/webhook/log" && req.method === "GET") return json(res, 200, { deliveries: q.logList.all() });
      // candidate account of a dossier, and password reset (no e-mail is sent: the recruiter passes it on)
      const ra = /^\/api\/admin\/cand-account\/([a-f0-9]{32})(\/reset)?$/.exec(p);
      if (ra) {
        const a = q.accByUid.get(ra[1]);
        if (!ra[2] && req.method === "GET") return json(res, 200, { email: a?.email || null });
        if (ra[2] && req.method === "POST") {
          if (!a) return fail(res, 404, "not_found");
          const pw = crypto.randomBytes(9).toString("base64url"), salt = crypto.randomBytes(16).toString("hex");
          q.accPass.run(salt, passHash(pw, salt), ra[1]); qa.verified.run(ra[1]); // the recruiter vouches for the address
          return json(res, 200, { email: a.email, password: pw }); // shown once to the recruiter
        }
      }
      return fail(res, 404, "not_found");
    }

}
