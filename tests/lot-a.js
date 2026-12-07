// Lot A: shorter journey. 6-question reasoning test (balanced draw, settings per campaign) and the interview time
// limit enforced by the SERVER (simulated clock): countdown, warnings, resume without reset, late answers refused,
// clean closing "temps écoulé", reason shown on the recruiter sheet.
const puppeteer = require("puppeteer-core");
const { spawn } = require("child_process");
const fs = require("fs"), path = require("path");
const APP_DIR = process.argv[2] || path.join(__dirname, ".."), HERE = __dirname, DATA = path.join(HERE, "lot-a-data");
const PORT = 3119, BASE = `http://localhost:${PORT}/`, PW = "MotDePasseTest-2026-long";
const results = []; const ok = (n, c, x) => results.push((c ? "PASS " : "FAIL ") + n + (!c && x !== undefined ? "  → " + String(x).slice(0, 800) : ""));
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const MIN = 60000;
(async () => {
  fs.rmSync(DATA, { recursive: true, force: true });
  let log = "";
  const srv = spawn(process.execPath, [path.join(APP_DIR, "server.js")], { cwd: APP_DIR, env: { ...process.env, PORT: String(PORT), ADMIN_USER: "recruteur", ADMIN_PASSWORD: PW, ANTHROPIC_API_KEY: "", DATA_DIR: DATA, COOKIE_SECURE: "false", TEST_CLOCK: "1", INTERVIEW_GRACE_SEC: "30" } });
  srv.stdout.on("data", d => log += d); srv.stderr.on("data", d => log += d);
  await sleep(1500);
  const clock = (offsetMs) => fetch(BASE + "api/test/clock", { method: "POST", headers: { "content-type": "application/json", "x-mc": "1" }, body: JSON.stringify({ offsetMs }) });
  const browser = await puppeteer.launch({ executablePath: "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe", headless: "new", args: ["--no-sandbox", "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"] });
  const errors = [];
  const newPage = async (ctx) => { const p = await ctx.newPage(); p.on("pageerror", e => errors.push(e.message)); p.on("dialog", d => d.accept()); await p.evaluateOnNewDocument(fs.readFileSync(path.join(HERE, "fakespeech.js"), "utf8")); await p.evaluateOnNewDocument(() => { window.__MC_TEST = true; }); return p; };
  const waitFor = async (page, fn, ms = 6000, arg) => { const t = Date.now(); while (Date.now() - t < ms) { if (await page.evaluate(fn, arg).catch(() => false)) return true; await sleep(50); } return false; };
  const visible = (page, sel) => page.$eval(sel, e => !e.classList.contains("hidden") && e.offsetParent !== null).catch(() => false);
  try {
    /* ---------- recruiter: settings in the campaign form, answer key */
    const A = await newPage(await browser.createBrowserContext());
    await A.goto(BASE + "recruteur#admin"); await waitFor(A, () => !document.getElementById("adm-login").classList.contains("hidden"));
    await A.type("#adm-user", "recruteur"); await A.type("#adm-pw", PW); await A.click("#adm-login button");
    await waitFor(A, () => !document.getElementById("adm").classList.contains("hidden"));
    await A.click('.side a[data-tab="camps"]'); await sleep(300);
    await A.evaluate(() => [...document.querySelectorAll("#tab-camps button")].find(b => /Nouvelle campagne/.test(b.textContent))?.click());
    ok("campaign form: test of 6 questions, 75 s, interview 20 min by default", await waitFor(A, () => document.getElementById("ce-nq")?.value === "6" && document.getElementById("ce-sq")?.value === "75" && document.getElementById("ce-dm")?.value === "20"),
      await A.evaluate(() => ["ce-nq", "ce-sq", "ce-dm"].map(i => document.getElementById(i)?.value).join(",")));
    const campId = await A.evaluate(async () => {
      const db = await claude.use("db");
      const cles = {}; __mc.LOGIC.forEach(q => cles[q.id] = 0); await db.doc("config/logique").set({ cles });
      return (await db.collection("campagnes").add({ titre: "Stage court", specialites: ["strategie"], active: true, visibilite: "publique", modeEntretien: "ecrit", createdAt: new Date().toISOString() })).id;
    });

    /* ---------- candidate: up to the interview */
    const C = await newPage(await browser.createBrowserContext());
    await C.goto(BASE + "#c-" + campId); await waitFor(C, () => !document.getElementById("s-welcome").classList.contains("hidden"));
    await C.click("#k-data"); await C.click("#k-keep"); await C.click("#b-begin");
    await waitFor(C, () => !document.getElementById("s-apply").classList.contains("hidden"));
    await C.type("#a-prenom", "Amel"); await C.type("#a-nom", "Test"); await C.type("#a-mail", "amel@example.com"); await C.select("#a-sujet0", "STRAT01");
    await C.click("#b-paste"); await C.type("#a-cvtext", "Étudiante en master stratégie. Stage de 4 mois en conseil. Excel, PowerPoint, études de marché. Français et anglais courants.");
    await C.click("#b-apply"); await waitFor(C, () => document.getElementById("ok-title").textContent === "Candidature reçue"); await C.click("#b-next");
    await waitFor(C, () => !document.getElementById("s-quest").classList.contains("hidden"));
    await C.$$eval("#quest .q-block", bs => bs.forEach(b => { const c = b.querySelector(".choices button"); if (c) c.click(); }));
    await C.$eval('#quest input[type="date"]', e => { e.value = "2027-02-01"; e.dispatchEvent(new Event("change")); });
    await C.click("#b-quest"); await waitFor(C, () => document.getElementById("ok-title").textContent === "Présélection terminée");
    ok("journey announces the interview limit", /20 minutes au maximum/.test(await C.$eval("#s-ok", e => e.textContent)));
    await C.click("#b-next");
    ok("interview intro states the limit", await waitFor(C, () => /20 minutes au maximum/.test(document.getElementById("iv-duree").textContent)));
    await C.click("#b-iv");
    await waitFor(C, () => /présentez-vous/.test(document.getElementById("subtitle").textContent), 5000);
    ok("countdown starts near 20:00", await waitFor(C, () => /^(20:00|19:[45]\d)$/.test(document.getElementById("timer").textContent)), await C.$eval("#timer", e => e.textContent));
    const ids = await C.evaluate(() => ({ uid: __mc.UID, camp: __mc.J.campId }));
    const P = `dossiers/${ids.uid}/c/${ids.camp}`;
    const getDoc = () => C.evaluate(async (p) => (await (await claude.use("db")).doc(p).get()).data(), P);
    const answer = async (t) => {
      await waitFor(C, () => { const b = document.getElementById("b-send"); return !b.disabled && b.offsetParent !== null; }, 8000);
      const before = await C.$eval("#subtitle", e => e.textContent);
      await C.evaluate((x) => { document.getElementById("typed").value = x; }, t); await C.click("#b-send");
      await waitFor(C, (b) => document.getElementById("subtitle").textContent !== b, 5000, before);
    };
    await answer("Je suis étudiante en stratégie, passionnée par le conseil et les études de marché.");
    await answer("J’ai choisi la stratégie pour comprendre comment les entreprises prennent leurs décisions.");
    await sleep(600);
    let D = await getDoc();
    const S0 = D.ivServeur;
    ok("server stamped the interview start (20 min window)", S0 && S0.maxMin === 20 && S0.fin - S0.debut === 20 * MIN, JSON.stringify(S0));
    ok("answers are saved during the interview", (D.iv?.log || []).filter(m => m.who === "cand").length === 2, JSON.stringify(D.iv?.log?.length));

    /* the candidate cannot move the clock */
    await C.evaluate(async (p) => { await (await claude.use("db")).doc(p).update({ ivServeur: { debut: Date.now() + 3600000, fin: Date.now() + 7200000, maxMin: 999 } }); }, P);
    D = await getDoc();
    ok("candidate cannot change the server clock", JSON.stringify(D.ivServeur) === JSON.stringify(S0), JSON.stringify(D.ivServeur));
    const again = await C.evaluate(async (c) => (await fetch("/api/iv/start", { method: "POST", headers: { "content-type": "application/json", "x-mc": "1" }, body: JSON.stringify({ camp: c }) })).json(), ids.camp);
    ok("starting again returns the same window (no reset)", again.debut === S0.debut && again.fin === S0.fin, JSON.stringify(again));

    /* resume after a cut, 16 min later: the countdown continues (4 min left) and the 5-minute warning shows */
    await clock(16 * MIN);
    await C.reload(); await waitFor(C, () => !document.getElementById("s-iv-intro").classList.contains("hidden"), 8000);
    ok("resume button offered", /Reprendre/.test(await C.$eval("#b-iv", e => e.textContent)));
    await C.click("#b-iv");
    ok("countdown resumed, not reset (about 4 min left)", await waitFor(C, () => /^(4:00|3:[45]\d)$/.test(document.getElementById("timer").textContent)), await C.$eval("#timer", e => e.textContent));
    ok("5-minute warning shown", await waitFor(C, () => /5 minutes/.test(document.getElementById("iv-time").textContent) && !document.getElementById("iv-time").classList.contains("hidden")));
    ok("no follow-up question when little time is left", await C.evaluate(() => !(__mc.ivLeft() / 1000 > __mc.cfg("relanceMinRestantSec"))));
    await answer("Mon projet le plus marquant est une étude de marché pour une PME tunisienne.");
    await sleep(500);
    const nBefore = ((await getDoc()).iv?.log || []).filter(m => m.who === "cand").length;

    /* 21 min after the start (limit + grace passed): the server refuses a late answer sent directly */
    await clock(21 * MIN);
    const late = await C.evaluate(async (p) => {
      const db = await claude.use("db"); const d = (await db.doc(p).get()).data();
      const log = [...d.iv.log, { who: "cand", text: "Réponse envoyée après la limite", part: 1 }];
      await db.doc(p).update({ iv: { ...d.iv, log } });
      return (await db.doc(p).get()).data();
    }, P);
    const nAfter = (late.iv?.log || []).filter(m => m.who === "cand").length;
    ok("server refuses an answer after the limit", nAfter === nBefore && !late.iv.log.some(m => /après la limite/.test(m.text)), nBefore + " → " + nAfter);
    ok("refusal counted by the server", late.ivServeur?.reponsesRefusees === 1, JSON.stringify(late.ivServeur));
    const rewrite = await C.evaluate(async (p) => {
      const db = await claude.use("db"); const d = (await db.doc(p).get()).data();
      const log = d.iv.log.map(m => m.who === "cand" ? { ...m, text: "Réponse réécrite après coup" } : m);
      await db.doc(p).update({ iv: { ...d.iv, log } });
      return (await db.doc(p).get()).data();
    }, P);
    ok("stored answers cannot be rewritten after the limit", !rewrite.iv.log.some(m => /réécrite/.test(m.text)));

    /* the page notices the limit: clean closing, answers kept */
    await C.reload(); await waitFor(C, () => !document.getElementById("s-iv-intro").classList.contains("hidden"), 8000);
    await C.click("#b-iv");
    ok("closing screen 'temps écoulé'", await waitFor(C, () => document.getElementById("ok-title").textContent === "Temps écoulé, merci !", 10000), await C.$eval("#ok-title", e => e.textContent));
    D = await getDoc();
    ok("dossier: interview closed for time, status 'entretien'", D.statut === "entretien" && D.entretienFinMotif === "temps_ecoule" && D.iv === null, D.statut + " / " + D.entretienFinMotif);
    ok("dossier: answers given in time are kept", (D.transcript || []).filter(m => m.who === "cand").length === nBefore, JSON.stringify((D.transcript || []).length));
    ok("closing message in the transcript", (D.transcript || []).some(m => m.kind === "fin" && m.motif === "temps_ecoule"));

    /* ---------- reasoning test: 6 questions, balanced */
    ok("test announced: 6 questions, 8 minutes", /6 questions/.test(await C.$eval("#ok-sub", e => e.textContent).catch(() => "")) || /6 questions/.test(await C.$eval("#s-ok", e => e.textContent)));
    await C.click("#b-next"); await waitFor(C, () => !document.getElementById("s-lt-intro").classList.contains("hidden"));
    ok("test rules: 6 questions, 75 s, 8 minutes max", /^6 questions.*75 secondes.*8 minutes/.test(await C.$eval("#lt-rules", e => e.textContent)), await C.$eval("#lt-rules", e => e.textContent));
    await C.click("#b-lt"); await C.waitForFunction(() => !document.getElementById("s-lt").classList.contains("hidden") || /Parcours terminé|indisponible/.test(document.getElementById("ok-title")?.textContent || ""), { timeout: 10000 }).catch(() => {});
    ok("question counter shows / 6", await waitFor(C, () => /1 \/ 6/.test(document.getElementById("lt-num").textContent)));
    const items = await C.evaluate(() => __mc.LT.items.map(x => x.cat + x.lvl));
    ok("6 questions covering the 4 categories", items.length === 6 && new Set(items.map(x => x[0])).size === 4, items.join(","));
    for (let i = 0; i < 12 && await C.evaluate(() => !document.getElementById("s-lt").classList.contains("hidden")); i++) { await waitFor(C, () => document.querySelector("#lt-opts button:not([disabled])")); await C.click("#lt-opts button"); await sleep(420); }
    ok("journey finished", await waitFor(C, () => document.getElementById("ok-title").textContent === "Parcours terminé", 10000));
    D = await getDoc();
    ok("dossier: 6 answers recorded", D.logique?.total === 6 && D.logique.reponses.length === 6, JSON.stringify(D.logique?.total));

    /* the draw stays balanced for other settings (here 9 questions, advanced level) */
    const draw = await C.evaluate(() => { const J = __mc.J, keep = J.camp; J.camp = { ...keep, nbQuestionsTest: 9, niveauTest: "avance" }; const r = __mc.pickItems().map(x => x.id + ":" + x.cat + x.lvl); J.camp = keep; return r; });
    const cats = {}; draw.forEach(x => { const c = x.split(":")[1][0]; cats[c] = (cats[c] || 0) + 1; });
    ok("9 advanced questions: distinct, 2 or 3 per category, two thirds level 2", draw.length === 9 && new Set(draw).size === 9 && Object.values(cats).every(n => n >= 2 && n <= 3) && draw.filter(x => x.endsWith("2")).length === 6, draw.join(","));
    ok("bounds: 30 questions asked → 12, 5 s → 30 s", await C.evaluate(() => __mc.cfg("nbQuestionsTest", { nbQuestionsTest: 30 }) === 12 && __mc.cfg("secParQuestion", { secParQuestion: 5 }) === 30));

    /* ---------- recruiter sheet */
    await A.click('.side a[data-tab="cands"]');
    await waitFor(A, () => document.querySelector("#tbody tr"), 8000);
    for (let k = 0; k < 4; k++) { try { await A.click("#tbody tr"); break; } catch { await sleep(300); } }
    ok("sheet: reason 'temps écoulé' with the refused answer", await waitFor(A, () => /Entretien terminé \(temps écoulé\).*1 réponse arrivée après la limite refusée/.test(document.getElementById("tab-sheet").textContent), 8000),
      await A.evaluate(() => document.getElementById("iv-motif")?.textContent || "(absent)"));
    ok("sheet: test shown as x/6 and score /100", await waitFor(A, () => /\d\/6 bonnes réponses · score \d+\/100/.test(document.getElementById("tab-sheet").textContent), 6000), await A.evaluate(() => (document.getElementById("tab-sheet").textContent.match(/.{0,40}bonnes réponses.{0,60}/) || ["?"])[0]));
    ok("no JS errors", errors.length === 0, errors.join(" | "));
  } catch (e) { results.push("CRASH " + (e.stack || e)); }
  console.log(results.join("\n")); console.log("\n" + results.filter(r => r.startsWith("PASS")).length + "/" + results.length + " passed");
  if (results.some(r => !r.startsWith("PASS"))) console.log("\n--- server log ---\n" + log.slice(-3000));
  await browser.close(); srv.kill();
})();
