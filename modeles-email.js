/* E-mails prepared for the candidates (opened in the recruiter's own mail software, sent by the recruiter). One exception,
   decided by the administrator on 10 December 2026: « fin_parcours » is sent by the platform itself (server.js) when the
   candidate completes the path (interview with Lina and reasoning test). The recruiter edits them in the recruiter space (onglet Avis CV, « Modèles d'e-mails »); they are kept in
   the setting « modeles_email ». Variables between braces are replaced when the e-mail is prepared. */
export const VARIABLES = {
  prenom: "prénom du candidat",
  poste: "campagne de la plateforme (« Stagiaire (Intern) »)",
  lien: "lien personnel du candidat (entretien avec Lina)",
  date_fin_lien: "date de fin de validité du lien",
  pourquoi: "pourquoi le profil répond aux critères (école, conseil, étranger)",
  date_entretien: "date et heure du créneau réservé (heure de Tunis)",
  signature: "signature de l'équipe",
};
export const MODELES_DEFAUT = {
  signature: "L’équipe recrutement de Matine",
  invitation: {
    titre: "Invitation (avis éligible)",
    // from Odoo's « Applicant: Interest » (n° 22), with the personal link
    objet: "Ta candidature de stage chez Matine Consulting",
    corps: "Bonjour {prenom},\n\nFélicitations ! Merci d’avoir postulé chez Matine Consulting. Nous venons de revoir ton CV et il a retenu notre attention : ta candidature est présélectionnée.\n\nPour passer à la deuxième étape, il te suffit de cliquer sur ce lien pour passer ton premier entretien, tout de suite ou au moment qui te convient :\n\n{lien}\n\nCe lien est valable jusqu’au {date_fin_lien}. N’hésite pas à nous contacter en répondant simplement à cet e-mail.\n\nÀ bientôt,\n{signature}",
  },
  refus: {
    titre: "Refus (avis non éligible)",
    // from Odoo's « Applicant: Refuse » (n° 21)
    objet: "Ta candidature de stage chez Matine Consulting",
    corps: "Bonjour {prenom},\n\nMerci de ton intérêt à rejoindre l’équipe de Matine Consulting. Nous voulions te faire savoir que, bien que ton CV soit compétitif, notre équipe a examiné ta candidature et ne l’a pas retenue pour la suite du processus.\n\nLe recrutement est un exercice difficile et nous pouvons nous tromper : n’hésite pas à répondre à cet e-mail si tu penses que nous avons fait une erreur, ou si tu souhaites plus d’informations sur notre décision.\n\nNous te souhaitons le meilleur dans ta recherche et espérons avoir la chance de considérer ta candidature pour une autre opportunité à l’avenir.\n\nMerci,\n{signature}",
  },
  confirmation: {
    titre: "Confirmation du créneau (après réservation)",
    objet: "Ton entretien avec Lina : {date_entretien}",
    corps: "Bonjour {prenom},\n\nNous te confirmons ton entretien avec Lina le {date_entretien} (heure de Tunis), pour ta candidature de stage « {poste} ».\n\nLe jour J, ouvre ton lien personnel, 10 minutes avant l’heure au plus tôt, puis clique sur « Commencer mon entretien » :\n\n{lien}\n\nL’entretien dure environ 20 minutes. Prévois un ordinateur avec Chrome ou Edge, un micro et un endroit calme. Tu peux aussi changer de créneau depuis ce même lien.\n\nÀ très bientôt,\n{signature}",
  },
  fin_parcours: {
    titre: "Fin du parcours (envoyé automatiquement par la plateforme)",
    objet: "Ta candidature de stage chez Matine Consulting : parcours terminé",
    corps: "Bonjour {prenom},\n\nMerci d’avoir passé ton entretien avec Lina et le test de raisonnement pour ta candidature de stage « {poste} ».\n\nNous te confirmons que ton parcours est terminé : ton dossier est complet et a bien été transmis à l’équipe recrutement de Matine Consulting, qui l’étudie et reviendra vers toi.\n\nTu n’as rien d’autre à faire pour le moment.\n\n{signature}",
  },
};
const TYPES = ["invitation", "refus", "confirmation", "fin_parcours"];
// the templates in use: the recruiter's version where it exists, the default otherwise
export function modelesDe(raw) {
  let m = {}; try { m = raw ? JSON.parse(raw) : {}; } catch {}
  const out = { signature: typeof m.signature === "string" && m.signature.trim() ? m.signature.slice(0, 200) : MODELES_DEFAUT.signature };
  for (const t of TYPES) out[t] = { titre: MODELES_DEFAUT[t].titre, objet: typeof m[t]?.objet === "string" && m[t].objet.trim() ? m[t].objet : MODELES_DEFAUT[t].objet, corps: typeof m[t]?.corps === "string" && m[t].corps.trim() ? m[t].corps : MODELES_DEFAUT[t].corps, modifie: !!(m[t]?.objet || m[t]?.corps) };
  return out;
}
// validation of what the recruiter saves (null or empty = back to the default)
export function nettoyer(b) {
  const out = {}, err = [];
  if (b?.signature != null) { const s = String(b.signature).trim(); if (s.length > 200) err.push("signature : 200 caractères au plus"); else if (s) out.signature = s; }
  for (const t of TYPES) {
    const x = b?.[t]; if (!x) continue;
    const objet = String(x.objet ?? "").trim(), corps = String(x.corps ?? "").replace(/\r\n/g, "\n").trim();
    if (objet.length > 200) err.push(t + " : objet de 200 caractères au plus");
    if (corps.length > 6000) err.push(t + " : texte de 6 000 caractères au plus");
    const inconnues = [...(objet + corps).matchAll(/\{([a-z_]+)\}/g)].map(m => m[1]).filter(v => !VARIABLES[v]);
    if (inconnues.length) err.push(t + " : variable inconnue " + [...new Set(inconnues)].map(v => "{" + v + "}").join(", "));
    if (objet || corps) out[t] = { objet, corps };
  }
  return { modeles: out, erreurs: err };
}
