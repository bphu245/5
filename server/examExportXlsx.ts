import ExcelJS from 'exceljs';

const HEADER_FILL: ExcelJS.Fill = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: 'FF1E88E5' },
};

const HEADER_FONT: Partial<ExcelJS.Font> = {
  bold: true,
  color: { argb: 'FFFFFFFF' },
};

const TITLE_FONT: Partial<ExcelJS.Font> = {
  bold: true,
};

const DATA_BORDER: Partial<ExcelJS.Borders> = {
  top: { style: 'thin', color: { argb: 'FF373A43' } },
  left: { style: 'thin', color: { argb: 'FF373A43' } },
  bottom: { style: 'thin', color: { argb: 'FF373A43' } },
  right: { style: 'thin', color: { argb: 'FF373A43' } },
};

const WHITE_SIDE_BORDER: Partial<ExcelJS.Borders> = {
  left: { style: 'thin', color: { argb: 'FFFFFFFF' } },
  right: { style: 'thin', color: { argb: 'FFFFFFFF' } },
};

export interface ExportCanonicalOption {
  id: number;
  content: string;
  is_correct: number;
}

export interface ExportCanonicalQuestion {
  questionId: number;
  points: number;
  questionType: string;
  answerConfig: Record<string, unknown>;
  options: ExportCanonicalOption[];
}

export interface ExportStoredAnswer {
  question_id: number;
  option_id: number | null;
  selected_option_ids_json?: string | null;
  answer_text?: string | null;
  manual_score?: number | null;
}

export interface ExportSnapshotOption {
  id: number;
  content: string;
  is_correct: number;
}

export interface ExportSnapshotQuestion {
  questionId: number;
  question_type?: string;
  answer_config?: Record<string, unknown>;
  points: number;
  options: ExportSnapshotOption[];
}

export interface ExportAttemptRecord {
  id: number;
  user_id: number;
  started_at: string;
  submitted_at: string | null;
  score: number | null;
  raw_score: number | null;
  max_score: number;
  final_score_10: number | null;
  admin_adjusted: number;
  violation_count: number;
  focus_warnings: number;
  full_name: string;
  unit: string;
  class_names: string;
  is_class_member: boolean;
  snapshots: ExportSnapshotQuestion[];
  answers: ExportStoredAnswer[];
}

export interface EvaluateAnswerResult {
  answered: boolean;
  isCorrect: boolean | null;
  earnedPoints: number;
  selectedOptionIds: number[];
  answerText: string;
}

export type EvaluateQuestionAnswerFn = (
  questionType: string,
  options: ExportSnapshotOption[],
  answerConfig: Record<string, unknown>,
  points: number,
  answerRow: ExportStoredAnswer | undefined
) => EvaluateAnswerResult;

export type ExportScoreMode = 'highest' | 'latest' | 'average';

export interface BuildExamXlsxParams {
  examTitle: string;
  maxAttempts: number;
  scoreMode?: ExportScoreMode;
  questions: ExportCanonicalQuestion[];
  completedAttempts: ExportAttemptRecord[];
  evaluateAnswer: EvaluateQuestionAnswerFn;
}

