// Couverture des tests limitée au code de l'application (src/*.mjs).
// Les tests s'exécutent sur un bundle unique qui embarque aussi les bibliothèques : la mesure brute (c8) est diluée par du code tiers.
// Ce script lit coverage/lcov.info et le bundle, repère les sections « // src/xxx.mjs » et calcule le taux par fichier de l'application.
import { readFileSync } from "node:fs";

const bundle = readFileSync("dist-test/index.mjs", "utf8").split("\n");
const lcov = readFileSync("coverage/lcov.info", "utf8").split("\n");
const touche = new Map(); // numéro de ligne (1-based) -> nombre d'exécutions
let dansBundle = false;
for (const l of lcov) {
  if (l.startsWith("SF:")) dansBundle = /dist-test[\\/]index\.mjs$/.test(l);
  else if (dansBundle && l.startsWith("DA:")) { const [n, h] = l.slice(3).split(","); touche.set(Number(n), Number(h)); }
}
// sections : une ligne « // chemin » ouvre le module suivant
const sections = [];
bundle.forEach((l, i) => { const m = /^\/\/ (\S+\.(?:mjs|js|cjs|json))$/.exec(l); if (m) sections.push({ nom: m[1], debut: i + 2 }); });
sections.forEach((s, i) => { s.fin = i + 1 < sections.length ? sections[i + 1].debut - 2 : bundle.length; });
const app = sections.filter((s) => /^src\/.*\.mjs$/.test(s.nom));
if (!app.length) { console.error("Aucune section src/ trouvée dans le bundle de test."); process.exit(1); }
let tot = 0, ok = 0;
const lignes = app.map((s) => {
  let n = 0, h = 0;
  for (const [l, c] of touche) if (l >= s.debut && l <= s.fin) { n++; if (c > 0) h++; }
  tot += n; ok += h;
  return { nom: s.nom, n, h };
}).filter((x) => x.n);
console.log("\nCouverture du code de l'application (lignes exécutées par les tests)");
for (const x of lignes) console.log(`  ${x.nom.padEnd(20)} ${String(Math.round((x.h / x.n) * 1000) / 10).padStart(5)} %  (${x.h}/${x.n})`);
console.log(`  ${"TOTAL".padEnd(20)} ${String(Math.round((ok / tot) * 1000) / 10).padStart(5)} %  (${ok}/${tot})`);
