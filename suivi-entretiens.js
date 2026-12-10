/* « Suivi des entretiens » (4.13.0), recruiter only: where each application stands with the interview with Lina, to follow
   the progress of a campaign. Read only: computed from what the platform already holds (dossier, personal link, booking,
   validated CV opinion, archiving); nothing is written, nothing is sent.

   One step per application, the furthest reached:
     non_retenu  CV opinion validated « non éligible » (not to be invited)
     a_inviter   no personal link yet
     invite      link created, never opened
     lien_ouvert link opened, no booking (or applied through the campaign page, without a personal link)
     reserve     booked, the slot is still ahead
     rdv_manque  booked, the slot is over, the interview never started
     en_cours    interview started, not finished (still running, or left before the end)
     passe       interview finished (the reasoning test may still be due: « testFait » says) */

export const ETAPES = [
  { id: "a_inviter", label: "À inviter" },
  { id: "invite", label: "Lien envoyé, pas ouvert" },
  { id: "lien_ouvert", label: "Lien ouvert, pas de réservation" },
  { id: "reserve", label: "Entretien réservé" },
  { id: "rdv_manque", label: "Rendez-vous manqué" },
  { id: "en_cours", label: "Entretien commencé, pas terminé" },
  { id: "passe", label: "Entretien passé" },
  { id: "non_retenu", label: "Non retenu sur CV" },
];

const ms = (v) => { const t = typeof v === "number" ? v : Date.parse(v || ""); return Number.isFinite(t) ? t : null; };

export function etapeDe({ d, lien, rdv, avis, now }) {
  const fin = ms(d.entretienFin), debut = ms(d.entretienAt) ?? (d.ivServeur?.debut || null);
  if (fin || ["entretien", "termine"].includes(d.statut)) return "passe";
  if (debut) return "en_cours";
  if (avis === "non_eligible") return "non_retenu";
  if (rdv) return rdv.fin < now ? "rdv_manque" : "reserve";
  if (lien?.ouvert_at) return "lien_ouvert";
  if (lien) return "invite";
  if (d.source !== "odoo") return "lien_ouvert"; // applied through the campaign page: already on the platform, no personal link needed
  return "a_inviter";
}

export function makeSuivi({ db, docData, PARCOURS, now = () => Date.now() }) {
  function liste() {
    const t = now(), archives = new Set(db.prepare("SELECT key FROM archives").all().map(r => r.key));
    const avisOf = db.prepare("SELECT valide FROM avis_cv WHERE key = ?"), camps = new Map(), items = [];
    for (const r of db.prepare("SELECT path, data FROM docs WHERE path GLOB 'dossiers/*/c/*' AND path NOT GLOB 'dossiers/*/c/*/*'").all()) {
      let d; try { d = JSON.parse(r.data); } catch { continue; }
      if (d.demo || d.anonymiseAt) continue;
      const [, uid, , camp] = r.path.split("/"), key = uid + "__" + camp;
      if (archives.has(key)) continue;
      if (!camps.has(camp)) camps.set(camp, docData("campagnes/" + camp));
      const lien = PARCOURS?.lienDe(key) || null, rdv = PARCOURS?.rdvOf(key) || null, avis = avisOf.get(key)?.valide || null;
      const etape = etapeDe({ d, lien, rdv, avis, now: t });
      const debut = ms(d.entretienAt) ?? (d.ivServeur?.debut || null), fin = ms(d.entretienFin);
      items.push({
        key, prenom: d.prenom || "", nom: d.nom || "", campagneId: camp,
        campagne: String(camps.get(camp)?.titre || d.campagne || camp).replace(/^Odoo\s*·\s*/, ""),
        source: d.source === "odoo" ? "odoo" : "plateforme", etape,
        lienCreeAt: lien?.created_at || null, lienOuvertAt: lien?.ouvert_at || null,
        lienExpire: !!lien && (lien.expires_at < t || !!lien.revoque_at),
        rdv: rdv ? { mode: rdv.mode, debut: rdv.debut, fin: rdv.fin } : null,
        entretienDebut: debut, entretienFin: fin, dureeMin: d.dureeEntretienSec ? Math.round(d.dureeEntretienSec / 60) : null,
        testFait: d.statut === "termine", avis,
        // when the application last moved: the most recent of the dates above
        majAt: Math.max(ms(d.termineAt) || 0, fin || 0, debut || 0, rdv?.debut ? (ms(rdv.reserveAt) || 0) : 0, lien?.ouvert_at || 0, lien?.created_at || 0, ms(d.createdAt) || 0) || null,
      });
    }
    return { at: t, etapes: ETAPES, items };
  }
  return { liste };
}
