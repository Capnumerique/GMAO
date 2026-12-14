// Serveur local de démonstration/test (PGlite en mémoire) : node test/serve.mjs [port]
import { execSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createServer } from "node:http";
import { mkdirSync } from "node:fs";
mkdirSync("dist-test", { recursive: true });
execSync("node scripts/build.mjs", { stdio: "inherit", env: { ...process.env, DB_SHIM: fileURLToPath(new URL("./shim.mjs", import.meta.url)), EXTERNAL: "@electric-sql/pglite", OUT: "dist-test/index.mjs" } });
process.env.JWT_SECRET = "x".repeat(40); process.env.SETUP_CODE = "code123"; process.env.DATABASE_URL = "pglite";
const { default: app } = await import(new URL("../dist-test/index.mjs", import.meta.url));
createServer(async (req, res) => {
  const chunks = []; for await (const c of req) chunks.push(c);
  const body = chunks.length ? Buffer.concat(chunks) : undefined;
  const r = await app.fetch(new Request("http://localhost" + req.url, { method: req.method, headers: req.headers, body: ["GET", "HEAD"].includes(req.method) ? undefined : body }));
  const h = {}; r.headers.forEach((v, k) => { h[k] = v; });
  res.writeHead(r.status, h); res.end(Buffer.from(await r.arrayBuffer()));
}).listen(Number(process.argv[2] || 8787), () => console.log("GMAO Promeo local sur http://localhost:" + (process.argv[2] || 8787)));
