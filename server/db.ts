import 'dotenv/config';
import Database from 'better-sqlite3';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { stripLeakedSectionHeaderFromText } from '../shared/questionParser.ts';

const rawDbPath = (process.env.DB_PATH || '').trim();
const rawDataDir = (process.env.KHAOTHI_DATA_DIR || '').trim();

export const DB_PATH = rawDbPath
  ? path.resolve(rawDbPath)
  : path.resolve(rawDataDir || path.resolve(process.cwd(), 'data'), 'exam_system.db');
export const DATA_DIR = rawDataDir ? path.resolve(rawDataDir) : path.dirname(DB_PATH);
export const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');
export const BACKUPS_DIR = path.join(DATA_DIR, 'backups');

const dbParentDir = path.dirname(DB_PATH);
if (!fs.existsSync(dbParentDir)) {
  fs.mkdirSync(dbParentDir, { recursive: true });
}
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}
if (!fs.existsSync(UPLOADS_DIR)) {
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
}
if (!fs.existsSync(BACKUPS_DIR)) {
  fs.mkdirSync(BACKUPS_DIR, { recursive: true });
}

export let db = new Database(DB_PATH);

db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

export function initDatabase(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      full_name TEXT NOT NULL,
      email TEXT NOT NULL DEFAULT '',
      phone TEXT NOT NULL DEFAULT '',
      avatar_url TEXT NOT NULL DEFAULT '',
      birth_date TEXT NOT NULL DEFAULT '',
      bio TEXT NOT NULL DEFAULT '',
      unit TEXT NOT NULL DEFAULT '',
      preferences_json TEXT NOT NULL DEFAULT '{}',
      role TEXT NOT NULL CHECK(role IN ('admin', 'teacher', 'student')),
      status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active', 'pending', 'rejected')),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS subjects (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      description TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS subject_teachers (
      subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
      teacher_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      assigned_at TEXT NOT NULL DEFAULT (datetime('now')),
      assigned_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      PRIMARY KEY (subject_id, teacher_id)
    );

    CREATE TABLE IF NOT EXISTS classes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      code TEXT NOT NULL UNIQUE,
      subject_id INTEGER REFERENCES subjects(id) ON DELETE SET NULL,
      description TEXT NOT NULL DEFAULT '',
      is_archived INTEGER NOT NULL DEFAULT 0,
      require_approval INTEGER NOT NULL DEFAULT 0,
      teacher_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS class_members (
      class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      status TEXT NOT NULL DEFAULT 'approved' CHECK(status IN ('approved', 'pending')),
      joined_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (class_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS class_posts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
      author_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      post_type TEXT NOT NULL DEFAULT 'announcement' CHECK(post_type IN ('announcement', 'exam_notice', 'assignment_notice')),
      content TEXT NOT NULL,
      link_url TEXT NOT NULL DEFAULT '',
      attachment_name TEXT NOT NULL DEFAULT '',
      attachment_stored TEXT NOT NULL DEFAULT '',
      attachment_mime TEXT NOT NULL DEFAULT '',
      attachment_ext TEXT NOT NULL DEFAULT '',
      attachment_size INTEGER NOT NULL DEFAULT 0,
      is_pinned INTEGER NOT NULL DEFAULT 0,
      ref_id INTEGER,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS class_post_comments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      post_id INTEGER NOT NULL REFERENCES class_posts(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      content TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS class_assignments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      attachment_name TEXT NOT NULL DEFAULT '',
      attachment_stored TEXT NOT NULL DEFAULT '',
      attachment_mime TEXT NOT NULL DEFAULT '',
      attachment_ext TEXT NOT NULL DEFAULT '',
      attachment_size INTEGER NOT NULL DEFAULT 0,
      due_at TEXT NOT NULL DEFAULT '',
      max_score REAL NOT NULL DEFAULT 10,
      created_by INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS assignment_submissions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      assignment_id INTEGER NOT NULL REFERENCES class_assignments(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      text_content TEXT NOT NULL DEFAULT '',
      file_name TEXT NOT NULL DEFAULT '',
      file_stored TEXT NOT NULL DEFAULT '',
      file_mime TEXT NOT NULL DEFAULT '',
      file_ext TEXT NOT NULL DEFAULT '',
      file_size INTEGER NOT NULL DEFAULT 0,
      submitted_at TEXT NOT NULL DEFAULT (datetime('now')),
      is_late INTEGER NOT NULL DEFAULT 0,
      score REAL,
      feedback TEXT NOT NULL DEFAULT '',
      graded_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      graded_at TEXT,
      UNIQUE(assignment_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS exams (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
      description TEXT NOT NULL DEFAULT '',
      duration_min INTEGER NOT NULL DEFAULT 30,
      start_at TEXT NOT NULL DEFAULT '',
      end_at TEXT NOT NULL DEFAULT '',
      shuffle_questions INTEGER NOT NULL DEFAULT 1,
      shuffle_options INTEGER NOT NULL DEFAULT 1,
      max_attempts INTEGER NOT NULL DEFAULT 1,
      allow_review INTEGER NOT NULL DEFAULT 1,
      show_score_after_submit INTEGER NOT NULL DEFAULT 1,
      require_fullscreen INTEGER NOT NULL DEFAULT 1,
      block_copy_context INTEGER NOT NULL DEFAULT 1,
      block_tab_key INTEGER NOT NULL DEFAULT 1,
      max_violations INTEGER NOT NULL DEFAULT 3,
      violation_action TEXT NOT NULL DEFAULT 'flag' CHECK(violation_action IN ('warn', 'flag', 'auto_submit')),
      pass_score REAL,
      password_hash TEXT NOT NULL DEFAULT '',
      review_mode TEXT NOT NULL DEFAULT 'after_submit' CHECK(review_mode IN ('never', 'after_submit', 'after_close')),
      score_mode TEXT NOT NULL DEFAULT 'highest' CHECK(score_mode IN ('highest', 'latest', 'average')),
      is_public INTEGER NOT NULL DEFAULT 0,
      is_published INTEGER NOT NULL DEFAULT 1,
      created_by INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS exam_questions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      exam_id INTEGER NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
      topic TEXT NOT NULL DEFAULT 'Chung',
      content TEXT NOT NULL,
      image_url TEXT NOT NULL DEFAULT '',
      explanation TEXT NOT NULL DEFAULT '',
      difficulty TEXT NOT NULL DEFAULT 'medium' CHECK(difficulty IN ('easy', 'medium', 'hard')),
      question_type TEXT NOT NULL DEFAULT 'single_choice',
      answer_config_json TEXT NOT NULL DEFAULT '{}',
      points REAL NOT NULL DEFAULT 1.0,
      order_index INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS exam_question_options (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      exam_question_id INTEGER NOT NULL REFERENCES exam_questions(id) ON DELETE CASCADE,
      content TEXT NOT NULL,
      is_correct INTEGER NOT NULL DEFAULT 0 CHECK(is_correct IN (0, 1)),
      order_index INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS exam_classes (
      exam_id INTEGER NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
      class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
      open_at TEXT NOT NULL DEFAULT '',
      close_at TEXT NOT NULL DEFAULT '',
      max_attempts_override INTEGER,
      target_user_ids_json TEXT NOT NULL DEFAULT '[]',
      assigned_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (exam_id, class_id)
    );

    CREATE TABLE IF NOT EXISTS attempts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      exam_id INTEGER NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      started_at TEXT NOT NULL,
      deadline_at TEXT NOT NULL,
      submitted_at TEXT,
      score REAL,
      max_score REAL NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'in_progress' CHECK(status IN ('in_progress', 'submitted', 'expired')),
      question_order_json TEXT NOT NULL DEFAULT '[]',
      question_snapshots_json TEXT NOT NULL DEFAULT '[]',
      violation_count INTEGER NOT NULL DEFAULT 0,
      is_flagged INTEGER NOT NULL DEFAULT 0,
      raw_score REAL,
      penalty_points REAL NOT NULL DEFAULT 0,
      final_score_10 REAL,
      penalty_waived INTEGER NOT NULL DEFAULT 0,
      admin_adjusted INTEGER NOT NULL DEFAULT 0,
      penalty_rule_applied INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS attempt_answers (
      attempt_id INTEGER NOT NULL REFERENCES attempts(id) ON DELETE CASCADE,
      question_id INTEGER NOT NULL,
      option_id INTEGER,
      selected_option_ids_json TEXT NOT NULL DEFAULT '[]',
      answer_text TEXT NOT NULL DEFAULT '',
      manual_score REAL,
      time_spent_sec INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (attempt_id, question_id)
    );

    CREATE TABLE IF NOT EXISTS question_issue_reports (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      attempt_id INTEGER NOT NULL REFERENCES attempts(id) ON DELETE CASCADE,
      exam_id INTEGER NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
      question_id INTEGER NOT NULL,
      student_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      issue_type TEXT NOT NULL DEFAULT 'other' CHECK(issue_type IN ('wrong_answer', 'unclear_content', 'typo', 'missing_image', 'other')),
      note TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'reviewing', 'resolved', 'dismissed')),
      teacher_note TEXT NOT NULL DEFAULT '',
      resolved_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      resolved_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_question_issue_reports_exam ON question_issue_reports(exam_id, status, created_at);
    CREATE INDEX IF NOT EXISTS idx_question_issue_reports_attempt ON question_issue_reports(attempt_id, question_id);

    CREATE TABLE IF NOT EXISTS regrade_requests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      attempt_id INTEGER NOT NULL REFERENCES attempts(id) ON DELETE CASCADE,
      exam_id INTEGER NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
      student_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      note TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'reviewing', 'approved', 'rejected')),
      teacher_note TEXT NOT NULL DEFAULT '',
      resolved_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      resolved_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_regrade_requests_exam ON regrade_requests(exam_id, status, created_at);
    CREATE INDEX IF NOT EXISTS idx_regrade_requests_attempt ON regrade_requests(attempt_id);

    CREATE TABLE IF NOT EXISTS behavior_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      attempt_id INTEGER NOT NULL REFERENCES attempts(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      exam_id INTEGER NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
      event_type TEXT NOT NULL,
      details TEXT NOT NULL DEFAULT '',
      duration_sec INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      created_at_ms INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS system_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS attempt_audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      attempt_id INTEGER NOT NULL,
      exam_id INTEGER NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
      student_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      admin_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      action TEXT NOT NULL CHECK(action IN ('adjust_score', 'waive_penalty', 'restore_penalty', 'regrade', 'grade_essay', 'delete_attempt')),
      old_score_10 REAL,
      new_score_10 REAL,
      old_raw_score REAL,
      new_raw_score REAL,
      reason TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS materials (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      folder TEXT NOT NULL DEFAULT 'Chung',
      link_url TEXT NOT NULL DEFAULT '',
      subject_id INTEGER REFERENCES subjects(id) ON DELETE SET NULL,
      class_id INTEGER REFERENCES classes(id) ON DELETE SET NULL,
      original_name TEXT NOT NULL,
      stored_name TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      file_ext TEXT NOT NULL,
      file_size INTEGER NOT NULL,
      uploaded_by INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS resource_shares (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      resource_type TEXT NOT NULL CHECK(resource_type IN ('exam', 'class', 'material')),
      resource_id INTEGER NOT NULL,
      owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      target_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      permission TEXT NOT NULL CHECK(permission IN ('view', 'edit')),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(resource_type, resource_id, target_user_id)
    );

    CREATE TABLE IF NOT EXISTS password_reset_requests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      username TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'issued', 'completed', 'rejected')),
      reset_code_hash TEXT NOT NULL DEFAULT '',
      expires_at TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS share_activity_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      resource_type TEXT NOT NULL CHECK(resource_type IN ('exam', 'class', 'material')),
      resource_id INTEGER NOT NULL,
      owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      actor_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      actor_name TEXT NOT NULL,
      action TEXT NOT NULL CHECK(action IN ('left_share', 'undid_leave')),
      message TEXT NOT NULL,
      previous_permission TEXT NOT NULL DEFAULT 'view' CHECK(previous_permission IN ('view', 'edit')),
      undo_token_hash TEXT NOT NULL DEFAULT '',
      undo_expires_at TEXT NOT NULL DEFAULT '',
      undone INTEGER NOT NULL DEFAULT 0 CHECK(undone IN (0, 1)),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS support_requests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      subject TEXT NOT NULL DEFAULT '',
      message TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open', 'resolved')),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS support_tickets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      subject TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open', 'answered', 'closed')),
      priority TEXT NOT NULL DEFAULT 'normal' CHECK(priority IN ('low', 'normal', 'high')),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      last_message_at TEXT NOT NULL DEFAULT (datetime('now')),
      unread_for_admin INTEGER NOT NULL DEFAULT 1 CHECK(unread_for_admin IN (0, 1)),
      unread_for_user INTEGER NOT NULL DEFAULT 0 CHECK(unread_for_user IN (0, 1))
    );

    CREATE TABLE IF NOT EXISTS support_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ticket_id INTEGER NOT NULL REFERENCES support_tickets(id) ON DELETE CASCADE,
      sender_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      sender_role TEXT NOT NULL CHECK(sender_role IN ('user', 'admin')),
      content TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS security_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      action TEXT NOT NULL,
      detail TEXT NOT NULL DEFAULT '',
      ip_masked TEXT NOT NULL DEFAULT '192.168.1.***',
      device_info TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS activity_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      actor_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      actor_username TEXT NOT NULL DEFAULT '',
      actor_name TEXT NOT NULL DEFAULT '',
      actor_role TEXT NOT NULL DEFAULT '',
      category TEXT NOT NULL DEFAULT 'system',
      action TEXT NOT NULL,
      target_type TEXT NOT NULL DEFAULT '',
      target_id TEXT NOT NULL DEFAULT '',
      target_label TEXT NOT NULL DEFAULT '',
      details TEXT NOT NULL DEFAULT '',
      ip_address TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      type TEXT NOT NULL,
      title TEXT NOT NULL,
      body TEXT NOT NULL DEFAULT '',
      link TEXT NOT NULL DEFAULT '',
      exam_id INTEGER REFERENCES exams(id) ON DELETE CASCADE,
      class_id INTEGER REFERENCES classes(id) ON DELETE CASCADE,
      metadata_json TEXT NOT NULL DEFAULT '{}',
      is_read INTEGER NOT NULL DEFAULT 0 CHECK(is_read IN (0, 1)),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_notifications_user_read_created ON notifications(user_id, is_read, id DESC);
    CREATE INDEX IF NOT EXISTS idx_notifications_user_created ON notifications(user_id, created_at DESC, id DESC);
    CREATE INDEX IF NOT EXISTS idx_subject_teachers_teacher ON subject_teachers(teacher_id);
    CREATE INDEX IF NOT EXISTS idx_activity_logs_created ON activity_logs(created_at DESC, id DESC);
    CREATE INDEX IF NOT EXISTS idx_activity_logs_category ON activity_logs(category, id DESC);
    CREATE INDEX IF NOT EXISTS idx_exams_owner ON exams(created_by);
    CREATE INDEX IF NOT EXISTS idx_classes_teacher ON classes(teacher_id);
    CREATE INDEX IF NOT EXISTS idx_materials_owner ON materials(uploaded_by);
    CREATE INDEX IF NOT EXISTS idx_attempts_exam_user ON attempts(exam_id, user_id);
    CREATE INDEX IF NOT EXISTS idx_behavior_attempt ON behavior_logs(attempt_id);
    CREATE INDEX IF NOT EXISTS idx_materials_class ON materials(class_id);
    CREATE INDEX IF NOT EXISTS idx_class_posts_class ON class_posts(class_id);
    CREATE INDEX IF NOT EXISTS idx_class_comments_post ON class_post_comments(post_id);
    CREATE INDEX IF NOT EXISTS idx_class_assignments_class ON class_assignments(class_id);
    CREATE INDEX IF NOT EXISTS idx_submissions_assignment ON assignment_submissions(assignment_id);
    CREATE INDEX IF NOT EXISTS idx_resource_shares_resource ON resource_shares(resource_type, resource_id);
    CREATE INDEX IF NOT EXISTS idx_resource_shares_target ON resource_shares(target_user_id, resource_type);
    CREATE INDEX IF NOT EXISTS idx_share_activity_resource ON share_activity_logs(resource_type, resource_id, id);
    CREATE INDEX IF NOT EXISTS idx_password_reset_user ON password_reset_requests(user_id, status);
    CREATE INDEX IF NOT EXISTS idx_security_logs_user ON security_logs(user_id, id);
    CREATE INDEX IF NOT EXISTS idx_support_tickets_user ON support_tickets(user_id, last_message_at DESC);
    CREATE INDEX IF NOT EXISTS idx_support_tickets_admin ON support_tickets(status, unread_for_admin, last_message_at DESC);
    CREATE INDEX IF NOT EXISTS idx_support_messages_ticket ON support_messages(ticket_id, id ASC);
    CREATE INDEX IF NOT EXISTS idx_attempt_audit_attempt ON attempt_audit_logs(attempt_id, id DESC);
    CREATE INDEX IF NOT EXISTS idx_attempt_audit_exam ON attempt_audit_logs(exam_id, id DESC);
  `);

  migrateLegacyQuestionBankToExams();
  repairLegacySchemaReferences();

  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_exam_questions_exam ON exam_questions(exam_id, order_index, id);
    CREATE INDEX IF NOT EXISTS idx_exam_question_options_q ON exam_question_options(exam_question_id, order_index, id);
  `);

  const hadCannedRepliesTable = Boolean(
    db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'support_canned_replies'").get()
  );
  db.exec(`
    CREATE TABLE IF NOT EXISTS support_canned_replies (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      content TEXT NOT NULL,
      created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);
  if (!hadCannedRepliesTable) {
    const insertCanned = db.prepare('INSERT INTO support_canned_replies (title, content) VALUES (?, ?)');
    insertCanned.run(
      'Cảm ơn đã liên hệ',
      'Cảm ơn bạn đã liên hệ với Trung tâm Hỗ trợ NTPEXION. Bộ phận kỹ thuật đã tiếp nhận thông tin và đang kiểm tra chi tiết cho bạn.'
    );
    insertCanned.run(
      'Vấn đề đã được xử lý',
      'Vấn đề bạn phản ánh đã được xử lý xong. Vui lòng tải lại trang và kiểm tra lại giúp chúng tôi nhé.'
    );
    insertCanned.run(
      'Cần bổ sung thông tin',
      'Để hỗ trợ nhanh hơn, bạn vui lòng cung cấp thêm tên lớp/đề thi hoặc mô tả chi tiết thao tác trước khi gặp lỗi.'
    );
  }

  // One-time migration from legacy support_requests to support_tickets + support_messages
  const ticketCountRow = db.prepare('SELECT COUNT(*) as cnt FROM support_tickets').get() as { cnt: number };
  if (ticketCountRow.cnt === 0) {
    const legacyRequests = db
      .prepare('SELECT id, user_id, subject, message, status, created_at FROM support_requests ORDER BY id ASC')
      .all() as Array<{ id: number; user_id: number; subject: string; message: string; status: string; created_at: string }>;
    if (legacyRequests.length > 0) {
      const insertTicket = db.prepare(
        `INSERT INTO support_tickets (user_id, subject, status, priority, created_at, updated_at, last_message_at, unread_for_admin, unread_for_user)
         VALUES (?, ?, ?, 'normal', ?, ?, ?, ?, 0)`
      );
      const insertMsg = db.prepare(
        `INSERT INTO support_messages (ticket_id, sender_id, sender_role, content, created_at)
         VALUES (?, ?, 'user', ?, ?)`
      );
      db.transaction(() => {
        for (const r of legacyRequests) {
          const derivedSubject = (r.subject || '').trim() || r.message.trim().replace(/\s+/g, ' ').slice(0, 50);
          const mappedStatus = r.status === 'resolved' ? 'closed' : 'open';
          const unreadForAdmin = mappedStatus === 'open' ? 1 : 0;
          const info = insertTicket.run(
            r.user_id,
            derivedSubject,
            mappedStatus,
            r.created_at,
            r.created_at,
            r.created_at,
            unreadForAdmin
          );
          insertMsg.run(Number(info.lastInsertRowid), r.user_id, r.message, r.created_at);
        }
      })();
    }
  }

  const userCols = db.prepare('PRAGMA table_info(users)').all() as Array<{ name: string }>;
  if (!userCols.some((c) => c.name === 'status')) {
    db.exec("ALTER TABLE users ADD COLUMN status TEXT NOT NULL DEFAULT 'active'");
  }
  if (!userCols.some((c) => c.name === 'recovery_code_hash')) {
    db.exec("ALTER TABLE users ADD COLUMN recovery_code_hash TEXT NOT NULL DEFAULT ''");
  }
  if (!userCols.some((c) => c.name === 'email')) {
    db.exec("ALTER TABLE users ADD COLUMN email TEXT NOT NULL DEFAULT ''");
  }
  if (!userCols.some((c) => c.name === 'phone')) {
    db.exec("ALTER TABLE users ADD COLUMN phone TEXT NOT NULL DEFAULT ''");
  }
  if (!userCols.some((c) => c.name === 'avatar_url')) {
    db.exec("ALTER TABLE users ADD COLUMN avatar_url TEXT NOT NULL DEFAULT ''");
  }
  if (!userCols.some((c) => c.name === 'birth_date')) {
    db.exec("ALTER TABLE users ADD COLUMN birth_date TEXT NOT NULL DEFAULT ''");
  }
  if (!userCols.some((c) => c.name === 'bio')) {
    db.exec("ALTER TABLE users ADD COLUMN bio TEXT NOT NULL DEFAULT ''");
  }
  if (!userCols.some((c) => c.name === 'unit')) {
    db.exec("ALTER TABLE users ADD COLUMN unit TEXT NOT NULL DEFAULT ''");
  }
  if (!userCols.some((c) => c.name === 'preferences_json')) {
    db.exec("ALTER TABLE users ADD COLUMN preferences_json TEXT NOT NULL DEFAULT '{}'");
  }

  const classCols = db.prepare('PRAGMA table_info(classes)').all() as Array<{ name: string }>;
  if (!classCols.some((c) => c.name === 'subject_id')) {
    db.exec('ALTER TABLE classes ADD COLUMN subject_id INTEGER REFERENCES subjects(id) ON DELETE SET NULL');
  }
  if (!classCols.some((c) => c.name === 'description')) {
    db.exec("ALTER TABLE classes ADD COLUMN description TEXT NOT NULL DEFAULT ''");
  }
  if (!classCols.some((c) => c.name === 'is_archived')) {
    db.exec('ALTER TABLE classes ADD COLUMN is_archived INTEGER NOT NULL DEFAULT 0');
  }
  if (!classCols.some((c) => c.name === 'require_approval')) {
    db.exec('ALTER TABLE classes ADD COLUMN require_approval INTEGER NOT NULL DEFAULT 0');
  }

  const classMemberCols = db.prepare('PRAGMA table_info(class_members)').all() as Array<{ name: string }>;
  if (!classMemberCols.some((c) => c.name === 'status')) {
    db.exec("ALTER TABLE class_members ADD COLUMN status TEXT NOT NULL DEFAULT 'approved'");
  }

  const examClassCols = db.prepare('PRAGMA table_info(exam_classes)').all() as Array<{ name: string }>;
  if (!examClassCols.some((c) => c.name === 'open_at')) {
    db.exec("ALTER TABLE exam_classes ADD COLUMN open_at TEXT NOT NULL DEFAULT ''");
  }
  if (!examClassCols.some((c) => c.name === 'close_at')) {
    db.exec("ALTER TABLE exam_classes ADD COLUMN close_at TEXT NOT NULL DEFAULT ''");
  }
  if (!examClassCols.some((c) => c.name === 'max_attempts_override')) {
    db.exec('ALTER TABLE exam_classes ADD COLUMN max_attempts_override INTEGER');
  }
  if (!examClassCols.some((c) => c.name === 'target_user_ids_json')) {
    db.exec("ALTER TABLE exam_classes ADD COLUMN target_user_ids_json TEXT NOT NULL DEFAULT '[]'");
  }
  if (!examClassCols.some((c) => c.name === 'assigned_at')) {
    db.exec("ALTER TABLE exam_classes ADD COLUMN assigned_at TEXT NOT NULL DEFAULT ''");
  }

  const attemptAnswerCols = db.prepare('PRAGMA table_info(attempt_answers)').all() as Array<{ name: string }>;
  if (!attemptAnswerCols.some((c) => c.name === 'selected_option_ids_json')) {
    db.exec("ALTER TABLE attempt_answers ADD COLUMN selected_option_ids_json TEXT NOT NULL DEFAULT '[]'");
  }
  if (!attemptAnswerCols.some((c) => c.name === 'answer_text')) {
    db.exec("ALTER TABLE attempt_answers ADD COLUMN answer_text TEXT NOT NULL DEFAULT ''");
  }
  if (!attemptAnswerCols.some((c) => c.name === 'manual_score')) {
    db.exec('ALTER TABLE attempt_answers ADD COLUMN manual_score REAL');
  }
  if (!attemptAnswerCols.some((c) => c.name === 'time_spent_sec')) {
    db.exec('ALTER TABLE attempt_answers ADD COLUMN time_spent_sec INTEGER NOT NULL DEFAULT 0');
  }

  const materialCols = db.prepare('PRAGMA table_info(materials)').all() as Array<{ name: string }>;
  if (!materialCols.some((c) => c.name === 'folder')) {
    db.exec("ALTER TABLE materials ADD COLUMN folder TEXT NOT NULL DEFAULT 'Chung'");
  }
  if (!materialCols.some((c) => c.name === 'link_url')) {
    db.exec("ALTER TABLE materials ADD COLUMN link_url TEXT NOT NULL DEFAULT ''");
  }

  const notificationCols = db.prepare('PRAGMA table_info(notifications)').all() as Array<{ name: string }>;
  if (!notificationCols.some((c) => c.name === 'exam_id')) {
    db.exec('ALTER TABLE notifications ADD COLUMN exam_id INTEGER REFERENCES exams(id) ON DELETE CASCADE');
  }
  if (!notificationCols.some((c) => c.name === 'class_id')) {
    db.exec('ALTER TABLE notifications ADD COLUMN class_id INTEGER REFERENCES classes(id) ON DELETE CASCADE');
  }
  if (!notificationCols.some((c) => c.name === 'metadata_json')) {
    db.exec("ALTER TABLE notifications ADD COLUMN metadata_json TEXT NOT NULL DEFAULT '{}'");
  }
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_notifications_exam_class ON notifications(exam_id, class_id);
  `);

  const examCols = db.prepare('PRAGMA table_info(exams)').all() as Array<{ name: string }>;
  if (!examCols.some((c) => c.name === 'show_score_after_submit')) {
    db.exec('ALTER TABLE exams ADD COLUMN show_score_after_submit INTEGER NOT NULL DEFAULT 1');
  }
  if (!examCols.some((c) => c.name === 'require_fullscreen')) {
    db.exec('ALTER TABLE exams ADD COLUMN require_fullscreen INTEGER NOT NULL DEFAULT 1');
  }
  if (!examCols.some((c) => c.name === 'block_copy_context')) {
    db.exec('ALTER TABLE exams ADD COLUMN block_copy_context INTEGER NOT NULL DEFAULT 1');
  }
  if (!examCols.some((c) => c.name === 'block_tab_key')) {
    db.exec('ALTER TABLE exams ADD COLUMN block_tab_key INTEGER NOT NULL DEFAULT 1');
  }
  if (!examCols.some((c) => c.name === 'max_violations')) {
    db.exec('ALTER TABLE exams ADD COLUMN max_violations INTEGER NOT NULL DEFAULT 3');
  }
  if (!examCols.some((c) => c.name === 'violation_action')) {
    db.exec("ALTER TABLE exams ADD COLUMN violation_action TEXT NOT NULL DEFAULT 'flag'");
  }
  if (!examCols.some((c) => c.name === 'pass_score')) {
    db.exec('ALTER TABLE exams ADD COLUMN pass_score REAL');
  }
  if (!examCols.some((c) => c.name === 'password_hash')) {
    db.exec("ALTER TABLE exams ADD COLUMN password_hash TEXT NOT NULL DEFAULT ''");
  }
  if (!examCols.some((c) => c.name === 'review_mode')) {
    db.exec("ALTER TABLE exams ADD COLUMN review_mode TEXT NOT NULL DEFAULT 'after_submit'");
    db.exec("UPDATE exams SET review_mode = CASE WHEN COALESCE(allow_review, 1) = 0 THEN 'never' ELSE 'after_submit' END");
  }
  if (!examCols.some((c) => c.name === 'is_public')) {
    db.exec('ALTER TABLE exams ADD COLUMN is_public INTEGER NOT NULL DEFAULT 0');
    db.exec('UPDATE exams SET is_public = 1 WHERE NOT EXISTS (SELECT 1 FROM exam_classes ec WHERE ec.exam_id = exams.id)');
  }
  if (!examCols.some((c) => c.name === 'score_mode')) {
    db.exec("ALTER TABLE exams ADD COLUMN score_mode TEXT NOT NULL DEFAULT 'highest'");
  }

  const attemptCols = db.prepare('PRAGMA table_info(attempts)').all() as Array<{ name: string }>;
  if (!attemptCols.some((c) => c.name === 'question_snapshots_json')) {
    db.exec("ALTER TABLE attempts ADD COLUMN question_snapshots_json TEXT NOT NULL DEFAULT '[]'");
  }
  if (!attemptCols.some((c) => c.name === 'violation_count')) {
    db.exec('ALTER TABLE attempts ADD COLUMN violation_count INTEGER NOT NULL DEFAULT 0');
  }
  if (!attemptCols.some((c) => c.name === 'is_flagged')) {
    db.exec('ALTER TABLE attempts ADD COLUMN is_flagged INTEGER NOT NULL DEFAULT 0');
  }
  if (!attemptCols.some((c) => c.name === 'raw_score')) {
    db.exec('ALTER TABLE attempts ADD COLUMN raw_score REAL');
  }
  if (!attemptCols.some((c) => c.name === 'penalty_points')) {
    db.exec('ALTER TABLE attempts ADD COLUMN penalty_points REAL NOT NULL DEFAULT 0');
  }
  if (!attemptCols.some((c) => c.name === 'final_score_10')) {
    db.exec('ALTER TABLE attempts ADD COLUMN final_score_10 REAL');
  }
  if (!attemptCols.some((c) => c.name === 'penalty_waived')) {
    db.exec('ALTER TABLE attempts ADD COLUMN penalty_waived INTEGER NOT NULL DEFAULT 0');
  }
  if (!attemptCols.some((c) => c.name === 'admin_adjusted')) {
    db.exec('ALTER TABLE attempts ADD COLUMN admin_adjusted INTEGER NOT NULL DEFAULT 0');
  }
  if (!attemptCols.some((c) => c.name === 'penalty_rule_applied')) {
    db.exec('ALTER TABLE attempts ADD COLUMN penalty_rule_applied INTEGER NOT NULL DEFAULT 0');
    // Preserve scores for all previously submitted/expired attempts without retroactive deduction
    db.exec(`
      UPDATE attempts
      SET raw_score = COALESCE(raw_score, score),
          final_score_10 = COALESCE(
            final_score_10,
            CASE WHEN score IS NOT NULL AND max_score > 0 THEN ROUND((score / max_score) * 10.0, 2) ELSE NULL END
          ),
          penalty_points = 0,
          penalty_rule_applied = 0
      WHERE status != 'in_progress'
    `);
  }

  const behaviorCols = db.prepare('PRAGMA table_info(behavior_logs)').all() as Array<{ name: string }>;
  if (!behaviorCols.some((c) => c.name === 'duration_sec')) {
    db.exec('ALTER TABLE behavior_logs ADD COLUMN duration_sec INTEGER NOT NULL DEFAULT 0');
  }
  if (!behaviorCols.some((c) => c.name === 'created_at_ms')) {
    db.exec('ALTER TABLE behavior_logs ADD COLUMN created_at_ms INTEGER NOT NULL DEFAULT 0');
  }

  // Seed default system-wide proctoring & backup settings if not present
  const seedSetting = db.prepare('INSERT OR IGNORE INTO system_settings (key, value) VALUES (?, ?)');
  seedSetting.run('proctoring_free_warnings', '3');
  seedSetting.run('proctoring_penalty_per_violation', '1');
  seedSetting.run(
    'proctoring_violation_weights',
    JSON.stringify({
      fullscreen_exit: 1,
      tab_switch: 1,
      window_blur: 1,
      copy_attempt: 1,
      paste_attempt: 1,
      context_menu: 1,
    })
  );
  seedSetting.run('proctoring_auto_submit_enabled', 'false');
  seedSetting.run('proctoring_auto_submit_threshold', '5');
  seedSetting.run('auto_backup_enabled', 'false');
  seedSetting.run('auto_backup_interval_hours', '24');
  seedSetting.run('auto_backup_keep_count', '10');
  seedSetting.run('auto_backup_last_run_at', '');

  // Migrate attempt_audit_logs CHECK constraint to allow 'grade_essay' on existing databases
  const auditTableDef = db
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'attempt_audit_logs'")
    .get() as { sql?: string } | undefined;
  if (auditTableDef?.sql && !auditTableDef.sql.includes("'grade_essay'")) {
    db.pragma('foreign_keys = OFF');
    db.pragma('legacy_alter_table = ON');
    try {
      db.transaction(() => {
        db.exec(`
          CREATE TABLE attempt_audit_logs_migrated (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            attempt_id INTEGER NOT NULL,
            exam_id INTEGER NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
            student_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            admin_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            action TEXT NOT NULL CHECK(action IN ('adjust_score', 'waive_penalty', 'restore_penalty', 'regrade', 'grade_essay', 'delete_attempt')),
            old_score_10 REAL,
            new_score_10 REAL,
            old_raw_score REAL,
            new_raw_score REAL,
            reason TEXT NOT NULL,
            created_at TEXT NOT NULL DEFAULT (datetime('now'))
          );
          INSERT INTO attempt_audit_logs_migrated
            (id, attempt_id, exam_id, student_id, admin_id, action, old_score_10, new_score_10, old_raw_score, new_raw_score, reason, created_at)
          SELECT id, attempt_id, exam_id, student_id, admin_id, action, old_score_10, new_score_10, old_raw_score, new_raw_score, reason, created_at
          FROM attempt_audit_logs;
          DROP TABLE attempt_audit_logs;
          ALTER TABLE attempt_audit_logs_migrated RENAME TO attempt_audit_logs;
        `);
      })();
    } finally {
      db.pragma('legacy_alter_table = OFF');
      db.pragma('foreign_keys = ON');
    }
  }

  // Ensure attempt_answers keeps historical question_id/option_id when exam questions/options are edited or deleted
  const answerFks = db.prepare('PRAGMA foreign_key_list(attempt_answers)').all() as Array<{ table: string }>;
  if (answerFks.some((fk) => fk.table === 'questions' || fk.table === 'options' || fk.table === 'exam_questions' || fk.table === 'exam_question_options')) {
    db.pragma('foreign_keys = OFF');
    db.pragma('legacy_alter_table = ON');
    try {
      db.transaction(() => {
        db.exec(`
          CREATE TABLE attempt_answers_new (
            attempt_id INTEGER NOT NULL REFERENCES attempts(id) ON DELETE CASCADE,
            question_id INTEGER NOT NULL,
            option_id INTEGER,
            selected_option_ids_json TEXT NOT NULL DEFAULT '[]',
            answer_text TEXT NOT NULL DEFAULT '',
            manual_score REAL,
            time_spent_sec INTEGER NOT NULL DEFAULT 0,
            updated_at TEXT NOT NULL DEFAULT (datetime('now')),
            PRIMARY KEY (attempt_id, question_id)
          );
          INSERT INTO attempt_answers_new (attempt_id, question_id, option_id, selected_option_ids_json, answer_text, manual_score, time_spent_sec, updated_at)
          SELECT attempt_id, question_id, option_id, COALESCE(selected_option_ids_json, '[]'), COALESCE(answer_text, ''), manual_score, COALESCE(time_spent_sec, 0), updated_at FROM attempt_answers;
          DROP TABLE attempt_answers;
          ALTER TABLE attempt_answers_new RENAME TO attempt_answers;
        `);
      })();
    } finally {
      db.pragma('legacy_alter_table = OFF');
      db.pragma('foreign_keys = ON');
    }
  }

  cleanLeakedSectionHeadersInExistingDb();
  seedDefaultAdminFromEnv();
}

