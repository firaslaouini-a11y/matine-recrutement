#!/usr/bin/env node
/* Audit of the Odoo TEST COPY, READ ONLY (part 2, phase 0). Runs on the recruiter's PC only.
     node scripts/odoo-audit.mjs            → JSON on stdout (structure and counts, never a candidate's data)
   Connection: .env.odoo-test (never in Git, never deployed), filled in by the administrator himself:
     ODOO_TEST_URL=https://<test copy>    ODOO_TEST_DB=<database>    ODOO_TEST_USER=<technical user>    ODOO_TEST_PASSWORD=<…>
   Safety, enforced here and not left to good will:
   - the production address is refused (ODOO_PROD_HOST, default mymatine.com, and its sub-domains are refused too
     unless the host contains "test" or "staging");
   - only read methods are callable: search_read, read, search_count, fields_get, read_group (a fixed allow-list);
   - hr.applicant is NEVER read record by record: counts and groupings by stage only. No name, e-mail, phone, CV or
     message body is requested; mail templates: name, model and subject only.
   Odoo 13: XML-RPC (/xmlrpc/2/common, /xmlrpc/2/object), login and password (API keys exist from Odoo 14). */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const ENV_FILE = process.env.ODOO_TEST_ENV_FILE || path.join(ROOT, ".env.odoo-test");
if (fs.existsSync(ENV_FILE)) process.loadEnvFile(ENV_FILE);
const URL_ = String(process.env.ODOO_TEST_URL || "").replace(/\/+$/, ""), DB = process.env.ODOO_TEST_DB || "", USER = process.env.ODOO_TEST_USER || "", PASS = process.env.ODOO_TEST_PASSWORD || "";
const PROD = String(process.env.ODOO_PROD_HOST || "mymatine.com").toLowerCase();
const die = (m) => { console.error("REFUSÉ : " + m); process.exit(2); };

export function checkTarget(url, prod = PROD) {
  let u; try { u = new URL(url); } catch { return "ODOO_TEST_URL manquante ou invalide (à renseigner dans .env.odoo-test)"; }
  const h = u.hostname.toLowerCase();
  if (h === prod || h === "www." + prod) return `adresse de PRODUCTION refusée (${h}) : l’audit se fait uniquement sur la copie de test`;
  if (h.endsWith("." + prod) && !/test|staging|recette/.test(h)) return `sous-domaine de la production refusé (${h}) : utilisez l’adresse de la copie de test`;
  if (u.protocol !== "https:" && !["localhost", "127.0.0.1"].includes(h)) return "https obligatoire (sauf localhost)";
  return null;
}

/* ---- XML-RPC: the shared read-only client (odoo-xmlrpc.js) */
import { enc, dec, READ_METHODS, client } from "../odoo-xmlrpc.js";
export { enc, dec, READ_METHODS };
// hr.applicant: only counts and groupings, never records
const NO_RECORDS = new Set(["hr.applicant", "mail.message", "res.partner", "ir.attachment"]);
const C = client({ url: URL_, db: DB, user: USER, password: PASS });
async function call(model, method, args = [], kw = {}) {
  if (NO_RECORDS.has(model) && !["search_count", "read_group", "fields_get"].includes(method)) throw new Error(`${model} : seuls les comptages sont autorisés`);
  return C.call(model, method, args, kw);
}
const has = async (model) => (await call("ir.model", "search_count", [[["model", "=", model]]])) > 0;

