/* Parcours du candidat reçu d'Odoo (lot 4): a PERSONAL LINK (no account) and the booking of the interview with Lina.
   - lien personnel: /l/<token>, valid 14 days, created when the recruiter validates the opinion « éligible »; opening it
     ties this browser to the candidate's dossier (cookie mc_id) and leads to the journey;
   - booking, as in the proposed application: « Passer mon entretien aujourd'hui » (no appointment, within the daily cap)
     or « Choisir une date et une heure » among the slots of the campaign (« Disponible » / « Complet »);
   - the interview opens during the booked slot (10 minutes early allowed); the candidate keeps a calendar file (.ics);
   - nothing is sent by the platform (no e-mail), nothing is written to Odoo. */
import crypto from "node:crypto";

export const LIEN_JOURS = 14;
// default slots of a campaign (campaign.creneauxLina overrides): weekdays, 9:00–17:00 (Tunis), one-hour slots, 3 per slot
export const CRENEAUX_DEFAUT = { jours: [1, 2, 3, 4, 5], debut: "09:00", fin: "17:00", dureeMin: 60, capacite: 3, joursAvance: 14, delaiMinH: 2 };
const TZ_OFFSET_MIN = 60; // Africa/Tunis: UTC+1, no daylight saving
const KEY_RE = /^([a-f0-9]{32})__([A-Za-z0-9_-]{1,64})$/;

