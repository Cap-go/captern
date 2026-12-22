import { Database, type SQLQueryBindings } from "bun:sqlite";
import { readdirSync, readFileSync } from "node:fs";

export function testDatabase() {
  const sql = new Database(":memory:");
  const dir = import.meta.dir + "/../migrations/";
  const migrations = readdirSync(dir)
    .filter((file) => file.endsWith(".sql"))
    .sort();
  for (const file of migrations) sql.exec(readFileSync(dir + file, "utf8"));
  return sql;
}

export function asD1(sql: Database) {
  function prepare(query: string, args: SQLQueryBindings[] = []) {
    const run = () => {
      const results = sql.query(query).all(...args);
      const changes = sql.query("SELECT changes()").values()[0][0];
      return { results, success: true, meta: { changes } };
    };
    return {
      bind: (...values: SQLQueryBindings[]) => prepare(query, values),
      first: (field?: string) => {
        const row = sql.query(query).get(...args) as Record<string, unknown> | null;
        return field ? (row?.[field] ?? null) : row;
      },
      run,
      all: run,
    };
  }
  return {
    prepare,
    batch: sql.transaction((items: ReturnType<typeof prepare>[]) => items.map((item) => item.run())),
  } as unknown as D1Database;
}
