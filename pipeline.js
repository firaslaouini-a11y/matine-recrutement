/* Recruitment pipeline v2 (part 1): stages after the online journey, feedback of the human interviews, decisions,
   prepared e-mails, interviewer accounts. Server-side only (the candidate can never read feedback or decisions).
   Everything lives in SEPARATE tables (migration 008), never in the candidate's dossier document; the dossier only gets
   a mirror of the current stage label (« etape »), which the candidate sees in « Mon espace candidat ».
   Switch PIPELINE_V2_ENABLED (docs/NON-REGRESSION.md): off = none of this is reachable. */
import crypto from "node:crypto";

export const STAGES_DEF = [
  { id: "nouveau", label: "Nouveau" },
  { id: "evaluation", label: "Évaluation" },
  { id: "entretien_rh", label: "Entretien RH", entretien: true },
  { id: "entretien_manager", label: "Entretien manager", entretien: true },
  { id: "entretien_partner", label: "Entretien partner", entretien: true },
  { id: "proposition", label: "Proposition d’embauche" },
  { id: "embauche", label: "Embauché", fin: true },
];
export const NON_RETENU = { id: "non_retenu", label: "Non retenu", fin: true };
export const DECISIONS = { passe: "Passe", ne_passe_pas: "Ne passe pas", en_attente: "En attente" };
export const MODES = ["presentiel", "teams", "telephone"];
// default grids of the human interviews (configurable per campaign: grillesEntretien.<stage id>)
export const GRIDS_DEF = {
  entretien_rh: [
    { id: "motivation", label: "Motivation et adéquation avec Matine" }, { id: "communication", label: "Communication et présentation" },
    { id: "conditions", label: "Disponibilité, mobilité et conditions" }, { id: "valeurs", label: "Valeurs et travail en équipe" },
  ],
  entretien_manager: [
    { id: "analyse", label: "Analyse et résolution d’un cas" }, { id: "expertise", label: "Compétences techniques du poste" },
    { id: "structuration", label: "Structuration et synthèse" }, { id: "anglais", label: "Anglais professionnel" }, { id: "autonomie", label: "Autonomie et rigueur" },
  ],
  entretien_partner: [
    { id: "posture", label: "Posture et présence client" }, { id: "jugement", label: "Jugement et maturité" },
    { id: "potentiel", label: "Potentiel d’évolution" }, { id: "culture", label: "Adhésion à la culture Matine" },
  ],
};
// v3 stage labels → v2 stage ids (migration 008). « Entretien RH » of v3 came AFTER partner: never moved automatically.
export const V3_TO_V2 = { "Dossier en cours d’étude": "evaluation", "Entretien manager": "entretien_manager", "Entretien partner": "entretien_partner", "Proposition d’embauche": "proposition", "Embauché": "embauche", "Non retenu": "non_retenu" };

export const stagesOf = (camp) => {
  const custom = Array.isArray(camp?.pipelineEtapes) ? camp.pipelineEtapes.filter(s => s && /^[a-z_]{2,30}$/.test(s.id) && s.label) : [];
  return custom.length >= 3 ? custom : STAGES_DEF;
};
export const gridOfStage = (camp, stage) => {
  const g = camp?.grillesEntretien?.[stage];
  return Array.isArray(g) && g.length ? g.filter(x => x?.id && x.label) : (GRIDS_DEF[stage] || []);
};
export const stageLabel = (camp, id) => id === NON_RETENU.id ? NON_RETENU.label : (stagesOf(camp).find(s => s.id === id)?.label || id);
// what the candidate sees in « Mon espace candidat »: the stages after « Nouveau »
export const candidateStages = (camp) => stagesOf(camp).filter(s => s.id !== "nouveau");
/* Rollback safety (lot 1D): the v3 code reads dossier.etape.index as a position in ITS stage list (the campaign's
   etapesRecrutement, else the default below). The mirror therefore keeps « index » in that v3 meaning, and the v2 stage
   id in « v2 »: after a rollback to v3 the candidate still sees the right stage. */
