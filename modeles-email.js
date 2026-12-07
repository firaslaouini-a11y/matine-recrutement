/* E-mails prepared for the candidates (opened in the recruiter's own mail software, sent by the recruiter: the platform never
   sends anything). The recruiter edits them in the recruiter space (onglet Avis CV, « Modèles d'e-mails »); they are kept in
   the setting « modeles_email ». Variables between braces are replaced when the e-mail is prepared. */
export const VARIABLES = {
  prenom: "prénom du candidat",
  poste: "poste (Odoo) ou campagne",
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
    objet: "Ta candidature chez Matine Consulting : la suite",
    corps: "Bonjour {prenom},\n\nMerci pour ta candidature au poste « {poste} ». Nous avons étudié ton dossier avec attention.\n\nTon profil répond à nos critères grâce à {pourquoi}. Nous souhaitons donc poursuivre le processus de recrutement avec toi.\n\nLa prochaine étape est un entretien virtuel d’environ 20 minutes avec Lina, notre intervieweuse virtuelle. Avec ton lien personnel ci-dessous, tu peux soit passer ton entretien tout de suite avec Lina, soit choisir un créneau qui te convient :\n\n{lien}\n\nCe lien est personnel et valable jusqu’au {date_fin_lien}. Prévois un ordinateur avec Chrome ou Edge, un micro et un endroit calme.\n\nN’hésite pas à répondre à ce message si tu as une question.\n\nBien cordialement,\n{signature}",
  },
  refus: {
    titre: "Refus (avis non éligible)",
    objet: "Ta candidature chez Matine Consulting",
    corps: "Bonjour {prenom},\n\nMerci pour l’intérêt que tu portes à Matine Consulting et pour ta candidature au poste « {poste} ».\n\nAprès une étude attentive de ton dossier, nous ne sommes pas en mesure d’y donner une suite favorable pour le moment. Nous te souhaitons une belle réussite dans tes projets.\n\nBien cordialement,\n{signature}",
  },
  confirmation: {
    titre: "Confirmation du créneau (après réservation)",
    objet: "Ton entretien avec Lina : {date_entretien}",
    corps: "Bonjour {prenom},\n\nNous te confirmons ton entretien virtuel avec Lina le {date_entretien} (heure de Tunis), pour le poste « {poste} ».\n\nLe jour J, ouvre ton lien personnel, 10 minutes avant l’heure au plus tôt, puis clique sur « Commencer mon entretien » :\n\n{lien}\n\nL’entretien dure environ 20 minutes. Prévois un ordinateur avec Chrome ou Edge, un micro et un endroit calme. Tu peux aussi changer de créneau depuis ce même lien.\n\nÀ très bientôt,\n{signature}",
  },
};
const TYPES = ["invitation", "refus", "confirmation"];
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
