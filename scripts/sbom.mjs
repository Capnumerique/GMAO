// Génère la liste des composants logiciels (SBOM, CycloneDX 1.5) à partir de package-lock.json : sans dépendance, hors ligne.
// Usage : node scripts/sbom.mjs [fichier-de-sortie]   (par défaut docs/sbom.cdx.json)
import { readFileSync, writeFileSync } from "node:fs";

const lock = JSON.parse(readFileSync("package-lock.json", "utf8"));
const pkg = JSON.parse(readFileSync("package.json", "utf8"));
const sortie = process.argv[2] || "docs/sbom.cdx.json";

const purl = (nom, version) => `pkg:npm/${nom.startsWith("@") ? "%40" + nom.slice(1) : nom}@${version}`;
const hash = (integrity) => {
  const m = /^(sha\d+)-(.+)$/.exec(integrity || "");
  if (!m) return [];
  const alg = { sha512: "SHA-512", sha384: "SHA-384", sha256: "SHA-256", sha1: "SHA-1" }[m[1]];
  return alg ? [{ alg, content: Buffer.from(m[2], "base64").toString("hex") }] : [];
};
const composants = Object.entries(lock.packages || {})
  .filter(([chemin]) => chemin.startsWith("node_modules/"))
  .map(([chemin, p]) => {
    const nom = chemin.slice(chemin.lastIndexOf("node_modules/") + "node_modules/".length);
    return {
      type: "library", "bom-ref": purl(nom, p.version), name: nom, version: p.version, purl: purl(nom, p.version),
      scope: p.dev ? "excluded" : p.optional ? "optional" : "required",
      ...(p.license ? { licenses: [{ license: { id: p.license } }] } : {}),
      ...(p.integrity ? { hashes: hash(p.integrity) } : {}),
      properties: [{ name: "gmao:environnement", value: p.dev ? "développement et tests (non livré)" : "production" }],
    };
  })
  .sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version));

const doc = {
  bomFormat: "CycloneDX", specVersion: "1.5", version: 1,
  metadata: {
    timestamp: new Date().toISOString(),
    tools: [{ name: "scripts/sbom.mjs" }],
    component: { type: "application", name: pkg.name, version: pkg.version, description: pkg.description },
  },
  components: composants,
};
writeFileSync(sortie, JSON.stringify(doc, null, 2) + "\n");
const prod = composants.filter((c) => c.scope !== "excluded").length;
console.log(`SBOM écrit : ${sortie} — ${composants.length} composants (${prod} en production, ${composants.length - prod} de développement)`);
