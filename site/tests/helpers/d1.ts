/**
 * D1 מדומה לבדיקות: SQLite בזיכרון (node:sqlite) עם המיגרציות האמיתיות מ-migrations/.
 * מממש רק את מה שהקוד משתמש בו: prepare/bind/first/all/run ו-batch (בטרנזקציה, כמו ב-D1).
 */
import { DatabaseSync } from "node:sqlite";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const migrationsDir = join(import.meta.dirname, "..", "..", "migrations");

class Stmt {
  constructor(
    private db: DatabaseSync,
    private sql: string,
    private params: unknown[] = [],
  ) {}
  bind(...params: unknown[]) {
    return new Stmt(this.db, this.sql, params);
  }
  private args() {
    // D1 משתמש ב-?1, ?2; node:sqlite מקבל אותם כפרמטרים לפי מיקום.
    return this.params.map((p) => (p === undefined ? null : typeof p === "boolean" ? Number(p) : p)) as never[];
  }
  async first<T>(): Promise<T | null> {
    const row = this.db.prepare(this.sql).get(...this.args());
    return (row as T) ?? null;
  }
  async all<T>(): Promise<{ results: T[]; success: true; meta: object }> {
    return { results: this.db.prepare(this.sql).all(...this.args()) as T[], success: true, meta: {} };
  }
  async run() {
    const r = this.db.prepare(this.sql).run(...this.args());
    return { success: true, results: [], meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } };
  }
  runSync() {
    return this.db.prepare(this.sql).run(...this.args());
  }
}

export function createTestD1(): { d1: D1Database; raw: DatabaseSync } {
  const raw = new DatabaseSync(":memory:");
  raw.exec("PRAGMA foreign_keys = ON;");
  for (const f of readdirSync(migrationsDir).filter((f) => f.endsWith(".sql")).sort()) {
    raw.exec(readFileSync(join(migrationsDir, f), "utf-8"));
  }
  const d1 = {
    prepare: (sql: string) => new Stmt(raw, sql),
    async batch(stmts: Stmt[]) {
      raw.exec("BEGIN");
      try {
        const out = stmts.map((s) => s.runSync());
        raw.exec("COMMIT");
        return out.map((r) => ({ success: true, results: [], meta: { changes: Number(r.changes) } }));
      } catch (e) {
        raw.exec("ROLLBACK");
        throw e;
      }
    },
    async exec(sql: string) {
      raw.exec(sql);
      return { count: 1, duration: 0 };
    },
  };
  return { d1: d1 as unknown as D1Database, raw };
}