export const V3_STAGES_DEF = ["Dossier en cours d’étude", "Entretien manager", "Entretien partner", "Entretien RH", "Proposition d’embauche", "Embauché"];
export function v3Index(camp, label) {
  const L = Array.isArray(camp?.etapesRecrutement) && camp.etapesRecrutement.filter(Boolean).length ? camp.etapesRecrutement.filter(Boolean) : V3_STAGES_DEF;
  const i = L.indexOf(label);
  return i >= 0 ? i : 0; // « Évaluation », « Nouveau » or a stage unknown to v3: « Dossier en cours d’étude »
}

/* where an application stands when the recruiter has not moved it yet: derived from the online journey */
export const defaultStage = (d) => ["invite", "ouvert", undefined, null, ""].includes(d?.statut) ? "nouveau" : "evaluation";

/* the rule of a move (pure, tested): forward to the next stage needs the decision « passe » on the current stage; a jump
   over stages needs a reason (kept in the history); « non retenu » needs a reason; going back needs a reason.
   Returns null when allowed, else the refusal in plain words. */
export function checkMove(camp, from, to, { decision, motif } = {}) {
  const S = stagesOf(camp), i = S.findIndex(s => s.id === from), j = S.findIndex(s => s.id === to);
  const why = String(motif || "").trim();
  if (to === NON_RETENU.id) return why.length >= 3 ? null : "« Non retenu » demande un motif.";
  if (from === NON_RETENU.id) return why.length >= 3 ? null : "Rouvrir un dossier « Non retenu » demande un motif.";
  if (j < 0) return "Étape inconnue pour cette campagne.";
  if (i < 0) return why.length >= 3 ? null : "Ce dossier est « à décider » : indiquez pourquoi vous le placez à cette étape."; // unknown current stage: placed by the recruiter, with a reason
  if (j === i) return "Le dossier est déjà à cette étape.";
  if (j < i) return why.length >= 3 ? null : "Revenir à une étape précédente demande un motif.";
  if (S[i].fin) return "Le dossier est à une étape finale.";
  if (S[i].id !== "nouveau" && decision !== "passe") return `Décision « Passe » requise à l’étape « ${S[i].label} » avant d’avancer (saisissez le feedback).`;
  if (j > i + 1 && why.length < 3) return `Passer directement à « ${S[j].label} » saute ${j - i - 1} étape(s) : indiquez le motif (par exemple « entretien partner non requis pour ce poste »).`;
  return null;
}

