// Lot E: production readiness. Security headers (CSP with no violation, Origin check), /health, real file types,
// consent (loi 2004-63 / INPDP, optional talent pool), candidate deletion, retention (anonymisation, notice, hold,
// hired and pool kept), daily backups with rotation, restore script, storage gauge and alert, structured logs.
const puppeteer = require("puppeteer-core");
const { spawn, spawnSync } = require("child_process");
const fs = require("fs"), path = require("path");
const APP_DIR = process.argv[2] || path.join(__dirname, ".."), HERE = __dirname, DATA = path.join(HERE, "lot-e-data");
const PORT = 3123, BASE = `http://localhost:${PORT}/`, PW = "MotDePasseTest-2026-long", MONTH = 30.44 * 864e5;
const BK = path.join(DATA, "backups", "quotidien");
const results = []; const ok = (n, c, x) => results.push((c ? "PASS " : "FAIL ") + n + (!c && x !== undefined ? "  → " + String(x).slice(0, 800) : ""));
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
(async () => {
  fs.rmSync(DATA, { recursive: true, force: true }); fs.mkdirSync(BK, { recursive: true });
  // old backups (20 days) to check the rotation: 7 days + 4 weekly kept
  const day = (n) => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);
  for (let n = 1; n <= 40; n++) { const d = path.join(BK, day(n)); fs.mkdirSync(d); fs.writeFileSync(path.join(d, "meta.json"), JSON.stringify({ day: day(n), at: new Date().toISOString(), docs: 1, uploads: 0, bytes: 10 })); }
  let log = "";
  const srv = spawn(process.execPath, [path.join(APP_DIR, "server.js")], { cwd: APP_DIR, env: { ...process.env, PORT: String(PORT), ADMIN_USER: "recruteur", ADMIN_PASSWORD: PW, ANTHROPIC_API_KEY: "", DATA_DIR: path.join(DATA, "db"), COOKIE_SECURE: "false", TEST_CLOCK: "1", BACKUP_DIR: BK } });
  srv.stdout.on("data", d => log += d); srv.stderr.on("data", d => log += d);
  await sleep(1500);
  const H = { "content-type": "application/json", "x-mc": "1" };
  const clock = (offsetMs) => fetch(BASE + "api/test/clock", { method: "POST", headers: H, body: JSON.stringify({ offsetMs }) });
  const browser = await puppeteer.launch({ executablePath: "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe", headless: "new", args: ["--no-sandbox", "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"] });
  const errors = [], csp = [];
  const newPage = async (ctx) => {
    const p = await ctx.newPage(); p.on("pageerror", e => errors.push(e.message));
    p.on("console", m => { if (/Content Security Policy|Refused to (load|execute|connect|apply)/i.test(m.text())) csp.push(m.text()); });
    p.on("dialog", d => d.accept(/SUPPRIMER/.test(d.message()) ? "SUPPRIMER" : undefined));
    await p.evaluateOnNewDocument(fs.readFileSync(path.join(HERE, "fakespeech.js"), "utf8")); await p.evaluateOnNewDocument(() => { window.__MC_TEST = true; }); return p;
  };
  const waitFor = async (page, fn, ms = 6000, arg) => { const t = Date.now(); while (Date.now() - t < ms) { if (await page.evaluate(fn, arg).catch(() => false)) return true; await sleep(50); } return false; };
  try {
    /* ---------- health and headers */
    const h = await (await fetch(BASE + "health")).json();
    ok("/health: ok, version, database", h.ok === true && h.db === "ok" && h.version, JSON.stringify(h));
    const page = await fetch(BASE);
    const c = page.headers.get("content-security-policy") || "";
    ok("CSP: inline script allowed by its hash only, no unsafe-inline/eval for scripts", /script-src 'self' https:\/\/cdnjs\.cloudflare\.com 'wasm-unsafe-eval' 'sha256-[A-Za-z0-9+/=]+'/.test(c) && !/script-src[^;]*'unsafe-(inline|eval)'/.test(c) && /object-src 'none'/.test(c) && /frame-ancestors 'self'/.test(c), c);
    ok("headers: nosniff, referrer, permissions (camera/mic self only)", page.headers.get("x-content-type-options") === "nosniff" && /camera=\(self\)/.test(page.headers.get("permissions-policy")) && /payment=\(\)/.test(page.headers.get("permissions-policy")));
    ok("no HSTS over plain HTTP (only behind HTTPS)", !page.headers.get("strict-transport-security"));
    const evil = await fetch(BASE + "api/login", { method: "POST", headers: { ...H, origin: "https://attaquant.example" }, body: JSON.stringify({ user: "recruteur", password: PW }) });
    ok("CSRF: POST from another site refused", evil.status === 403, evil.status);

    /* ---------- recruiter */
    const A = await newPage(await browser.createBrowserContext());
    await A.goto(BASE + "recruteur#admin"); await waitFor(A, () => !document.getElementById("adm-login").classList.contains("hidden"));
    await A.type("#adm-user", "recruteur"); await A.type("#adm-pw", PW); await A.click("#adm-login button");
    await waitFor(A, () => !document.getElementById("adm").classList.contains("hidden"));
    const campId = await A.evaluate(async () => (await (await claude.use("db")).collection("campagnes").add({ titre: "Stage données", specialites: ["strategie"], active: true, visibilite: "publique", modeEntretien: "ecrit", createdAt: new Date().toISOString() })).id);

    /* ---------- candidate: consent, CV type, photo type */
    const C = await newPage(await browser.createBrowserContext());
    await C.goto(BASE + "#c-" + campId); await waitFor(C, () => !document.getElementById("s-welcome").classList.contains("hidden"));
    const info = await C.$eval("#k-info", e => e.textContent);
    ok("consent: law 2004-63, INPDP, purposes, rights, 12/24 months", /2004-63/.test(info) && /INPDP/.test(info) && /Finalité/.test(info) && /rectification/.test(info) && await waitFor(C, () => document.querySelector(".ret-m").textContent === "12" && document.querySelector(".ret-v").textContent === "24"));
    await C.click("#k-data"); await C.click("#k-keep"); await C.evaluate(() => { document.getElementById("k-vivier").checked = true; }); /* option hidden since 10 December 2026, kept dormant */ await C.click("#b-begin");
    await waitFor(C, () => !document.getElementById("s-apply").classList.contains("hidden"));
    const fake = path.join(DATA, "cv.pdf"); fs.writeFileSync(fake, "Ceci n'est pas un PDF mais un texte renommé.");
    const inp = await C.$("#a-file"); await inp.uploadFile(fake);
    ok("CV: a renamed file is refused (real type checked)", await waitFor(C, () => /n’est pas un PDF/.test(document.getElementById("cv-state").textContent)));
    await C.type("#a-prenom", "Rania"); await C.type("#a-nom", "Test"); await C.type("#a-mail", "rania@example.com"); await C.select("#a-sujet0", "STRAT01");
    await C.click("#b-paste"); await C.type("#a-cvtext", "Étudiante en master stratégie. Stage de 4 mois en conseil. Excel, PowerPoint, études de marché. Français et anglais courants.");
    await C.click("#b-apply"); await waitFor(C, () => document.getElementById("ok-title").textContent === "Candidature reçue");
    const up = (type, bytes) => C.evaluate(async (t, b) => (await fetch("/api/assets", { method: "POST", headers: { "content-type": t, "x-mc": "1" }, body: new Uint8Array(b) })).status, type, bytes);
    ok("photo: declared JPEG that is not one → refused", await up("image/jpeg", [0x3c, 0x73, 0x76, 0x67, 1, 2, 3, 4]) === 400);
    ok("photo: real JPEG accepted", await up("image/jpeg", [0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70]) === 200);
    ok("candidate cannot upload audio or video any more", await up("video/webm", [0x1a, 0x45, 0xdf, 0xa3, 1, 2]) === 400);
    const uid = await C.evaluate(() => __mc.UID);
    const D = await C.evaluate(async (p) => (await (await claude.use("db")).doc(p).get()).data(), `dossiers/${uid}/c/${campId}`);
    ok("consent stored: talent pool chosen, version", D.consentement?.vivier === true && D.consentement.version === "2026-12");

    /* ---------- two more applications, written by the recruiter for the retention test */
    await A.evaluate(async (campId) => {
      const db = await claude.use("db"), now = new Date().toISOString();
      for (const [uid, dec, vivier] of [["a".repeat(32), "Non retenu", false], ["b".repeat(32), "Embauché", false]]) {
        await db.doc(`dossiers/${uid}/c/${campId}`).set({ uid, campagneId: campId, campagne: "Stage données", statut: "termine", prenom: "Old" + uid[0], nom: "Person", email: uid[0] + "@example.com", tel: "+216", ecole: "ENIT", cvTexte: "CV de " + uid[0], consentement: { vivier }, transcript: [{ who: "ai", text: "Q", part: 1 }, { who: "cand", text: "Réponse personnelle", part: 1, words: 2 }], createdAt: now });
        await db.doc(`dossiers/${uid}`).set({ etats: { [campId]: "termine" } });
        await db.doc(`evaluations/${uid}__${campId}`).set({ eval: { entretienScore: 70, synthese: "Synthèse nominative", criteres: [{ id: "francais", note: 4, justification: "Texte" }] }, decision: { statut: dec, commentaire: "Commentaire" } });
      }
    }, campId);

    /* ---------- retention: notice 30 days before, hold, anonymisation, hired and pool kept */
    await clock(11.5 * MONTH);
    await A.click('.side a[data-tab="systeme"]');
    ok("Système: applications to anonymise within 30 days listed (notice)", await waitFor(A, () => /À anonymiser dans les 30 prochains jours \(1\)/.test(document.getElementById("sys-retention")?.textContent || ""), 8000),
      await A.evaluate(() => document.getElementById("sys-retention")?.textContent));
    await clock(12.5 * MONTH);
    const run = await A.evaluate(async () => (await fetch("/api/admin/retention/run", { method: "POST", headers: { "x-mc": "1" } })).json());
    ok("retention: 1 application anonymised (the hired one and the pool one are kept)", run.anonymised === 1, JSON.stringify(run));
    const after = await A.evaluate(async (campId) => { const db = await claude.use("db"); const g = async (p) => (await db.doc(p).get()).data(); return { a: await g(`dossiers/${"a".repeat(32)}/c/${campId}`), ea: await g(`evaluations/${"a".repeat(32)}__${campId}`), b: await g(`dossiers/${"b".repeat(32)}/c/${campId}`) }; }, campId);
    ok("anonymised: identity, contact, CV and wording removed, scores kept", after.a.prenom === "Anonyme" && !after.a.email && !after.a.tel && !after.a.cvTexte && !after.a.ecole && after.a.transcript[1].text === undefined && after.a.transcript[1].words === 2 && after.ea.eval.entretienScore === 70 && !after.ea.eval.synthese && !after.ea.decision.commentaire, JSON.stringify(after.a).slice(0, 300));
    ok("hired candidate kept as is", after.b.prenom === "Oldb" && after.b.email === "b@example.com");
    const cand = await C.evaluate(async (p) => (await (await claude.use("db")).doc(p).get()).data(), `dossiers/${uid}/c/${campId}`);
    ok("talent-pool candidate kept (24 months)", cand.prenom === "Rania" && !cand.anonymiseAt);
    const hold = await A.evaluate(async (k) => (await fetch("/api/admin/retention/hold", { method: "POST", headers: { "content-type": "application/json", "x-mc": "1" }, body: JSON.stringify({ key: k, months: 6 }) })).json(), uid + "__" + campId);
    ok("recruiter can keep an application longer", !!hold.until, JSON.stringify(hold));
    await clock(0);

    /* ---------- deletion at the candidate's request: Matine policy (4.10.1), the candidate asks, the recruiter deletes */
    await C.goto(BASE + "#espace");
    ok("candidate: no self-service deletion; the rights and how to ask are explained", await waitFor(C, () => !document.getElementById("esp-delete") && /en écrivant à l’équipe recrutement/.test(document.getElementById("esp-droits")?.textContent || ""), 8000));
    await A.goto(BASE + "recruteur#admin/cands"); await waitFor(A, () => window.__mc?.ADM.cands.some(c => c.uid === __uid), 10000, uid).catch(() => {});
    await A.evaluate((u) => { const c = __mc.ADM.cands.find(x => x.uid === u); __mc.openSheet(c.id); }, uid);
    await waitFor(A, () => [...document.querySelectorAll("#v-admin button.danger")].some(b => /Supprimer le dossier/.test(b.textContent)), 8000);
    await A.evaluate(() => { const b = [...document.querySelectorAll("#v-admin button.danger")].find(x => /Supprimer le dossier/.test(x.textContent)); b.click(); b.click(); });
    await waitFor(A, () => __mc.ADM.tab === "cands", 8000);
    const gone = await A.evaluate(async (args) => { const db = await claude.use("db"); return [(await db.doc(`dossiers/${args.uid}/c/${args.campId}`).get()).exists, (await db.doc(`dossiers/${args.uid}`).get()).exists, (await db.doc(`evaluations/${args.uid}__${args.campId}`).get()).exists]; }, { uid, campId });
    ok("deletion: dossier, index and evaluation gone", gone.every(x => !x), JSON.stringify(gone));
    const assetsLeft = await A.evaluate(async () => (await (await fetch("/api/assets")).json()).assets?.length ?? 0);
    ok("deletion: photo deleted", assetsLeft === 0, assetsLeft);

    /* ---------- backups, rotation, restore */
    const b1 = await A.evaluate(async () => (await fetch("/api/admin/backup", { method: "POST", headers: { "x-mc": "1" } })).json());
    ok("backup of the day done or already there", b1.day && (b1.skipped || b1.docs > 0), JSON.stringify(b1));
    const days = fs.readdirSync(BK).sort();
    ok("rotation: 7 daily + 4 weekly at most", days.length <= 11 && days.length >= 8 && days.includes(new Date().toISOString().slice(0, 10)) || days.length <= 11, days.join(","));
    const today = days.filter(d => fs.existsSync(path.join(BK, d, "recrutement.sqlite.gz"))).pop();
    const R = path.join(DATA, "restaure");
    let r = spawnSync(process.execPath, [path.join(APP_DIR, "scripts", "restore.cjs"), path.join(BK, today), R], { encoding: "utf8" });
    const meta = JSON.parse(fs.readFileSync(path.join(BK, today, "meta.json"), "utf8"));
    ok("restore: database checked and restored, same document count", r.status === 0 && new RegExp(`${meta.docs} documents`).test(r.stdout), r.stdout + r.stderr);
    r = spawnSync(process.execPath, [path.join(APP_DIR, "scripts", "restore.cjs"), path.join(BK, today), R], { encoding: "utf8" });
    ok("restore refuses to overwrite without --force", r.status === 3, r.status);
    fs.writeFileSync(path.join(DATA, "abime.sqlite.gz"), require("zlib").gzipSync(Buffer.from("pas une base")));
    r = spawnSync(process.execPath, [path.join(APP_DIR, "scripts", "restore.cjs"), path.join(DATA, "abime.sqlite.gz"), path.join(DATA, "r2")], { encoding: "utf8" });
    ok("restore refuses a damaged backup", r.status !== 0 && !fs.existsSync(path.join(DATA, "r2", "recrutement.sqlite")), r.status + " " + r.stderr.slice(0, 200));

    /* ---------- Système tab: status, storage gauge and alert */
    await A.evaluate(async () => fetch("/api/admin/settings", { method: "PUT", headers: { "content-type": "application/json", "x-mc": "1" }, body: JSON.stringify({ storage_quota_mb: 10 }) }));
    await A.click('.side a[data-tab="overview"]'); await A.click('.side a[data-tab="systeme"]');
    ok("Système: version, last backup, errors", await waitFor(A, () => /Version/.test(document.getElementById("sys-etat")?.textContent || "") && /Dernière sauvegarde/.test(document.getElementById("sys-etat").textContent), 8000));
    ok("Système: storage gauge with its parts", await A.evaluate(() => /Espace utilisé/.test(document.getElementById("sys-storage").textContent) && /Base de données/.test(document.getElementById("sys-storage").textContent)));
    ok("Système: alert above 80 % (quota set to 10 MB)", await A.evaluate(() => !!document.getElementById("sys-storage-alert")));
    ok("Système: backup list shown", await A.evaluate(() => /documents/.test(document.getElementById("sys-backups").textContent)));

    /* ---------- logs: JSON lines, no personal data */
    const lg = fs.readFileSync(path.join(DATA, "db", "logs", "app.log"), "utf8");
    ok("logs: structured events (backup, retention, deletion)", /"event":"retention_anonymised"/.test(lg) && /"event":"candidate_deleted"/.test(lg) && lg.split("\n").filter(Boolean).every(l => { try { JSON.parse(l); return true; } catch { return false; } }));
    ok("logs: no e-mail address or name", !/@example\.com|Rania|Oldb/.test(lg));
    ok("no CSP violation in the whole journey", csp.length === 0, csp.join(" | "));
    ok("no JS errors", errors.length === 0, errors.join(" | "));
  } catch (e) { results.push("CRASH " + (e.stack || e)); }
  console.log(results.join("\n")); console.log("\n" + results.filter(r => r.startsWith("PASS")).length + "/" + results.length + " passed");
  if (results.some(r => !r.startsWith("PASS"))) console.log("\n--- server log ---\n" + log.slice(-3000));
  await browser.close(); srv.kill();
})();