function seedDefaultAdminFromEnv(): void {
  const username = (process.env.DEFAULT_ADMIN_USERNAME || '').trim().toLowerCase();
  const password = process.env.DEFAULT_ADMIN_PASSWORD || '';
  const fullName = (process.env.DEFAULT_ADMIN_FULL_NAME || 'Quản trị viên').trim();
  if (!username || !password) return;
  if (!/^[a-z0-9_.-]{3,32}$/.test(username) || password.length < 6 || fullName.length < 2) {
    console.warn('[Init] DEFAULT_ADMIN_USERNAME/PASSWORD ignored because validation requirements were not met.');
    return;
  }
  const existingAdmin = db.prepare("SELECT id FROM users WHERE role = 'admin' LIMIT 1").get();
  if (existingAdmin) return;
  const existingUsername = db.prepare('SELECT id FROM users WHERE username = ? LIMIT 1').get(username);
  if (existingUsername) return;
  db.prepare(
    "INSERT INTO users (username, password_hash, full_name, role, status) VALUES (?, ?, ?, 'admin', 'active')"
  ).run(username, hashPassword(password), fullName);
}

function cleanLeakedSectionHeadersInExistingDb(): void {
  const candidateOptions = db
    .prepare(
      `SELECT id, content FROM exam_question_options
       WHERE content LIKE '%Phần%' OR content LIKE '%phan%' OR content LIKE '%Part%' OR content LIKE '%Section%'`
    )
    .all() as Array<{ id: number; content: string }>;

  const updatesToOptions: Array<{ id: number; content: string }> = [];
  for (const row of candidateOptions) {
    if (!row.content) continue;
    const cleaned = stripLeakedSectionHeaderFromText(row.content);
    if (cleaned && cleaned !== row.content) {
      updatesToOptions.push({ id: row.id, content: cleaned });
    }
  }

  const candidateAttempts = db
    .prepare(
      `SELECT id, question_snapshots_json FROM attempts
       WHERE question_snapshots_json LIKE '%Phần%' OR question_snapshots_json LIKE '%Part%' OR question_snapshots_json LIKE '%Section%'`
    )
    .all() as Array<{ id: number; question_snapshots_json: string }>;

  const updatesToAttempts: Array<{ id: number; json: string }> = [];
  for (const att of candidateAttempts) {
    if (!att.question_snapshots_json) continue;
    try {
      const snaps = JSON.parse(att.question_snapshots_json);
      if (!Array.isArray(snaps)) continue;
      let changed = false;
      for (const s of snaps) {
        if (s && Array.isArray(s.options)) {
          for (const opt of s.options) {
            if (opt && typeof opt.content === 'string') {
              const cleaned = stripLeakedSectionHeaderFromText(opt.content);
              if (cleaned && cleaned !== opt.content) {
                opt.content = cleaned;
                changed = true;
              }
            }
          }
        }
      }
      if (changed) {
        updatesToAttempts.push({ id: att.id, json: JSON.stringify(snaps) });
      }
    } catch {
      // Ignore malformed JSON
    }
  }

  if (updatesToOptions.length === 0 && updatesToAttempts.length === 0) return;

  db.transaction(() => {
    const updOpt = db.prepare('UPDATE exam_question_options SET content = ? WHERE id = ?');
    for (const item of updatesToOptions) {
      updOpt.run(item.content, item.id);
    }
    const updAtt = db.prepare('UPDATE attempts SET question_snapshots_json = ? WHERE id = ?');
    for (const item of updatesToAttempts) {
      updAtt.run(item.json, item.id);
    }
  })();
}

