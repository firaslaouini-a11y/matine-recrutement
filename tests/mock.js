// Mock of the claude.ai artifact runtime (db, user, sample, tts, dictation), injected before the page runs.
(() => {
  const KEY = "__mockdb";
  const store = JSON.parse(sessionStorage.getItem(KEY) || "null") || {
    "campagnes/camp1": { titre:"Stage Test", specialites:["strategie"], active:true, createdAt:"2026-01-01" },
    "dossiers/u1": { etats:{ camp1:"presel" }, maj:"x" },
    "dossiers/u1/c/camp1": { uid:"u1", campagneId:"camp1", campagne:"Stage Test", statut:"presel", prenom:"Lina", nom:"Test", niveau:"bac5", specialite:"strategie", consentement:{ video:false }, questionnaire:{ reponses:{} } }
  };
  const persist = () => sessionStorage.setItem(KEY, JSON.stringify(store));
  window.__store = store;
  const clone = (o) => o == null ? o : JSON.parse(JSON.stringify(o));
  const merge = (a, b) => { for (const k in b) { const v = b[k]; if (v && typeof v === "object" && !Array.isArray(v) && a[k] && typeof a[k] === "object" && !Array.isArray(a[k])) merge(a[k], v); else a[k] = clone(v); } return a; };
  const snap = (path) => ({ id:path.split("/").pop(), exists: path in store, data: () => clone(store[path]), metadata:{ fromCache:false, hasPendingWrites:false } });
  let n = 0;
  const docRef = (path) => ({
    id: path.split("/").pop(), path,
    get: async () => snap(path),
    set: async (d) => { store[path] = clone(d); persist(); },
    update: async (d) => { if (window.__dbDown) throw { code:"unavailable", message:"network" }; if (!(path in store)) throw { code:"invalid_argument", message:"missing" }; merge(store[path], d); persist(); },
    delete: async () => { delete store[path]; persist(); },
    acquire: async () => ({ acquired:true }),
    onSnapshot: (next) => { setTimeout(() => next(snap(path)), 0); return () => {}; },
    collection: (c) => colRef(path + "/" + c)
  });
  const colRef = (path) => {
    const docs = () => Object.keys(store).filter(k => k.startsWith(path + "/") && k.split("/").length === path.split("/").length + 1).map(snap);
    return { path, doc: (id) => docRef(path + "/" + (id || "gen" + (++n))), add: async (d) => { const r = docRef(path + "/gen" + (++n)); await r.set(d); return r; },
      get: async () => { const d = docs(); return { docs:d, size:d.length, empty:!d.length }; },
      onSnapshot: (next) => { setTimeout(() => { const d = docs(); next({ docs:d, size:d.length, empty:!d.length, docChanges:() => [] }); }, 0); return () => {}; },
      where(){ return this; }, orderBy(){ return this; }, limit(){ return this; } };
  };
  const db = { doc: docRef, collection: colRef };

  // ---- sample: returns the question named in the directive
  window.__sampleCalls = 0; window.__sampleFailNext = 0;
  const sample = async () => {};
  sample.json = async (prompt) => {
    window.__sampleCalls++;
    window.__lastSamplePrompt = prompt;
    await new Promise(r => setTimeout(r, 30));
    if (window.__sampleFailNext > 0) { window.__sampleFailNext--; throw { code: window.__sampleFailCode || "unavailable", message:"x" }; }
    if (prompt.includes("L’entretien est terminé")) return { action:"fin", message:"Merci beaucoup, l’entretien est terminé." };
    const m = prompt.match(/pose (?:la question 1 de la partie 1|cette question en \S+, sans en changer le sens) : « ([^»]+) »/);
    return { action:"question", message: "Q: " + (m ? m[1].trim() : "?") };
  };

  // ---- tts: obeys the gesture rule loosely; failure injectable
  const ttsH = [];
  window.__ttsSpoken = []; window.__ttsFail = null;
  const tts = {
    speak: async (text, opts) => {
      if (typeof text === "string" && text.length > 2000) throw { code:"invalid_argument" };
      if (dictState !== "idle") throw { code:"busy", message:"mic" };
      if (window.__ttsFail) { const c = window.__ttsFail; window.__ttsFail = null; throw { code:c, message:c }; }
      window.__ttsSpoken.push({ text, lang:opts?.language });
      ttsH.forEach(h => h({ state:"speaking" }));
      await new Promise(r => setTimeout(r, 40));
      ttsH.forEach(h => h({ state:"idle", reason:"completed" }));
      return { playedMs:40 };
    },
    stop: async () => {}, active: () => false, onState: (h) => { ttsH.push(h); return () => {}; }
  };

  // ---- dictation: test drives words with __final(text) and cuts with __cut(reason)
  let dictState = "idle"; const dH = { p:[], f:[], s:[] };
  const setS = (s, reason) => { dictState = s; dH.s.forEach(h => h(reason ? { state:s, reason } : { state:s })); };
  window.__dictStarts = []; window.__dictFailNext = null;
  const dictation = {
    start: (opts) => {
      window.__dictStarts.push(opts?.language || null);
      if (window.__dictFailNext) { const c = window.__dictFailNext; window.__dictFailNext = null; setS("starting"); setTimeout(() => setS("idle", c), 5); return Promise.reject({ code:c, message:c }); }
      setS("starting");
      return new Promise(r => setTimeout(() => { setS("listening"); r(); }, 10));
    },
    stop: async () => { if (dictState === "idle") return; setS("finishing"); await new Promise(r => setTimeout(r, 15)); setS("idle", "stopped"); },
    active: () => dictState !== "idle",
    onPartial: (h) => { dH.p.push(h); return () => {}; }, onFinal: (h) => { dH.f.push(h); return () => {}; }, onState: (h) => { dH.s.push(h); return () => {}; }
  };
  window.__final = (t) => dH.f.forEach(h => h({ text:t }));
  window.__partial = (t) => dH.p.forEach(h => h({ text:t }));
  window.__cut = (reason) => setS("idle", reason);
  window.__dictState = () => dictState;

  const user = { id: async () => "u1", canEdit: async () => false, isOwner: async () => false, can: async () => true };
  const caps = { db, user, sample, tts, dictation };
  window.claude = { use: async (name) => caps[name] || null };
})();
