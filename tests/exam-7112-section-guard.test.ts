import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import ExcelJS from 'exceljs';
import { parseExamText } from '../shared/parseExamText.ts';
import {
  detectSectionHeader,
  parseStrictSectionHeaderPart,
} from '../shared/questionParser.ts';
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

/**
 * Reconstructs exam 7112 (24 MCQs in Part I + 4 True/False groups in Part II)
 * including the exact Câu 7 & Câu 8 wording and tricky line breaks starting with "phần".
 */
function buildExam7112WordText(): string {
  const lines: string[] = [
    'SỞ GD&ĐT — KIỂM TRA HỌC KỲ I TIN HỌC 10',
    'Mã đề: 7112',
    'PHẦN I. Câu trắc nghiệm nhiều phương án lựa chọn. Thí sinh trả lời từ câu 1 đến câu 24.',
    'Câu 1: Hành vi chia sẻ thông tin sai sự thật về dịch bệnh trên mạng xã hội có thể bị xử phạt theo luật nào?',
    'A. Luật Sở hữu trí tuệ',
    'B. Luật An ninh mạng',
    'C. Luật Doanh nghiệp',
    'D. Luật Công nghệ thông tin',
    'Câu 2: Kỹ thuật "lồng hình" thường được sử dụng để đạt được hiệu ứng gì?',
    'A. Làm mờ ảnh nền.',
    'B. Tạo viền cho chữ.',
    'C. Tạo hiệu ứng các hình dạng đan xen, chồng lên nhau một cách tự nhiên.',
    'D. Cắt xén ảnh thành hình tròn.',
    'Câu 3: Theo Luật Sở hữu trí tuệ, quyền tác giả phát sinh từ khi nào?',
    'A. Khi tác phẩm được sáng tạo và thể hiện dưới một hình thức vật chất nhất định.',
    'B. Khi tác giả nộp lưu chiểu tác phẩm.',
    'C. Khi tác phẩm được công bố lần đầu tiên.',
    'D. Khi tác phẩm được đăng ký bản quyền.',
    'Câu 4: Internet vạn vật (IoT) là gì?',
    'A. Một loại mạng xã hội.',
    'B. Dịch vụ lưu trữ trực tuyến.',
    'C. Phần mềm diệt virus.',
    'D. Hệ thống các thiết bị thông minh kết nối và trao đổi dữ liệu qua Internet.',
    'Câu 5: Khi nhập văn bản bằng công cụ Text, GIMP sẽ tạo ra cái gì?',
    'A. Một đường dẫn Path',
    'B. Một vùng chọn tự động',
    'C. Một layer nhóm đặc biệt',
    'D. Một layer văn bản riêng',
    'Câu 6: Theo Luật An toàn thông tin mạng, việc tiết lộ thông tin cá nhân của người khác mà không được phép là:',
    'A. Không có quy định',
    'B. Vi phạm pháp luật',
    'C. Chỉ vi phạm đạo đức',
    'D. Được phép nếu có mục đích tốt',
    // Exact Câu 7 & Câu 8 with wrapped lines starting with "phần" / "Phần mềm"
    'Câu 7: Theo Luật Sở hữu trí tuệ, sản phẩm số có được bảo vệ bởi quyền tác giả không?',
    'A. Không',
    'B. Có',
    'C. Có, nhưng chỉ một',
    'phần',
    'D. Chỉ bảo vệ khi có đăng ký',
    'Câu 8: Hành vi nào sau đây có thể vi phạm pháp luật về bản quyền?',
    'A. Sao chép và phân phối',
    'phần mềm không có bản quyền',
    'B. Tự sao chép một bản để nghiên cứu cá nhân',
    'C. Trích dẫn hợp lý với ghi rõ nguồn',
    'D. Chụp ảnh tác phẩm trưng bày ở nơi công cộng để giới thiệu',
    'Câu 9: Thao tác nào sau đây là cần thiết trước khi tách ảnh khỏi nền?',
    'A. Thêm kênh alpha vào lớp ảnh.',
    'B. Nhân đôi lớp ảnh.',
    'C. Thay đổi độ phân giải.',
    'D. Xóa lớp ảnh.',
  ];

  for (let i = 10; i <= 24; i++) {
    lines.push(
      `Câu ${i}: Câu hỏi Tin học 10 số ${i} (mã đề 7112)?`,
      `A. Phương án A${i}`,
      `B. Phương án B${i}`,
      `C. Phương án C${i}`,
      `D. Phương án D${i}`
    );
  }

  lines.push(
    'PHẦN II. Câu trắc nghiệm đúng sai. Thí sinh trả lời từ câu 1 đến câu 4.',
    'Câu 1: Phát biểu sau đây đúng hay sai về dịch vụ điện toán đám mây?',
    'a) Dịch vụ điện toán đám mây cho phép lưu trữ dữ liệu trên máy chủ từ xa.',
    'b) Google Drive là một ví dụ về dịch vụ điện toán đám mây.',
    'c) Dịch vụ điện toán đám mây không yêu cầu kết nối Internet để truy cập dữ liệu.',
    'd) OneDrive cung cấp dung lượng lưu trữ miễn phí 15GB.',
    'Câu 2: Các phát biểu sau về đạo đức, văn hóa trong môi trường số đúng hay sai?',
    'a) Ứng xử trên mạng cần tôn trọng người khác, tuân thủ pháp luật.',
    'b) Chia sẻ thông tin bất cẩn chỉ gây hại cho bản thân, không ảnh hưởng đến người khác.',
    'c) "Bộ Quy tắc ứng xử trên mạng xã hội" khuyến khích hành vi tích cực, văn minh.',
    'd) Chỉ cần tuân thủ pháp luật, không cần quan tâm đến đạo đức khi giao tiếp trên mạng.',
    'Câu 3: Các phát biểu sau về việc sử dụng kênh alpha trong thiết kế đồ họa là đúng hay sai?',
    'a) Kênh alpha chỉ có thể được thêm vào các lớp ảnh có sẵn nền trong suốt.',
    'b) Sau khi tách ảnh, nền trong suốt có thể được lưu giữ khi xuất tệp ảnh dưới định dạng PNG.',
    'c) Có thể sử dụng kênh alpha để tạo hiệu ứng chuyển màu mờ dần (gradient) cho một phần của đối tượng.',
    'd) Kênh alpha chỉ hữu ích trong việc tách ảnh, không dùng được cho các công việc thiết kế khác.',
    'Câu 4: Về các bước thiết kế logo Olympic Việt Nam:',
    'a) Vòng tròn Olympic đầu tiên được tạo trên lớp Background.',
    'b) Các vòng tròn Olympic còn lại được tạo bằng cách nhân đôi lớp đầu tiên.',
    'c) Lệnh "Layer to Image Size" dùng để thay đổi kích thước ảnh gốc.',
    'd) Điểm lồng nhau được tạo bằng kỹ thuật lồng hình.'
  );

  return lines.join('\n');
}