function migrateLegacyQuestionBankToExams(): void {
  const hasQuestionsTable = Boolean(
    db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'questions'").get()
  );
  const hasOptionsTable = Boolean(
    db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'options'").get()
  );
  const eqCols = db.prepare('PRAGMA table_info(exam_questions)').all() as Array<{ name: string }>;
  const isLegacyEq = eqCols.length > 0 && !eqCols.some((c) => c.name === 'content');

  const shareTableDef = db
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'resource_shares'")
    .get() as { sql?: string } | undefined;
  const shareNeedsMigration = Boolean(shareTableDef?.sql && shareTableDef.sql.includes("'question'"));

  const shareLogTableDef = db
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'share_activity_logs'")
    .get() as { sql?: string } | undefined;
  const shareLogNeedsMigration = Boolean(shareLogTableDef?.sql && shareLogTableDef.sql.includes("'question'"));

  if (!hasQuestionsTable && !hasOptionsTable && !isLegacyEq && !shareNeedsMigration && !shareLogNeedsMigration) {
    return;
  }

  db.pragma('foreign_keys = OFF');
  db.pragma('legacy_alter_table = ON');
  try {
    db.transaction(() => {
      if (isLegacyEq || hasQuestionsTable || hasOptionsTable) {
        if (isLegacyEq) {
          db.exec('DROP TABLE IF EXISTS exam_questions_legacy');
          db.exec('ALTER TABLE exam_questions RENAME TO exam_questions_legacy');
        }

        db.exec(`
          CREATE TABLE IF NOT EXISTS exam_questions (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            exam_id INTEGER NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
            topic TEXT NOT NULL DEFAULT 'Chung',
            content TEXT NOT NULL,
            image_url TEXT NOT NULL DEFAULT '',
            explanation TEXT NOT NULL DEFAULT '',
            difficulty TEXT NOT NULL DEFAULT 'medium' CHECK(difficulty IN ('easy', 'medium', 'hard')),
            question_type TEXT NOT NULL DEFAULT 'single_choice',
            answer_config_json TEXT NOT NULL DEFAULT '{}',
            points REAL NOT NULL DEFAULT 1.0,
            order_index INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL DEFAULT (datetime('now'))
          );

          CREATE TABLE IF NOT EXISTS exam_question_options (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            exam_question_id INTEGER NOT NULL REFERENCES exam_questions(id) ON DELETE CASCADE,
            content TEXT NOT NULL,
            is_correct INTEGER NOT NULL DEFAULT 0 CHECK(is_correct IN (0, 1)),
            order_index INTEGER NOT NULL DEFAULT 0
          );
        `);

        const qIdMapPerExam = new Map<number, Map<number, number>>();
        const optIdMapPerExam = new Map<number, Map<number, number>>();

        const recordQMap = (examId: number, oldQId: number, newEqId: number) => {
          let m = qIdMapPerExam.get(examId);
          if (!m) {
            m = new Map<number, number>();
            qIdMapPerExam.set(examId, m);
          }
          m.set(oldQId, newEqId);
        };
        const recordOptMap = (examId: number, oldOptId: number, newOptId: number) => {
          let m = optIdMapPerExam.get(examId);
          if (!m) {
            m = new Map<number, number>();
            optIdMapPerExam.set(examId, m);
          }
          m.set(oldOptId, newOptId);
        };

        const insertEq = db.prepare(
          `INSERT INTO exam_questions (exam_id, topic, content, image_url, explanation, difficulty, question_type, answer_config_json, points, order_index, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        );
        const insertEqOpt = db.prepare(
          `INSERT INTO exam_question_options (exam_question_id, content, is_correct, order_index)
           VALUES (?, ?, ?, ?)`
        );

        const optionsByOldQ = new Map<number, Array<{ id: number; content: string; is_correct: number; order_index: number }>>();
        if (hasOptionsTable) {
          const optCols = db.prepare('PRAGMA table_info(options)').all() as Array<{ name: string }>;
          const hasOptOrder = optCols.some((c) => c.name === 'order_index');
          const allOpts = db
            .prepare(
              `SELECT id, question_id, content, is_correct, ${hasOptOrder ? 'COALESCE(order_index, id)' : 'id'} as order_index
               FROM options
               ORDER BY ${hasOptOrder ? 'COALESCE(order_index, id) ASC, id ASC' : 'id ASC'}`
            )
            .all() as Array<{ id: number; question_id: number; content: string; is_correct: number; order_index: number }>;
          for (const opt of allOpts) {
            const list = optionsByOldQ.get(opt.question_id) || [];
            list.push(opt);
            optionsByOldQ.set(opt.question_id, list);
          }
        }

        const linkedQuestionIds = new Set<number>();

        if (hasQuestionsTable) {
          const qCols = db.prepare('PRAGMA table_info(questions)').all() as Array<{ name: string }>;
          const hasQType = qCols.some((c) => c.name === 'question_type');
          const hasAnswerCfg = qCols.some((c) => c.name === 'answer_config_json');
          const hasImgUrl = qCols.some((c) => c.name === 'image_url');
          const hasCreatedAt = qCols.some((c) => c.name === 'created_at');

          const legacyQuestions = db
            .prepare(
              `SELECT id, subject_id, topic, content,
                      ${hasImgUrl ? "COALESCE(image_url, '')" : "''"} as image_url,
                      COALESCE(explanation, '') as explanation,
                      COALESCE(difficulty, 'medium') as difficulty,
                      ${hasQType ? "COALESCE(question_type, 'single_choice')" : "'single_choice'"} as question_type,
                      ${hasAnswerCfg ? "COALESCE(answer_config_json, '{}')" : "'{}'"} as answer_config_json,
                      created_by,
                      ${hasCreatedAt ? "COALESCE(created_at, datetime('now'))" : "datetime('now')"} as created_at
               FROM questions`
            )
            .all() as Array<{
              id: number;
              subject_id: number;
              topic: string;
              content: string;
              image_url: string;
              explanation: string;
              difficulty: string;
              question_type: string;
              answer_config_json: string;
              created_by: number;
              created_at: string;
            }>;

          const questionById = new Map(legacyQuestions.map((q) => [q.id, q]));

          if (isLegacyEq) {
            const legacyLinks = db
              .prepare('SELECT exam_id, question_id, points, order_index FROM exam_questions_legacy ORDER BY exam_id ASC, order_index ASC, question_id ASC')
              .all() as Array<{ exam_id: number; question_id: number; points: number; order_index: number }>;

            for (const link of legacyLinks) {
              linkedQuestionIds.add(link.question_id);
              const q = questionById.get(link.question_id);
              if (!q) continue;
              const diff = q.difficulty === 'easy' || q.difficulty === 'hard' ? q.difficulty : 'medium';
              const newEqId = Number(
                insertEq.run(
                  link.exam_id,
                  q.topic || 'Chung',
                  q.content,
                  q.image_url || '',
                  q.explanation || '',
                  diff,
                  q.question_type || 'single_choice',
                  q.answer_config_json || '{}',
                  Number(link.points) || 1.0,
                  Number(link.order_index) || 0,
                  q.created_at || new Date().toISOString()
                ).lastInsertRowid
              );
              recordQMap(link.exam_id, q.id, newEqId);

              const opts = optionsByOldQ.get(q.id) || [];
              opts.forEach((opt, idx) => {
                const newOptId = Number(
                  insertEqOpt.run(newEqId, opt.content, opt.is_correct ? 1 : 0, opt.order_index ?? idx).lastInsertRowid
                );
                recordOptMap(link.exam_id, opt.id, newOptId);
              });
            }
          }

          // Migrate unlinked bank questions into draft exams grouped by (subject_id, created_by)
          const unlinked = legacyQuestions.filter((q) => !linkedQuestionIds.has(q.id));
          if (unlinked.length > 0) {
            const subjectRows = db.prepare('SELECT id, name FROM subjects').all() as Array<{ id: number; name: string }>;
            const subjectNameById = new Map(subjectRows.map((s) => [s.id, s.name]));
            const fallbackSubjectId = subjectRows[0]?.id ?? null;

            const userRows = db.prepare('SELECT id, role FROM users').all() as Array<{ id: number; role: string }>;
            const validUserIds = new Set(userRows.map((u) => u.id));
            const fallbackCreatorId =
              userRows.find((u) => u.role === 'admin')?.id ??
              userRows.find((u) => u.role === 'teacher')?.id ??
              userRows[0]?.id ??
              null;

            if (fallbackSubjectId !== null && fallbackCreatorId !== null) {
              const grouped = new Map<string, typeof unlinked>();
              for (const q of unlinked) {
                const subId = subjectNameById.has(q.subject_id) ? q.subject_id : fallbackSubjectId;
                const ownerId = validUserIds.has(q.created_by) ? q.created_by : fallbackCreatorId;
                const key = `${subId}:${ownerId}`;
                const arr = grouped.get(key) || [];
                arr.push(q);
                grouped.set(key, arr);
              }

              const insertDraftExam = db.prepare(
                `INSERT INTO exams (title, subject_id, description, duration_min, start_at, end_at, shuffle_questions, shuffle_options, max_attempts, allow_review, is_public, is_published, created_by)
                 VALUES (?, ?, ?, 45, '', '', 1, 1, 1, 1, 0, 0, ?)`
              );

              for (const [groupKey, groupQuestions] of grouped.entries()) {
                const [subStr, ownerStr] = groupKey.split(':');
                const subId = Number(subStr);
                const ownerId = Number(ownerStr);
                const subName = subjectNameById.get(subId) || 'Chung';
                const draftExamId = Number(
                  insertDraftExam.run(
                    `Đề thi chuyển từ Ngân hàng - ${subName}`,
                    subId,
                    'Dữ liệu câu hỏi được tự động chuyển đổi từ Ngân hàng câu hỏi sang Đề thi độc lập.',
                    ownerId
                  ).lastInsertRowid
                );

                groupQuestions.forEach((q, idx) => {
                  const diff = q.difficulty === 'easy' || q.difficulty === 'hard' ? q.difficulty : 'medium';
                  const newEqId = Number(
                    insertEq.run(
                      draftExamId,
                      q.topic || 'Chung',
                      q.content,
                      q.image_url || '',
                      q.explanation || '',
                      diff,
                      q.question_type || 'single_choice',
                      q.answer_config_json || '{}',
                      1.0,
                      idx,
                      q.created_at || new Date().toISOString()
                    ).lastInsertRowid
                  );
                  const opts = optionsByOldQ.get(q.id) || [];
                  opts.forEach((opt, optIdx) => {
                    insertEqOpt.run(newEqId, opt.content, opt.is_correct ? 1 : 0, opt.order_index ?? optIdx);
                  });
                });
              }
            }
          }
        }

        // Remap historical IDs in attempts
        if (qIdMapPerExam.size > 0) {
          const attemptsCols = db.prepare('PRAGMA table_info(attempts)').all() as Array<{ name: string }>;
          const hasSnapshots = attemptsCols.some((c) => c.name === 'question_snapshots_json');
          const attemptsRows = db
            .prepare(
              `SELECT id, exam_id, question_order_json, ${hasSnapshots ? 'question_snapshots_json' : "'[]' as question_snapshots_json"} FROM attempts`
            )
            .all() as Array<{ id: number; exam_id: number; question_order_json: string; question_snapshots_json: string }>;

          const updateAttemptStmt = hasSnapshots
            ? db.prepare('UPDATE attempts SET question_order_json = ?, question_snapshots_json = ? WHERE id = ?')
            : db.prepare('UPDATE attempts SET question_order_json = ? WHERE id = ?');

          for (const att of attemptsRows) {
            const qMap = qIdMapPerExam.get(att.exam_id);
            const oMap = optIdMapPerExam.get(att.exam_id);
            if (!qMap && !oMap) continue;

            let nextOrderJson = att.question_order_json;
            try {
              const orderArr = JSON.parse(att.question_order_json || '[]');
              if (Array.isArray(orderArr)) {
                const remappedOrder = orderArr.map((item: { questionId?: number; optionIds?: number[] }) => ({
                  ...item,
                  questionId: qMap?.get(Number(item.questionId)) ?? item.questionId,
                  optionIds: Array.isArray(item.optionIds)
                    ? item.optionIds.map((oid) => oMap?.get(Number(oid)) ?? oid)
                    : item.optionIds,
                }));
                nextOrderJson = JSON.stringify(remappedOrder);
              }
            } catch {
              // preserve original on parse failure
            }

            let nextSnapJson = att.question_snapshots_json;
            if (hasSnapshots) {
              try {
                const snapArr = JSON.parse(att.question_snapshots_json || '[]');
                if (Array.isArray(snapArr)) {
                  const remappedSnaps = snapArr.map(
                    (snap: { questionId?: number; options?: Array<{ id?: number; [k: string]: unknown }>; [k: string]: unknown }) => ({
                      ...snap,
                      questionId: qMap?.get(Number(snap.questionId)) ?? snap.questionId,
                      options: Array.isArray(snap.options)
                        ? snap.options.map((opt) => ({
                            ...opt,
                            id: opt.id !== undefined ? (oMap?.get(Number(opt.id)) ?? opt.id) : opt.id,
                          }))
                        : snap.options,
                    })
                  );
                  nextSnapJson = JSON.stringify(remappedSnaps);
                }
              } catch {
                // preserve original on parse failure
              }
              updateAttemptStmt.run(nextOrderJson, nextSnapJson, att.id);
            } else {
              updateAttemptStmt.run(nextOrderJson, att.id);
            }
          }

          // Remap attempt_answers cleanly (rebuild to prevent PK swap collisions)
          const aaRows = db
            .prepare(
              `SELECT aa.attempt_id, a.exam_id, aa.question_id, aa.option_id,
                      COALESCE(aa.selected_option_ids_json, '[]') as selected_option_ids_json,
                      COALESCE(aa.answer_text, '') as answer_text,
                      aa.manual_score,
                      COALESCE(aa.time_spent_sec, 0) as time_spent_sec,
                      aa.updated_at
               FROM attempt_answers aa
               JOIN attempts a ON a.id = aa.attempt_id`
            )
            .all() as Array<{
              attempt_id: number;
              exam_id: number;
              question_id: number;
              option_id: number | null;
              selected_option_ids_json: string;
              answer_text: string;
              manual_score: number | null;
              time_spent_sec: number;
              updated_at: string;
            }>;

          if (aaRows.length > 0) {
            db.exec('DELETE FROM attempt_answers');
            const insertAa = db.prepare(
              `INSERT OR REPLACE INTO attempt_answers (attempt_id, question_id, option_id, selected_option_ids_json, answer_text, manual_score, time_spent_sec, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
            );
            for (const row of aaRows) {
              const qMap = qIdMapPerExam.get(row.exam_id);
              const oMap = optIdMapPerExam.get(row.exam_id);
              const newQId = qMap?.get(row.question_id) ?? row.question_id;
              const newOptId = row.option_id !== null ? (oMap?.get(row.option_id) ?? row.option_id) : null;
              let newSelectedJson = row.selected_option_ids_json;
              try {
                const parsed = JSON.parse(row.selected_option_ids_json || '[]');
                if (Array.isArray(parsed)) {
                  newSelectedJson = JSON.stringify(parsed.map((oid) => oMap?.get(Number(oid)) ?? oid));
                }
              } catch {
                // keep as-is
              }
              insertAa.run(
                row.attempt_id,
                newQId,
                newOptId,
                newSelectedJson,
                row.answer_text,
                row.manual_score,
                row.time_spent_sec,
                row.updated_at
              );
            }
          }

          // Remap question_issue_reports
          const hasReportsTable = Boolean(
            db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'question_issue_reports'").get()
          );
          if (hasReportsTable) {
            const reportRows = db
              .prepare('SELECT id, exam_id, question_id FROM question_issue_reports')
              .all() as Array<{ id: number; exam_id: number; question_id: number }>;
            const updateReportStmt = db.prepare('UPDATE question_issue_reports SET question_id = ? WHERE id = ?');
            for (const rep of reportRows) {
              const mappedQId = qIdMapPerExam.get(rep.exam_id)?.get(rep.question_id);
              if (mappedQId !== undefined && mappedQId !== rep.question_id) {
                updateReportStmt.run(mappedQId, rep.id);
              }
            }
          }
        }

        db.exec('DROP INDEX IF EXISTS idx_questions_subject');
        db.exec('DROP INDEX IF EXISTS idx_questions_owner');
        db.exec('DROP INDEX IF EXISTS idx_options_question');
        db.exec('DROP TABLE IF EXISTS exam_questions_legacy');
        db.exec('DROP TABLE IF EXISTS options');
        db.exec('DROP TABLE IF EXISTS questions');
      }

      if (shareNeedsMigration) {
        db.exec(`
          DELETE FROM resource_shares WHERE resource_type = 'question';
          CREATE TABLE resource_shares_new (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            resource_type TEXT NOT NULL CHECK(resource_type IN ('exam', 'class', 'material')),
            resource_id INTEGER NOT NULL,
            owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            target_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            permission TEXT NOT NULL CHECK(permission IN ('view', 'edit')),
            created_at TEXT NOT NULL DEFAULT (datetime('now')),
            UNIQUE(resource_type, resource_id, target_user_id)
          );
          INSERT INTO resource_shares_new (id, resource_type, resource_id, owner_id, target_user_id, permission, created_at)
          SELECT id, resource_type, resource_id, owner_id, target_user_id, permission, created_at FROM resource_shares;
          DROP TABLE resource_shares;
          ALTER TABLE resource_shares_new RENAME TO resource_shares;
          CREATE INDEX IF NOT EXISTS idx_resource_shares_resource ON resource_shares(resource_type, resource_id);
          CREATE INDEX IF NOT EXISTS idx_resource_shares_target ON resource_shares(target_user_id, resource_type);
        `);
      }

      if (shareLogNeedsMigration) {
        db.exec(`
          DELETE FROM share_activity_logs WHERE resource_type = 'question';
          CREATE TABLE share_activity_logs_new (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            resource_type TEXT NOT NULL CHECK(resource_type IN ('exam', 'class', 'material')),
            resource_id INTEGER NOT NULL,
            owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            actor_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            actor_name TEXT NOT NULL,
            action TEXT NOT NULL CHECK(action IN ('left_share', 'undid_leave')),
            message TEXT NOT NULL,
            previous_permission TEXT NOT NULL DEFAULT 'view' CHECK(previous_permission IN ('view', 'edit')),
            undo_token_hash TEXT NOT NULL DEFAULT '',
            undo_expires_at TEXT NOT NULL DEFAULT '',
            undone INTEGER NOT NULL DEFAULT 0 CHECK(undone IN (0, 1)),
            created_at TEXT NOT NULL DEFAULT (datetime('now'))
          );
          INSERT INTO share_activity_logs_new (id, resource_type, resource_id, owner_id, actor_user_id, actor_name, action, message, previous_permission, undo_token_hash, undo_expires_at, undone, created_at)
          SELECT id, resource_type, resource_id, owner_id, actor_user_id, actor_name, action, message, previous_permission, undo_token_hash, undo_expires_at, undone, created_at FROM share_activity_logs;
          DROP TABLE share_activity_logs;
          ALTER TABLE share_activity_logs_new RENAME TO share_activity_logs;
          CREATE INDEX IF NOT EXISTS idx_share_activity_resource ON share_activity_logs(resource_type, resource_id, id);
        `);
      }
    })();
  } finally {
    db.pragma('legacy_alter_table = OFF');
    db.pragma('foreign_keys = ON');
  }
}

