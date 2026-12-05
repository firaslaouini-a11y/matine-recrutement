/* Batch evaluation with Claude Code over SSH (no API key, no subscription on the server).
   Shared by scripts/eval-export.js and scripts/eval-import.js on the server, and by scripts/eval-local.cjs on the PC
   (through a dynamic import) so that the result is checked against the SAME schema before and after sending.

   - anonymised export: no name, e-mail, phone, photo or CV file name. Same rules as the « Évaluer via claude.ai »
     button of the page (evalPrompt(…, anon = true)), plus the masking of those details inside free text
     (CV text and spoken answers), since a candidate may say their own name;
   - an opaque identifier per application (HMAC of its key), so that the dossier key never leaves the server;
   - a strict schema for the result. */
import crypto from "node:crypto";

// KEEP IN SYNC with GRID9 / GRID_CDI in "Matine Consulting · Recrutement IA.html" (a test checks it)
export const GRID9 = [
  { id: "francais", label: "Niveau de français", desc: "Vocabulaire, syntaxe, fluidité, registre professionnel (parties en français)" },
  { id: "anglais", label: "Niveau d’anglais", desc: "Mêmes exigences, sur la partie English" },
  { id: "communication", label: "Communication et expression orale", desc: "Clarté, concision, réponse à la question posée" },
  { id: "analytique", label: "Capacité analytique", desc: "Cas de spécialité : comprendre, décomposer, poser des hypothèses" },
  { id: "synthese", label: "Esprit de synthèse et structuration", desc: "Plan annoncé, enchaînement logique, conclusion" },
  { id: "raisonnement", label: "Raisonnement logique", desc: "Cohérence des arguments, chiffrage, esprit critique" },
  { id: "motivation", label: "Motivation pour le conseil", desc: "Raisons concrètes, connaissance du métier et de Matine" },
  { id: "parcours", label: "Pertinence du parcours académique", desc: "Adéquation formation et projets avec le poste" },
  { id: "specialite", label: "Connaissance de la spécialité", desc: "Maîtrise des notions de sa spécialité dans les réponses" },
];
export const GRID_CDI = GRID9.map(g => g.id === "parcours" ? { id: "experience", label: "Pertinence de l’expérience professionnelle", desc: "Postes, responsabilités, résultats concrets et progression, au regard du poste" }
  : g.id === "specialite" ? { id: "expertise", label: "Maîtrise du métier", desc: "Profondeur des méthodes et des savoir-faire démontrés dans les réponses" }
  : g.id === "motivation" ? { ...g, label: "Motivation et projet professionnel", desc: "Raisons concrètes de rejoindre Matine, cohérence du projet à trois ans" }
  : g);
const EMBAUCHE = new Set(["cdi", "cdd"]);
export const gridOf = (camp) => Array.isArray(camp?.modele?.grille) && camp.modele.grille.length
  ? camp.modele.grille.map(g => ({ id: g.id, label: g.label, desc: g.desc }))
  : EMBAUCHE.has(camp?.typeContrat) ? GRID_CDI : GRID9;
export const RECOMMANDATIONS = { rec: "Entretien manager recommandé", rev: "À examiner selon les besoins", np: "Non prioritaire" };
export const ORIGINES = { ssh: "Claude Code (SSH)", manuel: "claude.ai (manuel)" };

/* ---- opaque identifier: HMAC of the dossier key with a server secret (read from .env, never exported) */
export const opaqueId = (key, secret) => "d_" + crypto.createHmac("sha256", String(secret)).update("eval:" + key).digest("hex").slice(0, 20);

/* ---- masking of personal details in free text */
const norm = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
export function redact(text, who = {}) {
  let t = String(text || "");
  t = t.replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, "[e-mail masqué]");
  t = t.replace(/(?:https?:\/\/|www\.)\S+|linkedin\.com\/\S+/gi, "[lien masqué]");
  t = t.replace(/(?:\+|00)?\d[\d\s().-]{7,}\d/g, (m) => (m.replace(/\D/g, "").length >= 8 ? "[téléphone masqué]" : m));
  const names = [who.prenom, who.nom, ...String(who.prenom || "").split(/[\s-]+/), ...String(who.nom || "").split(/[\s-]+/)]
    .map(s => String(s || "").trim()).filter(s => s.length >= 2);
  for (const n of [...new Set(names)].sort((a, b) => b.length - a.length)) {
    // accent- and case-insensitive whole-word match on the original text
    const chars = [...norm(n)].map(c => c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).map(c => /[a-z]/.test(c) ? `${c}[\\u0300-\\u036f]?` : c).join("");
    t = t.normalize("NFD").replace(new RegExp(`(^|[^\\p{L}])(${chars})(?=$|[^\\p{L}])`, "giu"), "$1[nom masqué]").normalize("NFC");
  }
  return t;
}