function buildExam7113Or7114WordText(code: '7113' | '7114'): string {
  const lines: string[] = [
    `KIỂM TRA HỌC KỲ I TIN HỌC 10 — Mã đề ${code}`,
    'PHẦN I: Câu trắc nghiệm nhiều phương án lựa chọn.',
  ];
  for (let i = 1; i <= 24; i++) {
    lines.push(
      `Câu ${i}: Nội dung câu ${i} mã đề ${code}?`,
      `A. Lựa chọn A${i}`,
      `B. Lựa chọn B${i}`,
      `C. Lựa chọn C${i}`,
      `D. Lựa chọn D${i}`
    );
  }
  lines.push('PHẦN II: Câu trắc nghiệm đúng sai.');
  for (let i = 1; i <= 4; i++) {
    lines.push(
      `Câu ${i}: Nhận định câu ${i} mã đề ${code}:`,
      `a) Ý a${i}`,
      `b) Ý b${i}`,
      `c) Ý c${i}`,
      `d) Ý d${i}`
    );
  }
  return lines.join('\n');
}

test('strict section header rules reject words like Phần mềm, Phần tử, Phần D, and decimal/out-of-range numbers', () => {
  const invalidLines = [
    'Phần mềm hệ thống nào sau đây là hệ điều hành?',
    'Phần tử HTML nào dùng để tạo liên kết?',
    'phần',
    'phần.',
    'Phần đi cùng năm tháng',
    'Phần vì thời gian có hạn',
    'Phần c: nội dung tùy ý',
    'Phần D. Chỉ bảo vệ khi có đăng ký',
    'Phần 5: Ngoài phạm vi',
    'Phần 2.5: Giá trị thập phân',
    'Phần: Không có số phần',
    'II. Tác phẩm văn học dân gian',
  ];

  for (const line of invalidLines) {
    assert.equal(
      parseStrictSectionHeaderPart(line),
      null,
      `Expected parseStrictSectionHeaderPart to reject "${line}"`
    );
    assert.equal(
      detectSectionHeader(line).isSectionHeader,
      false,
      `Expected detectSectionHeader to reject "${line}"`
    );
  }

  const validLines: Array<[string, number]> = [
    ['PHẦN I', 1],
    ['Phần I: Trắc nghiệm nhiều phương án lựa chọn', 1],
    ['PHẦN II. Câu trắc nghiệm đúng sai', 2],
    ['Phần III - Trả lời ngắn', 3],
    ['Phần 2: Đúng sai', 2],
    ['Phần 4. Tự luận', 4],
    ['Part II: Multiple choice', 2],
    ['Section 3. Short answer', 3],
  ];

  for (const [line, expectedPart] of validLines) {
    const parsed = parseStrictSectionHeaderPart(line);
    assert.ok(parsed, `Expected parseStrictSectionHeaderPart to accept "${line}"`);
    assert.equal(parsed.partNumber, expectedPart);
    const detected = detectSectionHeader(line);
    assert.equal(detected.isSectionHeader, true, `Expected detectSectionHeader to accept "${line}"`);
    assert.equal(detected.partNumber, expectedPart);
  }
});

