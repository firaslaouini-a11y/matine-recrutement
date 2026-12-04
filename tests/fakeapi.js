// Fake Anthropic Messages API for end-to-end tests (no real key, no cost).
const http = require("http");
const calls = [];
http.createServer((req, res) => {
  let b = ""; req.on("data", c => b += c); req.on("end", () => {
    if (req.url === "/__calls") { res.writeHead(200, { "content-type": "application/json" }); return res.end(JSON.stringify(calls)); }
    const body = JSON.parse(b || "{}"); const prompt = body.messages?.[0]?.content || "";
    calls.push({ url: req.url, beta: req.headers["anthropic-beta"] || null, model: body.model, effort: body.output_config?.effort, fallbacks: body.fallbacks ?? null, system: !!body.system, kind: prompt.slice(0, 40) });
    let out;
    if (prompt.includes("Tu analyses un CV")) out = { adequation: 78, formation_experience: 70, resume: "Profil analytique.", diplomes: ["Ingénieur"], competences: ["Excel"], langues: ["Français", "Anglais"], manquants: [], ecarts: [], verification_humaine: { requise: false, motif: "" } };
    else if (prompt.includes("Tu évalues un candidat")) out = { criteres: ["francais","anglais","communication","analytique","synthese","raisonnement","motivation","parcours","specialite"].map(id => ({ id, note: 4, justification: "Bon.", exemple: "Réponse." })), langues: { francais: "Fluide.", anglais: "Correct." }, synthese: "Bon profil.", competences: ["Analyse"], forts: ["Structure"], vigilance: ["Expérience"], lacunes: [], argumentaire: "Entretien recommandé.", questions_manager: ["Q1"], fiabilite: "Test." };
    else if (prompt.includes("L’entretien est terminé")) out = { action: "fin", message: "Merci, l’entretien est terminé." };
    else { const m = prompt.match(/pose (?:la question 1 de la partie 1|cette question en \S+, sans en changer le sens) : « ([^»]+) »/); out = { action: "question", message: "Q: " + (m ? m[1].trim() : "?") }; }
    res.writeHead(200, { "content-type": "application/json", "request-id": "req_test" });
    res.end(JSON.stringify({ id: "msg_test", type: "message", role: "assistant", model: body.model, content: [{ type: "text", text: JSON.stringify(out) }], stop_reason: "end_turn", stop_sequence: null, usage: { input_tokens: 10, output_tokens: 10 } }));
  });
}).listen(4011, () => console.log("fake api on 4011"));
