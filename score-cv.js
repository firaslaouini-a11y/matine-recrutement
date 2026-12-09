/* Preliminary CV score out of 100, computed by RULES (no AI) when a dossier arrives. It ranks the « Contacts prioritaires »;
   it is distinct from the final score (after the interview and the test) and NEVER rejects anyone automatically.
   Five criteria, each with its points and the reason (and the CV line that supports it):
     école éligible (référentiel des écoles)                 30
     stage ou expérience en conseil / fonds d'investissement 25
     niveau de diplôme                                       15
     correspondance avec les mots-clés de l'offre            20
     langues (français, anglais)                             10
   The recruiter may correct the total (journaled); the computed detail stays visible. */
import { avisCv, reperesCv, norm } from "./avis-cv.js";

export const SCORE_VERSION = 2; // 2: IHEC Carthage, TBS, ENIT above the other core-target schools
export const BAREME = { ecole: 30, conseil: 25, diplome: 15, offre: 20, langues: 10 };
// the school criterion (30 points), by tier
export const ECOLE_PTS = { prioritaire: 30, coeur: 24, publique: 18, etrangere: 15, aConfirmer: 8 };
const PRIORITAIRES = /^(IHEC Carthage|TBS|ENIT)\b/; // names of the referential (referentiels/ecoles.json)
const LIB = { ecole: "École éligible", conseil: "Stage ou expérience en conseil ou en fonds d’investissement", diplome: "Niveau de diplôme", offre: "Correspondance avec les mots-clés de l’offre", langues: "Langues" };

// words of the offer that carry its meaning (title, description, requirements, missions, profile, expected keywords)
const STOP = new Set("les des une pour dans avec sur par que qui est sont aux ces ses son mon mes vos nos leur plus pas tout tous etre avoir fait faire comme mais donc car elle elles nous vous ils the and for with that this from have has are was were you your our their will can not its into about poste stage stagiaire candidat profil equipe matine consulting mission missions odoo copie senior junior niveau annee annees experience bonne bonnes tres capacite capacites".split(" "));
const DEFAUT_OFFRE = ["conseil", "strategie", "analyse", "excel", "powerpoint", "finance", "marche", "donnees", "gestion de projet", "recommandations", "modelisation", "etude"];
export function motsOffre(camp) {
  const txt = [camp?.titre, camp?.description, camp?.exigences, camp?.missions, camp?.profil, camp?.experienceRequise].filter(Boolean).join(" ");
  const kw = Object.values(camp?.motsCles || {}).flatMap(x => x?.mots || (Array.isArray(x) ? x : []));
  const words = [...new Set([...kw.map(norm), ...norm(txt).split(" ").filter(w => w.length >= 4 && !STOP.has(w) && !/^\d+$/.test(w))])].filter(Boolean);
  return words.length >= 5 ? words.slice(0, 25) : [...new Set([...words, ...DEFAUT_OFFRE])].slice(0, 25);
}
function ligne(text, re) {
  for (const l of String(text || "").split("\n")) if (re.test(" " + norm(l) + " ")) { const s = l.trim(); return s.length > 160 ? s.slice(0, 157) + "…" : s; }
  return "";
}

