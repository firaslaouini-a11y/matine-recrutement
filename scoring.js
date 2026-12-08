// Server-side copy of the page's scoring rules, used by the REST API and the webhooks.
// KEEP IN SYNC with "Matine Consulting · Recrutement IA.html" (QUEST, LOGIC levels, DEF_W, DEF_T, globalOf, recoOf).
// The end-to-end test checks that the API returns the same global score as the recruiter screen.

export const DEF_W = { cv: 20, formation: 15, questionnaire: 10, entretien: 35, logique: 20 };
export const DEF_T = { haut: 80, moyen: 60 };
export const COMPS = ["cv", "formation", "questionnaire", "entretien", "logique"];
export const RECO = { rec: "Entretien manager recommandé", rev: "À examiner", np: "Non prioritaire", na: "Évaluation incomplète" };
export const DECISIONS = ["En attente", "Entretien manager planifié", "À revoir", "Non retenu", "Embauché"];

const QUEST = [
  { id: "duree", type: "choice", o: ["Moins de 3 mois", "3 à 4 mois", "4 à 6 mois", "Plus de 6 mois"], pts: [0, 10, 20, 15] },
  { id: "dispo", type: "date" },
  { id: "fr", type: "choice", o: ["A2", "B1", "B2", "C1", "C2", "Langue maternelle"], pts: [0, 6, 12, 15, 15, 15] },
  { id: "en", type: "choice", o: ["A2", "B1", "B2", "C1", "C2", "Langue maternelle"], pts: [0, 6, 12, 15, 15, 15] },
  { id: "mob", type: "choice", o: ["Oui", "Selon la mission", "Non"], pts: [15, 10, 0] },
  { id: "xp", type: "choice", o: ["Oui, plusieurs", "Oui, un", "Non"], pts: [15, 12, 5] },
];
// reasoning test: category and level of each item, from the bank banques/logique.json (v3 lot D); the key itself is
// used from the db doc config/logique
import fs from "node:fs";
const LOGIC = (() => {
  const m = { S1: ["S", 1], S2: ["S", 1], S3: ["S", 1], S4: ["S", 2], S5: ["S", 2], S6: ["S", 2], N1: ["N", 1], N2: ["N", 1], N3: ["N", 1], N4: ["N", 2], N5: ["N", 2], N6: ["N", 2],
    P1: ["P", 1], P2: ["P", 1], P3: ["P", 1], P4: ["P", 2], P5: ["P", 2], P6: ["P", 2], V1: ["V", 1], V2: ["V", 1], V3: ["V", 1], V4: ["V", 2], V5: ["V", 2], V6: ["V", 2] };
  try { for (const it of JSON.parse(fs.readFileSync(new URL("./banques/logique.json", import.meta.url), "utf8")).items) m[it.id] = [it.cat, it.lvl]; } catch {}
  return m;
})();

export const W = (camp) => ({ ...DEF_W, ...(camp?.poids || {}) });
export const T = (camp) => ({ ...DEF_T, ...(camp?.seuils || {}) });

// v2: a campaign carries a copy of its template ("modele"), pre-selection questions included; v1 campaigns use QUEST
export function scoreQuest(ans, camp, now = new Date()) {
  let total = 0;
  const quest = Array.isArray(camp?.modele?.quest) && camp.modele.quest.length ? camp.modele.quest : QUEST;
  for (const q of quest) {
    let p = 0;
    if (q.type === "date") {
      const d = ans?.[q.id] ? new Date(ans[q.id]) : null;
      if (d) {
        const start = camp?.dateDebut ? new Date(camp.dateDebut) : null;
        if (start) { const diff = (d - start) / 864e5; p = diff <= 0 ? 20 : diff <= 30 ? 10 : 0; }
        else { const diff = (d - now) / 864e5; p = diff <= 90 ? 20 : 10; }
      }
    } else { const i = q.o.indexOf(ans?.[q.id]); p = i >= 0 ? q.pts[i] : 0; }
    total += p;
  }
  return Math.round(total);
}

/* The answers that count: with a server draw (ltS = dossier.ltServeur), exactly the drawn questions, in the served
   option order (perm maps it back to the bank's); otherwise (dossiers of earlier versions), each question once. */
export function logicAnswers(lt, ltS) {
  const rep = Array.isArray(lt?.reponses) ? lt.reponses : [];
  if (ltS?.items?.length) return ltS.items.map(({ id, perm }) => { const a = rep.find(x => x?.id === id); const c = Number.isInteger(a?.choix) && Array.isArray(perm) ? perm[a.choix] : null; return { ...(a || {}), id, choix: c ?? null }; });
  const seen = new Set(); return rep.filter(a => a?.id && !seen.has(a.id) && seen.add(a.id));
}
export function scoreLogic(lt, cles, ltS) {
  if (!lt?.reponses) return null;
  // always recomputed from the answer key: "score" and "correct" in the dossier are written by the candidate
  const rep = logicAnswers(lt, ltS);
  if (!cles) return { score: null, bonnes: null, total: rep.length };
  let earned = 0, max = 0, bonnes = 0;
  for (const a of rep) {
    const [, lvl] = LOGIC[a.id] || [null, 1];
    const w = lvl === 2 ? 1.5 : 1; max += w;
    if (typeof cles[a.id] === "number" && a.choix === cles[a.id]) { earned += w; bonnes++; }
  }
  return { score: max ? Math.round(earned / max * 100) : 0, bonnes, total: rep.length };
}

/* One candidate = raw dossier + evaluation (+ campaign, answer key) → the same numbers the recruiter screen shows. */
export function scoreCandidate(d, ev, camp, cles) {
  const q = d.questionnaire?.reponses ? scoreQuest(d.questionnaire.reponses, camp) : null;
  const lg = d.logique ? scoreLogic(d.logique, cles, d.ltServeur) : null;
  const s = { cv: ev?.cv?.adequation, formation: ev?.cv?.formation_experience, questionnaire: q, entretien: ev?.eval?.entretienScore, logique: lg?.score };
  const w = W(camp); let num = 0, den = 0; const missing = [];
  // a candidate received from Odoo has no pre-selection questionnaire in his journey: not applicable (same as the page's naOf)
  const na = d?.source === "odoo" ? new Set(["questionnaire"]) : null;
  for (const k of COMPS) { if (na?.has(k)) continue; if (typeof s[k] === "number" && isFinite(s[k])) { num += w[k] * s[k]; den += w[k]; } else if (w[k] > 0) missing.push(k); }
  const score = den ? Math.round(num / den) : null, complete = den > 0 && missing.length === 0;
  const t = T(camp);
  const reco = !complete || score == null ? "na" : score >= t.haut ? "rec" : score >= t.moyen ? "rev" : "np";
  return { score, complete, missing, reco, components: s, logique: lg };
}