export function makeParcours({ db, docData, now = () => Date.now(), journal = () => {}, opaque = (k) => k, publicBase = () => "", oralCap = () => 20 }) {
  const lienRow = (token) => db.prepare("SELECT * FROM liens_candidat WHERE token = ?").get(token) || null;
  // the valid link of a dossier, created when missing or expired; renouveler: a new one, the former one is disabled
  function lienPour(key, { renouveler = false } = {}) {
    if (!KEY_RE.test(String(key))) return null;
    const t = now(), cur = db.prepare("SELECT * FROM liens_candidat WHERE key = ? AND expires_at > ? AND revoque_at IS NULL ORDER BY created_at DESC LIMIT 1").get(key, t);
    if (cur && !renouveler) return { token: cur.token, expiresAt: cur.expires_at, url: url(cur.token) };
    // the former link stops working, and so does every browser that opened it (revoque_at, checked by accesValide)
    if (renouveler) db.prepare("UPDATE liens_candidat SET expires_at = MIN(expires_at, ?), revoque_at = ? WHERE key = ? AND revoque_at IS NULL").run(t, t, key);
    const token = crypto.randomBytes(24).toString("base64url"), exp = t + LIEN_JOURS * 864e5;
    db.prepare("INSERT INTO liens_candidat(token, key, created_at, expires_at) VALUES(?, ?, ?, ?)").run(token, key, t, exp);
    journal("recruteur", "lien_candidat", opaque(key), `lien personnel créé (valable ${LIEN_JOURS} jours)`);
    return { token, expiresAt: exp, url: url(token) };
  }
  const url = (token) => String(publicBase() || "").replace(/\/+$/, "") + "/l/" + token;
  // opening the link: the dossier it gives access to (or why not)
  function ouvrir(token) {
    if (!/^[A-Za-z0-9_-]{20,64}$/.test(String(token || ""))) return { erreur: "lien invalide" };
    const r = lienRow(token); if (!r) return { erreur: "lien invalide" };
    if (r.expires_at <= now()) return { erreur: "lien expiré", key: r.key };
    const [, uid, camp] = KEY_RE.exec(r.key) || [];
    if (!uid || !docData(`dossiers/${uid}/c/${camp}`)) return { erreur: "dossier introuvable" };
    if (r.revoque_at) return { erreur: "lien expiré", key: r.key };
    if (!r.ouvert_at) db.prepare("UPDATE liens_candidat SET ouvert_at = ? WHERE token = ?").run(now(), token);
    return { key: r.key, uid, camp, acces: empreinte(token) };
  }
  // the browser that opened a link keeps its fingerprint (cookie mc_lien): access to a dossier received from Odoo needs a
  // link of this dossier that was not revoked (expiry only stops opening it in a new browser; a booked slot stays reachable)
  const empreinte = (token) => crypto.createHash("sha256").update("lien:" + token).digest("hex");
  function accesValide(uid, acces) {
    if (!/^[a-f0-9]{64}$/.test(String(acces || ""))) return false;
    return db.prepare("SELECT token FROM liens_candidat WHERE key LIKE ? AND revoque_at IS NULL").all(uid + "__%").some(r => empreinte(r.token) === acces);
  }
  const lienDe = (key) => db.prepare("SELECT token, created_at, expires_at, ouvert_at, revoque_at FROM liens_candidat WHERE key = ? ORDER BY created_at DESC LIMIT 1").get(key) || null;

  // ---- slots (times in ms UTC; days and hours are those of Tunis)
  const cfgOf = (camp) => ({ ...CRENEAUX_DEFAUT, ...(docData("campagnes/" + camp)?.creneauxLina || {}) });
  const hm = (s) => { const [h, m] = String(s).split(":").map(Number); return (h || 0) * 60 + (m || 0); };
  const dayStartUtc = (t) => { const local = t + TZ_OFFSET_MIN * 60e3; return local - (local % 864e5) - TZ_OFFSET_MIN * 60e3; }; // Tunis midnight, in UTC ms
  const booked = (debut) => db.prepare("SELECT COUNT(*) AS n FROM rdv_lina WHERE mode = 'rdv' AND debut = ? AND annule_at IS NULL").get(debut).n;
  const perDay = (d0) => db.prepare("SELECT COUNT(*) AS n FROM rdv_lina WHERE annule_at IS NULL AND debut >= ? AND debut < ?").get(d0, d0 + 864e5).n;
  function creneaux(camp) {
    const c = cfgOf(camp), t = now(), out = [], cap = oralCap();
    for (let d = 0; d <= c.joursAvance; d++) {
      const d0 = dayStartUtc(t) + d * 864e5, wd = new Date(d0 + TZ_OFFSET_MIN * 60e3 + 12 * 3600e3).getUTCDay();
      if (!c.jours.includes(wd)) continue;
      const jour = new Date(d0 + TZ_OFFSET_MIN * 60e3 + 12 * 3600e3).toISOString().slice(0, 10), plein = perDay(d0) >= cap, slots = [];
      for (let m = hm(c.debut); m + c.dureeMin <= hm(c.fin); m += c.dureeMin) {
        const debut = d0 + m * 60e3, n = booked(debut);
        if (debut - t < c.delaiMinH * 3600e3) continue; // too soon
        slots.push({ debut, fin: debut + c.dureeMin * 60e3, heure: `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`, disponible: !plein && n < c.capacite });
      }
      if (slots.length) out.push({ jour, creneaux: slots });
    }
    // « Entretien libre »: a day (today or later), the interview at any time of that day, within the daily cap
    const joursLibres = [];
    for (let d = 0; d <= c.joursAvance; d++) { const d0 = dayStartUtc(t) + d * 864e5; joursLibres.push({ jour: new Date(d0 + TZ_OFFSET_MIN * 60e3 + 12 * 3600e3).toISOString().slice(0, 10), complet: perDay(d0) >= cap }); }
    return { dureeMin: c.dureeMin, jours: out, joursLibres };
  }
  const rdvOf = (key) => { const r = db.prepare("SELECT * FROM rdv_lina WHERE key = ?").get(key); return r && !r.annule_at ? { mode: r.mode, debut: r.debut, fin: r.fin, reserveAt: r.updated_at || r.created_at, confirmationAt: r.confirmation_at || null } : null; };
  // « libre »: a day (default today), the interview at any time of that day (within the daily cap); « rdv »: one of the
  // slots offered, still available
  function reserver(key, { mode, debut, jour } = {}) {
    const m = KEY_RE.exec(String(key)); if (!m) return { erreur: "dossier invalide" };
    const t = now();
    if (mode === "libre") {
      const J = creneaux(m[2]).joursLibres, j = jour ? J.find(x => x.jour === String(jour)) : J[0];
      if (!j) return { erreur: "jour_inconnu", message: "Ce jour n’est pas proposé." };
      const d0 = Date.parse(j.jour + "T00:00:00Z") - TZ_OFFSET_MIN * 60e3, cur = rdvOf(key);
      if (j.complet && !(cur && cur.debut >= d0 && cur.debut < d0 + 864e5)) return { erreur: "complet", message: "Les entretiens de ce jour sont complets : choisissez un autre jour, ou une date et une heure." };
      save(key, "libre", d0, d0 + 864e5);
    } else if (mode === "rdv") {
      const s = creneaux(m[2]).jours.flatMap(j => j.creneaux).find(x => x.debut === Number(debut));
      if (!s) return { erreur: "creneau_inconnu", message: "Ce créneau n’est pas proposé." };
      const mine = rdvOf(key);
      if (!s.disponible && !(mine && mine.debut === s.debut)) return { erreur: "complet", message: "Ce créneau vient d’être complété : choisissez-en un autre." };
      save(key, "rdv", s.debut, s.fin);
    } else return { erreur: "mode invalide" };
    journal("candidat", "rdv_lina", opaque(key), mode === "libre" ? "entretien avec Lina : sans rendez-vous, le " + new Date(rdvOf(key).debut + 12 * 3600e3).toISOString().slice(0, 10) : `entretien avec Lina réservé : ${new Date(Number(debut)).toISOString()}`);
    return { ok: true, rdv: rdvOf(key) };
  }
  const save = (key, mode, debut, fin) => db.prepare(`INSERT INTO rdv_lina(key, mode, debut, fin, created_at, updated_at) VALUES(?, ?, ?, ?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET mode = excluded.mode, debut = excluded.debut, fin = excluded.fin, updated_at = excluded.updated_at, annule_at = NULL,
      confirmation_at = CASE WHEN rdv_lina.debut = excluded.debut AND rdv_lina.mode = excluded.mode THEN rdv_lina.confirmation_at ELSE NULL END`).run(key, mode, debut, fin, now(), now());
  // may the interview start now? (no booking: not yet; an appointment: from 10 minutes before to the end of the slot)
  function peutCommencer(key) {
    const r = rdvOf(key); if (!r) return { ok: false, raison: "pas_de_rdv" };
    const t = now();
    if (r.mode === "libre") return t < r.debut ? { ok: false, raison: "trop_tot", debut: r.debut } : t > r.fin ? { ok: false, raison: "trop_tard", debut: r.debut } : { ok: true };
    if (t < r.debut - 10 * 60e3) return { ok: false, raison: "trop_tot", debut: r.debut };
    if (t > r.fin) return { ok: false, raison: "trop_tard", debut: r.debut };
    return { ok: true };
  }
  // calendar file (RFC 5545) for the candidate's own agenda
  function ics(key, { titre = "Entretien avec Lina · Matine Consulting", lien = "" } = {}) {
    const r = rdvOf(key); if (!r || r.mode !== "rdv") return null;
    const f = (ms) => new Date(ms).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
    const esc = (s) => String(s).replace(/[\\;,]/g, (c) => "\\" + c).replace(/\r\n?|\n/g, "\\n");
    return ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Matine Consulting//Recrutement//FR", "CALSCALE:GREGORIAN", "METHOD:PUBLISH", "BEGIN:VEVENT",
      `UID:${crypto.createHash("sha256").update(key + r.debut).digest("hex").slice(0, 24)}@matine-recrutement`, `DTSTAMP:${f(now())}`, `DTSTART:${f(r.debut)}`, `DTEND:${f(r.fin)}`,
      `SUMMARY:${esc(titre)}`, `DESCRIPTION:${esc("Entretien virtuel avec Lina (environ 20 minutes), sur ordinateur avec Chrome ou Edge, dans un endroit calme." + (lien ? "\nVotre lien personnel : " + lien : ""))}`,
      ...(lien ? [`URL:${lien}`] : []), "BEGIN:VALARM", "TRIGGER:-PT30M", "ACTION:DISPLAY", "DESCRIPTION:Entretien avec Lina dans 30 minutes", "END:VALARM", "END:VEVENT", "END:VCALENDAR"].join("\r\n") + "\r\n";
  }
  const purge = (uid) => { for (const t of ["liens_candidat", "rdv_lina"]) { try { db.prepare(`DELETE FROM ${t} WHERE key LIKE ?`).run(uid + "__%"); } catch {} } };
  return { lienPour, ouvrir, lienDe, accesValide, creneaux, reserver, rdvOf, peutCommencer, ics, purge, cfgOf };
}
