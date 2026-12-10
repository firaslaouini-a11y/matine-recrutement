// End-to-end test of phase 2: API + webhooks, identity photos, appointment, PDF, ATS CSV, bias audit.
const puppeteer = require("puppeteer-core");
const { spawn } = require("child_process");
const http = require("http"), crypto = require("crypto"), fs = require("fs"), path = require("path");
const APP_DIR = process.argv[2] || require("path").join(__dirname, "..");
const HERE = __dirname, DATA = path.join(HERE, "p2-data"), DL = path.join(HERE, "p2-dl");
const BASE = "http://localhost:3112/", PW = "MotDePasseTest-2026";
const results = []; const ok = (n, c, x) => results.push((c ? "PASS " : "FAIL ") + n + (!c && x !== undefined ? "  → " + String(x).slice(0, 300) : ""));
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

// webhook receiver
const hooks = [];
const recv = http.createServer((req, res) => { let b = ""; req.on("data", c => b += c); req.on("end", () => { hooks.push({ h: req.headers, body: b }); res.writeHead(200); res.end("ok"); }); }).listen(4022);

(async () => {
  fs.rmSync(DATA, { recursive: true, force: true }); fs.rmSync(DL, { recursive: true, force: true }); fs.mkdirSync(DL, { recursive: true });
  const api = spawn(process.execPath, [path.join(HERE, "fakeapi.js")], { stdio: "ignore" });
  const srv = spawn(process.execPath, [path.join(APP_DIR, "server.js")], { cwd: APP_DIR, env: { ...process.env, PORT: "3112", ADMIN_PASSWORD: PW, ANTHROPIC_API_KEY: "sk-test", ANTHROPIC_BASE_URL: "http://127.0.0.1:4011", DATA_DIR: DATA, COOKIE_SECURE: "false", WEBHOOK_ALLOW_HTTP: "true" }, stdio: ["ignore", "pipe", "pipe"] });
  let srvLog = ""; srv.stdout.on("data", d => srvLog += d); srv.stderr.on("data", d => srvLog += d);
  await sleep(1500);
  const browser = await puppeteer.launch({ executablePath: "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe", headless: "new", args: ["--no-sandbox", "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] });
  const errors = [];
  const newPage = async (ctx) => { const p = await ctx.newPage(); p.on("pageerror", e => errors.push(e.message)); await p.evaluateOnNewDocument(fs.readFileSync(path.join(HERE, "fakespeech.js"), "utf8")); return p; };
  const waitFor = async (page, fn, ms = 6000, arg) => { const t = Date.now(); while (Date.now() - t < ms) { if (await page.evaluate(fn, arg).catch(() => false)) return true; await sleep(50); } return false; };
  const sendReview = async (P) => { if (await waitFor(P, () => { const b = document.getElementById("b-send"); return !b.classList.contains("hidden") && /Envoyer ma réponse/.test(b.textContent) && !b.disabled; }, 800)) await P.click("#b-send"); };
  const visible = (page, sel) => page.$eval(sel, e => !e.classList.contains("hidden") && e.offsetParent !== null).catch(() => false);
  const clickText = (page, sel, text) => page.$$eval(sel, (bs, t) => { const b = bs.find(x => x.textContent.trim() === t); if (b) b.click(); return !!b; }, text);
  const apiGet = (p, key) => fetch("http://localhost:3112" + p, { headers: key ? { authorization: "Bearer " + key } : {} }).then(async r => ({ s: r.status, j: await r.json().catch(() => null) }));
  try {
    /* ---------- recruiter: login, campaign, webhook, API key */
    const A = await newPage(await browser.createBrowserContext());
    await A.goto(BASE + "recruteur#admin"); await waitFor(A, () => !document.getElementById("adm-login").classList.contains("hidden"));
    await A.type("#adm-user", "recruteur"); await A.type("#adm-pw", PW); await A.click("#adm-login button");
    ok("login: username + password accepted", await waitFor(A, () => !document.getElementById("adm").classList.contains("hidden")));
    const wrongUser = await fetch("http://localhost:3112/api/login", { method: "POST", headers: { "content-type": "application/json", "x-mc": "1" }, body: JSON.stringify({ user: "intrus", password: PW }) }).then(r => r.status);
    ok("login: wrong username refused even with the right password", wrongUser === 401, wrongUser);
    await A.click('.side a[data-tab="camps"]'); await A.click("#b-newcamp"); await A.type("#ce-t", "Stage Conseil 2027"); await A.select("#ce-me", "oral");
    await clickText(A, "#camp-edit button.btn", "Enregistrer");
    await waitFor(A, () => document.getElementById("camp-list").textContent.includes("Stage Conseil 2027"));
    const campId = await A.evaluate(async () => (await (await claude.use("db")).collection("campagnes").get()).docs[0].id);

    // integrations are a technical setting: shown in « Mode administrateur » (remembered on this browser)
    await A.evaluate(() => { const t = document.getElementById("adm-tech"); if (!t.checked) t.click(); });
    await A.click('.side a[data-tab="integ"]');
    ok("integ: tab shows keys, webhook and docs", await waitFor(A, () => /Clés d’API/.test(document.getElementById("integ").textContent) && document.getElementById("wh-url")));
    await A.type("#wh-url", "http://127.0.0.1:4022/hook");
    await A.$$eval("#integ .speccheck input", is => is.forEach(i => { i.checked = true; }));
    await A.$$eval("#integ label.check input", is => is.forEach(i => { i.checked = true; }));
    await clickText(A, "#integ button", "Enregistrer");
    ok("integ: webhook saved, secret shown once", await waitFor(A, () => /^whsec_/.test(document.querySelector("#integ code.secret")?.textContent || "")));
    const secret = await A.$eval("#integ code.secret", e => e.textContent);
    await A.type("#integ input[placeholder^='Nom de la clé']", "ATS test");
    await clickText(A, "#integ button", "Créer une clé");
    ok("integ: API key created", await waitFor(A, () => [...document.querySelectorAll("#integ code.secret")].some(c => /^mk_[a-f0-9]{40}$/.test(c.textContent))));
    const KEY = await A.$$eval("#integ code.secret", cs => cs.map(c => c.textContent).find(t => t.startsWith("mk_")));
    ok("integ: key listed with prefix only", await waitFor(A, () => /mk_.{4}…/.test(document.getElementById("integ").textContent)));
    await clickText(A, "#integ button", "Envoyer un test");
    await sleep(800);
    const verify = (hk) => { const exp = "sha256=" + crypto.createHmac("sha256", secret).update(hk.h["x-matine-timestamp"] + "." + hk.body).digest("hex"); return hk.h["x-matine-signature"] === exp; };
    ok("webhook: test ping delivered and signed", hooks.some(h => h.h["x-matine-event"] === "ping" && verify(h)));

    /* ---------- candidate with identity photos */
    const C = await newPage(await browser.createBrowserContext());
    await C.goto(BASE + "#c-" + campId);
    await waitFor(C, () => !document.getElementById("s-welcome").classList.contains("hidden"));
    await C.click("#k-data"); await C.click("#k-keep"); await C.evaluate(() => { document.getElementById("k-photo").checked = true; }); /* option hidden since 10 December 2026, kept dormant */ await C.click("#b-begin");
    await waitFor(C, () => !document.getElementById("s-apply").classList.contains("hidden"));
    await C.type("#a-prenom", "Sarra"); await C.type("#a-nom", "Trabelsi"); await C.type("#a-mail", "sarra@example.com");
    await C.type("#a-ecole", '=HYPERLINK("http://x")');
    await C.select("#a-sujet0", "IA01");
    await C.click("#b-paste"); await C.type("#a-cvtext", "Élève ingénieure en génie industriel. Stage de 3 mois en analyse de données. Excel, Python, Power BI. Français et anglais courants.");
    await C.click("#b-apply"); await waitFor(C, () => document.getElementById("ok-title").textContent === "Candidature reçue"); await C.click("#b-next");
    await waitFor(C, () => !document.getElementById("s-quest").classList.contains("hidden"));
    await C.$$eval("#quest .q-block", bs => bs.forEach(b => { const c = b.querySelector(".choices button"); if (c) c.click(); }));
    await C.$eval('#quest input[type="date"]', e => { e.value = "2027-02-01"; e.dispatchEvent(new Event("change")); });
    await C.click("#b-quest"); await waitFor(C, () => document.getElementById("ok-title").textContent === "Présélection terminée"); await C.click("#b-next");
    ok("id: photo step shown, start disabled until photo", await waitFor(C, () => document.querySelector("#idc-iv .idc") && document.getElementById("b-iv").disabled));
    await waitFor(C, () => { const b = [...document.querySelectorAll("#idc-iv button")].find(x => x.textContent.includes("Prendre")); return b && !b.disabled; });
    await clickText(C, "#idc-iv button", "📷 Prendre la photo");
    ok("id: photo taken, start enabled", await waitFor(C, () => /Photo enregistrée/.test(document.getElementById("idc-iv").textContent) && !document.getElementById("b-iv").disabled));
    const ph = await C.evaluate(async () => { const a = (await (await fetch("/api/assets")).json()).assets.at(-1); const bm = await createImageBitmap(await (await fetch("/_blob/" + a.id)).blob()); return { w: bm.width, kb: Math.round(a.size / 1024) }; });
    ok("id: photo reduced to 360 px wide, light", ph.w === 360 && ph.kb < 40, JSON.stringify(ph));
    await C.click("#b-iv");
    await waitFor(C, () => document.getElementById("subtitle").textContent.startsWith("Q:") && document.getElementById("b-answer").offsetParent !== null, 20000);
    let n = 0;
    while (n < 30 && !(await visible(C, "#s-ok"))) {
      await waitFor(C, () => !document.getElementById("b-answer").disabled);
      if (await visible(C, "#s-ok")) break;
      const before = await C.$eval("#subtitle", e => e.textContent);
      await C.click("#b-answer"); await waitFor(C, () => document.getElementById("b-answer").textContent.includes("terminé"));
      await C.evaluate((i) => __srSay("Réponse numéro " + i + "."), n); await C.click("#b-answer"); await sendReview(C);
      await waitFor(C, (b) => document.getElementById("subtitle").textContent !== b || !document.getElementById("s-ok").classList.contains("hidden"), 5000, before); n++;
    }
    await C.click("#b-next");
    ok("id: second photo requested before the test", await waitFor(C, () => !document.getElementById("s-lt-intro").classList.contains("hidden") && document.querySelector("#idc-lt .idc") && document.getElementById("b-lt").disabled));
    await waitFor(C, () => { const b = [...document.querySelectorAll("#idc-lt button")].find(x => x.textContent.includes("Prendre")); return b && !b.disabled; });
    await clickText(C, "#idc-lt button", "📷 Prendre la photo");
    await waitFor(C, () => !document.getElementById("b-lt").disabled);
    await C.click("#b-lt"); await C.waitForFunction(() => !document.getElementById("s-lt").classList.contains("hidden") || /Parcours terminé|indisponible/.test(document.getElementById("ok-title")?.textContent || ""), { timeout: 10000 }).catch(() => {});
    for (let i = 0; i < 12 && await C.evaluate(() => !document.getElementById("s-lt").classList.contains("hidden")); i++) { await waitFor(C, () => document.querySelector("#lt-opts button:not([disabled])")); await C.click("#lt-opts button"); await sleep(420); }
    ok("cand: journey finished", await waitFor(C, () => document.getElementById("ok-title").textContent === "Parcours terminé"));

    /* ---------- recruiter: evaluation done, API, webhooks */
    await A.click('.side a[data-tab="cands"]');
    await waitFor(A, () => /\d/.test(document.querySelector("#tbody .gbar b")?.textContent || "") && !document.getElementById("tbody").textContent.includes("partiel"), 20000);
    const uiScore = Number(await A.$eval("#tbody .gbar b", e => e.textContent));
    const list = await apiGet("/api/v1/candidates?status=termine", KEY);
    ok("api: list with bearer key", list.s === 200 && list.j.count === 1, JSON.stringify(list.j)?.slice(0, 200));
    const cand = list.j?.data?.[0] || {};
    ok("api: same global score as the recruiter screen (" + uiScore + ")", cand.score?.global === uiScore, cand.score?.global);
    ok("api: chosen subjects exposed", JSON.stringify(cand.subjects) === '["IA01"]', JSON.stringify(cand.subjects));
    ok("api: recommendation + evaluation + identity", !!cand.recommendation?.label && !!cand.evaluation?.criteria?.length && cand.identity_check?.status === "photos_to_compare" && cand.identity_check.photos === 2, JSON.stringify(cand.identity_check));
    const one = await apiGet("/api/v1/candidates/" + cand.id + "?include=transcript", KEY);
    ok("api: detail with transcript", one.s === 200 && one.j.data.transcript.length > 10);
    ok("api: refused without key", (await apiGet("/api/v1/candidates")).s === 401);
    ok("api: refused with a wrong key", (await apiGet("/api/v1/candidates", "mk_" + "0".repeat(40))).s === 401);
    ok("api: recruiter cookie alone does not open the API", (await A.evaluate(() => fetch("/api/v1/candidates").then(r => r.status))) === 401);
    ok("api: candidate cannot call admin routes", (await C.evaluate(() => fetch("/api/admin/keys").then(r => r.status))) === 401);
    await sleep(500);
    const evNames = hooks.map(h => h.h["x-matine-event"]);
    ok("webhook: candidate.completed + candidate.evaluated, all signed", evNames.includes("candidate.completed") && evNames.includes("candidate.evaluated") && hooks.every(verify), evNames.join(","));
    ok("webhook: payload carries the scored candidate", JSON.parse(hooks.find(h => h.h["x-matine-event"] === "candidate.evaluated")?.body || "{}").data?.score?.global === uiScore);

    /* ---------- sheet: identity photos, appointment, PDF */
    for (let k = 0; k < 4; k++) { try { await A.click("#tbody tr"); break; } catch { await sleep(300); } }
    await waitFor(A, () => /Vérification d’identité/.test(document.getElementById("tab-sheet").textContent));
    // identity photos are hidden until the score is validated (v3): opened here on purpose, the opening is journaled
    A.once("dialog", d => d.accept());
    await A.evaluate(() => document.getElementById("b-photo-reveal")?.click());
    await A.evaluate(() => document.querySelector("#tab-sheet .photos")?.scrollIntoView());
    const photoOk = await waitFor(A, () => { const im = [...document.querySelectorAll("#tab-sheet .photos img")]; return im.length === 2 && im.every(i => i.complete && i.naturalWidth > 0); });
    const photoDiag = await A.evaluate(async () => { const im = [...document.querySelectorAll("#tab-sheet .photos img")]; return JSON.stringify(await Promise.all(im.map(async i => ({ src: i.getAttribute("src"), w: i.naturalWidth, status: (await fetch(i.src)).status, type: (await fetch(i.src)).headers.get("content-type") })))); });
    ok("sheet: two identity photos displayed", photoOk, photoDiag);
    await A.evaluate(() => { const f = d => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16); document.getElementById("rdv-s0").value = f(new Date(Date.now() + 3 * 864e5)); document.getElementById("rdv-s1").value = f(new Date(Date.now() + 4 * 864e5)); document.getElementById("rdv-lieu").value = "https://meet.example/matine"; });
    await clickText(A, "#tab-sheet button", "Proposer les créneaux");
    ok("rdv: slots proposed, link to send shown", await waitFor(A, () => /En attente du choix du candidat/.test(document.getElementById("tab-sheet").textContent) && document.querySelector("#tab-sheet .linkbox")));
    ok("rdv: decision set to « Entretien manager planifié »", await waitFor(A, () => document.getElementById("dec-sel").value === "Entretien manager planifié"));

    await C.goto(BASE + "#c-" + campId); await C.reload();
    ok("cand: appointment screen with 2 slots", await waitFor(C, () => !document.getElementById("s-rdv").classList.contains("hidden") && document.querySelectorAll("#rdv-body .slots button").length === 2));
    const me = await C.evaluate(() => fetch("/api/me").then(r => r.json()));
    const tamper = await C.evaluate(async (args) => { const d = await (await claude.use("db")).doc("dossiers/" + args.uid + "/c/" + args.campId).get(); const r = d.data().rdv; return fetch("/api/db", { method: "POST", headers: { "content-type": "application/json", "x-mc": "1" }, body: JSON.stringify({ op: "update", path: "dossiers/" + args.uid + "/c/" + args.campId, data: { rdv: { ...r, choisi: "2030-01-01T09:00:00.000Z", statut: "confirme" } } }) }).then(x => x.status); }, { uid: me.id, campId });
    ok("rdv: candidate cannot confirm a slot that was not proposed", tamper === 400, tamper);
    await C.click("#rdv-body .slots button"); await clickText(C, "#rdv-body button", "Confirmer ce créneau");
    ok("cand: appointment confirmed + calendar button", await waitFor(C, () => /confirmé/.test(document.getElementById("rdv-intro").textContent) && [...document.querySelectorAll("#rdv-body button")].some(b => b.textContent.includes(".ics"))));
    ok("admin: sees the confirmation", await waitFor(A, () => /Confirmé par le candidat/.test(document.getElementById("tab-sheet").textContent), 12000));
    await sleep(500);
    ok("webhook: interview.scheduled + candidate.decision", hooks.some(h => h.h["x-matine-event"] === "interview.scheduled") && hooks.some(h => h.h["x-matine-event"] === "candidate.decision"));

    await A.evaluate(() => { window.print = () => { window.__printed = document.getElementById("print-report").textContent; }; });
    await clickText(A, "#tab-sheet button", "Rapport PDF");
    const printed = await A.evaluate(() => window.__printed || "");
    ok("pdf: report built (name, score, criteria, appointment)", printed.includes("Sarra TRABELSI") && printed.includes("/ 100") && printed.includes("Critères d’entretien") && printed.includes("Confirmé"), printed.slice(0, 120));

    /* ---------- API writes the decision back */
    const patch = await fetch("http://localhost:3112/api/v1/candidates/" + cand.id + "/decision", { method: "PATCH", headers: { authorization: "Bearer " + KEY, "content-type": "application/json" }, body: JSON.stringify({ status: "Embauché", comment: "Offre acceptée (ATS)" }) }).then(r => r.json());
    ok("api: decision updated from the ATS", patch.data?.decision?.status === "Embauché");
    ok("admin: sees the ATS decision live", await waitFor(A, () => document.getElementById("dec-sel")?.value === "Embauché", 8000));
    const bad = await fetch("http://localhost:3112/api/v1/candidates/" + cand.id + "/decision", { method: "PATCH", headers: { authorization: "Bearer " + KEY, "content-type": "application/json" }, body: JSON.stringify({ status: "Viré" }) });
    ok("api: unknown decision refused", bad.status === 400);

    /* ---------- ATS CSV export */
    // capture the file the page hands to the browser (download link click) instead of relying on the download folder
    await A.evaluate(() => { const orig = HTMLAnchorElement.prototype.click; HTMLAnchorElement.prototype.click = function () { if (this.download && this.href.startsWith("blob:")) { window.__dl = { name: this.download }; fetch(this.href).then(r => r.text()).then(t => { window.__dl.text = t; }); return; } return orig.call(this); }; });
    await A.click('.side a[data-tab="cands"]'); await A.click("#b-export-csv");
    await waitFor(A, () => window.__dl?.text, 3000);
    const csv = await A.evaluate(() => window.__dl?.text || "");
    const lines = csv.replace(/^\ufeff/, "").split("\r\n");
    ok("csv: standard header + 1 row", lines[0].startsWith("external_id,first_name,last_name,email") && lines.length === 2, lines[0]);
    ok("csv: formula injection neutralised", lines[1]?.includes(`"'=HYPERLINK(""http://x"")"`), lines[1]);
    ok("csv: score, decision and appointment exported", lines[1]?.includes(String(uiScore)) && lines[1].includes("Embauché") && /20\d\d-\d\d-\d\dT/.test(lines[1]));

    /* ---------- bias audit on seeded dossiers */
    await A.evaluate(async (campId) => {
      const db = await claude.use("db"); const now = new Date().toISOString();
      const crit = (n) => ["francais","anglais","communication","analytique","synthese","raisonnement","motivation","parcours","specialite"].map(id => ({ id, note: n, justification: "x", exemple: "" }));
      for (let i = 0; i < 12; i++) {
        const uid = "seed" + i, oral = i < 6, key = uid + "__" + campId;
        const tr = [0, 1, 2, 3].flatMap(k => [{ who: "ai", text: "Q" + k, part: 1 }, { who: "cand", text: "R" + k, part: 1, typed: !oral, words: 3, durMs: 0, langue: "fr" }]);
        await db.doc("dossiers/" + uid + "/c/" + campId).set({ uid, campagneId: campId, campagne: "Stage Conseil 2027", statut: "termine", prenom: "Test" + i, nom: oral ? "Oral" : "Ecrit", ecole: "ENIT", niveau: "bac5", specialite: "strategie", consentement: { video: false, photo: false }, questionnaire: { reponses: { duree: "4 à 6 mois", dispo: "2027-02-01", fr: "C1", en: "C1", mob: "Oui", xp: "Oui, plusieurs" } }, logique: { score: oral ? 85 : 50, bonnes: 9, total: 12, reponses: [{ id: "S1", correct: true }] }, transcript: tr, integrite: { reponsesEcrites: oral ? 0 : 4 }, termineAt: now, createdAt: now });
        await db.doc("dossiers/" + uid).set({ etats: { [campId]: "termine" }, maj: now });
        await db.doc("evaluations/" + key).set({ cv: { adequation: oral ? 88 : 55, formation_experience: oral ? 85 : 50, score10: 8 }, eval: { criteres: crit(oral ? 4 : 2), entretienScore: oral ? 85 : 45, synthese: "", forts: [], vigilance: [], lacunes: [], questions_manager: [], at: now } });
      }
    }, campId);
    await A.click('.side a[data-tab="audit"]');
    ok("audit: tables rendered for 13 dossiers", await waitFor(A, () => /13 dossiers complets/.test(document.getElementById("audit").textContent) && document.querySelectorAll("#audit table").length >= 7, 15000), await A.$eval("#audit", e => e.textContent.slice(0, 160)));
    ok("audit: written-answer gap flagged (4/5 rule)", await A.evaluate(() => /Mode de réponse : Surtout à l’écrit/.test(document.getElementById("audit").textContent)));
    await clickText(A, "#audit button", "Mesurer la stabilité (5 dossiers)");
    ok("audit: AI stability measured", await waitFor(A, () => /Écart moyen .* points sur 5 dossiers/.test(document.getElementById("audit").textContent), 20000));
    await A.click("#b-au-save");
    ok("audit: saved in history", await waitFor(A, () => [...document.querySelectorAll("#audit table")].at(-1)?.textContent.includes("Toutes les campagnes"), 8000), await A.$eval("#audit", e => e.textContent.slice(-200)));
    await A.click("#b-au-print"); ok("audit: printable", (await A.evaluate(() => window.__printed || "")).includes("Audit de biais"));

    /* ---------- key revocation */
    await A.click('.side a[data-tab="integ"]'); await waitFor(A, () => [...document.querySelectorAll("#integ button")].some(b => b.textContent === "Révoquer"));
    await clickText(A, "#integ button", "Révoquer"); await clickText(A, "#integ button", "Confirmer la révocation"); await sleep(400);
    ok("api: revoked key refused", (await apiGet("/api/v1/candidates", KEY)).s === 401);
    ok("webhook log visible in the tab", await A.evaluate(() => /Livré/.test(document.getElementById("integ").textContent)));
    ok("no JS errors in pages", errors.length === 0, errors.join(" | "));
  } catch (e) { results.push("CRASH " + (e.stack || e)); }
  console.log(results.join("\n"));
  console.log("\n" + results.filter(r => r.startsWith("PASS")).length + "/" + results.length + " passed");
  if (results.some(r => !r.startsWith("PASS"))) console.log("\n--- server log ---\n" + srvLog.slice(-2000));
  await browser.close(); srv.kill(); api.kill(); recv.close();
})();
