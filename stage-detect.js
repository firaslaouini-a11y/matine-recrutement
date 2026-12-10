/* Does an application filed under a job (Analyst, Senior…) actually ask for an INTERNSHIP? (10 December 2026: candidates
   looking for a PFE apply by mistake to the wrong job on mymatine.com.) Rules only, no AI: the candidate's motivation
   (the text typed on mymatine.com, read from Odoo) and the CV's objective. A past internship in the CV is NOT a signal:
   only the wish for an internship is (« je recherche un stage », « stage de fin d'études à partir de février »…).
   The result is a proposal; the recruiter reclassifies (reclassement.js). */
import { norm } from "./avis-cv.js";

// in the motivation, a mention of an internship is a wish
const MOTIV = [
  /stage de fin d etudes/, /projet de fin d etudes/, /(^| )pfe( |$)/, /(^| )stage pfe( |$)/, /(^| )stagiaire( |$)/, /(^| )internship( |$)/, /(^| )intern( |$)/,
  /end of studies/, /graduation (project|internship)/, /(^| )stage (de|d une duree de) \d+ (a \d+ )?mois/, /(un|mon|le|votre|d un) stage( |$)/, /(^| )alternance( |$)/,
];
// in the CV, only the objective counts (a past internship is the usual content of a CV)
const CV = [
  /(recherche|cherche|a la recherche d|en quete d)( d)? ?(un )?stage/, /(looking|searching) for an? (internship|end of studies)/, /disponible (pour|a partir de)[^.]{0,40}stage/,
  /stage de fin d etudes (a partir|des|de \d+ mois|en \d{4}|pour)/, /(objectif|objective)[^.]{0,60}(stage|internship|pfe)/,
];
// in the CV, a hint only (to check): an end-of-studies project dated in the coming years
const CV_INDICE = [/(pfe|stage de fin d etudes|projet de fin d etudes)[^.]{0,30}(2026|2027|2028)/];
const lines = (t) => String(t || "").split(/\n|(?<=[.!?])\s+/).map(s => s.trim()).filter(Boolean);
function find(text, rules, max = 2) {
  const out = [];
  for (const l of lines(text)) { const n = " " + norm(l) + " "; if (rules.some(re => re.test(n))) { out.push(l.length > 200 ? l.slice(0, 197) + "…" : l); if (out.length >= max) break; } }
  return out;
}
/* detecterStage({ motivation, cv, camp }) → { vise, niveau: "fort" | "indice" | null, extraits: [{ source, texte }] }
   Only for a campaign that is not an internship already. */
export function detecterStage({ motivation = "", cv = "", camp = null }) {
  if (camp?.typeContrat === "stage_pfe") return { vise: false, niveau: null, extraits: [] };
  const m = find(motivation, MOTIV), c = find(cv, CV), ci = c.length ? [] : find(cv, CV_INDICE, 1);
  const extraits = [...m.map(t => ({ source: "motivation", texte: t })), ...[...c, ...ci].map(t => ({ source: "cv", texte: t }))];
  if (!extraits.length) return { vise: false, niveau: null, extraits };
  // the motivation, or the CV objective with a clear phrase: strong; a dated end-of-studies project alone: a hint to check
  return { vise: true, niveau: m.length || c.length ? "fort" : "indice", extraits };
}
// the motivation as text (Odoo keeps an HTML description)
export const htmlTexte = (h) => String(h || "").replace(/<br\s*\/?>/gi, "\n").replace(/<\/(p|div|li)>/gi, "\n").replace(/<[^>]+>/g, " ")
  .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&#39;|&apos;/g, "’").replace(/&quot;/g, "\"")
  .replace(/[ \t]+/g, " ").replace(/\n\s*\n+/g, "\n").trim().slice(0, 4000);