async function main() {
  const bad = checkTarget(URL_); if (bad) die(bad);
  if (!DB || !USER || !PASS) die("ODOO_TEST_DB, ODOO_TEST_USER et ODOO_TEST_PASSWORD sont à renseigner dans .env.odoo-test (par vous, jamais dans Git)");
  const version = await C.version();
  try { await C.login(); } catch (e) { die(e.auth ? "connexion refusée par la copie de test (utilisateur ou mot de passe)" : e.message); }
  const out = { genereLe: new Date().toISOString(), cible: new URL(URL_).hostname, base: DB, version: { serveur: version.server_version, serie: version.server_serie, edition: version.server_version_info?.[5] === "e" ? "Enterprise" : "Community" } };

  // each part is read on its own: a part this account may not read is noted, the others go on (an ordinary
  // recruiter account cannot read the scheduled tasks or the automated actions, for instance)
  const part = async (k, fn) => { try { out[k] = await fn(); } catch (e) { out[k] = { erreur: /access|accès|droit|not allowed|AccessError/i.test(e.message) ? "accès refusé avec ce compte" : e.message }; (out.partiesNonLues ??= []).push(k); } };
  // modules
  await part("modules", async () => {
  const mods = await call("ir.module.module", "search_read", [[["state", "=", "installed"]]], { fields: ["name", "shortdesc", "author", "installed_version"] });
  const core = /odoo s\.?a\.?|openerp/i;
  return { installes: mods.length,
    recrutement: mods.filter(m => /hr_recruitment|website_hr|hr_skills|survey|attachment_indexation|base_automation|mail|hr$/.test(m.name)).map(m => ({ nom: m.name, version: m.installed_version })),
    attachmentIndexation: mods.some(m => m.name === "attachment_indexation"), baseAutomation: mods.some(m => m.name === "base_automation"), siteEmplois: mods.some(m => m.name === "website_hr_recruitment"),
    specifiques: mods.filter(m => !core.test(m.author || "")).map(m => ({ nom: m.name, titre: m.shortdesc, auteur: m.author || "", version: m.installed_version })) };
  });

  // recruitment stages
  await part("etapes", async () => {
  const stF = await call("hr.recruitment.stage", "fields_get", [], { attributes: ["type"] });
  const stFields = ["name", "sequence", "fold", "job_ids", "hired_stage", "template_id"].filter(f => stF[f]);
  const stages = await call("hr.recruitment.stage", "search_read", [[]], { fields: stFields, order: "sequence, id" });
  const perStage = await call("hr.applicant", "read_group", [[], ["stage_id"], ["stage_id"]], { lazy: true });
  const cnt = new Map(perStage.map(g => [Array.isArray(g.stage_id) ? g.stage_id[0] : g.stage_id, g.stage_id_count ?? g.__count]));
  return stages.map(s => ({ id: s.id, nom: s.name, sequence: s.sequence, repliee: !!s.fold, postes: Array.isArray(s.job_ids) ? s.job_ids.length : 0, embauche: s.hired_stage ?? null, modeleEmail: Array.isArray(s.template_id) ? s.template_id[1] : null, candidatures: cnt.get(s.id) || 0 }));
  });

  // fields of hr.applicant and hr.job: custom ones (Studio x_, manual) in detail, the others by name only
  const fieldsOf = async (model) => {
    const all = await call(model, "fields_get", [], { attributes: ["string", "type", "required", "relation", "store"] });
    let manual = new Set(); try { manual = new Set((await call("ir.model.fields", "search_read", [[["model", "=", model], ["state", "=", "manual"]]], { fields: ["name"] })).map(f => f.name)); } catch {} // without that right: the x_ fields only
    return { total: Object.keys(all).length, standard: Object.keys(all).filter(k => !manual.has(k) && !k.startsWith("x_")).sort(),
      personnalises: Object.entries(all).filter(([k]) => manual.has(k) || k.startsWith("x_")).map(([k, f]) => ({ champ: k, libelle: f.string, type: f.type, obligatoire: !!f.required, relation: f.relation || null, stocke: f.store !== false })) };
  };
  await part("champs", async () => ({ "hr.applicant": await fieldsOf("hr.applicant"), "hr.job": await fieldsOf("hr.job") }));

  // mail templates, automated actions, crons
  await part("modelesEmail", () => call("mail.template", "search_read", [[["model", "in", ["hr.applicant", "hr.job"]]]], { fields: ["name", "model", "subject"] }).then(r => r.map(t => ({ id: t.id, nom: t.name, modele: t.model, objet: t.subject }))));
  await part("actionsAutomatisees", async () => (await has("base.automation"))
    ? (await call("base.automation", "search_read", [[["model_name", "in", ["hr.applicant", "hr.job"]]]], { fields: ["name", "model_name", "trigger", "state", "active"], context: { active_test: false } })).map(a => ({ nom: a.name, modele: a.model_name, declencheur: a.trigger, action: a.state, active: a.active }))
    : "module base_automation non installé");
  await part("taches", async () => (await call("ir.cron", "search_read", [[]], { fields: ["name", "interval_number", "interval_type", "active", "model_id"], context: { active_test: false } }))
    .filter(c => /recruit|applicant|hr\.|mail|attachment|index/i.test(c.name + " " + (Array.isArray(c.model_id) ? c.model_id[1] : "")))
    .map(c => ({ nom: c.name, toutes: `${c.interval_number} ${c.interval_type}`, active: c.active, modele: Array.isArray(c.model_id) ? c.model_id[1] : null })));

  // CVs: attachments linked to applicants, indexed text present or not (counts only)
  await part("cv", async () => { const attF = await call("ir.attachment", "fields_get", [], { attributes: ["type"] });
  return { piecesJointesCandidats: await call("ir.attachment", "search_count", [[["res_model", "=", "hr.applicant"]]]),
    pdf: await call("ir.attachment", "search_count", [[["res_model", "=", "hr.applicant"], ["mimetype", "=", "application/pdf"]]]),
    champIndexContent: !!attF.index_content,
    pdfAvecTexteIndexe: attF.index_content ? await call("ir.attachment", "search_count", [[["res_model", "=", "hr.applicant"], ["mimetype", "=", "application/pdf"], ["index_content", "!=", false]]]) : null }; });

  // volumes
  const y = new Date(Date.now() - 365 * 864e5).toISOString().slice(0, 19).replace("T", " ");
  await part("volumes", async () => ({ candidatures: await call("hr.applicant", "search_count", [[]]), archivees: await call("hr.applicant", "search_count", [[["active", "=", false]]], { context: { active_test: false } }),
    creees12DerniersMois: await call("hr.applicant", "search_count", [[["create_date", ">=", y]]]), postes: await call("hr.job", "search_count", [[]]),
    parPoste: (await call("hr.applicant", "read_group", [[], ["job_id"], ["job_id"]], { lazy: true })).map(g => ({ poste: Array.isArray(g.job_id) ? g.job_id[1] : "(sans poste)", candidatures: g.job_id_count ?? g.__count })),
    parSource: await has("utm.source") ? (await call("hr.applicant", "read_group", [[], ["source_id"], ["source_id"]], { lazy: true })).map(g => ({ source: Array.isArray(g.source_id) ? g.source_id[1] : "(aucune)", candidatures: g.source_id_count ?? g.__count })) : null }));
  process.stdout.write(JSON.stringify(out, null, 1) + "\n");
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch(e => die(e.message));
