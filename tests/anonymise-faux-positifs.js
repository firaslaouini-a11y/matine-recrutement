// Over-masking regressions found by the code review: ordinary CV and answer text must stay intact.
const path = require("path");
(async () => {
  await import(require("url").pathToFileURL(path.join(process.argv[2] || path.join(__dirname, ".."), "anonymise.js")).href);
  const { redact } = globalThis.Anonymise;
  const CASES = [
    "J'ai mené le projet de digitalisation pour 40 personnes.",
    "Mission menée à bien en trois mois avec le client.",
    "Outils : Adobe Photoshop, Excel, Power BI",
    "Stage : 6 mois en conseil",
    "During my internship at Orange. Me and my team built a dashboard.",
    "La ville compte 12 000 000 habitants et un budget de 2 500 000 DT.",
    "A stubborn problem solved with SQL.",
  ];
  const res = CASES.map(t => [t, redact(t, { prenom: "Ali", nom: "Ben Ali" })]);
  const bad = res.filter(([a, b]) => a !== b);
  console.log(res.map(([a, b]) => (a === b ? "PASS " : "FAIL ") + a + (a === b ? "" : "  ⇒  " + b)).join("\n"));
  const must = redact("Né le 14/03/2000 à Sfax, Age : 24, DOB: 1999-01-02, tel 22 333 444", {});
  const ok2 = !/14\/03\/2000|24|1999|22 333 444/.test(must);
  console.log((ok2 ? "PASS " : "FAIL ") + "les vraies données restent masquées  ⇒  " + must);
  console.log(`\n${CASES.length - bad.length + (ok2 ? 1 : 0)}/${CASES.length + 1} passed`);
})();
