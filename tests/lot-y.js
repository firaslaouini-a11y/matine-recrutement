// Personal link only (CANDIDAT_LIEN_SEUL_ENABLED=true): no candidate account, no self-service deletion; the candidate sends
// a « demande de suppression », the recruiter deletes the data or closes the request with a reason. Consent texts updated.
// Invented people only.
const puppeteer = require("puppeteer-core");
const http = require("http"), path = require("path"), fs = require("fs");
const { spawn } = require("child_process");
const { DatabaseSync } = require("node:sqlite");
const APP = path.join(__dirname, ".."), DATA = path.join(__dirname, "lot-y-data");
const PORT = 3149, BASE = `http://localhost:${PORT}`, PW = "MotDePasseTest-2026-long";
const results = []; const ok = (n, c, x) => results.push((c ? "PASS " : "FAIL ") + n + (!c && x !== undefined ? "  → " + String(x).slice(0, 400) : ""));
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const imp = (f) => import(require("url").pathToFileURL(path.join(APP, f)).href);

(async () => {
  const { enc, dec } = await imp("odoo-xmlrpc.js");
  let browser = null, s = null, srv = null;
  try {
    const APPS = [
      { id: 601, partner_name: "Rim Fictive", email_from: "rim.f@exemple.tn", partner_phone: false, partner_mobile: false, job_id: [7, "Analyste A1"], stage_id: [1, "Initial Qualification"], create_date: "2026-12-05 09:00:00", write_date: "2026-12-05 09:00:00", active: true },
      { id: 602, partner_name: "Hedi Fictif", email_from: "hedi.f@exemple.tn", partner_phone: false, partner_mobile: false, job_id: [7, "Analyste A1"], stage_id: [1, "Initial Qualification"], create_date: "2026-12-06 09:00:00", write_date: "2026-12-06 09:00:00", active: true },
      // the same person as 602, applying to another offer (another uid), and an unrelated person
      { id: 603, partner_name: "Hedi Fictif", email_from: "Hedi.F@exemple.tn", partner_phone: false, partner_mobile: false, job_id: [8, "Consultant junior"], stage_id: [1, "Initial Qualification"], create_date: "2026-12-06 10:00:00", write_date: "2026-12-06 10:00:00", active: true },
      { id: 604, partner_name: "Sonia Fictive", email_from: "sonia.f@exemple.tn", partner_phone: false, partner_mobile: false, job_id: [7, "Analyste A1"], stage_id: [1, "Initial Qualification"], create_date: "2026-12-07 10:00:00", write_date: "2026-12-07 10:00:00", active: true },
    ];
    srv = http.createServer((req, res) => {
      let b = ""; req.on("data", d => b += d); req.on("end", () => {
        const method = /<methodName>([^<]+)<\/methodName>/.exec(b)[1], params = b.split("<param>").slice(1).map(c => dec("<param>" + c));
        const reply = (v) => res.end(`<?xml version="1.0"?><methodResponse><params><param>${enc(v)}</param></params></methodResponse>`);
        if (req.url.endsWith("/common")) return reply(method === "authenticate" ? 6 : { server_version: "13.0" });
        const [, , , model, m, , kw] = params;
        if (model === "hr.applicant" && m === "fields_get") return reply(Object.fromEntries(["partner_name", "email_from", "partner_phone", "partner_mobile", "job_id", "stage_id", "create_date", "write_date", "active"].map(f => [f, { type: "char" }])));
        if (model === "hr.applicant" && m === "search_read") return reply(APPS.map(r => Object.fromEntries(Object.entries(r).filter(([k]) => k === "id" || kw.fields.includes(k)))));
        reply([]);
      });
    }).listen(0);
    fs.rmSync(DATA, { recursive: true, force: true }); fs.mkdirSync(DATA);
    const ENV = { ...process.env, DATA_DIR: DATA, ADMIN_PASSWORD: PW, ADMIN_USER: "recruteur", ANTHROPIC_API_KEY: "", COOKIE_SECURE: "false", PORT: String(PORT), PIPELINE_V2_ENABLED: "true", INTERVIEWERS_ENABLED: "false",
      ODOO_ENABLED: "", ODOO_DEPUIS: "", ODOO_URL: `http://localhost:${srv.address().port}`, ODOO_DB: "matine", ODOO_USER: "tech", ODOO_PASSWORD: "x", ODOO_SYNC_SINCE: "2026-12-01", ODOO_SYNC_ENABLED: "false", KANBAN_ENABLED: "false",
      CANDIDAT_LIEN_SEUL_ENABLED: "true" };
    s = spawn(process.execPath, [path.join(APP, "server.js")], { cwd: APP, env: ENV }); for (let i = 0; i < 60; i++) { await sleep(250); if (await fetch(BASE + "/health").then(r => r.ok).catch(() => false)) break; }
    const x0 = await fetch(BASE + "/api/login", { method: "POST", headers: { "content-type": "application/json", "x-mc": "1" }, body: JSON.stringify({ user: "recruteur", password: PW }) });
    const H = { cookie: x0.headers.get("set-cookie").split(";")[0], "content-type": "application/json", "x-mc": "1" };
    const api = async (p, m = "GET", b, h = H) => { const x = await fetch(BASE + p, { method: m, headers: h, body: b ? JSON.stringify(b) : undefined, redirect: "manual" }); return { status: x.status, headers: x.headers, j: await x.json().catch(() => null) }; };
    ok("configuration publique : lien personnel seulement", (await api("/api/config/public")).j.lienSeul === true);
    const lot = (await api("/api/admin/odoo/sync", "POST", { limite: 4 })).j;
    const byOdoo = (id) => { const d = new DatabaseSync(path.join(DATA, "recrutement.sqlite"), { readOnly: true }); const p = d.prepare("SELECT path FROM docs WHERE path GLOB 'dossiers/*/c/*' AND json_extract(data, '$.odooId') = ?").get(id)?.path; d.close(); return p.split("/")[1] + "__" + p.split("/")[3]; };
    ok("quatre candidatures reçues d'Odoo", (lot.recues || []).length === 4, JSON.stringify(lot).slice(0, 200));
    const keys = [byOdoo(601), byOdoo(602)], k3 = byOdoo(603), k4 = byOdoo(604);
    await api("/api/admin/avis/valider", "POST", { keys: [...keys, k3, k4], statut: "eligible" });
    const linkOf = async (k) => (await api("/api/admin/avis")).j.items.find(x => x.key === k).lien.url.split("/l/")[1];
    const open = async (k) => { const r = await fetch(BASE + "/l/" + await linkOf(k), { redirect: "manual" }); return { cookie: r.headers.getSetCookie().map(x => x.split(";")[0]).join("; "), "content-type": "application/json", "x-mc": "1" }; };
    const [k1, k2] = keys, H1 = await open(k1), H2 = await open(k2);
    // accounts are gone
    for (const r of ["register", "login", "forgot", "reset", "resend", "delete-me"]) {
      const x = await api("/api/cand/" + r, "POST", { email: "rim.f@exemple.tn", password: "unmotdepasse", confirm: "SUPPRIMER" }, H1);
      ok(`/api/cand/${r} : refusé (410)`, x.status === 410 && x.j.error.code === (r === "delete-me" ? "suppression_par_demande" : "comptes_retires"), x.status);
    }
    // Matine policy: the candidate deletes nothing, neither the dossier, nor its index, nor by rewriting the index empty
    { const u1 = k1.split("__")[0], c1 = k1.split("__")[1];
      const del = async (p) => (await api("/api/db", "POST", { op: "delete", path: p }, H1)).status;
      ok("le candidat ne peut supprimer ni son dossier ni son index (403)", await del(`dossiers/${u1}/c/${c1}`) === 403 && await del(`dossiers/${u1}`) === 403);
      await api("/api/db", "POST", { op: "set", path: `dossiers/${u1}`, data: { etats: {} } }, H1);
      const ix = (await api("/api/db", "POST", { op: "get", path: `dossiers/${u1}` }, H1)).j;
      ok("réécrire son index vide ne cache pas la candidature (l'entrée reste)", !!ix?.data?.etats?.[c1], JSON.stringify(ix)); }
    ok("lien de confirmation d'un ancien compte : renvoie à l'espace, sans rien activer", (await api("/api/cand/verify?t=abc", "GET", null, { cookie: "" })).headers.get("location") === "/#espace");
    ok("/api/cand/me : pas de compte, lien seul", (await api("/api/cand/me", "GET", null, H1)).j.lienSeul === true);
    ok("le dossier n'a pas été supprimé par delete-me", (await api("/api/lina?camp=" + k1.split("__")[1], "GET", null, H1)).status === 200);
    // the request
    ok("demande de suppression : il faut être le candidat (lien ouvert)", (await api("/api/cand/demande-suppression", "POST", {}, { "content-type": "application/json", "x-mc": "1" })).status === 401);
    ok("demande de suppression : un navigateur sans dossier est refusé", (await api("/api/cand/demande-suppression", "POST", {}, { cookie: "mc_id=" + "e".repeat(32), "content-type": "application/json", "x-mc": "1" })).status === 404);
    ok("aucune demande au départ", (await api("/api/cand/demande-suppression", "GET", null, H1)).j.demande === null);
    let r = await api("/api/cand/demande-suppression", "POST", { message: "Merci de supprimer mes données" }, H1);
    ok("demande envoyée : ouverte", r.status === 200 && r.j.demande.statut === "ouverte");
    const r2 = await api("/api/cand/demande-suppression", "POST", {}, H1);
    ok("une seule demande ouverte à la fois", r2.j.demande.at === r.j.demande.at);
    ok("la liste des demandes est réservée au recruteur", (await api("/api/admin/suppressions", "GET", null, H1)).status === 401);
    let L = (await api("/api/admin/suppressions")).j;
    ok("recruteur : 1 demande à traiter, avec le dossier et le message", L.ouvertes === 1 && L.items[0].dossiers.includes(k1) && /supprimer/.test(L.items[0].message), JSON.stringify(L));
    const id1 = L.items[0].id;
    ok("clôture sans motif : refusée", (await api("/api/admin/suppressions/traiter", "POST", { id: id1, action: "clore" })).status === 400);
    ok("action inconnue : refusée", (await api("/api/admin/suppressions/traiter", "POST", { id: id1, action: "x" })).status === 400);
    r = await api("/api/admin/suppressions/traiter", "POST", { id: id1, action: "clore", motif: "dossier en cours de recrutement : à confirmer avec le candidat" });
    ok("clôture avec motif : enregistrée, message effacé", r.status === 200 && r.j.statut === "close" && (await api("/api/admin/suppressions")).j.items[0].message === null);
    ok("déjà traitée : 409", (await api("/api/admin/suppressions/traiter", "POST", { id: id1, action: "supprimer" })).status === 409);
    ok("le candidat voit sa demande traitée (close)", (await api("/api/cand/demande-suppression", "GET", null, H1)).j.demande.statut === "close");
    ok("le dossier est toujours là après une clôture", (await api("/api/lina?camp=" + k1.split("__")[1], "GET", null, H1)).status === 200);
    await api("/api/cand/demande-suppression", "POST", {}, H2);

    // the pages
    browser = await puppeteer.launch({ executablePath: "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe", headless: "new", args: ["--no-sandbox"] });
    const errors = [];
    const waitFor = async (page, fn, ms = 10000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await page.evaluate(fn).catch(() => false)) return true; await sleep(150); } return false; };
    const ctx = await browser.createBrowserContext(); const pc = await ctx.newPage(); pc.on("pageerror", e => errors.push(e.message)); pc.on("dialog", d => d.accept());
    await pc.goto(BASE + "/l/" + await linkOf(k1));
    // 10 December 2026: the « Vos données » point is gone from the screen; the rights stay in the folded information
    ok("consentement : plus de point « Vos données » ; droits (suppression sur demande, traitée par l'équipe recrutement) dans l'information", await waitFor(pc, () => !document.getElementById("k-keep-droits") && !/Vos données\./.test(document.querySelector(".consent-points").textContent) && /suppression/.test(document.getElementById("k-info-droits").textContent) && /traitée par l’équipe recrutement/.test(document.getElementById("k-info-droits").textContent)));
    ok("information : le CV PDF déposé sur mymatine.com est conservé ; droits sur demande", await pc.evaluate(() => /mymatine\.com/.test(document.getElementById("k-info-cv").textContent) && /traitée par l’équipe recrutement/.test(document.getElementById("k-info-droits").textContent)));
    ok("pied de page : « Mon espace candidat (avec votre lien personnel) »", await pc.evaluate(() => /lien personnel/.test(document.getElementById("foot-esp").textContent)));
    await pc.goto(BASE + "/#espace");
    ok("Mon espace candidat : le dossier, sans création de compte ni connexion", await waitFor(pc, () => document.querySelectorAll("#esp-list .card").length >= 2 && document.getElementById("esp-create").classList.contains("hidden") && document.getElementById("esp-login").classList.contains("hidden") && !document.getElementById("esp-delete")), await pc.evaluate(() => document.getElementById("v-espace").innerText.slice(0, 400)));
    ok("demande précédente traitée affichée, bouton « Demander la suppression de mes données »", await waitFor(pc, () => /a été traitée/.test(document.getElementById("esp-demande").textContent) && !!document.getElementById("esp-demander")));
    await pc.evaluate(() => document.getElementById("esp-demander").click());
    ok("demande envoyée depuis la page : « en cours de traitement »", await waitFor(pc, () => /en cours de traitement/.test(document.getElementById("esp-demande").textContent) && /demande de suppression est envoyée/.test(document.getElementById("esp-msg").textContent)));
    const pn = await (await browser.createBrowserContext()).newPage(); pn.on("pageerror", e => errors.push(e.message));
    await pn.goto(BASE + "/#espace");
    ok("sans lien : explication du lien personnel (14 jours), pas de formulaire de compte", await waitFor(pn, () => /lien personnel reçu par e-mail/.test(document.getElementById("esp-empty").textContent) && document.getElementById("esp-login").classList.contains("hidden")));
    // recruiter
    const pg = await browser.newPage(); pg.on("pageerror", e => errors.push(e.message)); pg.on("dialog", d => d.accept()); await pg.setViewport({ width: 1366, height: 900 });
    await pg.evaluateOnNewDocument(() => { window.__MC_TEST = true; });
    await pg.setCookie({ name: H.cookie.split("=")[0], value: H.cookie.split("=")[1], url: BASE + "/" });
    await pg.goto(BASE + "/recruteur#admin/overview"); await waitFor(pg, () => !document.getElementById("adm").classList.contains("hidden"));
    ok("vue d'ensemble : « Demandes de suppression · 2 à traiter »", await waitFor(pg, () => /Demandes de suppression · 2 à traiter/.test(document.getElementById("ov-supp").textContent) && document.querySelectorAll("#ov-supp .supp-row").length === 2), await pg.evaluate(() => document.getElementById("ov-supp").textContent.slice(0, 300)));
    await pg.evaluate((k) => { const c = __mc.ADM.cands.find(x => x.key === k); __mc.openSheet(c.id); }, k2);
    ok("fiche : carte « Demande de suppression des données » avec les deux actions", await waitFor(pg, () => { const x = document.getElementById("supp-card"); return x && x.querySelector("[data-act=supprimer]") && x.querySelector("[data-act=clore]"); }));
    ok("fiche : l'autre dossier de la même personne (autre offre) est proposé, coché", await pg.evaluate((k) => { const cb = document.querySelector(`#supp-card input[data-autre="${k}"]`); return !!cb && cb.checked && /Consultant junior/.test(cb.parentElement.textContent); }, k3));
    await pg.evaluate(() => document.querySelector("#supp-card [data-act=supprimer]").click());
    ok("« Supprimer ses données » : dossier effacé, retour à la vue d'ensemble, 1 demande restante", await waitFor(pg, () => /1 à traiter/.test(document.getElementById("ov-supp").textContent), 15000), await pg.evaluate(() => document.getElementById("ov-supp").textContent.slice(0, 300)));
    let d = new DatabaseSync(path.join(DATA, "recrutement.sqlite"), { readOnly: true });
    const [u2] = k2.split("__"), [u3] = k3.split("__");
    ok("base : dossier, lien et avis de la personne effacés", d.prepare("SELECT COUNT(*) AS n FROM docs WHERE path GLOB ?").get(`dossiers/${u2}*`).n === 0 && d.prepare("SELECT COUNT(*) AS n FROM liens_candidat WHERE key = ?").get(k2).n === 0 && d.prepare("SELECT COUNT(*) AS n FROM avis_cv WHERE key = ?").get(k2).n === 0);
    ok("l'autre dossier de la même personne est effacé aussi", d.prepare("SELECT COUNT(*) AS n FROM docs WHERE path GLOB ?").get(`dossiers/${u3}*`).n === 0 && d.prepare("SELECT COUNT(*) AS n FROM liens_candidat WHERE key = ?").get(k3).n === 0);
    ok("la demande traitée ne garde plus l'identifiant en clair (ni message)", d.prepare("SELECT COUNT(*) AS n FROM demandes_suppression WHERE uid = ?").get(u2).n === 0 && d.prepare("SELECT COUNT(*) AS n FROM demandes_suppression WHERE statut = 'supprimee' AND message IS NULL").get().n === 1);
    ok("journal : demandes et traitements notés", d.prepare("SELECT COUNT(*) AS n FROM journal_ecritures WHERE outil IN ('demande_suppression','demande_suppression_traitee')").get().n >= 4);
    d.close();
    // a forged « also delete » key of another person is ignored
    const id1b = (await api("/api/admin/suppressions")).j.items.find(i => i.statut === "ouverte" && i.dossiers.includes(k1)).id;
    r = await api("/api/admin/suppressions/traiter", "POST", { id: id1b, action: "supprimer", aussi: [k4] });
    d = new DatabaseSync(path.join(DATA, "recrutement.sqlite"), { readOnly: true });
    ok("clé « aussi » d'une autre personne : ignorée, seul le demandeur est effacé", r.status === 200 && r.j.identites === 1 && d.prepare("SELECT COUNT(*) AS n FROM docs WHERE path GLOB ?").get(`dossiers/${k4.split("__")[0]}/c/*`).n === 1 && d.prepare("SELECT COUNT(*) AS n FROM docs WHERE path GLOB ?").get(`dossiers/${k1.split("__")[0]}/c/*`).n === 0, JSON.stringify(r.j));
    d.close();
    ok("pas d'erreur JavaScript", errors.length === 0, errors.join(" | "));
  } catch (e) { results.push("CRASH " + (e.stack || e)); }
  if (browser) await browser.close(); if (s) s.kill(); if (srv) srv.close();
  console.log(results.join("\n")); console.log("\n" + results.filter(x => x.startsWith("PASS")).length + "/" + results.length + " passed");
})();
