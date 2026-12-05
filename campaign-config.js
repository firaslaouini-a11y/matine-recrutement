/* Editable configuration of a campaign, for the MCP tools campaign_config_get / campaign_config_update (v3, lot B).
   A patch is PARTIAL (only the keys given change), checked against a strict schema, and shown as a readable diff
   before anything is written. The recruiter screen keeps editing the same fields (campaign editor, template editor).
   KEEP IN SYNC with the campaign editor and checkModele() in "Matine Consulting · Recrutement IA.html". */
import { DEF_W, DEF_T, COMPS } from "./scoring.js";

const RELANCE_RULES = ["anglais", "anglais_en", "court", "court_en", "horsSujet", "horsSujet_en", "motsCles", "motsCles_en", "star_action", "star_action_en", "star_resultat", "star_resultat_en"];
const MODES = ["ecrit", "oral", "auto", "oral_obligatoire"];
const TEXT = { titre: 120, description: 3000, exigences: 3000, missions: 3000, profil: 3000, experienceRequise: 300, lieu: 120 };

// the editable view of one campaign (no candidate data: a campaign holds none)
export function configOf(camp) {
  const m = camp?.modele || null;
  return {
    titre: camp?.titre || "", typeContrat: camp?.typeContrat || "stage_pfe", active: camp?.active !== false, modeEntretien: camp?.modeEntretien || "oral",
    description: camp?.description || "", exigences: camp?.exigences || "", missions: camp?.missions || "", profil: camp?.profil || "", experienceRequise: camp?.experienceRequise || "", lieu: camp?.lieu || "",
    poids: { ...DEF_W, ...(camp?.poids || {}) }, seuils: { ...DEF_T, ...(camp?.seuils || {}) },
    relanceMinMots: camp?.relanceMinMots || 25, motsCles: camp?.motsCles || {}, etapesRecrutement: camp?.etapesRecrutement || [],
    relectureTranscription: !!camp?.relectureTranscription, testExclues: camp?.testExclues || [],
    modele: m ? { nom: m.nom || "", quest: m.quest || [], parts: m.parts || [], grille: m.grille || [], relances: m.relances || null }
              : "modèle standard du type de contrat (copie non encore faite : questions, parties et grille ne sont modifiables qu’en envoyant un « modele » complet)",
  };
}

const isObj = (v) => v && typeof v === "object" && !Array.isArray(v);
const str = (v, max, min = 1) => typeof v === "string" && v.trim().length >= min && v.length <= max;