test('parseExamText parses 7112 cleanly as 24+4 even when lines start with "phần" / "phần mềm" around Câu 7–8', () => {
  const parsed = parseExamText(buildExam7112WordText());
  assert.equal(parsed.examCode, '7112');
  assert.equal(parsed.questions.length, 28);

  const part1 = parsed.questions.filter((q) => q.part === 1);
  const part2 = parsed.questions.filter((q) => q.part === 2);
  assert.equal(part1.length, 24);
  assert.equal(part2.length, 4);

  // Questions 7..24 MUST stay in Part 1
  for (let i = 0; i < 24; i++) {
    assert.equal(part1[i].questionNumber, i + 1);
    assert.equal(part1[i].part, 1);
    assert.equal(part1[i].questionType, 'single_choice');
  }
  assert.ok(part1[6].options[2].text.includes('Có, nhưng chỉ một'));
  assert.ok(part1[6].options[2].text.includes('phần'));
  assert.ok(part1[7].options[0].text.includes('phần mềm không có bản quyền'));

  // Part summaries report exact first and last question numbers
  assert.equal(parsed.parts.length, 2);
  assert.deepEqual(
    parsed.parts.map((p) => ({
      part: p.part,
      questionCount: p.questionCount,
      first: p.firstQuestionNumber,
      last: p.lastQuestionNumber,
    })),
    [
      { part: 1, questionCount: 24, first: 1, last: 24 },
      { part: 2, questionCount: 4, first: 1, last: 4 },
    ]
  );
});

