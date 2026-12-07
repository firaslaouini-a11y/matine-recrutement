// Part 2, phase 0: scripts/odoo-audit.mjs against a FAKE Odoo 13 (local XML-RPC server, invented data). Checks the
// safety rules: production refused, read methods only, hr.applicant never read record by record (counts only), no
// candidate data in the output, and the audit content (stages with counts, custom x_ fields, templates, CV indexing).
const http = require("http"), path = require("path"), fs = require("fs"), os = require("os");
const { spawn } = require("child_process");
const results = []; const ok = (n, c, x) => results.push((c ? "PASS " : "FAIL ") + n + (!c && x !== undefined ? "  → " + String(x).slice(0, 400) : ""));
const SCRIPT = path.join(__dirname, "..", "scripts", "odoo-audit.mjs");

(async () => {
  const { checkTarget, enc, dec, READ_METHODS } = await import(require("url").pathToFileURL(SCRIPT).href);
  // ---- target rules
  ok("prod mymatine.com refusée", /PRODUCTION/.test(checkTarget("https://mymatine.com", "mymatine.com")));
  ok("www.mymatine.com refusée", /PRODUCTION/.test(checkTarget("https://www.mymatine.com/odoo", "mymatine.com")));
  ok("sous-domaine de prod sans « test » refusé", /sous-domaine/.test(checkTarget("https://erp.mymatine.com", "mymatine.com")));
  ok("copie de test acceptée (test.mymatine.com, autre domaine)", checkTarget("https://test.mymatine.com", "mymatine.com") === null && checkTarget("https://odoo-recette.exemple.tn", "mymatine.com") === null);
  ok("http refusé hors localhost", /https/.test(checkTarget("http://odoo.exemple.tn", "mymatine.com")) && checkTarget("http://localhost:8069", "mymatine.com") === null);
  ok("liste blanche : lecture seulement", [...READ_METHODS].sort().join() === "fields_get,read,read_group,search_count,search_read");

  // ---- fake Odoo 13
  const calls = [], deny = new Set();
  const F = (string, type, extra = {}) => ({ string, type, ...extra });
  const DATA = {
    "ir.model": { search_count: () => 1 },
    "ir.module.module": { search_read: () => [{ name: "hr_recruitment", shortdesc: "Recruitment", author: "Odoo S.A.", installed_version: "13.0.1.0" }, { name: "attachment_indexation", shortdesc: "Attachments List and Document Indexation", author: "Odoo S.A.", installed_version: "13.0.2.1" }, { name: "matine_custom", shortdesc: "Matine spécifique", author: "Matine Consulting", installed_version: "13.0.1.0" }] },
    "hr.recruitment.stage": { fields_get: () => ({ name: F("Nom", "char"), sequence: F("Séquence", "integer"), fold: F("Replié", "boolean"), job_ids: F("Postes", "many2many"), template_id: F("Modèle", "many2one") }),
      search_read: () => [{ id: 1, name: "Qualification initiale", sequence: 1, fold: false, job_ids: [], template_id: false }, { id: 2, name: "Entretien RH", sequence: 2, fold: false, job_ids: [3], template_id: [7, "Invitation entretien"] }, { id: 3, name: "Contrat signé", sequence: 9, fold: true, job_ids: [], template_id: false }] },
    "hr.applicant": { read_group: (args) => args[1][0] === "stage_id" ? [{ stage_id: [1, "Qualification initiale"], stage_id_count: 12 }, { stage_id: [2, "Entretien RH"], stage_id_count: 4 }] : args[1][0] === "job_id" ? [{ job_id: [3, "Consultant junior"], job_id_count: 16 }] : [{ source_id: false, source_id_count: 16 }],
      search_count: () => 16, fields_get: () => ({ partner_name: F("Nom", "char"), email_from: F("E-mail", "char"), stage_id: F("Étape", "many2one", { relation: "hr.recruitment.stage" }), x_studio_niveau: F("Niveau d'études", "selection", { required: false }) }) },
    "hr.job": { fields_get: () => ({ name: F("Poste", "char"), x_contrat: F("Type de contrat", "selection") }), search_count: () => 3 },
    "ir.model.fields": { search_read: (args) => args[0].some(d => d[2] === "hr.applicant") ? [{ name: "x_studio_niveau" }] : [{ name: "x_contrat" }] },
    "mail.template": { search_read: () => [{ id: 7, name: "Invitation entretien", model: "hr.applicant", subject: "Votre candidature ${object.job_id.name}" }] },
    "base.automation": { search_read: () => [{ name: "Accusé de réception", model_name: "hr.applicant", trigger: "on_create", state: "email", active: true }] },
    "ir.cron": { search_read: () => [{ name: "Mail: Email Queue Manager", interval_number: 1, interval_type: "minutes", active: true, model_id: [5, "mail.mail"] }, { name: "Facturation", interval_number: 1, interval_type: "days", active: true, model_id: [9, "account.move"] }] },
    "ir.attachment": { fields_get: () => ({ index_content: F("Texte indexé", "text") }), search_count: (args) => args[0].length === 1 ? 20 : args[0].length === 2 ? 15 : 11 },
  };
  const srv = http.createServer((req, res) => {
    let b = ""; req.on("data", d => b += d); req.on("end", () => {
      const method = /<methodName>([^<]+)<\/methodName>/.exec(b)[1], params = b.split("<param>").slice(1).map(c => dec("<param>" + c));
      let v;
      if (req.url.endsWith("/common")) v = method === "version" ? { server_version: "13.0-20210318", server_serie: "13.0", server_version_info: [13, 0, 0, "final", 0, ""] } : method === "authenticate" ? (params[2] === "bon" ? 6 : false) : null;
      else { const [, , , model, m, args, kw] = params; calls.push({ model, m, kw });
        if (deny.has(model)) return res.end(`<?xml version="1.0"?><methodResponse><fault>${enc({ faultCode: 4, faultString: "odoo.exceptions.AccessError: Sorry, you are not allowed to access this document." })}</fault></methodResponse>`);
        v = DATA[model]?.[m]?.(args, kw); if (v === undefined) v = []; }
      res.end(`<?xml version="1.0"?><methodResponse><params><param>${enc(v)}</param></params></methodResponse>`);
    });
  }).listen(0);
  const port = srv.address().port, envFile = path.join(os.tmpdir(), "odoo-audit-test.env");
  const run = (vars) => new Promise(r => { fs.writeFileSync(envFile, Object.entries(vars).map(([k, v]) => k + "=" + v).join("\n")); const env = { ...process.env, ODOO_TEST_ENV_FILE: envFile }; for (const k of ["ODOO_TEST_URL", "ODOO_TEST_DB", "ODOO_TEST_USER", "ODOO_TEST_PASSWORD", "ODOO_PROD_HOST"]) delete env[k]; const p = spawn(process.execPath, [SCRIPT], { env }); let o = "", e = ""; p.stdout.on("data", d => o += d); p.stderr.on("data", d => e += d); p.on("close", c => r({ c, o, e })); });
  // the values go through the env file only (loadEnvFile never overrides a variable already set)
  const base = { ODOO_TEST_URL: `http://localhost:${port}`, ODOO_TEST_DB: "copie_test", ODOO_TEST_USER: "audit" };
  let r = await run({ ...base, ODOO_TEST_URL: "https://mymatine.com", ODOO_TEST_PASSWORD: "bon" });
  ok("script : prod refusée avant toute connexion", r.c === 2 && /PRODUCTION/.test(r.e) && calls.length === 0, r.e);
  r = await run({ ...base, ODOO_TEST_PASSWORD: "mauvais" });
  ok("script : mauvais mot de passe, arrêt propre", r.c === 2 && /connexion refusée/.test(r.e), r.e);
  r = await run({ ...base, ODOO_TEST_PASSWORD: "bon" });
  let A = null; try { A = JSON.parse(r.o); } catch {}
  ok("audit produit", r.c === 0 && A, r.e || r.o.slice(0, 300));
  if (A) {
    ok("version 13.0 Community", A.version.serie === "13.0" && A.version.edition === "Community");
    ok("étapes avec nombre de candidatures", A.etapes.length === 3 && A.etapes[0].candidatures === 12 && A.etapes[1].modeleEmail === "Invitation entretien", JSON.stringify(A.etapes));
    ok("champs personnalisés x_ repérés (hr.applicant et hr.job)", A.champs["hr.applicant"].personnalises[0].champ === "x_studio_niveau" && A.champs["hr.job"].personnalises[0].champ === "x_contrat");
    ok("module spécifique repéré, attachment_indexation présent", A.modules.specifiques.some(m => m.nom === "matine_custom") && A.modules.attachmentIndexation === true);
    ok("CV : pièces jointes, PDF, texte indexé", A.cv.piecesJointesCandidats === 20 && A.cv.pdf === 15 && A.cv.pdfAvecTexteIndexe === 11);
    ok("tâches : seulement celles liées au recrutement et aux e-mails", A.taches.length === 1 && /Email Queue/.test(A.taches[0].nom));
  }
  // an ordinary recruiter account: no right on the scheduled tasks, automated actions and technical field list
  ["ir.cron", "base.automation", "ir.model.fields", "ir.module.module"].forEach(m => deny.add(m));
  r = await run({ ...base, ODOO_TEST_PASSWORD: "bon" }); let B = null; try { B = JSON.parse(r.o); } catch {}
  ok("compte sans droits d’administration : l’audit continue, les parties non lisibles sont signalées", r.c === 0 && B && B.taches.erreur === "accès refusé avec ce compte" && B.partiesNonLues.sort().join() === "actionsAutomatisees,modules,taches" && B.etapes.length === 3 && B.champs["hr.applicant"].personnalises.some(c => c.champ === "x_studio_niveau"), r.e || JSON.stringify(B?.partiesNonLues));
  deny.clear();
  ok("aucune lecture de fiche candidat (hr.applicant : comptages et regroupements seulement)", calls.filter(c => c.model === "hr.applicant").every(c => ["search_count", "read_group", "fields_get"].includes(c.m)), JSON.stringify(calls.filter(c => c.model === "hr.applicant")));
  ok("seules des méthodes de lecture ont été appelées", calls.every(c => READ_METHODS.has(c.m)), [...new Set(calls.map(c => c.m))].join());
  srv.close(); fs.rmSync(envFile, { force: true });
  console.log(results.join("\n")); console.log("\n" + results.filter(x => x.startsWith("PASS")).length + "/" + results.length + " passed");
})().catch(e => { console.log("CRASH " + (e.stack || e)); console.log("\n0/1 passed"); });
