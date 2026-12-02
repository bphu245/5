import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'path';

interface JsonResponse<T = any> {
  status: number;
  data: T;
}

async function apiReq<T = any>(
  baseUrl: string,
  method: string,
  route: string,
  token?: string | null,
  body?: unknown
): Promise<JsonResponse<T>> {
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${baseUrl}${route}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = (await res.json().catch(() => ({}))) as T;
  return { status: res.status, data };
}

function makeQuestion(label: string) {
  return {
    content: `Câu hỏi ${label}: 1 + 1 bằng mấy?`,
    topic: 'Tin học',
    difficulty: 'easy',
    question_type: 'single_choice',
    points: 1,
    options: [
      { content: '2', is_correct: true },
      { content: '3', is_correct: false },
      { content: '4', is_correct: false },
      { content: '5', is_correct: false },
    ],
  };
}

test('new class members, approvals, upload-and-assign, and backfillOpenExamNotifications create open exam notifications idempotently', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'khaothi-notif-backfill-'));
  process.env.KHAOTHI_DATA_DIR = tmpDir;

  const { db, initDatabase } = await import('../server/db.ts');
  const { registerRoutes, backfillOpenExamNotifications } = await import('../server/routes.ts');

  initDatabase();

  const app = express();
  app.use(express.json({ limit: '5mb' }));
  registerRoutes(app);

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    const boot = await apiReq(baseUrl, 'POST', '/api/auth/bootstrap-admin', null, {
      username: 'admin_bf',
      full_name: 'Admin Backfill',
      password: 'Password123',
      starter_accounts: [
        { username: 'teacher_bf', full_name: 'Teacher BF', password: 'Password123', role: 'teacher' },
        { username: 'hs_add', full_name: 'Học sinh Add', password: 'Password123', role: 'student' },
        { username: 'hs_join', full_name: 'Học sinh Join', password: 'Password123', role: 'student' },
        { username: 'hs_approve', full_name: 'Học sinh Approve', password: 'Password123', role: 'student' },
        { username: 'hs_seeded', full_name: 'Học sinh Seeded', password: 'Password123', role: 'student' },
      ],
    });
    assert.equal(boot.status, 201);
    const adminToken = boot.data.token as string;

    const teacherToken = (
      await apiReq(baseUrl, 'POST', '/api/auth/login', null, { username: 'teacher_bf', password: 'Password123' })
    ).data.token as string;
    const hsAddLogin = await apiReq(baseUrl, 'POST', '/api/auth/login', null, {
      username: 'hs_add',
      password: 'Password123',
    });
    const hsAddToken = hsAddLogin.data.token as string;
    const hsJoinToken = (
      await apiReq(baseUrl, 'POST', '/api/auth/login', null, { username: 'hs_join', password: 'Password123' })
    ).data.token as string;
    const hsApproveLogin = await apiReq(baseUrl, 'POST', '/api/auth/login', null, {
      username: 'hs_approve',
      password: 'Password123',
    });
    const hsApproveToken = hsApproveLogin.data.token as string;
    const hsApproveId = hsApproveLogin.data.user.id as number;
    const hsSeededLogin = await apiReq(baseUrl, 'POST', '/api/auth/login', null, {
      username: 'hs_seeded',
      password: 'Password123',
    });
    const hsSeededToken = hsSeededLogin.data.token as string;
    const hsSeededId = hsSeededLogin.data.user.id as number;

    const subRes = await apiReq(baseUrl, 'POST', '/api/subjects', adminToken, { name: 'Tin học 10' });
    assert.equal(subRes.status, 201);
    const subjectId = subRes.data.subject.id as number;

    // Class "fah" (no approval required) + Class "lopCho" (approval required)
    const fahRes = await apiReq(baseUrl, 'POST', '/api/classes', teacherToken, {
      name: 'fah',
      subject_id: subjectId,
      require_approval: false,
    });
    assert.equal(fahRes.status, 201);
    const fahId = fahRes.data.classroom.id as number;
    const fahCode = fahRes.data.classroom.code as string;

    const lopChoRes = await apiReq(baseUrl, 'POST', '/api/classes', teacherToken, {
      name: 'Lớp Chờ Duyệt',
      subject_id: subjectId,
      require_approval: true,
    });
    assert.equal(lopChoRes.status, 201);
    const lopChoId = lopChoRes.data.classroom.id as number;
    const lopChoCode = lopChoRes.data.classroom.code as string;

    const pastOpenIso = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();
    const futureCloseIso = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
    const pastCloseIso = new Date(Date.now() - 30 * 60 * 1000).toISOString();

    // 1. Teacher uses upload-and-assign on class "fah" BEFORE any student joins (open exam)
    const openUploadRes = await apiReq(
      baseUrl,
      'POST',
      `/api/classes/${fahId}/exams/upload-and-assign`,
      teacherToken,
      {
        title: '3.KT HKI TCNQT TIN 10 7113',
        subject_id: subjectId,
        duration_min: 45,
        open_at: pastOpenIso,
        close_at: futureCloseIso,
        target_mode: 'all',
        items: [makeQuestion('Open1')],
      }
    );
    assert.equal(openUploadRes.status, 201);
    const openExamId = openUploadRes.data.exam.id as number;

    // 2. Teacher also creates a closed exam and a draft exam assigned to "fah"
    const closedRes = await apiReq(baseUrl, 'POST', '/api/exams', teacherToken, {
      title: 'Đề đã đóng',
      subject_id: subjectId,
      duration_min: 30,
      start_at: pastOpenIso,
      end_at: pastCloseIso,
      is_published: true,
      is_public: false,
      class_ids: [fahId],
      questions: [makeQuestion('Closed1')],
    });
    assert.equal(closedRes.status, 201);

    const draftRes = await apiReq(baseUrl, 'POST', '/api/exams', teacherToken, {
      title: 'Đề nháp chưa mở',
      subject_id: subjectId,
      duration_min: 30,
      start_at: pastOpenIso,
      end_at: futureCloseIso,
      is_published: false,
      is_public: false,
      class_ids: [fahId],
      questions: [makeQuestion('DraftOnly')],
    });
    assert.equal(draftRes.status, 201);

    // 3. Add existing student via POST /api/classes/:id/members -> gets open exam notification only
    const addMemberRes = await apiReq(baseUrl, 'POST', `/api/classes/${fahId}/members`, teacherToken, {
      username: 'hs_add',
    });
    assert.equal(addMemberRes.status, 200);
    const hsAddNotifs = await apiReq(baseUrl, 'GET', '/api/notifications', hsAddToken);
    assert.equal(hsAddNotifs.data.notifications.length, 1);
    assert.equal(hsAddNotifs.data.unreadCount, 1);
    assert.equal(hsAddNotifs.data.notifications[0].exam_id, openExamId);
    assert.equal(hsAddNotifs.data.notifications[0].title, 'Bài thi mới: 3.KT HKI TCNQT TIN 10 7113');
    assert.ok(hsAddNotifs.data.notifications[0].body.includes('Lớp fah'));
    assert.ok(hsAddNotifs.data.notifications[0].body.includes('45 phút'));
    assert.equal(hsAddNotifs.data.notifications[0].link, `/de-thi/${openExamId}`);

    // 4. Register new student directly into "fah" via POST /api/classes/:id/register-student
    const regStudentRes = await apiReq(baseUrl, 'POST', `/api/classes/${fahId}/register-student`, teacherToken, {
      username: 'hs_reg_new',
      full_name: 'Học sinh Mới Đăng Ký',
      password: 'Password123',
    });
    assert.equal(regStudentRes.status, 201);
    const regLogin = await apiReq(baseUrl, 'POST', '/api/auth/login', null, {
      username: 'hs_reg_new',
      password: 'Password123',
    });
    assert.equal(regLogin.status, 200);
    const regNotifs = await apiReq(baseUrl, 'GET', '/api/notifications', regLogin.data.token as string);
    assert.equal(regNotifs.data.notifications.length, 1);
    assert.equal(regNotifs.data.notifications[0].exam_id, openExamId);
    assert.equal(regNotifs.data.notifications[0].link, `/de-thi/${openExamId}`);

    // 5. Student joins "fah" by code -> immediately notified for open exam
    const joinFahRes = await apiReq(baseUrl, 'POST', '/api/classes/join', hsJoinToken, { code: fahCode });
    assert.equal(joinFahRes.status, 200);
    const hsJoinNotifs = await apiReq(baseUrl, 'GET', '/api/notifications', hsJoinToken);
    assert.equal(hsJoinNotifs.data.notifications.length, 1);
    assert.equal(hsJoinNotifs.data.notifications[0].exam_id, openExamId);

    // 6. Class requiring approval: assign open exam to lopCho, pending join does NOT notify, approve DOES notify
    const assignChoRes = await apiReq(baseUrl, 'POST', `/api/classes/${lopChoId}/exams`, teacherToken, {
      exam_id: openExamId,
      open_at: pastOpenIso,
      close_at: futureCloseIso,
    });
    assert.equal(assignChoRes.status, 201);

    const joinPendingRes = await apiReq(baseUrl, 'POST', '/api/classes/join', hsApproveToken, { code: lopChoCode });
    assert.equal(joinPendingRes.status, 200);
    assert.equal(joinPendingRes.data.pending, true);
    let approveNotifs = await apiReq(baseUrl, 'GET', '/api/notifications', hsApproveToken);
    assert.equal(approveNotifs.data.notifications.length, 0, 'Pending student must not receive notifications');

    const approveRes = await apiReq(
      baseUrl,
      'PATCH',
      `/api/classes/${lopChoId}/members/${hsApproveId}`,
      teacherToken,
      { action: 'approve' }
    );
    assert.equal(approveRes.status, 200);
    approveNotifs = await apiReq(baseUrl, 'GET', '/api/notifications', hsApproveToken);
    assert.equal(approveNotifs.data.notifications.length, 1);
    assert.equal(approveNotifs.data.notifications[0].link, `/de-thi/${openExamId}`);

    // 7. Backfill test: simulate historical pre-fix enrollment + missing notifications
    db.prepare('INSERT INTO class_members (class_id, user_id, status) VALUES (?, ?, ?)').run(
      fahId,
      hsSeededId,
      'approved'
    );
    const rawBefore = db
      .prepare("SELECT COUNT(*) as cnt FROM notifications WHERE user_id = ? AND type = 'exam_assigned'")
      .get(hsSeededId) as { cnt: number };
    assert.equal(rawBefore.cnt, 0);

    const firstBackfill = backfillOpenExamNotifications();
    assert.equal(firstBackfill, 1, 'Should backfill only the 1 open published exam for hsSeeded');
    const secondBackfill = backfillOpenExamNotifications();
    assert.equal(secondBackfill, 0, 'Backfill must be idempotent on repeated calls');

    const seededNotifs = await apiReq(baseUrl, 'GET', '/api/notifications', hsSeededToken);
    assert.equal(seededNotifs.data.notifications.length, 1);
    assert.equal(seededNotifs.data.unreadCount, 1);
    assert.equal(seededNotifs.data.notifications[0].exam_id, openExamId);
    assert.equal(seededNotifs.data.notifications[0].link, `/de-thi/${openExamId}`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
