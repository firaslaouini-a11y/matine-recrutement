/* Pre-evaluation by fixed rules, WITHOUT AI (v3): runs in the recruiter's page, instantly, free, nothing leaves the
   platform. Same output shape as an AI evaluation (one note 1-5 and one piece of evidence per criterion of the grid,
   strengths, points to check, recommendation), stored « à valider »: the recruiter validates or corrects it.
   Evidence = an exact sentence taken from the CV or from an answer (the sheet highlights it), or « non trouvé ».
   Rules, per criterion id (an unknown criterion uses the overlap of its label, description and hints):
     francais / anglais  length of the answers in that language, connectors, share of English words
     communication       answers on topic (words of the question) and developed (≥ 25 words)
     analytique          expected notions of the case questions + reasoning markers (hypotheses, figures, steps)
     synthese            structure markers (d'abord, ensuite, enfin, en conclusion…)
     raisonnement        score of the reasoning test
     motivation          notions of the motivation questions
     parcours            training in the CV and overlap of the CV with the offer
     experience          dated professional experience in the CV
     specialite/expertise overlap of the answers with the offer and the specialty
   Loaded by the page (window.EvaluationRegles) and by the tests (import). */
(function (root) {
  const norm = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  const words = (s) => norm(s).replace(/[’']/g, " ").split(/[^a-z0-9%]+/).filter(Boolean);
  const STOP = new Set("le la les un une des de du et ou a au aux en dans sur pour par avec sans ce cet cette ces son sa ses votre vos vous nous je il elle on qui que quoi quel quelle est sont etre avoir fait faire comment pourquoi quand plus tres bien entre selon chez ne pas the an of to in on for with and or is are was were be your you we it this that what which how why when do did does have has had".split(" "));
  const content = (s) => words(s).filter(w => w.length >= 4 && !STOP.has(w));
  const stem = (w) => w.slice(0, 5);
  const clamp = (n, a, b) => Math.max(a, Math.min(b, n));
  const toNote = (v) => clamp(1 + Math.round(clamp(v, 0, 1) * 4), 1, 5);
  // sentences of a text, as they are written (exact substrings: the sheet highlights them)
  const sentences = (t) => (String(t || "").match(/[^.!?\n]+[.!?]?/g) || []).map(s => s.trim()).filter(s => s.split(/\s+/).length >= 5);
  const quote = (s) => s.length > 300 ? s.slice(0, 300).replace(/\s+\S*$/, "") : s;
  const CONNECT = /\b(d'abord|d’abord|ensuite|enfin|cependant|toutefois|par consequent|donc|en effet|ainsi|premierement|deuxiemement|en conclusion|pour resumer|en resume|first|then|finally|however|therefore|because|moreover)\b/;
  const STRUCT = /\b(d'abord|d’abord|premierement|deuxiemement|ensuite|enfin|en conclusion|pour conclure|pour resumer|en resume|deux raisons|trois raisons|deux arguments|first|second|finally|to sum up|in conclusion)\b/;
  const REASON = /(hypothese|supposons|si on|estim|donnees|indicateur|etape|chiffr|calcul|compar|priorit|segment|\d)/;
  const EN = /\b(i|the|and|is|my|in|to|of|a|with|for|that|this|have|am|was|we|it)\b/g, FR = /\b(je|le|la|les|des|est|et|une|dans|pour|avec|mon|ma|mes|que|qui|pas|nous|suis|ai)\b/g;
  const DEGREE = /(master|mastere|ingenieur|licence|bachelor|mba|doctorat|diplome|bac\s?\+|ecole|universite|faculte|institut|cycle)/;
  const DATED = /((19|20)\d{2}\s*[-–à]\s*((19|20)\d{2}|aujourd|present|actuel|now)|\d+\s*(ans|mois|years|months))/;

  /* Indicative CEFR level of one language, from the candidate's answers in that language, WITHOUT AI: amount of speech,
     lexical diversity (distinct words over the first 150), mean sentence length, variety of connectors and, for
     English, the share of English words. Capped at C1: C2 needs a human (or an AI) judgement. A transcription by voice
     has no punctuation errors to count, so grammar is not measured here: the level stays « indicatif ».
     v3.1 (partner review):
     - keyboard noise (« dddddd », « kkkk ») is not language: such tokens are dropped, and answers made only of them
       give no level (« réponses inexploitables ») instead of A2/B1;
     - a dictated answer has no punctuation, so its « sentence » is the whole answer: the sentence length only counts
       when the candidate punctuated, otherwise its weight is shared by the other measures;
     - hesitations (« euh »), stammered words (« to to », « I I ») and repeated groups (« tu peux tu peux ») lower the
       index: a fluent speaker repeats little, a B1 speaker searches for words;
     - « je ne sais pas » / « I don't know » carries no language: these answers are left out.
     Hesitations may also come from stress or from a speech difficulty: their weight is capped (0.25 of the index) and
     the level stays « indicatif », for the recruiter to confirm in the manager interview. */
  const CONN_FR = ["d'abord", "d’abord", "ensuite", "enfin", "cependant", "toutefois", "pourtant", "par consequent", "donc", "en effet", "ainsi", "alors que", "tandis que", "bien que", "puisque", "car", "en revanche", "par ailleurs", "de plus", "en conclusion", "pour conclure", "c'est pourquoi", "afin de", "grace a"];
  const CONN_EN = ["first", "then", "finally", "however", "therefore", "because", "although", "while", "moreover", "furthermore", "in addition", "as a result", "for example", "for instance", "on the other hand", "in conclusion", "so that", "whereas", "since", "thanks to"];
  // a token that is not a word: a letter typed 3 times in a row (no French or English word does it), or 5+ letters without a vowel
  const isNoise = (t) => /[a-z]/.test(t) && (/([a-z])\1\1/.test(t) || (t.length >= 5 && !/[aeiouy]/.test(t)));
  const realWords = (s) => words(s).filter(t => !isNoise(t));
  // an answer that says nothing: keyboard noise, or « je ne sais pas » and its variants
  const NOANSWER = /^(je (ne )?sais pas|j ?sais pas|aucune idee|pas d idee|i don t know|i dont know|no idea|je ne sais pas trop)( (je (ne )?sais pas|i don t know))*$/;
  const isEmptyAnswer = (t) => { const w = realWords(t); return !w.length || NOANSWER.test(w.join(" ")); };
  const FILLERS = new Set(["euh", "heu", "hum", "hmm", "uh", "um", "erm", "ben", "bah"]);
  const DOUBLE_OK = new Set(["nous", "vous", "que", "had", "that", "very"]); // « nous nous », « vous vous » are French grammar
  function hesitations(w) {
    let k = 0;
    for (let i = 0; i < w.length; i++) {
      if (FILLERS.has(w[i])) { k++; continue; }
      if (i + 1 < w.length && w[i] === w[i + 1] && !DOUBLE_OK.has(w[i]) && !/^\d+$/.test(w[i])) { k++; continue; }
      for (const g of [2, 3, 4]) if (i + 2 * g <= w.length && w.slice(i, i + g).join(" ") === w.slice(i + g, i + 2 * g).join(" ")) { k++; i += g - 1; break; }
    }
    return k;
  }
  function niveauLangue(textes, langue) {
    const brut = textes.map(String), utiles = brut.filter(t => !isEmptyAnswer(t));
    const all = utiles.join(" "), w = realWords(all), n = w.length, bruit = words(brut.join(" ")).filter(isNoise).length;
    if (n < 15) return { niveau: null, raison: bruit > n ? "réponses inexploitables (suites de lettres)" : n ? "trop peu de mots" : "aucune réponse", mots: n, reponses: textes.length, inexploitables: brut.length - utiles.length };
    const head = w.slice(0, 150), diversite = new Set(head).size / head.length;
    const ponctue = utiles.filter(t => /[.!?;]\s+\S/.test(t.trim()) || /[.!?]$/.test(t.trim()));
    const phrases = ponctue.flatMap(t => t.split(/[.!?;]+/)).map(s => realWords(s).length).filter(x => x >= 3);
    const longueur = phrases.length ? phrases.reduce((a, b) => a + b, 0) / phrases.length : null;
    const flat = " " + norm(all).replace(/[’']/g, "'") + " ", list = langue === "en" ? CONN_EN : CONN_FR;
    const connecteurs = list.filter(c => flat.includes(" " + norm(c).replace(/[’']/g, "'") + " ")).length;
    const low = all.toLowerCase(), e = (low.match(EN) || []).length, f = (low.match(FR) || []).length, partLangue = langue === "en" ? (e + f ? e / (e + f) : 0) : (e + f ? f / (e + f) : 0);
    const hes = hesitations(w), tauxHes = hes / n;
    const parts = [[0.3, Math.min(1, n / (langue === "en" ? 180 : 260))], [0.25, clamp((diversite - 0.35) / 0.35, 0, 1)], [0.25, Math.min(1, connecteurs / 6)]];
    if (longueur != null) parts.push([0.2, clamp((longueur - 6) / 12, 0, 1)]);
    const s0 = parts.reduce((a, [p, v]) => a + p * v, 0) / parts.reduce((a, [p]) => a + p, 0);
    const s = clamp(s0 - Math.min(0.25, tauxHes * 3), 0, 1);
    let niveau = s < 0.25 ? "A2" : s < 0.45 ? "B1" : s < 0.65 ? "B2" : "C1";
    if (partLangue < 0.6) niveau = "A2"; // answered mostly in the other language
    return { niveau, indice: Math.round(s * 100), mots: n, reponses: textes.length, inexploitables: brut.length - utiles.length, diversite: Math.round(diversite * 100) / 100, longueurPhrase: longueur == null ? null : Math.round(longueur), connecteurs, hesitations: hes, partLangue: Math.round(partLangue * 100) };
  }

  /* ctx = { grille, parts:[{id, titre, langue}], transcript, cvTexte, questionnaire:{score, reponses}, logique:{score,
     bonnes, total}, integrite, offre: texte de l'offre, specialite, notions(question) → [[équivalents]…], seuils } */
  function evaluer(ctx) {
    const parts = ctx.parts || [], partOf = (n) => parts.find(p => p.id === n) || {};
    const answers = []; let q = null;
    for (const m of ctx.transcript || []) {
      if (m.who === "ai") { if (m.kind !== "relance") q = m.text; continue; }
      if (!String(m.text || "").trim()) continue;
      answers.push({ q: q || "", text: String(m.text), part: m.part, lang: partOf(m.part).langue || "fr", titre: norm(partOf(m.part).titre || "") });
    }
    const fr = answers.filter(a => a.lang === "fr"), en = answers.filter(a => a.lang === "en");
    const cas = answers.filter(a => a.part === 4 || /raisonnement|situation|cas/.test(a.titre)), motiv = answers.filter(a => /motivation/.test(a.titre));
    const nWords = (t) => words(t).length, avg = (l, f) => l.length ? l.reduce((s, x) => s + f(x), 0) / l.length : 0;
    const has = (ansText, alt) => { const a = new Set(content(ansText).map(stem)), cw = content(alt), flat = " " + words(ansText).join(" ") + " ", expr = words(alt).join(" ");
      return (cw.length && cw.every(x => a.has(stem(x)))) || (expr.length >= 2 && flat.includes(" " + expr + " ")); };
    const coverage = (a) => { const N = (ctx.notions && ctx.notions(a.q)) || []; if (!N.length) return null; return N.filter(n => n.some(alt => has(a.text, alt))).length / N.length; };
    const best = (list, score) => { let top = null, sv = -1; for (const a of list) for (const s of sentences(a.text)) { const v = score(s); if (v > sv) { sv = v; top = s; } } return top; };
    const fromAns = (list, score) => { const s = best(list, score); return s ? { citation: quote(s), source: "reponse" } : null; };
    const offerWords = new Set(content([ctx.offre, ctx.specialite].join(" ")).map(stem));
    const overlap = (t) => { const w = new Set(content(t).map(stem)); return offerWords.size ? [...offerWords].filter(x => w.has(x)).length / offerWords.size : 0; };
    // lines of the CV; a CV extracted from a PDF may have no line breaks: long lines are cut into sentences
    const cvLines = String(ctx.cvTexte || "").split(/\n|•|·|\|/).flatMap(s => s.length > 200 ? (s.match(/[^.!?;]+[.!?;]?/g) || [s]) : [s]).map(s => s.trim()).filter(s => s.split(/\s+/).length >= 3);
    const cvLine = (re) => { const l = cvLines.find(s => re.test(norm(s))); return l ? { citation: quote(l), source: "cv" } : null; };

    // indicative CEFR level of each language: the French / English notes follow it, so the sheet never shows « C1 » next
    // to 2/5 (v3.1). The level the candidate declared is NOT a bonus: only what was said counts.
    const NIV = { fr: fr.length ? niveauLangue(fr.map(a => a.text), "fr") : null, en: en.length ? niveauLangue(en.map(a => a.text), "en") : null };
    const LV = { A2: 0.25, B1: 0.5, B2: 0.75, C1: 1 };
    const langRule = (list, code, oldV, score) => {
      if (!list.length) return null;
      const N = NIV[code], ok = list.filter(a => !isEmptyAnswer(a.text));
      if (!ok.length) return { v: 0, preuve: null };
      return { v: N && N.niveau ? LV[N.niveau] : Math.min(0.5, oldV(ok)), preuve: fromAns(ok, score) };
    };
    const R = {
      francais: () => langRule(fr, "fr", (l) => 0.6 * Math.min(1, avg(l, a => nWords(a.text)) / 60) + 0.4 * Math.min(1, avg(l, a => (norm(a.text).match(new RegExp(CONNECT, "g")) || []).length) / 1.5), s => s.length <= 300 ? s.length : 0),
      anglais: () => langRule(en, "en", (l) => 0.5 * avg(l, a => { const e = (a.text.toLowerCase().match(EN) || []).length, f = (a.text.toLowerCase().match(FR) || []).length; return e + f ? e / (e + f) : 0; }) + 0.5 * Math.min(1, avg(l, a => nWords(a.text)) / 40), s => (s.toLowerCase().match(EN) || []).length),
      communication: () => { if (!answers.length) return null; const onTopic = avg(answers, a => { const qw = new Set(content(a.q).map(stem)); return !qw.size || content(a.text).some(w => qw.has(stem(w))) ? 1 : 0; });
        return { v: 0.5 * onTopic + 0.5 * avg(answers, a => nWords(a.text) >= 25 ? 1 : 0), preuve: fromAns(answers, s => s.length <= 250 ? s.split(/\s+/).length : 0) }; },
      analytique: () => { if (!cas.length) return null; const cov = cas.map(coverage).filter(x => x != null), mk = avg(cas, a => (norm(a.text).match(new RegExp(REASON, "g")) || []).length);
        return { v: 0.6 * (cov.length ? cov.reduce((s, x) => s + x, 0) / cov.length : Math.min(1, mk / 4)) + 0.4 * Math.min(1, mk / 4), preuve: fromAns(cas, s => (norm(s).match(new RegExp(REASON, "g")) || []).length) }; },
      synthese: () => { if (!answers.length) return null; const n = answers.filter(a => STRUCT.test(norm(a.text))).length; if (!n) return { v: 0.15, preuve: null };
        return { v: Math.min(1, n / Math.max(2, answers.length * 0.4)), preuve: fromAns(answers.filter(a => STRUCT.test(norm(a.text))), s => STRUCT.test(norm(s)) ? 1 : 0) }; },
      raisonnement: () => { const L = ctx.logique; if (L?.score == null) return null; return { v: L.score / 100, preuve: { citation: `${L.bonnes ?? "?"}/${L.total ?? "?"} au test de raisonnement (score ${L.score}/100)`, source: "test" } }; },
      motivation: () => { if (!motiv.length) return null; const cov = motiv.map(coverage).filter(x => x != null);
        return { v: 0.7 * (cov.length ? cov.reduce((s, x) => s + x, 0) / cov.length : 0.5) + 0.3 * Math.min(1, avg(motiv, a => nWords(a.text)) / 50), preuve: fromAns(motiv, s => /matine|conseil|mission|apprendre|consulting/.test(norm(s)) ? 2 : 1) }; },
      parcours: () => { if (!ctx.cvTexte) return null; const p = cvLine(DEGREE); return { v: (p ? 0.5 : 0.1) + Math.min(0.5, overlap(ctx.cvTexte) * 1.5), preuve: p }; },
      experience: () => { if (!ctx.cvTexte) return null; const n = cvLines.filter(s => DATED.test(norm(s))).length; return { v: Math.min(1, n / 3) * 0.7 + Math.min(0.3, overlap(ctx.cvTexte)), preuve: cvLine(DATED) }; },
      specialite: () => { if (!answers.length) return null; return { v: Math.min(1, overlap(answers.map(a => a.text).join(" ")) * 2.5), preuve: fromAns(answers, s => overlap(s)) }; },
    };
    R.expertise = R.specialite;
    const generic = (g) => { const gw = new Set(content([g.label, g.desc, ...(g.indices || [])].join(" ")).map(stem)), sc = (s) => content(s).filter(w => gw.has(stem(w))).length;
      const all = answers.map(a => a.text).join(" "), v = Math.min(1, sc(all) / 4); const p = fromAns(answers, sc); return v > 0 && p ? { v, preuve: p } : null; };

    const criteres = [], preuves = [];
    for (const g of ctx.grille) {
      let r = (R[g.id] || (() => generic(g)))();
      if (r && !r.preuve) r = { ...r, v: Math.min(r.v, 0.25) };
      const note = r ? (r.preuve ? toNote(r.v) : Math.min(2, toNote(r.v))) : 2;
      const just = !r ? "Aucun élément dans le dossier pour ce critère." : !r.preuve ? "Peu d’éléments dans les réponses pour ce critère." : note >= 4 ? "Bien démontré dans le dossier (voir l’extrait)." : note === 3 ? "Démontré en partie (voir l’extrait)." : "Démontré de façon limitée (voir l’extrait).";
      criteres.push({ id: g.id, note, justification: just });
      preuves.push(r?.preuve ? { critere: g.id, ...r.preuve } : { critere: g.id, citation: "non trouvé", source: "non_trouve" });
    }
    const label = (id) => ctx.grille.find(g => g.id === id)?.label || id;
    const score = Math.round(criteres.reduce((s, c) => s + c.note, 0) / criteres.length / 5 * 100);
    const t = { haut: 80, moyen: 60, ...(ctx.seuils || {}) };
    const missingMandatory = ctx.grille.filter(g => g.niveau === "obligatoire" && preuves.find(p => p.critere === g.id).source === "non_trouve").map(g => g.id);
    const recommandation = missingMandatory.length ? "rev" : score >= t.haut ? "rec" : score >= t.moyen ? "rev" : "np";
    const strong = [...criteres].filter(c => c.note >= 4).sort((a, b) => b.note - a.note).slice(0, 4);
    const weak = [...criteres].filter(c => c.note <= 2).sort((a, b) => a.note - b.note);
    const I = ctx.integrite || {}, signals = [];
    if (I.collages) signals.push(`texte collé ${I.collages} fois dans les réponses : à vérifier en entretien`);
    if (I.insertions) signals.push(`texte apparu sans frappe ${I.insertions} fois : à vérifier en entretien`);
    if ((I.sortiesOnglet || 0) > 2) signals.push(`${I.sortiesOnglet} sorties de la page pendant le parcours`);
    // answers that say nothing (keyboard noise, « je ne sais pas »): a fact to check, not a fraud
    const vides = answers.filter(a => isEmptyAnswer(a.text)).length;
    if (vides >= 3) signals.push(`${vides} réponses sur ${answers.length} vides ou inexploitables (suites de lettres, « je ne sais pas ») : ${vides * 2 >= answers.length ? "entretien à reprendre ou à vérifier" : "à vérifier en entretien"}`);
    // declared level vs what was said
    const RANK = { A1: 1, A2: 2, B1: 3, B2: 4, C1: 5, C2: 6 }, decl = (v) => /maternelle|native|bilingue/i.test(v || "") ? 6 : RANK[String(v || "").toUpperCase().match(/[ABC][12]/)?.[0]] || null;
    for (const [code, nom] of [["fr", "français"], ["en", "anglais"]]) {
      const d = decl(ctx.questionnaire?.reponses?.[code]), N = NIV[code];
      if (!d || !N) continue;
      if (!N.niveau && /inexploitables/.test(N.raison || "")) signals.push(`${nom} : niveau déclaré ${ctx.questionnaire.reponses[code]}, réponses inexploitables`);
      else if (N.niveau && Math.abs(d - RANK[N.niveau]) >= 2) signals.push(`${nom} : niveau déclaré ${ctx.questionnaire.reponses[code]}, niveau estimé ${N.niveau} : à vérifier en entretien`);
    }
    // reading of the CV, as on the AI sheets: degrees, dated experiences, languages, terms of the offer found
    const cv = ctx.cvTexte ? (() => { const ad = Math.round(clamp(overlap(ctx.cvTexte) * 160, 0, 100)), fe = (criteres.find(c => c.id === "parcours" || c.id === "experience")?.note || 3) * 20;
      const common = [...new Set(content(ctx.cvTexte))].filter(w => offerWords.has(stem(w))).slice(0, 6);
      const pick = (re, n) => cvLines.filter(s => re.test(norm(s))).slice(0, n).map(s => quote(s));
      const lang = cvLines.find(s => /^(langues?|languages?)\b/.test(norm(s)));
      return { adequation: ad, formation_experience: fe, resume: `Termes de l’offre retrouvés dans le CV : ${common.join(", ") || "aucun"}.`,
        diplomes: pick(DEGREE, 3), experiences_pertinentes: pick(DATED, 4), langues: lang ? [quote(lang)] : [], manquants: [!cvLines.some(s => DATED.test(norm(s))) ? "dates des expériences" : "", !lang ? "niveau de langues" : ""].filter(Boolean) }; })() : undefined;
    const lg = (l, nom, code) => { if (!l.length) return `Aucune réponse en ${nom}.`; const N = NIV[code];
      return (N.niveau ? `Niveau estimé ${N.niveau} (indicatif, sans IA). ` : "") + (!N.niveau && N.raison ? `Niveau non estimé : ${N.raison}. ` : "") + `${l.length} réponse${l.length > 1 ? "s" : ""} en ${nom}, ${Math.round(avg(l, a => nWords(a.text)))} mot${Math.round(avg(l, a => nWords(a.text))) > 1 ? "s" : ""} en moyenne` + (N.niveau ? `, vocabulaire varié à ${Math.round(N.diversite * 100)} %, ${N.connecteurs} connecteur${N.connecteurs > 1 ? "s" : ""} logique${N.connecteurs > 1 ? "s" : ""}.` : "."); };
    return {
      score, criteres, preuves, recommandation,
      forts: strong.length ? strong.map(c => label(c.id)) : ["Parcours complet en ligne (candidature, entretien et test)"],
      vigilance: [...missingMandatory.map(id => `${label(id)} : critère obligatoire sans preuve dans le dossier`), ...signals, ...weak.filter(c => !missingMandatory.includes(c.id)).slice(0, 2).map(c => `${label(c.id)} : peu démontré`)].slice(0, 6),
      lacunes: missingMandatory.map(label),
      questions_manager: weak.slice(0, 3).map(c => `Pouvez-vous donner un exemple concret qui montre : ${label(c.id).toLowerCase()} ?`),
      analyse: `Pré-évaluation calculée par des règles fixes, sans IA, à partir des réponses, du CV, du questionnaire et du test. Points solides : ${strong.map(c => label(c.id).toLowerCase()).join(", ") || "aucun point nettement au-dessus"}. À vérifier : ${weak.map(c => label(c.id).toLowerCase()).join(", ") || "rien de particulier"}.`,
      langues: { francais: lg(fr, "français", "fr"), anglais: lg(en, "anglais", "en") },
      ...(cv ? { cv } : {}),
    };
  }
  const api = { evaluer, niveauLangue };
  root.EvaluationRegles = api;
  if (typeof module === "object" && module.exports) module.exports = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
