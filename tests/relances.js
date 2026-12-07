// Unit tests of the follow-up rules (relances.js): no browser, no server.
const path = require("path");
const results = []; const ok = (n, c, x) => results.push((c ? "PASS " : "FAIL ") + n + (!c && x !== undefined ? "  → " + JSON.stringify(x) : ""));
(async () => {
  await import(require("url").pathToFileURL(path.join(__dirname, "..", "relances.js")).href);
  const { decide, DEFAUTS } = globalThis.Relances;
  const LONG_FR = "Lors de mon stage j’ai analysé le marché local et j’ai construit un modèle financier complet pour le client, ce qui a permis de réduire les coûts de quinze pour cent en six mois grâce à de nouvelles priorités.";
  const Q_PROJET = "Parlez-moi d’un projet universitaire dont vous êtes particulièrement fier.";
  // 1. English part answered in French
  let r = decide({ question: "Please introduce yourself in English.", reponse: "Je suis étudiant en master et je travaille dans le conseil pour mes projets de fin d’études.", langue: "en" });
  ok("anglais : réponse en français dans la partie anglaise", r?.regle === "anglais" && /in English/.test(r.texte), r);
  // 2. too short, with the configurable threshold
  r = decide({ question: Q_PROJET, reponse: "Un projet de stratégie.", langue: "fr" });
  ok("court : moins de 25 mots → exemple concret", r?.regle === "court" && r.texte === DEFAUTS.textes.court, r);
  r = decide({ question: "Please introduce yourself in English.", reponse: "I am a student in Tunis.", langue: "en" });
  ok("court (anglais) : texte anglais", r?.regle === "court" && /concrete example/.test(r.texte), r);
  r = decide({ question: Q_PROJET, reponse: "Un projet de stratégie avec trois personnes et un résultat clair pour le client final.", langue: "fr", config: { minMots: 10 } });
  ok("court : seuil réglable (10 mots)", r?.regle !== "court", r);
  // 3. off topic → the question is rephrased
  const offTopic = "Le football est mon sport préféré depuis toujours et je regarde chaque semaine les matchs de championnat avec mes amis du quartier pendant les vacances scolaires.";
  r = decide({ question: "Expliquez à quelqu’un qui n’est pas de votre domaine une notion importante de votre spécialité.", reponse: offTopic, langue: "fr" });
  ok("hors sujet : la question est reformulée", r?.regle === "horsSujet" && /Je reformule la question : Expliquez/.test(r.texte), r);
  // 4. expected keywords
  r = decide({ question: "Comment mesureriez-vous la réussite du projet ?", reponse: LONG_FR, langue: "fr", motsCles: ["indicateurs", "satisfaction", "délais"] });
  ok("mots-clés absents → relance ciblée avec les mots manquants", r?.regle === "motsCles" && /indicateurs/.test(r.texte), r);
  r = decide({ question: "Comment mesureriez-vous la réussite du projet ?", reponse: LONG_FR + " Les indicateurs suivis seraient la satisfaction et les délais.", langue: "fr", motsCles: ["indicateurs", "satisfaction", "délais"] });
  ok("mots-clés présents → pas de relance ciblée", r === null || r.regle !== "motsCles", r);
  r = decide({ question: "Comment mesureriez-vous la réussite du projet ?", reponse: LONG_FR, langue: "fr", motsCles: ["indicateurs", "satisfaction"], relanceCiblee: "Quels indicateurs suivriez-vous ?" });
  ok("relance ciblée prédéfinie par la campagne", r?.regle === "motsCles" && r.texte === "Quels indicateurs suivriez-vous ?", r);
  // 5. STAR
  r = decide({ question: Q_PROJET, reponse: "Le projet portait sur une entreprise de distribution en difficulté, avec une équipe de quatre étudiants, un client exigeant et un calendrier très serré sur tout le semestre universitaire.", langue: "fr" });
  ok("STAR : action manquante → « qu’avez-vous fait »", r?.regle === "star_action", r);
  r = decide({ question: Q_PROJET, reponse: "Pendant ce projet universitaire j’ai organisé les entretiens avec les clients, j’ai analysé les données de vente et j’ai proposé un nouveau plan de distribution pour les magasins de la région.", langue: "fr" });
  ok("STAR : résultat manquant → « quel a été le résultat »", r?.regle === "star_resultat", r);
  r = decide({ question: Q_PROJET, reponse: LONG_FR, langue: "fr" });
  ok("STAR complet → aucune relance", r === null, r);
  r = decide({ question: "Describe a project you worked on: what was your role, and what was the result?", reponse: "The project was about a retail company in a difficult market, with four students, a demanding client and a tight schedule during the whole semester at university.", langue: "en" });
  ok("STAR (anglais) : action manquante, texte anglais", r?.regle === "star_action" && /What did you do/.test(r.texte), r);
  // generic texts, editable
  r = decide({ question: Q_PROJET, reponse: "Court.", langue: "fr", config: { textes: { court: "Pourriez-vous en dire davantage ?" } } });
  ok("textes de relance modifiables par modèle", r?.texte === "Pourriez-vous en dire davantage ?", r);
  r = decide({ question: Q_PROJET, reponse: "dddddddddddddddd", langue: "fr" });
  ok("suite de lettres (« dddd ») → « je n’ai pas compris », pas « développez »", r?.regle === "inexploitable" && /pas compris/.test(r.texte), r);
  r = decide({ question: Q_PROJET, reponse: "kkkk llll", langue: "en" });
  ok("suite de lettres (anglais) : texte anglais", r?.regle === "inexploitable" && /did not understand/.test(r.texte), r);
  r = decide({ question: Q_PROJET, reponse: "Je suis étudiant.", langue: "fr" });
  ok("réponse courte mais réelle : toujours « court »", r?.regle === "court", r);
  ok("aucun texte par défaut ne contient de prénom ni de variable autre que {mots}", Object.values(DEFAUTS.textes).every(t => !/prénom|\{(?!mots\})/i.test(t)));
  console.log(results.join("\n")); console.log("\n" + results.filter(x => x.startsWith("PASS")).length + "/" + results.length + " passed");
})();
