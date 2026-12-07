/* Text of a PDF CV, extracted ON THE SERVER (Odoo does not index its PDFs: index_content is only « application »).
   pdf.js (vendor/pdfjs, legacy build, no native dependency) runs in a separate worker thread, so a heavy or broken PDF
   never blocks the platform: memory capped, time limit, page limit. The text is returned, never logged. */
import { Worker } from "node:worker_threads";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const LIB = pathToFileURL(path.join(path.dirname(fileURLToPath(import.meta.url)), "vendor", "pdfjs", "pdf.mjs")).href;
const CODE = `
const { parentPort, workerData } = require("node:worker_threads");
(async () => {
  const pdfjs = await import(workerData.lib);
  const doc = await pdfjs.getDocument({ data: workerData.data, isEvalSupported: false, disableFontFace: true, useSystemFonts: false, verbosity: 0 }).promise;
  const pages = [];
  for (let p = 1; p <= Math.min(doc.numPages, workerData.maxPages); p++) {
    const tc = await (await doc.getPage(p)).getTextContent();
    const lines = new Map();
    for (const it of tc.items) {
      if (!it.str) continue;
      const y = Math.round(it.transform[5]);
      const key = [...lines.keys()].find(k => Math.abs(k - y) <= 2) ?? y;
      const a = lines.get(key) || []; a.push({ x: it.transform[4], s: it.str }); lines.set(key, a);
    }
    pages.push([...lines.entries()].sort((a, b) => b[0] - a[0]).map(([, a]) => a.sort((u, v) => u.x - v.x).map(i => i.s).join(" ").replace(/\\s+/g, " ").trim()).filter(Boolean).join("\\n"));
  }
  parentPort.postMessage({ ok: true, text: pages.join("\\n\\n") });
})().catch(e => parentPort.postMessage({ ok: false, error: String(e && e.name || "erreur") }));
`;

export function pdfText(buf, { timeoutMs = 20000, maxPages = 20, maxChars = 60000 } = {}) {
  return new Promise((resolve) => {
    let done = false;
    const w = new Worker(CODE, { eval: true, workerData: { lib: LIB, data: new Uint8Array(buf), maxPages }, resourceLimits: { maxOldGenerationSizeMb: 256 }, stdout: true, stderr: true });
    const end = (r) => { if (done) return; done = true; clearTimeout(t); w.terminate().catch(() => {}); resolve(r); };
    const t = setTimeout(() => end({ ok: false, erreur: "lecture du PDF trop longue" }), timeoutMs);
    w.on("message", (m) => end(m.ok ? { ok: true, texte: String(m.text || "").replace(/[ \t]+\n/g, "\n").trim().slice(0, maxChars) } : { ok: false, erreur: "PDF illisible (" + m.error + ")" }));
    w.on("error", () => end({ ok: false, erreur: "PDF illisible" }));
    w.on("exit", () => end({ ok: false, erreur: "PDF illisible" }));
  });
}

// Odoo's own index is usable only when it holds real text (without pdfminer it is the single word « application »)
export const usableText = (t) => typeof t === "string" && t.trim().length >= 200 && !/^application$/i.test(t.trim());
