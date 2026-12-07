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

export const AVIS_VERSION = 1;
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
function compile(list) {
  return (list || []).map(e => ({ ...e,
    sig: (e.sigles || []).map(s => new RegExp(`(^|[^A-Za-z0-9])${esc(s)}(?![A-Za-z0-9])`)),
    noms: (e.noms || []).map(n => new RegExp(`(^| )${esc(norm(n))}( |$)`)) }));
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

/* avisCv({ texte, odoo }, ref) → { statut, regle, raison, preuves: [{ type, libelle, extrait }], indices: [...], version } */
export function avisCv({ texte, odoo = {} }, ref) {
  const text = String(texte || "");
  const out = (statut, regle, raison, preuves = [], indices = []) => ({ statut, regle, raison, preuves, indices, version: AVIS_VERSION });
  if (text.replace(/\s+/g, " ").trim().length < 200) return out("a_verifier", null, "Texte du CV illisible ou absent (CV scanné ?) : à lire dans le PDF.");
  const lines = []; let at = 0;
  for (const l of text.split("\n")) { lines.push({ n: norm(l), at }); at += l.length + 1; }
  const E = compile(ref.ecoles?.ecoles), S = compile(ref.structures?.structures);
  const found = E.map(e => ({ e, m: find(text, lines, e) })).filter(x => x.m);
  // a generic entry (« IHEC » alone, « ESSEC », « Dauphine ») gives way to a more precise one of the same group
  const ecoles = found.filter(x => !(x.e.generique && found.some(y => y !== x && y.e.groupe && y.e.groupe === x.e.groupe)));
  const pr = (x, type) => ({ type, libelle: x.e.nom, extrait: extrait(text, x.m.idx, x.m.len) });

  // 1. a recognised school
  const reconnues = ecoles.filter(x => x.e.reconnue);
  if (reconnues.length) return out("eligible", 1, "École reconnue : " + reconnues.map(x => x.e.nom).join(", "), reconnues.map(x => pr(x, "ecole")));
  const ambigues = ecoles.filter(x => x.e.ambigue);

  // 2. consulting or investment fund: a structure of the list or a clear expression → éligible; a weak hint → à vérifier
  const structures = S.map(e => ({ e, m: find(text, lines, e) })).filter(x => x.m);
  const fort = (ref.structures?.motsClesForts || []).map(k => ({ k, re: new RegExp(`(^| )${esc(norm(k))}( |$)`) }));
  const faible = (ref.structures?.motsClesFaibles || []).map(k => ({ k, re: new RegExp(`(^| )${esc(norm(k))}( |$)`) }));
  const hit = (list) => { for (const { k, re } of list) for (const l of lines) if (re.test(l.n)) return { k, extrait: extrait(text, l.at) }; return null; };
  const f = hit(fort);
  if (structures.length || f || odoo.anneesConseil > 0) {
    const preuves = structures.map(x => pr(x, x.e.type === "fonds" ? "fonds" : "cabinet"));
    if (f) preuves.push({ type: "expression", libelle: f.k, extrait: f.extrait });
    if (odoo.anneesConseil > 0) preuves.push({ type: "odoo", libelle: "Odoo : expérience en consulting", extrait: `${odoo.anneesConseil} an(s) selon la fiche Odoo` });
    const qui = structures.length ? structures.map(x => x.e.nom).join(", ") : f ? "« " + f.k + " »" : "fiche Odoo";
    return out("eligible", 2, "Expérience en conseil ou en fonds d’investissement : " + qui, preuves, ambigues.map(x => pr(x, "ecole_ambigue")));
  }

  // 3. a foreign school: a school of the foreign list, or a line with a higher-education word and a foreign country or city
  const etrangeres = ecoles.filter(x => x.e.etrangere);
  if (etrangeres.length) return out("eligible", 3, "École étrangère : " + etrangeres.map(x => x.e.nom).join(", "), etrangeres.map(x => pr(x, "ecole_etrangere")));
  const PAYS = (ref.ecoles?.lieuxEtrangers || []).map(p => new RegExp(`(^| )${esc(norm(p))}( |$)`));
  const SUP = /(^| )(universite|university|universitat|universidad|ecole|school|institut|institute|college|business school|faculte|faculty|master|msc|mba|bachelor|licence|diplome|degree)( |$)/;
  const TN = /(^| )(tunisie|tunisia|tunis|sfax|sousse|monastir|gabes|bizerte|nabeul|kairouan|gafsa|carthage|manouba|ariana|ben arous|mahdia|jendouba|beja|medenine|tozeur|kef|siliana|zaghouan|kasserine|sidi bouzid|tataouine|kebili)( |$)/;
  const etr = lines.find(l => SUP.test(l.n) && PAYS.some(re => re.test(l.n)) && !TN.test(l.n));
  if (etr) return out("eligible", 3, "École étrangère (lieu hors de Tunisie)", [{ type: "ecole_etrangere", libelle: "établissement hors de Tunisie", extrait: extrait(text, etr.at) }]);

  // ambiguous: a school that may be the right one, or a weak hint of consulting
  const w = hit(faible);
  if (ambigues.length || w) return out("a_verifier", null, [ambigues.length && "École à confirmer : " + ambigues.map(x => x.e.nom).join(", "), w && "Indice d’expérience en conseil à confirmer : « " + w.k + " »"].filter(Boolean).join(" · "),
    [...ambigues.map(x => pr(x, "ecole_ambigue")), ...(w ? [{ type: "indice", libelle: w.k, extrait: w.extrait }] : [])]);
  const autres = ecoles.filter(x => !x.e.reconnue && !x.e.etrangere && !x.e.ambigue);
  return out("non_eligible", null, autres.length ? "École hors des critères : " + autres.map(x => x.e.nom).join(", ") + " ; ni conseil ni fonds d’investissement, ni école étrangère" : "Aucune école reconnue, ni expérience en conseil ou en fonds d’investissement, ni école étrangère trouvée dans le CV",
    autres.map(x => pr(x, "ecole")));
}
