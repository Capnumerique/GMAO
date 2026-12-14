// Stockage des documents joints sur disque (volume Docker). Le nom du fichier est l'identifiant numérique
// de la ligne `documents` : aucune donnée saisie par l'utilisateur n'entre dans un chemin.
import { mkdir, writeFile, readFile, rm, readdir } from "node:fs/promises";
import { join } from "node:path";

const dir = () => globalThis.process?.env?.DOCS_DIR || "./data/documents";
const path = (id) => { const n = Number(id); if (!Number.isInteger(n) || n <= 0) throw new Error("id de document invalide"); return join(dir(), String(n)); };

export async function putFile(id, buf) { await mkdir(dir(), { recursive: true }); await writeFile(path(id), buf, { mode: 0o600 }); }
export const getFile = (id) => readFile(path(id));
export async function removeFiles(ids) { await Promise.all([...ids].map((id) => rm(path(id), { force: true }).catch(() => {}))); }
/** Supprime les fichiers dont la ligne n'existe plus (suppressions en cascade). */
export async function purgeOrphans(knownIds) {
  let names; try { names = await readdir(dir()); } catch { return 0; }
  const known = new Set(knownIds.map(String)); let n = 0;
  for (const f of names) if (/^\d+$/.test(f) && !known.has(f)) { await rm(join(dir(), f), { force: true }).catch(() => {}); n++; }
  return n;
}
