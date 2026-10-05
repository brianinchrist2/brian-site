import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import { setupTestDB } from '../helpers/setup-db.js';

const MIGRATIONS = ['001_init.sql', '015-courseware-notes.sql', '017-courseware-notes-fingerprint.sql'];
const SQL_017 = readFileSync(join(process.cwd(), 'migrations', '017-courseware-notes-fingerprint.sql'), 'utf-8');
const INSERT_USER = "INSERT INTO users (id, email, nickname, password_hash, salt, roles) VALUES ('u1','a@b.c','A','h','s','[\"student\"]')";

describe('migration 017-courseware-notes-fingerprint.sql', () => {
  it('adds a nullable TEXT question_fingerprint column without a default', async () => {
    const db = await setupTestDB(MIGRATIONS);
    const col = (await db.prepare('PRAGMA table_info(courseware_notes)').all()).results
      .find((c) => c.name === 'question_fingerprint');
    expect(col).toBeDefined();
    expect(col.type).toBe('TEXT');
    expect(col.notnull).toBe(0);
    expect(col.dflt_value).toBeNull();
  });

  it('keeps notes written before the migration intact, with a NULL fingerprint', async () => {
    const db = await setupTestDB(['001_init.sql', '015-courseware-notes.sql']);
    await db.prepare(INSERT_USER).run();
    await db.prepare("INSERT INTO courseware_notes (id, user_id, book_id, chapter_id, question_type, question_index, content, updated_at) VALUES ('n1','u1','lg','introduction','guided',0,'old answer','2026-10-01T00:00:00.000Z')").run();
    await db.exec(SQL_017);
    const row = await db.prepare("SELECT content, updated_at, question_fingerprint FROM courseware_notes WHERE id='n1'").first();
    expect(row).toEqual({ content: 'old answer', updated_at: '2026-10-01T00:00:00.000Z', question_fingerprint: null });
  });

  it('keeps the composite UNIQUE upsert key working with the new column', async () => {
    const db = await setupTestDB(MIGRATIONS);
    await db.prepare(INSERT_USER).run();
    const upsert = (id, content, fp) => db.prepare(
      `INSERT INTO courseware_notes (id, user_id, book_id, chapter_id, question_type, question_index, content, question_fingerprint)
       VALUES (?,?,?,?,?,?,?,?)
       ON CONFLICT(user_id, book_id, chapter_id, question_type, question_index)
       DO UPDATE SET content = excluded.content, question_fingerprint = excluded.question_fingerprint`
    ).bind(id, 'u1', 'lg', 'introduction', 'guided', 0, content, fp).run();
    await upsert('n1', 'v1', 'abc');
    await upsert('n2', 'v2', 'def');
    const rows = (await db.prepare('SELECT content, question_fingerprint FROM courseware_notes').all()).results;
    expect(rows).toEqual([{ content: 'v2', question_fingerprint: 'def' }]);
  });

  it('is not re-runnable (SQLite ADD COLUMN has no IF NOT EXISTS) and a re-run changes nothing', async () => {
    const db = await setupTestDB(MIGRATIONS);
    await db.prepare(INSERT_USER).run();
    await db.prepare("INSERT INTO courseware_notes (id, user_id, book_id, chapter_id, question_type, question_index, content, question_fingerprint) VALUES ('n1','u1','lg','introduction','guided',0,'x','fp1')").run();
    await expect(db.exec(SQL_017)).rejects.toThrow(/duplicate column name/);
    const row = await db.prepare("SELECT content, question_fingerprint FROM courseware_notes WHERE id='n1'").first();
    expect(row).toEqual({ content: 'x', question_fingerprint: 'fp1' });
  });
});
