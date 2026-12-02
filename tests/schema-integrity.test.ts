import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

test('startup initDatabase leaves zero legacy schema/FK references and passes PRAGMA foreign_key_check', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'khaothi-schema-test-'));
  process.env.KHAOTHI_DATA_DIR = tmpDir;

  try {
    const { db, initDatabase } = await import('../server/db.ts');
    initDatabase();

    const assertCleanSchema = (context: string) => {
      const legacyMasterRows = db
        .prepare(
          `SELECT type, name, tbl_name, sql
           FROM sqlite_master
           WHERE name NOT LIKE 'sqlite_%'
             AND (lower(COALESCE(sql, '')) LIKE '%legacy%' OR lower(name) LIKE '%legacy%')`
        )
        .all();
      assert.equal(legacyMasterRows.length, 0, `${context}: sqlite_master must not contain legacy objects/SQL`);

      const tables = db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
        .all() as Array<{ name: string }>;
      for (const tbl of tables) {
        const safeIdent = `"${tbl.name.replace(/"/g, '""')}"`;
        const fks = db.prepare(`PRAGMA foreign_key_list(${safeIdent})`).all() as Array<{ table: string }>;
        for (const fk of fks) {
          assert.ok(
            !/legacy/i.test(fk.table),
            `${context}: table ${tbl.name} has foreign key pointing to ${fk.table}`
          );
        }
      }

      const fkViolations = db.prepare('PRAGMA foreign_key_check').all();
      assert.equal(fkViolations.length, 0, `${context}: PRAGMA foreign_key_check must be empty`);
    };

    assertCleanSchema('fresh startup');

    // Simulate legacy_alter_table=OFF corruption (`exam_questions_legacy` & `legacy_exam_questions`)
    db.pragma('foreign_keys = OFF');
    db.exec(`
      INSERT INTO users (id, username, password_hash, full_name, role, status)
      VALUES (1, 'tester', 'h', 'Tester', 'teacher', 'active');
      INSERT INTO subjects (id, name) VALUES (1, 'Toán');
      INSERT INTO exams (id, title, subject_id, created_by) VALUES (1, 'Đề kiểm tra', 1, 1);
      INSERT INTO exam_questions (id, exam_id, content) VALUES (10, 1, '1 + 1 = ?');

      CREATE TABLE exam_question_options_corrupt (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        exam_question_id INTEGER NOT NULL REFERENCES "exam_questions_legacy"(id) ON DELETE CASCADE,
        content TEXT NOT NULL,
        is_correct INTEGER NOT NULL DEFAULT 0 CHECK(is_correct IN (0, 1)),
        order_index INTEGER NOT NULL DEFAULT 0
      );
      INSERT INTO exam_question_options_corrupt (id, exam_question_id, content, is_correct, order_index)
      VALUES (100, 10, '2', 1, 0);
      DROP TABLE exam_question_options;
      ALTER TABLE exam_question_options_corrupt RENAME TO exam_question_options;

      CREATE TABLE attempt_issue_extra_corrupt (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        eq_id INTEGER NOT NULL REFERENCES "legacy_exam_questions"(id) ON DELETE CASCADE
      );
      CREATE TABLE exam_questions_legacy (id INTEGER PRIMARY KEY);
    `);
    db.pragma('foreign_keys = ON');

    // Re-running startup migration must auto-repair and keep existing data intact
    initDatabase();
    assertCleanSchema('after legacy FK repair');

    const preservedOption = db
      .prepare('SELECT id, exam_question_id, content, is_correct FROM exam_question_options WHERE id = 100')
      .get() as { id: number; exam_question_id: number; content: string; is_correct: number } | undefined;
    assert.deepEqual(preservedOption, {
      id: 100,
      exam_question_id: 10,
      content: '2',
      is_correct: 1,
    });

    // Idempotent second run
    initDatabase();
    assertCleanSchema('idempotent second startup');

    db.close();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
