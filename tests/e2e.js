// End-to-end test of the self-hosted app: real server.js + real SDK (pointed at a fake API) + real shim, in Chrome.
const puppeteer = require("puppeteer-core");
const { spawn } = require("child_process");
const fs = require("fs"), path = require("path"), os = require("os");
const APP_DIR = process.argv[2] || require("path").join(__dirname, "..");
const HERE = __dirname, DATA = fs.mkdtempSync(path.join(os.tmpdir(), "recrutement-e2e-"));
const BASE = "http://localhost:3111/";
const PW = "MotDePasseTest-2026";
const results = []; const ok = (n, c, x) => results.push((c ? "PASS " : "FAIL ") + n + (!c && x !== undefined ? "  → " + x : ""));
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

(async () => {
  const api = spawn(process.execPath, [path.join(HERE, "fakeapi.js")], { stdio: "ignore" });
  const srv = spawn(process.execPath, [path.join(APP_DIR, "server.js")], { cwd: APP_DIR, env: { ...process.env, PORT: "3111", ADMIN_PASSWORD: PW, ANTHROPIC_API_KEY: "sk-test", ANTHROPIC_BASE_URL: "http://127.0.0.1:4011", DATA_DIR: DATA, COOKIE_SECURE: "false" }, stdio: ["ignore", "pipe", "pipe"] });
  let srvLog = ""; srv.stdout.on("data", d => srvLog += d); srv.stderr.on("data", d => srvLog += d);
  await sleep(1500);
  const browser = await puppeteer.launch({ executablePath: "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe", headless: "new", args: ["--no-sandbox", "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"] });
  const errors = [];
  const newPage = async (ctx) => { const p = await ctx.newPage(); p.on("pageerror", e => errors.push(e.message)); await p.evaluateOnNewDocument(fs.readFileSync(path.join(HERE, "fakespeech.js"), "utf8")); return p; };
  const waitFor = async (page, fn, ms = 5000, arg) => { const t = Date.now(); while (Date.now() - t < ms) { if (await page.evaluate(fn, arg).catch(() => false)) return true; await sleep(40); } return false; };
  const sendReview = async (P) => { if (await waitFor(P, () => { const b = document.getElementById("b-send"); return !b.classList.contains("hidden") && /Envoyer ma réponse/.test(b.textContent) && !b.disabled; }, 800)) await P.click("#b-send"); };
  const visible = (page, sel) => page.$eval(sel, e => !e.classList.contains("hidden") && e.offsetParent !== null).catch(() => false);
  try {
    /* ---------------- recruiter: login + create a campaign */
    const adminCtx = await browser.createBrowserContext(); const A = await newPage(adminCtx);
    await A.goto(BASE + "recruteur#admin");
    ok("admin: login form shown", await waitFor(A, () => !document.getElementById("adm-login").classList.contains("hidden")));
    await A.type("#adm-user", "recruteur"); await A.type("#adm-pw", "mauvais-mot-de-passe"); await A.click("#adm-login button");
    ok("admin: wrong password refused", await waitFor(A, () => !document.getElementById("adm-login-err").classList.contains("hidden")));
    await A.$eval("#adm-pw", e => e.value = ""); await A.type("#adm-pw", PW); await A.click("#adm-login button");
    ok("admin: dashboard after login", await waitFor(A, () => !document.getElementById("adm").classList.contains("hidden")));
    await A.click('.side a[data-tab="camps"]'); await A.click("#b-newcamp");
    await A.type("#ce-t", "Stage Conseil 2027"); await A.select("#ce-me", "oral");
    await A.$$eval("#camp-edit button.btn", bs => bs.find(b => b.textContent === "Enregistrer").click());
    ok("admin: campaign created and listed", await waitFor(A, () => document.getElementById("camp-list").textContent.includes("Stage Conseil 2027")));
    const campId = await A.evaluate(async () => { const db = await claude.use("db"); return (await db.collection("campagnes").get()).docs[0].id; });
    const batch = await A.evaluate(async (id) => {
      const db = await claude.use("db"), docs = await db.getMany(["campagnes/" + id, "campagnes/dossier-inexistant"]);
      return { found:docs[0]?.exists && docs[0].data()?.titre === "Stage Conseil 2027", missing:docs[1]?.exists === false };
    }, campId);
    ok("admin: batched document reads return found and missing documents", batch.found && batch.missing, JSON.stringify(batch));

    /* ---------------- candidate: full journey in a separate browser profile */
    const candCtx = await browser.createBrowserContext(); const C = await newPage(candCtx);
    await C.goto(BASE + "#accueil");
    // PFE internships: no subject catalogue any more, « Stages PFE » and « Postuler à un stage PFE » go to the offer on mymatine.com
    // 4.9.0: no PFE Book and no « Stages PFE » entry; internships are offers like the others in « Toutes les offres »
    ok("home: no PFE entry, « Découvrir les offres » leads to the offers of the home page", await waitFor(C, () => !document.querySelector("a[data-stage]") && !document.querySelector('a[href="#postuler"],a[href="#stages-pfe"]') && document.getElementById("cta-offres")?.getAttribute("href") === "#offres"));
    await C.setViewport({ width: 1280, height: 900 });
    // the platform form is still reachable by a campaign's direct link (legacy); a subject pre-chosen earlier is kept
    await C.evaluate(() => sessionStorage.setItem("mc_sujet", "FIN02"));
    await C.goto(BASE + "#c-" + campId);
    ok("cand: welcome screen", await waitFor(C, () => !document.getElementById("s-welcome").classList.contains("hidden")));
    ok("cand: greeted by Lina with the new avatar", await C.evaluate(() => document.getElementById("s-welcome").textContent.includes("Bonjour, je suis Lina") && document.querySelector("#av-w img").src.startsWith("data:image/svg+xml") && document.querySelector("#av-w img").naturalWidth > 0));
    await C.screenshot({ path: require("path").join(__dirname, "welcome.png") });
    await C.click("#k-data"); await C.click("#k-keep"); await C.click("#b-begin");
    ok("cand: application form", await waitFor(C, () => !document.getElementById("s-apply").classList.contains("hidden")));
    ok("pfe: chosen subject pre-filled as 1st choice + specialty suggested", await C.evaluate(() => document.getElementById("a-sujet0").value === "FIN02" && document.getElementById("a-spec").value === "finance"));
    await C.select("#a-sujet1", "STRAT01");
    await C.type("#a-prenom", "Lina"); await C.type("#a-nom", "Ben Salah"); await C.type("#a-mail", "lina@example.com"); await C.type("#a-ecole", "ENIT");
    await C.click("#b-paste"); await C.type("#a-cvtext", "Élève ingénieure en génie industriel. Stage de 3 mois en analyse de données chez un industriel. Excel, Python, Power BI. Français et anglais courants.");
    await C.click("#b-apply");
    ok("cand: application received", await waitFor(C, () => document.getElementById("ok-title").textContent === "Candidature reçue"));
    await C.click("#b-next");
    await waitFor(C, () => !document.getElementById("s-quest").classList.contains("hidden"));
    await C.$$eval("#quest .q-block", bs => bs.forEach(b => { const c = b.querySelector(".choices button"); if (c) c.click(); }));
    await C.$eval('#quest input[type="date"]', e => { e.value = "2027-02-01"; e.dispatchEvent(new Event("change")); });
    await C.click("#b-quest");
    ok("cand: questionnaire done", await waitFor(C, () => document.getElementById("ok-title").textContent === "Présélection terminée"));
    await C.click("#b-next");
    ok("cand: interview intro", await waitFor(C, () => !document.getElementById("s-iv-intro").classList.contains("hidden")));
    ok("cand: browser voice detected", (await C.$eval("#chk-voice", e => e.textContent)) === "À tester");
    await C.click("#b-testvoice");
    ok("cand: voice test OK", await waitFor(C, () => document.getElementById("chk-voice").textContent === "OK"));
    ok("cand: best fr voice picked", await C.evaluate(() => __spoken.at(-1).voice === "Microsoft Denise Online (Natural)"));
    await C.click("#b-testmic"); await sleep(60); await C.evaluate(() => __srSay("Bonjour Matine")); await C.click("#b-testmic");
    ok("cand: mic test OK", await waitFor(C, () => document.getElementById("chk-mic").textContent === "OK"));

    await C.click("#b-iv");
    ok("cand: first question from Claude (via server)", await waitFor(C, () => document.getElementById("subtitle").textContent.startsWith("Q: Pour commencer")));
    // answer every question by voice; on the 2nd answer the engine stops on its own mid-answer (silence) and must restart transparently
    let n = 0;
    while (n < 30 && !(await visible(C, "#s-ok"))) {
      await waitFor(C, () => !document.getElementById("b-answer").disabled && !document.getElementById("b-answer").classList.contains("hidden"));
      if (await visible(C, "#s-ok")) break;
      const before = await C.$eval("#subtitle", e => e.textContent);
      await C.click("#b-answer"); await waitFor(C, () => document.getElementById("b-answer").textContent.includes("terminé"));
      await C.evaluate((i) => __srSay("Réponse numéro " + i + " avec quelques mots."), n);
      if (n === 1) {
        await C.evaluate(() => __srEngineEnd()); await sleep(250);
        ok("shim: recognition restarted after engine stop", await C.evaluate(() => window.__srInstances >= 4 && document.getElementById("b-answer").textContent.includes("terminé")));
        await C.evaluate(() => __srSay("suite après la pause."));
      }
      await C.click("#b-answer"); await sendReview(C);
      await waitFor(C, (b) => document.getElementById("subtitle").textContent !== b || !document.getElementById("s-ok").classList.contains("hidden"), 5000, before);
      n++;
    }
    ok("cand: interview completed (" + n + " answers)", await visible(C, "#s-ok") && n >= 14, n);
    ok("cand: English part dictated in en-US", await C.evaluate(() => (window.__srLangs || []).includes("en-US")));
    ok("cand: English questions spoken in en-US", await C.evaluate(() => __spoken.some(s => s.lang === "en-US" && /introduce yourself/.test(s.text))));
    await C.click("#b-next"); await waitFor(C, () => !document.getElementById("s-lt-intro").classList.contains("hidden"));
    await C.click("#b-lt"); await C.waitForFunction(() => !document.getElementById("s-lt").classList.contains("hidden") || /Parcours terminé|indisponible/.test(document.getElementById("ok-title")?.textContent || ""), { timeout: 10000 }).catch(() => {});
    for (let i = 0; i < 12 && await C.evaluate(() => !document.getElementById("s-lt").classList.contains("hidden")); i++) { await waitFor(C, () => !document.getElementById("s-lt").classList.contains("hidden") && document.querySelector("#lt-opts button:not([disabled])")); await C.click("#lt-opts button"); await sleep(420); }
    ok("cand: journey finished", await waitFor(C, () => document.getElementById("ok-title").textContent === "Parcours terminé"));

    /* ---------------- access rules, seen from the candidate */
    const sec = await C.evaluate(async () => {
      const post = (u, b) => fetch(u, { method: "POST", headers: { "content-type": "application/json", "x-mc": "1" }, body: JSON.stringify(b) }).then(async r => ({ s: r.status, j: await r.json().catch(() => null) }));
      return {
        key: await post("/api/db", { op: "get", path: "config/logique" }),
        evals: await post("/api/db", { op: "list", path: "evaluations" }),
        dossiers: await post("/api/db", { op: "list", path: "dossiers" }),
        batch: await post("/api/db", { op: "getMany", paths: ["campagnes/" + "x"] }),
        writeCamp: await post("/api/db", { op: "set", path: "campagnes/pirate", data: { titre: "x" } }),
        writeOther: await post("/api/db", { op: "set", path: "dossiers/ffffffffffffffffffffffffffffffff/c/x", data: { a: 1 } }),
        freeAI: await post("/api/sample", { prompt: "Écris-moi un poème", json: false }),
        noHeader: await fetch("/api/db", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ op: "get", path: "campagnes/x" }) }).then(r => r.status),
        adminLeak: await fetch("/api/me").then(r => r.json()),
      };
    });
    ok("rules: candidate cannot read the answer key", sec.key.j?.exists === false, JSON.stringify(sec.key));
    ok("rules: candidate cannot list evaluations", sec.evals.s === 200 && sec.evals.j.docs.length === 0, JSON.stringify(sec.evals));
    ok("rules: candidate cannot use batched reads", sec.batch.s === 403);
    ok("rules: candidate lists only own index", sec.dossiers.j.docs.length === 1, JSON.stringify(sec.dossiers.j?.docs?.length));
    ok("rules: candidate cannot write campaigns", sec.writeCamp.s === 403);
    ok("rules: candidate cannot write another dossier", sec.writeOther.s === 403);
    ok("rules: candidate cannot use the AI freely", sec.freeAI.s === 403);
    ok("csrf: request without header refused", sec.noHeader === 403);
    ok("identity: candidate is not admin", sec.adminLeak.admin === false);

    /* ---------------- recruiter sees the scored, AI-evaluated dossier */
    await A.click('.side a[data-tab="cands"]');
    ok("admin: candidate appears", await waitFor(A, () => document.getElementById("tbody").textContent.includes("Lina"), 8000));
    ok("admin: AI evaluation done + global score", await waitFor(A, () => /\d/.test(document.querySelector("#tbody .gbar b")?.textContent || "") && !document.getElementById("tbody").textContent.includes("partiel"), 15000),
      await A.$eval("#tbody", e => e.textContent.slice(0, 200)));
    for (let k = 0; k < 4; k++) { try { await A.click("#tbody tr"); break; } catch { await sleep(300); } }
    ok("admin: sheet with recommendation", await waitFor(A, () => /Entretien manager recommandé|À examiner|Non prioritaire/.test(document.getElementById("tab-sheet").textContent)));
    ok("admin: ranked subjects on the sheet", await A.evaluate(() => /Sujets de PFE : 1\. #FIN 02 · Mesure d’impact/.test(document.getElementById("tab-sheet").textContent) && /2\. #STRAT 01/.test(document.getElementById("tab-sheet").textContent)));
    ok("logic test scored with server-side key", await A.evaluate(() => /\d+\/6 bonnes réponses · score \d+\/100/.test(document.getElementById("tab-sheet").textContent)));
    ok("admin: transcript available", await A.evaluate(() => document.getElementById("tab-sheet").textContent.includes("Réponse numéro 1 avec quelques mots. suite après la pause.")));

    /* ---------------- what reached the (fake) Claude API */
    const calls = await (await fetch("http://127.0.0.1:4011/__calls")).json();
    ok("api: model claude-opus-5-5 everywhere", calls.length > 0 && calls.every(c => c.model === "claude-opus-5-5"), JSON.stringify(calls[0]));
    ok("api: refusal fallback enabled", calls.every(c => c.fallbacks === "default" && /server-side-fallback-2026-07-01/.test(c.beta || "")), JSON.stringify(calls[0]));
    ok("api: interview turns use low effort", calls.filter(c => c.kind.startsWith("Tu es Lina")).length > 10 && calls.filter(c => c.kind.startsWith("Tu es Lina")).every(c => c.effort === "low"));
    ok("api: CV + evaluation done by recruiter side (medium effort)", calls.some(c => c.kind.startsWith("Tu analyses un CV") && c.effort === "medium") && calls.some(c => c.kind.startsWith("Tu évalues") && c.effort === "medium"));
    ok("no JS errors in pages", errors.length === 0, errors.join(" | "));
  } catch (e) { results.push("CRASH " + (e.stack || e)); }
  console.log(results.join("\n"));
  console.log("\n" + results.filter(r => r.startsWith("PASS")).length + "/" + results.length + " passed");
  if (results.some(r => !r.startsWith("PASS"))) console.log("\n--- server log ---\n" + srvLog.slice(-2000));
  await browser.close();
  const stop = async child => {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill();
      await new Promise(resolve => child.once("exit", resolve));
    }
  };
  await Promise.all([stop(srv), stop(api)]);
  fs.rmSync(DATA, { recursive: true, force: true });
})();