function quoteIdent(ident: string): string {
  return `"${ident.replace(/"/g, '""')}"`;
}

function resolveRepairedTargetTable(legacyTableName: string, existingTables: Set<string>): string {
  const cleaned = legacyTableName.replace(/^legacy_/i, '').replace(/_legacy$/i, '');
  if ((cleaned === 'questions' || cleaned === 'question') && !existingTables.has('questions')) {
    return 'exam_questions';
  }
  if (existingTables.has(cleaned)) {
    return cleaned;
  }
  return cleaned;
}

function repairLegacySchemaReferences(): void {
  const masterRows = db
    .prepare(
      `SELECT type, name, tbl_name, sql
       FROM sqlite_master
       WHERE name NOT LIKE 'sqlite_%'`
    )
    .all() as Array<{ type: string; name: string; tbl_name: string; sql: string | null }>;

  const allTableNames = new Set(
    masterRows.filter((r) => r.type === 'table').map((r) => r.name)
  );

  const tablesNeedingRepair: Array<{ name: string; sql: string }> = [];
  const legacyTempTables: string[] = [];
  const legacyNonTables: Array<{ type: string; name: string }> = [];

  for (const row of masterRows) {
    const nameHasLegacy = /legacy/i.test(row.name);
    const sqlHasLegacy = Boolean(row.sql && /legacy/i.test(row.sql));

    if (row.type !== 'table') {
      if (nameHasLegacy || sqlHasLegacy) {
        legacyNonTables.push({ type: row.type, name: row.name });
      }
      continue;
    }

    if (nameHasLegacy) {
      legacyTempTables.push(row.name);
      continue;
    }

    const fkList = db.prepare(`PRAGMA foreign_key_list(${quoteIdent(row.name)})`).all() as Array<{
      table: string;
    }>;
    const fkHasLegacy = fkList.some((fk) => /legacy/i.test(fk.table));
    if ((sqlHasLegacy || fkHasLegacy) && row.sql) {
      tablesNeedingRepair.push({ name: row.name, sql: row.sql });
    }
  }

  if (tablesNeedingRepair.length > 0 || legacyTempTables.length > 0 || legacyNonTables.length > 0) {
    db.pragma('foreign_keys = OFF');
    db.pragma('legacy_alter_table = ON');
    try {
      db.transaction(() => {
        for (const item of legacyNonTables) {
          if (item.type === 'index') db.exec(`DROP INDEX IF EXISTS ${quoteIdent(item.name)}`);
          else if (item.type === 'trigger') db.exec(`DROP TRIGGER IF EXISTS ${quoteIdent(item.name)}`);
          else if (item.type === 'view') db.exec(`DROP VIEW IF EXISTS ${quoteIdent(item.name)}`);
        }

        for (const tbl of tablesNeedingRepair) {
          const indexesToRestore = db
            .prepare(
              `SELECT name, sql FROM sqlite_master
               WHERE type = 'index' AND tbl_name = ? AND sql IS NOT NULL`
            )
            .all(tbl.name) as Array<{ name: string; sql: string }>;

          if (tbl.name === 'exam_question_options') {
            db.exec(`
              CREATE TABLE exam_question_options_repaired (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                exam_question_id INTEGER NOT NULL REFERENCES exam_questions(id) ON DELETE CASCADE,
                content TEXT NOT NULL,
                is_correct INTEGER NOT NULL DEFAULT 0 CHECK(is_correct IN (0, 1)),
                order_index INTEGER NOT NULL DEFAULT 0
              );
              INSERT INTO exam_question_options_repaired (id, exam_question_id, content, is_correct, order_index)
              SELECT id, exam_question_id, content, is_correct, order_index
              FROM exam_question_options
              WHERE exam_question_id IN (SELECT id FROM exam_questions);
              DROP TABLE exam_question_options;
              ALTER TABLE exam_question_options_repaired RENAME TO exam_question_options;
            `);
          } else {
            const tmpName = `__repair_tmp_${tbl.name}_${crypto.randomBytes(4).toString('hex')}`;
            let repairedSql = tbl.sql.replace(
              /^\s*CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:"[^"]+"|[a-zA-Z0-9_]+)/i,
              `CREATE TABLE ${quoteIdent(tmpName)}`
            );
            repairedSql = repairedSql.replace(
              /REFERENCES\s+(?:"([^"]*legacy[^"]*)"|([a-zA-Z0-9_]*legacy[a-zA-Z0-9_]*))/gi,
              (_m, quotedIdent: string | undefined, bareIdent: string | undefined) => {
                const rawTarget = quotedIdent || bareIdent || '';
                const target = resolveRepairedTargetTable(rawTarget, allTableNames);
                return `REFERENCES ${quoteIdent(target)}`;
              }
            );

            const cols = (
              db.prepare(`PRAGMA table_info(${quoteIdent(tbl.name)})`).all() as Array<{ name: string }>
            ).map((c) => quoteIdent(c.name));

            if (cols.length > 0) {
              const colList = cols.join(', ');
              db.exec(repairedSql);
              db.exec(
                `INSERT INTO ${quoteIdent(tmpName)} (${colList}) SELECT ${colList} FROM ${quoteIdent(tbl.name)}`
              );
              db.exec(`DROP TABLE ${quoteIdent(tbl.name)}`);
              db.exec(`ALTER TABLE ${quoteIdent(tmpName)} RENAME TO ${quoteIdent(tbl.name)}`);
            }
          }

          for (const idx of indexesToRestore) {
            if (!/legacy/i.test(idx.name) && !/legacy/i.test(idx.sql)) {
              db.exec(idx.sql);
            }
          }
        }

        for (const legacyTbl of legacyTempTables) {
          db.exec(`DROP TABLE IF EXISTS ${quoteIdent(legacyTbl)}`);
        }
      })();
    } finally {
      db.pragma('legacy_alter_table = OFF');
      db.pragma('foreign_keys = ON');
    }
  }

  // Verification gate: ensure no 'legacy' artifacts remain in sqlite_master and foreign_key_check is empty
  const remainingLegacy = db
    .prepare(
      `SELECT type, name, tbl_name
       FROM sqlite_master
       WHERE name NOT LIKE 'sqlite_%'
         AND (lower(COALESCE(sql, '')) LIKE '%legacy%' OR lower(name) LIKE '%legacy%')`
    )
    .all() as Array<{ type: string; name: string; tbl_name: string }>;

  if (remainingLegacy.length > 0) {
    throw new Error(
      `Database still contains legacy schema references after repair: ${JSON.stringify(remainingLegacy)}`
    );
  }

  const fkViolations = db.prepare('PRAGMA foreign_key_check').all();
  if (fkViolations.length > 0) {
    throw new Error(
      `Database foreign_key_check failed after repair: ${JSON.stringify(fkViolations)}`
    );
  }
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  const keyBuf = Buffer.from(keyHex, 'hex');
  const derived = crypto.scryptSync(password, salt, 64);
  if (keyBuf.length !== derived.length) return false;
  return crypto.timingSafeEqual(keyBuf, derived);
}

