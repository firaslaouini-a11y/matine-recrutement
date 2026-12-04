// Copies the only MediaPipe files the face-presence check needs into vendor/face/ (about 9 MB instead of 19 MB):
// the server then serves them without node_modules/@mediapipe, which is a dev dependency only.
// The non-SIMD build is left out on purpose: every browser the platform supports has WebAssembly SIMD;
// where it is missing, the page simply reports "detection indisponible" (no candidate is blocked).
// Run by deploy\push-alwaysdata.ps1 and by `npm run vendor`.
const fs = require("fs"), path = require("path");
const root = path.join(__dirname, "..");
const src = path.join(root, "node_modules", "@mediapipe", "tasks-vision");
const out = path.join(root, "vendor", "face");
const FILES = ["vision_bundle.mjs", "wasm/vision_wasm_internal.js", "wasm/vision_wasm_internal.wasm"];
if (!fs.existsSync(src)) { console.error("node_modules/@mediapipe/tasks-vision manquant : lancez d'abord npm ci"); process.exit(1); }
fs.mkdirSync(path.join(out, "wasm"), { recursive: true });
for (const f of FILES) fs.copyFileSync(path.join(src, f), path.join(out, f));
console.log("vendor/face prêt (" + FILES.length + " fichiers)");
