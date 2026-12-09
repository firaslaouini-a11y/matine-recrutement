// Lot 4: journey of a candidate received from Odoo, as in the proposed application. Personal link (no account), booking of
// the interview with Lina (« Passer mon entretien aujourd'hui » or « Choisir une date et une heure »), interview opened only
// during the booked slot, calendar file, apply on mymatine.com, recruiter's follow-up, erasure. Invented people only.
const puppeteer = require("puppeteer-core");
const http = require("http"), path = require("path"), fs = require("fs");
const { spawn } = require("child_process");
const { DatabaseSync } = require("node:sqlite");
const APP = path.join(__dirname, ".."), DATA = path.join(__dirname, "lot-v-data");
const PORT = 3143, BASE = `http://localhost:${PORT}`, PW = "MotDePasseTest-2026-long";
const results = []; const ok = (n, c, x) => results.push((c ? "PASS " : "FAIL ") + n + (!c && x !== undefined ? "  → " + String(x).slice(0, 400) : ""));
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const imp = (f) => import(require("url").pathToFileURL(path.join(APP, f)).href);

function pdfWith(lines) {
  const content = "BT /F1 11 Tf 50 800 Td 14 TL " + lines.map(l => `(${l.replace(/[()\\]/g, "")}) Tj T*`).join(" ") + " ET";
  const objs = ["<</Type/Catalog/Pages 2 0 R>>", "<</Type/Pages/Kids[3 0 R]/Count 1>>", "<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>",
    `<</Length ${content.length}>>\nstream\n${content}\nendstream`, "<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>"];
  let out = "%PDF-1.4\n"; const offs = [];
  objs.forEach((o, i) => { offs.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const x = out.length; out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offs.map(o => String(o).padStart(10, "0") + " 00000 n \n").join("") + `trailer\n<</Size ${objs.length + 1}/Root 1 0 R>>\nstartxref\n${x}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}

(async () => {
  const { migrate } = await imp("migrations.js");
  const { makeParcours } = await imp("parcours.js");
  const { enc, dec } = await imp("odoo-xmlrpc.js");
  let browser = null, s = null, srv = null;
  try {
    // ================= part 1: the module (fixed clock: Monday 8 December 2026, 08:00 in Tunis)
    const db = new DatabaseSync(":memory:"); migrate(db);
    const docs = new Map([["dossiers/" + "a".repeat(32) + "/c/campV", { source: "odoo" }], ["campagnes/campV", { titre: "Analyste" }]]);
    let T = Date.parse("2026-12-08T07:00:00Z");
    const P = makeParcours({ db, docData: (p) => docs.get(p) || null, now: () => T, publicBase: () => "https://recrutement.exemple.test", oralCap: () => 20 });
    const K = "a".repeat(32) + "__campV";
    const l1 = P.lienPour(K);
    ok("lien personnel : créé, valable 14 jours, adresse /l/<jeton>", /^https:\/\/recrutement\.exemple\.test\/l\/[A-Za-z0-9_-]{30,}$/.test(l1.url) && l1.expiresAt - T === 14 * 864e5, JSON.stringify(l1));
    ok("le même lien est rendu tant qu'il est valable", P.lienPour(K).token === l1.token);
    ok("ouverture du lien : le bon dossier", P.ouvrir(l1.token).key === K);
    ok("jeton inconnu ou mal formé : refusé", !!P.ouvrir("x".repeat(32)).erreur && !!P.ouvrir("../etc").erreur);
    const l2 = P.lienPour(K, { renouveler: true });
    ok("nouveau lien : l'ancien est désactivé", l2.token !== l1.token && P.ouvrir(l1.token).erreur === "lien expiré" && P.ouvrir(l2.token).key === K);
    let C = P.creneaux("campV");
    const firstDay = C.jours[0];
    ok("créneaux : jours ouvrés, de 9 h à 17 h, une heure, rien de trop proche (2 h)", C.jours.length >= 9 && C.jours.every(j => j.creneaux.every(s => /^(09|1[0-6]):00$/.test(s.heure))) && firstDay.jour === "2026-12-08" && firstDay.creneaux[0].heure === "10:00" && !C.jours.some(j => ["2026-12-12", "2026-12-13"].includes(j.jour)), JSON.stringify(C.jours.slice(0, 2).map(j => [j.jour, j.creneaux.map(s => s.heure)])));
    const slot = C.jours[1].creneaux[0];
    ok("heure de Tunis : le créneau de 9 h est à 8 h UTC", new Date(slot.debut).toISOString().endsWith("T08:00:00.000Z"), new Date(slot.debut).toISOString());
    for (let i = 0; i < 3; i++) { docs.set(`dossiers/${String(i).repeat(32)}/c/campV`, { source: "odoo" }); P.reserver(`${String(i).repeat(32)}__campV`, { mode: "rdv", debut: slot.debut }); }
    ok("capacité : 3 réservations, le créneau devient « Complet »", P.creneaux("campV").jours[1].creneaux[0].disponible === false);
    ok("créneau complet : réservation refusée", P.reserver(K, { mode: "rdv", debut: slot.debut }).erreur === "complet");
    const s2 = P.creneaux("campV").jours[1].creneaux[2];
    ok("réservation d'un créneau disponible", P.reserver(K, { mode: "rdv", debut: s2.debut }).ok && P.rdvOf(K).debut === s2.debut);
    ok("créneau inventé : refusé", P.reserver(K, { mode: "rdv", debut: s2.debut + 60e3 }).erreur === "creneau_inconnu");
    ok("avant l'heure : l'entretien ne s'ouvre pas", P.peutCommencer(K).raison === "trop_tot");
    T = s2.debut - 5 * 60e3; ok("10 minutes avant : l'entretien s'ouvre", P.peutCommencer(K).ok);
    T = s2.fin + 60e3; ok("après le créneau : fermé, il faut en choisir un autre", P.peutCommencer(K).raison === "trop_tard");
    T = Date.parse("2026-12-08T07:00:00Z");
    const ics = P.ics(K, { lien: "https://recrutement.exemple.test/l/abc" });
    ok("fichier calendrier (.ics) : début, fin, rappel 30 min, lien personnel", /^BEGIN:VCALENDAR/.test(ics) && /DTSTART:20261209T1000/.test(ics) && /TRIGGER:-PT30M/.test(ics) && /\/l\/abc/.test(ics) && /\r\n/.test(ics), ics.slice(0, 300));
    ok("entretien libre : aujourd'hui, ouvert tout de suite", P.reserver(K, { mode: "libre" }).ok && P.peutCommencer(K).ok && P.rdvOf(K).mode === "libre");
    const P2 = makeParcours({ db, docData: (p) => docs.get(p) || { source: "odoo" }, now: () => T, oralCap: () => 1 });
    ok("plafond du jour atteint : entretien libre refusé, avec un message", P2.reserver("b".repeat(32) + "__campV", { mode: "libre" }).erreur === "complet");

    // ================= part 2: the server
    const APPS = [{ id: 401, partner_name: "Nour Fictive", email_from: "nour.f@exemple.tn", partner_phone: false, partner_mobile: false, job_id: [7, "Analyste A1"], stage_id: [1, "Initial Qualification"], create_date: "2026-12-05 09:00:00", write_date: "2026-12-05 09:00:00", active: true }];
    const PDF = pdfWith(["Nour Fictive", "Cycle ingenieur, Ecole Nationale d Ingenieurs de Tunis ENIT, 2021-2024.", "Stage en analyse de donnees, Power BI, SQL, Python, anglais courant.", "Projet de fin d etudes sur la prevision de la demande, gestion de projet agile."]);
    srv = http.createServer((req, res) => {
      let b = ""; req.on("data", d => b += d); req.on("end", () => {
        const method = /<methodName>([^<]+)<\/methodName>/.exec(b)[1], params = b.split("<param>").slice(1).map(c => dec("<param>" + c));
        const reply = (v) => res.end(`<?xml version="1.0"?><methodResponse><params><param>${enc(v)}</param></params></methodResponse>`);
        if (req.url.endsWith("/common")) return reply(method === "authenticate" ? 6 : { server_version: "13.0" });
        const [, , , model, m, args, kw] = params;
        if (model === "hr.applicant" && m === "fields_get") return reply(Object.fromEntries(["partner_name", "email_from", "partner_phone", "partner_mobile", "job_id", "stage_id", "create_date", "write_date", "active"].map(f => [f, { type: "char" }])));
        if (model === "hr.applicant" && m === "search_read") return reply(APPS.map(r => Object.fromEntries(Object.entries(r).filter(([k]) => k === "id" || kw.fields.includes(k)))));
        if (model === "ir.attachment" && m === "search_read") return reply([{ id: 9401, name: "CV.pdf", file_size: PDF.length }]);
        if (model === "ir.attachment" && m === "read") return reply([{ id: 9401, datas: PDF.toString("base64"), index_content: "application" }]);
        reply([]);
      });
    }).listen(0);
    fs.rmSync(DATA, { recursive: true, force: true }); fs.mkdirSync(DATA);
    const ENV = { ...process.env, DATA_DIR: DATA, ADMIN_PASSWORD: PW, ADMIN_USER: "recruteur", ANTHROPIC_API_KEY: "", COOKIE_SECURE: "false", PORT: String(PORT), PIPELINE_V2_ENABLED: "true", INTERVIEWERS_ENABLED: "false",
      ODOO_ENABLED: "", ODOO_DEPUIS: "", ODOO_URL: `http://localhost:${srv.address().port}`, ODOO_DB: "matine", ODOO_USER: "tech", ODOO_PASSWORD: "x", ODOO_SYNC_SINCE: "2026-12-01", ODOO_SYNC_ENABLED: "false", POSTULER_URL: "https://mymatine.com/jobs", KANBAN_ENABLED: "false" };
    s = spawn(process.execPath, [path.join(APP, "server.js")], { cwd: APP, env: ENV }); for (let i = 0; i < 60; i++) { await sleep(250); if (await fetch(BASE + "/health").then(r => r.ok).catch(() => false)) break; } s.kill(); await sleep(500);
    { const w = new DatabaseSync(path.join(DATA, "recrutement.sqlite"));
      w.prepare("INSERT OR REPLACE INTO docs(path, parent, data, updated) VALUES(?, 'campagnes', ?, ?)").run("campagnes/campPub", JSON.stringify({ titre: "Analyste junior (publique)", typeContrat: "cdi", active: true, urlPostuler: "https://mymatine.com/jobs/detail/analyste-1-35" }), Date.now()); w.close(); }
    s = spawn(process.execPath, [path.join(APP, "server.js")], { cwd: APP, env: ENV }); for (let i = 0; i < 60; i++) { await sleep(250); if (await fetch(BASE + "/health").then(r => r.ok).catch(() => false)) break; }
    const login = async () => { const x = await fetch(BASE + "/api/login", { method: "POST", headers: { "content-type": "application/json", "x-mc": "1" }, body: JSON.stringify({ user: "recruteur", password: PW }) }); return { cookie: x.headers.get("set-cookie").split(";")[0], "content-type": "application/json", "x-mc": "1" }; };
    const H = await login();
    const api = async (p, m = "GET", b, h = H) => { const x = await fetch(BASE + p, { method: m, headers: h, body: b ? JSON.stringify(b) : undefined, redirect: "manual" }); return { status: x.status, headers: x.headers, j: await x.json().catch(() => null) }; };
    ok("configuration publique : postuler sur mymatine.com", (await api("/api/config/public")).j.postulerUrl === "https://mymatine.com/jobs");
    const lot = (await api("/api/admin/odoo/sync", "POST", { limite: 1 })).j;
    const key = lot.recues?.[0]?.key, [uid, camp] = String(key).split("__");
    ok("candidature reçue d'Odoo (campagne automatique)", lot.ok && lot.importes === 1 && camp === "odoo-7", JSON.stringify(lot));
    let A = (await api("/api/admin/avis")).j.items.find(x => x.key === key);
    ok("avis proposé « éligible » (ENIT), pas encore de lien", A.propose.statut === "eligible" && !A.lien, JSON.stringify(A).slice(0, 200));
    await api("/api/admin/avis/valider", "POST", { keys: [key] });
    A = (await api("/api/admin/avis")).j.items.find(x => x.key === key);
    ok("avis validé « éligible » : lien personnel créé, pas encore ouvert", A.valide === "eligible" && /\/l\/[A-Za-z0-9_-]{30,}$/.test(A.lien?.url || "") && !A.lien.ouvertAt, JSON.stringify(A.lien));
    const token = A.lien.url.split("/l/")[1];
    let r = await fetch(BASE + "/l/" + token, { redirect: "manual" });
    const cand = r.headers.getSetCookie().map(x => x.split(";")[0]).join("; ");
    ok("ouverture du lien : redirection vers le parcours, ce navigateur devient le candidat (sans compte, cookie lié au lien)", r.status === 302 && r.headers.get("location") === "/#c-" + camp && cand.includes("mc_id=" + uid) && /mc_lien=[a-f0-9]{64}/.test(cand), r.status + " " + r.headers.get("location") + " " + cand);
    ok("le seul cookie d'identité ne suffit pas (il faut avoir ouvert le lien)", (await api("/api/lina?camp=" + camp, "GET", null, { cookie: "mc_id=" + uid, "x-mc": "1" })).status === 401);
    r = await fetch(BASE + "/l/" + "z".repeat(32), { redirect: "manual" });
    ok("lien inconnu : page « lien non valide », aucun cookie", r.status === 302 && r.headers.get("location") === "/#lien-invalide" && !r.headers.get("set-cookie"));
    const HC = { cookie: cand, "content-type": "application/json", "x-mc": "1" };
    const other = { cookie: "mc_id=" + "c".repeat(32), "content-type": "application/json", "x-mc": "1" };
    ok("un autre navigateur n'accède pas aux créneaux de ce candidat", (await api("/api/lina?camp=" + camp, "GET", null, other)).status === 404);
    const L = (await api("/api/lina?camp=" + camp, "GET", null, HC)).j;
    ok("créneaux proposés au candidat, sans réservation", L.jours.length > 0 && !L.rdv && L.peutCommencer.raison === "pas_de_rdv", JSON.stringify(L).slice(0, 200));
    ok("le candidat ne voit pas le suivi interne du recruteur (confirmation)", !JSON.stringify(L).includes("confirmation"));
    ok("entretien oral refusé tant que rien n'est réservé", (await api("/api/oral/reserve", "POST", { camp }, HC)).status === 409);
    const sl = L.jours.flatMap(j => j.creneaux).find(x => x.disponible && x.debut - Date.now() > 3600e3);
    r = await api("/api/lina/reserver", "POST", { camp, mode: "rdv", debut: sl.debut }, HC);
    ok("réservation d'un créneau", r.status === 200 && r.j.rdv.debut === sl.debut, JSON.stringify(r.j));
    const icsR = await fetch(BASE + "/api/lina/ics?camp=" + camp, { headers: { cookie: cand } }); const icsT = await icsR.text();
    ok("« Ajouter à mon agenda » : fichier .ics avec le lien personnel", icsR.status === 200 && /text\/calendar/.test(icsR.headers.get("content-type")) && icsT.includes("/l/" + token) && /Analyste A1/.test(icsT), icsR.status);
    const early = await api("/api/oral/reserve", "POST", { camp }, HC);
    ok("avant l'heure du rendez-vous : l'entretien ne s'ouvre pas", early.status === 409 && early.j.error.code === "trop_tot", JSON.stringify(early.j));
    A = (await api("/api/admin/avis")).j.items.find(x => x.key === key);
    ok("recruteur : lien ouvert et entretien réservé visibles", !!A.lien.ouvertAt && A.rdv?.mode === "rdv" && A.rdv.debut === sl.debut, JSON.stringify({ l: A.lien, r: A.rdv }));
    // the confirmation e-mail of the slot: opened by the recruiter (noted), forgotten when the candidate changes his slot
    ok("confirmation du créneau : pas encore envoyée", A.rdv.confirmationAt === null);
    ok("confirmation : notée quand le recruteur ouvre l'e-mail", (await api("/api/admin/avis/confirmation", "POST", { key })).status === 200 && !!(await api("/api/admin/avis")).j.items.find(x => x.key === key).rdv.confirmationAt);
    const sl2 = (await api("/api/lina?camp=" + camp, "GET", null, HC)).j.jours.flatMap(j => j.creneaux).find(x => x.disponible && x.debut !== sl.debut);
    await api("/api/lina/reserver", "POST", { camp, mode: "rdv", debut: sl2.debut }, HC);
    ok("le candidat change de créneau : confirmation à renvoyer", (await api("/api/admin/avis")).j.items.find(x => x.key === key).rdv.confirmationAt === null);
    // the e-mail templates the recruiter edits
    let M = (await api("/api/admin/avis/modeles")).j;
    ok("modèles d'e-mails : invitation, refus, confirmation, signature « L'équipe recrutement de Matine », variables", ["invitation", "refus", "confirmation"].every(t => M.modeles[t].objet && M.modeles[t].corps) && /équipe recrutement de Matine/.test(M.modeles.signature) && "date_entretien" in M.variables && /\{lien\}/.test(M.modeles.confirmation.corps));
    ok("modèles : variable inconnue refusée", (await api("/api/admin/avis/modeles", "PUT", { modeles: { refus: { objet: "x", corps: "Bonjour {prenon}" } } })).status === 400);
    M = (await api("/api/admin/avis/modeles", "PUT", { modeles: { signature: "Recrutement Matine (test)", refus: { objet: "Réponse à ta candidature", corps: "Bonjour {prenom},\n\nMerci.\n\n{signature}" } } })).j;
    ok("modèles : enregistrés, les autres gardent le modèle par défaut", M.modeles.refus.objet === "Réponse à ta candidature" && M.modeles.refus.modifie && !M.modeles.invitation.modifie && M.modeles.signature === "Recrutement Matine (test)");
    await api("/api/admin/avis/modeles", "PUT", { modeles: {} });
    ok("modèles : retour aux modèles par défaut", !(await api("/api/admin/avis/modeles")).j.modeles.refus.modifie);
    { const { MODELES_DEFAUT } = await imp("modeles-email.js"), page = fs.readFileSync(fs.readdirSync(APP).filter(f => /^Matine Consulting.*Recrutement IA\.html$/.test(f) && !/original/i.test(f)).map(f => path.join(APP, f))[0], "utf8");
      ok("modèles de secours de la page identiques aux modèles du serveur", ["invitation", "refus", "confirmation"].every(t => page.includes(JSON.stringify(MODELES_DEFAUT[t].corps)) && page.includes(JSON.stringify(MODELES_DEFAUT[t].objet))));
      ok("modèles : tutoiement, aucune mention d'IA", ["invitation", "refus", "confirmation"].every(t => !/\bIA\b|intelligence artificielle|\bvous\b/i.test(MODELES_DEFAUT[t].objet + MODELES_DEFAUT[t].corps))); }

    // the pages
    browser = await puppeteer.launch({ executablePath: "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe", headless: "new", args: ["--no-sandbox"] });
    const errors = [];
    const waitFor = async (page, fn, ms = 10000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await page.evaluate(fn).catch(() => false)) return true; await sleep(150); } return false; };
    // a second candidate, from the link, in a fresh browser context: consents, then the booking screen
    await api("/api/admin/avis/valider", "POST", { keys: [key], statut: "eligible" });
    { const w = new DatabaseSync(path.join(DATA, "recrutement.sqlite")); w.prepare("DELETE FROM rdv_lina WHERE key = ?").run(key); w.close(); }
    const ctx = await browser.createBrowserContext(); const pc = await ctx.newPage(); pc.on("pageerror", e => errors.push(e.message)); await pc.setViewport({ width: 1280, height: 900 });
    await pc.goto(BASE + "/l/" + token);
    ok("le lien ouvre l'accueil du parcours : consentements, sans compte à créer", await waitFor(pc, () => !document.getElementById("s-welcome").classList.contains("hidden") && /Bienvenue Nour/.test(document.getElementById("cj-title").textContent) && /Réservation/.test(document.getElementById("stepper").textContent)), await pc.evaluate(() => document.getElementById("cj-title")?.textContent + " | " + document.getElementById("stepper")?.textContent));
    await pc.click("#k-data"); await pc.click("#k-keep"); await pc.click("#b-begin");
    ok("après les consentements : « Réservez votre entretien virtuel », Option 1 · Sur le champ et Option 2 · Sur rendez-vous", await waitFor(pc, () => !document.getElementById("s-book").classList.contains("hidden") && /Option 1 · Sur le champ/.test(document.getElementById("f-libre").textContent) && /Option 2 · Sur rendez-vous/.test(document.getElementById("f-creneau").textContent)), await pc.evaluate(() => document.getElementById("s-book")?.textContent.slice(0, 300)));
    await pc.click("#f-libre");
    ok("Option 1 : sur le champ, pas de jour à choisir, « Commencer mon entretien maintenant »", await waitFor(pc, () => !document.getElementById("p-libre").classList.contains("hidden") && !document.getElementById("libre-days") && document.getElementById("b-libre").textContent === "Commencer mon entretien maintenant" && !document.getElementById("b-libre").disabled));
    await pc.click("#f-creneau");
    ok("Option 2 : calendrier des jours (Disponible / Complet ou fermé / Votre rendez-vous)", await waitFor(pc, () => !document.getElementById("p-creneau").classList.contains("hidden") && document.querySelectorAll("#book-days .cal-day").length > 0 && /Complet ou fermé/.test(document.querySelector("#p-creneau .cal-legend").textContent)));
    await pc.evaluate(() => [...document.querySelectorAll("#book-days .cal-day")].find(b => !b.disabled).click());
    ok("un jour choisi : ses créneaux horaires", await waitFor(pc, () => !document.getElementById("book-slots-wrap").classList.contains("hidden") && document.querySelectorAll("#book-slots button").length > 0));
    await pc.evaluate(() => [...document.querySelectorAll("#book-slots button")].find(b => !b.disabled).click());
    await pc.click("#b-book");
    ok("« Confirmer ce créneau » → « Suivi de votre candidature » : étapes, rendez-vous, « Ajouter à mon agenda », « Changer de créneau »", await waitFor(pc, () => !document.getElementById("s-status").classList.contains("hidden") && document.querySelectorAll("#st-track li").length === 4 && /rendez-vous le/.test(document.getElementById("st-text").textContent) && document.getElementById("bk-ics") && document.getElementById("bk-change") && document.getElementById("bk-start").disabled), await pc.evaluate(() => document.getElementById("s-status")?.textContent.slice(0, 400)));
    await pc.reload();
    ok("de retour avec son lien : directement « Suivi de votre candidature »", await waitFor(pc, () => !document.getElementById("s-status").classList.contains("hidden") && /rendez-vous le/.test(document.getElementById("st-text").textContent)));
    // the home page, as in the proposed application
    const ph = await browser.newPage(); ph.on("pageerror", e => errors.push(e.message));
    await ph.goto(BASE + "/#accueil");
    ok("accueil : menu Accueil / Toutes les offres (plus de « Stages PFE »), « Mon espace candidat » en pied de page", await waitFor(ph, () => /^\s*Accueil\s*Toutes les offres\s*$/.test(document.querySelector("header nav").textContent.replace(/\s+/g, " ")) && !!document.querySelector('.foot a[href="#espace"]')), await ph.evaluate(() => document.querySelector("header nav").textContent));
    ok("accueil : « Plateforme de recrutement Matine Consulting », Rencontrez Lina (lecteur), 3 étapes", await ph.evaluate(() => /Plateforme de recrutement Matine Consulting/.test(document.querySelector(".hero h1").textContent) && !!document.getElementById("p-play") && !!document.getElementById("p-pause") && !!document.getElementById("p-replay") && document.querySelectorAll(".journey.j3 .card").length === 3 && /Lina/.test(document.getElementById("lina-intro").textContent)));
    ok("accueil : offres ouvertes et cartes « Voir l'offre », qui ouvrent leur carte détaillée dans « Toutes les offres » (4.9.0)", await waitFor(ph, () => document.querySelectorAll("#hero-offers a").length >= 1 && [...document.querySelectorAll("#hero-offers a")].every(a => a.getAttribute("href").startsWith("#offres/")) && document.querySelectorAll("#ext-offers .card.ext").length >= 2 && [...document.querySelectorAll("#ext-offers .card.ext")].every(a => a.getAttribute("href").startsWith("#offres/") && /Voir l’offre/.test(a.textContent))), await ph.evaluate(() => document.getElementById("hero-offers").innerHTML.slice(0, 300)));
    // the recruiter space has its own address: never reachable from the candidate site
    await ph.goto(BASE + "/#admin");
    ok("site candidat : « /#admin » mène à l'accueil, rien de l'espace recruteur", await waitFor(ph, () => location.hash === "#accueil" && getComputedStyle(document.getElementById("v-accueil")).display !== "none" && getComputedStyle(document.getElementById("v-admin")).display === "none" && !document.querySelector('a[href*="admin"],a[href*="recruteur"]')), await ph.evaluate(() => location.hash));
    await ph.goto(BASE + "/#intervieweur");
    ok("site candidat : « /#intervieweur » mène aussi à l'accueil", await waitFor(ph, () => location.hash === "#accueil" && getComputedStyle(document.getElementById("v-intervieweur")).display === "none"));
    const rr = await fetch(BASE + "/recruteur");
    ok("« /recruteur » : la page, non indexée par les moteurs de recherche", rr.status === 200 && /noindex/.test(rr.headers.get("x-robots-tag") || ""));
    await ph.goto(BASE + "/recruteur");
    ok("« /recruteur » : connexion du recruteur, sans le menu du site candidat", await waitFor(ph, () => getComputedStyle(document.getElementById("v-admin")).display !== "none" && getComputedStyle(document.querySelector("header.topbar nav")).display === "none"));
    // the public offers: apply on mymatine.com
    const pp = await browser.newPage(); pp.on("pageerror", e => errors.push(e.message));
    await pp.goto(BASE + "/#offres");
    ok("offres : « Postuler sur mymatine.com ↗ » vers la page de l'offre (le CV va dans Odoo)", await waitFor(pp, () => [...document.querySelectorAll("a")].some(a => /sur mymatine\.com/.test(a.textContent) && a.href === "https://mymatine.com/jobs/detail/analyste-1-35" && a.target === "_blank")), await pp.evaluate(() => [...document.querySelectorAll("a")].filter(a => /Postuler/.test(a.textContent)).map(a => a.textContent + " " + a.href).join(" | ")));
    // the recruiter: the invitation e-mail carries the personal link
    const pg = await browser.newPage(); pg.on("pageerror", e => errors.push(e.message)); await pg.setViewport({ width: 1366, height: 900 });
    await pg.evaluateOnNewDocument(() => { window.__MC_TEST = true; window.__MC_AUTOEVAL = true; }); // as in production: rule-based pre-evaluation on
    await pg.setCookie({ name: H.cookie.split("=")[0], value: H.cookie.split("=")[1], url: BASE + "/" });
    await pg.goto(BASE + "/recruteur#admin"); await waitFor(pg, () => !document.getElementById("adm").classList.contains("hidden"));
    await pg.click('.side a[data-tab="cands"]');
    ok("e-mail d'invitation simple : merci d'avoir postulé, cliquer sur le lien pour passer le premier entretien", await waitFor(pg, () => { const b = document.querySelector("#tbody button[data-mail='eligible']"); const t = b && decodeURIComponent(b.dataset.href); return t && t.includes("/l/") && /Merci d’avoir postulé/.test(t) && /deuxième étape/.test(t) && /premier entretien/.test(t) && t.length < 900; }), await pg.evaluate(() => decodeURIComponent(document.querySelector("#tbody button[data-mail]")?.dataset.href || "").slice(0, 500)));
    await pg.evaluate((k) => { const c = __mc.ADM.cands.find(x => x.key === k); __mc.openSheet(c.id); }, key);
    ok("fiche : lien personnel (ouvert, entretien réservé) avec « Copier le lien »", await waitFor(pg, () => { const x = document.getElementById("av-lien"); return x && /Lien ouvert le/.test(x.textContent) && /Entretien réservé/.test(x.textContent) && /Copier le lien/.test(x.textContent); }), await pg.evaluate(() => document.getElementById("av-lien")?.textContent || "absent"));
    ok("liste des candidats : bouton « ✉ Confirmer le créneau » (e-mail avec la date et le lien personnel)", await waitFor(pg, () => { const b = document.querySelector("#tbody button[data-mail='confirmation']"); return b && /Ton entretien avec Lina/.test(decodeURIComponent(b.dataset.href)) && decodeURIComponent(b.dataset.href).includes("/l/"); }), await pg.evaluate(() => decodeURIComponent(document.querySelector("#tbody button[data-mail='confirmation']")?.dataset.href || "absent").slice(0, 300)));
    ok("tableau Pipeline (kanban) désactivé : onglet masqué", await pg.evaluate(() => document.body.classList.contains("kanban-off") && getComputedStyle(document.querySelector('.side a[data-tab="pipeline"]')).display === "none"));
    await pg.click('.side a[data-tab="avis"]');
    ok("onglet Avis CV : éditeur des modèles d'e-mails (3 modèles, signature)", await waitFor(pg, () => document.getElementById("av-modeles") && document.getElementById("mo-invitation-corps") && document.getElementById("mo-confirmation-objet") && document.getElementById("mo-signature") && /Créneaux à confirmer/.test(document.getElementById("av-top").textContent)));
    // RH side: the candidate did the interview with Lina; the sheet shows what is needed to decide the second step
    { const now = new Date().toISOString();
      const tr = [{ who: "ai", text: "Présentez-vous en quelques mots.", part: 1, kind: "question" }, { who: "cand", text: "Je suis ingénieure diplômée de l'ENIT. Pendant mon stage en analyse de données, j'ai construit un tableau de bord Power BI pour suivre la rentabilité des agences, ce qui a permis de réduire les coûts de dix pour cent.", part: 1, dicte: true, words: 40 },
        { who: "ai", text: "Pourquoi le conseil en stratégie ?", part: 2, kind: "question" }, { who: "cand", text: "J'aime résoudre des problèmes complexes pour des clients différents : d'abord définir le problème, puis analyser les données et proposer des recommandations chiffrées à la direction.", part: 2, dicte: true, words: 30 },
        { who: "ai", text: "Tell me about a time you worked in a team under pressure.", part: 3, kind: "question" }, { who: "cand", text: "During my internship we had one week to deliver a market study. I organised the tasks and followed the deadlines, and as a result we delivered on time.", part: 3, dicte: true, words: 29 }];
      await api("/api/db", "POST", { op: "update", path: `dossiers/${uid}/c/${camp}`, data: { statut: "termine", entretienAt: now, termineAt: now, transcript: tr } }); }
    await pg.goto(BASE + "/recruteur"); await waitFor(pg, () => !document.getElementById("adm").classList.contains("hidden"));
    await waitFor(pg, () => { const c = __mc.ADM.cands.find(x => x.key && x.source === "odoo" && x.statut === "termine"); return c && c.eval; }, 15000);
    await pg.evaluate((k) => { const c = __mc.ADM.cands.find(x => x.key === k); __mc.openSheet(c.id); }, key);
    ok("RH : carte « Deuxième étape ? » avec la note calculée, les indicateurs et « Passer à la deuxième étape »", await waitFor(pg, () => { const k = document.getElementById("etape2-card"); return k && /\d+\s*\/ 100/.test(k.textContent) && k.querySelectorAll(".kpi").length >= 4 && /réponses à Lina/.test(k.textContent) && document.getElementById("etape2-go") && /Lire la transcription/.test(k.textContent); }, 15000), await pg.evaluate(() => document.getElementById("etape2-card")?.innerText.slice(0, 400) || "absente"));
    ok("RH : questionnaire « sans objet » pour une candidature Odoo (la note n'est pas bloquée)", await pg.evaluate(() => /Sans objet/.test(document.getElementById("tab-sheet").innerText) && !/il manque questionnaire/i.test(document.getElementById("tab-sheet").innerText)));
    ok("RH : transcription lisible sur la fiche (questions et réponses)", await pg.evaluate(() => /Présentez-vous en quelques mots/.test(document.getElementById("answers-card")?.textContent || "") && /tableau de bord Power BI/.test(document.getElementById("answers-card")?.textContent || "")));
    // the second step, decided by the recruiter (decision « Passe » recorded), as the button does
    await api("/api/admin/pipeline/move", "POST", { key, to: "evaluation" }).catch(() => {});
    await api("/api/admin/pipeline/decision", "POST", { key, etape: "evaluation", decision: "passe" });
    const mv = await api("/api/admin/pipeline/move", "POST", { key, to: "entretien_rh" });
    const it = (await api("/api/admin/pipeline")).j.items.find(i => i.key === key);
    ok("RH : décision « Passe » puis passage à la deuxième étape (entretien RH)", mv.status === 200 && it?.etape === "entretien_rh", JSON.stringify({ s: mv.status, j: mv.j, e: it?.etape }));
    ok("pas d'erreur JavaScript", errors.length === 0, errors.join(" | "));

    // « Nouveau lien »: the former link is revoked, and so is every browser that opened it
    ok("avant renouvellement : le navigateur qui a ouvert le lien accède au dossier", (await api("/api/lina?camp=" + camp, "GET", null, HC)).status === 200);
    await api("/api/admin/lien", "POST", { key, renouveler: true });
    ok("« Nouveau lien » : l'ancien lien et le navigateur qui l'avait ouvert perdent l'accès", (await api("/api/lina?camp=" + camp, "GET", null, HC)).status === 401 && (await fetch(BASE + "/l/" + token, { redirect: "manual" })).headers.get("location") === "/#lien-expire");
    // erasure: link and booking go with the person
    await api("/api/db", "POST", { op: "delete", path: "dossiers/" + uid });
    const d2 = new DatabaseSync(path.join(DATA, "recrutement.sqlite"), { readOnly: true });
    ok("suppression du dossier : lien et réservation effacés, le lien ne marche plus", d2.prepare("SELECT COUNT(*) AS n FROM liens_candidat WHERE key = ?").get(key).n === 0 && d2.prepare("SELECT COUNT(*) AS n FROM rdv_lina WHERE key = ?").get(key).n === 0 && (await fetch(BASE + "/l/" + token, { redirect: "manual" })).headers.get("location") === "/#lien-invalide");
    d2.close();
  } catch (e) { results.push("CRASH " + (e.stack || e)); }
  if (browser) await browser.close(); if (s) s.kill(); if (srv) srv.close();
  console.log(results.join("\n")); console.log("\n" + results.filter(x => x.startsWith("PASS")).length + "/" + results.length + " passed");
})();
