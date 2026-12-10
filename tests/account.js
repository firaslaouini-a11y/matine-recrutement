// Candidate accounts + hidden recruiter menu.
const puppeteer = require("puppeteer-core");
const { spawn } = require("child_process");
const fs = require("fs"), path = require("path");
const APP_DIR = process.argv[2] || require("path").join(__dirname, ".."), DATA = path.join(__dirname, "account-data"), PW = "MotDePasseTest-2026-long", OUTBOX = path.join(__dirname, "account-outbox");
// e-mails written by the server to OUTBOX: the latest one, its subject, and the link it contains
const lastMail = () => { const f = fs.existsSync(OUTBOX) ? fs.readdirSync(OUTBOX).sort() : []; if (!f.length) return null; const t = fs.readFileSync(path.join(OUTBOX, f[f.length - 1]), "utf8"); return { n: f.length, text: t, to: (t.match(/^To: <([^>]+)>/m) || [])[1], link: (t.match(/https?:\/\/\S+/) || [])[0] }; };
const BASE = "http://localhost:3118", MAIL = "lea.test@example.com", CPW = "MonMotDePasse1";
const results = []; const ok = (n, c, x) => results.push((c ? "PASS " : "FAIL ") + n + (!c && x !== undefined ? "  → " + String(x).slice(0, 300) : ""));
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
(async () => {
  fs.rmSync(DATA, { recursive: true, force: true }); fs.rmSync(OUTBOX, { recursive: true, force: true });
  const srv = spawn(process.execPath, [path.join(APP_DIR, "server.js")], { cwd: APP_DIR, env: { ...process.env, PORT: "3118", ADMIN_USER: "recruteur", ADMIN_PASSWORD: PW, ANTHROPIC_API_KEY: "", DATA_DIR: DATA, COOKIE_SECURE: "false", MAIL_OUTBOX: OUTBOX, PUBLIC_URL: BASE }, stdio: "ignore" });
  await sleep(1500);
  const browser = await puppeteer.launch({ executablePath: "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe", headless: "new", args: ["--no-sandbox"] });
  const errors = [];
  const page = async () => { const p = await (await browser.createBrowserContext()).newPage(); p.on("pageerror", e => errors.push(e.message)); p.on("dialog", d => d.accept()); return p; };
  const waitFor = async (p, fn, ms = 8000, arg) => { const t = Date.now(); while (Date.now() - t < ms) { if (await p.evaluate(fn, arg).catch(() => false)) return true; await sleep(100); } return false; };
  const vis = (p, sel) => p.$eval(sel, e => !e.classList.contains("hidden") && e.offsetParent !== null).catch(() => false);
  try {
    // recruiter creates a campaign
    const A = await page();
    await A.goto(BASE + "/recruteur#admin"); await waitFor(A, () => !document.getElementById("adm-login").classList.contains("hidden"));
    await A.type("#adm-user", "recruteur"); await A.type("#adm-pw", PW); await A.click("#adm-login button");
    await waitFor(A, () => !document.getElementById("adm").classList.contains("hidden"));
    const campId = await A.evaluate(async () => { const db = await claude.use("db"); return (await db.collection("campagnes").add({ titre: "Stage PFE 2027", specialites: ["strategie"], active: true, visibilite: "publique", modeEntretien: "ecrit", createdAt: new Date().toISOString() })).id; });

    // candidate on device 1
    const C = await page();
    await C.goto(BASE + "/candidat");
    const nav = await C.$eval("header nav", e => e.textContent);
    ok("menu: no recruiter link", !/recruteur/i.test(nav) && !(await C.$('header a[href="#admin"]')), nav);
    ok("'Mon espace candidat' reachable (footer link; the menu follows the proposed application)", !!(await C.$('.foot a[href="#espace"]')));
    ok("home page: no dashboard button", !(await C.$('a[href="#admin"]')));
    await C.goto(BASE + "/#espace");
    ok("espace, new visitor: login form + link to the offers", await waitFor(C, () => !document.getElementById("esp-login").classList.contains("hidden") && /Pas encore candidat/.test(document.getElementById("esp-empty").textContent)));
    await C.goto(BASE + "/#c-" + campId); await waitFor(C, () => !document.getElementById("s-welcome").classList.contains("hidden"));
    await C.click("#k-data"); await C.click("#k-keep"); await C.click("#b-begin");
    await waitFor(C, () => !document.getElementById("s-apply").classList.contains("hidden"));
    await C.type("#a-prenom", "Léa"); await C.type("#a-nom", "Compte"); await C.type("#a-mail", MAIL); await C.select("#a-sujet0", "STRAT01");
    await C.click("#b-paste"); await C.type("#a-cvtext", "Étudiante en master stratégie. Stage de 4 mois en conseil. Excel, PowerPoint, études de marché. Français et anglais courants.");
    await C.click("#b-apply"); await waitFor(C, () => document.getElementById("ok-title").textContent === "Candidature reçue");
    await C.goto(BASE + "/#espace");
    ok("espace: application shown with its progress", await waitFor(C, () => /Stage PFE 2027/.test(document.getElementById("esp-list").textContent) && /Candidature reçue/.test(document.getElementById("esp-list").textContent)));
    ok("espace: 'Reprendre mon parcours' link", await C.evaluate((id) => !!document.querySelector('#esp-list a[href="#c-' + id + '"]'), campId));
    ok("espace: create-account form, e-mail prefilled", await vis(C, "#esp-create") && (await C.$eval("#esp-c-mail", e => e.value)) === MAIL);
    await C.type("#esp-c-pw", "court"); await C.click("#esp-create-f button");
    ok("short password refused by the browser or the server", !(await waitFor(C, () => !document.getElementById("esp-acct").classList.contains("hidden"), 1500)));
    await C.$eval("#esp-c-pw", e => { e.value = ""; }); await C.type("#esp-c-pw", CPW); await C.click("#esp-create-f button");
    ok("account created: 'Connecté avec <email>'", await waitFor(C, (m) => document.getElementById("esp-acct").textContent.includes("Connecté avec " + m), 8000, MAIL));
    ok("message: confirmation e-mail sent", /e-mail de confirmation vient d’être envoyé/.test(await C.$eval("#esp-msg", e => e.textContent)));
    ok("account marked 'not confirmed yet', with resend button", /pas encore confirmée/.test(await C.$eval("#esp-acct", e => e.textContent)));
    const m1 = lastMail();
    ok("confirmation e-mail sent to the candidate, with a link", m1 && m1.to === MAIL && /\/api\/cand\/verify\?t=/.test(m1.link || ""), m1 && m1.text.slice(0, 300));
    // logout on device 1
    await C.evaluate(() => [...document.querySelectorAll("#esp-acct button")].find(b => /Se déconnecter/.test(b.textContent)).click());
    await sleep(1500);
    ok("after logout: dossier no longer shown on this device", await waitFor(C, () => !/Stage PFE 2027/.test(document.getElementById("esp-list").textContent) && !document.getElementById("esp-login").classList.contains("hidden")));

    // device 2: wrong password, unconfirmed address, then the e-mail link
    const D = await page();
    await D.goto(BASE + "/#espace"); await waitFor(D, () => !document.getElementById("esp-login").classList.contains("hidden"));
    await D.type("#esp-l-mail", MAIL); await D.type("#esp-l-pw", "mauvais-mdp"); await D.click("#esp-login-f button");
    ok("wrong password: clear error", await waitFor(D, () => /incorrect/.test(document.getElementById("esp-l-err").textContent)));
    await D.$eval("#esp-l-pw", e => { e.value = ""; }); await D.type("#esp-l-pw", CPW); await D.click("#esp-login-f button");
    ok("right password but address not confirmed: refused, with resend button", await waitFor(D, () => /Confirmez d’abord votre adresse/.test(document.getElementById("esp-l-err").textContent) && !!document.querySelector("#esp-l-err button")));
    await D.evaluate(() => document.querySelector("#esp-l-err button").click());
    ok("resend: a second e-mail is sent", await waitFor(D, () => /nouvel e-mail de confirmation/.test(document.getElementById("esp-msg").textContent)) && lastMail().n === 2);
    await D.goto(lastMail().link);
    ok("link from the e-mail: account active + logged in + application shown", await waitFor(D, () => /adresse e-mail est confirmée/.test(document.getElementById("esp-msg").textContent) && /Stage PFE 2027/.test(document.getElementById("esp-list").textContent) && /Connecté avec/.test(document.getElementById("esp-acct").textContent), 10000));
    ok("address bar cleaned (no token left in it)", !/verify|compte-active|t=/.test(D.url()), D.url());
    await D.goto(m1.link);
    ok("old/used link: 'lien expiré' message", await waitFor(D, () => /expiré ou a déjà servi/.test(document.getElementById("esp-msg").textContent)));
    await D.goto(BASE + "/#espace");
    ok("other device: application found", await waitFor(D, () => /Stage PFE 2027/.test(document.getElementById("esp-list")?.textContent || ""), 10000));

    // forgotten password, by e-mail
    const F = await page();
    await F.goto(BASE + "/#espace"); await waitFor(F, () => !document.getElementById("esp-login").classList.contains("hidden"));
    await F.click("#esp-forgot");
    ok("forgot without address: asks for it", /Saisissez d’abord votre adresse/.test(await F.$eval("#esp-forgot-t", e => e.textContent)));
    await F.type("#esp-l-mail", MAIL); await F.click("#esp-forgot");
    ok("forgot: neutral confirmation message", await waitFor(F, () => /Si un compte existe/.test(document.getElementById("esp-forgot-t").textContent)));
    const m3 = lastMail();
    ok("reset e-mail sent with a link", /Réinitialisation|nouveau-mdp=/.test(m3.text) && /nouveau-mdp=/.test(m3.link || ""), m3.text.slice(0, 200));
    await F.evaluate(async () => fetch("/api/cand/forgot", { method: "POST", headers: { "content-type": "application/json", "x-mc": "1" }, body: JSON.stringify({ email: "inconnu@example.com" }) }));
    ok("unknown address: no e-mail sent (and same reply)", lastMail().n === m3.n);
    await F.goto(m3.link);
    ok("reset link: new-password form shown", await waitFor(F, () => !document.getElementById("esp-reset").classList.contains("hidden")));
    await F.type("#esp-r-pw", "NouveauMdp2027"); await F.click("#esp-reset-f button");
    ok("new password saved, logged in, application shown", await waitFor(F, () => /nouveau mot de passe est enregistré/.test(document.getElementById("esp-msg").textContent) && /Stage PFE 2027/.test(document.getElementById("esp-list").textContent), 10000));
    const loginF = (pw) => F.evaluate((m, p) => fetch("/api/cand/login", { method: "POST", headers: { "content-type": "application/json", "x-mc": "1" }, body: JSON.stringify({ email: m, password: p }) }).then(r => r.status), MAIL, pw);
    ok("old password refused, new one accepted", (await loginF(CPW)) === 401 && (await loginF("NouveauMdp2027")) === 200);
    await D.evaluate((id) => document.querySelector('#esp-list a[href="#c-' + id + '"]').click(), campId);
    ok("other device: journey resumes at pre-selection", await waitFor(D, () => !document.getElementById("s-quest").classList.contains("hidden"), 10000));

    // recruiter: account shown, temporary password
    await A.click('.side a[data-tab="cands"]');
    await waitFor(A, () => document.getElementById("tbody").textContent.includes("COMPTE"), 10000);
    await A.evaluate(() => [...document.querySelectorAll("#tbody tr")].find(r => r.textContent.includes("COMPTE")).click());
    ok("recruiter: candidate account shown on the sheet", await waitFor(A, (m) => (document.getElementById("cand-acct")?.textContent || "").includes(m), 8000, MAIL));
    await A.evaluate(() => [...document.querySelectorAll("#cand-acct button")].find(b => /provisoire/.test(b.textContent)).click());
    ok("recruiter: temporary password displayed", await waitFor(A, () => !!document.getElementById("cand-pw")));
    const tmp = await A.$eval("#cand-pw", e => e.textContent);
    const login = (pw) => D.evaluate((m, p) => fetch("/api/cand/login", { method: "POST", headers: { "content-type": "application/json", "x-mc": "1" }, body: JSON.stringify({ email: m, password: p }) }).then(r => r.status), MAIL, pw);
    ok("old password no longer works", (await login("NouveauMdp2027")) === 401);
    ok("temporary password works", (await login(tmp)) === 200);
    // recruiter deletes the dossier → the account goes with it
    await A.evaluate(() => [...document.querySelectorAll("#tab-sheet button")].find(b => b.textContent.includes("Supprimer le dossier")).click());
    await A.evaluate(() => [...document.querySelectorAll("#tab-sheet button")].find(b => b.textContent.includes("Confirmer la suppression")).click());
    await sleep(1500);
    ok("dossier deleted → account deleted too (RGPD)", (await login(tmp)) === 401);
    ok("no JS errors", errors.length === 0, errors.join(" | "));
  } catch (e) { results.push("CRASH " + (e.stack || e)); }
  console.log(results.join("\n")); console.log("\n" + results.filter(r => r.startsWith("PASS")).length + "/" + results.length + " passed");
  await browser.close(); srv.kill();
})();
