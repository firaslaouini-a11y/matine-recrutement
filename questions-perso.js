/* Personalised interview questions, WITHOUT AI during the interview (QUESTIONS_PERSO_ENABLED, lot 8).
   1. From the CV, for every candidate: 1 or 2 questions worded from what the CV names (school, consulting firm or
      investment fund, foreign school), found with the opinion's lists (avis-cv.js, no AI).
   2. Prepared by Claude Code BEFORE the interview (skill /preparer-questions, run by the recruiter with the firm's
      Claude subscription, on anonymised dossiers): 3 to 5 questions, a DRAFT the recruiter validates or corrects on the
      sheet. Validated questions replace those of point 1.
   3. A keyword tree: after an answer in French (parts 1 and 2), when it mentions a theme (data, client, team…), Lina adds
      the matching question (2 at most per interview, each theme once). The campaign may define its own tree.
   The questions are inserted in part 1, after « présentez-vous ». Nothing here calls an AI. */
import { reperesCv } from "./avis-cv.js";

export const MAX_ITEMS = 5, MAX_AUTO = 2, MAX_ARBRE = 2;

// the default tree (French parts); « si »: words looked for in the answer (accents and case ignored, whole words)
export const ARBRE_DEFAUT = [
  { id: "donnees", si: ["data", "donnees", "excel", "python", "power bi", "statistique", "statistiques", "chiffres", "tableau de bord", "sql"],
    question: "Vous parlez de données : décrivez une analyse chiffrée que vous avez menée, les données utilisées et la conclusion que vous en avez tirée.",
    mots: ["donnees", "analyse", "resultat", "conclusion", "chiffre"] },
  { id: "client", si: ["client", "clients", "terrain", "interlocuteur", "partenaire", "partenaires"],
    question: "Racontez une situation concrète avec un client ou un interlocuteur externe : quel était l’enjeu, et comment l’avez-vous géré ?",
    mots: ["enjeu", "client", "solution", "resultat"] },
  { id: "equipe", si: ["equipe", "groupe", "collegues", "binome", "collectif"],
    question: "Dans ce travail en équipe, quel a été votre rôle exact, et comment avez-vous géré un désaccord ?",
    mots: ["role", "desaccord", "equipe", "solution"] },
  { id: "strategie", si: ["strategie", "marche", "concurrence", "concurrents", "business plan"],
    question: "Comment structureriez-vous l’analyse d’un nouveau marché pour un client ? Citez les grandes étapes.",
    mots: ["marche", "concurrence", "taille", "segment", "recommandation"] },
];

const clean = (s, n) => String(s ?? "").replace(/[\u0000-\u001f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, n);
// checks and normalises a list of questions (from Claude or from the recruiter): 1 to 5, each 15–300 characters
export function validItems(items) {
  if (!Array.isArray(items) || !items.length) return { error: "au moins une question attendue" };
  if (items.length > MAX_ITEMS) return { error: `${MAX_ITEMS} questions au plus` };
  const out = [];
  for (const [i, it] of items.entries()) {
    const q = clean(typeof it === "string" ? it : it?.q, 300);
    if (q.length < 15) return { error: `question ${i + 1} : trop courte (15 caractères au moins)` };
    const mots = (Array.isArray(it?.mots) ? it.mots : []).map(m => clean(m, 40)).filter(Boolean).slice(0, 12);
    const relance = clean(it?.relance, 250);
    out.push({ q, mots, ...(relance.length >= 10 ? { relance } : {}) });
  }
  return { items: out };
}

// 1 or 2 questions worded from the CV (no AI): consulting firm or fund first, then school, then foreign school
export function autoQuestions(texte, ref) {
  const R = reperesCv(texte, ref), out = [];
  const st = R.structures[0];
  if (st) out.push({ q: st.type === "fonds"
      ? `Votre CV mentionne une expérience chez ${st.nom}. Qu’avez-vous appris sur l’analyse d’un investissement, et quelle a été votre contribution ?`
      : `Votre CV mentionne une expérience chez ${st.nom}. Quelle a été votre contribution principale, et quel résultat avez-vous obtenu ?`,
    mots: ["contribution", "resultat", "mission", "client", "analyse"], source: "cv" });
  const ec = R.ecoles[0];
  if (ec && out.length < MAX_AUTO) out.push({ q: `Qu’est-ce que votre formation à ${ec.nom} vous apporte pour un métier de conseil ? Donnez un exemple concret.`, mots: ["exemple", "projet", "methode", "competence"], source: "cv" });
  const et = R.etrangeres[0];
  if (et && out.length < MAX_AUTO) out.push({ q: `Vous avez étudié à ${et} : qu’en retenez-vous pour travailler dans des équipes internationales ?`, mots: ["international", "equipe", "culture", "adaptation"], source: "cv" });
  return out.slice(0, MAX_AUTO);
}

// the tree of a campaign: its own (camp.arbreQuestions) when valid, otherwise the default one
export function arbreOf(camp) {
  const A = Array.isArray(camp?.arbreQuestions) ? camp.arbreQuestions.filter(b => Array.isArray(b?.si) && b.si.length && clean(b.question, 300).length >= 15) : [];
  return (A.length ? A : ARBRE_DEFAUT).map((b, i) => ({ id: String(b.id || "b" + i).slice(0, 30), si: b.si.map(s => clean(s, 40)).filter(Boolean).slice(0, 20), question: clean(b.question, 300), mots: (b.mots || []).map(m => clean(m, 40)).filter(Boolean).slice(0, 12) }));
}

/* what the candidate's interview gets: the validated questions prepared with Claude when there are some, otherwise
   the CV questions; plus the tree. ev: evaluations/<key> (recruiters only), d: the dossier, camp: the campaign */
export function questionsFor({ d, ev, camp, ref }) {
  const P = ev?.questionsPerso;
  const items = P?.statut === "validees" && P.items?.length ? P.items.map(x => ({ ...x, source: "preparee" })) : P?.statut === "retirees" ? [] : autoQuestions(d?.cvTexte || "", ref);
  return { items, arbre: arbreOf(camp), maxArbre: MAX_ARBRE };
}
