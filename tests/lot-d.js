// Lot D: pre-recorded clips of the avatar. Texts to film exported from the recruiter space, library built with
// scripts/clips-build.cjs (ffmpeg, budget, unchanged clips not re-encoded), served by the server (whitelist, ranges),
// played in the interview with the browser voice for every text without a clip, transparency notice.
const puppeteer = require("puppeteer-core");
const { spawn, spawnSync } = require("child_process");
const fs = require("fs"), path = require("path");
const APP_DIR = process.argv[2] || path.join(__dirname, ".."), HERE = __dirname, DATA = path.join(HERE, "lot-d-data");
const PORT = 3122, BASE = `http://localhost:${PORT}/`, PW = "MotDePasseTest-2026-long";
const RAW = path.join(DATA, "raw"), CLIPS = path.join(DATA, "clips"), TEXTES = path.join(DATA, "textes.json");
const results = []; const ok = (n, c, x) => results.push((c ? "PASS " : "FAIL ") + n + (!c && x !== undefined ? "  → " + String(x).slice(0, 800) : ""));
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const BUILD = path.join(APP_DIR, "scripts", "clips-build.cjs");
const build = (...a) => spawnSync(process.execPath, [BUILD, "--textes", TEXTES, "--raw", RAW, "--out", CLIPS, ...a], { encoding: "utf8" });
function ffmpeg() { const r = spawnSync(process.execPath, ["-e", "1"]); void r; const b = path.join(process.env.LOCALAPPDATA || "", "Microsoft", "WinGet", "Packages"); try { for (const d of fs.readdirSync(b).filter(x => /FFmpeg/i.test(x))) for (const x of fs.readdirSync(path.join(b, d))) { const f = path.join(b, d, x, "bin", "ffmpeg.exe"); if (fs.existsSync(f)) return f; } } catch {} return "ffmpeg"; }
(async () => {
  fs.rmSync(DATA, { recursive: true, force: true }); fs.mkdirSync(RAW, { recursive: true });
  let log = "", srv = null;
  const start = (extra) => { srv = spawn(process.execPath, [path.join(APP_DIR, "server.js")], { cwd: APP_DIR, env: { ...process.env, PORT: String(PORT), ADMIN_USER: "recruteur", ADMIN_PASSWORD: PW, ANTHROPIC_API_KEY: "", DATA_DIR: path.join(DATA, "db"), COOKIE_SECURE: "false", ...extra } }); srv.stdout.on("data", d => log += d); srv.stderr.on("data", d => log += d); return sleep(1500); };
  await start({ CLIPS_DIR: CLIPS });
  const browser = await puppeteer.launch({ executablePath: "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe", headless: "new", args: ["--no-sandbox", "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", "--autoplay-policy=no-user-gesture-required"] });
  const errors = [];
  const newPage = async (ctx) => { const p = await ctx.newPage(); p.on("pageerror", e => errors.push(e.message)); p.on("dialog", d => d.accept()); await p.evaluateOnNewDocument(fs.readFileSync(path.join(HERE, "fakespeech.js"), "utf8")); await p.evaluateOnNewDocument(() => { window.__MC_TEST = true; }); return p; };
  const waitFor = async (page, fn, ms = 6000, arg) => { const t = Date.now(); while (Date.now() - t < ms) { if (await page.evaluate(fn, arg).catch(() => false)) return true; await sleep(50); } return false; };
  try {
    /* ---------- recruiter: texts to film */
    const A = await newPage(await browser.createBrowserContext());
    await A.goto(BASE + "recruteur#admin"); await waitFor(A, () => !document.getElementById("adm-login").classList.contains("hidden"));
    await A.type("#adm-user", "recruteur"); await A.type("#adm-pw", PW); await A.click("#adm-login button");
    await waitFor(A, () => !document.getElementById("adm").classList.contains("hidden"));
    await A.click('.side a[data-tab="systeme"]');
    ok("Système: no clip yet, browser voice", await waitFor(A, () => /Aucune vidéo installée/.test(document.getElementById("sys-avatar")?.textContent || "")));
    const script = await A.evaluate(() => __mc.avatarScript());
    fs.writeFileSync(TEXTES, JSON.stringify({ version: 1, textes: script }));
    const has = (re) => script.some(t => re.test(t.texte));
    ok("texts to film: greeting, PFE and CDI questions, follow-ups, cases", has(/^Bonjour, je suis Lina/) && has(/Pour commencer, présentez-vous en quelques mots/) && has(/résumez votre parcours professionnel/) && has(/Pouvez-vous développer un peu/) && script.length > 40, script.length);
    ok("texts to film: no first name, no placeholder", !script.some(t => /\$\{|prenom|undefined/.test(t.texte)));
    const greet = script.find(t => /^Bonjour, je suis Lina/.test(t.texte)), q1 = script.find(t => t.texte === "Pour commencer, présentez-vous en quelques mots."), merci = script.find(t => t.texte === "Merci.");
    ok("English texts tagged en", script.find(t => t.texte === "Thank you.")?.langue === "en");

    /* ---------- filming (simulated) and build */
    const FF = ffmpeg();
    const film = (id, sec, audio) => spawnSync(FF, ["-y", "-v", "error", "-f", "lavfi", "-i", `color=c=0x640032:s=960x600:d=${sec}`, ...(audio ? ["-f", "lavfi", "-i", `sine=f=440:d=${sec}`, "-shortest"] : []), "-pix_fmt", "yuv420p", path.join(RAW, id + ".mp4")]);
    film(greet.hash, 1.2, true); film(q1.hash, 1.2, true); film(merci.hash, 0.6, true); film("ecoute", 1, false);
    let r = build();
    ok("build: 3 clips + loop encoded", r.status === 0 && /3 clips \(4 encodés, 0 inchangés\), boucle d’écoute présente/.test(r.stdout), r.stdout + r.stderr);
    ok("build: zero cost stated", /Coût : 0 €/.test(r.stdout));
    const man = JSON.parse(fs.readFileSync(path.join(CLIPS, "manifest.json"), "utf8"));
    ok("manifest: id, text, hash, duration, size", man.clips.length === 3 && man.clips.every(c => c.clip_id && c.texte && c.hash && c.duree > 0 && c.taille > 0) && man.loop?.fichier === "ecoute.mp4", JSON.stringify(man.clips[0]));
    ok("clips compressed to 540p (small)", man.totalBytes < 200000, man.totalBytes);
    r = build();
    ok("build again: unchanged clips not re-encoded", /\(0 encodés, 3 inchangés\)/.test(r.stdout), r.stdout);
    r = build("--max-mb", "0.001", "--dry");
    ok("build refuses a library over budget", r.status === 2 && /REFUSÉ/.test(r.stderr), r.status + " " + r.stderr);
    fs.writeFileSync(path.join(DATA, "bad.json"), JSON.stringify({ textes: [{ ...q1, texte: q1.texte + " modifié" }] }));
    r = spawnSync(process.execPath, [BUILD, "--textes", path.join(DATA, "bad.json"), "--raw", RAW, "--out", path.join(DATA, "x")], { encoding: "utf8" });
    ok("build refuses a text edited by hand (hash mismatch)", r.status === 1 && /incohérente/.test(r.stderr), r.stderr);

    /* ---------- server: whitelist and ranges */
    const g = (p, h) => fetch(BASE + p, { headers: h || {} });
    ok("server: manifest served", (await g("clips/manifest.json")).status === 200);
    const rr = await g("clips/" + q1.hash + ".mp4", { range: "bytes=0-99" });
    ok("server: clip served with range (206, video/mp4)", rr.status === 206 && rr.headers.get("content-type") === "video/mp4", rr.status);
    ok("server: file outside the manifest refused", (await g("clips/nimporte.mp4")).status === 404 && (await g("clips/..%2Fserver.js")).status === 404 && (await g("clips/manifest.json.bak")).status === 404);
    await A.click('.side a[data-tab="overview"]'); await A.click('.side a[data-tab="systeme"]');
    ok("Système: library shown (3 clips, loop, size, texts without clip)", await waitFor(A, () => /3 clips et une boucle d’écoute/.test(document.getElementById("sys-avatar")?.textContent || "") && /sans clip/.test(document.getElementById("sys-avatar").textContent)));

    /* ---------- candidate: clips played, browser voice for the rest */
    const campId = await A.evaluate(async () => (await (await claude.use("db")).collection("campagnes").add({ titre: "Stage vidéo", specialites: ["strategie"], active: true, visibilite: "publique", modeEntretien: "auto", relectureTranscription: true, createdAt: new Date().toISOString() })).id);
    const C = await newPage(await browser.createBrowserContext());
    await C.goto(BASE + "#c-" + campId); await waitFor(C, () => !document.getElementById("s-welcome").classList.contains("hidden"));
    ok("transparency: Lina is an automated guided interview, nobody listens live, a person of the HR team decides", /entretien guidé et automatisé/.test(await C.$eval("#lina-transparence", e => e.textContent)) && /Personne ne vous écoute en direct/.test(await C.$eval("#lina-transparence", e => e.textContent)) && /membre de l’équipe RH, qui prend seul la décision/.test(await C.$eval("#lina-transparence", e => e.textContent)));
    await C.click("#k-data"); await C.click("#k-keep"); await C.click("#b-begin");
    await waitFor(C, () => !document.getElementById("s-apply").classList.contains("hidden"));
    await C.type("#a-prenom", "Yasmine"); await C.type("#a-nom", "Test"); await C.type("#a-mail", "y@example.com"); await C.select("#a-sujet0", "STRAT01");
    await C.click("#b-paste"); await C.type("#a-cvtext", "Étudiante en master stratégie. Stage de 4 mois en conseil. Excel, PowerPoint, études de marché. Français et anglais courants.");
    await C.click("#b-apply"); await waitFor(C, () => document.getElementById("ok-title").textContent === "Candidature reçue"); await C.click("#b-next");
    await waitFor(C, () => !document.getElementById("s-quest").classList.contains("hidden"));
    await C.$$eval("#quest .q-block", bs => bs.forEach(b => { const c = b.querySelector(".choices button"); if (c) c.click(); }));
    await C.$eval('#quest input[type="date"]', e => { e.value = "2027-02-01"; e.dispatchEvent(new Event("change")); });
    await C.click("#b-quest"); await waitFor(C, () => document.getElementById("ok-title").textContent === "Présélection terminée"); await C.click("#b-next");
    await waitFor(C, () => !document.getElementById("s-iv-intro").classList.contains("hidden"));
    await C.click("#b-iv");
    ok("greeting + first question: two clips played, nothing read by the browser voice", await waitFor(C, () => (window.__avatarPlayed || []).filter(x => x.ok).length >= 2, 10000) && await C.evaluate(() => (window.__spoken || []).length === 0), await C.evaluate(() => JSON.stringify([window.__avatarPlayed, window.__spoken])));
    ok("subtitles always shown", /Pour commencer, présentez-vous/.test(await C.$eval("#subtitle", e => e.textContent)));
    ok("no first name spoken in the greeting", !/Yasmine/.test(await C.$eval("#subtitle", e => e.textContent)));
    ok("listening loop shown between clips (cross-fade, no black frame)", await waitFor(C, () => [...document.querySelectorAll(".av-clip.front")].some(v => /ecoute\.mp4/.test(v.src) && v.loop && v.muted), 4000));
    await waitFor(C, () => !document.getElementById("b-answer").disabled);
    await C.click("#b-answer"); await waitFor(C, () => document.getElementById("b-answer").textContent.includes("terminé"));
    await C.evaluate(() => __srSay("Je suis étudiante en master de stratégie à Tunis, passionnée par le conseil, et pendant mon stage de quatre mois dans un cabinet j’ai construit un modèle financier complet et présenté trois recommandations au client."));
    await C.click("#b-answer");
    await waitFor(C, () => /Envoyer ma réponse/.test(document.getElementById("b-send").textContent) && !document.getElementById("b-send").classList.contains("hidden"));
    await C.click("#b-send");
    ok("next message: « Merci. » from its clip, the question (no clip) by the browser voice", await waitFor(C, () => (window.__avatarPlayed || []).length >= 3 && (window.__spoken || []).some(s => /Pourquoi avez-vous choisi votre spécialité/.test(s.text)) && !(window.__spoken || []).some(s => /^Merci\.?$/.test(s.text.trim())), 10000),
      await C.evaluate(() => JSON.stringify([window.__avatarPlayed, window.__spoken])));
    ok("no JS errors", errors.length === 0, errors.join(" | "));
  } catch (e) { results.push("CRASH " + (e.stack || e)); }
  console.log(results.join("\n")); console.log("\n" + results.filter(r => r.startsWith("PASS")).length + "/" + results.length + " passed");
  if (results.some(r => !r.startsWith("PASS"))) console.log("\n--- server log ---\n" + log.slice(-3000));
  await browser.close(); srv && srv.kill();
})();
