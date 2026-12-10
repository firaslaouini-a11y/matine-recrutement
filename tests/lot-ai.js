// 4.13.0: « Suivi des entretiens » — one step per application (to invite, link sent, link opened, booked, missed, started,
// passed, not retained on CV), counts, list, filters; demo and archived dossiers left out; read only. Invented people only.
const puppeteer = require("puppeteer-core");
const path = require("path"), fs = require("fs");
const { spawn } = require("child_process");
const { DatabaseSync } = require("node:sqlite");
const APP = path.join(__dirname, ".."), DATA = path.join(__dirname, "lot-ai-data");
const PORT = 3181, BASE = `http://localhost:${PORT}`, PW = "MotDePasseTest-2026-long";
const results = []; const ok = (n, c, x) => results.push((c ? "PASS " : "FAIL ") + n + (!c && x !== undefined ? "  → " + String(x).slice(0, 400) : ""));
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const waitFor = async (pg, fn, ms = 8000, arg) => { const t = Date.now(); while (Date.now() - t < ms) { if (await pg.evaluate(fn, arg).catch(() => false)) return true; await sleep(150); } return false; };
const imp = (f) => import(require("url").pathToFileURL(path.join(APP, f)).href);

(async () => {
  let s = null, browser = null;
  const errors = [];
  const ENV = { ...process.env, DATA_DIR: DATA, ADMIN_PASSWORD: PW, ADMIN_USER: "recruteur", ANTHROPIC_API_KEY: "", COOKIE_SECURE: "false", PORT: String(PORT), PIPELINE_V2_ENABLED: "true", INTERVIEWERS_ENABLED: "false",
    ODOO_ENABLED: "", ODOO_SYNC_ENABLED: "false", KANBAN_ENABLED: "false", CANDIDAT_LIEN_SEUL_ENABLED: "true" };
  const boot = async () => { const p = spawn(process.execPath, [path.join(APP, "server.js")], { cwd: APP, env: ENV });
    for (let i = 0; i < 60; i++) { await sleep(250); if (await fetch(BASE + "/health").then(r => r.ok).catch(() => false)) break; } return p; };
  const stop = async (p) => { p.kill(); for (let i = 0; i < 40; i++) { await sleep(150); if (!(await fetch(BASE + "/health").then(r => r.ok).catch(() => false))) break; } };
  try {
    /* ---- the step rule alone */
    const { etapeDe } = await imp("suivi-entretiens.js"), now = Date.now(), O = { source: "odoo" };
    ok("règle : rien → à inviter", etapeDe({ d: O, now }) === "a_inviter");
    ok("règle : candidature par la page de l'offre, pas de lien → lien ouvert", etapeDe({ d: {}, now }) === "lien_ouvert");
    ok("règle : lien créé → invité ; ouvert → lien ouvert", etapeDe({ d: O, lien: { created_at: now }, now }) === "invite" && etapeDe({ d: O, lien: { created_at: now, ouvert_at: now }, now }) === "lien_ouvert");
    ok("règle : réservé à venir / passé sans entretien", etapeDe({ d: O, rdv: { debut: now + 1e6, fin: now + 2e6 }, now }) === "reserve" && etapeDe({ d: O, rdv: { debut: now - 2e6, fin: now - 1e6 }, now }) === "rdv_manque");
    ok("règle : commencé / terminé", etapeDe({ d: { ...O, ivServeur: { debut: now } }, now }) === "en_cours" && etapeDe({ d: { ...O, ivServeur: { debut: now }, entretienFin: new Date().toISOString(), statut: "entretien" }, now }) === "passe");
    ok("règle : non éligible validé → non retenu, sauf s'il a déjà passé l'entretien", etapeDe({ d: O, avis: "non_eligible", now }) === "non_retenu" && etapeDe({ d: { ...O, statut: "termine" }, avis: "non_eligible", now }) === "passe");

    /* ---- seeded platform */
    fs.rmSync(DATA, { recursive: true, force: true }); fs.mkdirSync(DATA);
    s = await boot(); await stop(s);
    const U = (i) => String(i).padStart(32, "a"), C = "campS", t = Date.now(), iso = (ms) => new Date(ms).toISOString();
    const P = [
      { i: 1, d: { prenom: "Asma", nom: "UN" } },                                                     // à inviter
      { i: 2, d: { prenom: "Bilel", nom: "DEUX" }, lien: { c: t - 864e5 } },                          // invité
      { i: 3, d: { prenom: "Chaima", nom: "TROIS" }, lien: { c: t - 864e5, o: t - 3600e3 } },          // lien ouvert
      { i: 4, d: { prenom: "Dali", nom: "QUATRE" }, lien: { c: t - 864e5, o: t - 3600e3 }, rdv: { d: t + 864e5, f: t + 864e5 + 1800e3 } }, // réservé
      { i: 5, d: { prenom: "Emna", nom: "CINQ" }, lien: { c: t - 3 * 864e5, o: t - 2 * 864e5 }, rdv: { d: t - 864e5, f: t - 864e5 + 1800e3 } }, // manqué
      { i: 6, d: { prenom: "Fedi", nom: "SIX", ivServeur: { debut: t - 600e3 }, entretienAt: iso(t - 600e3), statut: "presel" }, lien: { c: t - 864e5, o: t - 900e3 } }, // en cours
      { i: 7, d: { prenom: "Ghada", nom: "SEPT", entretienAt: iso(t - 7200e3), entretienFin: iso(t - 6000e3), dureeEntretienSec: 1200, statut: "entretien" }, lien: { c: t - 864e5, o: t - 7300e3 } }, // passé, test à faire
      { i: 8, d: { prenom: "Hamza", nom: "HUIT", entretienFin: iso(t - 5000e3), statut: "termine" }, lien: { c: t - 864e5, o: t - 9000e3 } }, // passé, test fait
      { i: 9, d: { prenom: "Ines", nom: "NEUF" }, avis: "non_eligible" },                              // non retenu
      { i: 10, d: { prenom: "Jalel", nom: "ARCHIVE" }, archive: true },                               // archivé : absent
      { i: 11, d: { prenom: "Kenza", nom: "DEMO", demo: true } },                                     // démo : absente
    ];
    { const d = new DatabaseSync(path.join(DATA, "recrutement.sqlite"));
      d.prepare("INSERT OR REPLACE INTO docs(path, parent, data, updated) VALUES(?, ?, ?, ?)").run("campagnes/" + C, "campagnes", JSON.stringify({ titre: "Odoo · Stagiaire (Intern)", active: true, typeContrat: "stage_pfe" }), t);
      for (const x of P) {
        const uid = U(x.i), key = uid + "__" + C;
        d.prepare("INSERT OR REPLACE INTO docs(path, parent, data, updated) VALUES(?, ?, ?, ?)").run(`dossiers/${uid}/c/${C}`, `dossiers/${uid}/c`, JSON.stringify({ uid, campagneId: C, campagne: "Stagiaire (Intern)", source: "odoo", statut: "invite", createdAt: iso(t - 5 * 864e5), email: "x" + x.i + "@exemple.tn", ...x.d }), t);
        d.prepare("INSERT OR REPLACE INTO docs(path, parent, data, updated) VALUES(?, ?, ?, ?)").run("dossiers/" + uid, "dossiers", JSON.stringify({ etats: { [C]: x.d.statut || "invite" }, maj: iso(t) }), t);
        if (x.lien) d.prepare("INSERT INTO liens_candidat(token, key, created_at, expires_at, ouvert_at) VALUES(?, ?, ?, ?, ?)").run("tok" + x.i, key, x.lien.c, t + 10 * 864e5, x.lien.o || null);
        if (x.rdv) d.prepare("INSERT INTO rdv_lina(key, mode, debut, fin, created_at, updated_at) VALUES(?, 'rdv', ?, ?, ?, ?)").run(key, x.rdv.d, x.rdv.f, t - 864e5, t - 864e5);
        if (x.avis) d.prepare("INSERT INTO avis_cv(key, valide, valide_par, valide_at) VALUES(?, ?, 'recruteur', ?)").run(key, x.avis, t);
        if (x.archive) d.prepare("INSERT INTO archives(key, at, par) VALUES(?, ?, 'recruteur')").run(key, t);
      }
      d.close(); }
    s = await boot();
    const x0 = await fetch(BASE + "/api/login", { method: "POST", headers: { "content-type": "application/json", "x-mc": "1" }, body: JSON.stringify({ user: "recruteur", password: PW }) });
    const H = { cookie: x0.headers.get("set-cookie").split(";")[0], "content-type": "application/json", "x-mc": "1" };
    ok("API : réservée au recruteur", (await fetch(BASE + "/api/admin/suivi-entretiens", { headers: { "x-mc": "1" } })).status === 401);
    const avant = (() => { const d = new DatabaseSync(path.join(DATA, "recrutement.sqlite"), { readOnly: true }); const r = d.prepare("SELECT group_concat(path || ':' || updated) g FROM docs").get().g; d.close(); return r; })();
    const R = await fetch(BASE + "/api/admin/suivi-entretiens", { headers: H }).then(r => r.json());
    const by = Object.fromEntries(R.items.map(x => [x.nom, x.etape]));
    ok("API : une étape par candidature", JSON.stringify(by) === JSON.stringify({ UN: "a_inviter", DEUX: "invite", TROIS: "lien_ouvert", QUATRE: "reserve", CINQ: "rdv_manque", SIX: "en_cours", SEPT: "passe", HUIT: "passe", NEUF: "non_retenu" }), JSON.stringify(by));
    ok("API : archivés et démonstration exclus", !R.items.some(x => /ARCHIVE|DEMO/.test(x.nom)));
    ok("API : offre sans le préfixe « Odoo · »", R.items.every(x => x.campagne === "Stagiaire (Intern)"), R.items[0]?.campagne);
    const sept = R.items.find(x => x.nom === "SEPT"), huit = R.items.find(x => x.nom === "HUIT");
    ok("API : durée et test de raisonnement", sept.dureeMin === 20 && !sept.testFait && huit.testFait);
    const apres = (() => { const d = new DatabaseSync(path.join(DATA, "recrutement.sqlite"), { readOnly: true }); const r = d.prepare("SELECT group_concat(path || ':' || updated) g FROM docs").get().g; d.close(); return r; })();
    ok("API : lecture seule (aucun document modifié)", avant === apres);

    /* ---- the tab */
    browser = await puppeteer.launch({ executablePath: "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe", headless: "new", args: ["--no-sandbox"] });
    const pg = await browser.newPage(); pg.on("pageerror", e => errors.push(e.message)); pg.on("dialog", d => d.accept()); await pg.setViewport({ width: 1366, height: 900 });
    await pg.evaluateOnNewDocument(() => { window.__MC_TEST = true; });
    await pg.setCookie({ name: H.cookie.split("=")[0], value: H.cookie.split("=")[1], url: BASE + "/" });
    await pg.goto(BASE + "/recruteur#admin/suivi");
    ok("onglet : lien « Suivi des entretiens » dans le menu", await waitFor(pg, () => [...document.querySelectorAll(".side a[data-tab]")].some(a => a.dataset.tab === "suivi" && /Suivi des entretiens/.test(a.textContent))));
    ok("onglet : ouvert par l'adresse #admin/suivi, liste affichée", await waitFor(pg, () => !document.getElementById("tab-suivi").classList.contains("hidden") && document.querySelectorAll("#sv-table tbody tr[data-key]").length === 9, 10000),
      await pg.evaluate(() => document.getElementById("suivi-box").textContent.slice(0, 300)));
    ok("onglet : synthèse « 2 entretiens passés sur 7 candidats invités »", await pg.evaluate(() => /2 entretiens passés sur 7 candidats invités \(29 %\)/.test(document.getElementById("suivi-box").textContent)),
      await pg.evaluate(() => document.getElementById("suivi-box").textContent.slice(0, 200)));
    ok("onglet : le plus urgent en tête (rendez-vous manqué)", await pg.evaluate(() => /CINQ/.test(document.querySelector("#sv-table tbody tr").textContent)));
    await pg.evaluate(() => document.querySelector('.sv-kpis .kpi[data-etape="passe"]').click());
    ok("filtre par étape : seulement les entretiens passés", await waitFor(pg, () => { const r = [...document.querySelectorAll("#sv-table tbody tr[data-key]")]; return r.length === 2 && r.every(x => /Entretien passé/.test(x.textContent)); }));
    ok("ligne : « passé le … (20 min) » et « test de raisonnement à faire »", await pg.evaluate(() => { const r = [...document.querySelectorAll("#sv-table tbody tr")].find(x => /SEPT/.test(x.textContent)); return r && /\(20 min\)/.test(r.textContent) && /test de raisonnement à faire/.test(r.textContent); }));
    await pg.evaluate(() => document.querySelector('.sv-kpis .kpi[data-etape=""]').click());
    await pg.type("#suivi-box input[type=search]", "quatre");
    ok("recherche par nom", await waitFor(pg, () => { const r = [...document.querySelectorAll("#sv-table tbody tr[data-key]")]; return r.length === 1 && /QUATRE/.test(r[0].textContent) && /Entretien réservé/.test(r[0].textContent); }));
    await pg.evaluate(() => [...document.querySelectorAll("#sv-table tbody tr[data-key] button")].find(b => /Ouvrir la fiche/.test(b.textContent))?.click());
    ok("« Ouvrir la fiche » ouvre la fiche du candidat", await waitFor(pg, () => !document.getElementById("tab-sheet").classList.contains("hidden") && /QUATRE/.test(document.getElementById("tab-sheet").textContent)));
    ok("pas d'erreur JavaScript", errors.length === 0, errors.join(" | "));
  } catch (e) { results.push("CRASH " + (e.stack || e)); }
  if (browser) await browser.close().catch(() => {});
  if (s) s.kill();
  console.log(results.join("\n")); console.log("\n" + results.filter(x => x.startsWith("PASS")).length + "/" + results.length + " passed");
})();
