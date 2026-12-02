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
  cleanExamText,
  mapParsedExamQuestionToBlock,
  parseExamText,
  parseTrueFalseKey,
} from '../shared/parseExamText.ts';
import {
  analyzeWordAndExcelWorkbook,
  type SheetGrid,
} from '../shared/wordExcelAnalyzer.ts';

async function workbookBufferToSheetGrids(buffer: Buffer): Promise<SheetGrid[]> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer as unknown as ArrayBuffer);
  const sheets: SheetGrid[] = [];
  wb.eachSheet((ws) => {
    const grid: string[][] = [];
    let maxCol = 0;
    ws.eachRow({ includeEmpty: false }, (row) => {
      const vals: string[] = [];
      for (let c = 1; c <= row.cellCount; c++) {
        const cell = row.getCell(c);
        const text = cell.text != null ? String(cell.text) : String(cell.value ?? '');
        vals.push(text.trim());
      }
      maxCol = Math.max(maxCol, vals.length);
      grid.push(vals);
    });
    if (grid.length > 0) {
      sheets.push({
        sheetName: ws.name,
        rowCount: grid.length,
        colCount: maxCol,
        firstFiveCells: grid[0].slice(0, 5),
        grid,
      });
    }
  });
  return sheets;
}

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

async function createDocxWithHeaderBuffer(paragraphs: string[], headerText?: string): Promise<Buffer> {
  const zip = new JSZip();
  zip.file(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-officedocument.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  ${headerText ? '<Override PartName="/word/header1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/>' : ''}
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
  if (headerText) {
    zip.file(
      'word/header1.xml',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:hdr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:p><w:r><w:t xml:space="preserve">${escapeXml(headerText)}</w:t></w:r></w:p>
</w:hdr>`
    );
  }
  return zip.generateAsync({ type: 'nodebuffer' });
}

function buildFixtureExamText(code: '7113' | '7114'): string {
  const lines: string[] = [
    `SỞ GDĐT TEST — KIỂM TRA HỌC KỲ I TIN HỌC 10`,
    `Mã đề ${code}`,
    `PHẦN I: Câu trắc nghiệm nhiều phương án lựa chọn. Thí sinh trả lời từ câu 1 đến câu 26.`,
  ];
  for (let i = 1; i <= 25; i++) {
    if (i === 1) {
      lines.push(
        `Câu ${i}:   Tính giá trị biểu thức   $x^2 + \\frac{1}{2}$   với mã đề ${code}.`,
        `A. 10   B. 20   C. 30   D. 40`
      );
    } else {
      lines.push(
        `Câu ${i}: Câu hỏi số ${i} của đề ${code}?`,
        `A. Phương án A${i}`,
        `B. Phương án B${i}`,
        `C. Phương án C${i}`,
        `D. Phương án D${i}`
      );
    }
  }
  // Câu 26 right before Phần II (reproducing reported bug where Phần II leaked into option D)
  lines.push(
    `Câu 26: Phát biểu cuối Phần I của đề ${code}?`,
    `A. Đáp án A26`,
    `B. Đáp án B26`,
    `C. Đáp án C26`,
    `D. Đáp án D26 sạch sẽ`,
    `Phần II: Câu trắc nghiệm đúng sai. Thí sinh trả lời từ câu 1 đến câu 4. Trong mỗi ý a, b, c, d ở mỗi câu, thí sinh chọn đúng hoặc sai.`,
    `Câu 1: Nhận định 1 đề ${code}:`,
    `a) Ý 1a đề ${code}`,
    `b) Ý 1b đề ${code}`,
    `c) Ý 1c đề ${code}`,
    `d) Ý 1d đề ${code}`,
    `Câu 2: Nhận định 2 đề ${code}:`,
    `a) Ý 2a đề ${code}`,
    `b) Ý 2b đề ${code}`,
    `c) Ý 2c đề ${code}`,
    `d) Ý 2d đề ${code}`,
    `Câu 3: Nhận định 3 đề ${code}:`,
    `a) Ý 3a đề ${code}`,
    `b) Ý 3b đề ${code}`,
    `c) Ý 3c đề ${code}`,
    `d) Ý 3d đề ${code}`,
    `Câu 4: Nhận định 4 đề ${code}:`,
    `a) Ý 4a đề ${code}`,
    `b) Ý 4b đề ${code}`,
    `c) Ý 4c đề ${code}`,
    `d) Ý 4d đề ${code}`,
    `PHẦN III. Câu trắc nghiệm trả lời ngắn. Thí sinh trả lời từ câu 1 đến câu 2.`,
    `Câu 1: Đổi số nhị phân $1011_2$ sang hệ thập phân (đề ${code}).`,
    `Câu 2: Tính kết quả 3/4 dạng thập phân.`
  );
  return lines.join('\n');
}

async function createMultiCode7113And7114Workbook(): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('DapAn');
  // Vertical matrix with explicit Mã đề 7113 and 7114 and all 3 parts
  ws.addRow(['Mã đề', 'Phần', 'Câu', 'Đáp án']);

  // Code 7113
  for (let i = 1; i <= 26; i++) {
    ws.addRow(['7113', 'Phần I', i, ['A', 'B', 'C', 'D'][(i - 1) % 4]]);
  }
  ws.addRow(['7113', 'Phần II', 1, 'ĐSĐS']);
  ws.addRow(['7113', 'Phần II', 2, 'Đúng,Sai,Đúng,Sai']);
  ws.addRow(['7113', 'Phần II', 3, 'TRUE/FALSE/TRUE/FALSE']);
  ws.addRow(['7113', 'Phần II', 4, '1010']);
  ws.addRow(['7113', 'Phần III', 1, 11]);
  ws.addRow(['7113', 'Phần III', 2, '0.75']);

  // Code 7114 (distinct answers to detect any cross-code mix-up immediately!)
  for (let i = 1; i <= 26; i++) {
    ws.addRow(['7114', 'Phần I', i, ['D', 'C', 'B', 'A'][(i - 1) % 4]]);
  }
  ws.addRow(['7114', 'Phần II', 1, 'SĐSĐ']);
  ws.addRow(['7114', 'Phần II', 2, '0101']);
  ws.addRow(['7114', 'Phần II', 3, 'FALSE,TRUE,FALSE,TRUE']);
  ws.addRow(['7114', 'Phần II', 4, 'a-S, b-Đ, c-S, d-Đ']);
  ws.addRow(['7114', 'Phần III', 1, 22]);
  ws.addRow(['7114', 'Phần III', 2, '3/4']);

  return Buffer.from(await wb.xlsx.writeBuffer());
}

test('parseTrueFalseKey supports all Vietnamese, English, and binary formats', () => {
  assert.deepEqual(parseTrueFalseKey('ĐSĐS'), [true, false, true, false]);
  assert.deepEqual(parseTrueFalseKey('Đúng,Sai,Đúng,Sai'), [true, false, true, false]);
  assert.deepEqual(parseTrueFalseKey('TRUE/FALSE/TRUE/FALSE'), [true, false, true, false]);
  assert.deepEqual(parseTrueFalseKey('1010'), [true, false, true, false]);
  assert.deepEqual(parseTrueFalseKey('a-Đ, b-S, c-Đ, d-S'), [true, false, true, false]);
  assert.equal(parseTrueFalseKey(''), null);
  assert.equal(parseTrueFalseKey('ABC'), null);
});

test('parseExamText parses 7113 & 7114 3-part structure, isolates Câu 26 D from Phần II, preserves KaTeX & inline options', () => {
  const res7113 = parseExamText(buildFixtureExamText('7113'));
  assert.equal(res7113.examCode, '7113');
  assert.equal(res7113.questions.length, 32); // 26 + 4 + 2

  const p1 = res7113.questions.filter((q) => q.part === 1);
  const p2 = res7113.questions.filter((q) => q.part === 2);
  const p3 = res7113.questions.filter((q) => q.part === 3);
  assert.equal(p1.length, 26);
  assert.equal(p2.length, 4);
  assert.equal(p3.length, 2);

  // Inline options + KaTeX + whitespace collapse on Câu 1
  assert.ok(p1[0].content.includes('$x^2 + \\frac{1}{2}$'));
  assert.equal(cleanExamText('A   +   B\n\n\nC'), 'A + B\n\nC');
  assert.deepEqual(
    p1[0].options.map((o) => `${o.key}.${o.text}`),
    ['A.10', 'B.20', 'C.30', 'D.40']
  );

  // Câu 26 option D MUST NOT absorb Phần II
  const q26 = p1[25];
  assert.equal(q26.questionNumber, 26);
  assert.equal(q26.options[3].text, 'Đáp án D26 sạch sẽ');
  assert.ok(!q26.options[3].text.includes('Phần II'));

  // Phần II statements restart from Câu 1
  assert.equal(p2[0].questionNumber, 1);
  assert.equal(p2[0].questionType, 'true_false_group');
  assert.ok(p2[0].section?.includes('Phần II:'));
  assert.equal(p2[0].statements?.length, 4);
  assert.equal(p2[0].statements?.[0].text, 'Ý 1a đề 7113');

  // Phần III short answer restarts from Câu 1
  assert.equal(p3[0].questionNumber, 1);
  assert.equal(p3[0].questionType, 'short_answer');
  assert.ok(p3[0].section?.includes('PHẦN III.'));

  const res7114 = parseExamText(buildFixtureExamText('7114'));
  assert.equal(res7114.examCode, '7114');
  assert.ok(res7114.questions[0].content.includes('7114'));

  // Mapper preserves part, sectionHeader, warnings
  const mappedBlock = mapParsedExamQuestionToBlock(p2[0]);
  assert.equal(mappedBlock.part, 2);
  assert.equal(mappedBlock.questionType, 'true_false_group');
  assert.equal(mappedBlock.answerConfig?.section_header, p2[0].section);
});

test('parseExamText emits anomaly warnings for long options (>300 chars), leaked keywords, and !=4 options', () => {
  const longText = 'X'.repeat(320);
  const raw = [
    'Phần I: Câu trắc nghiệm nhiều phương án lựa chọn.',
    'Câu 1: Câu test cảnh báo?',
    `A. ${longText}`,
    'B. Phương án bị dính Câu 99: nội dung câu khác',
    'C. Đáp án C',
    'Câu 2: Công thức $x + 1 thiếu đóng?',
    'A. $y + 2$',
    'B. 2',
  ].join('\n');

  const res = parseExamText(raw);
  assert.equal(res.questions.length, 2);
  assert.ok(res.questions[0].warnings.some((w) => w.includes('Số đáp án là 3')));
  assert.ok(res.questions[0].warnings.some((w) => w.includes('quá dài')));
  assert.ok(res.questions[0].warnings.some((w) => w.includes('chứa từ khóa')));
  assert.ok(res.questions[1].warnings.some((w) => w.includes('công thức toán') || w.includes('$...$')));
});

test('analyzeWordAndExcelWorkbook strictly matches (examCode, part, qNum), prevents fallback on missing code, and flags missing single keys', async () => {
  const xlsxBuf = await createMultiCode7113And7114Workbook();
  const sheets = await workbookBufferToSheetGrids(xlsxBuf);

  // 1. Verify 7113 gets ONLY 7113 keys across all 3 parts
  const raw7113 = buildFixtureExamText('7113');
  const analyzed7113 = analyzeWordAndExcelWorkbook(raw7113, sheets, {
    wordFilename: '3.KT HKI TIN 10 7113.docx',
  });
  assert.equal(analyzed7113.excelCodeMissing, false);
  assert.equal(analyzed7113.selectedExamCode, '7113');
  assert.equal(analyzed7113.items.length, 32);
  // Q1 Part I -> A (7113), NOT D (7114)
  assert.equal(analyzed7113.items[0].options.find((o) => o.isCorrect)?.key, 'A');
  // Q1 Part II -> ĐSĐS [true, false, true, false]
  assert.deepEqual(
    analyzed7113.items[26].answerConfig?.statements?.map((s) => s.correct),
    [true, false, true, false]
  );
  // Q1 Part III -> '11'
  assert.deepEqual(analyzed7113.items[30].answerConfig?.accepted_answers, ['11']);

  // 2. Verify 7114 gets ONLY 7114 keys
  const raw7114 = buildFixtureExamText('7114');
  const analyzed7114 = analyzeWordAndExcelWorkbook(raw7114, sheets, {
    wordFilename: '3.KT HKI TIN 10 7114.docx',
  });
  assert.equal(analyzed7114.excelCodeMissing, false);
  assert.equal(analyzed7114.selectedExamCode, '7114');
  assert.equal(analyzed7114.items[0].options.find((o) => o.isCorrect)?.key, 'D');
  assert.deepEqual(
    analyzed7114.items[26].answerConfig?.statements?.map((s) => s.correct),
    [false, true, false, true]
  );
  assert.deepEqual(analyzed7114.items[30].answerConfig?.accepted_answers, ['22']);

  // 3. Missing exam code (7115) in Excel must NOT fall back to 7113/7114!
  const raw7115 = buildFixtureExamText('7113').replace(/Mã đề 7113/g, 'Mã đề 7115').replace(/7113/g, '7115');
  const analyzed7115 = analyzeWordAndExcelWorkbook(raw7115, sheets, {
    wordFilename: '3.KT HKI TIN 10 7115.docx',
  });
  assert.equal(analyzed7115.excelCodeMissing, true);
  assert.equal(analyzed7115.items.length, 32);
  assert.ok(analyzed7115.errors.some((e) => e.includes('7115')));
  assert.ok(analyzed7115.items.every((it) => !it.hasConfirmedAnswer && it.hasBlockingError));

  // 4. Missing single question key in Excel must be flagged (never default to valid)
  const wbMissingOne = new ExcelJS.Workbook();
  const wsM = wbMissingOne.addWorksheet('DapAn');
  wsM.addRow(['Mã đề', 'Phần', 'Câu', 'Đáp án']);
  wsM.addRow(['7113', 'Phần I', 1, 'A']);
  // Skip Q2!
  const missingOneBuf = Buffer.from(await wbMissingOne.xlsx.writeBuffer());
  const missingSheets = await workbookBufferToSheetGrids(missingOneBuf);
  const twoQText = [
    'Mã đề 7113',
    'PHẦN I:',
    'Câu 1: Q1',
    'A. 1 B. 2 C. 3 D. 4',
    'Câu 2: Q2',
    'A. 1 B. 2 C. 3 D. 4',
  ].join('\n');
  const analyzedMissing = analyzeWordAndExcelWorkbook(twoQText, missingSheets, {
    wordFilename: 'test_7113.docx',
  });
  assert.equal(analyzedMissing.items[0].hasConfirmedAnswer, true);
  assert.equal(analyzedMissing.items[0].hasBlockingError, false);
  assert.equal(analyzedMissing.items[1].hasConfirmedAnswer, false);
  assert.equal(analyzedMissing.items[1].hasBlockingError, true);
});

test('docxReader extracts header examCode and API upload-and-assign scores 3 parts cleanly', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'khaothi-7113-api-'));
  process.env.KHAOTHI_DATA_DIR = tmpDir;

  const { extractWordDocumentText } = await import('../server/docxReader.ts');
  const { db, initDatabase } = await import('../server/db.ts');
  const { registerRoutes } = await import('../server/routes.ts');
  initDatabase();

  const docx7113 = await createDocxWithHeaderBuffer(
    [
      'PHẦN I: Câu trắc nghiệm nhiều phương án lựa chọn.',
      'Câu 1: 1 + 1 = ?',
      'A. 2',
      'B. 3',
      'C. 4',
      'D. 5',
      'PHẦN II: Câu trắc nghiệm đúng sai.',
      'Câu 1: Xét tính đúng sai:',
      'a) 1 < 2',
      'b) 3 < 1',
      'c) 4 = 4',
      'd) 5 = 0',
      'PHẦN III: Trả lời ngắn.',
      'Câu 1: 3/4 bằng bao nhiêu?',
    ],
    'Mã đề: 7113'
  );
  const extractedText = await extractWordDocumentText(docx7113);
  assert.ok(extractedText.includes('7113'));

  const app = express();
  app.use(express.json({ limit: '5mb' }));
  registerRoutes(app);

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    const bootRes = await fetch(`${baseUrl}/api/auth/bootstrap-admin`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'admin_test',
        full_name: 'Admin',
        password: 'Password123',
        starter_accounts: [
          { username: 'gv_test', full_name: 'Giáo viên', password: 'Password123', role: 'teacher' },
          { username: 'hs_test', full_name: 'Học sinh', password: 'Password123', role: 'student' },
        ],
      }),
    });
    const boot = (await bootRes.json()) as any;
    assert.equal(bootRes.status, 201, `bootstrap-admin failed: ${JSON.stringify(boot)}`);
    const adminToken = boot.token as string;

    const gvLoginResp = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'gv_test', password: 'Password123' }),
    });
    const gvLoginJson = (await gvLoginResp.json()) as any;
    assert.equal(gvLoginResp.status, 200, `gv login failed: ${JSON.stringify(gvLoginJson)}`);
    const gvToken = gvLoginJson.token as string;

    const hsLoginResp = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'hs_test', password: 'Password123' }),
    });
    const hsLoginJson = (await hsLoginResp.json()) as any;
    assert.equal(hsLoginResp.status, 200, `hs login failed: ${JSON.stringify(hsLoginJson)}`);
    const hsToken = hsLoginJson.token as string;

    const subResp = await fetch(`${baseUrl}/api/subjects`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ name: 'Tin học 10 (7113)' }),
    });
    const subJson = (await subResp.json()) as any;
    assert.equal(subResp.status, 201, `create subject failed: ${JSON.stringify(subJson)}`);
    const subjectId = subJson.subject.id as number;

    const clsResp = await fetch(`${baseUrl}/api/classes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${gvToken}` },
      body: JSON.stringify({ name: '10A', subject_id: subjectId }),
    });
    const clsJson = (await clsResp.json()) as any;
    assert.equal(clsResp.status, 201, `create class failed: ${JSON.stringify(clsJson)}`);
    const classId = clsJson.classroom.id as number;

    const addMemResp = await fetch(`${baseUrl}/api/classes/${classId}/members`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${gvToken}` },
      body: JSON.stringify({ username: 'hs_test' }),
    });
    assert.equal(addMemResp.status, 200);

    // Multi-code Excel containing both 7113 and 7114
    const xlsxBuf = await createMultiCode7113And7114Workbook();

    const fd = new FormData();
    fd.append(
      'word_file',
      new Blob([new Uint8Array(docx7113)], {
        type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      }),
      '3.KT_HKI_7113.docx'
    );
    fd.append(
      'excel_file',
      new Blob([new Uint8Array(xlsxBuf)], {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      }),
      'DapAn_TongHop.xlsx'
    );

    const analyzeRes = await fetch(`${baseUrl}/api/exams/analyze-word-excel`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${gvToken}` },
      body: fd,
    });
    assert.equal(analyzeRes.status, 200);
    const analyzed = (await analyzeRes.json()) as any;
    assert.equal(analyzed.fileExamCode, '7113');
    assert.equal(analyzed.items.length, 3);
    assert.equal(analyzed.items[0].questionType, 'single_choice');
    assert.equal(analyzed.items[1].questionType, 'true_false_group');
    assert.equal(analyzed.items[2].questionType, 'short_answer');

    // Upload & assign with explicit per-part points: Part I = 3, Part II = 4, Part III = 3 (total = 10)
    const assignRes = await fetch(`${baseUrl}/api/classes/${classId}/exams/upload-and-assign`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${gvToken}` },
      body: JSON.stringify({
        idempotency_key: 'test-3part-assign-1',
        title: 'Đề Tin 7113',
        subject_id: subjectId,
        duration_min: 45,
        items: [
          {
            questionNumber: 1,
            questionType: 'single_choice',
            points: 3,
            content: analyzed.items[0].content,
            options: analyzed.items[0].options,
            answerConfig: analyzed.items[0].answerConfig,
          },
          {
            questionNumber: 1,
            questionType: 'true_false_group',
            points: 4,
            content: analyzed.items[1].content,
            options: [],
            answerConfig: analyzed.items[1].answerConfig,
          },
          {
            questionNumber: 1,
            questionType: 'short_answer',
            points: 3,
            content: analyzed.items[2].content,
            options: [],
            answerConfig: { accepted_answers: ['0,75', '0.75', '3/4'], case_sensitive: false },
          },
        ],
      }),
    });
    assert.equal(assignRes.status, 201);
    const assignData = (await assignRes.json()) as any;
    const examId = Number(assignData?.exam?.id ?? assignData?.exam_id);
    assert.ok(Number.isInteger(examId) && examId > 0);

    // Student takes exam: answers Q1 Part I right (3đ), 2/4 statements in Part II (25% of 4đ = 1đ), Q1 Part III right with comma '0,75' (3đ) -> 7.0/10
    const startResp = await fetch(`${baseUrl}/api/exams/${examId}/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${hsToken}` },
      body: JSON.stringify({}),
    });
    assert.equal(startResp.status, 201);
    const startRes = (await startResp.json()) as any;
    const attemptId = startRes.attempt_id as number;
    assert.ok(Number.isInteger(attemptId) && attemptId > 0);

    const getAttResp = await fetch(`${baseUrl}/api/attempts/${attemptId}`, {
      headers: { Authorization: `Bearer ${hsToken}` },
    });
    assert.equal(getAttResp.status, 200);
    const getAtt = (await getAttResp.json()) as any;
    const qs = getAtt.questions as any[];
    assert.equal(qs.length, 3);
    const qSingle = qs.find((q) => q.question_type === 'single_choice');
    const qTfGroup = qs.find((q) => q.question_type === 'true_false_group');
    const qShort = qs.find((q) => q.question_type === 'short_answer');
    assert.ok(qSingle && qTfGroup && qShort);
    assert.equal(qTfGroup.answer_config?.statements?.length, 4);

    const ans1 = await fetch(`${baseUrl}/api/attempts/${attemptId}/answer`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${hsToken}` },
      body: JSON.stringify({
        question_id: qSingle.id,
        option_id: qSingle.options.find((o: any) => o.content === '2').id,
      }),
    });
    assert.equal(ans1.status, 200);

    const ans2 = await fetch(`${baseUrl}/api/attempts/${attemptId}/answer`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${hsToken}` },
      body: JSON.stringify({
        question_id: qTfGroup.id,
        true_false_answers: [true, false, false, true], // 2/4 correct vs [true, false, true, false]
      }),
    });
    assert.equal(ans2.status, 200);

    const ans3 = await fetch(`${baseUrl}/api/attempts/${attemptId}/answer`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${hsToken}` },
      body: JSON.stringify({
        question_id: qShort.id,
        answer_text: '0,75',
      }),
    });
    assert.equal(ans3.status, 200);

    const submitResp = await fetch(`${baseUrl}/api/attempts/${attemptId}/submit`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${hsToken}` },
    });
    assert.equal(submitResp.status, 200);
    const subAttempt = (await submitResp.json()) as any;

    assert.equal(subAttempt.score, 7);
    assert.equal(subAttempt.max_score, 10);
    assert.equal(subAttempt.final_score_10, 7);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