/* ---- e-mail templates, per stage and decision; variables {prenom} {poste} {date} {lien} {etape}. Generic, sober. */
export const EMAIL_TEMPLATES_DEF = {
  invitation_entretien_rh: { objet: "Matine Consulting · Entretien RH pour le poste {poste}", corps: "Bonjour {prenom},\n\nMerci pour votre parcours en ligne. Nous souhaitons vous rencontrer pour un entretien RH concernant le poste {poste}{date}.\n\nVous pouvez suivre votre candidature depuis votre espace : {lien}\n\nBien cordialement,\nL’équipe Recrutement Matine Consulting" },
  invitation_entretien_manager: { objet: "Matine Consulting · Entretien avec un manager ({poste})", corps: "Bonjour {prenom},\n\nVotre candidature au poste {poste} avance : nous vous proposons un entretien avec un manager{date}.\n\nSuivi de votre candidature : {lien}\n\nBien cordialement,\nL’équipe Recrutement Matine Consulting" },
  invitation_entretien_partner: { objet: "Matine Consulting · Entretien avec un partner ({poste})", corps: "Bonjour {prenom},\n\nNous avons le plaisir de vous proposer un entretien avec un partner du cabinet pour le poste {poste}{date}.\n\nSuivi de votre candidature : {lien}\n\nBien cordialement,\nL’équipe Recrutement Matine Consulting" },
  etape_suivante: { objet: "Matine Consulting · Votre candidature ({poste})", corps: "Bonjour {prenom},\n\nVotre candidature au poste {poste} passe à l’étape suivante : {etape}.\n\nSuivi de votre candidature : {lien}\n\nBien cordialement,\nL’équipe Recrutement Matine Consulting" },
  proposition: { objet: "Matine Consulting · Proposition pour le poste {poste}", corps: "Bonjour {prenom},\n\nNous sommes heureux de vous annoncer que nous souhaitons vous faire une proposition pour le poste {poste}. Nous revenons vers vous très rapidement pour en convenir des détails.\n\nBien cordialement,\nL’équipe Recrutement Matine Consulting" },
  non_retenu: { objet: "Matine Consulting · Votre candidature ({poste})", corps: "Bonjour {prenom},\n\nNous vous remercions de l’intérêt porté à Matine Consulting et du temps consacré à votre candidature au poste {poste}. Après examen, nous ne donnerons pas suite à cette candidature.\n\nNous vous souhaitons pleine réussite dans vos projets.\n\nBien cordialement,\nL’équipe Recrutement Matine Consulting" },
};
// which template a move prepares (null: no e-mail)
export const templateForMove = (to) => ({ entretien_rh: "invitation_entretien_rh", entretien_manager: "invitation_entretien_manager", entretien_partner: "invitation_entretien_partner", proposition: "proposition", non_retenu: "non_retenu", embauche: null, evaluation: null, nouveau: null }[to] ?? "etape_suivante");
export function fillTemplate(t, v) {
  const rep = (s) => String(s || "").replace(/\{(prenom|poste|date|lien|etape)\}/g, (m, k) => k === "date" ? (v.date ? " le " + v.date : "") : (v[k] ?? ""));
  return { objet: rep(t.objet).slice(0, 200), corps: rep(t.corps).slice(0, 8000) };
}

/* ---- interviewer accounts: password hashed with scrypt (same as candidate accounts) */
export const hashPw = (pw, salt = crypto.randomBytes(16).toString("hex")) => ({ salt, hash: crypto.scryptSync(String(pw), salt, 64).toString("hex") });
export const checkPw = (pw, salt, hash) => { try { return crypto.timingSafeEqual(crypto.scryptSync(String(pw), salt, 64), Buffer.from(hash, "hex")); } catch { return false; } };
export const tempPassword = () => crypto.randomBytes(9).toString("base64url");

/* ---- validation of one feedback (one interviewer, one stage) */
export function checkFeedback(f, grid) {
  const errs = [];
  if (!f || typeof f !== "object") return ["feedback attendu"];
  if (!f.intervieweur || String(f.intervieweur).length > 80) errs.push("intervieweur requis");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(f.date || ""))) errs.push("date de l’entretien requise (AAAA-MM-JJ)");
  if (!MODES.includes(f.mode)) errs.push("mode : présentiel, Teams ou téléphone");
  const notes = f.notes && typeof f.notes === "object" ? f.notes : {};
  for (const g of grid) if (!Number.isInteger(notes[g.id]) || notes[g.id] < 1 || notes[g.id] > 5) errs.push(`note de 1 à 5 requise : ${g.label}`);
  for (const k of Object.keys(notes)) if (!grid.some(g => g.id === k)) errs.push(`critère inconnu : ${k}`);
  for (const k of ["forts", "vigilance", "commentaire"]) if (f[k] != null && (typeof f[k] !== "string" || f[k].length > 3000)) errs.push(`« ${k} » : texte de 3000 caractères au plus`);
  if (!Object.hasOwn(DECISIONS, f.decision)) errs.push("décision : Passe, Ne passe pas ou En attente");
  if (f.decision !== "passe" && String(f.motif || "").trim().length < 3) errs.push("motif obligatoire pour « Ne passe pas » ou « En attente »");
  return errs;
}
