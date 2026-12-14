// Accès PostgreSQL (pilote `pg`, pool de connexions). Seul fichier qui connaît le pilote.
import pg from "pg";

let pool;
export const getPool = () =>
  (pool ||= new pg.Pool({
    connectionString: globalThis.process?.env?.DATABASE_URL,
    max: Number(globalThis.process?.env?.PG_POOL_MAX || 10),
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
  }));

/** Exécute une requête paramétrée et renvoie les lignes. */
export const query = async (text, params = []) => (await getPool().query(text, params)).rows;
