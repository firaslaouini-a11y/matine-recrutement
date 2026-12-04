// Extracts the text of a PDF page by page (lines rebuilt from item positions) into a .txt file.
import fs from "node:fs";
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
const [, , input, output] = process.argv;
const doc = await pdfjs.getDocument({ data: new Uint8Array(fs.readFileSync(input)), useSystemFonts: true }).promise;
let out = `PAGES: ${doc.numPages}\n`;
for (let p = 1; p <= doc.numPages; p++) {
  const page = await doc.getPage(p);
  const tc = await page.getTextContent();
  const lines = new Map();
  for (const it of tc.items) {
    if (!it.str) continue;
    const y = Math.round(it.transform[5]);
    const key = [...lines.keys()].find(k => Math.abs(k - y) <= 2) ?? y;
    const arr = lines.get(key) || []; arr.push({ x: it.transform[4], s: it.str }); lines.set(key, arr);
  }
  const text = [...lines.entries()].sort((a, b) => b[0] - a[0]).map(([, a]) => a.sort((u, v) => u.x - v.x).map(i => i.s).join(" ").replace(/\s+/g, " ").trim()).filter(Boolean).join("\n");
  out += `\n===== PAGE ${p} =====\n${text}\n`;
}
fs.writeFileSync(output, out, "utf8");
console.log(`${doc.numPages} pages, ${out.length} caractères`);
