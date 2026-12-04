// Builds the avatar's clip library (lot D) from filmed videos. No network call, no paid service.
//
//   1. Recruiter space > Système > Avatar : « Télécharger la liste des textes à filmer » → lina-textes-a-filmer.json
//   2. Film each text (a real person who signed her written agreement; no first name, generic follow-ups) and save
//      the raw videos in clips/raw/ named <hash>.mp4 (or .mov/.webm/.mkv); the listening loop as clips/raw/ecoute.mp4
//   3. node scripts/clips-build.cjs --textes lina-textes-a-filmer.json
//      → compresses each video once (H.264, 540p, low bitrate, ~0.5 MB per clip), writes clips/manifest.json,
//        and refuses a library above the budget (30 MB by default: the free hosting has 100 MB in all).
//   4. Deploy: deploy\push-alwaysdata.ps1 sends clips/ (never clips/raw/).
//
// Options: --raw <dir> (clips/raw)  --out <dir> (clips)  --max-mb <n> (30)  --provider recorded|heygen-clips  --dry
// "heygen-clips" only labels the library (videos made once with HeyGen and saved as raw files): this script never
// calls HeyGen. Only clips whose text or raw file changed are encoded again.
const fs = require("fs"), path = require("path"), { spawnSync } = require("child_process");
const root = path.join(__dirname, "..");
const arg = (k, d) => { const i = process.argv.indexOf("--" + k); return i > 0 ? process.argv[i + 1] : d; };
const RAW = path.resolve(arg("raw", path.join(root, "clips", "raw"))), OUT = path.resolve(arg("out", path.join(root, "clips")));
const MAX = Number(arg("max-mb", process.env.CLIPS_MAX_MB || 30)) * 1048576, PROVIDER = arg("provider", "recorded"), DRY = process.argv.includes("--dry");
const TEXTES = arg("textes");
if (!TEXTES || !fs.existsSync(TEXTES)) { console.error("Usage : node scripts/clips-build.cjs --textes lina-textes-a-filmer.json [--raw clips/raw] [--out clips] [--max-mb 30] [--dry]"); process.exit(1); }
if (!["recorded", "heygen-clips"].includes(PROVIDER)) { console.error("--provider : recorded ou heygen-clips"); process.exit(1); }

// same normalisation and FNV-1a 32-bit hash as clipKey() in the page
function clipKey(t) {
  const s = String(t || "").normalize("NFC").replace(/[‘’]/g, "’").replace(/\s+/g, " ").trim();
  let h = 0x811c9dc5;
  for (const ch of Buffer.from(s, "utf8")) { h ^= ch; h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16).padStart(8, "0");
}
function tool(name) {
  if (process.env[name.toUpperCase()]) return process.env[name.toUpperCase()];
  const r = spawnSync(name, ["-version"], { encoding: "utf8" }); if (!r.error) return name;
  // winget installs it under the user profile; the PATH of an open terminal may not know it yet
  const base = path.join(process.env.LOCALAPPDATA || "", "Microsoft", "WinGet", "Packages");
  try { for (const d of fs.readdirSync(base).filter(x => /FFmpeg/i.test(x))) { const bin = fs.readdirSync(path.join(base, d)).map(x => path.join(base, d, x, "bin", name + ".exe")).find(fs.existsSync); if (bin) return bin; } } catch {}
  return null;
}
const FFMPEG = tool("ffmpeg"), FFPROBE = tool("ffprobe");
if (!FFMPEG || !FFPROBE) { console.error("ffmpeg et ffprobe sont nécessaires (winget install Gyan.FFmpeg.Essentials)."); process.exit(1); }
const rawOf = (id) => ["mp4", "mov", "webm", "mkv", "m4v"].map(e => path.join(RAW, id + "." + e)).find(fs.existsSync);
const sig = (f) => { const s = fs.statSync(f); return s.size + ":" + Math.round(s.mtimeMs); };
function duration(f) {
  const r = spawnSync(FFPROBE, ["-v", "error", "-show_entries", "format=duration", "-of", "default=nw=1:nk=1", f], { encoding: "utf8" });
  return Math.round(Number(r.stdout) * 10) / 10 || null;
}
function encode(src, dst, withAudio) {
  const a = ["-y", "-v", "error", "-i", src, "-vf", "scale=-2:540:flags=lanczos,fps=25", "-c:v", "libx264", "-profile:v", "main", "-pix_fmt", "yuv420p", "-preset", "slow", "-crf", "30", "-maxrate", "650k", "-bufsize", "1300k",
    ...(withAudio ? ["-c:a", "aac", "-b:a", "64k", "-ac", "1", "-ar", "44100"] : ["-an"]), "-movflags", "+faststart", dst];
  const r = spawnSync(FFMPEG, a, { encoding: "utf8" });
  if (r.status !== 0) throw new Error("ffmpeg : " + (r.stderr || "").slice(0, 400));
}

