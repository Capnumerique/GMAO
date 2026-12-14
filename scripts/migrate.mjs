// Applique schema.sql puis migration-vN.sql dans l'ordre, une seule fois chacun (suivi dans schema_migrations).
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { getPool } from "../src/db.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const files = ["schema.sql", ...readdirSync(root).filter((f) => /^migration-v\d+\.sql$/.test(f)).sort((a, b) => parseInt(a.match(/\d+/)[0]) - parseInt(b.match(/\d+/)[0]))];

const pool = getPool();
const c = await pool.connect();
try {
  await c.query("SELECT pg_advisory_lock(727001)"); // évite deux migrations simultanées
  await c.query("CREATE TABLE IF NOT EXISTS schema_migrations (nom TEXT PRIMARY KEY, applique_le TIMESTAMPTZ NOT NULL DEFAULT now())");
  const done = new Set((await c.query("SELECT nom FROM schema_migrations")).rows.map((r) => r.nom));
  for (const f of files) {
    if (done.has(f)) continue;
    await c.query("BEGIN");
    try {
      await c.query(readFileSync(join(root, f), "utf8"));
      await c.query("INSERT INTO schema_migrations (nom) VALUES ($1)", [f]);
      await c.query("COMMIT");
      console.log("migration appliquée :", f);
    } catch (e) { await c.query("ROLLBACK"); throw new Error(`${f} : ${e.message}`); }
  }
  console.log("base à jour");
} finally {
  await c.query("SELECT pg_advisory_unlock(727001)").catch(() => {});
  c.release(); await pool.end();
}
