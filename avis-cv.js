/* Avis sur le CV (lot 2): eligibility PROPOSED by the platform from the CV text, never decided by it.
   Rule decided by the administrator on 7 December 2026, in this order:
     1. a Tunisian public engineering school, IHEC (Carthage, called « IHEC Tunis »), TBS (Tunis Business School) or ENIT → éligible;
     2. otherwise an experience in consulting or in an investment fund (internships included) → éligible;
     3. otherwise a foreign school → éligible;
     otherwise → non éligible. Anything ambiguous (unreadable CV, school not recognised, weak hint) → à vérifier.
   No AI: normalised text matched against versioned lists (referentiels/*.json, overridable in data/referentiels/).
   The result carries its reason and the CV extracts that support it; the recruiter confirms or corrects it. */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const AVIS_VERSION = 3; // 2: the three conditions are always examined (criteres); 3: school level (cœur de cible / complémentaire) and ranking priority
const HERE = path.dirname(fileURLToPath(import.meta.url));
export const STATUTS = { eligible: "Éligible", a_verifier: "À vérifier", non_eligible: "Non éligible" };

// lower case, no accents, apostrophes and punctuation as spaces: « École Nationale d'Ingénieurs » → « ecole nationale d ingenieurs »
export const norm = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[’'`´]/g, " ").replace(/[^a-z0-9&+]+/g, " ").replace(/\s+/g, " ").trim();
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function loadReferentiels(dataDir) {
  const read = (name) => {
    for (const p of [dataDir && path.join(dataDir, "referentiels", name), path.join(HERE, "referentiels", name)].filter(Boolean)) {
      try { return { ...JSON.parse(fs.readFileSync(p, "utf8")), source: p.startsWith(HERE + path.sep + "referentiels") ? "défaut" : "personnalisé" }; } catch {}
    }
    return null;
  };
  return { ecoles: read("ecoles.json"), structures: read("structures.json") };
}

// compiled matchers: a SIGLE is matched case-sensitively as a whole word in the raw text (« ENIT », not « enit » in a word);
// a name or alias is matched as whole words in the normalised text
// compiled once per list (the referentials are loaded once): not again for every dossier
const COMPILES = new WeakMap();
function compile(list) {
  if (list && COMPILES.has(list)) return COMPILES.get(list);
  const out = (list || []).map(e => ({ ...e,
    sig: (e.sigles || []).map(s => new RegExp(`(^|[^A-Za-z0-9])${esc(s)}(?![A-Za-z0-9])`)),
    noms: (e.noms || []).map(n => new RegExp(`(^| )${esc(norm(n))}( |$)`)) }));
  if (list) COMPILES.set(list, out);
  return out;
}
// the line of the CV where a match was found, shortened: the evidence shown to the recruiter
function extrait(text, idx, len = 0) {
  const a = text.lastIndexOf("\n", idx) + 1, b = text.indexOf("\n", idx + len), line = text.slice(a, b < 0 ? undefined : b).trim();
  return line.length > 180 ? line.slice(Math.max(0, idx - a - 60), idx - a + len + 100).trim() + " …" : line;
}
function find(text, lines, e) {
  for (const re of e.sig) { const m = re.exec(text); if (m) return { idx: m.index + m[1].length, len: m[0].length - m[1].length }; }
  for (const re of e.noms) for (let i = 0; i < lines.length; i++) if (re.test(lines[i].n)) return { idx: lines[i].at, len: 0 };
  return null;
}

/* reperesCv(texte, ref) → { ecoles: [{ nom, coeur }], structures: [{ nom, type }], etrangeres: [nom] }: what the CV names,
   found with the same lists as the opinion (no AI). Used to word personalised interview questions (questions-perso.js). */
export function reperesCv(texte, ref) {
  const text = String(texte || ""); if (text.replace(/\s+/g, " ").trim().length < 200) return { ecoles: [], structures: [], etrangeres: [] };
  const lines = []; let at = 0;
  for (const l of text.split("\n")) { lines.push({ n: norm(l), at }); at += l.length + 1; }
  const E = compile(ref?.ecoles?.ecoles), S = compile(ref?.structures?.structures);
  const found = E.filter(e => find(text, lines, e)), ecoles = found.filter(x => !(x.generique && found.some(y => y !== x && y.groupe && y.groupe === x.groupe)));
  return {
    ecoles: ecoles.filter(e => e.reconnue).map(e => ({ nom: e.nom, coeur: e.niveau === "coeur" })),
    structures: S.filter(e => find(text, lines, e)).map(e => ({ nom: e.nom, type: e.type === "fonds" ? "fonds" : "cabinet" })),
    etrangeres: ecoles.filter(e => e.etrangere).map(e => e.nom),
  };
}

/* avisCv({ texte, odoo }, ref) → { statut, regle, raison, criteres: [{ id, libelle, etat, detail, extrait }], preuves, indices, version }
   The three conditions are ALWAYS examined (not only the first met), so that the recruiter sees, condition by condition,
   what was found in the CV: etat « oui », « a_verifier » (a hint to confirm), « non », or « inconnu » (CV unreadable). */
export const CRITERES = [
  { id: "ecole", libelle: "École reconnue (cœur de cible : EPT, SUP’COM, ENIT, ESSAI, INSAT, ENSI, TBS, IHEC Carthage, ENSIT, ENIS, ENIM ; sinon une autre école d’ingénieurs publique tunisienne, hors INAT)" },
  { id: "conseil", libelle: "Expérience en conseil ou en fonds d’investissement (stage compris)" },
  { id: "etranger", libelle: "École étrangère" },
];
export function avisCv({ texte, odoo = {} }, ref) {
  const text = String(texte || "");
  const crit = (id, etat, detail = "", extraitTxt = "") => ({ id, libelle: CRITERES.find(c => c.id === id).libelle, etat, detail, extrait: extraitTxt });
  const out = (statut, regle, raison, criteres, preuves = [], indices = []) => ({ statut, regle, raison, criteres, preuves, indices, version: AVIS_VERSION,
    priorite: statut === "eligible" ? (regle === 2 ? 3 : 4) : statut === "a_verifier" ? 5 : 6 });
  if (text.replace(/\s+/g, " ").trim().length < 200) {
    const c2 = odoo.anneesConseil > 0 ? crit("conseil", "oui", `${odoo.anneesConseil} an(s) selon la fiche Odoo`) : crit("conseil", "inconnu", "CV illisible");
    if (odoo.anneesConseil > 0) return out("eligible", 2, "Expérience en conseil : fiche Odoo (CV illisible, à lire dans le PDF)", [crit("ecole", "inconnu", "CV illisible"), c2, crit("etranger", "inconnu", "CV illisible")],
      [{ type: "odoo", libelle: "Odoo : expérience en consulting", extrait: `${odoo.anneesConseil} an(s) selon la fiche Odoo` }]);
    return out("a_verifier", null, "Texte du CV illisible ou absent (CV scanné ?) : à lire dans le PDF.", [crit("ecole", "inconnu", "CV illisible"), c2, crit("etranger", "inconnu", "CV illisible")]);
  }
  const lines = []; let at = 0;
  for (const l of text.split("\n")) { lines.push({ n: norm(l), at }); at += l.length + 1; }
  const E = compile(ref.ecoles?.ecoles), S = compile(ref.structures?.structures);
  const found = E.map(e => ({ e, m: find(text, lines, e) })).filter(x => x.m);
  // a generic entry (« IHEC » alone, « ESSEC », « Dauphine ») gives way to a more precise one of the same group
  const ecoles = found.filter(x => !(x.e.generique && found.some(y => y !== x && y.e.groupe && y.e.groupe === x.e.groupe)));
  const pr = (x, type) => ({ type, libelle: x.e.nom, extrait: extrait(text, x.m.idx, x.m.len) });
  const hit = (list) => { for (const { k, re } of list) for (const l of lines) if (re.test(l.n)) return { k, extrait: extrait(text, l.at) }; return null; };
  const kw = (list) => (list || []).map(k => ({ k, re: new RegExp(`(^| )${esc(norm(k))}( |$)`) }));

  // condition 1: a recognised school, core-target ones first (« cœur de cible »), then the complementary list
  const reconnues = ecoles.filter(x => x.e.reconnue).sort((a, b) => (a.e.niveau === "coeur" ? 0 : 1) - (b.e.niveau === "coeur" ? 0 : 1)), ambigues = ecoles.filter(x => x.e.ambigue), autres = ecoles.filter(x => !x.e.reconnue && !x.e.etrangere && !x.e.ambigue);
  const c1 = reconnues.length ? crit("ecole", "oui", reconnues.map(x => x.e.nom).join(", "), pr(reconnues[0], "ecole").extrait)
    : ambigues.length ? crit("ecole", "a_verifier", "à confirmer : " + ambigues.map(x => x.e.nom).join(", "), pr(ambigues[0], "ecole").extrait)
    : crit("ecole", "non", autres.length ? "école trouvée, hors des critères : " + autres.map(x => x.e.nom).join(", ") : "aucune école reconnue trouvée", autres[0] ? pr(autres[0], "ecole").extrait : "");
  // condition 2: consulting or investment fund (a structure of the list, a clear expression, or the Odoo field); a weak hint → à vérifier
  const structures = S.map(e => ({ e, m: find(text, lines, e) })).filter(x => x.m), f = hit(kw(ref.structures?.motsClesForts)), w = hit(kw(ref.structures?.motsClesFaibles));
  const preuves2 = structures.map(x => pr(x, x.e.type === "fonds" ? "fonds" : "cabinet"));
  if (f) preuves2.push({ type: "expression", libelle: f.k, extrait: f.extrait });
  if (odoo.anneesConseil > 0) preuves2.push({ type: "odoo", libelle: "Odoo : expérience en consulting", extrait: `${odoo.anneesConseil} an(s) selon la fiche Odoo` });
  const fort = structures.length || f || odoo.anneesConseil > 0;
  const c2 = fort ? crit("conseil", "oui", structures.length ? structures.map(x => x.e.nom).join(", ") : f ? "« " + f.k + " »" : `${odoo.anneesConseil} an(s) selon la fiche Odoo`, preuves2[0]?.extrait || "")
    : w ? crit("conseil", "a_verifier", "indice à confirmer : « " + w.k + " »", w.extrait) : crit("conseil", "non", "ni cabinet de conseil ni fonds d’investissement trouvés");
  // condition 3: a foreign school (of the foreign list, or a higher-education line with a foreign country or city)
  const etrangeres = ecoles.filter(x => x.e.etrangere);
  const PAYS = (ref.ecoles?.lieuxEtrangers || []).map(p => new RegExp(`(^| )${esc(norm(p))}( |$)`));
  const SUP = /(^| )(universite|university|universitat|universidad|ecole|school|institut|institute|college|business school|faculte|faculty|master|msc|mba|bachelor|licence|diplome|degree)( |$)/;
  const TN = /(^| )(tunisie|tunisia|tunis|sfax|sousse|monastir|gabes|bizerte|nabeul|kairouan|gafsa|carthage|manouba|ariana|ben arous|mahdia|jendouba|beja|medenine|tozeur|kef|siliana|zaghouan|kasserine|sidi bouzid|tataouine|kebili)( |$)/;
  const etr = etrangeres.length ? null : lines.find(l => SUP.test(l.n) && PAYS.some(re => re.test(l.n)) && !TN.test(l.n));
  const c3 = etrangeres.length ? crit("etranger", "oui", etrangeres.map(x => x.e.nom).join(", "), pr(etrangeres[0], "ecole_etrangere").extrait)
    : etr ? crit("etranger", "oui", "établissement hors de Tunisie", extrait(text, etr.at)) : crit("etranger", "non", "aucune école étrangère trouvée");
  const criteres = [c1, c2, c3];

  // the decision, in the order of the rule; « priorite » ranks the dossiers (1 = core-target school … 6 = not eligible)
  if (c1.etat === "oui") { const coeur = reconnues[0].e.niveau === "coeur";
    return { ...out("eligible", 1, "École reconnue" + (coeur ? " (cœur de cible)" : " (liste complémentaire)") + " : " + c1.detail, criteres, reconnues.map(x => pr(x, "ecole"))), niveauEcole: coeur ? "coeur" : "complementaire", priorite: coeur ? 1 : 2 }; }
  if (c2.etat === "oui") return out("eligible", 2, "Expérience en conseil ou en fonds d’investissement : " + c2.detail, criteres, preuves2, ambigues.map(x => pr(x, "ecole_ambigue")));
  if (c3.etat === "oui") return out("eligible", 3, "École étrangère : " + c3.detail, criteres, etrangeres.length ? etrangeres.map(x => pr(x, "ecole_etrangere")) : [{ type: "ecole_etrangere", libelle: "établissement hors de Tunisie", extrait: c3.extrait }]);
  if (c1.etat === "a_verifier" || c2.etat === "a_verifier") return out("a_verifier", null, [c1.etat === "a_verifier" && "École " + c1.detail, c2.etat === "a_verifier" && "Expérience en conseil : " + c2.detail].filter(Boolean).join(" · "), criteres,
    [...ambigues.map(x => pr(x, "ecole_ambigue")), ...(c2.etat === "a_verifier" ? [{ type: "indice", libelle: w.k, extrait: w.extrait }] : [])]);
  return out("non_eligible", null, autres.length ? "École hors des critères : " + autres.map(x => x.e.nom).join(", ") + " ; ni conseil ni fonds d’investissement, ni école étrangère" : "Aucune école reconnue, ni expérience en conseil ou en fonds d’investissement, ni école étrangère trouvée dans le CV",
    criteres, autres.map(x => pr(x, "ecole")));
}