function checkModele(m, errs, partial) {
  if (!isObj(m)) return errs.push("« modele » : un objet { quest, parts, grille, relances }");
  const allowed = ["nom", "quest", "parts", "grille", "relances"];
  for (const k of Object.keys(m)) if (!allowed.includes(k)) errs.push(`« modele.${k} » : champ inconnu`);
  if (!partial || m.quest !== undefined) {
    if (!Array.isArray(m.quest) || !m.quest.length) errs.push("« modele.quest » : au moins une question de présélection");
    else {
      m.quest.forEach((q, i) => {
        if (!q?.id || !str(q.q, 300)) errs.push(`présélection n° ${i + 1} : « id » et « q » obligatoires`);
        if (q?.type === "date") return;
        if (q?.type !== "choice" || !Array.isArray(q.o) || !Array.isArray(q.pts) || q.o.length !== q.pts.length || q.o.length < 2 || !q.pts.every(p => Number.isFinite(p) && p >= 0 && p <= 100))
          errs.push(`présélection « ${q?.id || i + 1} » : type "choice" avec autant de réponses (o) que de points (pts, 0 à 100), ou type "date"`);
      });
      if (new Set(m.quest.map(q => q?.id)).size !== m.quest.length) errs.push("présélection : chaque « id » doit être unique");
    }
  }
  if (!partial || m.parts !== undefined) {
    if (!Array.isArray(m.parts) || !m.parts.length) errs.push("« modele.parts » : au moins une partie d’entretien");
    else m.parts.forEach((p, i) => {
      if (!str(p?.titre, 80) || !["fr", "en"].includes(p?.langue) || !(p?.sec > 0 && p.sec <= 3600)) errs.push(`partie n° ${i + 1} : « titre », « langue » ("fr" ou "en") et « sec » (1 à 3600) obligatoires`);
      if (p?.core !== null && (!Array.isArray(p?.core) || !p.core.length || p.core.some(x => !str(x, 500)))) errs.push(`partie n° ${i + 1} : « core » = liste de questions (500 caractères au plus), ou null pour le cas de la spécialité`);
    });
  }
  if (!partial || m.grille !== undefined) {
    if (!Array.isArray(m.grille) || m.grille.length < 3 || m.grille.length > 15) errs.push("« modele.grille » : 3 à 15 critères");
    else {
      m.grille.forEach((g, i) => {
        if (!g?.id || !/^[a-z0-9_]{2,30}$/.test(g.id) || !str(g.label, 120) || !str(g.short, 40) || !str(g.desc, 600)) errs.push(`critère n° ${i + 1} : « id » (minuscules), « label », « short » et « desc » obligatoires`);
        if (g?.niveau !== undefined && !["obligatoire", "souhaitable"].includes(g.niveau)) errs.push(`critère « ${g?.id} » : « niveau » vaut "obligatoire" ou "souhaitable"`);
        if (g?.indices !== undefined && (!Array.isArray(g.indices) || g.indices.length > 10 || !g.indices.every(x => str(x, 200)))) errs.push(`critère « ${g?.id} » : « indices » = liste de 10 textes au plus`);
      });
      if (new Set(m.grille.map(g => g?.id)).size !== m.grille.length) errs.push("grille : chaque « id » doit être unique");
    }
  }
  if (m.relances != null) {
    if (!isObj(m.relances)) errs.push("« modele.relances » : un objet { nom de la règle : texte }");
    else for (const [k, v] of Object.entries(m.relances)) {
      if (!RELANCE_RULES.includes(k)) errs.push(`relance « ${k} » inconnue (règles : ${RELANCE_RULES.join(", ")})`);
      const texts = Array.isArray(v) ? v : [v];
      if (!texts.length || texts.length > 3 || !texts.every(t => str(t, 300))) errs.push(`relance « ${k} » : un texte (ou 2 à 3 variantes) de 300 caractères au plus`);
      if (texts.some(t => /prénom|prenom|\{(?!mots\})/i.test(String(t)))) errs.push(`relance « ${k} » : générique (pas de prénom ni d’autre variable que {mots})`);
    }
  }
}

