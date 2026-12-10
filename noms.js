/* Candidate surnames are stored in capitals (« Ben Salah » → « BEN SALAH »): the first name keeps the case it was typed
   in. Only the `nom` field of a candidate document changes. Accents are kept (« Hédi » would give « HÉDI »). */

export const nomMajuscules = (s) => String(s ?? "").toLocaleUpperCase("fr-FR");

// documents that describe a candidate: candidats/<key> (Odoo, import, demo) and dossiers/<uid>/c/<campagne> (online path)
export const estDocCandidat = (p) => /^candidats\/[^/]+$/.test(p) || /^dossiers\/[^/]+\/c\/[^/]+$/.test(p);

// returns the document with its `nom` in capitals (the same object when nothing changes)
export function avecNomMajuscules(data) {
  if (!data || typeof data.nom !== "string") return data;
  const n = nomMajuscules(data.nom);
  return n === data.nom ? data : { ...data, nom: n };
}
