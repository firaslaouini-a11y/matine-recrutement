// 9 December 2026: camera loophole (a black or masked camera passed as « OK »), Lina's new presentation, ONE female voice
// in French and in English. The black camera is a real fake device: Chrome reads a black Y4M video. Invented people only.
const puppeteer = require("puppeteer-core");
const { spawn } = require("child_process");
const fs = require("fs"), path = require("path");
const { DatabaseSync } = require("node:sqlite");
const APP = path.join(__dirname, ".."), HERE = __dirname, DATA = path.join(HERE, "lot-af-data"), PW = "MotDePasseTest-2026-long", PORT = 3167, BASE = `http://localhost:${PORT}/`;
const results = []; const ok = (n, c, x) => results.push((c ? "PASS " : "FAIL ") + n + (!c && x !== undefined ? "  → " + String(x).slice(0, 400) : ""));
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
// a black video (YUV 4:2:0, luma 16 = black), read in a loop by Chrome as the camera
const BLACK = path.join(DATA, "noir.y4m");
function writeBlack() {
  const W = 320, H = 240, frame = Buffer.concat([Buffer.from("FRAME\n"), Buffer.alloc(W * H, 16), Buffer.alloc(W * H / 2, 128)]);
  fs.writeFileSync(BLACK, Buffer.concat([Buffer.from(`YUV4MPEG2 W${W} H${H} F15:1 Ip A1:1 C420jpeg\n`), frame, frame, frame, frame]));
}
(async () => {
  let s = null; const browsers = []; const errors = [];
  try {
    fs.rmSync(DATA, { recursive: true, force: true }); fs.mkdirSync(DATA); writeBlack();
    s = spawn(process.execPath, [path.join(APP, "server.js")], { cwd: APP, env: { ...process.env, PORT: String(PORT), ADMIN_USER: "recruteur", ADMIN_PASSWORD: PW, ANTHROPIC_API_KEY: "", DATA_DIR: DATA, COOKIE_SECURE: "false" } });
    for (let i = 0; i < 60; i++) { await sleep(250); if (await fetch(BASE + "health").then(r => r.ok).catch(() => false)) break; }
    const launch = async (extra = []) => { const b = await puppeteer.launch({ executablePath: "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe", headless: "new", args: ["--no-sandbox", "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", ...extra] }); browsers.push(b); return b; };
    const waitFor = async (page, fn, ms = 10000, arg) => { const t = Date.now(); while (Date.now() - t < ms) { if (await page.evaluate(fn, arg).catch(() => false)) return true; await sleep(120); } return false; };
    const newPage = async (b) => { const p = await (await b.createBrowserContext()).newPage(); p.on("pageerror", e => errors.push(e.message)); p.on("dialog", d => d.accept()); await p.evaluateOnNewDocument(fs.readFileSync(path.join(HERE, "fakespeech.js"), "utf8")); await p.evaluateOnNewDocument(() => { window.__MC_TEST = true; }); return p; };
    const normal = await launch(), noir = await launch(["--use-file-for-fake-video-capture=" + BLACK]);

    /* ---- Lina's presentation and voice */
    const H = await newPage(normal);
    await H.goto(BASE + "#accueil");
    ok("présentation de Lina : le nouveau texte (français puis anglais, « Now, let’s get started. »)", await waitFor(H, () => { const t = document.getElementById("lina-intro").textContent; return /tout au long de cette étape du processus de recrutement, en français comme en anglais/.test(t) && /This is not an exam, and there are no trick questions/.test(t) && /make the recruitment decision/.test(t) && /Now, let’s get started\.$/.test(t.trim()); }));
    const pick = (voices) => H.evaluate((V) => { const all = V.map(([name, lang, localService]) => ({ name, lang, localService })); Object.defineProperty(speechSynthesis, "getVoices", { value: () => all, configurable: true }); return [window.__linaVoice("fr-FR")?.name, window.__linaVoice("en-US")?.name, window.__linaVoice("en-GB")?.name]; }, voices);
    let r = await pick([["Microsoft Paul - French (France)", "fr-FR", true], ["Microsoft Julie - French (France)", "fr-FR", true], ["Microsoft David - English (United States)", "en-US", true], ["Microsoft Zira - English (United States)", "en-US", true], ["Google UK English Male", "en-GB", false], ["Google UK English Female", "en-GB", false]]);
    ok("voix : une voix féminine en français (Julie, pas Paul) et en anglais (Zira, pas David)", r[0] === "Microsoft Julie - French (France)" && r[1] === "Microsoft Zira - English (United States)" && r[2] === "Google UK English Female", JSON.stringify(r));
    r = await pick([["Microsoft Henri Online (Natural) - French (France)", "fr-FR", false], ["Microsoft Denise Online (Natural) - French (France)", "fr-FR", false], ["Microsoft Vivienne Multilingual Online (Natural) - French (France)", "fr-FR", false], ["Microsoft Guy Online (Natural) - English (United States)", "en-US", false], ["Microsoft Jenny Online (Natural) - English (United States)", "en-US", false], ["Microsoft Remy Multilingual Online (Natural) - French (France)", "fr-FR", false]]);
    ok("voix : une voix féminine multilingue disponible (Vivienne) → la MÊME voix en français et en anglais", r[0] === r[1] && /Vivienne Multilingual/.test(r[0]), JSON.stringify(r));
    r = await pick([["Google français", "fr-FR", false], ["Google US English", "en-US", false], ["Microsoft Mark - English (United States)", "en-US", true]]);
    ok("voix : sans voix nommée féminine, jamais une voix connue comme masculine (Google US English, pas Mark)", r[0] === "Google français" && r[1] === "Google US English", JSON.stringify(r));

    /* ---- the camera: test button and interview with a black camera */
    const A = await newPage(normal);
    await A.goto(BASE + "recruteur#admin"); await waitFor(A, () => !document.getElementById("adm-login").classList.contains("hidden"));
    await A.type("#adm-user", "recruteur"); await A.type("#adm-pw", PW); await A.click("#adm-login button");
    await waitFor(A, () => !document.getElementById("adm").classList.contains("hidden"));
    const campId = await A.evaluate(async () => (await (await claude.use("db")).collection("campagnes").add({ titre: "Stage caméra (test)", specialites: ["strategie"], active: true, visibilite: "publique", modeEntretien: "auto", createdAt: new Date().toISOString() })).id);
    const toInterview = async (C, name) => {
      await C.goto(BASE + "#c-" + campId); await waitFor(C, () => !document.getElementById("s-welcome").classList.contains("hidden"));
      await C.click("#k-data"); await C.click("#k-keep"); await C.click("#b-begin");
      await waitFor(C, () => !document.getElementById("s-apply").classList.contains("hidden"));
      await C.type("#a-prenom", name); await C.type("#a-nom", "Fictif"); await C.type("#a-mail", name.toLowerCase() + "@exemple.test"); await C.select("#a-sujet0", "STRAT01");
      await C.click("#b-paste"); await C.type("#a-cvtext", "Étudiant en master stratégie. Stage de 4 mois en conseil. Excel, PowerPoint, études de marché. Français et anglais courants.");
      await C.click("#b-apply"); await waitFor(C, () => document.getElementById("ok-title").textContent === "Candidature reçue"); await C.click("#b-next");
      await waitFor(C, () => !document.getElementById("s-quest").classList.contains("hidden"));
      await C.$$eval("#quest .q-block", bs => bs.forEach(b => { const c = b.querySelector(".choices button"); if (c) c.click(); }));
      await C.$eval('#quest input[type="date"]', e => { e.value = "2027-02-01"; e.dispatchEvent(new Event("change")); });
      await C.click("#b-quest"); await waitFor(C, () => document.getElementById("ok-title").textContent === "Présélection terminée"); await C.click("#b-next");
      return waitFor(C, () => !document.getElementById("s-iv-intro").classList.contains("hidden"));
    };
    const C1 = await newPage(normal);
    await toInterview(C1, "Lamia");
    await C1.click("#b-testcam");
    ok("caméra normale : « tester » → OK", await waitFor(C1, () => document.getElementById("chk-cam").textContent === "OK", 12000), await C1.evaluate(() => document.getElementById("chk-cam").textContent));
    await C1.click("#b-iv"); await waitFor(C1, () => !document.getElementById("b-answer").classList.contains("hidden"), 15000); await sleep(7000);
    ok("caméra normale : aucun faux signal « image noire » ni « figée » pendant l'entretien", await C1.evaluate(() => !/image noire|ne bouge plus/.test(document.getElementById("voice-note").textContent)), await C1.evaluate(() => document.getElementById("voice-note").textContent));
    await C1.close();
    const C2 = await newPage(noir);
    await toInterview(C2, "Bilel");
    await C2.click("#b-testcam");
    ok("caméra masquée (image noire) : « tester » → « Image noire », plus « OK »", await waitFor(C2, () => document.getElementById("chk-cam").textContent === "Image noire", 12000), await C2.evaluate(() => document.getElementById("chk-cam").textContent));
    ok("caméra masquée : le candidat sait quoi faire, et que le recruteur sera informé", await C2.evaluate(() => /image est noire : retirez ce qui la masque/.test(document.getElementById("iv-env").textContent) && /recruteur en est informé/.test(document.getElementById("iv-env").textContent)));
    await C2.click("#b-iv");
    ok("pendant l'entretien, image noire : message au candidat", await waitFor(C2, () => /image noire/.test(document.getElementById("voice-note").textContent), 15000), await C2.evaluate(() => document.getElementById("voice-note").textContent));

    /* ---- recruiter: the counters at the top of the integrity paragraph (the candidate's page closed first: it saves
       its interview every few seconds and would write over the counters set here) */
    await C2.close(); await sleep(500);
    const db = new DatabaseSync(path.join(DATA, "recrutement.sqlite"), { readOnly: true });
    const row = db.prepare("SELECT path FROM docs WHERE path GLOB 'dossiers/*/c/*' AND json_extract(data, '$.prenom') = 'Bilel'").get(); db.close();
    const key = row.path.split("/")[1] + "__" + row.path.split("/")[3];
    // the counters an interview of ~10 minutes behind a black camera produces, written through the platform's own API
    await A.evaluate(async (p) => { await (await claude.use("db")).doc(p).update({ statut: "termine", termineAt: new Date().toISOString(),
      integrite: { modeEntretien: "oral", camera: { etat: "active", echantillons: 600, secondesSansVisage: 430, absences: 3, secondesPlusieursVisages: 0, plusieurs: 0, controles: 600, secondesImageNoire: 420, imagesNoires: 3, secondesImageFigee: 0, imagesFigees: 0 } } });
      // the dossier index, as the end of a real interview updates it (the recruiter space reloads a dossier when it changes)
      const [, uid, , camp] = p.split("/"); await (await claude.use("db")).doc("dossiers/" + uid).update({ ["etats." + camp]: "termine", maj: new Date().toISOString() }); }, row.path);
    await A.goto(BASE + "recruteur#admin/cands"); await waitFor(A, () => window.__mc?.ADM.cands.some(c => c.prenom === "Bilel" && c.statut === "termine"), 15000);
    if (process.env.DEBUG) console.log("DEBUG", await A.evaluate(async (k, p) => { const c = __mc.ADM.cands.find(x => x.key === k); const srv = (await (await claude.use("db")).doc(p).get()).data(); return JSON.stringify({ statut: c?.statut, integ: c?.integrite || null, serveur: { statut: srv.statut, integ: srv.integrite || null } }).slice(0, 400); }, key, row.path));
    await A.evaluate((k) => { const c = __mc.ADM.cands.find(x => x.key === k); __mc.openSheet(c.id); }, key);
    ok("fiche : alerte « Caméra masquée ou image anormale » en tête du paragraphe d'intégrité, durée et pourcentage", await waitFor(A, () => { const w = document.getElementById("cam-alert"); return w && /Caméra masquée ou image anormale/.test(w.textContent) && /420 s \(70 %/.test(w.textContent) && /3 épisodes/.test(w.textContent) && /entretien manager/.test(w.textContent); }), await A.evaluate(() => document.getElementById("cam-alert")?.textContent || ("absente ; signaux : " + ([...document.querySelectorAll("#v-admin h3")].find(h => /Signaux/.test(h.textContent))?.parentElement.textContent.slice(0, 400) || "carte absente") + " ; tab=" + __mc.ADM.tab)));
    ok("fiche : plus de « présence vérifiée » quand l'image était noire", await A.evaluate(() => !/présence vérifiée pendant/.test(document.getElementById("v-admin").textContent)));
    ok("pas d'erreur JavaScript", errors.length === 0, errors.join(" | "));
  } catch (e) { results.push("CRASH " + (e.stack || e)); }
  for (const b of browsers) await b.close().catch(() => {}); if (s) s.kill();
  console.log(results.join("\n")); console.log("\n" + results.filter(x => x.startsWith("PASS")).length + "/" + results.length + " passed");
})();
