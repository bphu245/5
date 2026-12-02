import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import JSZip from 'jszip';
import ExcelJS from 'exceljs';
import {
  parseCombinedQuestionsText,
  parseTrueFalseGroupAnswerString,
  stripLeakedSectionHeaderFromText,
} from '../shared/questionParser.ts';

async function apiReq<T = any>(
  baseUrl: string,
  method: string,
  route: string,
  token?: string | null,
  body?: unknown
): Promise<{ status: number; data: T }> {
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

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

async function createMinimalDocxBuffer(paragraphs: string[]): Promise<Buffer> {
  const zip = new JSZip();
  zip.file(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-officedocument.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`
  );
  zip.file(
    '_rels/.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`
  );
  const pXml = paragraphs
    .map((p) => `<w:p><w:r><w:t xml:space="preserve">${escapeXml(p)}</w:t></w:r></w:p>`)
    .join('');
  zip.file(
    'word/document.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>${pXml}</w:body>
</w:document>`
  );
  return zip.generateAsync({ type: 'nodebuffer' });
}

async function createSampleKeyWorkbookBuffer(): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('DapAn');
  ws.addRow(['Câu', 'Đáp án']);
  // Phần I: Câu 1..5
  ws.addRow([1, 'A']);
  ws.addRow([2, 'B']);
  ws.addRow([3, 'C']);
  ws.addRow([4, 'D']);
  ws.addRow([5, 'B']);
  // Phần II: Câu 1 (compact ĐSĐS) and Câu 2 (sub-rows 2a..2d)
  ws.addRow([1, 'ĐSĐS']);
  ws.addRow(['2a', 'Đ']);
  ws.addRow(['2b', 'Đ']);
  ws.addRow(['2c', 'S']);
  ws.addRow(['2d', 'S']);
  const arr = await wb.xlsx.writeBuffer();
  return Buffer.from(arr);
}

test('parser strips section headers cleanly, detects Phần I/II types, and avoids false positives', () => {
  const raw = [
    'Phần I: Câu trắc nghiệm nhiều phương án lựa chọn. Thí sinh trả lời từ câu 1 đến câu 5. Mỗi câu hỏi thí sinh chỉ chọn một phương án.',
    'Câu 1: Phần mềm hệ thống nào sau đây là hệ điều hành?',
    'A. Windows',
    'B. Word',
    'C. Excel',
    'D. Chrome',
    'Câu 5: Chọn phát biểu đúng về phần tử HTML.',
    'A. Đáp án A5',
    'B. Đáp án B5',
    'Phần II: Câu trắc nghiệm đúng sai. Thí sinh trả lời từ câu 1 đến câu 4.',
    'Trong mỗi ý a, b, c, d ở mỗi câu, thí sinh chọn đúng hoặc sai.',
    'Câu 1: Cho các nhận định về mạng máy tính:',
    'a) LAN là mạng cục bộ.',
    'b) IP là địa chỉ duy nhất toàn cầu cho mọi thiết bị nội bộ.',
    'c) Router dùng để định tuyến gói tin.',
    'd) HTTP hoạt động trên tầng vật lý.',
  ].join('\n');

  const parsed = parseCombinedQuestionsText(raw);
  assert.equal(parsed.length, 3);

  const q1 = parsed[0];
  assert.equal(q1.questionType, 'single_choice');
  assert.ok(q1.sectionHeader?.startsWith('Phần I:'));
  assert.ok(q1.content.includes('Phần mềm hệ thống'));

  const q5 = parsed[1];
  assert.equal(q5.questionType, 'single_choice');
  assert.equal(q5.options.length, 2);
  assert.equal(q5.options[1].text, 'Đáp án B5');
  assert.ok(!q5.options[1].text.includes('Phần II'));

  const tfQ1 = parsed[2];
  assert.equal(tfQ1.questionType, 'true_false_group');
  assert.ok(tfQ1.sectionHeader?.includes('Phần II:'));
  assert.ok(tfQ1.sectionHeader?.includes('chọn đúng hoặc sai'));
  assert.equal(tfQ1.answerConfig?.statements?.length, 4);
  assert.equal(tfQ1.answerConfig?.statements?.[0].text, 'LAN là mạng cục bộ.');
  assert.equal(tfQ1.answerConfig?.statements?.[3].text, 'HTTP hoạt động trên tầng vật lý.');

  assert.equal(
    stripLeakedSectionHeaderFromText(
      'Đáp án B5\nPhần II: Câu trắc nghiệm đúng sai. Thí sinh trả lời từ câu 1 đến câu 4. Trong mỗi ý a, b, c, d ở mỗi câu, thí sinh chọn đúng hoặc sai.'
    ),
    'Đáp án B5'
  );

  assert.deepEqual(parseTrueFalseGroupAnswerString('ĐSĐS'), [true, false, true, false]);
  assert.deepEqual(parseTrueFalseGroupAnswerString('a-Đ, b-S, c-S, d-Đ'), [true, false, false, true]);
  assert.deepEqual(parseTrueFalseGroupAnswerString('T F T F'), [true, false, true, false]);
});

test('all new i18n keys exist in vi, en, and es locales', () => {
  const requiredKeys = [
    'questionBank.types.true_false_group',
    'questionBank.formModal.tfGroupTitle',
    'questionBank.formModal.tfGroupDesc',
    'questionBank.formModal.tfStatementPlaceholder',
    'questionBank.formModal.tfWeightsLabel',
    'questionBank.formModal.validation.needAllTrueFalseStatements',
    'examWorkspace.trueBtn',
    'examWorkspace.falseBtn',
    'examWorkspace.trueFalseGroupHint',
    'examWorkspace.legendPartial',
    'attemptReview.partialScoreBadge',
    'attemptReview.studentChoiceCol',
    'attemptReview.correctAnswerCol',
    'attemptReview.notSelectedLabel',
  ];

  for (const lang of ['vi', 'en', 'es']) {
    const json = JSON.parse(
      fs.readFileSync(path.join(process.cwd(), 'src', 'locales', `${lang}.json`), 'utf8')
    );
    for (const key of requiredKeys) {
      let cur: any = json;
      for (const seg of key.split('.')) cur = cur?.[seg];
      assert.equal(typeof cur, 'string', `Missing key ${key} in ${lang}.json`);
      assert.ok(cur.trim().length > 0, `Empty key ${key} in ${lang}.json`);
    }
  }
});

test('end-to-end Word+Excel upload, DB migration cleanup, anti-cheat stripping, autosave/resume, and 2025 TF scoring', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'khaothi-tfgroup-test-'));
  process.env.KHAOTHI_DATA_DIR = tmpDir;

  const { db, initDatabase } = await import('../server/db.ts');
  const { registerRoutes } = await import('../server/routes.ts');

  initDatabase();

  const app = express();
  app.use(express.json({ limit: '5mb' }));
  registerRoutes(app);

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    // 1. Auth setup: admin + teacher + student
    const boot = await apiReq(baseUrl, 'POST', '/api/auth/bootstrap-admin', null, {
      username: 'admin1',
      full_name: 'Admin',
      password: 'Password123',
      starter_accounts: [
        { username: 'teacher1', full_name: 'Giáo viên 1', password: 'Password123', role: 'teacher' },
        { username: 'student1', full_name: 'Học sinh 1', password: 'Password123', role: 'student' },
      ],
    });
    assert.equal(boot.status, 201);
    const adminToken = boot.data.token as string;

    const teacherToken = (
      await apiReq(baseUrl, 'POST', '/api/auth/login', null, {
        username: 'teacher1',
        password: 'Password123',
      })
    ).data.token as string;

    const studentToken = (
      await apiReq(baseUrl, 'POST', '/api/auth/login', null, {
        username: 'student1',
        password: 'Password123',
      })
    ).data.token as string;

    const subRes = await apiReq(baseUrl, 'POST', '/api/subjects', adminToken, { name: 'Tin học 10' });
    assert.equal(subRes.status, 201);
    const subjectId = subRes.data.subject.id as number;

    const classRes = await apiReq(baseUrl, 'POST', '/api/classes', teacherToken, {
      name: '10A1',
      subject_id: subjectId,
    });
    assert.equal(classRes.status, 201);
    const classId = classRes.data.classroom.id as number;
    assert.equal(
      (await apiReq(baseUrl, 'POST', `/api/classes/${classId}/members`, teacherToken, { username: 'student1' })).status,
      200
    );

    // 2. Real multipart /api/exams/analyze-word-excel upload with Phần I (1..5) + Phần II (1..2)
    const docxBuf = await createMinimalDocxBuffer([
      'Phần I: Câu trắc nghiệm nhiều phương án lựa chọn. Thí sinh trả lời từ câu 1 đến câu 5.',
      'Câu 1: CPU là viết tắt của từ nào?',
      'A. Central Processing Unit',
      'B. Computer Personal Unit',
      'C. Central Power Unit',
      'D. Control Processing Unit',
      'Câu 2: RAM là bộ nhớ gì?',
      'A. Chỉ đọc',
      'B. Truy cập ngẫu nhiên',
      'C. Lưu trữ ngoài',
      'D. Bộ nhớ đệm CPU',
      'Câu 3: Hệ nhị phân dùng các chữ số nào?',
      'A. 1 và 2',
      'B. 0 đến 9',
      'C. 0 và 1',
      'D. A và B',
      'Câu 4: 1 Byte bằng bao nhiêu bit?',
      'A. 2',
      'B. 4',
      'C. 16',
      'D. 8',
      'Câu 5: Đâu là phần mềm ứng dụng?',
      'A. BIOS',
      'B. Trình soạn thảo văn bản',
      'Phần II: Câu trắc nghiệm đúng sai. Thí sinh trả lời từ câu 1 đến câu 2.',
      'Trong mỗi ý a, b, c, d ở mỗi câu, thí sinh chọn đúng hoặc sai.',
      'Câu 1: Phát biểu về thiết bị ngoại vi:',
      'a) Bàn phím là thiết bị vào.',
      'b) Chuột là thiết bị ra.',
      'c) Màn hình là thiết bị ra.',
      'd) Loa là thiết bị vào.',
      'Câu 2: Phát biểu về an toàn thông tin:',
      'a) Mật khẩu mạnh nên gồm chữ hoa, chữ thường, số và ký tự đặc biệt.',
      'b) Không chia sẻ mật khẩu cho người lạ.',
      'c) Luôn nhấp vào mọi đường link lạ.',
      'd) Nên tắt phần mềm diệt virus khi tải file lạ.',
    ]);
    const xlsxBuf = await createSampleKeyWorkbookBuffer();

    const fd = new FormData();
    fd.append(
      'word_file',
      new Blob([new Uint8Array(docxBuf)], {
        type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      }),
      '4.KT_HKI_TIN_10.docx'
    );
    fd.append(
      'excel_file',
      new Blob([new Uint8Array(xlsxBuf)], {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      }),
      'DapAn.xlsx'
    );

    const analyzeRes = await fetch(`${baseUrl}/api/exams/analyze-word-excel`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${teacherToken}` },
      body: fd,
    });
    assert.equal(analyzeRes.status, 200);
    const analyzed = (await analyzeRes.json()) as any;
    assert.equal(analyzed.items.length, 7);

    // Check Q5 Option B did NOT absorb Phần II header
    const q5 = analyzed.items[4];
    assert.equal(q5.questionNumber, 5);
    assert.equal(q5.questionType, 'single_choice');
    assert.equal(q5.options[1].text, 'Trình soạn thảo văn bản');
    assert.equal(q5.options[1].isCorrect, true);
    assert.ok(!q5.options[1].text.includes('Phần II'));

    // Check Phần II Q1 & Q2 are parsed as true_false_group with correct Excel keys
    const tf1 = analyzed.items[5];
    assert.equal(tf1.questionType, 'true_false_group');
    assert.ok(tf1.sectionHeader.includes('Phần II:'));
    assert.equal(tf1.hasBlockingError, false);
    assert.deepEqual(
      tf1.answerConfig.statements.map((s: any) => s.correct),
      [true, false, true, false]
    );

    const tf2 = analyzed.items[6];
    assert.equal(tf2.questionType, 'true_false_group');
    assert.equal(tf2.hasBlockingError, false);
    assert.deepEqual(
      tf2.answerConfig.statements.map((s: any) => s.correct),
      [true, true, false, false]
    );

    // 3. Test DB migration cleanup for previously leaked options & snapshots
    const dirtyExam = await apiReq(baseUrl, 'POST', '/api/exams', teacherToken, {
      title: 'Dirty Existing Exam',
      subject_id: subjectId,
      duration_min: 30,
      is_published: false,
      is_public: false,
      class_ids: [classId],
      questions: [
        {
          content: 'Q5',
          topic: 'Chung',
          difficulty: 'easy',
          question_type: 'single_choice',
          points: 1,
          options: [
            { content: 'Opt A', is_correct: false },
            { content: 'Opt B', is_correct: true },
          ],
        },
      ],
    });
    assert.equal(dirtyExam.status, 201);
    const dirtyExamId = dirtyExam.data.exam.id as number;
    db.prepare(
      `UPDATE exam_question_options SET content = ? WHERE exam_question_id IN (SELECT id FROM exam_questions WHERE exam_id = ?) AND content = 'Opt B'`
    ).run(
      'Opt B\nPhần II: Câu trắc nghiệm đúng sai. Thí sinh trả lời từ câu 1 đến câu 4. Trong mỗi ý a, b, c, d ở mỗi câu, thí sinh chọn đúng hoặc sai.',
      dirtyExamId
    );
    initDatabase();
    const cleanedOptRow = db
      .prepare(
        `SELECT content FROM exam_question_options WHERE exam_question_id IN (SELECT id FROM exam_questions WHERE exam_id = ?) ORDER BY id DESC LIMIT 1`
      )
      .get(dirtyExamId) as { content: string };
    assert.equal(cleanedOptRow.content, 'Opt B');

    // 4. Create Exam via ExamBuilder / Upload with 1 true_false_group question (2 points) -> verify 0%, 10%, 25%, 50%, 100% grading
    const tfExamRes = await apiReq(baseUrl, 'POST', '/api/exams', teacherToken, {
      title: 'Bài kiểm tra Đúng/Sai 2025',
      subject_id: subjectId,
      duration_min: 30,
      max_attempts: 10,
      review_mode: 'after_submit',
      show_score_after_submit: true,
      is_published: true,
      is_public: false,
      class_ids: [classId],
      questions: [
        {
          content: 'Cho các mệnh đề sau:',
          topic: 'Mạng',
          difficulty: 'medium',
          question_type: 'true_false_group',
          points: 2,
          answer_config: {
            section_header: 'Phần II: Câu trắc nghiệm đúng sai.',
            partial_weights: [0.1, 0.25, 0.5, 1],
            statements: [
              { key: 'a', text: 'Ý a đúng', correct: true },
              { key: 'b', text: 'Ý b sai', correct: false },
              { key: 'c', text: 'Ý c đúng', correct: true },
              { key: 'd', text: 'Ý d sai', correct: false },
            ],
          },
          options: [],
        },
      ],
    });
    assert.equal(tfExamRes.status, 201);
    const tfExamId = tfExamRes.data.exam.id as number;

    const testCases: Array<{
      picks: [boolean | null, boolean | null, boolean | null, boolean | null];
      expectedPoints: number;
      expectedScore10: number;
      expectedIsCorrect: boolean;
    }> = [
      { picks: [true, true, false, true], expectedPoints: 0.2, expectedScore10: 1, expectedIsCorrect: false }, // 1/4 = 10%
      { picks: [true, false, false, true], expectedPoints: 0.5, expectedScore10: 2.5, expectedIsCorrect: false }, // 2/4 = 25%
      { picks: [true, false, true, true], expectedPoints: 1.0, expectedScore10: 5, expectedIsCorrect: false }, // 3/4 = 50%
      { picks: [true, false, true, false], expectedPoints: 2.0, expectedScore10: 10, expectedIsCorrect: true }, // 4/4 = 100%
      { picks: [false, true, false, true], expectedPoints: 0, expectedScore10: 0, expectedIsCorrect: false }, // 0/4 = 0%
    ];

    let lastAttemptId = 0;
    for (const tc of testCases) {
      const startRes = await apiReq(baseUrl, 'POST', `/api/exams/${tfExamId}/start`, studentToken, {});
      assert.equal(startRes.status, 201);
      const attemptId = startRes.data.attempt_id as number;
      lastAttemptId = attemptId;

      // RBAC check BEFORE submit: statements[].correct must NEVER be sent to student
      const preSubmitGet = await apiReq(baseUrl, 'GET', `/api/attempts/${attemptId}`, studentToken);
      assert.equal(preSubmitGet.status, 200);
      const qPre = preSubmitGet.data.questions[0];
      assert.equal(qPre.question_type, 'true_false_group');
      assert.equal(qPre.answer_config.section_header, 'Phần II: Câu trắc nghiệm đúng sai.');
      for (const st of qPre.answer_config.statements) {
        assert.equal(Object.prototype.hasOwnProperty.call(st, 'correct'), false, 'correct key leaked before submit!');
      }

      // Partial autosave & resume check
      const savePartial = await apiReq(baseUrl, 'PUT', `/api/attempts/${attemptId}/answer`, studentToken, {
        question_id: qPre.id,
        true_false_answers: [tc.picks[0], null, null, null],
        time_spent_sec: 5,
      });
      assert.equal(savePartial.status, 200);

      const resumeGet = await apiReq(baseUrl, 'GET', `/api/attempts/${attemptId}`, studentToken);
      assert.deepEqual(resumeGet.data.questions[0].true_false_answers, [tc.picks[0], null, null, null]);

      // Save all 4 answers and submit
      const saveAll = await apiReq(baseUrl, 'PUT', `/api/attempts/${attemptId}/answer`, studentToken, {
        question_id: qPre.id,
        true_false_answers: tc.picks,
        time_spent_sec: 12,
      });
      assert.equal(saveAll.status, 200);

      const submitRes = await apiReq(baseUrl, 'POST', `/api/attempts/${attemptId}/submit`, studentToken);
      assert.equal(submitRes.status, 200);
      assert.equal(submitRes.data.score, tc.expectedPoints);
      assert.equal(submitRes.data.final_score_10, tc.expectedScore10);

      // Post-submit review check
      const reviewGet = await apiReq(baseUrl, 'GET', `/api/attempts/${attemptId}`, studentToken);
      assert.equal(reviewGet.status, 200);
      const qPost = reviewGet.data.questions[0];
      assert.equal(qPost.is_correct, tc.expectedIsCorrect);
      assert.equal(qPost.earned_points, tc.expectedPoints);
      assert.deepEqual(qPost.true_false_answers, tc.picks);
      assert.deepEqual(
        qPost.answer_config.statements.map((s: any) => s.correct),
        [true, false, true, false]
      );
    }

    // 5. Teacher results & itemAnalysis compatibility check
    const statsRes = await apiReq(baseUrl, 'GET', `/api/exams/${tfExamId}/results`, teacherToken);
    assert.equal(statsRes.status, 200);
    assert.equal(statsRes.data.summary.total_attempts, 5);
    assert.equal(statsRes.data.itemAnalysis[0].correct_count, 1);

    // 6. Hidden-review exam check: statements[].correct must stay hidden even AFTER submit when review_mode === 'never'
    const hiddenExamRes = await apiReq(baseUrl, 'POST', `/api/exams`, teacherToken, {
      title: 'Ẩn đáp án TF Group',
      subject_id: subjectId,
      duration_min: 15,
      review_mode: 'never',
      is_published: true,
      is_public: false,
      class_ids: [classId],
      questions: [
        {
          content: 'Câu hỏi ẩn đáp án',
          topic: 'Chung',
          difficulty: 'easy',
          question_type: 'true_false_group',
          points: 1,
          answer_config: {
            partial_weights: [0.1, 0.25, 0.5, 1],
            statements: [
              { key: 'a', text: 'S1', correct: true },
              { key: 'b', text: 'S2', correct: false },
              { key: 'c', text: 'S3', correct: true },
              { key: 'd', text: 'S4', correct: false },
            ],
          },
          options: [],
        },
      ],
    });
    assert.equal(hiddenExamRes.status, 201);
    const hExamId = hiddenExamRes.data.exam.id as number;
    const hStart = await apiReq(baseUrl, 'POST', `/api/exams/${hExamId}/start`, studentToken, {});
    assert.equal(hStart.status, 201);
    const hAttemptId = hStart.data.attempt_id as number;
    await apiReq(baseUrl, 'POST', `/api/attempts/${hAttemptId}/submit`, studentToken);
    const hReview = await apiReq(baseUrl, 'GET', `/api/attempts/${hAttemptId}`, studentToken);
    assert.equal(hReview.status, 200);
    assert.equal(hReview.data.attempt.allow_review, false);
    for (const st of hReview.data.questions[0].answer_config.statements) {
      assert.equal(Object.prototype.hasOwnProperty.call(st, 'correct'), false, 'correct leaked when review_mode=never!');
    }
    assert.ok(lastAttemptId > 0);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