/* ---- one anonymised dossier for evaluation */
export function anonymisedDossier({ key, d, camp, logic, secret }) {
  const who = { prenom: d.prenom, nom: d.nom };
  const log = Array.isArray(d.transcript) && d.transcript.length ? d.transcript : (d.iv?.log || []);
  return {
    id: opaqueId(key, secret),
    campagne: { type: camp?.typeContrat || "stage_pfe", titre: camp?.titre || d.campagne || "", exigences: camp?.exigences || "", description: camp?.description || "", experienceDemandee: camp?.experienceRequise || "" },
    grille: gridOf(camp),
    profil: { niveau: d.niveau || null, specialite: d.specialite || null, experience: d.experience || null, preavis: d.preavis || null, sujetsPfe: Array.isArray(d.sujets) ? d.sujets : [] },
    questionnaire: d.questionnaire?.reponses || {},
    cv: redact(d.cvTexte || "", who).slice(0, 12000),
    transcription: log.map(m => ({ qui: m.who === "ai" ? "lina" : "candidat", partie: m.part, ...(m.who === "ai" ? { type: m.kind || "question" } : { mode: m.typed ? "tapée" : m.dicte ? (m.corrige ? "dictée puis corrigée" : "dictée") : "orale", mots: m.words ?? null, ...(m.colle ? { caracteresColles: m.colle } : {}), ...(m.insere ? { caracteresInseresSansFrappe: m.insere } : {}) }), texte: redact(m.text, who) })),
    test: logic ? { score: logic.score, bonnes: logic.bonnes, total: logic.total, niveau: d.logique?.niveau || null } : null,
    integrite: d.integrite || {},
    entretien: { motifFin: d.entretienFinMotif || "complet", dureeSec: d.dureeEntretienSec || null, mode: d.integrite?.modeEntretien || null },
  };
}

/* ---- strict schema of a result */
export function validateEvaluation(r, grille) {
  const errs = [], isStr = (v, max) => typeof v === "string" && v.trim().length > 0 && v.length <= max;
  const strList = (v, min, max, name) => { if (!Array.isArray(v) || v.length < min || v.length > max || !v.every(x => isStr(x, 400))) errs.push(`« ${name} » : liste de ${min} à ${max} textes (400 caractères au plus chacun)`); };
  if (!r || typeof r !== "object" || Array.isArray(r)) return ["le résultat doit être un objet JSON"];
  const allowed = new Set(["id", "score", "criteres", "forts", "vigilance", "lacunes", "recommandation", "analyse", "questions_manager", "langues", "cv"]);
  for (const k of Object.keys(r)) if (!allowed.has(k)) errs.push(`champ inconnu : « ${k} »`);
  if (!Number.isInteger(r.score) || r.score < 0 || r.score > 100) errs.push("« score » : entier de 0 à 100");
  const ids = grille.map(g => g.id);
  if (!Array.isArray(r.criteres)) errs.push("« criteres » : liste requise");
  else {
    const got = r.criteres.map(c => c?.id);
    if (got.length !== ids.length || ids.some(id => !got.includes(id)) || new Set(got).size !== got.length) errs.push(`« criteres » : exactement une note pour chaque critère de la grille (${ids.join(", ")})`);
    r.criteres.forEach((c, i) => {
      if (!Number.isInteger(c?.note) || c.note < 1 || c.note > 5) errs.push(`critère ${c?.id || i + 1} : « note » entière de 1 à 5`);
      if (!isStr(c?.justification, 600)) errs.push(`critère ${c?.id || i + 1} : « justification » requise (600 caractères au plus)`);
      if (c?.exemple !== undefined && typeof c.exemple !== "string") errs.push(`critère ${c?.id || i + 1} : « exemple » doit être un texte`);
      for (const k of Object.keys(c || {})) if (!["id", "note", "justification", "exemple"].includes(k)) errs.push(`critère ${c?.id || i + 1} : champ inconnu « ${k} »`);
    });
  }
  strList(r.forts, 1, 6, "forts"); strList(r.vigilance, 0, 6, "vigilance");
  if (r.lacunes !== undefined) strList(r.lacunes, 0, 6, "lacunes");
  if (r.questions_manager !== undefined) strList(r.questions_manager, 0, 4, "questions_manager");
  if (!Object.hasOwn(RECOMMANDATIONS, r.recommandation)) errs.push(`« recommandation » : une valeur parmi ${Object.keys(RECOMMANDATIONS).join(", ")}`);
  if (!isStr(r.analyse, 3000)) errs.push("« analyse » : texte requis (3000 caractères au plus)");
  if (r.langues !== undefined && (typeof r.langues !== "object" || ["francais", "anglais"].some(k => r.langues[k] !== undefined && typeof r.langues[k] !== "string"))) errs.push("« langues » : { francais, anglais } en texte");
  if (r.cv !== undefined) {
    const c = r.cv;
    if (typeof c !== "object" || !Number.isInteger(c.adequation) || c.adequation < 0 || c.adequation > 100 || !Number.isInteger(c.formation_experience) || c.formation_experience < 0 || c.formation_experience > 100 || (c.resume !== undefined && !isStr(c.resume, 1000)))
      errs.push("« cv » : { adequation 0-100, formation_experience 0-100, resume texte }");
  }
  return errs;
}

/* ---- the stored evaluation, in the shape the recruiter screen already reads */
export function toStoredEval(r, grille, origine) {
  const now = new Date().toISOString();
  return {
    criteres: grille.map(g => { const c = r.criteres.find(x => x.id === g.id); return { id: g.id, note: c.note, justification: c.justification.trim(), exemple: (c.exemple || "").trim() }; }),
    entretienScore: r.score, synthese: r.analyse.trim(), forts: r.forts, vigilance: r.vigilance, lacunes: r.lacunes || [], questions_manager: r.questions_manager || [],
    argumentaire: "", competences: [], langues: { francais: r.langues?.francais || "", anglais: r.langues?.anglais || "" },
    recommandationIA: r.recommandation, origine, statutValidation: "a_valider", fiabilite: "Évaluation produite par IA à partir des réponses : à valider par un recruteur.", at: now,
  };
}
