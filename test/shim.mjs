// Remplace le pilote `pg` par PGlite (Postgres en WASM) pour les tests
import { PGlite } from "@electric-sql/pglite";
import fs from "node:fs";
const db = new PGlite();
const load = (f) => db.exec(fs.readFileSync(new URL("../" + f, import.meta.url), "utf8"));
await load("schema.sql");
for (const v of [2, 3, 4, 5, 6, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23]) await load(`migration-v${v}.sql`); // v7 (données de référence) volontairement exclue
globalThis.__testDb = db; // accès direct pour les tests (ajuster des dates)
class Pool { async query(t, p) { return await db.query(t, p); } }
export default { Pool };
