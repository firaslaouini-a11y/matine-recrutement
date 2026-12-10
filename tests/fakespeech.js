// Fake browser speech engines (headless Chrome has none). Mimics Web Speech API event shapes.
(() => {
  let active = null;
  class FakeSR {
    constructor() { this.continuous = false; this.interimResults = false; this.lang = ""; window.__srInstances = (window.__srInstances || 0) + 1; }
    start() { window.__srLangs = (window.__srLangs || []).concat(this.lang); window.__srLocal = (window.__srLocal || []).concat(this.processLocally); active = this; setTimeout(() => this.onstart && this.onstart(), 10); }
    stop() { setTimeout(() => { if (active === this) active = null; this.onend && this.onend(); }, 15); }
    abort() { this.stop(); }
    // on-device recognition (Chrome 139+): a test sets window.__srAvail to "unavailable" to simulate a browser without it
    static async available(o) { window.__srAvailAsked = (window.__srAvailAsked || []).concat([o]); return window.__srAvail || "available"; }
    static async install() { window.__srInstallCalls = (window.__srInstallCalls || 0) + 1; return window.__srAvail !== "unavailable"; }
  }
  FakeSR.prototype.processLocally = false;
  const result = (t, final) => { const alt = [{ transcript: t, confidence: 0.9 }]; alt.isFinal = final; return alt; };
  window.__srSay = (t) => { const a = active; if (!a) return false; a.onresult && a.onresult({ resultIndex: 0, results: [result(t.split(" ")[0], false)] }); a.onresult && a.onresult({ resultIndex: 0, results: [result(t, true)] }); return true; };
  // an engine that never ends after stop() (the safety net must close it, and only it)
  window.__srHangOnStop = false;
  const realStop = FakeSR.prototype.stop;
  FakeSR.prototype.stop = function () { if (window.__srHangOnStop) return; return realStop.call(this); };
  FakeSR.prototype.abort = function () { return realStop.call(this); };
  window.__srEngineEnd = () => { const a = active; active = null; a && a.onend && a.onend(); };   // engine stops on its own (silence)
  window.__srError = (e) => { const a = active; active = null; a && a.onerror && a.onerror({ error: e }); a && a.onend && a.onend(); };
  window.SpeechRecognition = FakeSR; window.webkitSpeechRecognition = FakeSR;
  const spoken = []; window.__spoken = spoken;
  const synth = {
    speaking: false, pending: false,
    getVoices: () => [{ name: "Microsoft Denise Online (Natural)", lang: "fr-FR" }, { name: "Google US English", lang: "en-US" }],
    addEventListener() {}, cancel() { this.speaking = false; }, pause() {}, resume() {},
    speak(u) { this.speaking = true; spoken.push({ text: u.text, lang: u.lang, voice: u.voice && u.voice.name }); setTimeout(() => { u.onstart && u.onstart(); setTimeout(() => { this.speaking = false; u.onend && u.onend(); }, 15); }, 5); },
  };
  Object.defineProperty(window, "speechSynthesis", { value: synth, configurable: true });
  window.SpeechSynthesisUtterance = class { constructor(t) { this.text = t; this.lang = ""; this.voice = null; this.rate = 1; } };
})();
