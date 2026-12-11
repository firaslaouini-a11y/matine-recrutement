const puppeteer = require("puppeteer-core");
const fs = require("fs"), path = require("path");
const PAGE = process.argv[2] || require("fs").readdirSync(require("path").join(__dirname, "..")).filter(f => /^Matine Consulting.*Recrutement IA\.html$/.test(f) && !/original/.test(f)).map(f => require("path").join(__dirname, "..", f))[0];
const url = require("url").pathToFileURL(PAGE).href;
const mock = fs.readFileSync(path.join(__dirname, "mock.js"), "utf8");
const results = []; const ok = (name, cond, extra) => { results.push((cond ? "PASS " : "FAIL ") + name + (extra && !cond ? "  → " + extra : "")); };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

(async () => {
  const browser = await puppeteer.launch({ executablePath:"C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe", headless:"new", args:["--no-sandbox"] });
  const page = await browser.newPage();
  const errors = []; page.on("pageerror", e => errors.push(e.message));
  page.on("dialog", d => d.accept()); // "leave the page?" confirmation during an interview
  await page.evaluateOnNewDocument(() => { window.__MC_TEST = true; });
  await page.evaluateOnNewDocument(mock);
  await page.goto(url.split("#")[0] + "#c-camp1", { waitUntil:"domcontentloaded" });
  const txt = (sel) => page.$eval(sel, e => e.textContent.trim());
  const hidden = (sel) => page.$eval(sel, e => e.classList.contains("hidden") || e.offsetParent === null);
  const waitFor = async (fn, ms = 3000, arg) => { const t = Date.now(); while (Date.now() - t < ms) { if (await page.evaluate(fn, arg)) return true; await sleep(30); } return false; };
  const log = () => page.evaluate(() => JSON.parse(sessionStorage.getItem("__mockdb"))["dossiers/u1/c/camp1"].iv?.log || []);
  const templates = await page.evaluate(() => {
    const pfe = __mc.modeleOf({ typeContrat:"stage_pfe" }).parts;
    const cdi = __mc.modeleOf({ typeContrat:"cdi" }).parts;
    const legacy = __mc.modeleOf({ typeContrat:"stage_pfe", modele:{ parts:[{ id:3, titre:"English", langue:"en", sec:240, core:[
      "Please introduce yourself in English.",
      "Describe a project you worked on: what was your role, and what was the result?"
    ] }] } }).parts[0].core;
    return {
      pfe: pfe.find(p => p.langue === "en").core,
      cdi: cdi.find(p => p.langue === "en").core,
      legacy
    };
  });
  ok("PFE English questions avoid repeating the introduction, project, or consulting-motivation questions",
    !templates.pfe.some(q => /introduce yourself|project you worked on|join a consulting firm/i.test(q)));
  ok("CDI English questions avoid repeating the career introduction, achievement, or client-conflict questions",
    !templates.cdi.some(q => /introduce yourself|professional background|project you led|difficult situation with a client|difficult situation with a manager/i.test(q)));
  ok("saved standard English questions are refreshed too", templates.legacy[0] === templates.pfe[0] && templates.legacy[1] === templates.pfe[1]);

  // --- intro
  ok("intro: interview intro shown (resume at presel)", await waitFor(() => !document.getElementById("s-iv-intro").classList.contains("hidden")));
  ok("intro: voice + mic test buttons present", !(await hidden("#b-testvoice")) && !(await hidden("#b-testmic")));
  await page.click("#b-testvoice"); await sleep(150);
  ok("intro: voice test OK", (await txt("#chk-voice")) === "OK", await txt("#chk-voice"));
  await page.click("#b-testmic"); await sleep(50);
  await page.evaluate(() => __final("Bonjour Matine")); await page.click("#b-testmic"); await sleep(80);
  ok("intro: mic test OK after words (finishing state not misread)", (await txt("#chk-mic")) === "OK", await txt("#chk-mic"));
  await page.click("#b-testmic"); await sleep(50); await page.click("#b-testmic"); await sleep(80);
  ok("intro: mic test reports silence", (await txt("#chk-mic")) === "Rien entendu", await txt("#chk-mic"));

  // --- start
  await page.click("#b-iv");
  ok("Q1 asked", await waitFor(() => document.getElementById("subtitle").textContent.startsWith("Q: Pour commencer")));
  ok("Q1 spoken in fr", await page.evaluate(() => __ttsSpoken.at(-1)?.lang === "fr"));

  // --- normal voice answer
  await page.click("#b-answer"); await sleep(40);
  ok("answer button becomes 'J’ai terminé'", (await txt("#b-answer")).includes("terminé"));
  await page.evaluate(() => { __partial("je m"); __final("Je m’appelle Lina"); __final(", étudiante."); });
  ok("live transcript joins finals as given", (await txt("#live")) === "Je m’appelle Lina, étudiante.", await txt("#live"));
  await page.click("#b-answer");
  ok("Q2 asked after answer", await waitFor(() => document.getElementById("subtitle").textContent.includes("spécialité")));
  let L = await log();
  ok("answer saved in progress log", L.some(m => m.who === "cand" && m.text === "Je m’appelle Lina, étudiante."), JSON.stringify(L.map(m => m.text)));

  // --- listening cut (tab hidden) keeps words, continue + send
  await page.click("#b-answer"); await sleep(40);
  await page.evaluate(() => { __final("Première partie"); __cut("hidden"); }); await sleep(30);
  ok("cut: status explains and keeps answer", (await txt("#status")).includes("conservée"), await txt("#status"));
  ok("cut: 'Envoyer ma réponse' visible", !(await hidden("#b-validate")));
  ok("cut: answer button says 'Continuer'", (await txt("#b-answer")).includes("Continuer"));
  ok("cut: live text still there", (await txt("#live")) === "Première partie");
  await page.click("#b-answer"); await sleep(40);
  await page.evaluate(() => __final(" et deuxième partie."));
  await page.click("#b-answer");
  ok("cut: next question after continuing", await waitFor(() => document.getElementById("subtitle").textContent.includes("projet universitaire")));
  L = await log();
  ok("cut: both segments sent as one answer", L.some(m => m.who === "cand" && m.text === "Première partie et deuxième partie."), JSON.stringify(L.filter(m => m.who === "cand").map(m => m.text)));

  // --- cut then send directly with 'Envoyer ma réponse'
  await page.click("#b-answer"); await sleep(40);
  await page.evaluate(() => { __final("Projet de fin d’année."); __cut("viewer_stopped"); }); await sleep(30);
  await page.click("#b-validate");
  ok("validate: sends kept answer", await waitFor(() => document.getElementById("q-part").textContent === "Français"));

  // --- silence
  await page.click("#b-answer"); await sleep(40); await page.click("#b-answer"); await sleep(80);
  ok("silence: message shown, no answer sent", (await txt("#status")).includes("rien entendu"), await txt("#status"));
  await page.click("#b-answer"); await sleep(40); await page.click("#b-answer"); await sleep(80);
  ok("silence x2: suggests checking mic", (await txt("#status")).includes("Toujours rien"), await txt("#status"));

  // --- switch to writing keeps dictated words
  await page.click("#b-answer"); await sleep(40);
  await page.evaluate(() => __final("Brouillon dicté"));
  await page.click("#b-totext"); await sleep(60);
  ok("typed: dictated words copied to text box", (await page.$eval("#typed", e => e.value)) === "Brouillon dicté");
  await page.$eval("#typed", e => e.value = "Brouillon dicté et corrigé.");
  await page.click("#b-send");
  ok("typed: next question", await waitFor(() => /Au démarrage/.test(document.getElementById("subtitle").textContent)));
  L = await log();
  ok("typed: answer flagged as written", L.some(m => m.who === "cand" && m.typed && m.text === "Brouillon dicté et corrigé."));
  await page.click("#b-totext"); await sleep(30);
  ok("back to mic mode", !(await hidden("#b-answer")));

  // --- TTS failure after a platform Stop: candidate is told to press Répéter
  await page.evaluate(() => { window.__ttsFail = "no_gesture"; });
  await page.click("#b-answer"); await sleep(40); await page.evaluate(() => __final("Croissance d’abord.")); await page.click("#b-answer");
  ok("tts fail: next question still displayed", await waitFor(() => document.getElementById("q-part").textContent === "English"));
  ok("English section asks a new topic, not another introduction", /How do you decide what to work on first/.test(await txt("#subtitle")), await txt("#subtitle"));
  ok("AI receives French interview history for cross-language duplicate prevention", await page.evaluate(() => /Règle anti-répétition/.test(window.__lastSamplePrompt) && /Croissance d’abord/.test(window.__lastSamplePrompt)));
  await sleep(100);
  ok("tts fail: voice note tells to press Répéter", (await txt("#voice-note")).includes("Répéter"), await txt("#voice-note"));
  await page.click("#b-repeat"); await sleep(120);
  ok("répéter: question spoken in English", await page.evaluate(() => __ttsSpoken.at(-1)?.lang === "en"));
  ok("répéter: voice note cleared", (await txt("#voice-note")) === "");

  // --- dictation not offered in English: message, then retry without language
  await page.evaluate(() => { window.__dictFailNext = "unavailable"; });
  await page.click("#b-answer"); await sleep(60);
  ok("dict en unavailable: explained", (await txt("#status")).includes("langue"), await txt("#status"));
  await page.click("#b-answer"); await sleep(40);
  ok("dict en unavailable: retried without language", await page.evaluate(() => __dictStarts.at(-1) === null && __dictStarts.at(-2) === "en"), await page.evaluate(() => JSON.stringify(__dictStarts.slice(-3))));
  await page.evaluate(() => __final("My name is Lina.")); await page.click("#b-answer");
  ok("english answer sent", await waitFor(() => /Tell me about a time feedback changed/.test(document.getElementById("subtitle").textContent)));

  // --- AI transient failure: silent automatic retry
  await page.evaluate(() => { window.__sampleFailNext = 1; });
  await page.click("#b-answer"); await sleep(40); await page.evaluate(() => __final("A market study.")); await page.click("#b-answer");
  ok("AI transient failure retried automatically", await waitFor(() => /checks do you use to make sure your work is accurate/.test(document.getElementById("subtitle").textContent), 8000));
  ok("no error box shown", await hidden("#iv-err"));
  let L0 = await log();
  ok("AI answers again: no fallback used", !L0.some(m => m.secours));

  // --- AI completely down (2 bounded attempts): Lina asks the planned question herself, interview goes on
  const fallbackCallsBefore = await page.evaluate(() => __sampleCalls);
  await page.evaluate(() => { window.__sampleFailNext = 2; });
  await page.click("#b-answer"); await sleep(40); await page.evaluate(() => __final("Rigour and curiosity.")); await page.click("#b-answer");
  ok("AI down: local follow-up on a short answer", await waitFor(() => /^Could you (develop a little more|tell me more)/.test(document.getElementById("subtitle").textContent), 15000), await txt("#subtitle"));
  const fallbackCallsAfterShortAnswer = await page.evaluate(() => __sampleCalls);
  ok("AI down: first failure is bounded to two attempts", fallbackCallsAfterShortAnswer - fallbackCallsBefore === 2, fallbackCallsAfterShortAnswer - fallbackCallsBefore);
  await page.evaluate(() => { window.__sampleFailNext = 1; });
  await page.click("#b-answer"); await sleep(40); await page.evaluate(() => __final("During my internship I led a market study, gathered the data myself, built the model in Excel and presented three recommendations that the client adopted for its launch.")); await page.click("#b-answer");
  ok("AI down: scripted fallback question asked", await waitFor(() => /^Thank you\. How do you respond when the instructions for a task are unclear\?/.test(document.getElementById("subtitle").textContent), 15000), await txt("#subtitle"));
  ok("degraded interview retries once", await page.evaluate((n) => __sampleCalls - n === 1, fallbackCallsAfterShortAnswer), await page.evaluate((n) => __sampleCalls - n, fallbackCallsAfterShortAnswer));
  ok("AI down: no error box, candidate not blocked", (await hidden("#iv-err")) && !(await page.$eval("#b-answer", b => b.disabled)));
  L0 = await log();
  ok("AI down: fallback marked in the transcript", L0.at(-1)?.secours === true);
  // next turn: AI is back → one quick attempt succeeds, back to normal
  await page.click("#b-answer"); await sleep(40); await page.evaluate(() => __final("To learn fast.")); await page.click("#b-answer");
  ok("AI back: normal turn again", await waitFor(() => /^Q: /.test(document.getElementById("subtitle").textContent), 8000), await txt("#subtitle"));

  // --- Internet cut: banner shown, then hidden when back
  await page.setOfflineMode(true); await sleep(150);
  ok("offline: banner shown", !(await hidden("#iv-net")));
  await page.setOfflineMode(false); await sleep(150);
  ok("online again: banner hidden", await hidden("#iv-net"));

  // --- server saves failing: answer kept on the device, then reload → resume from the device copy
  const before = (await log()).length;
  await page.evaluate(() => { window.__dbDown = true; });
  await page.click("#b-answer"); await sleep(40); await page.evaluate(() => __final("Answer given while the server was unreachable.")); await page.click("#b-answer");
  await waitFor(() => !document.getElementById("b-answer").disabled, 8000);
  ok("save failing: server copy not updated", (await log()).length === before);
  const qBefore = await txt("#subtitle");

  // --- reload while the server copy is behind → resume from the device copy: no answer lost
  await page.reload({ waitUntil:"domcontentloaded" });
  ok("resume: intro shows 'Reprendre l’entretien'", await waitFor(() => document.getElementById("b-iv").textContent.includes("Reprendre")));
  await page.click("#b-iv");
  ok("resume: pending question (saved only on the device) shown again", await waitFor((q) => document.getElementById("subtitle").textContent === q, 6000, qBefore), qBefore + " / " + await txt("#subtitle"));
  await page.click("#b-answer"); await sleep(40); await page.evaluate(() => __final("Analysis.")); await page.click("#b-answer");
  await waitFor((q) => document.getElementById("subtitle").textContent !== q || !document.getElementById("s-ok").classList.contains("hidden"), 8000, qBefore);
  const L1 = await log();
  ok("resume: the answer given while saves failed is in the server copy now", L1.some(m => m.text === "Answer given while the server was unreachable."));

  // --- finish the interview
  for (let i = 0; i < 12; i++) {
    const before = await txt("#subtitle");
    if (!(await hidden("#s-ok")) || await hidden("#b-answer")) break;
    try { await page.click("#b-answer"); await sleep(40); await page.evaluate(() => __final("Réponse.")); await page.click("#b-answer"); } catch { break; }
    await waitFor(() => !document.getElementById("s-ok").classList.contains("hidden") || document.getElementById("subtitle").textContent !== "", 2000);
    await waitFor((b) => true, 100);
    await page.waitForFunction((b) => document.getElementById("subtitle").textContent !== b || !document.getElementById("s-ok").classList.contains("hidden"), { timeout:3000 }, before).catch(() => {});
  }
  ok("interview ends on the success screen", await waitFor(() => !document.getElementById("s-ok").classList.contains("hidden"), 4000));
  const D = await page.evaluate(() => JSON.parse(sessionStorage.getItem("__mockdb"))["dossiers/u1/c/camp1"]);
  ok("final: statut entretien, progress snapshot cleared", D.statut === "entretien" && D.iv === null, D.statut);
  ok("final: transcript saved", (D.transcript || []).length > 20, (D.transcript || []).length);
  ok("final: resume counted in integrity", D.integrite?.reprisesEntretien === 1, JSON.stringify(D.integrite));
  ok("final: fallback turns counted for the recruiter", D.integrite?.modeSecours === 2, JSON.stringify(D.integrite));
  ok("final: device copy cleared", await page.evaluate(() => !Object.keys(localStorage).some(k => k.startsWith("mc_iv_"))));
  ok("final: silences counted", D.integrite?.silences === 2, JSON.stringify(D.integrite));
  ok("final: index updated", (await page.evaluate(() => JSON.parse(sessionStorage.getItem("__mockdb"))["dossiers/u1"].etats.camp1)) === "entretien");
  ok("no JS errors on page", errors.length === 0, errors.join(" | "));

  console.log(results.join("\n"));
  console.log("\n" + results.filter(r => r.startsWith("PASS")).length + "/" + results.length + " passed");
  await browser.close();
})().catch(e => { console.error(e); process.exit(1); });
