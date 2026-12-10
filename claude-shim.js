/* claude-shim.js — lets the recruitment page run outside claude.ai.
   Provides window.claude.use(name) with the same call shapes the page already uses:
     db, user, sample, assets, downloads  -> backed by this site's server (server.js)
     tts                                  -> the browser's speech synthesis (speechSynthesis)
     dictation                            -> the browser's speech recognition (Chrome, Edge, Safari)
   Loaded only by the self-hosted server; inside claude.ai the platform's own runtime is used. */
(() => {
  "use strict";
  if (window.claude && window.claude.use) return;
  window.__SELF_HOSTED = true;

  const err = (code, message) => Object.assign(new Error(message || code), { code, message: message || code });
  const pause = (ms) => new Promise(r => setTimeout(r, ms));
  async function api(url, body, opts = {}) {
    let r;
    // network cuts (no HTTP answer at all) are retried twice, after 1 s then 3 s; HTTP errors are not retried here
    for (let attempt = 0; ; attempt++) {
      try {
        r = await fetch(url, {
          method: opts.method || (body === undefined ? "GET" : "POST"),
          credentials: "same-origin",
          headers: body instanceof Blob ? { "content-type": body.type || "application/octet-stream", "x-mc": "1" } : { "content-type": "application/json", "x-mc": "1" },
          body: body === undefined ? undefined : body instanceof Blob ? body : JSON.stringify(body),
          signal: opts.signal,
        });
        break;
      } catch (e) {
        if (opts.signal?.aborted) throw err("aborted");
        if (attempt >= 2) throw err(navigator.onLine === false ? "offline" : "unavailable", "réseau");
        await pause(attempt ? 3000 : 1000);
      }
    }
    let out = null; try { out = await r.json(); } catch {}
    if (!r.ok) throw err(out?.error?.code || (r.status === 429 ? "rate_limited" : "unavailable"));
    return out;
  }

  /* ------------------------------------------------------------ identity */
  let ME = null;
  const meReady = api("/api/me").then(m => (ME = m)).catch(() => (ME = { id: null, admin: false }));
  const user = {
    id: async () => { await meReady; return ME.id; },
    canEdit: async () => { await meReady; return !!ME.admin; },
    isOwner: async () => { await meReady; return !!ME.admin; },
    can: async () => true,
    me: async () => { await meReady; return { id: ME.id, name: "", email: null }; },
    profiles: async () => ({}),
  };
  window.__claudeShim = {
    // after a login or logout, every open list reloads, even if the database itself has not changed
    async login(password, user) { await api("/api/login", { password, user }); ME = await api("/api/me"); lastRev = null; kick(); return true; },
    async logout() { await api("/api/logout", {}); ME = await api("/api/me"); lastRev = null; },
  };

  /* ------------------------------------------------------------------ db */
  const ALPHA = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  const newId = () => { const a = crypto.getRandomValues(new Uint8Array(20)); return Array.from(a, x => ALPHA[x % ALPHA.length]).join(""); };
  const meta = { fromCache: false, hasPendingWrites: false };
  const docSnap = (path, r) => { const data = r.exists ? r.data : undefined; return { id: path.split("/").pop(), exists: !!r.exists, data: () => data, metadata: meta }; };
  const listeners = new Set();
  let lastRev = null, pollTimer = null;
  function kick() { clearTimeout(pollTimer); pollTimer = setTimeout(poll, 150); }
  async function poll() {
    clearTimeout(pollTimer);
    if (listeners.size) {
      try {
        const { rev } = await api("/api/rev");
        if (rev !== lastRev) { lastRev = rev; await Promise.all([...listeners].map(l => l.refresh())); }
      } catch {}
    }
    pollTimer = setTimeout(poll, document.hidden ? 15000 : 2500);
  }
  // a tab coming back to the foreground refreshes at once instead of waiting for its slow background poll
  document.addEventListener("visibilitychange", () => { if (!document.hidden && listeners.size) kick(); });
  function listen(fetcher, next, error) {
    let last = null, dead = false, refused = false;
    const l = { refresh: async () => {
      if (dead) return;
      try { const s = await fetcher(); refused = false; const key = JSON.stringify(s.__key); if (key !== last) { last = key; next(s); } }
      catch (e) {
        if (e.code === "invalid_argument") { dead = true; listeners.delete(l); error?.(e); }
        // refused (session expired or closed): report once, keep listening so that logging in again revives it
        else if (e.code === "not_granted" && !refused) { refused = true; last = null; error?.(e); }
      }
    } };
    listeners.add(l); l.refresh(); if (!pollTimer) poll();
    return () => { dead = true; listeners.delete(l); };
  }
  function docRef(path) {
    const ref = {
      id: path.split("/").pop(), path,
      get: async () => docSnap(path, await api("/api/db", { op: "get", path })),
      set: async (data) => { await api("/api/db", { op: "set", path, data }); kick(); },
      update: async (data) => { await api("/api/db", { op: "update", path, data }); kick(); },
      delete: async () => { await api("/api/db", { op: "delete", path }); kick(); },
      acquire: async (o = {}) => api("/api/db", { op: "acquire", path, holder: o.holder, ttlMs: o.ttlMs }),
      onSnapshot: (next, error) => listen(async () => { const r = await api("/api/db", { op: "get", path }); const s = docSnap(path, r); s.__key = r; return s; }, next, error),
      collection: (sub) => colRef(path + "/" + sub),
    };
    return ref;
  }
  function query(path, filters = [], order = null, lim = null) {
    const run = async () => {
      const { docs } = await api("/api/db", { op: "list", path });
      let rows = docs;
      const cmp = { "==": (a, b) => a === b, "!=": (a, b) => a !== b, "<": (a, b) => a < b, "<=": (a, b) => a <= b, ">": (a, b) => a > b, ">=": (a, b) => a >= b,
        "in": (a, b) => b.includes(a), "not-in": (a, b) => !b.includes(a), "array-contains": (a, b) => Array.isArray(a) && a.includes(b) };
      filters.forEach(([f, op, v]) => { rows = rows.filter(d => cmp[op]?.(d.data?.[f], v)); });
      if (order) rows = [...rows].sort((a, b) => { const x = a.data?.[order[0]], y = b.data?.[order[0]]; return (x === undefined) - (y === undefined) || (x > y ? 1 : x < y ? -1 : 0) * (order[1] === "desc" ? -1 : 1); });
      if (lim) rows = rows.slice(0, lim);
      const snaps = rows.map(d => docSnap(path + "/" + d.id, { exists: true, data: d.data }));
      return { docs: snaps, size: snaps.length, empty: !snaps.length, docChanges: () => snaps.map((doc, i) => ({ type: "added", doc, oldIndex: -1, newIndex: i })), metadata: meta, __key: rows };
    };
    return {
      where: (f, op, v) => query(path, [...filters, [f, op, v]], order, lim),
      orderBy: (f, dir = "asc") => query(path, filters, [f, dir], lim),
      limit: (n) => query(path, filters, order, n),
      get: run,
      onSnapshot: (next, error) => listen(run, next, error),
    };
  }
  function colRef(path) {
    return Object.assign(query(path), {
      path,
      doc: (id) => docRef(path + "/" + (id || newId())),
      add: async (data) => { const r = docRef(path + "/" + newId()); await r.set(data); return r; },
    });
  }
  async function getMany(paths) {
    if (!Array.isArray(paths) || paths.some(p => typeof p !== "string")) throw err("invalid_argument");
    const docs = [];
    for (let i = 0; i < paths.length; i += 100) {
      const r = await api("/api/db", { op: "getMany", paths: paths.slice(i, i + 100) });
      docs.push(...r.docs);
    }
    return docs.map(r => ({ path: r.path, ...docSnap(r.path, r) }));
  }
  const db = { doc: docRef, collection: colRef, getMany };
  document.addEventListener("visibilitychange", () => { if (!document.hidden && listeners.size) kick(); });

  /* -------------------------------------------------------------- sample */
  const asPrompt = (input) => typeof input === "string" ? input : (input || []).map(m => (m.role === "assistant" ? "Assistant : " : "") + m.content).join("\n\n");
  const tierOf = (o) => (o && o.modelTier) || "default";
  const sample = async (input, opts = {}) => {
    const r = await api("/api/sample", { prompt: asPrompt(input), tier: tierOf(opts), json: false }, { signal: opts.signal });
    opts.onText?.({ text: r.text, delta: r.text });
    return { text: r.text, truncated: false };
  };
  sample.json = async (input, opts = {}) => (await api("/api/sample", { prompt: asPrompt(input), tier: tierOf(opts), json: true }, { signal: opts.signal })).json;
  sample.limits = async () => ({ images: false });

  /* -------------------------------------------------------------- assets */
  const assets = {
    upload: async (blob) => api("/api/assets", blob instanceof Blob ? blob : new Blob([blob])),
    list: async () => ({ assets: (await api("/api/assets")).assets, usage: {} }),
    delete: async (id) => { await api("/api/assets/" + encodeURIComponent(id), undefined, { method: "DELETE" }); },
  };

  /* ----------------------------------------------------------- downloads */
  const downloads = {
    save: async ({ filename, data }) => {
      const blob = data instanceof Blob ? data : new Blob([data], { type: "text/plain;charset=utf-8" });
      const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = filename || "fichier";
      document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 30000);
    },
  };


  /* ---- Lina's voice: female, the same from the first to the last sentence (French and English) */
  const FEM = /\b(denise|vivienne|eloise|julie|hortense|brigitte|coralie|jacqueline|yvette|celeste|josephine|charline|sylvie|amelie|aurelie|audrey|marie|virginie|amandine|jenny|aria|ava|emma|michelle|ana|sonia|libby|maisie|zira|hazel|susan|samantha|karen|moira|tessa|serena|victoria|allison|nova|sara|seraphina|catherine|natasha|clara|female|femme)\b/i;
  const MASC = /\b(henri|paul|claude|remy|rémy|jerome|jérôme|alain|guy|david|mark|andrew|brian|christopher|eric|roger|steffan|ryan|thomas|george|daniel|thierry|antoine|jean|fabrice|gerard|gérard|yves|maurice|florian|liam|davis|tony|jason|male|homme|alex|fred|arthur|oliver)\b/i;
  const norm2 = (s) => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  function femaleVoice(voices, lang){
    const pre = String(lang || "fr").slice(0, 2).toLowerCase(), fem = (v) => FEM.test(norm2(v.name)) && !MASC.test(norm2(v.name));
    const rank = (v) => (v.localService === false ? 0 : 2) + (/natural|neural|premium|enhanced|online/i.test(v.name) ? 1 : 0);
    // 1. one multilingual female voice speaks both languages: the same timbre when Lina switches to English
    const multi = voices.filter(v => /multilingual/i.test(v.name) && fem(v)).sort((a, b) => /^fr/i.test(b.lang) - /^fr/i.test(a.lang) || rank(b) - rank(a))[0];
    if (multi) return multi;
    // 2. a female voice of the language, the closest variant first (fr-FR, en-GB / en-US)
    const L = voices.filter(v => v.lang && v.lang.toLowerCase().startsWith(pre));
    const exact = (v) => v.lang.toLowerCase() === String(lang || "").toLowerCase() ? 4 : 0; // en-GB asked: an en-GB voice first
    const F = L.filter(fem).sort((a, b) => exact(b) + rank(b) - exact(a) - rank(a));
    if (F.length) return F[0];
    // 3. no named female voice: any voice that is not known as male
    return L.filter(v => !MASC.test(norm2(v.name))).sort((a, b) => rank(b) - rank(a))[0] || L[0] || null;
  }
  window.__linaVoice = (lang) => femaleVoice(window.speechSynthesis ? window.speechSynthesis.getVoices() : [], lang);

  /* ------------------------------------------- tts: browser speech synthesis */
  const LANG = (l) => !l ? null : l === "fr" ? "fr-FR" : l === "en" ? "en-US" : l;
  function makeTts() {
    const S = window.speechSynthesis; if (!S || typeof SpeechSynthesisUtterance === "undefined") return null;
    const hs = []; let state = "idle", current = null, gen = 0;
    const emit = (s, reason) => { state = s; hs.forEach(h => { try { h(reason ? { state: s, reason } : { state: s }); } catch {} }); };
    let voices = S.getVoices(); S.addEventListener?.("voiceschanged", () => { voices = S.getVoices(); });
    // voices that run on the device first: "online" voices send the text to the browser vendor's servers
    const GOOD = /natural|neural|premium|enhanced/i;
    // Lina is a woman, with the same voice in French and in English (femaleVoice above)
    function pickVoice(lang) { return femaleVoice(voices, lang); }
    // speech is split into sentences: some engines cut long utterances short
    const chunks = (t) => (t.match(/[^.!?…]+[.!?…]*\s*/g) || [t]).map(x => x.trim()).filter(Boolean);
    function stopCurrent(reason) { if (current) { const c = current; current = null; c.cancelled = reason; S.cancel(); c.reject(Object.assign(err("stopped"), { reason })); emit("idle", reason); } }
    return {
      speak(text, opts = {}) {
        text = String(Array.isArray(text) ? text.map(l => l.text).join(" ") : text || "").trim();
        if (!text) return Promise.reject(err("invalid_argument"));
        if (text.length > 2000) return Promise.reject(err("invalid_argument"));
        if (window.__shimDictActive?.()) return Promise.reject(err("busy"));
        stopCurrent("replaced");
        const my = ++gen;
        return new Promise((resolve, reject) => {
          const job = { reject, cancelled: null }; current = job;
          const lang = LANG(opts.language) || document.documentElement.lang || "fr-FR";
          const voice = pickVoice(lang); const parts = chunks(text); let i = 0, started = false, t0 = performance.now();
          emit("starting");
          const watchdog = setTimeout(() => { if (current === job && !started) { current = null; S.cancel(); emit("idle", "upstream_error"); reject(err("upstream_error")); } }, 6000);
          const next = () => {
            if (current !== job || my !== gen) return;
            if (i >= parts.length) { clearTimeout(watchdog); current = null; emit("idle", "completed"); resolve({ playedMs: Math.round(performance.now() - t0) }); return; }
            let u;
            try { u = new SpeechSynthesisUtterance(parts[i++]); u.lang = voice?.lang || lang; u.rate = opts.rate || 1; }
            catch { clearTimeout(watchdog); current = null; emit("idle", "upstream_error"); reject(err("upstream_error")); return; }
            try { if (voice) u.voice = voice; } catch { /* keep the language-only choice */ }
            u.onstart = () => { if (!started) { started = true; emit("speaking"); } };
            u.onend = () => next();
            u.onerror = (e) => {
              if (current !== job) return;
              clearTimeout(watchdog); current = null;
              const code = e.error === "not-allowed" ? "no_gesture" : /unavailable/.test(e.error || "") ? "unavailable" : (e.error === "interrupted" || e.error === "canceled") ? "stopped" : "upstream_error";
              emit("idle", code === "stopped" ? "stopped" : code === "no_gesture" ? "upstream_error" : code);
              reject(Object.assign(err(code), code === "stopped" ? { reason: "stopped" } : {}));
            };
            try { S.speak(u); } catch { clearTimeout(watchdog); current = null; emit("idle", "upstream_error"); reject(err("upstream_error")); }
          };
          if (S.speaking || S.pending) S.cancel();
          setTimeout(next, 30);
        });
      },
      add(text, opts) { return this.speak(text, opts); },
      async stop() { stopCurrent("stopped"); },
      async pause() { S.pause(); }, async resume() { S.resume(); },
      async setRate() {}, active: () => state !== "idle",
      async voices() { return ["buttery"]; }, async languages() { return ["fr", "en"]; },
      onState(h) { hs.push(h); if (state !== "idle") h({ state }); return () => { const k = hs.indexOf(h); if (k >= 0) hs.splice(k, 1); }; },
      onLine() { return () => {}; }, onPosition() { return () => {}; },
    };
  }

  /* --------------------------------------- dictation: browser speech recognition
     By default ON THE DEVICE ONLY: the candidate's voice never leaves the computer; only browsers that can recognise
     speech locally (SpeechRecognition.available / processLocally, recent Chrome) get dictation.
     Server switch DICTEE_CLOUD_ENABLED (decided by the administrator on 9 December 2026): any browser with speech
     recognition can be used (Microsoft Edge…). The local engine stays preferred; when it is missing, the browser's own
     voice service transcribes (Microsoft for Edge, Google for Chrome): the sound goes to that service during the answer,
     the platform still records no sound. The candidate is told so in the consent and before the interview. */
  async function makeDictation() {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition; if (!SR) return null;
    const CLOUD = await fetch("/api/config/public", { credentials: "same-origin" }).then(r => r.json()).then(c => !!c.dicteeCloud).catch(() => false);
    const localCap = typeof SR.available === "function" && "processLocally" in SR.prototype;
    if (!localCap && !CLOUD) return null; // cloud-only engine and the switch is off: never used
    const L2 = (l) => LANG(l) || "fr-FR";
    let cloudNow = !localCap; // the session to open next uses the browser's voice service
    async function localState(langs) {
      if (!localCap) return "unavailable";
      try { return await SR.available({ langs: langs.map(L2), processLocally: true }); } catch { return "unavailable"; }
    }
    // "available" | "downloadable" | "downloading" | "unavailable" for every language asked. With the switch on, a
    // browser without the local model answers "available" (its voice service is used) unless the local model can be installed.
    async function onDevice(langs) {
      const a = await localState(langs);
      if (!CLOUD || ["available", "downloadable", "downloading"].includes(a)) { if (a === "available") cloudNow = false; return a; }
      cloudNow = true; return "available";
    }
    async function installLocal(langs) {
      try { return !!(await SR.install?.({ langs: langs.map(L2), processLocally: true })); } catch { return false; }
    }
    const H = { p: [], f: [], s: [] };
    let state = "idle", rec = null, want = false, lang = null, endReason = null, restarts = [], startWaiters = null, stopWaiters = [];
    const emit = (s, reason) => { state = s; H.s.forEach(h => { try { h(reason ? { state: s, reason } : { state: s }); } catch {} }); };
    window.__shimDictActive = () => state !== "idle";
    const mapErr = (e) => ({ "not-allowed": "not_granted", "service-not-allowed": "not_granted", "audio-capture": "upstream_error", "network": "upstream_error",
      "language-not-supported": "unavailable", "aborted": "stopped", "bad-grammar": "upstream_error" }[e] || "upstream_error");
    function finish(reason) {
      want = false; rec = null;
      if (startWaiters) { const w = startWaiters; startWaiters = null; w.reject(err(reason === "stopped" || reason === "hidden" || reason === "viewer_stopped" ? "stopped" : reason)); }
      emit("idle", reason);
      stopWaiters.splice(0).forEach(r => r());
    }
    // diagnostics (no audio, no text): sessions opened, automatic restarts, last engine error — read by the page per answer
    const stats = { sessions: 0, restarts: 0, lastError: null };
    window.__shimDictStats = stats;
    let sessionAt = 0;
    function open() {
      // the previous engine instance is detached and aborted first: a leaked instance can keep the microphone busy
      // and, after a dozen answers, leave the new ones deaf
      const old = rec;
      if (old) { old.onstart = old.onresult = old.onerror = old.onend = null; try { old.abort(); } catch {} }
      const r = new SR(); rec = r; stats.sessions++; sessionAt = Date.now();
      // on-device recognition: the engine fails instead of sending audio to a server. Only with DICTEE_CLOUD_ENABLED and
      // no local model does the browser's own voice service transcribe (Edge has no local engine at all).
      if (localCap && !cloudNow) r.processLocally = true;
      r.continuous = true; r.interimResults = true; r.maxAlternatives = 1;
      r.lang = LANG(lang) || navigator.language || "fr-FR";
      r.onstart = () => { if (rec !== r) return; if (state !== "listening") emit("listening"); if (startWaiters) { const w = startWaiters; startWaiters = null; w.resolve(); } };
      r.onresult = (e) => {
        if (rec !== r) return;
        let interim = "";
        for (let i = e.resultIndex; i < e.results.length; i++) {
          const res = e.results[i], t = (res[0]?.transcript || "").trim();
          if (!t) continue;
          if (res.isFinal) { H.p.forEach(h => h({ text: "" })); H.f.forEach(h => h({ text: " " + t })); }
          else interim += (interim ? " " : "") + t;
        }
        if (interim) H.p.forEach(h => h({ text: interim }));
      };
      r.onerror = (e) => { if (rec !== r) return; stats.lastError = e.error || "?"; if (e.error === "no-speech") return; /* silence: keep listening */ endReason = mapErr(e.error); if (endReason !== "stopped") want = false; };
      r.onend = () => {
        if (rec !== r) return;
        if (want) {
          // engines end continuous sessions on their own (a pause, silence, ~1 min; on-device engines more often):
          // restart transparently. Only sessions that die at once count towards giving up (a broken engine).
          const now = Date.now();
          if (now - sessionAt > 1500) restarts = []; else { restarts = restarts.filter(t => now - t < 10000); restarts.push(now); }
          stats.restarts++;
          if (restarts.length <= 8) { setTimeout(() => { if (want && rec === r) { try { open(); } catch { finish("upstream_error"); } } }, 80); return; }
          return finish("upstream_error");
        }
        finish(endReason || "stopped");
      };
      r.start();
    }
    document.addEventListener("visibilitychange", () => { if (document.hidden && state !== "idle") { endReason = "hidden"; want = false; try { rec?.stop(); } catch { finish("hidden"); } } });
    return {
      start(opts = {}) {
        if (state === "listening" || state === "starting") return Promise.resolve();
        if (state === "finishing") return new Promise(r => stopWaiters.push(r)).then(() => this.start(opts));
        window.speechSynthesis?.cancel();
        lang = opts.language || null; want = true; endReason = null; restarts = [];
        return new Promise((resolve, reject) => {
          startWaiters = { resolve, reject };
          emit("starting");
          try { open(); } catch (e) { finish("upstream_error"); }
        });
      },
      stop() {
        if (state === "idle") return Promise.resolve();
        want = false; endReason = "stopped";
        const p = new Promise(r => stopWaiters.push(r));
        if (state === "listening") emit("finishing");
        try { rec ? rec.stop() : finish("stopped"); } catch { finish("stopped"); }
        // safety net if the engine never ends: it may only close THIS session. (It used to close whatever was running
        // 2.5 s later, i.e. the NEXT answer when the candidate started it quickly: words lost, « rien entendu ».)
        const mine = rec;
        setTimeout(() => { if (rec === mine && (state === "finishing" || state === "starting")) { try { mine?.abort(); } catch {} finish("stopped"); } }, 2500);
        return p;
      },
      active: () => state !== "idle",
      onDevice, installLocal, local: !CLOUD, cloudAllowed: CLOUD, isCloud: () => cloudNow,
      // 4.16.0: the on-device engine says « available » but returns no text (seen with Chrome 158): with
      // DICTEE_CLOUD_ENABLED the next sessions use the browser's voice service. Returns true when it switched.
      useCloud() { if (!CLOUD || cloudNow) return false; cloudNow = true; return true; },
      onPartial(h) { H.p.push(h); return () => {}; },
      onFinal(h) { H.f.push(h); return () => {}; },
      onState(h) { H.s.push(h); if (state !== "idle") h({ state }); return () => {}; },
    };
  }

  const caps = { db, user, sample, assets, downloads };
  let tts, dictation;
  window.claude = {
    use: async (name) => {
      if (name === "tts") return tts === undefined ? (tts = makeTts()) : tts;
      if (name === "dictation") return dictation === undefined ? (dictation = makeDictation().catch(() => null)) : dictation;
      if (name === "user") { await meReady; return user; }
      return caps[name] || null;
    },
  };
})();
