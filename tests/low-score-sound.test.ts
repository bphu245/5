import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  LOW_SCORE_SOUND_SRC,
  LOW_SCORE_SOUND_VOLUME,
  getLowScoreSoundPreference,
  playLowScoreSound,
  preloadLowScoreSound,
  setLowScoreSoundPreference,
  shouldTriggerLowScoreSound,
} from '../src/lib/lowScoreSound.ts';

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

function makeScaledQuestion(label: string, points = 5) {
  return {
    content: `Câu hỏi ${label}: 2 + 2 bằng mấy?`,
    topic: 'Số học',
    difficulty: 'easy',
    question_type: 'single_choice',
    points,
    options: [
      { content: '4', is_correct: true },
      { content: '3', is_correct: false },
      { content: '5', is_correct: false },
      { content: '6', is_correct: false },
    ],
  };
}

test('low-score sound asset, localStorage preference, browser autoplay fallback, and trigger rules', async () => {
  // 1. Asset exists in public/sounds/cat-laugh.mp3
  const audioFilePath = path.resolve(process.cwd(), 'public', 'sounds', 'cat-laugh.mp3');
  assert.equal(fs.existsSync(audioFilePath), true, 'public/sounds/cat-laugh.mp3 must exist');
  const stats = fs.statSync(audioFilePath);
  assert.ok(stats.size > 10_000, 'cat-laugh.mp3 should be a valid non-empty audio file');

  // 2. localStorage preference defaults ON and persists per user
  const backing = new Map<string, string>();
  const mockStorage = {
    getItem: (key: string) => backing.get(key) ?? null,
    setItem: (key: string, value: string) => {
      backing.set(key, value);
    },
  };

  assert.equal(getLowScoreSoundPreference(101, mockStorage), true);
  setLowScoreSoundPreference(false, 101, mockStorage);
  assert.equal(getLowScoreSoundPreference(101, mockStorage), false);
  assert.equal(getLowScoreSoundPreference(202, mockStorage), true);
  setLowScoreSoundPreference(true, 101, mockStorage);
  assert.equal(getLowScoreSoundPreference(101, mockStorage), true);

  // 3. Trigger rules: student vs teacher/admin, fresh submit vs history/reload, threshold, hidden score, toggle off
  assert.equal(
    shouldTriggerLowScoreSound({
      role: 'student',
      justSubmitted: true,
      scoreHidden: false,
      score10: 4.9,
      passThreshold: 5,
      enabled: true,
    }),
    true
  );
  assert.equal(
    shouldTriggerLowScoreSound({
      role: 'student',
      justSubmitted: true,
      scoreHidden: false,
      score10: 5.0,
      passThreshold: 5,
      enabled: true,
    }),
    false
  );
  assert.equal(
    shouldTriggerLowScoreSound({
      role: 'student',
      justSubmitted: true,
      scoreHidden: false,
      score10: 8.5,
      passThreshold: 5,
      enabled: true,
    }),
    false
  );
  assert.equal(
    shouldTriggerLowScoreSound({
      role: 'student',
      justSubmitted: false, // Opening from History or reloading page
      scoreHidden: false,
      score10: 2.0,
      passThreshold: 5,
      enabled: true,
    }),
    false
  );
  assert.equal(
    shouldTriggerLowScoreSound({
      role: 'teacher',
      justSubmitted: true,
      scoreHidden: false,
      score10: 1.0,
      passThreshold: 5,
      enabled: true,
    }),
    false
  );
  assert.equal(
    shouldTriggerLowScoreSound({
      role: 'admin',
      justSubmitted: true,
      scoreHidden: false,
      score10: 1.0,
      passThreshold: 5,
      enabled: true,
    }),
    false
  );
  assert.equal(
    shouldTriggerLowScoreSound({
      role: 'student',
      justSubmitted: true,
      scoreHidden: false,
      score10: 2.0,
      passThreshold: 5,
      enabled: false,
    }),
    false
  );
  assert.equal(
    shouldTriggerLowScoreSound({
      role: 'student',
      justSubmitted: true,
      scoreHidden: true,
      score10: 2.0,
      passThreshold: 5,
      enabled: true,
    }),
    false
  );

  // 4. Browser Audio preload & autoplay-blocked safe handling
  let loadCalls = 0;
  let playCalls = 0;
  let createdSrc = '';
  let lastAudioInstance: any = null;

  class MockAudio {
    src: string;
    preload = '';
    volume = 1;
    currentTime = 5;
    readyState = 0;
    constructor(src: string) {
      this.src = src;
      createdSrc = src;
      lastAudioInstance = this;
    }
    load() {
      loadCalls += 1;
    }
    pause() {}
    play() {
      playCalls += 1;
      return Promise.reject(new Error('NotAllowedError: play() failed because user did not interact'));
    }
  }

  const prevWindow = (globalThis as any).window;
  const prevAudio = (globalThis as any).Audio;
  try {
    (globalThis as any).window = {};
    (globalThis as any).Audio = MockAudio;

    preloadLowScoreSound();
    assert.equal(createdSrc, LOW_SCORE_SOUND_SRC);
    assert.equal(loadCalls, 1);
    assert.equal(lastAudioInstance.preload, 'auto');
    assert.equal(lastAudioInstance.volume, LOW_SCORE_SOUND_VOLUME);

    // Must not throw or cause unhandled rejection when play() rejects
    assert.doesNotThrow(() => playLowScoreSound());
    assert.equal(playCalls, 1);
    assert.equal(lastAudioInstance.currentTime, 0);
    assert.equal(lastAudioInstance.volume, 0.10);
  } finally {
    if (prevWindow === undefined) delete (globalThis as any).window;
    else (globalThis as any).window = prevWindow;
    if (prevAudio === undefined) delete (globalThis as any).Audio;
    else (globalThis as any).Audio = prevAudio;
  }
});