const list = JSON.parse(fs.readFileSync(TEXTES, "utf8")).textes || [];
const bad = list.filter(t => clipKey(t.texte) !== t.hash);
if (bad.length) { console.error("Liste incohérente (texte modifié à la main ?) : " + bad.map(t => t.hash).join(", ")); process.exit(1); }
fs.mkdirSync(OUT, { recursive: true });
const MF = path.join(OUT, "manifest.json");
const prev = fs.existsSync(MF) ? JSON.parse(fs.readFileSync(MF, "utf8")) : { clips: [] };
const prevBy = new Map((prev.clips || []).map(c => [c.hash, c]));
const clips = [], toFilm = []; let encoded = 0, kept = 0;
for (const t of list) {
  const src = rawOf(t.hash);
  if (!src) { toFilm.push(t); continue; }
  const fichier = t.hash + ".mp4", dst = path.join(OUT, fichier), p = prevBy.get(t.hash);
  const same = p && p.source === sig(src) && fs.existsSync(dst);
  if (!same && !DRY) { encode(src, dst, true); encoded++; } else kept++;
  if (DRY && !fs.existsSync(dst)) { clips.push({ clip_id: t.hash, hash: t.hash, texte: t.texte, langue: t.langue || "fr", fichier, duree: null, taille: 0, source: sig(src) }); continue; }
  clips.push({ clip_id: t.hash, hash: t.hash, texte: t.texte, langue: t.langue || "fr", fichier, duree: duration(dst), taille: fs.statSync(dst).size, source: sig(src) });
}
let loop = null;
const loopSrc = rawOf("ecoute");
if (loopSrc) {
  const dst = path.join(OUT, "ecoute.mp4");
  if (!DRY && !(prev.loop?.source === sig(loopSrc) && fs.existsSync(dst))) { encode(loopSrc, dst, false); encoded++; }
  if (fs.existsSync(dst)) loop = { fichier: "ecoute.mp4", duree: duration(dst), taille: fs.statSync(dst).size, source: sig(loopSrc) };
}
const totalBytes = clips.reduce((s, c) => s + c.taille, 0) + (loop?.taille || 0);
console.log(`${clips.length} clips (${encoded} encodés, ${kept} inchangés), ${loop ? "boucle d’écoute présente" : "pas de boucle d’écoute"}, ${(totalBytes / 1048576).toFixed(1)} Mo / ${(MAX / 1048576).toFixed(0)} Mo.`);
console.log("Coût : 0 € (vidéos enregistrées, aucun service payant appelé).");
if (toFilm.length) console.log(`${toFilm.length} texte(s) sans vidéo (lus par la voix du navigateur) :\n` + toFilm.map(t => `  ${t.hash}  ${t.texte.slice(0, 90)}`).join("\n"));
if (totalBytes > MAX) {
  console.error("REFUSÉ : la bibliothèque dépasse le budget. Plus gros clips :\n" + [...clips].sort((a, b) => b.taille - a.taille).slice(0, 5).map(c => `  ${c.fichier} ${(c.taille / 1048576).toFixed(2)} Mo`).join("\n"));
  process.exit(2);
}
if (DRY) { console.log("(essai : rien n’a été écrit)"); process.exit(0); }
// clips whose text disappeared from the list are removed from the library
const keep = new Set([...clips.map(c => c.fichier), loop?.fichier].filter(Boolean));
for (const f of fs.readdirSync(OUT)) if (/\.mp4$/.test(f) && !keep.has(f)) fs.rmSync(path.join(OUT, f));
fs.writeFileSync(MF, JSON.stringify({ version: 1, provider: PROVIDER, generatedAt: new Date().toISOString(), maxBytes: MAX, totalBytes, loop, clips }, null, 2));
console.log("clips/manifest.json écrit.");
