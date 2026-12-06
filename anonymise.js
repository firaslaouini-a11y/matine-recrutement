/* Masking of personal details in free text (CV, answers) before an evaluation leaves the platform: MCP/SSH export
   (evaluation.js) and the copy-paste text for claude.ai (the page). One implementation, loaded by the page
   (window.Anonymise), by Node (import "./anonymise.js" then globalThis.Anonymise) and by the tests.
   Each removed item is replaced by a marker: [NOM] [EMAIL] [TEL] [ADRESSE] [NAISSANCE] [AGE] [NATIONALITE]
   [SITUATION] [URL] [ID] [PHOTO]. Policy: when in doubt, mask (a lost detail costs less than a leaked one). */
(function (root) {
  const COMB = "\\u0300-\\u036f";
  const norm = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // name particles: never masked alone (they would hit ordinary words), only inside the full name
  const PARTICLES = new Set(["ben", "bin", "ibn", "el", "al", "de", "du", "des", "la", "le", "van", "von", "da", "di", "abou", "abu", "ould", "bou"]);
  const L = "\\p{L}";
  // accent- and case-insensitive whole-word regexp of a name (works on NFD text)
  const nameRe = (n) => {
    const body = [...norm(n)].map(c => /[a-z]/.test(c) ? `${c}[${COMB}]*` : /[\s'’-]/.test(c) ? "[\\s'’-]+" : esc(c)).join("");
    return new RegExp(`(^|[^${L}])(${body})(?=$|[^${L}])`, "giu");
  };
  const LABEL_END = "(?=\\s*(?:$|\\n|\\||•|·|;))";
  const RULES = [
    // labelled fields first: the whole value after the label goes
    // (labels as whole words: « mené le », « Adobe », « stubborn », « Stage : » must stay untouched)
    [/((?<![\p{L}])(?:date\s+(?:et\s+lieu\s+)?de\s+naissance|lieu\s+de\s+naissance|date\s+of\s+birth|place\s+of\s+birth|birth\s*date|d\.o\.b\.?|dob|née?\s+le|née?\s+à|born(?:\s+on|\s+in))(?![\p{L}])\s*[:\-–]?\s*)[^\n|•;]{1,60}/giu, "$1[NAISSANCE]"],
    [/((?:nationalit[ée]|nationality|citizenship)\s*[:\-–]?\s*)[^\n|•;,]{1,40}/giu, "$1[NATIONALITE]"],
    [/(de\s+nationalit[ée]\s+)[\p{L}-]{3,}/giu, "$1[NATIONALITE]"],
    [/((?:situation\s+(?:familiale|matrimoniale)|[ée]tat\s+civil|marital\s+status|family\s+status)\s*[:\-–]?\s*)[^\n|•;]{1,40}/giu, "$1[SITUATION]"],
    [/(^|[^\p{L}])(c[ée]libataire|mari[ée]e?|divorc[ée]e?|veu(?:f|ve)|pacs[ée]e?|single|married|divorced|widow(?:ed|er)?)(?=$|[^\p{L}])/giu, "$1[SITUATION]"],
    [/(^|[^\p{L}])\d{1,2}\s+enfants?(?=$|[^\p{L}])/giu, "$1[SITUATION]"],
    [/((?:adresse|address|domicile|residence|résidence)\s*[:\-–]\s*)[^\n|•]{3,120}/giu, "$1[ADRESSE]"],
    [/\b\d{1,4}\s*(?:bis|ter)?,?\s+(?:rue|avenue|av\.|bd|boulevard|impasse|cité|cite|résidence|lotissement|route|street|st\.|road|rd\.|lane|allée|place)\b[^\n|•;]{2,80}/giu, "[ADRESSE]"],
    [/((?<![\p{L}])(?:âge|age)\s*[:\-–]\s*)\d{1,2}(?:\s*(?:ans|years?(?:\s+old)?))?/giu, "$1[AGE]"],
    [/(^|[^\p{L}\d])(1[6-9]|[2-6]\d)\s*(?:ans|years?\s+old|yo)(?![\p{L}])(?!\s*(?:d['’]|de\s|en\s|chez|au\s|dans|of\s|in\s|at\s|d’))/giu, "$1[AGE]"],
    // identity numbers: the label must be a whole word (« pricing » contains « cin »), the value must hold a digit
    [/((?<![\p{L}])(?:c\.?\s?i\.?\s?n(?![\p{L}])\.?|carte\s+d['’]identit[ée](?:\s+nationale)?|n°\s*cin|passeport|passport(?:\s+(?:no\.?|number))?|id\s+(?:card|number)|num[ée]ro\s+d['’]identit[ée]|matricule)\s*(?:n°|no\.?|num(?:éro)?)?\s*[:\-–]?\s*)(?=[A-Z0-9 ]{0,12}\d)[A-Z0-9][A-Z0-9 ]{4,20}[A-Z0-9]/giu, "$1[ID]"],
    [/((?:photo|photograph)\s*[:\-–]\s*)[^\n|•;]{1,60}/giu, "$1[PHOTO]"],
    // e-mails, including obfuscated "name [at] domain [dot] com"
    // obfuscated e-mails need an explicit [at]/(at) and a domain without spaces (« internship at Orange. Me » is text)
    [/[\p{L}\d._%+-]+\s*(?:\[at\]|\(at\))\s*[\p{L}\d-]+(?:\s*(?:\.|\[dot\]|\(dot\))\s*[\p{L}\d-]+)*\s*(?:\.|\[dot\]|\(dot\))\s*(?:com|net|org|fr|tn|io|edu|gov|info|biz|me|co|uk|de|ma|dz|sn|ci|ae|sa|qa|eu|ch|be|ca|us)\b/giu, "[EMAIL]"],
    [/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, "[EMAIL]"],
    // links: full URLs, www., and bare profiles (linkedin.com/in/…, github.com/…, any domain with a path)
    [/(?:https?:\/\/|www\.)\S+/gi, "[URL]"],
    [/\b(?:[\w-]+\.)*(?:linkedin|github|gitlab|behance|dribbble|medium|twitter|x|facebook|instagram|kaggle|bitbucket|stackoverflow|notion|wixsite|wordpress|about|vercel|netlify|github\.io)\.(?:com|io|me|app|site|org|net|so)(?:\/\S*)?/gi, "[URL]"],
    [/\b[\w-]+(?:\.[\w-]+)*\.(?:com|net|org|io|dev|tn|fr|me|ai|app|co|site|page)\/\S+/gi, "[URL]"],
    [/(^|\s)@[A-Za-z0-9_.]{3,30}\b/g, "$1[URL]"],
  ];
  // phones: international (+216 / 00216 / +33…) or national groups; year ranges (2019-2023) and dates are left alone
  const PHONE = /(?:\+|00)\s?\d{1,3}[\s.()-]*(?:\d[\s.()-]*){6,12}\d|\b0\d(?:[\s.-]?\d{2}){4}\b|\b\d{2}[\s.]?\d{3}[\s.]?\d{3}\b|\b\d{3}[\s.-]\d{3}[\s.-]\d{3,4}\b/g;
  const isYears = (m) => /^(?:19|20)\d{2}\s*[-–/]\s*(?:19|20)?\d{2}$/.test(m.trim()) || /^\d{1,2}[./-]\d{1,2}[./-]\d{2,4}$/.test(m.trim());

  function redact(text, who) {
    who = who || {};
    let t = String(text || "").normalize("NFC");
    for (const [re, rep] of RULES) t = t.replace(re, rep);
    // a figure followed by a unit (12 000 000 habitants, 2 500 000 DT, 1 200 000 €) is a quantity, not a phone number
    t = t.replace(PHONE, (m, off, all) => isYears(m) || m.replace(/\D/g, "").length < 8 || /^\s*(habitants?|personnes|clients|dt|tnd|eur|euros?|usd|dollars?|€|\$|k|m|millions?|milliards?|%|m2|m²|km|tonnes?|unités|units|people|users)\b/i.test(all.slice(off + m.length, off + m.length + 14)) ? m : "[TEL]");
    // labelled name fields
    t = t.replace(/((?:^|\n|\|)\s*(?:nom(?:\s+de\s+famille)?|pr[ée]nom|nom\s+et\s+pr[ée]nom|full\s+name|first\s+name|last\s+name|name|surname)\s*[:\-–]\s*)[^\n|•;]{1,60}/giu, "$1[NOM]");
    // the candidate's own name: full forms first, then each significant part
    const full = [who.prenom, who.nom, [who.prenom, who.nom].filter(Boolean).join(" "), [who.nom, who.prenom].filter(Boolean).join(" ")].map(s => String(s || "").trim()).filter(s => s.length >= 2);
    const parts = [who.prenom, who.nom].flatMap(s => String(s || "").split(/[\s'’-]+/)).map(s => s.trim()).filter(s => s.length >= 3 && !PARTICLES.has(norm(s)));
    const names = [...new Set([...full, ...parts])].sort((a, b) => b.length - a.length);
    if (names.length) {
      t = t.normalize("NFD");
      for (const n of names) t = t.replace(nameRe(n), "$1[NOM]");
      t = t.normalize("NFC");
    }
    return t.replace(/(?:\[NOM\][\s-]*){2,}/g, "[NOM] ");
  }
  const api = { redact, MARKERS: ["[NOM]", "[EMAIL]", "[TEL]", "[ADRESSE]", "[NAISSANCE]", "[AGE]", "[NATIONALITE]", "[SITUATION]", "[URL]", "[ID]", "[PHOTO]"] };
  root.Anonymise = api;
  if (typeof module === "object" && module.exports) module.exports = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
