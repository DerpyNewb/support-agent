// The four D1 calls the project uses, over Node's own SQLite, for tests and evals.
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';

export function openDb(path = ':memory:') {
  const db = new DatabaseSync(path);
  db.exec(readFileSync(new URL('../schema.sql', import.meta.url), 'utf8'));
  return { prepare: sql => ({ bind: (...values) => ({
    first: async () => db.prepare(sql).get(...values) ?? null,
    all: async () => ({ results: db.prepare(sql).all(...values) }),
    run: async () => ({ meta: { changes: Number(db.prepare(sql).run(...values).changes) } }),
  }) }) };
}
