/* Follow-up rules of the guided interview (no AI, no external call). Loaded by the page (window.Relances) and by the
   unit tests (require). One follow-up at most per question; the page also checks the 20-minute budget.
   Rules, in this order:
     1. English part answered in French            → ask again in English
     2. too short (< minMots words)                 → « develop with a concrete example »
     3. off topic (no overlap with the question)    → the question is rephrased
     4. expected keywords missing (per question)    → the prepared targeted follow-up
     5. STAR (behavioural question): no action / no result → the follow-up asks for the missing part
   Texts are generic (never a first name) and can be replaced per template ("relances" in the template). */
(function (root) {
  const DEFAUTS = {
    minMots: 25,
    textes: {
      anglais: "This part of the interview is in English. Could you please answer the question again in English?",
      court: "Pouvez-vous développer avec un exemple concret ?",
      court_en: "Could you develop a little more, with a concrete example?",
      horsSujet: "Je reformule la question :",
      horsSujet_en: "Let me rephrase the question:",
      motsCles: "Pouvez-vous préciser ce point : {mots} ?",
      motsCles_en: "Could you be more specific about: {mots}?",
      star_action: "Qu’avez-vous fait concrètement, vous-même, dans cette situation ?",
      star_action_en: "What did you do yourself, concretely, in that situation?",
      star_resultat: "Et quel a été le résultat, si possible chiffré ?",
      star_resultat_en: "And what was the result, ideally with figures?",
    },
  };
  const FR_WORDS = /\b(je|j’|j'|le|la|les|des|est|et|une|dans|pour|avec|mon|ma|mes|que|qui|pas|nous|suis|ai)\b/gi;
  const EN_WORDS = /\b(i|the|and|is|my|in|to|of|a|with|for|that|this|have|am|was|we|it)\b/gi;
  const norm = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  const STOP = new Set(("le la les un une des de du d l et ou a au aux en dans sur pour par avec sans ce cet cette ces son sa ses votre vos vous nous je j il elle on qui que quoi quel quelle quels quelles est sont etre avez avoir fait faire comment pourquoi quand ou plus moins tres bien entre selon vers chez ne pas se s y "
    + "the a an of to in on for with and or is are was were be your you we i it this that what which how why when where do did does have has had").split(" "));
  const words = (s) => norm(s).split(/[^a-z0-9%]+/).filter(Boolean);
  const content = (s) => words(s).filter(w => w.length >= 4 && !STOP.has(w));
  const stem = (w) => w.slice(0, 5); // crude stem: « structureriez » ≈ « structure »
  // professional vocabulary (stems): an answer using it is about work, even if it does not repeat the question's words
  const DOMAINE = new Set(["stage", "proje", "proje", "clien", "entre", "equip", "analy", "march", "etude", "etudi", "missi", "conse", "donne", "strat", "resul", "objec", "probl", "solut", "decis", "chiff", "budge", "cout", "couts", "vente", "secte", "manag", "respo", "compe", "forma", "ecole", "unive", "emplo", "poste", "metie", "proce", "organ", "modele", "model",
    "work", "proje", "team", "compa", "custo", "marke", "data", "resea", "manag", "intern", "stude", "role", "skill", "goal", "budge", "sales", "plan", "strat"]);
  const BEHAV =/(projet|situation|experience|realisation|exemple|difficile|conflit|convaincre|equipe|stage|mission|project|situation|difficult|example|led|worked|experience)/;
  const ACTION = /\b(j ai|j'ai|j’ai|nous avons|je me suis|j avais|je suis alle|i |i've|we |my role|organise|mis en place|realise|developpe|analyse|construit|propose|pilote|coordonne|presente|negocie|built|led|organized|organised|developed|analysed|analyzed|proposed|managed|implemented|presented|created)\b/;
  const RESULT = /(resultat|abouti|permis|reussi|augmente|reduit|ameliore|gagne|economise|retenu|adopte|valide|livre|obtenu|\d+\s?(%|pour ?cent|percent|k|m|€|dt|mois|jours|clients)|result|outcome|achieved|increased|reduced|improved|saved|delivered|adopted|won)/;

  function decide(ctx) {
    const cfg = { minMots: ctx.config?.minMots || DEFAUTS.minMots, textes: { ...DEFAUTS.textes, ...(ctx.config?.textes || {}) } };
    const en = ctx.langue === "en", T = (k) => cfg.textes[en && cfg.textes[k + "_en"] ? k + "_en" : k];
    const ans = String(ctx.reponse || ""), nb = ans.split(/\s+/).filter(Boolean).length;
    // 1. English part answered in French
    if (en && nb >= 4 && (ans.match(FR_WORDS) || []).length > (ans.match(EN_WORDS) || []).length + 1) return { regle: "anglais", texte: cfg.textes.anglais };
    // 2. too short
    if (nb < cfg.minMots) return { regle: "court", texte: T("court") };
    const a = new Set(content(ans).map(stem));
    const expected = (ctx.motsCles || []).map(norm).filter(Boolean);
    const qWords = content(ctx.question || "");
    // 3. off topic: no word of the question, no expected keyword and no professional vocabulary at all in the answer
    const overlapQ = qWords.filter(w => a.has(stem(w))).length, overlapK = expected.filter(w => words(w).some(x => a.has(stem(x)))).length;
    const pro = [...a].some(w => DOMAINE.has(w));
    if (qWords.length >= 3 && overlapQ === 0 && overlapK === 0 && !pro) return { regle: "horsSujet", texte: T("horsSujet") + " " + ctx.question };
    // 4. expected keywords missing
    if (expected.length) {
      const missing = expected.filter(w => !words(w).every(x => a.has(stem(x))));
      if (missing.length && missing.length >= Math.ceil(expected.length / 2)) return { regle: "motsCles", texte: (ctx.relanceCiblee || T("motsCles")).replace("{mots}", missing.slice(0, 3).join(", ")), manquants: missing };
    }
    // 5. STAR on behavioural questions
    if (BEHAV.test(norm(ctx.question))) {
      const n = " " + norm(ans).replace(/[’']/g, " ") + " ";
      if (!ACTION.test(n)) return { regle: "star_action", texte: T("star_action") };
      if (!RESULT.test(n)) return { regle: "star_resultat", texte: T("star_resultat") };
    }
    return null;
  }
  const api = { decide, DEFAUTS };
  if (typeof module !== "undefined" && module.exports) module.exports = api; else root.Relances = api;
})(typeof window !== "undefined" ? window : globalThis);
