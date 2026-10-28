import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'fs';
import { join } from 'path';

// Wrap node:sqlite DatabaseSync in a D1-compatible async interface
function createD1FromSQLite(db) {
  function prepare(sql) {
    const stmt = {
      _stmt: db.prepare(sql),
      _bindings: [],
      bind(...args) {
        this._bindings = args;
        return this;
      },
      first() {
        try {
          const row = this._stmt.get(...this._bindings);
          return Promise.resolve(row ?? null);
        } catch (e) {
          return Promise.reject(e);
        }
      },
      all() {
        try {
          const results = this._stmt.all(...this._bindings);
          return Promise.resolve({ results, meta: {} });
        } catch (e) {
          return Promise.reject(e);
        }
      },
      run() {
        try {
          this._stmt.run(...this._bindings);
          return Promise.resolve({ meta: {} });
        } catch (e) {
          return Promise.reject(e);
        }
      },
      raw() {
        try {
          const rows = this._stmt.all(...this._bindings);
          return Promise.resolve(rows.map((r) => Object.values(r)));
        } catch (e) {
          return Promise.reject(e);
        }
      },
    };
    return stmt;
  }

  return {
    prepare,
    // Mirrors real D1 batch(): single transaction, all-or-nothing.
    batch(statements) {
      return (async () => {
        try {
          db.exec('BEGIN');
          for (const s of statements) {
            await s.run();
          }
          db.exec('COMMIT');
          return statements.map(() => ({ meta: {} }));
        } catch (e) {
          try {
            db.exec('ROLLBACK');
          } catch (_) {
            // ignore rollback failure; original error is what matters
          }
          throw e;
        }
      })();
    },
    exec(sql) {
      try {
        db.exec(sql);
        return Promise.resolve();
      } catch (e) {
        return Promise.reject(e);
      }
    },
    _db: db,
  };
}

export async function setupTestDB(migrationFiles = [], migrationsDir = 'migrations') {
  const db = new DatabaseSync(':memory:');

  for (const file of migrationFiles) {
    // 兼容两种写法：'001_init.sql'（拼 migrationsDir）与
    // 'migrations-analytics/001_init.sql'（含目录，直接相对 cwd 解析）
    const filePath = (file.includes('/') || file.includes('\\'))
      ? join(process.cwd(), file)
      : join(process.cwd(), migrationsDir, file);
    const sql = readFileSync(filePath, 'utf-8');
    db.exec(sql);
  }

  return createD1FromSQLite(db);
}