export function cleanStudentFullName(raw: string | null | undefined): string {
  return String(raw ?? '')
    .replace(/[\t\r\n\u0000-\u001F\u007F]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function parseUtcMs(raw: string | null | undefined): number {
  if (!raw) return 0;
  const trimmed = String(raw).trim();
  if (!trimmed) return 0;
  const normalized = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(\.\d+)?$/.test(trimmed)
    ? `${trimmed.replace(' ', 'T')}Z`
    : trimmed;
  const ms = Date.parse(normalized);
  return Number.isFinite(ms) ? ms : 0;
}

export function formatSubmittedAtGmt7(raw: string | null | undefined): string {
  const ms = parseUtcMs(raw);
  if (!ms) return '';
  const gmt7 = new Date(ms + 7 * 60 * 60 * 1000);
  const day = gmt7.getUTCDate();
  const month = gmt7.getUTCMonth() + 1;
  const hh = String(gmt7.getUTCHours()).padStart(2, '0');
  const mm = String(gmt7.getUTCMinutes()).padStart(2, '0');
  return `${day} tháng ${month} lúc ${hh}:${mm}`;
}

export function formatDurationVi(
  startedAt: string | null | undefined,
  submittedAt: string | null | undefined
): string {
  const startMs = parseUtcMs(startedAt);
  const endMs = parseUtcMs(submittedAt);
  if (!startMs || !endMs) return '0 phút 0 giây';
  const totalSec = Math.max(0, Math.round((endMs - startMs) / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${mins} phút ${secs} giây`;
}

function computeScore10(attempt: ExportAttemptRecord): number {
  if (attempt.final_score_10 !== null && attempt.final_score_10 !== undefined && Number.isFinite(Number(attempt.final_score_10))) {
    return Math.round(Number(attempt.final_score_10) * 100) / 100;
  }
  const maxS = Number(attempt.max_score || 0);
  if (maxS > 0 && attempt.score !== null && attempt.score !== undefined && Number.isFinite(Number(attempt.score))) {
    return Math.round(((Number(attempt.score) / maxS) * 10) * 100) / 100;
  }
  return 0;
}

function indexToOptionLetter(idx: number): string {
  if (idx < 0) return '';
  if (idx < 26) return String.fromCharCode(65 + idx);
  return `O${idx + 1}`;
}

function setExamTitleRow(ws: ExcelJS.Worksheet, examTitle: string): void {
  const b1 = ws.getCell('B1');
  b1.value = examTitle;
  b1.font = TITLE_FONT;
  b1.alignment = { horizontal: 'left', vertical: 'middle' };
  ws.getRow(1).height = 22;
}

function styleStandardHeaderRow(
  ws: ExcelJS.Worksheet,
  headers: string[],
  options?: { wrapText?: boolean }
): void {
  const row = ws.getRow(2);
  row.height = options?.wrapText ? 34 : 26;
  for (let c = 1; c <= headers.length; c++) {
    const cell = row.getCell(c);
    cell.value = headers[c - 1];
    cell.fill = HEADER_FILL;
    cell.font = HEADER_FONT;
    cell.alignment = {
      horizontal: 'center',
      vertical: 'middle',
      ...(options?.wrapText ? { wrapText: true } : {}),
    };
  }
}

function styleDataCell(
  cell: ExcelJS.Cell,
  horizontalAlign: 'center' | 'left' = 'center'
): void {
  cell.border = DATA_BORDER;
  cell.alignment = { horizontal: horizontalAlign, vertical: 'middle' };
}

function formatCorrectAnswerForQuestion(q: ExportCanonicalQuestion): string {
  const qt = q.questionType;
  if (qt === 'single_choice' || qt === 'multiple_choice' || qt === 'true_false') {
    const letters = q.options
      .map((opt, idx) => (Number(opt.is_correct) === 1 ? indexToOptionLetter(idx) : null))
      .filter((x): x is string => Boolean(x));
    return letters.join(', ');
  }
  if (qt === 'true_false_group') {
    const statements = Array.isArray(q.answerConfig.statements)
      ? (q.answerConfig.statements as Array<{ key?: string; correct?: unknown }>)
      : [];
    const labels = ['a', 'b', 'c', 'd'];
    return statements
      .slice(0, 4)
      .map((st, idx) => `${st.key || labels[idx]}-${st.correct === true ? 'Đ' : 'S'}`)
      .join(', ');
  }
  if (qt === 'short_answer') {
    const acc = Array.isArray(q.answerConfig.accepted_answers)
      ? q.answerConfig.accepted_answers.map((v) => String(v ?? '').trim()).filter(Boolean)
      : [];
    return acc.join(' / ');
  }
  if (qt === 'fill_blank') {
    const blanks = Array.isArray(q.answerConfig.blanks)
      ? (q.answerConfig.blanks as Array<{ answers?: unknown[] }>)
      : [];
    return blanks
      .map((b) => (Array.isArray(b.answers) && b.answers[0] ? String(b.answers[0]).trim() : ''))
      .filter(Boolean)
      .join(' | ');
  }
  return '';
}

function formatSelectedAnswerCell(
  q: ExportCanonicalQuestion,
  snap: ExportSnapshotQuestion | undefined,
  evalRes: EvaluateAnswerResult
): string {
  if (!evalRes.answered) return '';
  const qt = q.questionType;
  if (qt === 'single_choice' || qt === 'multiple_choice' || qt === 'true_false') {
    const canonicalLetterMap = new Map<number, string>();
    q.options.forEach((opt, idx) => canonicalLetterMap.set(opt.id, indexToOptionLetter(idx)));

    const snapLetterMap = new Map<number, string>();
    (snap?.options || []).forEach((opt, idx) => snapLetterMap.set(opt.id, indexToOptionLetter(idx)));

    const letters = evalRes.selectedOptionIds
      .map((optId) => canonicalLetterMap.get(optId) ?? snapLetterMap.get(optId) ?? '')
      .filter(Boolean);
    const uniqueSorted = Array.from(new Set(letters)).sort();
    return uniqueSorted.join(', ');
  }
  const rawText = String(evalRes.answerText ?? '').trim();
  if (qt === 'true_false_group' && rawText.startsWith('[')) {
    try {
      const parsed = JSON.parse(rawText);
      if (Array.isArray(parsed)) {
        const labels = ['a', 'b', 'c', 'd'];
        return parsed
          .slice(0, 4)
          .map((val, idx) => (typeof val === 'boolean' ? `${labels[idx]}-${val ? 'Đ' : 'S'}` : null))
          .filter((x): x is string => Boolean(x))
          .join(', ');
      }
    } catch {
      // fall through
    }
  }
  if (qt === 'fill_blank' && rawText.startsWith('[')) {
    try {
      const parsed = JSON.parse(rawText);
      if (Array.isArray(parsed)) {
        return parsed.map((v) => String(v ?? '').trim()).join(', ');
      }
    } catch {
      // fall through
    }
  }
  return rawText;
}

export async function buildExamResultsWorkbook(params: BuildExamXlsxParams): Promise<ExcelJS.Workbook> {
  const { examTitle, maxAttempts, scoreMode = 'highest', questions, completedAttempts, evaluateAnswer } = params;

  // Group completed attempts by student (user_id)
  const attemptsByUser = new Map<number, ExportAttemptRecord[]>();
  for (const att of completedAttempts) {
    const list = attemptsByUser.get(att.user_id) || [];
    list.push(att);
    attemptsByUser.set(att.user_id, list);
  }

  interface StudentExportEntry {
    userId: number;
    fullName: string;
    roleLabel: 'Học sinh' | 'Khách';
    school: string;
    classNames: string;
    chronologicalAttempts: ExportAttemptRecord[];
    officialAttempt: ExportAttemptRecord;
    officialScore10: number;
    officialSubmittedMs: number;
    durationText: string;
    submittedAtText: string;
    leaveCount: number;
    perQuestionCells: string[];
    correctCount: number;
    wrongCount: number;
    unansweredCount: number;
  }

  // Track per-question aggregates for Sheet 5 ("Tỉ lệ đúng sai")
  const questionStats = questions.map(() => ({
    correctCount: 0,
    wrongCount: 0,
    answeredCount: 0,
    wrongStudentNames: [] as string[],
  }));

  const studentEntries: StudentExportEntry[] = [];

  for (const [userId, rawList] of attemptsByUser.entries()) {
    // Chronological order: Attempt 1, Attempt 2, ...
    const chronological = [...rawList].sort((a, b) => {
      const timeDiff = parseUtcMs(a.started_at) - parseUtcMs(b.started_at);
      if (timeDiff !== 0) return timeDiff;
      return a.id - b.id;
    });

    const latestAttempt = chronological[chronological.length - 1];
    let officialAttempt = latestAttempt;
    let officialScore10 = computeScore10(latestAttempt);

    if (scoreMode === 'highest') {
      let bestAttempt = chronological[0];
      let bestScore = computeScore10(bestAttempt);
      for (let idx = 1; idx < chronological.length; idx++) {
        const candidate = chronological[idx];
        const candidateScore = computeScore10(candidate);
        if (candidateScore >= bestScore) {
          bestScore = candidateScore;
          bestAttempt = candidate;
        }
      }
      officialAttempt = bestAttempt;
      officialScore10 = bestScore;
    } else if (scoreMode === 'average') {
      const total = chronological.reduce((sum, item) => sum + computeScore10(item), 0);
      officialScore10 = Math.round((total / chronological.length) * 100) / 100;
      officialAttempt = latestAttempt;
    }

    const fullName = cleanStudentFullName(officialAttempt.full_name);
    const roleLabel: 'Học sinh' | 'Khách' = officialAttempt.is_class_member ? 'Học sinh' : 'Khách';
    const school = String(officialAttempt.unit ?? '').trim();
    const classNames = officialAttempt.is_class_member ? String(officialAttempt.class_names ?? '').trim() : '';
    const officialSubmittedMs = parseUtcMs(officialAttempt.submitted_at || officialAttempt.started_at);
    const durationText = formatDurationVi(officialAttempt.started_at, officialAttempt.submitted_at);
    const submittedAtText = formatSubmittedAtGmt7(officialAttempt.submitted_at);
    const leaveCount = Math.max(
      0,
      Math.max(Number(officialAttempt.violation_count || 0), Number(officialAttempt.focus_warnings || 0))
    );

    const ansMap = new Map<number, ExportStoredAnswer>(
      officialAttempt.answers.map((ans) => [ans.question_id, ans])
    );
    const snapMap = new Map<number, ExportSnapshotQuestion>(
      officialAttempt.snapshots.map((snap) => [snap.questionId, snap])
    );

    const perQuestionCells: string[] = [];
    let correctCount = 0;
    let wrongCount = 0;
    let unansweredCount = 0;

    questions.forEach((q, qIdx) => {
      const snap = snapMap.get(q.questionId);
      const evalOptions = snap ? snap.options : q.options;
      const evalType = snap?.question_type || q.questionType;
      const evalCfg = snap?.answer_config || q.answerConfig;
      const evalPoints = snap ? Number(snap.points) || q.points : q.points;

      const evalRes = evaluateAnswer(
        evalType,
        evalOptions,
        evalCfg,
        evalPoints,
        ansMap.get(q.questionId)
      );

      perQuestionCells.push(formatSelectedAnswerCell(q, snap, evalRes));

      if (!evalRes.answered) {
        unansweredCount++;
      } else {
        questionStats[qIdx].answeredCount++;
        if (evalRes.isCorrect === true) {
          correctCount++;
          questionStats[qIdx].correctCount++;
        } else if (evalRes.isCorrect === false) {
          wrongCount++;
          questionStats[qIdx].wrongCount++;
          questionStats[qIdx].wrongStudentNames.push(fullName);
        }
      }
    });

    studentEntries.push({
      userId,
      fullName,
      roleLabel,
      school,
      classNames,
      chronologicalAttempts: chronological,
      officialAttempt,
      officialScore10,
      officialSubmittedMs,
      durationText,
      submittedAtText,
      leaveCount,
      perQuestionCells,
      correctCount,
      wrongCount,
      unansweredCount,
    });
  }

  // Sort by submitted_at descending (newest first)
  studentEntries.sort((a, b) => {
    const diff = b.officialSubmittedMs - a.officialSubmittedMs;
    if (diff !== 0) return diff;
    return b.officialAttempt.id - a.officialAttempt.id;
  });

  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'KhaoThi Online';
  workbook.created = new Date();

  // =========================================================
  // SHEET 1 – "Bảng điểm"
  // =========================================================
  const ws1 = workbook.addWorksheet('Bảng điểm');
  setExamTitleRow(ws1, examTitle);
  const ws1Headers = [
    'Stt',
    'Họ và tên',
    'Vai trò',
    'Trường',
    'Lớp',
    'Điểm',
    'Thời gian',
    'Nộp bài',
    'Số lần rời khỏi màn hình làm bài',
  ];
  styleStandardHeaderRow(ws1, ws1Headers);
  const ws1Widths = [9, 22, 11, 13, 13, 11, 13, 21, 33];
  ws1Widths.forEach((w, idx) => {
    ws1.getColumn(idx + 1).width = w;
  });

  studentEntries.forEach((entry, idx) => {
    const row = ws1.getRow(idx + 3);
    const values: Array<string | number> = [
      idx + 1,
      entry.fullName,
      entry.roleLabel,
      entry.school,
      entry.classNames,
      entry.officialScore10,
      entry.durationText,
      entry.submittedAtText,
      entry.leaveCount,
    ];
    values.forEach((val, cIdx) => {
      const cell = row.getCell(cIdx + 1);
      cell.value = val;
      styleDataCell(cell, 'center');
    });
  });

  ws1.autoFilter = {
    from: { row: 2, column: 1 },
    to: { row: 2, column: ws1Headers.length },
  };

  // =========================================================
  // SHEET 2 – "Phổ điểm" (NO autoFilter)
  // =========================================================
  const ws2 = workbook.addWorksheet('Phổ điểm');
  setExamTitleRow(ws2, examTitle);

  const ws2ColWidths = [
    12, 11, 11,
    10, 10, 10, 10, 10, 10, 10, 10, 10, 10,
    10, 10, 10, 10, 10, 10, 10, 10, 10, 10,
  ];
  ws2ColWidths.forEach((w, idx) => {
    ws2.getColumn(idx + 1).width = w;
  });

  const ws2Row2 = ws2.getRow(2);
  ws2Row2.height = 24;
  ws2.getCell('A2').value = 'Số học sinh';
  ws2.mergeCells('A2:B2');
  ws2.getCell('C2').value = 'Đã làm';
  for (let k = 1; k <= 10; k++) {
    const startCol = 4 + (k - 1) * 2;
    const endCol = startCol + 1;
    ws2.getCell(2, startCol).value = `<=${k}`;
    ws2.mergeCells(2, startCol, 2, endCol);
  }
  for (let c = 1; c <= 23; c++) {
    const cell = ws2Row2.getCell(c);
    cell.fill = HEADER_FILL;
    cell.font = HEADER_FONT;
    cell.alignment = { horizontal: 'center', vertical: 'middle' };
    cell.border = WHITE_SIDE_BORDER;
  }

  const ws2Row3 = ws2.getRow(3);
  ws2Row3.height = 24;
  const ws2SubHeaders: string[] = ['Trong lớp', 'Khách', 'SL'];
  for (let k = 1; k <= 10; k++) {
    ws2SubHeaders.push('SL', '%');
  }
  ws2SubHeaders.forEach((label, idx) => {
    const cell = ws2Row3.getCell(idx + 1);
    cell.value = label;
    cell.fill = HEADER_FILL;
    cell.font = HEADER_FONT;
    cell.alignment = { horizontal: 'center', vertical: 'middle' };
    cell.border = DATA_BORDER;
  });

  const inClassCount = studentEntries.filter((e) => e.roleLabel === 'Học sinh').length;
  const guestCount = studentEntries.filter((e) => e.roleLabel === 'Khách').length;
  const totalDone = studentEntries.length;

  const bucketCounts = new Array<number>(10).fill(0);
  for (const entry of studentEntries) {
    const s = entry.officialScore10;
    if (s <= 1) {
      bucketCounts[0]++;
    } else if (s >= 10) {
      bucketCounts[9]++;
    } else {
      const idx = Math.min(9, Math.max(1, Math.ceil(s) - 1));
      bucketCounts[idx]++;
    }
  }

  const ws2Row4 = ws2.getRow(4);
  ws2Row4.height = 22;
  const ws2DataValues: number[] = [inClassCount, guestCount, totalDone];
  for (let i = 0; i < 10; i++) {
    const cnt = bucketCounts[i];
    const pct = totalDone > 0 ? Math.round((cnt / totalDone) * 10000) / 100 : 0;
    ws2DataValues.push(cnt, pct);
  }
  ws2DataValues.forEach((val, idx) => {
    const cell = ws2Row4.getCell(idx + 1);
    cell.value = val;
    styleDataCell(cell, 'center');
  });

  // =========================================================
  // SHEET 3 – "Bài làm chi tiết"
  // =========================================================
  const ws3 = workbook.addWorksheet('Bài làm chi tiết');
  setExamTitleRow(ws3, examTitle);
  const ws3Headers = [
    'STT',
    'Họ và tên',
    'Vai trò',
    'Lớp',
    'Điểm tổng',
    'Số câu đúng',
    'Số câu sai',
    'Câu chưa làm',
    ...questions.map((_, i) => `Câu ${i + 1}`),
  ];
  styleStandardHeaderRow(ws3, ws3Headers);
  ws3.getColumn(1).width = 11;
  ws3.getColumn(2).width = 23;
  ws3.getColumn(3).width = 13;
  ws3.getColumn(4).width = 12;
  ws3.getColumn(5).width = 21;
  for (let c = 6; c <= ws3Headers.length; c++) {
    ws3.getColumn(c).width = 12;
  }

  studentEntries.forEach((entry, idx) => {
    const row = ws3.getRow(idx + 3);
    const values: Array<string | number> = [
      idx + 1,
      entry.fullName,
      entry.roleLabel,
      entry.classNames,
      entry.officialScore10,
      entry.correctCount,
      entry.wrongCount,
      entry.unansweredCount,
      ...entry.perQuestionCells,
    ];
    values.forEach((val, cIdx) => {
      const cell = row.getCell(cIdx + 1);
      cell.value = val;
      styleDataCell(cell, 'center');
    });
  });

  ws3.autoFilter = {
    from: { row: 2, column: 1 },
    to: { row: 2, column: ws3Headers.length },
  };

  // =========================================================
  // SHEET 4 – "Thông tin câu"
  // =========================================================
  const ws4 = workbook.addWorksheet('Thông tin câu');
  setExamTitleRow(ws4, examTitle);
  const ws4Headers = ['Câu', 'Đáp án', 'Số điểm'];
  styleStandardHeaderRow(ws4, ws4Headers);
  ws4.getColumn(1).width = 10;
  ws4.getColumn(2).width = 16;
  ws4.getColumn(3).width = 14;

  questions.forEach((q, idx) => {
    const row = ws4.getRow(idx + 3);
    const values: Array<string | number> = [
      idx + 1,
      formatCorrectAnswerForQuestion(q),
      Math.round(Number(q.points || 0) * 1000) / 1000,
    ];
    values.forEach((val, cIdx) => {
      const cell = row.getCell(cIdx + 1);
      cell.value = val;
      styleDataCell(cell, 'center');
    });
  });

  ws4.autoFilter = {
    from: { row: 2, column: 1 },
    to: { row: 2, column: ws4Headers.length },
  };

  // =========================================================
  // SHEET 5 – "Tỉ lệ đúng sai"
  // =========================================================
  const ws5 = workbook.addWorksheet('Tỉ lệ đúng sai');
  setExamTitleRow(ws5, examTitle);
  const ws5Headers = [
    'Câu hỏi',
    'Số học sinh làm đúng',
    'Số học sinh làm sai',
    'Số học sinh đã làm',
    'Tỉ lệ làm đúng',
    'Danh sách học sinh làm sai',
  ];
  styleStandardHeaderRow(ws5, ws5Headers, { wrapText: true });
  const ws5Widths = [11, 23, 13, 12, 21, 41];
  ws5Widths.forEach((w, idx) => {
    ws5.getColumn(idx + 1).width = w;
  });

  questions.forEach((_, idx) => {
    const stat = questionStats[idx];
    const rateStr =
      stat.answeredCount > 0
        ? `${((stat.correctCount / stat.answeredCount) * 100).toFixed(2)}%`
        : '0.00%';
    const row = ws5.getRow(idx + 3);
    const values: Array<string | number> = [
      `Câu ${idx + 1}`,
      stat.correctCount,
      stat.wrongCount,
      stat.answeredCount,
      rateStr,
      stat.wrongStudentNames.join(', '),
    ];
    values.forEach((val, cIdx) => {
      const cell = row.getCell(cIdx + 1);
      cell.value = val;
      styleDataCell(cell, cIdx === 5 ? 'left' : 'center');
    });
  });

  ws5.autoFilter = {
    from: { row: 2, column: 1 },
    to: { row: 2, column: ws5Headers.length },
  };

  // =========================================================
  // SHEET 6 – "Điểm các lần làm bài"
  // =========================================================
  const ws6 = workbook.addWorksheet('Điểm các lần làm bài');
  setExamTitleRow(ws6, examTitle);
  const maxActualAttempts = studentEntries.reduce(
    (mx, e) => Math.max(mx, e.chronologicalAttempts.length),
    0
  );
  const attemptColCount = Math.max(1, Number(maxAttempts || 1), maxActualAttempts);
  const ws6Headers = [
    'STT',
    'Họ và tên',
    'Vai trò',
    'Điểm chính thức',
    ...Array.from({ length: attemptColCount }, (_, i) => `Điểm lần ${i + 1}`),
  ];
  styleStandardHeaderRow(ws6, ws6Headers);
  ws6.getColumn(1).width = 9;
  ws6.getColumn(2).width = 23;
  ws6.getColumn(3).width = 13;
  ws6.getColumn(4).width = 18;
  for (let c = 5; c <= ws6Headers.length; c++) {
    ws6.getColumn(c).width = 14;
  }

  studentEntries.forEach((entry, idx) => {
    const row = ws6.getRow(idx + 3);
    const attemptScores: Array<number | null> = Array.from({ length: attemptColCount }, (_, k) => {
      const att = entry.chronologicalAttempts[k];
      return att ? computeScore10(att) : null;
    });
    const values: Array<string | number | null> = [
      idx + 1,
      entry.fullName,
      entry.roleLabel,
      entry.officialScore10,
      ...attemptScores,
    ];
    values.forEach((val, cIdx) => {
      const cell = row.getCell(cIdx + 1);
      cell.value = val === null ? null : val;
      styleDataCell(cell, 'center');
    });
  });

  ws6.autoFilter = {
    from: { row: 2, column: 1 },
    to: { row: 2, column: ws6Headers.length },
  };

  return workbook;
}