const CLASS_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function generateUniqueClassCode(length = 7): string {
  const targetLen = Math.max(6, Math.min(8, Math.round(length)));
  const existsStmt = db.prepare('SELECT 1 FROM classes WHERE code = ?');
  for (let attempt = 0; attempt < 50; attempt++) {
    let candidate = '';
    for (let i = 0; i < targetLen; i++) {
      candidate += CLASS_CODE_ALPHABET[crypto.randomInt(0, CLASS_CODE_ALPHABET.length)];
    }
    if (!existsStmt.get(candidate)) {
      return candidate;
    }
  }
  // Fallback to 8 characters if 7-character space had unexpected collisions
  for (let attempt = 0; attempt < 50; attempt++) {
    let candidate = '';
    for (let i = 0; i < 8; i++) {
      candidate += CLASS_CODE_ALPHABET[crypto.randomInt(0, CLASS_CODE_ALPHABET.length)];
    }
    if (!existsStmt.get(candidate)) {
      return candidate;
    }
  }
  return `C${crypto.randomBytes(3).toString('hex').toUpperCase()}`.slice(0, 8);
}

export function seedAcademicData(creatorId: number): { subjectsCreated: number; questionsCreated: number; examsCreated: number } {
  const existingSubjects = db.prepare('SELECT COUNT(*) as cnt FROM subjects').get() as { cnt: number };
  if (existingSubjects.cnt > 0) {
    return { subjectsCreated: 0, questionsCreated: 0, examsCreated: 0 };
  }

  const insertSubject = db.prepare('INSERT INTO subjects (name, description) VALUES (?, ?)');
  const insertExam = db.prepare(
    `INSERT INTO exams (title, subject_id, description, duration_min, start_at, end_at, shuffle_questions, shuffle_options, max_attempts, allow_review, is_published, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  const insertExamQuestion = db.prepare(
    `INSERT INTO exam_questions (exam_id, topic, content, image_url, explanation, difficulty, question_type, answer_config_json, points, order_index)
     VALUES (?, ?, ?, '', ?, ?, 'single_choice', '{}', ?, ?)`
  );
  const insertExamOption = db.prepare(
    'INSERT INTO exam_question_options (exam_question_id, content, is_correct, order_index) VALUES (?, ?, ?, ?)'
  );
  const insertClass = db.prepare('INSERT INTO classes (name, code, teacher_id) VALUES (?, ?, ?)');

  let subjectsCreated = 0;
  let questionsCreated = 0;
  let examsCreated = 0;

  const tx = db.transaction(() => {
    const mathId = Number(insertSubject.run('Giải tích & Đại số', 'Đạo hàm, tích phân, giới hạn và ma trận').lastInsertRowid);
    const physicsId = Number(insertSubject.run('Vật lý đại cương', 'Cơ học, điện từ học và dao động sóng').lastInsertRowid);
    const csId = Number(insertSubject.run('Cấu trúc dữ liệu & CSDL', 'Thuật toán, SQL, bảo mật web và độ phức tạp').lastInsertRowid);
    subjectsCreated = 3;

    const now = new Date();
    const startAt = new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString();
    const endAt = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000).toISOString();

    const exam1Id = Number(
      insertExam.run(
        'Kiểm tra giữa kỳ — Giải tích 1',
        mathId,
        'Đề kiểm tra kiến thức Giới hạn, Đạo hàm, Tích phân và Logarit. Cho phép xem lại đáp án & giải thích chi tiết sau khi nộp.',
        20,
        startAt,
        endAt,
        1,
        1,
        3,
        1,
        1,
        creatorId
      ).lastInsertRowid
    );

    const exam2Id = Number(
      insertExam.run(
        'Đánh giá năng lực — Tin học & An toàn thi',
        csId,
        'Đề thi trắc nghiệm về Độ phức tạp thuật toán, SQL Injection và kiến trúc chấm điểm phía máy chủ.',
        15,
        startAt,
        endAt,
        1,
        1,
        2,
        1,
        1,
        creatorId
      ).lastInsertRowid
    );

    const sampleQuestions = [
      {
        examId: exam1Id,
        topic: 'Đạo hàm & Vi phân',
        difficulty: 'easy',
        content: 'Tính đạo hàm của hàm số $f(x) = x^3 - 3x^2 + 5x - 1$ tại điểm $x = 2$.',
        explanation: "Ta có $f'(x) = 3x^2 - 6x + 5$. Thay $x = 2$ được $f'(2) = 3(4) - 6(2) + 5 = 5$.",
        options: [
          { content: '$f\'(2) = 5$', correct: true },
          { content: '$f\'(2) = 7$', correct: false },
          { content: '$f\'(2) = 3$', correct: false },
          { content: '$f\'(2) = -1$', correct: false },
        ],
      },
      {
        examId: exam1Id,
        topic: 'Tích phân',
        difficulty: 'medium',
        content: 'Giá trị của tích phân xác định $$I = \\int_{0}^{1} (3x^2 + 2x)\\,dx$$ bằng bao nhiêu?',
        explanation: 'Nguyên hàm là $F(x) = x^3 + x^2$. Do đó $I = F(1) - F(0) = (1 + 1) - 0 = 2$.',
        options: [
          { content: '$2$', correct: true },
          { content: '$3$', correct: false },
          { content: '$1$', correct: false },
          { content: '$5$', correct: false },
        ],
      },
      {
        examId: exam1Id,
        topic: 'Giới hạn',
        difficulty: 'medium',
        content: 'Tìm giới hạn $\\lim_{x \\to 0} \\frac{\\sin(4x)}{2x}$.',
        explanation: 'Áp dụng $\\lim_{u \\to 0} \\frac{\\sin u}{u} = 1$: $\\frac{\\sin(4x)}{2x} = 2 \\cdot \\frac{\\sin(4x)}{4x} \\to 2$.',
        options: [
          { content: '$2$', correct: true },
          { content: '$4$', correct: false },
          { content: '$\\frac{1}{2}$', correct: false },
          { content: '$0$', correct: false },
        ],
      },
      {
        examId: exam1Id,
        topic: 'Phương trình bậc hai',
        difficulty: 'easy',
        content: 'Tổng hai nghiệm của phương trình $2x^2 - 7x + 3 = 0$ là:',
        explanation: 'Theo định lý Vi-ét: $x_1 + x_2 = -\\frac{b}{a} = \\frac{7}{2}$.',
        options: [
          { content: '$\\frac{7}{2}$', correct: true },
          { content: '$-\\frac{7}{2}$', correct: false },
          { content: '$\\frac{3}{2}$', correct: false },
          { content: '$7$', correct: false },
        ],
      },
      {
        examId: exam1Id,
        topic: 'Logarit',
        difficulty: 'hard',
        content: 'Nghiệm của phương trình $\\log_2(x - 1) + \\log_2(x + 1) = 3$ là:',
        explanation: 'Điều kiện $x > 1$. Phương trình tương đương $\\log_2(x^2 - 1) = 3 \\Rightarrow x^2 - 1 = 8 \\Rightarrow x = 3$.',
        options: [
          { content: '$x = 3$', correct: true },
          { content: '$x = \\pm 3$', correct: false },
          { content: '$x = 2$', correct: false },
          { content: '$x = \\sqrt{7}$', correct: false },
        ],
      },
      {
        examId: exam2Id,
        topic: 'Dao động điều hòa',
        difficulty: 'easy',
        content: 'Một vật dao động điều hòa với phương trình $x = 6\\cos(4\\pi t + \\frac{\\pi}{3})\\text{ (cm)}$. Chu kỳ dao động $T$ của vật là:',
        explanation: 'Ta có $\\omega = 4\\pi\\text{ rad/s} \\Rightarrow T = \\frac{2\\pi}{\\omega} = \\frac{2\\pi}{4\\pi} = 0.5\\text{ s}$.',
        options: [
          { content: '$0.5\\text{ s}$', correct: true },
          { content: '$2.0\\text{ s}$', correct: false },
          { content: '$0.25\\text{ s}$', correct: false },
          { content: '$4\\pi\\text{ s}$', correct: false },
        ],
      },
      {
        examId: exam2Id,
        topic: 'Động lực học',
        difficulty: 'medium',
        content: 'Một vật khối lượng $m = 2\\text{ kg}$ trượt không ma sát trên mặt phẳng ngang dưới tác dụng của lực không đổi $F = 10\\text{ N}$. Gia tốc của vật là:',
        explanation: 'Theo định luật II Newton: $a = \\frac{F}{m} = \\frac{10}{2} = 5\\text{ m/s}^2$.',
        options: [
          { content: '$5\\text{ m/s}^2$', correct: true },
          { content: '$20\\text{ m/s}^2$', correct: false },
          { content: '$0.2\\text{ m/s}^2$', correct: false },
          { content: '$8\\text{ m/s}^2$', correct: false },
        ],
      },
      {
        examId: exam2Id,
        topic: 'Độ phức tạp thuật toán',
        difficulty: 'easy',
        content: 'Độ phức tạp thời gian trung bình của thuật toán tìm kiếm nhị phân (Binary Search) trên mảng đã sắp xếp $n$ phần tử là:',
        explanation: 'Mỗi bước chia đôi không gian tìm kiếm nên số bước tối đa tỉ lệ với $\\log_2 n$, tức $O(\\log n)$.',
        options: [
          { content: '$O(\\log n)$', correct: true },
          { content: '$O(n)$', correct: false },
          { content: '$O(n \\log n)$', correct: false },
          { content: '$O(1)$', correct: false },
        ],
      },
      {
        examId: exam2Id,
        topic: 'Bảo mật ứng dụng thi',
        difficulty: 'medium',
        content: 'Trong hệ thống thi trắc nghiệm trực tuyến, vì sao KHÔNG được gửi trường `is_correct` xuống trình duyệt khi thí sinh đang làm bài?',
        explanation: 'Thí sinh có thể mở DevTools (Network/Console) để đọc toàn bộ dữ liệu JSON trả về; chấm điểm phải thực hiện hoàn toàn ở phía máy chủ.',
        options: [
          { content: 'Thí sinh có thể xem đáp án đúng qua DevTools trước khi nộp bài', correct: true },
          { content: 'Trình duyệt không hỗ trợ kiểu dữ liệu boolean trong JSON', correct: false },
          { content: 'Để giảm dung lượng gói tin ảnh minh họa', correct: false },
          { content: 'Để vô hiệu hóa việc chuyển tab trên trình duyệt', correct: false },
        ],
      },
      {
        examId: exam2Id,
        topic: 'Cơ sở dữ liệu & SQL',
        difficulty: 'medium',
        content: 'Biện pháp hiệu quả nhất để ngăn chặn lỗ hổng SQL Injection khi truy vấn bảng `attempts` là gì?',
        explanation: 'Sử dụng Prepared Statements (truy vấn tham số hóa) giúp tách biệt hoàn toàn cấu trúc câu lệnh SQL và dữ liệu đầu vào.',
        options: [
          { content: 'Sử dụng Prepared Statements với tham số ràng buộc (parameterized queries)', correct: true },
          { content: 'Ẩn thanh địa chỉ trình duyệt bằng JavaScript', correct: false },
          { content: 'Nối chuỗi trực tiếp nhưng đổi tên bảng sang tiếng Việt', correct: false },
          { content: 'Chỉ kiểm tra độ dài chuỗi ở phía giao diện React', correct: false },
        ],
      },
    ];

    const orderCounterByExam = new Map<number, number>();
    for (const q of sampleQuestions) {
      const idx = orderCounterByExam.get(q.examId) ?? 0;
      orderCounterByExam.set(q.examId, idx + 1);
      const eqId = Number(
        insertExamQuestion.run(q.examId, q.topic, q.content, q.explanation, q.difficulty, 2.0, idx).lastInsertRowid
      );
      questionsCreated++;
      q.options.forEach((opt, optIdx) => {
        insertExamOption.run(eqId, opt.content, opt.correct ? 1 : 0, optIdx);
      });
    }

    examsCreated = 2;
    void physicsId;

    insertClass.run('Lớp K24 — Công nghệ thông tin 01', 'K24CNTT1', creatorId);
  });

  tx();
  return { subjectsCreated, questionsCreated, examsCreated };
}

export interface BackupFileInfo {
  filename: string;
  sizeBytes: number;
  createdAt: string;
  type: 'auto' | 'manual' | 'pre_restore';
}

export interface AutoBackupConfig {
  enabled: boolean;
  intervalHours: number;
  keepCount: number;
  lastRunAt: string | null;
}

export interface SqliteStats {
  users: number;
  subjects: number;
  questions: number;
  exams: number;
  attempts: number;
}

const SQLITE_HEADER_MAGIC = Buffer.from('SQLite format 3\0', 'ascii');
const SAFE_BACKUP_FILENAME_RE = /^[a-zA-Z0-9._-]+\.db$/;

export function resolveBackupFilePath(filename: string): string | null {
  if (!filename || !SAFE_BACKUP_FILENAME_RE.test(filename)) return null;
  const resolved = path.resolve(BACKUPS_DIR, filename);
  if (!resolved.startsWith(BACKUPS_DIR + path.sep)) return null;
  return resolved;
}

export async function createSqliteBackupFile(destPath: string): Promise<void> {
  const resolvedDest = path.resolve(destPath);
  const allowedBase1 = BACKUPS_DIR + path.sep;
  const allowedBase2 = DATA_DIR + path.sep;
  if (!resolvedDest.startsWith(allowedBase1) && !resolvedDest.startsWith(allowedBase2)) {
    throw new Error('Đường dẫn tệp sao lưu không hợp lệ.');
  }
  await db.backup(resolvedDest);
}

export function validateSqliteFile(filePath: string): { ok: true; stats: SqliteStats } | { ok: false; error: string } {
  if (!fs.existsSync(filePath)) {
    return { ok: false, error: 'Không tìm thấy tệp cơ sở dữ liệu.' };
  }
  const stat = fs.statSync(filePath);
  if (stat.size < 100) {
    return { ok: false, error: 'Tệp SQLite quá nhỏ hoặc không hợp lệ.' };
  }

  const fd = fs.openSync(filePath, 'r');
  try {
    const header = Buffer.alloc(16);
    const bytesRead = fs.readSync(fd, header, 0, 16, 0);
    if (bytesRead < 16 || !header.equals(SQLITE_HEADER_MAGIC)) {
      return { ok: false, error: 'Tệp tải lên không đúng định dạng SQLite 3 (.db).' };
    }
  } finally {
    fs.closeSync(fd);
  }

  let tempDb: Database.Database | null = null;
  try {
    tempDb = new Database(filePath, { readonly: true, fileMustExist: true });
    const integrity = tempDb.prepare('PRAGMA integrity_check(1)').get() as Record<string, string> | undefined;
    const integrityVal = integrity ? Object.values(integrity)[0] : '';
    if (String(integrityVal).toLowerCase() !== 'ok') {
      return { ok: false, error: 'Tệp SQLite bị hỏng (kiểm tra tính toàn vẹn thất bại).' };
    }

    const tables = tempDb
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
      .all() as Array<{ name: string }>;
    const tableSet = new Set(tables.map((t) => t.name));
    const requiredTables = ['users', 'subjects', 'exams', 'attempts'];
    for (const reqTable of requiredTables) {
      if (!tableSet.has(reqTable)) {
        return { ok: false, error: `Tệp SQLite thiếu bảng dữ liệu bắt buộc (${reqTable}).` };
      }
    }
    if (!tableSet.has('exam_questions') && !tableSet.has('questions')) {
      return { ok: false, error: 'Tệp SQLite thiếu bảng câu hỏi (exam_questions).' };
    }

    const countOf = (table: string): number => {
      const row = tempDb!.prepare(`SELECT COUNT(*) as cnt FROM ${table}`).get() as { cnt: number };
      return Number(row?.cnt || 0);
    };

    const eqHasContent = tableSet.has('exam_questions')
      ? (tempDb.prepare('PRAGMA table_info(exam_questions)').all() as Array<{ name: string }>).some(
          (c) => c.name === 'content'
        )
      : false;
    const questionCount = eqHasContent
      ? countOf('exam_questions')
      : tableSet.has('questions')
        ? countOf('questions')
        : countOf('exam_questions');

    return {
      ok: true,
      stats: {
        users: countOf('users'),
        subjects: countOf('subjects'),
        questions: questionCount,
        exams: countOf('exams'),
        attempts: countOf('attempts'),
      },
    };
  } catch {
    return { ok: false, error: 'Không thể mở hoặc đọc cấu trúc tệp SQLite này.' };
  } finally {
    if (tempDb) {
      try {
        tempDb.close();
      } catch {
        // ignore close error
      }
    }
  }
}

function formatBackupTimestamp(date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}-${pad(
    date.getUTCHours()
  )}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}`;
}

export async function restoreSqliteFromFile(
  srcPath: string
): Promise<{ preRestoreFilename: string; stats: SqliteStats }> {
  const check = validateSqliteFile(srcPath);
  if (!check.ok) {
    throw new Error(check.error);
  }

  if (!fs.existsSync(BACKUPS_DIR)) {
    fs.mkdirSync(BACKUPS_DIR, { recursive: true });
  }

  const preRestoreFilename = `pre-restore-${formatBackupTimestamp()}.db`;
  const preRestorePath = path.resolve(BACKUPS_DIR, preRestoreFilename);
  await db.backup(preRestorePath);

  const stagedPath = path.resolve(path.dirname(DB_PATH), `restore-stage-${crypto.randomUUID()}.db`);
  fs.copyFileSync(srcPath, stagedPath);

  try {
    db.close();
  } catch {
    // ignore if already closed
  }

  try {
    const walPath = `${DB_PATH}-wal`;
    const shmPath = `${DB_PATH}-shm`;
    if (fs.existsSync(walPath)) fs.unlinkSync(walPath);
    if (fs.existsSync(shmPath)) fs.unlinkSync(shmPath);
    fs.renameSync(stagedPath, DB_PATH);
  } finally {
    if (fs.existsSync(stagedPath)) {
      try {
        fs.unlinkSync(stagedPath);
      } catch {
        // ignore
      }
    }
    db = new Database(DB_PATH);
    db.pragma('journal_mode = WAL');
    db.pragma('foreign_keys = ON');
    initDatabase();
  }

  return { preRestoreFilename, stats: check.stats };
}

export function getAutoBackupConfig(): AutoBackupConfig {
  const rows = db
    .prepare(
      "SELECT key, value FROM system_settings WHERE key IN ('auto_backup_enabled', 'auto_backup_interval_hours', 'auto_backup_keep_count', 'auto_backup_last_run_at')"
    )
    .all() as Array<{ key: string; value: string }>;
  const map = new Map(rows.map((r) => [r.key, r.value]));
  const intervalParsed = Number(map.get('auto_backup_interval_hours') || 24);
  const keepParsed = Number(map.get('auto_backup_keep_count') || 10);
  const lastRunRaw = (map.get('auto_backup_last_run_at') || '').trim();

  return {
    enabled: map.get('auto_backup_enabled') === 'true',
    intervalHours: Number.isFinite(intervalParsed) && intervalParsed >= 1 && intervalParsed <= 720 ? Math.round(intervalParsed) : 24,
    keepCount: Number.isFinite(keepParsed) && keepParsed >= 1 && keepParsed <= 50 ? Math.round(keepParsed) : 10,
    lastRunAt: lastRunRaw || null,
  };
}

export function saveAutoBackupConfig(config: {
  enabled: boolean;
  intervalHours: number;
  keepCount: number;
  updatedBy?: number | null;
}): AutoBackupConfig {
  const nowIso = new Date().toISOString();
  const cleanInterval = Math.max(1, Math.min(720, Math.round(config.intervalHours)));
  const cleanKeep = Math.max(1, Math.min(50, Math.round(config.keepCount)));

  const upsert = db.prepare(
    `INSERT INTO system_settings (key, value, updated_at, updated_by)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at, updated_by = excluded.updated_by`
  );

  db.transaction(() => {
    upsert.run('auto_backup_enabled', config.enabled ? 'true' : 'false', nowIso, config.updatedBy ?? null);
    upsert.run('auto_backup_interval_hours', String(cleanInterval), nowIso, config.updatedBy ?? null);
    upsert.run('auto_backup_keep_count', String(cleanKeep), nowIso, config.updatedBy ?? null);
  })();

  pruneAutoBackups(cleanKeep);
  return getAutoBackupConfig();
}

export function listBackupFiles(): BackupFileInfo[] {
  if (!fs.existsSync(BACKUPS_DIR)) return [];
  const entries = fs.readdirSync(BACKUPS_DIR, { withFileTypes: true });
  const files: BackupFileInfo[] = [];

  for (const entry of entries) {
    if (!entry.isFile() || !SAFE_BACKUP_FILENAME_RE.test(entry.name)) continue;
    const fullPath = resolveBackupFilePath(entry.name);
    if (!fullPath) continue;
    try {
      const stat = fs.statSync(fullPath);
      const type: BackupFileInfo['type'] = entry.name.startsWith('auto-')
        ? 'auto'
        : entry.name.startsWith('pre-restore-')
          ? 'pre_restore'
          : 'manual';
      files.push({
        filename: entry.name,
        sizeBytes: stat.size,
        createdAt: stat.mtime.toISOString(),
        type,
      });
    } catch {
      // ignore stat errors
    }
  }

  return files.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

function pruneAutoBackups(keepCount: number): void {
  const autoFiles = listBackupFiles().filter((f) => f.type === 'auto');
  if (autoFiles.length <= keepCount) return;
  for (const old of autoFiles.slice(keepCount)) {
    const p = resolveBackupFilePath(old.filename);
    if (p && fs.existsSync(p)) {
      try {
        fs.unlinkSync(p);
      } catch {
        // ignore unlink errors
      }
    }
  }
}

export async function runBackupSnapshot(type: 'auto' | 'manual', updatedBy?: number | null): Promise<BackupFileInfo> {
  if (!fs.existsSync(BACKUPS_DIR)) {
    fs.mkdirSync(BACKUPS_DIR, { recursive: true });
  }
  const prefix = type === 'auto' ? 'auto' : 'manual';
  const filename = `${prefix}-${formatBackupTimestamp()}.db`;
  const destPath = resolveBackupFilePath(filename);
  if (!destPath) {
    throw new Error('Không thể tạo tên tệp sao lưu.');
  }

  await db.backup(destPath);
  const nowIso = new Date().toISOString();

  if (type === 'auto') {
    db.prepare(
      `INSERT INTO system_settings (key, value, updated_at, updated_by)
       VALUES ('auto_backup_last_run_at', ?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at, updated_by = excluded.updated_by`
    ).run(nowIso, nowIso, updatedBy ?? null);
    const cfg = getAutoBackupConfig();
    pruneAutoBackups(cfg.keepCount);
  }

  const stat = fs.statSync(destPath);
  return {
    filename,
    sizeBytes: stat.size,
    createdAt: stat.mtime.toISOString(),
    type,
  };
}

let autoBackupTimer: NodeJS.Timeout | null = null;
let autoBackupRunning = false;

export async function runAutoBackupIfDue(): Promise<void> {
  if (autoBackupRunning) return;
  autoBackupRunning = true;
  try {
    const cfg = getAutoBackupConfig();
    if (!cfg.enabled) return;
    const lastMs = cfg.lastRunAt ? Date.parse(cfg.lastRunAt) : 0;
    const intervalMs = cfg.intervalHours * 60 * 60 * 1000;
    if (!lastMs || Date.now() - lastMs >= intervalMs) {
      await runBackupSnapshot('auto', null);
    }
  } catch (err) {
    console.warn('[AutoBackup] Failed:', err instanceof Error ? err.message : err);
  } finally {
    autoBackupRunning = false;
  }
}

export function startAutoBackupScheduler(): void {
  if (autoBackupTimer) return;
  // Check every 5 minutes
  autoBackupTimer = setInterval(() => {
    void runAutoBackupIfDue();
  }, 5 * 60 * 1000);
  if (typeof autoBackupTimer.unref === 'function') {
    autoBackupTimer.unref();
  }
  // Initial check 10s after boot
  const bootTimer = setTimeout(() => {
    void runAutoBackupIfDue();
  }, 10_000);
  if (typeof bootTimer.unref === 'function') {
    bootTimer.unref();
  }
}

