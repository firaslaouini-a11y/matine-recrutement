/* The ONLY write the platform may make in Odoo (decided by the administrator on 10 December 2026): change the job of an
   applicant (hr.applicant.job_id), when the recruiter reclassifies an application that asks for an internship.
   Switch ODOO_RECLASSEMENT_ENABLED (off by default). Nothing else can be written: one model, one method, one field.
   The read client (odoo-xmlrpc.js) stays read-only. Each write is checked by reading the applicant back. */
import { enc, dec, client as lecture } from "./odoo-xmlrpc.js";

export function makeOdooEcriture({ url, db, user, password, enabled, timeoutMs = 30000, fetchImpl = fetch }) {
  const base = String(url || "").replace(/\/+$/, "");
  const ok = () => !!(enabled && /^https?:\/\//.test(base) && db && user && password);
  async function rpc(endpoint, method, params) {
    const body = `<?xml version="1.0"?><methodCall><methodName>${method}</methodName><params>${params.map(p => `<param>${enc(p)}</param>`).join("")}</params></methodCall>`;
    const r = await fetchImpl(base + "/xmlrpc/2/" + endpoint, { method: "POST", headers: { "content-type": "text/xml" }, body, signal: AbortSignal.timeout(timeoutMs) });
    if (!r.ok) throw new Error(`HTTP ${r.status} sur /xmlrpc/2/${endpoint}`);
    return dec(await r.text());
  }
  // job_id of applicant `applicantId` set to `jobId`, then read back to check it
  async function changerPoste(applicantId, jobId) {
    if (!ok()) throw new Error("écriture dans Odoo désactivée (ODOO_RECLASSEMENT_ENABLED)");
    if (!Number.isInteger(applicantId) || applicantId <= 0 || !Number.isInteger(jobId) || jobId <= 0) throw new Error("identifiants Odoo invalides");
    const uid = await rpc("common", "authenticate", [db, user, password, {}]);
    if (!uid) throw new Error("connexion refusée par Odoo");
    const res = await rpc("object", "execute_kw", [db, uid, password, "hr.applicant", "write", [[applicantId], { job_id: jobId }]]);
    if (res !== true) throw new Error("Odoo n’a pas confirmé la modification");
    const [rec] = await lecture({ url, db, user, password, fetchImpl }).call("hr.applicant", "read", [[applicantId]], { fields: ["job_id"], context: { active_test: false } });
    const now = Array.isArray(rec?.job_id) ? rec.job_id[0] : rec?.job_id;
    if (now !== jobId) throw new Error("vérification : le poste lu dans Odoo n’est pas celui attendu");
    return { ok: true, job: Array.isArray(rec.job_id) ? rec.job_id[1] : String(jobId) };
  }
  return { changerPoste, actif: ok };
}