test('parseExamText ignores mid-option section header, rejects out-of-order section transitions, and warns on malformed TF structure', () => {
  // 1. Mid-option section header between B. and C. + backward/jump section headers
  const midOptionAndBadOrder = [
    'PHẦN I: Trắc nghiệm nhiều lựa chọn.',
    'Câu 7: Sản phẩm số có được bảo vệ không?',
    'A. Không',
    'B. Có',
    'Phần II: Dòng tiêu đề lạc giữa các đáp án',
    'C. Có, nhưng chỉ một phần',
    'D. Chỉ bảo vệ khi có đăng ký',
    'Phần III: Nhảy cóc từ I sang III',
    'Phần I: Lùi ngược lại Phần I',
    'Câu 8: Hành vi nào vi phạm bản quyền?',
    'A. Sao chép trái phép',
    'B. Tự nghiên cứu',
    'C. Trích dẫn hợp lý',
    'D. Chụp ảnh giới thiệu',
    'PHẦN II: Đúng sai.',
    'Câu 1: Mệnh đề 1',
    'a) Ý a',
    'b) Ý b',
    'c) Ý c',
    'd) Ý d',
  ].join('\n');

  const res1 = parseExamText(midOptionAndBadOrder);
  assert.equal(res1.questions.length, 3);
  assert.equal(res1.questions[0].part, 1);
  assert.equal(res1.questions[0].options.length, 4);
  assert.equal(res1.questions[1].part, 1);
  assert.equal(res1.questions[1].questionNumber, 8);
  assert.equal(res1.questions[2].part, 2);
  assert.ok(
    res1.warnings.some((w) => w.includes('giữa các đáp án')),
    `Expected mid-option warning, got: ${JSON.stringify(res1.warnings)}`
  );
  assert.ok(
    res1.warnings.some((w) => w.includes('bỏ qua') && (w.includes('III') || w.includes('I'))),
    `Expected out-of-order warning, got: ${JSON.stringify(res1.warnings)}`
  );

  // 2. True/False section starting at Câu 8 (> 4) OR having > 6 questions must warn "cấu trúc phần có vẻ sai"
  const badTfLines = [
    'PHẦN I:',
    'Câu 1: Q1',
    'A. 1 B. 2 C. 3 D. 4',
    'PHẦN II: Đúng sai.',
  ];
  for (let n = 8; n <= 14; n++) {
    badTfLines.push(
      `Câu ${n}: Nhận định ${n}`,
      'a) Ý a',
      'b) Ý b',
      'c) Ý c',
      'd) Ý d'
    );
  }
  const res2 = parseExamText(badTfLines.join('\n'));
  assert.ok(
    res2.warnings.some((w) => w.includes('cấu trúc phần có vẻ sai')),
    `Expected structural warning "cấu trúc phần có vẻ sai", got: ${JSON.stringify(res2.warnings)}`
  );
});

