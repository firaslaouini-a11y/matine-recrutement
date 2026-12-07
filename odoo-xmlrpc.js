/* Minimal XML-RPC client for Odoo 13 (/xmlrpc/2/common, /xmlrpc/2/object), no dependency. READ ONLY by construction:
   execute_kw only accepts the methods of READ_METHODS (a fixed allow-list); there is no way to call create, write,
   unlink or any other method through this module. Shared by scripts/odoo-audit.mjs and odoo-sync.js (part 2). */
export const READ_METHODS = new Set(["search_read", "read", "search_count", "fields_get", "read_group"]);

const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
export function enc(v) {
  if (v === null || v === undefined) return "<value><boolean>0</boolean></value>";
  if (typeof v === "boolean") return `<value><boolean>${v ? 1 : 0}</boolean></value>`;
  if (typeof v === "number") return Number.isInteger(v) ? `<value><int>${v}</int></value>` : `<value><double>${v}</double></value>`;
  if (Array.isArray(v)) return `<value><array><data>${v.map(enc).join("")}</data></array></value>`;
  if (typeof v === "object") return `<value><struct>${Object.entries(v).map(([k, x]) => `<member><name>${esc(k)}</name>${enc(x)}</member>`).join("")}</struct></value>`;
  return `<value><string>${esc(v)}</string></value>`;
}
const unesc = (s) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16))).replace(/&amp;/g, "&");
// decodes a methodResponse (or a "<param>…" fragment); a <fault> becomes an Error. base64 values are kept as strings.
export function dec(xml) {
  let i = 0; const s = xml;
  const skip = () => { while (i < s.length && /\s/.test(s[i])) i++; };
  const tag = () => { skip(); const m = /^<(\/?)([A-Za-z0-9_.]+)\s*(\/?)>/.exec(s.slice(i, i + 64)); if (!m) throw new Error("réponse XML-RPC illisible"); i += m[0].length; return { close: !!m[1], name: m[2], self: !!m[3] }; };
  const text = (end) => { const j = s.indexOf("</" + end + ">", i); if (j < 0) throw new Error("XML-RPC tronqué"); const t = s.slice(i, j); i = j + end.length + 3; return unesc(t); };
  function value() {
    const t = tag(); if (t.name !== "value") throw new Error("value attendu");
    if (t.self) return "";
    skip();
    if (s.startsWith("</value>", i)) { i += 8; return ""; }
    if (s[i] !== "<") return text("value");
    const k = tag(); let v;
    if (k.self) v = k.name === "nil" ? null : k.name === "array" ? [] : k.name === "struct" ? {} : "";
    else if (k.name === "string") v = text("string");
    else if (["int", "i4", "i8"].includes(k.name)) v = parseInt(text(k.name), 10);
    else if (k.name === "double") v = parseFloat(text("double"));
    else if (k.name === "boolean") v = text("boolean").trim() === "1";
    else if (k.name === "nil") { v = null; tag(); }
    else if (k.name === "dateTime.iso8601") v = text("dateTime.iso8601");
    else if (k.name === "base64") v = text("base64").replace(/\s+/g, "");
    else if (k.name === "array") { const d = tag(); v = []; if (!d.self) { skip(); while (!s.startsWith("</data>", i)) { v.push(value()); skip(); } tag(); } tag(); }
    else if (k.name === "struct") { v = {}; skip(); while (!s.startsWith("</struct>", i)) { tag(); tag(); const n = text("name"); v[n] = value(); tag(); skip(); } tag(); }
    else throw new Error("type XML-RPC inconnu : " + k.name);
    tag(); return v;
  }
  const f = s.indexOf("<fault>");
  if (f >= 0) { i = f + 7; const v = value(); const msg = String(v.faultString || "erreur").split("\n").filter(Boolean); // only the kind of error, never its text (Odoo may quote field values in it)
    const kind = (/\b(AccessDenied|AccessError|MissingError|ValidationError|UserError|ValueError|KeyError|TypeError)\b/.exec(String(v.faultString || "")) || [])[1] || "erreur";
    throw Object.assign(new Error("Odoo : " + kind), { odooFault: true, kind, access: /^Access/.test(kind), missing: kind === "MissingError" }); }
  i = s.indexOf("<param>"); if (i < 0) throw new Error("réponse XML-RPC sans valeur"); i += 7; return value();
}

/* client({ url, db, user, password, timeoutMs, maxBytes }) → { version(), login(), call(model, method, args, kw) } */
export function client({ url, db, user, password, timeoutMs = 30000, maxBytes = 12 << 20, fetchImpl = fetch }) {
  const base = String(url || "").replace(/\/+$/, "");
  let uid = null;
  async function rpc(endpoint, method, params) {
    const body = `<?xml version="1.0"?><methodCall><methodName>${method}</methodName><params>${params.map(p => `<param>${enc(p)}</param>`).join("")}</params></methodCall>`;
    const r = await fetchImpl(base + "/xmlrpc/2/" + endpoint, { method: "POST", headers: { "content-type": "text/xml" }, body, signal: AbortSignal.timeout(timeoutMs) });
    if (!r.ok) throw new Error(`HTTP ${r.status} sur /xmlrpc/2/${endpoint}`);
    const len = Number(r.headers.get("content-length") || 0); if (len > maxBytes) throw new Error("réponse d’Odoo trop volumineuse");
    const chunks = []; let size = 0;
    for await (const c of r.body) { size += c.length; if (size > maxBytes) { try { await r.body.cancel(); } catch {} throw new Error("réponse d’Odoo trop volumineuse"); } chunks.push(c); }
    return dec(Buffer.concat(chunks.map(c => Buffer.from(c))).toString("utf8"));
  }
  return {
    version: () => rpc("common", "version", []),
    async login() { uid = await rpc("common", "authenticate", [db, user, password, {}]); if (!uid) throw Object.assign(new Error("connexion refusée par Odoo (identifiant ou mot de passe)"), { auth: true }); return uid; },
    async call(model, method, args = [], kw = {}) {
      if (!READ_METHODS.has(method)) throw new Error("méthode refusée (lecture seule) : " + method);
      if (!uid) await this.login();
      return rpc("object", "execute_kw", [db, uid, password, model, method, args, kw]);
    },
  };
}
