// Build de test/démo : embarque public/* dans dist/assets.mjs puis produit un bundle unique de src/index.mjs (la production utilise Docker, voir docker-compose.yml)
import { readFileSync, readdirSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { build } from "esbuild";

const TYPES = { html: "text/html; charset=utf-8", js: "text/javascript; charset=utf-8", css: "text/css; charset=utf-8", png: "image/png", jpg: "image/jpeg", svg: "image/svg+xml", webmanifest: "application/manifest+json", woff2: "font/woff2" };
rmSync("dist", { recursive: true, force: true });
mkdirSync("dist", { recursive: true });
const out = {};
for (const f of readdirSync("public")) {
  const ext = f.split(".").pop();
  if (!TYPES[ext]) continue;
  out["/" + f] = { t: TYPES[ext], b: readFileSync("public/" + f).toString("base64") };
}
writeFileSync("dist/assets.mjs", "export default " + JSON.stringify(out) + ";\n");
const external = process.env.EXTERNAL ? process.env.EXTERNAL.split(",") : [];
const alias = process.env.DB_SHIM ? { pg: process.env.DB_SHIM } : {};
await build({
  entryPoints: ["src/index.mjs"], outfile: process.env.OUT || "dist/app.mjs", bundle: true, platform: "node", format: "esm", target: "node24", minify: false, alias, external, sourcemap: false,
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
});
console.log("build ok —", Object.keys(out).length, "fichiers embarqués");