test('Excel auto-infers Phần I (1..24) & Phần II (1..4) without a Phần column for codes 7112, 7113, and 7114', async () => {
  // Layout A: Single-code vertical table ("Câu | Đáp án") without "Phần" column for 7112
  const wbSingle = new ExcelJS.Workbook();
  const wsSingle = wbSingle.addWorksheet('DapAn_7112');
  wsSingle.addRow(['Câu', 'Đáp án']);
  for (let i = 1; i <= 24; i++) {
    wsSingle.addRow([i, ['A', 'B', 'C', 'D'][(i - 1) % 4]]);
  }
  wsSingle.addRow([1, 'ĐĐSĐ']);
  wsSingle.addRow([2, 'ĐSĐS']);
  wsSingle.addRow([3, 'SĐSS']);
  wsSingle.addRow([4, 'SSSĐ']);
  const singleSheets = await workbookBufferToSheetGrids(
    Buffer.from(await wbSingle.xlsx.writeBuffer())
  );

  const single7112 = analyzeWordAndExcelWorkbook(buildExam7112WordText(), singleSheets, {
    wordFilename: '2.KT-HKI_TCNQT_TIN 10_7112.docx',
  });
  assert.equal(single7112.items.length, 28);
  assert.equal(single7112.validCount, 28);
  assert.equal(single7112.matchedAnswerCount, 28);
  assert.deepEqual(single7112.errors, []);
  assert.equal(single7112.parts?.length, 2);
  assert.equal(single7112.excelSummary?.totalRowsForCode, 28);
  assert.equal(single7112.excelSummary?.partInferenceMethod, 'auto_sequence');
  assert.ok(single7112.excelSummary?.matchStrategyNote.includes('Excel: 28 dòng'));
  assert.ok(single7112.excelSummary?.matchStrategyNote.includes('cột Câu'));
  assert.ok(single7112.excelSummary?.matchStrategyNote.includes('cột Đáp án'));
  assert.equal(single7112.items[23].options.find((o) => o.isCorrect)?.key, 'D');
  assert.deepEqual(
    single7112.items[24].answerConfig?.statements?.map((s) => s.correct),
    [true, true, false, true]
  );

  // Layout B: Multi-code matrix ("Câu | 7112 | 7113 | 7114") WITHOUT a "Phần" column
  const wbMatrix = new ExcelJS.Workbook();
  const wsMatrix = wbMatrix.addWorksheet('DapAn_TongHop');
  wsMatrix.addRow(['Câu', '7112', '7113', '7114']);
  for (let i = 1; i <= 24; i++) {
    wsMatrix.addRow([
      i,
      ['B', 'C', 'A', 'D'][(i - 1) % 4],
      ['A', 'B', 'C', 'D'][(i - 1) % 4],
      ['D', 'C', 'B', 'A'][(i - 1) % 4],
    ]);
  }
  wsMatrix.addRow([1, 'ĐĐSĐ', 'ĐSĐS', 'SĐSĐ']);
  wsMatrix.addRow([2, 'ĐSĐS', 'ĐĐSS', 'SSĐĐ']);
  wsMatrix.addRow([3, 'SĐSS', 'ĐĐĐS', 'SĐĐS']);
  wsMatrix.addRow([4, 'SSSĐ', 'ĐSSS', 'SĐSĐ']);
  const matrixSheets = await workbookBufferToSheetGrids(
    Buffer.from(await wbMatrix.xlsx.writeBuffer())
  );

  for (const [code, wordText, expectedFirstMcq, expectedFirstTf] of [
    ['7112', buildExam7112WordText(), 'B', [true, true, false, true]],
    ['7113', buildExam7113Or7114WordText('7113'), 'A', [true, false, true, false]],
    ['7114', buildExam7113Or7114WordText('7114'), 'D', [false, true, false, true]],
  ] as const) {
    const analyzed = analyzeWordAndExcelWorkbook(wordText, matrixSheets, {
      wordFilename: `KT-HKI_TIN 10_${code}.docx`,
    });
    assert.equal(analyzed.selectedExamCode, code);
    assert.equal(analyzed.excelCodeMissing, false);
    assert.equal(analyzed.items.length, 28, `Expected 28 items for ${code}`);
    assert.equal(analyzed.validCount, 28, `Expected 28/28 valid for ${code}`);
    assert.equal(analyzed.matchedAnswerCount, 28, `Expected 28 matched for ${code}`);
    assert.deepEqual(analyzed.errors, [], `Unexpected errors for ${code}`);
    assert.equal(analyzed.excelSummary?.totalRowsForCode, 28);
    assert.equal(analyzed.excelSummary?.partInferenceMethod, 'auto_sequence');
    assert.equal(analyzed.items[0].options.find((o) => o.isCorrect)?.key, expectedFirstMcq);
    assert.deepEqual(
      analyzed.items[24].answerConfig?.statements?.map((s) => s.correct),
      [...expectedFirstTf]
    );
  }

  // Layout C: Headerless vertical table ("1 | A" .. "24 | D" + "1 | ĐĐSĐ" .. "4 | SSSĐ")
  const wbHeaderless = new ExcelJS.Workbook();
  const wsH = wbHeaderless.addWorksheet('Sheet1');
  for (let i = 1; i <= 24; i++) {
    wsH.addRow([i, ['A', 'B', 'C', 'D'][(i - 1) % 4]]);
  }
  wsH.addRow([1, 'ĐĐSĐ']);
  wsH.addRow([2, 'ĐSĐS']);
  wsH.addRow([3, 'SĐSS']);
  wsH.addRow([4, 'SSSĐ']);
  const headerlessSheets = await workbookBufferToSheetGrids(
    Buffer.from(await wbHeaderless.xlsx.writeBuffer())
  );
  const resHeaderless = analyzeWordAndExcelWorkbook(buildExam7112WordText(), headerlessSheets, {
    wordFilename: '2.KT-HKI_TCNQT_TIN 10_7112.docx',
  });
  assert.equal(resHeaderless.items.length, 28);
  assert.equal(resHeaderless.validCount, 28);
  assert.deepEqual(resHeaderless.errors, []);
  assert.equal(resHeaderless.excelSummary?.partInferenceMethod, 'auto_sequence');
});

test('preview structure & Excel matching i18n keys exist in vi, en, and es locales', () => {
  const requiredKeys = [
    'classes.classExams.uploadWizard.step2.structureSummaryLabel',
    'classes.classExams.uploadWizard.step2.partStructureItem',
    'classes.classExams.uploadWizard.step2.partRangeSame',
    'classes.classExams.uploadWizard.step2.partRangeSpan',
    'classes.classExams.uploadWizard.step2.excelMatchLabel',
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
