/* Avis sur le CV (lot 2), recruiter side only. The platform proposes, the recruiter validates or corrects (one by one or
   in a batch he ticked). The opinion is never shown to the candidate. */
import { STATUTS } from "../avis-cv.js";
import { FINAUX } from "../avis-store.js";
import { MODELES_DEFAUT, VARIABLES, modelesDe, nettoyer } from "../modeles-email.js";

export async function routeAvis(ctx, req, res, url, p, who) {
  const { ADMIN_USER, APP_KEY_RE, AVIS, fail, json, limited, readJson } = ctx;
  if (!who.admin) return fail(res, 401, "not_granted");
  const bad = (message) => json(res, 400, { error: { code: "invalid_argument", message } });
  // every application with its opinion (proposed on the fly when missing), and the referentials in use
  if (p === "/api/admin/avis" && req.method === "GET") {
    // with, for each, the personal link (lot 4) and the booking of the interview with Lina
    const base = (ctx.publicBase ? ctx.publicBase(req) : "").replace(/\/+$/, "");
    const enrich = (a) => { const l = ctx.PARCOURS?.lienDe(a.key), r = ctx.PARCOURS?.rdvOf(a.key);
      return { ...a, lien: l && l.expires_at > Date.now() ? { url: base + "/l/" + l.token, expiresAt: l.expires_at, ouvertAt: l.ouvert_at } : l ? { expire: true } : null, rdv: r }; };
    const key = url.searchParams.get("key");
    if (key) { if (!APP_KEY_RE.test(key)) return bad("dossier invalide"); const a = AVIS.row(key) || AVIS.proposer(key); if (!a) return fail(res, 404, "not_found"); return json(res, 200, { ...enrich(a), historique: AVIS.historique(key), statuts: STATUTS }); }
    return json(res, 200, { statuts: STATUTS, referentiels: AVIS.referentiels(), items: AVIS.liste().map(enrich) });
  }
  // a new personal link (the former one expired, or was given to the wrong person)
  if (p === "/api/admin/lien" && req.method === "POST") {
    const b = await readJson(req, 2048), key = String(b.key || ""); if (!APP_KEY_RE.test(key)) return bad("dossier invalide");
    const l = ctx.PARCOURS.lienPour(key, { renouveler: !!b.renouveler }); if (!l) return fail(res, 404, "not_found");
    const base = ctx.publicBase ? ctx.publicBase(req) : "";
    return json(res, 200, { url: base.replace(/\/+$/, "") + "/l/" + l.token, expiresAt: l.expiresAt });
  }
  // propose again (after a CV text was added, or the referentials changed)
  if (p === "/api/admin/avis/recalculer" && req.method === "POST") {
    const b = await readJson(req, 4096), key = String(b.key || "");
    if (!APP_KEY_RE.test(key)) return bad("dossier invalide");
    const a = AVIS.proposer(key, { force: true }); if (!a) return fail(res, 404, "not_found");
    return json(res, 200, a);
  }
  // validation: { keys: [...], statut?: eligible | non_eligible (correction; absent = confirm the proposal), motif? }
  if (p === "/api/admin/avis/valider" && req.method === "POST") {
    if (limited("avis-valider", 60, 60000)) return fail(res, 429, "rate_limited");
    const b = await readJson(req, 64 * 1024), keys = Array.isArray(b.keys) ? [...new Set(b.keys.map(String))] : [];
    if (!keys.length || keys.length > 200) return bad("de 1 à 200 dossiers");
    if (keys.some(k => !APP_KEY_RE.test(k))) return bad("dossier invalide");
    if (b.statut != null && !FINAUX.includes(b.statut)) return bad("statut : eligible ou non_eligible");
    const par = ADMIN_USER || "recruteur";
    const resultats = keys.map(k => AVIS.valider(k, { statut: b.statut || null, motif: b.motif, par }));
    return json(res, 200, { ok: true, valides: resultats.filter(r => r.ok).length, refuses: resultats.filter(r => r.erreur), resultats });
  }
  if (p === "/api/admin/avis/referentiels/recharger" && req.method === "POST") return json(res, 200, AVIS.recharger());
  // the e-mail templates the recruiter edits (invitation, refusal, confirmation of the slot), with their variables
  if (p === "/api/admin/avis/modeles") {
    const get = () => ctx.db.prepare("SELECT v FROM settings WHERE k = 'modeles_email'").get()?.v || null;
    if (req.method === "GET") return json(res, 200, { modeles: modelesDe(get()), defaut: MODELES_DEFAUT, variables: VARIABLES });
    if (req.method === "PUT") {
      const b = await readJson(req, 64 * 1024), { modeles, erreurs } = nettoyer(b.modeles || {});
      if (erreurs.length) return bad(erreurs.join(" ; "));
      ctx.db.prepare("INSERT INTO settings(k, v) VALUES('modeles_email', ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v").run(JSON.stringify(modeles));
      ctx.journal(ADMIN_USER || "recruteur", "modeles_email", "-", "modèles d’e-mails modifiés : " + (Object.keys(modeles).join(", ") || "retour aux modèles par défaut"));
      return json(res, 200, { modeles: modelesDe(JSON.stringify(modeles)) });
    }
  }
  // the recruiter allows a second interview to the same person (another dossier already passed it), or withdraws it
  if (p === "/api/admin/avis/autoriser-second" && req.method === "POST") {
    const b = await readJson(req, 2048), m = APP_KEY_RE.exec(String(b.key || "")); if (!m) return bad("dossier invalide");
    const dp = `dossiers/${m[1]}/c/${m[2]}`, d = ctx.docData(dp); if (!d) return fail(res, 404, "not_found");
    const n = { ...d }; if (b.autoriser === false) delete n.doublonAutorise; else n.doublonAutorise = new Date().toISOString();
    ctx.q.put.run(dp, dp.split("/").slice(0, -1).join("/"), JSON.stringify(n), Date.now()); ctx.bump();
    ctx.journal(ADMIN_USER || "recruteur", "doublon_autorise", ctx.opaqueId(m[1] + "__" + m[2], ctx.ADMIN_PASSWORD), b.autoriser === false ? "second entretien de nouveau bloqué" : "second entretien autorisé (même personne, autre dossier)");
    return json(res, 200, { ok: true, doublonAutorise: n.doublonAutorise || null });
  }
  // the recruiter opened the confirmation e-mail of a booked slot (lot 4): kept until the candidate changes his slot
  if (p === "/api/admin/avis/confirmation" && req.method === "POST") {
    const b = await readJson(req, 2048), key = String(b.key || ""); if (!APP_KEY_RE.test(key)) return bad("dossier invalide");
    const r = ctx.db.prepare("UPDATE rdv_lina SET confirmation_at = ? WHERE key = ? AND annule_at IS NULL").run(Date.now(), key);
    if (!r.changes) return fail(res, 404, "not_found");
    ctx.journal(ADMIN_USER || "recruteur", "rdv_confirmation", ctx.opaqueId(key, ctx.ADMIN_PASSWORD), "e-mail de confirmation du créneau ouvert dans la messagerie du recruteur");
    return json(res, 200, { ok: true });
  }
  return fail(res, 404, "not_found");
}
