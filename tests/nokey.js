// Real server WITHOUT an API key (the user's situation): the interview must run to the end in scripted mode.
const puppeteer = require("puppeteer-core");
const { spawn } = require("child_process");
const fs = require("fs"), path = require("path"), os = require("os");
const APP_DIR = process.argv[2] || require("path").join(__dirname, ".."), HERE = __dirname, DATA = fs.mkdtempSync(path.join(os.tmpdir(), "recrutement-nokey-"));
const BASE = "http://localhost:3113/", PW = "MotDePasseTest-2026";
const results = []; const ok = (n, c, x) => results.push((c ? "PASS " : "FAIL ") + n + (!c && x !== undefined ? "  → " + String(x).slice(0, 250) : ""));
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
(async () => {
  const srv = spawn(process.execPath, [path.join(APP_DIR, "server.js")], { cwd: APP_DIR, env: { ...process.env, PORT: "3113", ADMIN_USER: "recruteur", ADMIN_PASSWORD: PW, ANTHROPIC_API_KEY: "", DATA_DIR: DATA, COOKIE_SECURE: "false" }, stdio: ["ignore", "pipe", "pipe"] });
  let log = ""; srv.stdout.on("data", d => log += d); srv.stderr.on("data", d => log += d);
  await sleep(1500);
  const browser = await puppeteer.launch({ executablePath: "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe", headless: "new", args: ["--no-sandbox", "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"] });
  const errors = [];
  const newPage = async (ctx) => { const p = await ctx.newPage(); p.on("pageerror", e => errors.push(e.message)); p.on("dialog", d => d.accept()); await p.evaluateOnNewDocument(fs.readFileSync(path.join(HERE, "fakespeech.js"), "utf8")); return p; };
  const waitFor = async (page, fn, ms = 6000, arg) => { const t = Date.now(); while (Date.now() - t < ms) { if (await page.evaluate(fn, arg).catch(() => false)) return true; await sleep(50); } return false; };
  const sendReview = async (P) => { if (await waitFor(P, () => { const b = document.getElementById("b-send"); return !b.classList.contains("hidden") && /Envoyer ma réponse/.test(b.textContent) && !b.disabled; }, 800)) await P.click("#b-send"); };
  const visible = (page, sel) => page.$eval(sel, e => !e.classList.contains("hidden") && e.offsetParent !== null).catch(() => false);
  try {
    ok("server says AI not configured", /IA NON CONFIGURÉE/.test(log), log);
    ok("/api/ai-status → configured:false", (await (await fetch(BASE + "api/ai-status")).json()).configured === false);
    const A = await newPage(await browser.createBrowserContext());
    await A.goto(BASE + "recruteur#admin"); await waitFor(A, () => !document.getElementById("adm-login").classList.contains("hidden"));
    await A.type("#adm-user", "recruteur"); await A.type("#adm-pw", PW); await A.click("#adm-login button");
    await waitFor(A, () => !document.getElementById("adm").classList.contains("hidden"));
    const campId = await A.evaluate(async () => { const db = await claude.use("db"); const r = await db.collection("campagnes").add({ titre: "Stage Conseil 2027", specialites: ["strategie","finance","data","digital","marketing"], active: true, visibilite: "publique", createdAt: new Date().toISOString() }); return r.id; });
    ok("recruiter AI call → clear 'not_configured' code", (await A.evaluate(() => fetch("/api/sample", { method: "POST", headers: { "content-type": "application/json", "x-mc": "1" }, body: JSON.stringify({ prompt: "test", json: true }) }).then(r => r.json()))).error?.code === "not_configured");

    const C = await newPage(await browser.createBrowserContext());
    await C.goto(BASE + "#c-" + campId); await waitFor(C, () => !document.getElementById("s-welcome").classList.contains("hidden"));
    await C.click("#k-data"); await C.click("#b-begin");
    await waitFor(C, () => !document.getElementById("s-apply").classList.contains("hidden"));
    await C.type("#a-prenom", "Amine"); await C.type("#a-nom", "Test"); await C.type("#a-mail", "amine@example.com"); await C.select("#a-sujet0", "STRAT01");
    await C.click("#b-paste"); await C.type("#a-cvtext", "Étudiant en master stratégie. Stage de 4 mois en conseil. Excel, PowerPoint, études de marché. Français et anglais courants.");
    await C.click("#b-apply"); await waitFor(C, () => document.getElementById("ok-title").textContent === "Candidature reçue"); await C.click("#b-next");
    await waitFor(C, () => !document.getElementById("s-quest").classList.contains("hidden"));
    await C.$$eval("#quest .q-block", bs => bs.forEach(b => { const c = b.querySelector(".choices button"); if (c) c.click(); }));
    await C.$eval('#quest input[type="date"]', e => { e.value = "2027-02-01"; e.dispatchEvent(new Event("change")); });
    await C.click("#b-quest"); await waitFor(C, () => document.getElementById("ok-title").textContent === "Présélection terminée"); await C.click("#b-next");
    ok("intro shows 'Prêt' for the guided interview (no AI mentioned)", await waitFor(C, () => document.getElementById("chk-ai").textContent === "Prêt"));
    const t0 = Date.now(); await C.click("#b-iv");
    ok("first question asked by Lina without AI, without waiting", await waitFor(C, () => /^Bonjour, je suis Lina/.test(document.getElementById("subtitle").textContent) && /présentez-vous/.test(document.getElementById("subtitle").textContent), 5000), await C.$eval("#subtitle", e => e.textContent));
    ok("…in under 3 seconds", Date.now() - t0 < 3000, Date.now() - t0);
    let n = 0, questions = [];
    while (n < 45 && !(await visible(C, "#s-ok"))) {
      await waitFor(C, () => !document.getElementById("b-answer").disabled);
      if (await visible(C, "#s-ok")) break;
      const before = await C.$eval("#subtitle", e => e.textContent); questions.push(before);
      if (n === 5) await C.evaluate(() => { const r = document.createRange(); r.selectNodeContents(document.getElementById("subtitle")); const s = getSelection(); s.removeAllRanges(); s.addRange(r); document.dispatchEvent(new Event("copy")); s.removeAllRanges(); });
      if (n === 3) { // written answer with pasted text
        await C.click("#b-totext");
        await C.evaluate(() => { const t = document.getElementById("typed"), txt = "Texte venu d’ailleurs, collé dans la réponse écrite avec beaucoup de détails sur mon parcours et mes projets."; const dt = new DataTransfer(); dt.setData("text/plain", txt); t.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true })); t.value = txt; });
        await C.click("#b-send");
        await waitFor(C, (b) => document.getElementById("subtitle").textContent !== b, 5000, before);
        await C.click("#b-totext"); n++; continue;
      }
      await C.click("#b-answer"); await waitFor(C, () => document.getElementById("b-answer").textContent.includes("terminé"));
      const isRel = /développer|préciser|détailler|structureriez|develop a little|tell me more|in English\?/.test(before);
      const reply = n === 9 && /English/.test(questions.join(" ")) ? "Je suis étudiant en master et je travaille dans le conseil pour mes projets." // French in the English part
        : isRel ? "Réponse détaillée " + n + " : " + "lors de mon stage j’ai mené une analyse de marché complète avec des données réelles et présenté des recommandations chiffrées au client qui les a retenues ".repeat(1)
        : "Réponse " + n + ".";
      await C.evaluate((t) => __srSay(t), reply); await C.click("#b-answer"); await sendReview(C);
      await waitFor(C, (b) => document.getElementById("subtitle").textContent !== b || !document.getElementById("s-ok").classList.contains("hidden"), 5000, before); n++;
    }
    ok("interview completed in scripted mode (" + n + " turns)", await visible(C, "#s-ok") && n >= 13, n);
    ok("local follow-up after a short French answer", questions.some(q => /^(Pouvez-vous (développer|préciser|en dire)|Pourriez-vous illustrer)/.test(q)), questions.join(" || "));
    // follow-ups come in 2-3 variants drawn at random (banques/relances.json): any English one counts
    const RB = JSON.parse(fs.readFileSync(path.join(APP_DIR, "banques", "relances.json"), "utf8"));
    const enTexts = [...Object.entries(RB.textes).filter(([k]) => /_en$/.test(k)).flatMap(([, v]) => [].concat(v)), ...Object.entries(RB.questions).filter(([q]) => /^(Please|Describe|What|Why|Tell)/.test(q)).flatMap(([, e]) => [].concat(e.relance || [])), "This part of the interview is in English", "Could you develop", "Could you tell me more"];
    ok("local follow-up in English in the English part", questions.some(q => enTexts.some(t => q.startsWith(t.replace(/\{mots\}.*$/, "").trim()))), questions.join(" | ").slice(0, 400));
    // the same message read twice by the loop (slow machine) is one question, not two
    questions = questions.filter((q, i) => q !== questions[i - 1]);
    ok("no two follow-ups in a row", !questions.some((q, i) => i && /^(Pouvez-vous|Could you|This part)/.test(q) && /^(Pouvez-vous|Could you|This part)/.test(questions[i - 1])), questions.map((q, i) => i && /^(Pouvez-vous|Could you|This part)/.test(q) && /^(Pouvez-vous|Could you|This part)/.test(questions[i - 1]) ? (i - 1) + ":" + questions[i - 1].slice(0, 60) + " ⇒ " + i + ":" + q.slice(0, 60) : "").filter(Boolean).join(" || "));
    ok("English part asks a distinct question in English", questions.some(q => /^Let’s now continue in English\. How do you decide what to work on first/.test(q)));
    ok("case study of the specialty asked", questions.some(q => /Passons maintenant à un cas pratique\./.test(q)));
    ok("no error box during the whole interview", await C.$eval("#iv-err", e => e.classList.contains("hidden")));
    await C.click("#b-next"); await waitFor(C, () => !document.getElementById("s-lt-intro").classList.contains("hidden")); await C.click("#b-lt"); await C.waitForFunction(() => !document.getElementById("s-lt").classList.contains("hidden") || /Parcours terminé|indisponible/.test(document.getElementById("ok-title")?.textContent || ""), { timeout: 10000 }).catch(() => {});
    for (let i = 0; i < 12 && await C.evaluate(() => !document.getElementById("s-lt").classList.contains("hidden")); i++) { await waitFor(C, () => document.querySelector("#lt-opts button:not([disabled])")); await C.click("#lt-opts button"); await sleep(420); }
    ok("journey finished", await waitFor(C, () => document.getElementById("ok-title").textContent === "Parcours terminé", 10000));

    await A.click('.side a[data-tab="cands"]');
    await waitFor(A, () => document.getElementById("tbody").textContent.includes("Amine"), 10000);
    for (let k = 0; k < 4; k++) { try { await A.click("#tbody tr"); break; } catch { await sleep(300); } }
    ok("recruiter: scripted-mode signal on the sheet", await waitFor(A, () => /mode secours/.test(document.getElementById("tab-sheet").textContent), 8000));
    ok("recruiter: paste signal on the sheet", await waitFor(A, () => /Texte collé 1 fois dans les réponses écrites[^(]*\(\d+ caractères, 1 réponse concernée/.test(document.getElementById("tab-sheet").textContent), 8000), await A.$eval("#tab-sheet", e => e.textContent.match(/Signaux à examiner.{0,400}/)?.[0]));
    ok("recruiter: question-copy signal on the sheet", /Texte de la question copié 1 fois/.test(await A.$eval("#tab-sheet", e => e.textContent)));
    // since 4.10.3 the « Équité » point names what is counted; the administrator chose (10 December 2026) not to list the copies of the questions there
    ok("consent screen mentions the counters", /Seuls sont comptés les sorties d’onglet, les textes collés et une caméra masquée/.test(await C.$eval(".consent-points", e => e.textContent)));
    ok("recruiter: banner announces guided mode and the evaluation options", await waitFor(A, () => /relances préparées/.test(document.getElementById("adm-warn").textContent) && !/ANTHROPIC/.test(document.getElementById("adm-warn").textContent) && !document.getElementById("adm-warn").classList.contains("hidden"), 8000), await A.$eval("#adm-warn", e => e.textContent));
    // free evaluation through claude.ai copy-paste
    const mbtn = await A.evaluateHandle(() => [...document.querySelectorAll("#tab-sheet button")].find(b => b.textContent.includes("Évaluer via claude.ai")));
    ok("sheet offers the free claude.ai evaluation", !!(await mbtn.evaluate(b => !!b).catch(() => false)));
    await sleep(800); await A.evaluate(() => [...document.querySelectorAll("#tab-sheet button")].find(b => b.textContent.includes("Évaluer via claude.ai")).click());
    // v3 lot C: one step, the same instructions and anonymised dossier as the batch evaluation, evidence checked
    ok("one step: prompts/evaluation.md + anonymised dossier", await waitFor(A, () => /Évaluation du dossier/.test(document.querySelector("#manual-dlg h3")?.textContent || "") && /Consignes d'évaluation/.test(document.getElementById("manual-prompt").value) && /"grille"/.test(document.getElementById("manual-prompt").value)));
    const promptTxt = await A.$eval("#manual-prompt", e => e.value);
    ok("instruction anonymised (no first name, no e-mail)", !/Amine|@/.test(promptTxt.split("## Dossier à évaluer")[1] || "x@"), (promptTxt.split("## Dossier à évaluer")[1] || "").match(/Amine|@\S+/)?.[0]);
    const pasteSave = async (txt) => { await A.$eval("#manual-answer", (e, t) => { e.value = t; }, txt); await A.evaluate(() => [...document.querySelectorAll("#manual-dlg button")].find(b => b.textContent.includes("Enregistrer")).click()); };
    await pasteSave("pas du json");
    ok("unreadable answer → clear message", await waitFor(A, () => /illisible/.test(document.querySelector("#manual-dlg").textContent)));
    const dos = JSON.parse(promptTxt.split("## Dossier à évaluer")[1].split("```json\n")[1].split("\n```")[0]);
    const quote = dos.transcription.find(m => m.qui === "candidat" && m.texte.split(" ").length > 6).texte.split(" ").slice(0, 6).join(" ");
    ok("9 criteria in the dossier's grid", dos.grille.length === 9, dos.grille.length);
    const res = (q) => ({ score: 80, criteres: dos.grille.map((g, i) => ({ id: g.id, note: i ? 2 : 4, justification: "ok" })), preuves: dos.grille.map((g, i) => i ? { critere: g.id, citation: "non trouvé", source: "non_trouve" } : { critere: g.id, citation: q, source: "reponse" }),
      forts: ["clarté"], vigilance: ["anglais"], recommandation: "rev", analyse: "Bon profil.", cv: { adequation: 78, formation_experience: 70, resume: "Profil stratégie." } });
    await pasteSave(JSON.stringify(res("une phrase que le candidat n’a jamais dite")));
    ok("invented quote refused, nothing stored", await waitFor(A, () => /introuvable mot pour mot/.test(document.querySelector("#manual-dlg").textContent)), await A.$eval("#manual-dlg", e => e.textContent.slice(-300)));
    await pasteSave(JSON.stringify({ ...res(quote), recommandation: "np" }));
    ok("mandatory criterion without evidence → « rev » required", await waitFor(A, () => /doit être « rev »/.test(document.querySelector("#manual-dlg").textContent)));
    await pasteSave("Voici :\n```json\n" + JSON.stringify(res(quote)) + "\n```");
    ok("dialog closes after saving", await waitFor(A, () => !document.getElementById("manual-dlg"), 8000));
    const evs = async () => A.evaluate(async () => { const db = await claude.use("db"); const s = await db.collection("evaluations").get(); return s.docs.map(d => d.data()); });
    let stored = []; for (let k = 0; k < 20; k++) { stored = await evs(); if (stored.some(e => e.eval?.entretienScore === 80 && e.cv?.adequation === 78 && e.manuel)) break; await sleep(300); }
    ok("evaluation + CV analysis stored (score 80, adequation 78, evidence, « à valider »)", stored.some(e => e.eval?.entretienScore === 80 && e.cv?.adequation === 78 && e.manuel && e.eval.statutValidation === "a_valider" && e.eval.criteres[0].preuve?.source === "reponse"), JSON.stringify(stored).slice(0, 300));
    ok("sheet shows the evaluation", await waitFor(A, () => /Bon profil\./.test(document.getElementById("tab-sheet").textContent), 8000));
    ok("sheet: evidence per criterion, « non trouvée » for the others, mandatory tag", await waitFor(A, () => document.querySelectorAll("#tab-sheet button.preuve").length === 1 && /Preuve : non trouvée dans le dossier \(critère obligatoire/.test(document.getElementById("tab-sheet").textContent) && !!document.querySelector("#tab-sheet .crit-niv"), 8000));
    await A.click("#tab-sheet button.preuve");
    ok("click on the evidence highlights the passage in the answers", await waitFor(A, (q) => document.querySelector("#answers-card mark.hl")?.textContent.toLowerCase() === q.toLowerCase(), 4000, quote), await A.evaluate(() => document.querySelector("mark.hl")?.textContent));
    ok("no JS errors", errors.length === 0, errors.join(" | "));
  } catch (e) { results.push("CRASH " + (e.stack || e)); }
  console.log(results.join("\n")); console.log("\n" + results.filter(r => r.startsWith("PASS")).length + "/" + results.length + " passed");
  await browser.close();
  if (srv.exitCode === null && srv.signalCode === null) {
    const stopped = new Promise(resolve => srv.once("exit", resolve));
    srv.kill();
    await stopped;
  }
  fs.rmSync(DATA, { recursive: true, force: true });
})();
