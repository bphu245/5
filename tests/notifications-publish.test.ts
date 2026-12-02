import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { formatNotificationDisplay } from '../src/lib/notifications.ts';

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
    topic: 'Đại số',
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

test('exam publish flows, deduplication, cleanup, multi-language formatting, and strict student authorization', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'khaothi-notif-test-'));
  process.env.KHAOTHI_DATA_DIR = tmpDir;

  const { db, initDatabase } = await import('../server/db.ts');
  const { registerRoutes } = await import('../server/routes.ts');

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
    // 1. Bootstrap admin + starter accounts (teacher, studentA1, studentA2, studentB)
    const boot = await apiReq(baseUrl, 'POST', '/api/auth/bootstrap-admin', null, {
      username: 'admin1',
      full_name: 'Quản trị viên',
      password: 'Password123',
      starter_accounts: [
        { username: 'teacher1', full_name: 'Giáo viên 1', password: 'Password123', role: 'teacher' },
        { username: 'studenta1', full_name: 'Học sinh A1', password: 'Password123', role: 'student' },
        { username: 'studenta2', full_name: 'Học sinh A2', password: 'Password123', role: 'student' },
        { username: 'studentb1', full_name: 'Học sinh B1', password: 'Password123', role: 'student' },
      ],
    });
    assert.equal(boot.status, 201);
    const adminToken = boot.data.token as string;

    const loginTeacher = await apiReq(baseUrl, 'POST', '/api/auth/login', null, {
      username: 'teacher1',
      password: 'Password123',
    });
    assert.equal(loginTeacher.status, 200);
    const teacherToken = loginTeacher.data.token as string;

    const loginA1 = await apiReq(baseUrl, 'POST', '/api/auth/login', null, {
      username: 'studenta1',
      password: 'Password123',
    });
    assert.equal(loginA1.status, 200);
    const a1Token = loginA1.data.token as string;
    const a1Id = loginA1.data.user.id as number;

    const loginA2 = await apiReq(baseUrl, 'POST', '/api/auth/login', null, {
      username: 'studenta2',
      password: 'Password123',
    });
    assert.equal(loginA2.status, 200);
    const a2Token = loginA2.data.token as string;

    const loginB1 = await apiReq(baseUrl, 'POST', '/api/auth/login', null, {
      username: 'studentb1',
      password: 'Password123',
    });
    assert.equal(loginB1.status, 200);
    const b1Token = loginB1.data.token as string;

    // 2. Create subject + Class A + Class B
    const subRes = await apiReq(baseUrl, 'POST', '/api/subjects', adminToken, { name: 'Toán học' });
    assert.equal(subRes.status, 201);
    const subjectId = subRes.data.subject.id as number;

    const classARes = await apiReq(baseUrl, 'POST', '/api/classes', teacherToken, {
      name: 'Lớp 10A1',
      subject_id: subjectId,
    });
    assert.equal(classARes.status, 201);
    const classAId = classARes.data.classroom.id as number;

    const classBRes = await apiReq(baseUrl, 'POST', '/api/classes', teacherToken, {
      name: 'Lớp 10B1',
      subject_id: subjectId,
    });
    assert.equal(classBRes.status, 201);
    const classBId = classBRes.data.classroom.id as number;

    // Enroll studentA1 & studentA2 in Class A; studentB1 in Class B
    assert.equal(
      (await apiReq(baseUrl, 'POST', `/api/classes/${classAId}/members`, teacherToken, { username: 'studenta1' })).status,
      200
    );
    assert.equal(
      (await apiReq(baseUrl, 'POST', `/api/classes/${classAId}/members`, teacherToken, { username: 'studenta2' })).status,
      200
    );
    assert.equal(
      (await apiReq(baseUrl, 'POST', `/api/classes/${classBId}/members`, teacherToken, { username: 'studentb1' })).status,
      200
    );

    const openIso = new Date(Date.now() - 60 * 60 * 1000).toISOString();
    const closeIso = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

    // 3. Flow A (ExamBuilderModal / ExamUploadWordExcelModal): Save Draft -> NO notification
    const draftRes = await apiReq(baseUrl, 'POST', '/api/exams', teacherToken, {
      title: 'Đề kiểm tra Giữa kỳ 1',
      subject_id: subjectId,
      duration_min: 45,
      start_at: openIso,
      end_at: closeIso,
      is_published: false,
      is_public: false,
      class_ids: [classAId],
      questions: [makeQuestion('Draft1')],
    });
    assert.equal(draftRes.status, 201);
    const exam1Id = draftRes.data.exam.id as number;

    let a1Notifs = await apiReq(baseUrl, 'GET', '/api/notifications', a1Token);
    let a2Notifs = await apiReq(baseUrl, 'GET', '/api/notifications', a2Token);
    let b1Notifs = await apiReq(baseUrl, 'GET', '/api/notifications', b1Token);
    assert.equal(a1Notifs.data.notifications.length, 0);
    assert.equal(a2Notifs.data.notifications.length, 0);
    assert.equal(b1Notifs.data.notifications.length, 0);

    // 4. Transition Draft -> Published via PUT /api/exams/:id
    const pub1Res = await apiReq(baseUrl, 'PUT', `/api/exams/${exam1Id}`, teacherToken, {
      is_published: true,
      class_ids: [classAId],
      is_public: false,
    });
    assert.equal(pub1Res.status, 200);

    a1Notifs = await apiReq(baseUrl, 'GET', '/api/notifications', a1Token);
    a2Notifs = await apiReq(baseUrl, 'GET', '/api/notifications', a2Token);
    b1Notifs = await apiReq(baseUrl, 'GET', '/api/notifications', b1Token);
    assert.equal(a1Notifs.data.notifications.length, 1);
    assert.equal(a1Notifs.data.unreadCount, 1);
    assert.equal(a2Notifs.data.notifications.length, 1);
    assert.equal(a2Notifs.data.unreadCount, 1);
    assert.equal(b1Notifs.data.notifications.length, 0, 'Student in Class B must NOT receive Class A notification');

    const notif1 = a1Notifs.data.notifications[0];
    assert.equal(notif1.type, 'exam_assigned');
    assert.equal(notif1.exam_id, exam1Id);
    assert.equal(notif1.class_id, classAId);
    assert.equal(notif1.link, `/de-thi/${exam1Id}`);
    assert.equal(notif1.title, 'Bài thi mới: Đề kiểm tra Giữa kỳ 1');
    assert.ok(notif1.body.includes('Lớp 10A1'));
    assert.ok(notif1.body.includes('45 phút'));
    assert.equal(notif1.metadata.examTitle, 'Đề kiểm tra Giữa kỳ 1');
    assert.equal(notif1.metadata.className, 'Lớp 10A1');
    assert.equal(notif1.metadata.durationMin, 45);
    assert.equal(notif1.metadata.openAt, openIso);
    assert.equal(notif1.metadata.closeAt, closeIso);
    assert.ok(notif1.created_at);

    // 5. Edit already-published exam -> NO duplicate notification
    const editPubRes = await apiReq(baseUrl, 'PUT', `/api/exams/${exam1Id}`, teacherToken, {
      title: 'Đề kiểm tra Giữa kỳ 1 (Đã cập nhật)',
      is_published: true,
      class_ids: [classAId],
      is_public: false,
    });
    assert.equal(editPubRes.status, 200);

    a1Notifs = await apiReq(baseUrl, 'GET', '/api/notifications', a1Token);
    assert.equal(a1Notifs.data.notifications.length, 1, 'Editing published exam must not create duplicate notification');
    assert.equal(a1Notifs.data.notifications[0].metadata.examTitle, 'Đề kiểm tra Giữa kỳ 1 (Đã cập nhật)');
    assert.equal(a1Notifs.data.notifications[0].is_read, 0);

    // 6. Security check: Student B cannot read/mark Student A's notification or view Class A exam entry
    const crossRead = await apiReq(baseUrl, 'POST', `/api/notifications/${notif1.id}/read`, b1Token);
    assert.equal(crossRead.status, 404);
    const crossEntry = await apiReq(baseUrl, 'GET', `/api/exams/${exam1Id}/entry`, b1Token);
    assert.equal(crossEntry.status, 403);

    // 7. Unpublish via PUT /api/exams/:id -> deletes/hides notifications
    const unpubRes = await apiReq(baseUrl, 'PUT', `/api/exams/${exam1Id}`, teacherToken, {
      is_published: false,
    });
    assert.equal(unpubRes.status, 200);
    a1Notifs = await apiReq(baseUrl, 'GET', '/api/notifications', a1Token);
    assert.equal(a1Notifs.data.notifications.length, 0);
    assert.equal(a1Notifs.data.unreadCount, 0);

    // 8. Flow B (ClassExamsTab): Publish draft via PATCH /api/classes/:id/exams/:examId (inherits exam dates!)
    const patchPubRes = await apiReq(baseUrl, 'PATCH', `/api/classes/${classAId}/exams/${exam1Id}`, teacherToken, {
      is_published: true,
    });
    assert.equal(patchPubRes.status, 200);
    a1Notifs = await apiReq(baseUrl, 'GET', '/api/notifications', a1Token);
    b1Notifs = await apiReq(baseUrl, 'GET', '/api/notifications', b1Token);
    assert.equal(a1Notifs.data.notifications.length, 1);
    assert.equal(a1Notifs.data.notifications[0].metadata.openAt, openIso);
    assert.equal(a1Notifs.data.notifications[0].metadata.closeAt, closeIso);
    assert.equal(b1Notifs.data.notifications.length, 0);

    // 9. Flow C (ClassExamsTab assign existing published exam): POST /api/classes/:id/exams (to Class B with empty override -> inherits exam open/close)
    const assignBRes = await apiReq(baseUrl, 'POST', `/api/classes/${classBId}/exams`, teacherToken, {
      exam_id: exam1Id,
      open_at: '',
      close_at: '',
    });
    assert.equal(assignBRes.status, 201);
    b1Notifs = await apiReq(baseUrl, 'GET', '/api/notifications', b1Token);
    assert.equal(b1Notifs.data.notifications.length, 1);
    assert.equal(b1Notifs.data.notifications[0].link, `/de-thi/${exam1Id}`);
    assert.ok(b1Notifs.data.notifications[0].title.startsWith('Bài thi mới: '));
    assert.equal(b1Notifs.data.notifications[0].metadata.className, 'Lớp 10B1');
    assert.equal(b1Notifs.data.notifications[0].metadata.openAt, openIso);
    assert.equal(b1Notifs.data.notifications[0].metadata.closeAt, closeIso);

    // Unassign from Class B -> notification cleaned up for Student B only, Student A unaffected
    const unassignBRes = await apiReq(baseUrl, 'DELETE', `/api/classes/${classBId}/exams/${exam1Id}`, teacherToken);
    assert.equal(unassignBRes.status, 200);
    b1Notifs = await apiReq(baseUrl, 'GET', '/api/notifications', b1Token);
    a1Notifs = await apiReq(baseUrl, 'GET', '/api/notifications', a1Token);
    assert.equal(b1Notifs.data.notifications.length, 0);
    assert.equal(a1Notifs.data.notifications.length, 1);

    // 10. Flow D (ClassUploadAssignWizardModal): POST /api/classes/:id/exams/upload-and-assign (targeted to studentA1 only)
    const uploadAssignRes = await apiReq(
      baseUrl,
      'POST',
      `/api/classes/${classAId}/exams/upload-and-assign`,
      teacherToken,
      {
        title: 'Đề luyện tập Upload Class A',
        subject_id: subjectId,
        duration_min: 30,
        open_at: openIso,
        close_at: closeIso,
        target_mode: 'selected',
        target_student_ids: [a1Id],
        items: [makeQuestion('Upload1')],
      }
    );
    assert.equal(uploadAssignRes.status, 201);
    const exam2Id = uploadAssignRes.data.exam.id as number;

    a1Notifs = await apiReq(baseUrl, 'GET', '/api/notifications', a1Token);
    a2Notifs = await apiReq(baseUrl, 'GET', '/api/notifications', a2Token);
    b1Notifs = await apiReq(baseUrl, 'GET', '/api/notifications', b1Token);
    assert.equal(a1Notifs.data.notifications.length, 2, 'Newest first: exam2 then exam1');
    assert.equal(a1Notifs.data.notifications[0].exam_id, exam2Id);
    assert.equal(a1Notifs.data.notifications[0].title, 'Bài thi mới: Đề luyện tập Upload Class A');
    assert.equal(a1Notifs.data.notifications[0].link, `/de-thi/${exam2Id}`);
    assert.ok(a1Notifs.data.notifications[0].body.includes('30 phút'));
    assert.equal(a1Notifs.data.notifications[0].is_read, 0);
    assert.equal(a1Notifs.data.unreadCount, 2);
    assert.equal(a2Notifs.data.notifications.length, 1, 'Non-targeted studentA2 must not get targeted notification');
    assert.equal(b1Notifs.data.notifications.length, 0);

    // 11. Student Overview card sync + individual mark-read + entry navigation + read-all
    const overviewA1 = await apiReq(baseUrl, 'GET', '/api/student/overview', a1Token);
    assert.equal(overviewA1.status, 200);
    assert.equal(overviewA1.data.unreadNotificationCount, 2);
    assert.equal(overviewA1.data.examNotifications.length, 2);

    const overviewB1 = await apiReq(baseUrl, 'GET', '/api/student/overview', b1Token);
    assert.equal(overviewB1.status, 200);
    assert.equal(overviewB1.data.examNotifications.length, 0);

    // Click top notification -> mark read -> open exam entry
    const topNotifId = a1Notifs.data.notifications[0].id as number;
    const readOneRes = await apiReq(baseUrl, 'POST', `/api/notifications/${topNotifId}/read`, a1Token);
    assert.equal(readOneRes.status, 200);
    assert.equal(readOneRes.data.unreadCount, 1);

    const entryA1 = await apiReq(baseUrl, 'GET', `/api/exams/${exam2Id}/entry`, a1Token);
    assert.equal(entryA1.status, 200);
    assert.equal(entryA1.data.exam.id, exam2Id);

    // Mark all read for studentA1
    const readAllA1 = await apiReq(baseUrl, 'POST', '/api/notifications/read-all', a1Token);
    assert.equal(readAllA1.status, 200);
    assert.equal(readAllA1.data.unreadCount, 0);

    // Verify studentA2 still has 1 unread notification
    a2Notifs = await apiReq(baseUrl, 'GET', '/api/notifications', a2Token);
    assert.equal(a2Notifs.data.unreadCount, 1);

    // 12. Delete exam2 -> notification cleaned up
    const delExam2 = await apiReq(baseUrl, 'DELETE', `/api/exams/${exam2Id}`, teacherToken);
    assert.equal(delExam2.status, 200);
    a1Notifs = await apiReq(baseUrl, 'GET', '/api/notifications', a1Token);
    assert.equal(a1Notifs.data.notifications.length, 1);
    assert.equal(a1Notifs.data.notifications[0].exam_id, exam1Id);

    // 13. Multi-language (vi / en / es) formatting verification using real locale JSON files
    for (const lang of ['vi', 'en', 'es'] as const) {
      const localeJson = JSON.parse(
        fs.readFileSync(path.join(process.cwd(), 'src', 'locales', `${lang}.json`), 'utf8')
      );
      const t = (key: string, params?: Record<string, string | number>) => {
        const parts = key.split('.');
        let cur: any = localeJson;
        for (const p of parts) cur = cur?.[p];
        assert.equal(typeof cur, 'string', `Missing translation key ${key} in ${lang}.json`);
        return String(cur).replace(/\{\{(\w+)\}\}/g, (_, k) => String(params?.[k] ?? ''));
      };
      const formatted = formatNotificationDisplay(a1Notifs.data.notifications[0], t, (iso) => iso.slice(0, 16));
      assert.ok(formatted.title.includes('Đề kiểm tra Giữa kỳ 1 (Đã cập nhật)'));
      assert.ok(formatted.body.includes('Lớp 10A1'));
      assert.ok(formatted.body.includes('45'));
      assert.ok(formatted.scheduleLabel.includes(openIso.slice(0, 16)));
      assert.ok(formatted.scheduleLabel.includes(closeIso.slice(0, 16)));
    }

    // 14. Real-time SSE notification stream: Class A student receives live push on publish; Class B student does not
    const sseControllerA = new AbortController();
    const sseResA = await fetch(`${baseUrl}/api/notifications/stream`, {
      headers: { Authorization: `Bearer ${a1Token}`, Accept: 'text/event-stream' },
      signal: sseControllerA.signal,
    });
    assert.equal(sseResA.status, 200);
    assert.ok(sseResA.body);

    const sseReaderA = sseResA.body.getReader();
    const decoder = new TextDecoder();
    let sseBufA = '';

    const waitForSseEvent = async (
      reader: ReadableStreamDefaultReader<Uint8Array>,
      expectedSubstring: string,
      timeoutMs = 2500
    ): Promise<boolean> => {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        const chunkPromise = reader.read();
        const timerPromise = new Promise<{ timeout: true }>((resolve) =>
          setTimeout(() => resolve({ timeout: true }), Math.max(20, deadline - Date.now()))
        );
        const raced = await Promise.race([chunkPromise, timerPromise]);
        if ('timeout' in raced) break;
        if (raced.done) break;
        sseBufA += decoder.decode(raced.value, { stream: true });
        if (sseBufA.includes(expectedSubstring)) return true;
      }
      return false;
    };

    try {
      const gotConnected = await waitForSseEvent(sseReaderA, '"type":"connected"');
      assert.ok(gotConnected, 'SSE stream should emit initial connected event');
      assert.ok(sseBufA.includes('event: notifications'));

      // Teacher publishes a new exam to Class A while SSE stream is open
      const liveExamRes = await apiReq(baseUrl, 'POST', '/api/exams', teacherToken, {
        title: 'Đề Live Realtime Class A',
        subject_id: subjectId,
        duration_min: 20,
        is_published: true,
        is_public: false,
        class_ids: [classAId],
        questions: [makeQuestion('LiveSSE')],
      });
      assert.equal(liveExamRes.status, 201);
      const liveExamId = liveExamRes.data.exam.id as number;

      const gotRefresh = await waitForSseEvent(sseReaderA, '"type":"refresh"');
      assert.ok(gotRefresh, 'SSE stream for in-class student should receive notifications refresh event');

      // Verify studentB1 still receives NO notification from Class A live publish
      b1Notifs = await apiReq(baseUrl, 'GET', '/api/notifications', b1Token);
      assert.equal(b1Notifs.data.notifications.length, 0);

      // Verify deleting liveExam cleans up its notifications
      const delLive = await apiReq(baseUrl, 'DELETE', `/api/exams/${liveExamId}`, teacherToken);
      assert.equal(delLive.status, 200);
    } finally {
      sseControllerA.abort();
      await sseReaderA.cancel().catch(() => {});
    }

    // 15. Leaving Class A removes Class A exam notifications for that student only
    const leaveARes = await apiReq(baseUrl, 'POST', `/api/classes/${classAId}/leave`, a1Token);
    assert.equal(leaveARes.status, 200);
    a1Notifs = await apiReq(baseUrl, 'GET', '/api/notifications', a1Token);
    assert.equal(a1Notifs.data.notifications.length, 0, 'Leaving class should clean up class exam notifications');
    a2Notifs = await apiReq(baseUrl, 'GET', '/api/notifications', a2Token);
    assert.equal(a2Notifs.data.notifications.length, 1, 'Remaining classmates keep their notifications');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
