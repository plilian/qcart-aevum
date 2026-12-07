import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Minimal database abstraction over PostgreSQL.
 * - Production / Docker: `pg` against a real PostgreSQL server (DATABASE_URL).
 * - Zero-setup local runs and tests: PGlite (PostgreSQL compiled to WASM), persisted on disk or in memory.
 * Both speak the same SQL dialect; int8 / numeric columns are returned as strings and converted with BigInt().
 */
export interface Queryable {
  query<T = any>(sql: string, params?: unknown[]): Promise<T[]>;
  one<T = any>(sql: string, params?: unknown[]): Promise<T | undefined>;
}

export interface Db extends Queryable {
  tx<T>(fn: (q: Queryable) => Promise<T>): Promise<T>;
  exec(sql: string): Promise<void>;
  close(): Promise<void>;
  kind: 'postgres' | 'pglite';
}

const here = path.dirname(fileURLToPath(import.meta.url));

function schemaSql(): string {
  const candidates = [path.join(here, 'schema.sql'), path.join(here, '../../src/db/schema.sql')];
  for (const c of candidates) if (fs.existsSync(c)) return fs.readFileSync(c, 'utf8');
  throw new Error('schema.sql not found');
}

async function createPg(url: string): Promise<Db> {
  const pg = await import('pg');
  const { Pool, types } = pg.default;
  types.setTypeParser(20, (v: string) => v); // int8 -> string
  types.setTypeParser(1700, (v: string) => v); // numeric -> string
  const pool = new Pool({ connectionString: url, max: 10 });
  const wrap = (client: { query: (s: string, p?: unknown[]) => Promise<{ rows: any[] }> }): Queryable => ({
    async query(sql, params) {
      return (await client.query(sql, params as any[])).rows;
    },
    async one(sql, params) {
      return (await client.query(sql, params as any[])).rows[0];
    },
  });
  const base = wrap(pool);
  return {
    kind: 'postgres',
    ...base,
    async tx(fn) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const out = await fn(wrap(client));
        await client.query('COMMIT');
        return out;
      } catch (e) {
        await client.query('ROLLBACK').catch(() => {});
        throw e;
      } finally {
        client.release();
      }
    },
    async exec(sql) {
      await pool.query(sql);
    },
    async close() {
      await pool.end();
    },
  };
}

async function createPglite(dir: string | null): Promise<Db> {
  const { PGlite } = await import('@electric-sql/pglite');
  if (dir) fs.mkdirSync(dir, { recursive: true });
  const parsers = { 20: (v: string) => v, 1700: (v: string) => v } as any;
  const db = dir ? new PGlite(dir, { parsers }) : new PGlite({ parsers });
  await db.waitReady;
  // PGlite is a single connection with its own internal query/transaction mutex. Never call the outer Db from
  // inside a tx callback (use the callback's `q`), otherwise the call waits for the transaction that awaits it.
  const wrap = (c: { query: (s: string, p?: unknown[]) => Promise<{ rows: any[] }> }): Queryable => ({
    async query(sql, params) {
      return (await c.query(sql, params as any[])).rows;
    },
    async one(sql, params) {
      return (await c.query(sql, params as any[])).rows[0];
    },
  });
  const base = wrap(db);
  return {
    kind: 'pglite',
    ...base,
    tx<T>(fn: (q: Queryable) => Promise<T>): Promise<T> {
      return db.transaction((t) => fn(wrap(t))) as Promise<T>;
    },
    async exec(sql) {
      await db.exec(sql);
    },
    async close() {
      await db.close();
    },
  };
}

export async function createDb(opts: { databaseUrl?: string; pgliteDir?: string | null }): Promise<Db> {
  const db = opts.databaseUrl ? await createPg(opts.databaseUrl) : await createPglite(opts.pgliteDir ?? null);
  await db.exec(schemaSql());
  return db;
}
