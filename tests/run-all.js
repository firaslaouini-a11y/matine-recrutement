// Runs every local suite one after the other and stops with exit code 1 if any check fails.
//   cd tests && npm ci && node run-all.js            (all local suites)
//   node run-all.js written account                  (only the named suites)
// The online check (live-e2e.js) is run separately, after a deployment: node live-e2e.js
const { spawnSync } = require("child_process");
const path = require("path");
const SUITES = ["relances", "run", "e2e", "phase2", "nokey", "written", "candspace", "account", "lot-a", "lot-b", "lot-c", "lot-d", "lot-e", "lot-f", "lot-g", "lot-h", "lot-i", "lot-j", "lot-k", "lot-l", "lot-m", "lot-n", "anonymise-faux-positifs", "lot-o", "lot-p", "lot-q", "odoo-audit", "lot-r", "lot-s", "lot-t", "lot-u", "lot-v", "lot-w", "lot-x", "lot-y", "lot-z", "lot-ab", "lot-ac", "lot-ad", "lot-ae", "lot-af", "lot-ag", "lot-ah", "lot-ai", "lot-aj"];
const pick = process.argv.slice(2);
const list = (pick.length ? SUITES.filter(s => pick.includes(s)) : SUITES).filter(s => require("fs").existsSync(path.join(__dirname, s + ".js")));
let bad = 0, total = 0, passed = 0;
for (const s of list) {
  const t0 = Date.now();
  // a suite that fails is run once more: browser timing on a busy PC can make one check miss; a real defect fails twice
  let out = "", m = null, ok = false, tries = 0;
  while (!ok && tries < 2) {
    tries++;
    const r = spawnSync(process.execPath, [path.join(__dirname, s + ".js")], { cwd: __dirname, encoding: "utf8", timeout: 15 * 60 * 1000 });
    out = (r.stdout || "") + (r.stderr || "");
    m = [...out.matchAll(/^(\d+)\/(\d+) passed\s*$/gm)].pop();
    ok = m && m[1] === m[2] && r.status === 0;
  }
  if (m) { passed += +m[1]; total += +m[2]; }
  console.log(`${ok ? "OK  " : "FAIL"} ${s.padEnd(10)} ${m ? m[1] + "/" + m[2] : "no result"}  (${Math.round((Date.now() - t0) / 1000)} s)${ok && tries > 1 ? "  [réussi au 2e essai]" : ""}`);
  if (!ok) { bad++; console.log(out.split("\n").filter(l => !l.startsWith("PASS")).slice(-40).join("\n")); }
}
console.log(`\n${passed}/${total} checks passed, ${bad} suite(s) failing`);
process.exit(bad ? 1 : 0);