export function scoreCv({ texte, odoo = {}, camp = null }, ref) {
  const text = String(texte || ""), N = " " + norm(text) + " ";
  const lisible = text.replace(/\s+/g, " ").trim().length >= 200;
  const crit = [];
  const add = (id, points, motif, extrait = "") => crit.push({ id, libelle: LIB[id], points: Math.max(0, Math.min(BAREME[id], Math.round(points))), max: BAREME[id], motif, extrait });
  if (!lisible && !(odoo.anneesConseil > 0)) {
    Object.keys(BAREME).forEach(id => add(id, 0, "CV illisible ou absent : à lire dans le PDF"));
    return { total: 0, version: SCORE_VERSION, lisible: false, criteres: crit };
  }
  const A = avisCv({ texte: text, odoo }, ref), R = reperesCv(text, ref), C = (id) => A.criteres.find(c => c.id === id) || {};
  // 1. school
  const ce = C("ecole"), et = C("etranger");
  // decided on 9 December 2026: IHEC Carthage, TBS and ENIT weigh more than the other core-target schools
  const prio = R.ecoles.find(e => PRIORITAIRES.test(e.nom));
  if (ce.etat === "oui" && prio) add("ecole", ECOLE_PTS.prioritaire, "École prioritaire (IHEC Carthage, TBS, ENIT) : " + prio.nom, ce.extrait);
  else if (ce.etat === "oui") { const coeur = R.ecoles.some(e => e.coeur); add("ecole", coeur ? ECOLE_PTS.coeur : ECOLE_PTS.publique, (coeur ? "École « cœur de cible » : " : "Autre école d’ingénieurs publique reconnue : ") + ce.detail, ce.extrait); }
  else if (et.etat === "oui") add("ecole", ECOLE_PTS.etrangere, "École étrangère : " + et.detail, et.extrait);
  else if (ce.etat === "a_verifier") add("ecole", ECOLE_PTS.aConfirmer, "École " + ce.detail, ce.extrait);
  else add("ecole", 0, ce.detail ? ce.detail.charAt(0).toUpperCase() + ce.detail.slice(1) : "Aucune école reconnue trouvée", ce.extrait || "");
  // 2. consulting / investment fund
  const cc = C("conseil");
  if (cc.etat === "oui") add("conseil", R.structures.length || odoo.anneesConseil > 0 ? 25 : 20, (R.structures.length ? "Structure reconnue : " : "Expérience : ") + cc.detail, cc.extrait);
  else if (cc.etat === "a_verifier") add("conseil", 10, "Indice à confirmer : " + cc.detail.replace(/^indice à confirmer : /, ""), cc.extrait);
  else add("conseil", 0, "Ni cabinet de conseil ni fonds d’investissement trouvés");
  // 3. degree level (the highest found)
  const DIP = [
    [15, "Doctorat", /( doctorat | phd | ph d | docteur )/],
    [15, "Master, MBA ou diplôme d’ingénieur (bac+5)", /( master | mastere | msc | m sc | mba | m2 | bac 5 | diplome d ingenieur | cycle d ingenieur | cycle ingenieur | ingenieur en | ecole d ingenieurs | eleve ingenieur | grande ecole )/],
    [10, "Bac+4 (master 1)", /( m1 | master 1 | bac 4 | maitrise )/],
    [6, "Licence ou bachelor (bac+3)", /( licence | bachelor | bsc | b sc | bac 3 | lmd )/],
  ];
  const dip = DIP.find(([, , re]) => re.test(N));
  if (dip) add("diplome", dip[0], dip[1], ligne(text, dip[2]));
  else add("diplome", 0, "Niveau de diplôme non trouvé dans le CV");
  // 4. the offer's keywords
  const M = motsOffre(camp), found = M.filter(w => N.includes(" " + w + " "));
  const cible = Math.min(10, M.length);
  add("offre", cible ? 20 * found.length / cible : 0, found.length ? `${found.length} mot(s)-clé(s) de l’offre retrouvé(s) : ${found.slice(0, 8).join(", ")}${found.length > 8 ? "…" : ""}` : "Aucun mot-clé de l’offre retrouvé", "");
  // 5. languages
  const EN_HAUT = /( anglais| english)[^.\n]{0,40}( c1 | c2 | courant | bilingue | fluent | professionnel | avance | advanced | native )|( toeic | toefl | ielts | cambridge )/;
  let lp = 0; const lm = [];
  if (EN_HAUT.test(N)) { lp += 6; lm.push("anglais courant ou certifié"); } else if (/( anglais | english )/.test(N)) { lp += 3; lm.push("anglais mentionné (niveau non précisé)"); }
  if (/( francais | french )[^.\n]{0,40}( c1 | c2 | courant | bilingue | natif | maternelle | fluent | native )/.test(N)) { lp += 3; lm.push("français courant"); } else if (/( francais | french )/.test(N)) { lp += 2; lm.push("français mentionné"); }
  if (/( allemand | espagnol | italien | german | spanish | italian | chinois | mandarin )/.test(N)) { lp += 1; lm.push("une autre langue"); }
  add("langues", lp, lm.length ? lm.join(", ") : "Aucune langue mentionnée", ligne(text, /( anglais | english | francais | french )/));
  return { total: crit.reduce((a, c) => a + c.points, 0), version: SCORE_VERSION, lisible: true, criteres: crit };
}