/* returns { errors, next } : the campaign after the patch, or the list of problems (nothing is applied then) */
export function applyPatch(camp, patch) {
  const errs = [];
  if (!isObj(patch) || !Object.keys(patch).length) return { errors: ["le patch doit être un objet non vide"] };
  const next = JSON.parse(JSON.stringify(camp || {}));
  for (const [k, v] of Object.entries(patch)) {
    if (k in TEXT) { if (typeof v !== "string" || v.length > TEXT[k] || (k === "titre" && !v.trim())) errs.push(`« ${k} » : texte de ${TEXT[k]} caractères au plus${k === "titre" ? ", non vide" : ""}`); else next[k] = v; }
    else if (k === "active" || k === "relectureTranscription") { if (typeof v !== "boolean") errs.push(`« ${k} » : true ou false`); else next[k] = v; }
    else if (k === "modeEntretien") { if (!MODES.includes(v)) errs.push(`« modeEntretien » : ${MODES.join(", ")}`); else next[k] = v; }
    else if (k === "poids") {
      const w = { ...DEF_W, ...(camp?.poids || {}), ...(isObj(v) ? v : {}) };
      if (!isObj(v) || Object.keys(v).some(x => !COMPS.includes(x)) || COMPS.some(x => !Number.isInteger(w[x]) || w[x] < 0 || w[x] > 100)) errs.push(`« poids » : entiers de 0 à 100 pour ${COMPS.join(", ")}`);
      else if (COMPS.reduce((a, x) => a + w[x], 0) !== 100) errs.push(`« poids » : la somme doit faire 100 (actuellement ${COMPS.reduce((a, x) => a + w[x], 0)})`);
      else next.poids = w;
    }
    else if (k === "seuils") {
      const t = { ...DEF_T, ...(camp?.seuils || {}), ...(isObj(v) ? v : {}) };
      if (!isObj(v) || Object.keys(v).some(x => !["haut", "moyen"].includes(x)) || !Number.isInteger(t.haut) || !Number.isInteger(t.moyen) || !(t.moyen >= 0 && t.moyen < t.haut && t.haut <= 100)) errs.push("« seuils » : { haut, moyen } entiers, 0 ≤ moyen < haut ≤ 100");
      else next.seuils = t;
    }
    else if (k === "relanceMinMots") { if (!Number.isInteger(v) || v < 5 || v > 120) errs.push("« relanceMinMots » : entier de 5 à 120"); else next[k] = v; }
    // questions of the reasoning test left out for this campaign (too easy, too hard or leaked: see logic_test_stats)
    else if (k === "testExclues") { if (!Array.isArray(v) || v.length > 30 || !v.every(x => typeof x === "string" && /^[SNPV]\d{1,3}$/.test(x))) errs.push("« testExclues » : liste de 30 identifiants de questions au plus (S1, N4, P10…)"); else next[k] = [...new Set(v)]; }
    else if (k === "etapesRecrutement") { if (!Array.isArray(v) || v.length < 2 || v.length > 12 || !v.every(x => str(x, 80))) errs.push("« etapesRecrutement » : 2 à 12 libellés (80 caractères au plus)"); else next[k] = v.map(s => s.trim()); }
    else if (k === "motsCles") {
      // { "<n° de question>": { mots: [...], synonymes?: { mot: [équivalents : synonymes FR/EN, abréviations, erreurs de
      //   dictée] }, relance?: texte | [2-3 variantes] } } ; null retire une entrée
      if (!isObj(v)) { errs.push("« motsCles » : un objet { numéro de question : { mots, synonymes, relance } }"); continue; }
      const mc = { ...(camp?.motsCles || {}) };
      for (const [n, x] of Object.entries(v)) {
        if (!/^\d{1,2}$/.test(n)) { errs.push(`motsCles « ${n} » : la clé est le numéro de la question (0, 1, 2…)`); continue; }
        if (x === null) { delete mc[n]; continue; }
        const rel = x?.relance === undefined ? [] : Array.isArray(x.relance) ? x.relance : [x.relance];
        if (!isObj(x) || !Array.isArray(x.mots) || !x.mots.length || x.mots.length > 30 || !x.mots.every(s => str(s, 60))
          || (x.synonymes !== undefined && (!isObj(x.synonymes) || Object.entries(x.synonymes).some(([m, l]) => !x.mots.includes(m) || !Array.isArray(l) || l.length > 15 || !l.every(s => str(s, 60)))))
          || rel.length > 3 || !rel.every(t => str(t, 300)) || rel.some(t => /prénom|prenom/i.test(t))
          || Object.keys(x).some(y => !["mots", "synonymes", "relance"].includes(y)))
          errs.push(`motsCles « ${n} » : { mots: 1 à 30 textes, synonymes: { mot de la liste : 15 équivalents au plus }, relance: texte générique ou 2 à 3 variantes }`);
        else mc[n] = { mots: x.mots, ...(x.synonymes ? { synonymes: x.synonymes } : {}), ...(rel.length ? { relance: rel.length === 1 ? rel[0].trim() : rel.map(t => t.trim()) } : {}) };
      }
      next.motsCles = mc;
    }
    else if (k === "modele") {
      const full = !isObj(camp?.modele);
      checkModele(v, errs, !full);
      if (isObj(v)) next.modele = { ...(camp?.modele || {}), ...v, ...(full ? {} : {}) };
      if (Array.isArray(next.modele?.parts)) next.modele.parts = next.modele.parts.map((p, i) => ({ ...p, id: i + 1 }));
    }
    else errs.push(`« ${k} » : champ inconnu ou non modifiable (modifiables : ${[...Object.keys(TEXT), "active", "relectureTranscription", "modeEntretien", "poids", "seuils", "relanceMinMots", "etapesRecrutement", "motsCles", "testExclues", "modele"].join(", ")})`);
  }
  return errs.length ? { errors: errs } : { errors: [], next };
}

/* readable differences: one line per changed value (path: before → after) */
export function diffLines(a, b, base = "", out = []) {
  const keys = [...new Set([...Object.keys(isObj(a) ? a : {}), ...Object.keys(isObj(b) ? b : {})])];
  if ((isObj(a) || isObj(b)) && !(Array.isArray(a) || Array.isArray(b))) {
    for (const k of keys) diffLines(a?.[k], b?.[k], base ? base + "." + k : k, out);
    return out;
  }
  const s = (v) => v === undefined ? "(absent)" : JSON.stringify(v).slice(0, 400);
  if (JSON.stringify(a) !== JSON.stringify(b)) out.push(`${base} : ${s(a)} → ${s(b)}`);
  return out;
}
