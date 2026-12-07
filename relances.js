/* Follow-up rules of the guided interview (no AI, no external call). Loaded by the page (window.Relances) and by the
   unit tests (require). One follow-up at most per question; the page also checks the 20-minute budget.
   Rules, in this order:
     0. no real words (keyboard noise « dddd »)     → « I did not understand: in your own words » (v3.1)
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
      inexploitable: "Je n’ai pas compris votre réponse. Pouvez-vous répondre à la question avec vos propres mots ?",
      inexploitable_en: "I did not understand your answer. Could you answer the question in your own words?",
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

  /* v3 lot D: every text may come in 2-3 variants (one drawn at random: ctx.rand, Math.random by default);
     an expected keyword is a NOTION = a list of equivalents (synonyms FR/EN, abbreviations, frequent dictation
     errors), present when one of them is: by its content words (crude stems) or as an expression in the answer */
  const pick = (v, rand) => Array.isArray(v) ? v[Math.min(v.length - 1, Math.floor((rand || Math.random)() * v.length))] : v;
  function decide(ctx) {
    const cfg = { minMots: ctx.config?.minMots || DEFAUTS.minMots, textes: { ...DEFAUTS.textes, ...(ctx.config?.textes || {}) } };
    const en = ctx.langue === "en", T = (k) => pick(cfg.textes[en && cfg.textes[k + "_en"] ? k + "_en" : k], ctx.rand);
    const ans = String(ctx.reponse || ""), nb = ans.split(/\s+/).filter(Boolean).length;
    // 0. keyboard noise: (almost) no token looks like a word (a letter 3 times in a row, or 5+ letters without a vowel)
    const toks = words(ans), noise = toks.filter(t => /[a-z]/.test(t) && (/([a-z])\1\1/.test(t) || (t.length >= 5 && !/[aeiouy]/.test(t))));
    if (toks.length && noise.length * 2 >= toks.length && toks.length - noise.length < 3) return { regle: "inexploitable", texte: T("inexploitable") };
    // 1. English part answered in French
    if (en && nb >= 4 && (ans.match(FR_WORDS) || []).length > (ans.match(EN_WORDS) || []).length + 1) return { regle: "anglais", texte: pick(cfg.textes.anglais, ctx.rand) };
    // 2. too short
    if (nb < cfg.minMots) return { regle: "court", texte: T("court") };
    const a = new Set(content(ans).map(stem));
    const flatAns = " " + words(ans.replace(/[’']/g, " ")).join(" ") + " ";
    const has = (alt) => { const cw = content(alt); const expr = words(String(alt).replace(/[’']/g, " ")).join(" ");
      return (cw.length && cw.every(x => a.has(stem(x)))) || (expr.length >= 2 && flatAns.includes(" " + expr + " ")); };
    const notions = (ctx.motsCles || []).map(m => (Array.isArray(m) ? m : [m]).map(String).filter(s => s.trim())).filter(n => n.length);
    const qWords = content(ctx.question || "");
    // 3. off topic: no word of the question, no expected notion and no professional vocabulary at all in the answer
    const overlapQ = qWords.filter(w => a.has(stem(w))).length, overlapK = notions.filter(n => n.some(has)).length;
    const pro = [...a].some(w => DOMAINE.has(w));
    if (qWords.length >= 3 && overlapQ === 0 && overlapK === 0 && !pro) return { regle: "horsSujet", texte: T("horsSujet") + " " + ctx.question };
    // 4. expected notions missing (at least half of them)
    if (notions.length) {
      const missing = notions.filter(n => !n.some(has)).map(n => n[0]);
      if (missing.length && missing.length >= Math.ceil(notions.length / 2)) return { regle: "motsCles", texte: (pick(ctx.relanceCiblee, ctx.rand) || T("motsCles")).replace("{mots}", missing.slice(0, 3).join(", ")), manquants: missing };
    }
    // 5. STAR on behavioural questions
    if (BEHAV.test(norm(ctx.question))) {
      const n = " " + norm(ans).replace(/[’']/g, " ") + " ";
      if (!ACTION.test(n)) return { regle: "star_action", texte: T("star_action") };
      if (!RESULT.test(n)) return { regle: "star_resultat", texte: T("star_resultat") };
    }
    return null;
  }
  /* the notions of a question: the campaign's own keywords for this question number (mots + synonymes per word),
     else the bank's entry for this exact question text (banques/relances.json) */
  function notionsOf(mc, bankEntry) {
    if (Array.isArray(mc)) return { mots: mc.map(m => [m]), relance: null };
    if (mc && Array.isArray(mc.mots) && mc.mots.length) {
      const syn = mc.synonymes && typeof mc.synonymes === "object" && !Array.isArray(mc.synonymes) ? mc.synonymes : {};
      return { mots: mc.mots.map(m => [m, ...(Array.isArray(syn[m]) ? syn[m] : [])]), relance: mc.relance || null };
    }
    return bankEntry ? { mots: bankEntry.mots || [], relance: bankEntry.relance || null } : { mots: [], relance: null };
  }
  const api = { decide, DEFAUTS, notionsOf, pick };
  if (typeof module !== "undefined" && module.exports) module.exports = api; else root.Relances = api;
})(typeof window !== "undefined" ? window : globalThis);
