// 4.17.0: e-mail « fin de parcours » sent by the platform when a dossier becomes « termine » (once, never for a demo
// dossier, recruiter's template used); no account offer on the final screen. Invented people only.
const path = require("path"), fs = require("fs");
const { spawn } = require("child_process");
const { DatabaseSync } = require("node:sqlite");
const APP = path.join(__dirname, ".."), DATA = path.join(__dirname, "lot-aj-data"), OUT = path.join(DATA, "outbox");
const PORT = 3185, BASE = `http://localhost:${PORT}`, PW = "MotDePasseTest-2026-long";
const results = []; const ok = (n, c, x) => results.push((c ? "PASS " : "FAIL ") + n + (!c && x !== undefined ? "  → " + String(x).slice(0, 400) : ""));
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

(async () => {
  let s = null;
  try {
    fs.rmSync(DATA, { recursive: true, force: true }); fs.mkdirSync(DATA);
    const ENV = { ...process.env, DATA_DIR: DATA, ADMIN_PASSWORD: PW, ADMIN_USER: "recruteur", ANTHROPIC_API_KEY: "", COOKIE_SECURE: "false", PORT: String(PORT), MAIL_OUTBOX: OUT,
      PIPELINE_V2_ENABLED: "true", INTERVIEWERS_ENABLED: "false", ODOO_ENABLED: "", KANBAN_ENABLED: "false", CANDIDAT_LIEN_SEUL_ENABLED: "true" };
    s = spawn(process.execPath, [path.join(APP, "server.js")], { cwd: APP, env: ENV });
    for (let i = 0; i < 60; i++) { await sleep(250); if (await fetch(BASE + "/health").then(r => r.ok).catch(() => false)) break; }
    const x0 = await fetch(BASE + "/api/login", { method: "POST", headers: { "content-type": "application/json", "x-mc": "1" }, body: JSON.stringify({ user: "recruteur", password: PW }) });
    const H = { cookie: x0.headers.get("set-cookie").split(";")[0], "content-type": "application/json", "x-mc": "1" };
    const w = (op, p, data) => fetch(BASE + "/api/db", { method: "POST", headers: H, body: JSON.stringify({ op, path: p, data }) }).then(r => r.status);
    const doc = (p) => { const d = new DatabaseSync(path.join(DATA, "recrutement.sqlite"), { readOnly: true }); const r = d.prepare("SELECT data FROM docs WHERE path = ?").get(p); d.close(); return r ? JSON.parse(r.data) : null; };
    const mails = () => fs.existsSync(OUT) ? fs.readdirSync(OUT).map(f => fs.readFileSync(path.join(OUT, f), "utf8")) : [];
    const dec = (m) => { const sub = /Subject: =\?UTF-8\?B\?([^?]+)\?=/.exec(m); return { subject: sub ? Buffer.from(sub[1], "base64").toString() : (/Subject: (.*)/.exec(m) || [])[1], body: m.split("\r\n\r\n").slice(1).join("\r\n\r\n") }; };
    await w("set", "campagnes/campJ", { titre: "Odoo · Stagiaire (Intern)", active: true, typeContrat: "stage_pfe" });
    const U = "b".repeat(32), P = `dossiers/${U}/c/campJ`;
    await w("set", P, { uid: U, campagneId: "campJ", prenom: "Selma", nom: "FICTIVE", email: "selma.f@exemple.tn", statut: "entretien" });
    ok("pas d'e-mail avant la fin du parcours", mails().length === 0);
    await w("update", P, { statut: "termine", termineAt: new Date().toISOString() });
    for (let i = 0; i < 20 && !mails().length; i++) await sleep(150);
    const M = mails();
    ok("fin du parcours : un e-mail envoyé au candidat", M.length === 1 && M[0].includes("To: <selma.f@exemple.tn>"), M.length);
    const m = dec(M[0] || "");
    ok("objet et texte du modèle « fin de parcours », variables remplies", /parcours terminé/.test(m.subject || "") && /Bonjour Selma/.test(m.body) && /« Stagiaire \(Intern\) »/.test(m.body) && !/\{[a-z_]+\}/.test(m.body), JSON.stringify(m).slice(0, 300));
    for (let i = 0; i < 20 && doc(P)?.mailFinParcours?.statut !== "envoye"; i++) await sleep(100);
    ok("noté sur le dossier (envoyé)", doc(P)?.mailFinParcours?.statut === "envoye", JSON.stringify(doc(P)?.mailFinParcours));
    await w("update", P, { statut: "entretien" }); await w("update", P, { statut: "termine" }); await sleep(600);
    ok("une seule fois par dossier", mails().length === 1, mails().length);
    // the recruiter's template
    const r = await fetch(BASE + "/api/admin/avis/modeles", { method: "PUT", headers: H, body: JSON.stringify({ modeles: { fin_parcours: { objet: "Merci {prenom}", corps: "Bonjour {prenom}, c'est fini. {signature}" } } }) });
    ok("modèle modifiable par le recruteur", r.status === 200, r.status);
    const U2 = "c".repeat(32), P2 = `dossiers/${U2}/c/campJ`;
    await w("set", P2, { uid: U2, campagneId: "campJ", prenom: "Nabil", nom: "FICTIF", email: "nabil.f@exemple.tn", statut: "entretien" });
    await w("update", P2, { statut: "termine" });
    for (let i = 0; i < 20 && mails().length < 2; i++) await sleep(150);
    ok("modèle du recruteur utilisé", mails().some(x => dec(x).subject === "Merci Nabil" && /c'est fini/.test(dec(x).body)));
    const U3 = "d".repeat(32), P3 = `dossiers/${U3}/c/campJ`;
    await w("set", P3, { uid: U3, campagneId: "campJ", prenom: "Demo", nom: "DEMO", email: "demo@exemple.tn", statut: "entretien", demo: true });
    await w("update", P3, { statut: "termine" }); await sleep(600);
    ok("jamais pour un dossier de démonstration", !mails().some(x => x.includes("demo@exemple.tn")));
    const page = fs.readFileSync(path.join(APP, "Matine Consulting · Recrutement IA.html"), "utf8");
    ok("écran final : plus de « Créer mon compte pour suivre ma candidature »", !page.includes("Créer mon compte pour suivre ma candidature") && page.includes("Un e-mail de confirmation vous est envoyé"));
  } catch (e) { results.push("CRASH " + (e.stack || e)); }
  if (s) s.kill();
  console.log(results.join("\n")); console.log("\n" + results.filter(x => x.startsWith("PASS")).length + "/" + results.length + " passed");
})();
