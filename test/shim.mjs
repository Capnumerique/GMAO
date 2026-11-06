// Remplace le pilote Neon par PGlite (Postgres en WASM) pour les tests
import { PGlite } from "@electric-sql/pglite";
import fs from "node:fs";
const db = new PGlite();
await db.exec(fs.readFileSync(new URL("../schema.sql", import.meta.url), "utf8"));
await db.exec(fs.readFileSync(new URL("../migration-v2.sql", import.meta.url), "utf8"));
await db.exec(fs.readFileSync(new URL("../migration-v3.sql", import.meta.url), "utf8"));
await db.exec(fs.readFileSync(new URL("../migration-v4.sql", import.meta.url), "utf8"));
await db.exec(fs.readFileSync(new URL("../migration-v5.sql", import.meta.url), "utf8"));
await db.exec(fs.readFileSync(new URL("../migration-v6.sql", import.meta.url), "utf8"));
await db.exec(fs.readFileSync(new URL("../migration-v8.sql", import.meta.url), "utf8"));
await db.exec(fs.readFileSync(new URL("../migration-v9.sql", import.meta.url), "utf8"));
await db.exec(fs.readFileSync(new URL("../migration-v10.sql", import.meta.url), "utf8"));
await db.exec(fs.readFileSync(new URL("../migration-v11.sql", import.meta.url), "utf8"));
await db.exec(fs.readFileSync(new URL("../migration-v12.sql", import.meta.url), "utf8"));
export const neon = () => ({ query: async (t, p) => (await db.query(t, p)).rows });