test('end-to-end student exam submissions: low score triggers once, high score stays silent, teacher review stays silent', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'khaothi-sound-test-'));
  process.env.KHAOTHI_DATA_DIR = tmpDir;

  const { initDatabase } = await import('../server/db.ts');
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
    const boot = await apiReq(baseUrl, 'POST', '/api/auth/bootstrap-admin', null, {
      username: 'admin_s',
      full_name: 'Admin Sound Test',
      password: 'Password123',
      starter_accounts: [
        { username: 'teacher_s', full_name: 'Teacher Sound', password: 'Password123', role: 'teacher' },
        { username: 'student_s', full_name: 'Student Sound', password: 'Password123', role: 'student' },
      ],
    });
    assert.equal(boot.status, 201);

    const teacherLogin = await apiReq(baseUrl, 'POST', '/api/auth/login', null, {
      username: 'teacher_s',
      password: 'Password123',
    });
    assert.equal(teacherLogin.status, 200);
    const teacherToken = teacherLogin.data.token as string;

    const studentLogin = await apiReq(baseUrl, 'POST', '/api/auth/login', null, {
      username: 'student_s',
      password: 'Password123',
    });
    assert.equal(studentLogin.status, 200);
    const studentToken = studentLogin.data.token as string;

    const adminLogin = await apiReq(baseUrl, 'POST', '/api/auth/login', null, {
      username: 'admin_s',
      password: 'Password123',
    });
    const adminToken = adminLogin.data.token as string;

    const subjectRes = await apiReq(baseUrl, 'POST', '/api/subjects', adminToken, {
      name: 'Vật lý',
    });
    assert.equal(subjectRes.status, 201);
    const subjectId = subjectRes.data.subject.id as number;

    // 4 questions * 5 points = 20 max score -> tests scale conversion to 0-10 vs pass_score (default 5)
    const examRes = await apiReq(baseUrl, 'POST', '/api/exams', teacherToken, {
      title: 'Đề kiểm tra thang 20',
      subject_id: subjectId,
      duration_min: 30,
      max_attempts: 2,
      is_published: true,
      is_public: true,
      allow_review: true,
      require_fullscreen: false,
      questions: [
        makeScaledQuestion('Q1', 5),
        makeScaledQuestion('Q2', 5),
        makeScaledQuestion('Q3', 5),
        makeScaledQuestion('Q4', 5),
      ],
    });
    assert.equal(examRes.status, 201);
    const examId = examRes.data.exam.id as number;

    // Attempt 1: Low score (1/4 correct -> 5/20 = 2.5/10 < 5/10)
    const startLow = await apiReq(baseUrl, 'POST', `/api/exams/${examId}/start`, studentToken, {});
    assert.equal(startLow.status, 201);
    const lowAttemptId = startLow.data.attempt_id as number;

    const detailLowPre = await apiReq(baseUrl, 'GET', `/api/attempts/${lowAttemptId}`, studentToken);
    assert.equal(detailLowPre.status, 200);
    const lowQuestions = detailLowPre.data.questions as Array<{
      id: number;
      content: string;
      options: Array<{ id: number; content: string }>;
    }>;

    // Answer only first question correctly ('4'), rest wrong ('3')
    for (let i = 0; i < lowQuestions.length; i++) {
      const q = lowQuestions[i];
      const chosen = q.options.find((o) => o.content === (i === 0 ? '4' : '3'))!;
      const ansRes = await apiReq(baseUrl, 'PUT', `/api/attempts/${lowAttemptId}/answer`, studentToken, {
        question_id: q.id,
        option_id: chosen.id,
      });
      assert.equal(ansRes.status, 200);
    }

    const submitLow = await apiReq(baseUrl, 'POST', `/api/attempts/${lowAttemptId}/submit`, studentToken);
    assert.equal(submitLow.status, 200);

    const reviewLow = await apiReq(baseUrl, 'GET', `/api/attempts/${lowAttemptId}`, studentToken);
    assert.equal(reviewLow.status, 200);
    const lowAttempt = reviewLow.data.attempt;
    assert.equal(lowAttempt.max_score, 20);
    assert.equal(lowAttempt.score, 5);
    assert.equal(lowAttempt.final_score_10, 2.5);
    const lowThreshold = lowAttempt.pass_score ?? 5;
    assert.equal(lowThreshold, 5);

    // Immediately after submission -> plays sound
    assert.equal(
      shouldTriggerLowScoreSound({
        role: 'student',
        justSubmitted: true,
        scoreHidden: Boolean(lowAttempt.score_hidden),
        score10: lowAttempt.final_score_10,
        passThreshold: lowThreshold,
        enabled: true,
      }),
      true
    );

    // Reopening from History / Refresh -> silent
    assert.equal(
      shouldTriggerLowScoreSound({
        role: 'student',
        justSubmitted: false,
        scoreHidden: Boolean(lowAttempt.score_hidden),
        score10: lowAttempt.final_score_10,
        passThreshold: lowThreshold,
        enabled: true,
      }),
      false
    );

    // Teacher opening the same low-score attempt -> silent
    const teacherReviewLow = await apiReq(baseUrl, 'GET', `/api/attempts/${lowAttemptId}`, teacherToken);
    assert.equal(teacherReviewLow.status, 200);
    assert.equal(
      shouldTriggerLowScoreSound({
        role: 'teacher',
        justSubmitted: true,
        scoreHidden: Boolean(teacherReviewLow.data.attempt.score_hidden),
        score10: teacherReviewLow.data.attempt.final_score_10,
        passThreshold: lowThreshold,
        enabled: true,
      }),
      false
    );

    // Attempt 2: High score (3/4 correct -> 15/20 = 7.5/10 >= 5/10) -> silent even on fresh submit
    const startHigh = await apiReq(baseUrl, 'POST', `/api/exams/${examId}/start`, studentToken, {});
    assert.equal(startHigh.status, 201);
    const highAttemptId = startHigh.data.attempt_id as number;

    const detailHighPre = await apiReq(baseUrl, 'GET', `/api/attempts/${highAttemptId}`, studentToken);
    assert.equal(detailHighPre.status, 200);
    const highQuestions = detailHighPre.data.questions as Array<{
      id: number;
      options: Array<{ id: number; content: string }>;
    }>;

    for (let i = 0; i < highQuestions.length; i++) {
      const q = highQuestions[i];
      const chosen = q.options.find((o) => o.content === (i < 3 ? '4' : '3'))!;
      const ansRes = await apiReq(baseUrl, 'PUT', `/api/attempts/${highAttemptId}/answer`, studentToken, {
        question_id: q.id,
        option_id: chosen.id,
      });
      assert.equal(ansRes.status, 200);
    }

    const submitHigh = await apiReq(baseUrl, 'POST', `/api/attempts/${highAttemptId}/submit`, studentToken);
    assert.equal(submitHigh.status, 200);

    const reviewHigh = await apiReq(baseUrl, 'GET', `/api/attempts/${highAttemptId}`, studentToken);
    assert.equal(reviewHigh.status, 200);
    const highAttempt = reviewHigh.data.attempt;
    assert.equal(highAttempt.score, 15);
    assert.equal(highAttempt.final_score_10, 7.5);
    assert.equal(
      shouldTriggerLowScoreSound({
        role: 'student',
        justSubmitted: true,
        scoreHidden: Boolean(highAttempt.score_hidden),
        score10: highAttempt.final_score_10,
        passThreshold: highAttempt.pass_score ?? 5,
        enabled: true,
      }),
      false
    );
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
