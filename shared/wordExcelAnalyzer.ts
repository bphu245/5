import {
  cleanExamText,
  extractPartNumberFromHeader,
  formatTrueFalseKeyLabel,
  parseExamText,
  parseTrueFalseKey,
  type ParsedExamPartSummary,
} from './parseExamText.ts';
import {
  extractExamCodeFromWordText,
  normalizeQuestionTypeTag,
  stripLeakedSectionHeaderFromText,
  type ParsedQuestionAnswerConfig,
  type ParsedQuestionType,
} from './questionParser.ts';

export { parseTrueFalseKey };

export interface SheetGrid {
  sheetName: string;
  rowCount: number;
  colCount: number;
  firstFiveCells: string[];
  grid: string[][];
}

export interface ParsedExcelAnswerRow {
  rowNum: number;
  seqNum: number;
  partNumber?: number;
  refNum: number | null;
  examCode: string;
  questionType?: ParsedQuestionType;
  questionText: string;
  options: Array<{ key: string; text: string }>;
  rawCorrect: string;
  correctKey: string;
  correctKeys?: string[];
  explanation: string;
}

export interface ExcelPartRangeSummary {
  partNumber: number;
  rowCount: number;
  firstQuestionNumber: number | null;
  lastQuestionNumber: number | null;
}

export interface ExcelMatchSummary {
  totalRowsForCode: number;
  detectedColumns: string[];
  hasPartColumn: boolean;
  hasExamCodeColumn: boolean;
  partInferenceMethod: 'explicit_column' | 'explicit_marker' | 'auto_sequence' | 'single_part';
  partRanges: ExcelPartRangeSummary[];
  matchStrategyNote: string;
}

export interface ParsedWorkbookAnswers {
  hasExamCodes: boolean;
  availableExamCodes: string[];
  byExamCode: Record<string, ParsedExcelAnswerRow[]>;
  detectedLayout?: 'horizontal' | 'vertical' | 'transposed_vertical' | 'compact';
  detectedSheetName?: string;
  detectedColumns?: string[];
  hasPartColumn?: boolean;
  usedPartMarkers?: boolean;
  usedAutoSequence?: boolean;
  fatalError?: string;
}

export interface AnalyzedWordExcelItem {
  index: number;
  partNumber?: number;
  partTitle?: string;
  section?: string;
  questionNumber: number | null;
  questionType?: ParsedQuestionType;
  sectionHeader?: string;
  content: string;
  imageUrl?: string;
  topic: string;
  explanation: string;
  options: Array<{ key: string; text: string; isCorrect: boolean }>;
  answerConfig?: ParsedQuestionAnswerConfig;
  hasConfirmedAnswer: boolean;
  hasBlockingError?: boolean;
  matchSource: string;
  warning?: string;
  warnings?: string[];
}

export interface AnalyzeWordExcelResult {
  items: AnalyzedWordExcelItem[];
  errors: string[];
  totalWordCount: number;
  validCount: number;
  matchedAnswerCount: number;
  parts?: ParsedExamPartSummary[];
  excelSummary?: ExcelMatchSummary;
  answerMap?: Record<number, string>;
  missingInExcel?: number[];
  missingInWord?: number[];
  availableExamCodes?: string[];
  selectedExamCode?: string | null;
  detectedExamCode?: string | null;
  fileExamCode?: string | null;
  excelMatchedCode?: string | null;
  excelCodeMissing?: boolean;
  needsExamCodeSelection?: boolean;
  detectedLayout?: string;
  detectedSheetName?: string;
  wordWarnings?: string[];
  fatalError?: string;
}

export function normalizeHeaderLabel(raw: string): string {
  return raw
    .replace(/^\uFEFF/, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[_\-/\\]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeCompareText(raw: string): string {
  return raw
    .replace(/^\uFEFF/, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\$/g, '')
    .replace(/\\(?:left|right|text|mathrm|displaystyle)\b/g, ' ')
    .replace(/[{}()[\].,;:!?'"]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeCorrectAnswerKeys(raw: string): string[] {
  const trimmed = raw.trim();
  if (!trimmed) return [];
  // Do not misclassify true_false_group codes like "DSDS" or "a-D, b-S..." as single option key "D"
  if (parseTrueFalseKey(trimmed)) return [];
  const cleaned = normalizeHeaderLabel(trimmed)
    .replace(/^(dap an dung|dap an|phuong an|cau tra loi|ket qua|answer|chon|key|da)\s*[:=\-]?\s*/i, '')
    .replace(/[.)(\]:\-,\s;/&\n]+/g, '')
    .toUpperCase();
  if (/^[A-F]{1,6}$/.test(cleaned)) {
    return Array.from(new Set(cleaned.split('')));
  }
  return [];
}

export function normalizeCorrectAnswerKey(raw: string): string {
  const keys = normalizeCorrectAnswerKeys(raw);
  return keys.length === 1 ? keys[0] : '';
}

function isRecognizedNumericShortAnswerCell(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return false;
  return /^[-+]?\d+(?:[.,/]\d+)?$/.test(trimmed);
}

function isRecognizedExcelAnswerCell(raw: string, allowShortAnswer = false): boolean {
  const trimmed = (raw || '').trim();
  if (!trimmed) return false;
  if (normalizeCorrectAnswerKeys(trimmed).length > 0 || parseTrueFalseKey(trimmed) !== null) {
    return true;
  }
  if (allowShortAnswer) {
    return trimmed.length <= 120;
  }
  return false;
}

function extractExcelPartCellNumber(raw: string): number | null {
  const trimmed = (raw || '').trim();
  if (!trimmed) return null;
  const fromHeader = extractPartNumberFromHeader(trimmed);
  if (fromHeader !== null) return fromHeader;
  const romanBare = trimmed.toUpperCase();
  if (romanBare === 'I' || romanBare === '1') return 1;
  if (romanBare === 'II' || romanBare === '2') return 2;
  if (romanBare === 'III' || romanBare === '3') return 3;
  if (romanBare === 'IV' || romanBare === '4') return 4;
  return null;
}

function extractExcelPartMarker(row: string[]): number | null {
  const nonEmpty = row.map((c) => (c || '').trim()).filter(Boolean);
  if (nonEmpty.length === 0 || nonEmpty.length > 3) return null;
  for (const cell of nonEmpty) {
    const partNum = extractPartNumberFromHeader(cell);
    if (partNum !== null) return partNum;
  }
  return null;
}

function splitShortAnswerAlternatives(rawAns: string): string[] {
  const trimmed = rawAns.trim();
  if (!trimmed) return [];
  // Split explicit alternatives separated by |, ;;, or spaced " / " (without splitting fractions like "3/4")
  return trimmed
    .split(/\s*(?:\||;;|\s+\/\s+)\s*/)
    .map((v) => v.trim())
    .filter(Boolean);
}

export function parseRefInteger(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/^\d+$/.test(trimmed)) {
    const direct = Number(trimmed);
    return Number.isInteger(direct) && direct > 0 && direct <= 500 ? direct : null;
  }
  const m = trimmed.match(/^(?:câu|cau|bài|bai|question|q|stt|c|#)\s*#?\s*(\d+)\s*[:.)-]?$/i);
  if (m) {
    const n = Number(m[1]);
    return Number.isInteger(n) && n > 0 && n <= 500 ? n : null;
  }
  const numWithPunct = trimmed.match(/^(\d+)\s*[:.)-]+$/);
  if (numWithPunct) {
    const n = Number(numWithPunct[1]);
    return Number.isInteger(n) && n > 0 && n <= 500 ? n : null;
  }
  return null;
}

const QUESTION_ROW_LABELS = new Set([
  'cau',
  'cau hoi',
  'cau so',
  'stt',
  'so thu tu',
  'question',
  'question number',
  'question no',
  'ma cau',
  'ma cau hoi',
  'q',
]);

const ANSWER_ROW_LABELS = new Set([
  'dap an',
  'dap an dung',
  'da',
  'da dung',
  'answer',
  'correct',
  'correct answer',
  'key',
  'ket qua',
  'kq',
  'tra loi',
  'cau tra loi',
]);

const EXPLANATION_ROW_LABELS = new Set([
  'giai thich',
  'huong dan',
  'huong dan giai',
  'loi giai',
  'explanation',
  'ghi chu',
]);

const EXAM_CODE_LABELS = new Set([
  'ma de',
  'ma de thi',
  'de',
  'de so',
  'de thi',
  'exam code',
  'code',
]);

/** Lấy mã đề từ tên tệp Word, ví dụ "1.KT-HKI_TIN-10_7111.docx" -> "7111". */
export function examCodeFromFileName(fileName: string): string | undefined {
  return fileName.replace(/\.\w+$/, '').match(/(\d{3,5})$/)?.[1];
}

function extractExplicitExamCodeBanner(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const m = trimmed.match(
    /(?:^|\b)(?:đáp\s*án\s*)?(?:mã\s*đề(?:\s*thi)?|ma\s*de(?:\s*thi)?|đề\s*(?:số|thi|mã)?|de\s*(?:so|thi|ma)?|exam\s*code)\s*[:=\-#]?\s*([A-Za-z0-9_-]{1,20})(?:\s*\([^)]*\))?$/i
  );
  if (m) {
    const code = m[1].trim();
    if (code && !ANSWER_ROW_LABELS.has(normalizeHeaderLabel(code))) {
      return code;
    }
  }
  return null;
}

function extractBareExamCodeCell(raw: string): string | null {
  const explicit = extractExplicitExamCodeBanner(raw);
  if (explicit) return explicit;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 20) return null;
  const norm = normalizeHeaderLabel(trimmed);
  if (
    !norm ||
    QUESTION_ROW_LABELS.has(norm) ||
    ANSWER_ROW_LABELS.has(norm) ||
    EXPLANATION_ROW_LABELS.has(norm) ||
    EXAM_CODE_LABELS.has(norm)
  ) {
    return null;
  }
  if (/^[A-Za-z0-9][A-Za-z0-9_-]{0,19}$/.test(trimmed)) {
    return trimmed;
  }
  return null;
}

export function transposeGrid(grid: string[][]): string[][] {
  if (grid.length === 0) return [];
  const colCount = Math.max(0, ...grid.map((r) => r.length));
  if (colCount === 0) return [];
  const out: string[][] = [];
  for (let c = 0; c < colCount; c++) {
    const newRow: string[] = [];
    for (let r = 0; r < grid.length; r++) {
      newRow.push((grid[r]?.[c] ?? '').trim());
    }
    out.push(newRow);
  }
  return out;
}

function isRowEmpty(row: string[] | undefined): boolean {
  if (!row) return true;
  return row.every((cell) => !cell || cell.trim().length === 0);
}

function isStrictlyIncreasing(nums: number[]): boolean {
  for (let i = 1; i < nums.length; i++) {
    if (nums[i] <= nums[i - 1]) return false;
  }
  return true;
}

function isQuestionHeaderCell(raw: string): boolean {
  const norm = normalizeHeaderLabel(raw);
  if (QUESTION_ROW_LABELS.has(norm)) return true;
  if (/^(?:cau|stt)\s+ma\s+de$/.test(norm) || /^ma\s+de\s+cau$/.test(norm)) return true;
  return false;
}

function isExamCodeHeaderRow(row: string[]): boolean {
  const firstNonEmpty = row.find((c) => c.trim().length > 0) || '';
  const norm = normalizeHeaderLabel(firstNonEmpty);
  if (EXAM_CODE_LABELS.has(norm)) return true;
  if (/^cau\s+ma\s+de$/.test(norm)) return true; // "Câu \ Mã đề" -> columns are Mã đề
  return false;
}

interface SingleSheetParseOutput {
  byExamCode: Record<string, ParsedExcelAnswerRow[]>;
  hasExamCodes: boolean;
  detectedColumns: string[];
  hasPartColumn: boolean;
  usedPartMarkers: boolean;
  usedAutoSequence: boolean;
}

function parseHorizontalBlocks(rows: string[][]): SingleSheetParseOutput | null {
  const byExamCode: Record<string, ParsedExcelAnswerRow[]> = {};
  let blockCount = 0;
  let activeBannerExamCode = '';
  let sawExplicitExamCodes = false;
  let activeSectionPart: number | null = null;
  let autoPartCounter = 1;
  let prevBlockMaxRef = 0;
  let usedPartMarkers = false;
  let usedAutoSequence = false;

  const pushRowItem = (code: string, item: ParsedExcelAnswerRow) => {
    const key = code || '';
    if (!byExamCode[key]) byExamCode[key] = [];
    byExamCode[key].push({ ...item, examCode: key, seqNum: byExamCode[key].length + 1 });
  };

  for (let r = 0; r < rows.length; r++) {
    const qRow = rows[r];
    if (isRowEmpty(qRow)) continue;

    // Check if this row is a standalone "Phần I / II / III" divider
    const partMarker = extractExcelPartMarker(qRow);
    if (partMarker !== null && !qRow.some((c) => parseRefInteger(c || '') !== null)) {
      activeSectionPart = partMarker;
      autoPartCounter = partMarker;
      prevBlockMaxRef = 0;
      usedPartMarkers = true;
      continue;
    }

    // Check if this row is a standalone "Mã đề: 7111" banner
    const nonEmptyCells = qRow.map((c) => c.trim()).filter(Boolean);
    if (nonEmptyCells.length <= 2) {
      let foundBannerCode: string | null = null;
      if (nonEmptyCells.length === 1) {
        foundBannerCode = extractExplicitExamCodeBanner(nonEmptyCells[0]);
      } else if (
        nonEmptyCells.length === 2 &&
        EXAM_CODE_LABELS.has(normalizeHeaderLabel(nonEmptyCells[0]))
      ) {
        foundBannerCode = extractBareExamCodeCell(nonEmptyCells[1]);
      }
      if (foundBannerCode) {
        activeBannerExamCode = foundBannerCode;
        sawExplicitExamCodes = true;
        activeSectionPart = null;
        autoPartCounter = 1;
        prevBlockMaxRef = 0;
        continue;
      }
    }

    if (r >= rows.length - 1) continue;

    // Skip rows whose first label explicitly says columns are Mã đề (e.g. "Mã đề | 101 | 102" or "Câu \ Mã đề | 101 | 102")
    if (isExamCodeHeaderRow(qRow)) continue;

    // Skip rows filled mostly with A-F single letters
    let letterCountInQRow = 0;
    for (const cell of qRow) {
      if (normalizeCorrectAnswerKey(cell || '')) letterCountInQRow++;
    }
    if (letterCountInQRow >= 2) continue;

    // Extract candidate question columns
    const rawQCols: Array<{ col: number; refNum: number }> = [];
    for (let c = 0; c < qRow.length; c++) {
      const refNum = parseRefInteger(qRow[c] || '');
      if (refNum !== null) {
        rawQCols.push({ col: c, refNum });
      }
    }

    // Keep strictly increasing question columns (tolerating a trailing non-increasing total/summary number)
    const qCols: Array<{ col: number; refNum: number }> = [];
    for (const item of rawQCols) {
      if (qCols.length === 0 || item.refNum > qCols[qCols.length - 1].refNum) {
        qCols.push(item);
      } else if (qCols.length >= 3) {
        // Likely a trailing summary/count cell at the end of the row; stop collecting further cols
        break;
      } else {
        // Non-increasing early on -> reject row
        qCols.length = 0;
        break;
      }
    }

    const prefixLabelCells = qCols.length > 0 ? qRow.slice(0, qCols[0].col) : qRow;
    const hasQuestionRowLabel = prefixLabelCells.some((cell) => isQuestionHeaderCell(cell || ''));

    if (qCols.length === 0 || (qCols.length === 1 && !hasQuestionRowLabel)) continue;
    if (qCols.length >= 2 && !isStrictlyIncreasing(qCols.map((q) => q.refNum))) continue;

    // Guard against mistaking a vertical matrix header ("Câu | 101 | 102") for horizontal questions:
    // If rows below have sequential 1, 2... vertically in column 0..qCols[0].col-1, skip!
    if (qCols[0].col > 0 && r + 2 < rows.length) {
      const labelCol = qCols[0].col - 1;
      const v1 = parseRefInteger(rows[r + 1]?.[labelCol] || '');
      const v2 = parseRefInteger(rows[r + 2]?.[labelCol] || '');
      if (v1 !== null && v2 !== null && v2 > v1 && v1 <= 5) {
        continue;
      }
    }

    // Determine partNumber for this horizontal block
    const inlineRowPart = extractExcelPartMarker(prefixLabelCells);
    let blockPart = activeSectionPart ?? autoPartCounter;
    if (inlineRowPart !== null) {
      blockPart = inlineRowPart;
      autoPartCounter = inlineRowPart;
      usedPartMarkers = true;
    } else if (activeSectionPart === null && prevBlockMaxRef > 0 && qCols[0].refNum <= prevBlockMaxRef) {
      autoPartCounter += 1;
      blockPart = autoPartCounter;
      usedAutoSequence = true;
    }

    const qColSet = new Set(qCols.map((q) => q.col));

    // Scan below row r (skip at most 1 blank row, or a single metadata row like "Điểm") to find answer row(s)
    let firstAnswerRowIdx = -1;
    for (let offset = 1; offset <= 3 && r + offset < rows.length; offset++) {
      const candidateRow = rows[r + offset];
      if (isRowEmpty(candidateRow)) {
        if (offset === 1) continue;
        break;
      }

      if (extractExcelPartMarker(candidateRow) !== null) break;

      // If we hit another increasing question-number row before finding any answer row, stop
      const candQCols: number[] = [];
      for (let c = 0; c < candidateRow.length; c++) {
        const ref = parseRefInteger(candidateRow[c] || '');
        if (ref !== null) candQCols.push(ref);
      }
      const nonQCells = candidateRow.filter((_cell, cIdx) => !qColSet.has(cIdx));
      const hasAnswerLabel = nonQCells.some((c) => ANSWER_ROW_LABELS.has(normalizeHeaderLabel(c || '')));
      const hasExamCodeLabel = nonQCells.some((c) => extractBareExamCodeCell(c || '') !== null);

      if (candQCols.length >= 3 && isStrictlyIncreasing(candQCols) && !hasAnswerLabel && !hasExamCodeLabel) {
        break;
      }

      let answerHits = 0;
      let numericShortHits = 0;
      for (const { col } of qCols) {
        const val = candidateRow[col] || '';
        if (isRecognizedExcelAnswerCell(val, blockPart >= 3 || hasAnswerLabel || hasExamCodeLabel)) {
          answerHits++;
        }
        if (isRecognizedNumericShortAnswerCell(val)) {
          numericShortHits++;
        }
      }

      const enoughHits =
        (answerHits >= 2 && answerHits / qCols.length >= 0.25) ||
        (hasQuestionRowLabel && numericShortHits >= 2 && numericShortHits / qCols.length >= 0.25) ||
        ((hasAnswerLabel || hasExamCodeLabel) && (answerHits >= 1 || nonQCells.length > 0));

      if (enoughHits) {
        firstAnswerRowIdx = r + offset;
        break;
      }
    }

    if (firstAnswerRowIdx < 0) continue;

    // Collect 1 or more consecutive answer rows under this question row (e.g. multiple Mã đề rows)
    const answerRowIndices: number[] = [];
    for (let ar = firstAnswerRowIdx; ar < rows.length; ar++) {
      const aRow = rows[ar];
      if (isRowEmpty(aRow)) break;
      if (extractExcelPartMarker(aRow) !== null) break;

      const nonQCells = aRow.filter((_cell, cIdx) => !qColSet.has(cIdx));
      if (nonQCells.some((c) => EXPLANATION_ROW_LABELS.has(normalizeHeaderLabel(c || '')))) break;
      if (nonQCells.some((c) => isQuestionHeaderCell(c || '')) && answerRowIndices.length > 0) break;

      const hasAnswerLabel = nonQCells.some((c) => ANSWER_ROW_LABELS.has(normalizeHeaderLabel(c || '')));
      const hasExamCodeLabel = nonQCells.some((c) => extractBareExamCodeCell(c || '') !== null);

      let answerHits = 0;
      for (const { col } of qCols) {
        if (isRecognizedExcelAnswerCell(aRow[col] || '', blockPart >= 3 || hasAnswerLabel || hasExamCodeLabel)) {
          answerHits++;
        }
      }

      if (ar === firstAnswerRowIdx) {
        answerRowIndices.push(ar);
      } else {
        // Subsequent rows directly below must look like another Mã đề answer row
        const isSecondExamRow =
          (hasExamCodeLabel || hasAnswerLabel) && answerHits >= Math.max(1, Math.ceil(qCols.length * 0.25));
        if (!isSecondExamRow) break;
        answerRowIndices.push(ar);
      }
    }

    if (answerRowIndices.length === 0) continue;

    const lastAnswerRowIdx = answerRowIndices[answerRowIndices.length - 1];
    let expRow: string[] | null = null;
    if (answerRowIndices.length === 1 && lastAnswerRowIdx + 1 < rows.length) {
      const maybeExpRow = rows[lastAnswerRowIdx + 1];
      const leftExp = maybeExpRow.filter((_cell, cIdx) => !qColSet.has(cIdx));
      if (leftExp.some((c) => EXPLANATION_ROW_LABELS.has(normalizeHeaderLabel(c || '')))) {
        expRow = maybeExpRow;
      }
    }

    blockCount++;
    prevBlockMaxRef = qCols[qCols.length - 1].refNum;
    activeSectionPart = null;
    const multiRowsUnderSameHeader = answerRowIndices.length > 1;

    for (const ar of answerRowIndices) {
      const aRow = rows[ar];
      const leftLabelCandidates = aRow.slice(0, qCols[0].col);
      const allLabelCandidates = aRow.filter((_cell, cIdx) => !qColSet.has(cIdx));
      let rowExamCode = activeBannerExamCode;

      // 1. Check explicit exam code banners anywhere outside question columns (e.g. "Đáp án mã đề 7111")
      let foundExplicit = false;
      for (const rawCell of allLabelCandidates) {
        const cellVal = (rawCell || '').trim();
        if (!cellVal) continue;
        const explicitCode = extractExplicitExamCodeBanner(cellVal);
        if (explicitCode) {
          rowExamCode = explicitCode;
          sawExplicitExamCodes = true;
          foundExplicit = true;
          break;
        }
      }

      // 2. Otherwise check bare code labels to the left of question columns (closest to qCols first)
      if (!foundExplicit) {
        for (let lc = leftLabelCandidates.length - 1; lc >= 0; lc--) {
          const cellVal = (leftLabelCandidates[lc] || '').trim();
          if (!cellVal) continue;
          const norm = normalizeHeaderLabel(cellVal);
          if (ANSWER_ROW_LABELS.has(norm) || EXAM_CODE_LABELS.has(norm) || QUESTION_ROW_LABELS.has(norm)) {
            continue;
          }
          const bareCode = extractBareExamCodeCell(cellVal);
          if (bareCode && (multiRowsUnderSameHeader || isExamCodeHeaderRow(qRow) || !ANSWER_ROW_LABELS.has(norm))) {
            rowExamCode = bareCode;
            sawExplicitExamCodes = true;
            break;
          }
        }
      }

      for (const { col, refNum } of qCols) {
        const rawCorrect = (aRow[col] || '').trim();
        const correctKeys = normalizeCorrectAnswerKeys(rawCorrect);
        const correctKey = correctKeys.length === 1 ? correctKeys[0] : '';
        const explanation = expRow ? (expRow[col] || '').trim() : '';
        pushRowItem(rowExamCode, {
          rowNum: ar + 1,
          seqNum: 0,
          partNumber: blockPart,
          refNum,
          examCode: rowExamCode,
          questionText: '',
          options: [],
          rawCorrect,
          correctKey,
          correctKeys,
          explanation,
        });
      }
    }

    r = expRow ? lastAnswerRowIdx + 1 : lastAnswerRowIdx;
  }

  const keys = Object.keys(byExamCode);
  if (blockCount === 0 || keys.length === 0) return null;
  const hasCodes = sawExplicitExamCodes || keys.some((k) => k !== '');
  const detectedColumns = hasCodes
    ? ['hàng Câu', 'hàng Đáp án', 'nhãn Mã đề']
    : ['hàng Câu', 'hàng Đáp án'];
  return {
    byExamCode,
    hasExamCodes: hasCodes,
    detectedColumns,
    hasPartColumn: false,
    usedPartMarkers,
    usedAutoSequence,
  };
}

function parseVerticalMatrixToCodes(rows: string[][]): SingleSheetParseOutput | null {
  for (let r = 0; r < Math.min(rows.length - 2, 15); r++) {
    const row = rows[r];
    if (isRowEmpty(row)) continue;

    // Look for a question column label ("Câu", "STT", "Câu \ Mã đề") or leading "Mã đề" column when below has question numbers
    let refCol = row.findIndex((c) => isQuestionHeaderCell(c || ''));
    if (refCol < 0) {
      const codeColCandidate = row.findIndex((c) => EXAM_CODE_LABELS.has(normalizeHeaderLabel(c || '')));
      if (codeColCandidate >= 0 && r + 2 < rows.length) {
        const q1 = parseRefInteger(rows[r + 1]?.[codeColCandidate] || '');
        const q2 = parseRefInteger(rows[r + 2]?.[codeColCandidate] || '');
        if (q1 !== null && q2 !== null && q2 > q1) {
          refCol = codeColCandidate;
        }
      }
    }
    if (refCol < 0) continue;

    const partCol = row.findIndex((c) => VERTICAL_HEADER_ALIASES.part.includes(normalizeHeaderLabel(c || '')));

    // Determine which row holds the Mã đề headers (either row r itself, or row r+1 if row r says "Mã đề")
    let codeRowIdx = r;
    const rightHeaderNorms = row.slice(refCol + 1).map((c) => normalizeHeaderLabel(c || ''));
    if (
      rightHeaderNorms.some((n) => EXAM_CODE_LABELS.has(n)) &&
      r + 1 < rows.length &&
      rows[r + 1].slice(refCol + 1).some((c) => extractBareExamCodeCell(c || '') !== null)
    ) {
      codeRowIdx = r + 1;
    }

    const codeRow = rows[codeRowIdx];
    const codeCols: Array<{ col: number; code: string }> = [];
    for (let c = refCol + 1; c < codeRow.length; c++) {
      if (c === partCol) continue;
      const cell = (codeRow[c] || '').trim();
      if (!cell) continue;
      const norm = normalizeHeaderLabel(cell);
      if (ANSWER_ROW_LABELS.has(norm) || EXPLANATION_ROW_LABELS.has(norm) || QUESTION_ROW_LABELS.has(norm)) {
        continue;
      }
      const code = extractBareExamCodeCell(cell);
      if (code) {
        codeCols.push({ col: c, code });
      }
    }

    if (codeCols.length === 0) continue;

    // Collect rows below codeRowIdx tracking explicit Phần I/II/III markers and numbering restarts
    const byExamCode: Record<string, ParsedExcelAnswerRow[]> = {};
    for (const cc of codeCols) byExamCode[cc.code] = [];

    let verticalQCount = 0;
    let letterHits = 0;
    let currentPart = 1;
    let prevQNum = 0;
    let hasPartColumnValues = false;
    let usedPartMarkers = false;
    let usedAutoSequence = false;
    const subItemBuckets = new Map<
      string,
      {
        code: string;
        partNum: number;
        refNum: number;
        rowNum: number;
        subMap: Partial<Record<'a' | 'b' | 'c' | 'd', string>>;
      }
    >();

    for (let dr = codeRowIdx + 1; dr < rows.length; dr++) {
      const dRow = rows[dr];
      if (isRowEmpty(dRow)) continue;

      const markerPart = extractExcelPartMarker(dRow);
      if (markerPart !== null && parseRefInteger(dRow[refCol] || '') === null) {
        currentPart = markerPart;
        prevQNum = 0;
        usedPartMarkers = true;
        continue;
      }

      const refRaw = (dRow[refCol] || '').trim();
      if (!refRaw) continue;
      if (verticalQCount > 0 && isQuestionHeaderCell(refRaw)) break;

      let explicitPartOnRow = false;
      if (partCol >= 0 && (dRow[partCol] || '').trim()) {
        const colPart = extractExcelPartCellNumber(dRow[partCol] || '');
        if (colPart !== null) {
          currentPart = colPart;
          explicitPartOnRow = true;
          hasPartColumnValues = true;
        }
      }

      const subRowMatch = refRaw.match(/^(?:câu\s*|cau\s*)?(\d+)\s*[.):\-\s]*([a-dA-D])$/i);
      if (subRowMatch) {
        const parentRefNum = Number(subRowMatch[1]);
        const subLetter = subRowMatch[2].toLowerCase() as 'a' | 'b' | 'c' | 'd';
        if (!explicitPartOnRow && prevQNum > 0 && parentRefNum <= prevQNum && subLetter === 'a') {
          currentPart += 1;
          usedAutoSequence = true;
        }
        prevQNum = parentRefNum;
        for (const cc of codeCols) {
          const val = (dRow[cc.col] || '').trim();
          const bucketKey = `${cc.code}::${currentPart}::${parentRefNum}`;
          let bucket = subItemBuckets.get(bucketKey);
          if (!bucket) {
            bucket = {
              code: cc.code,
              partNum: currentPart,
              refNum: parentRefNum,
              rowNum: dr + 1,
              subMap: {},
            };
            subItemBuckets.set(bucketKey, bucket);
          }
          bucket.subMap[subLetter] = val;
          if (
            bucket.subMap.a !== undefined &&
            bucket.subMap.b !== undefined &&
            bucket.subMap.c !== undefined &&
            bucket.subMap.d !== undefined
          ) {
            const combinedRaw = `a-${bucket.subMap.a}, b-${bucket.subMap.b}, c-${bucket.subMap.c}, d-${bucket.subMap.d}`;
            byExamCode[cc.code].push({
              rowNum: bucket.rowNum,
              seqNum: byExamCode[cc.code].length + 1,
              partNumber: bucket.partNum,
              refNum: bucket.refNum,
              examCode: cc.code,
              questionType: 'true_false_group',
              questionText: '',
              options: [],
              rawCorrect: combinedRaw,
              correctKey: '',
              correctKeys: [],
              explanation: '',
            });
            subItemBuckets.delete(bucketKey);
            letterHits++;
          }
        }
        verticalQCount++;
        continue;
      }

      const qNum = parseRefInteger(refRaw);
      if (qNum === null) continue;
      if (prevQNum > 0 && qNum <= prevQNum && markerPart === null && !explicitPartOnRow) {
        currentPart += 1;
        usedAutoSequence = true;
      }
      prevQNum = qNum;
      verticalQCount++;

      for (const cc of codeCols) {
        const rawCorrect = (dRow[cc.col] || '').trim();
        if (isRecognizedExcelAnswerCell(rawCorrect, true)) {
          if (isRecognizedExcelAnswerCell(rawCorrect, currentPart >= 3)) letterHits++;
        }
        const correctKeys = normalizeCorrectAnswerKeys(rawCorrect);
        const correctKey = correctKeys.length === 1 ? correctKeys[0] : '';
        byExamCode[cc.code].push({
          rowNum: dr + 1,
          seqNum: byExamCode[cc.code].length + 1,
          partNumber: currentPart,
          refNum: qNum,
          examCode: cc.code,
          questionText: '',
          options: [],
          rawCorrect,
          correctKey,
          correctKeys,
          explanation: '',
        });
      }
    }

    if (verticalQCount >= 2 && (letterHits >= 2 || Object.values(byExamCode).some((list) => list.length >= 2))) {
      const detectedColumns: string[] = [];
      if (partCol >= 0 && rows[r][partCol]?.trim()) {
        detectedColumns.push(`cột ${rows[r][partCol].trim()}`);
      }
      const refHeaderText = rows[r][refCol]?.trim() || 'Câu';
      detectedColumns.push(`cột ${refHeaderText}`);
      detectedColumns.push(
        codeCols.length <= 3
          ? `cột Mã đề (${codeCols.map((c) => c.code).join(', ')})`
          : `cột Mã đề (${codeCols.length} mã)`
      );
      return {
        byExamCode,
        hasExamCodes: true,
        detectedColumns,
        hasPartColumn: partCol >= 0 && hasPartColumnValues,
        usedPartMarkers,
        usedAutoSequence,
      };
    }
  }

  return null;
}

const VERTICAL_HEADER_ALIASES = {
  part: ['phan', 'phan so', 'part', 'section', 'muc'],
  ref: ['cau', 'cau hoi', 'cau so', 'stt', 'so thu tu', 'question number', 'question no', 'question', 'ma cau', 'ma cau hoi', 'q'],
  correct: ['correct', 'correct answer', 'answer', 'dap an dung', 'dap an', 'ket qua', 'kq', 'da dung', 'da', 'tra loi', 'cau tra loi', 'key'],
  examCode: ['ma de', 'ma de thi', 'de', 'de so', 'de thi', 'exam code', 'code'],
  explanation: ['explanation', 'giai thich', 'huong dan', 'huong dan giai', 'loi giai', 'ghi chu'],
  type: ['type', 'question type', 'loai', 'loai cau hoi', 'dang', 'dang cau hoi'],
};

function parseVerticalHeaderTables(rows: string[][]): SingleSheetParseOutput | null {
  const scanLimit = Math.min(rows.length - 1, 15);

  // 1. Multi-column vertical key grid header (e.g. "Câu | Đáp án | Câu | Đáp án")
  for (let r = 0; r < scanLimit; r++) {
    const normRow = rows[r].map((c) => normalizeHeaderLabel(c || ''));
    const pairCols: Array<{ refCol: number; correctCol: number }> = [];
    for (let c = 0; c < normRow.length - 1; c++) {
      if (
        VERTICAL_HEADER_ALIASES.ref.includes(normRow[c]) &&
        VERTICAL_HEADER_ALIASES.correct.includes(normRow[c + 1])
      ) {
        pairCols.push({ refCol: c, correctCol: c + 1 });
      }
    }
    if (pairCols.length >= 2) {
      interface RawGridCell {
        rowNum: number;
        pairIdx: number;
        refNum: number | null;
        rawCorrect: string;
        correctKey: string;
        correctKeys: string[];
      }
      const byPair: RawGridCell[][] = pairCols.map(() => []);
      const rowMajor: RawGridCell[] = [];
      for (let dr = r + 1; dr < rows.length; dr++) {
        const cols = rows[dr];
        if (isRowEmpty(cols)) continue;
        pairCols.forEach((pair, pIdx) => {
          const refNum = parseRefInteger(cols[pair.refCol] || '');
          const rawCorrect = (cols[pair.correctCol] || '').trim();
          const correctKeys = normalizeCorrectAnswerKeys(rawCorrect);
          const correctKey = correctKeys.length === 1 ? correctKeys[0] : '';
          if (refNum !== null || correctKeys.length > 0 || rawCorrect) {
            const cellItem: RawGridCell = {
              rowNum: dr + 1,
              pairIdx: pIdx,
              refNum,
              rawCorrect,
              correctKey,
              correctKeys,
            };
            byPair[pIdx].push(cellItem);
            rowMajor.push(cellItem);
          }
        });
      }
      const colMajor = byPair.flat();
      const countRestarts = (seq: RawGridCell[]): number => {
        let restarts = 0;
        let prev = 0;
        for (const it of seq) {
          if (it.refNum !== null) {
            if (prev > 0 && it.refNum <= prev) restarts++;
            prev = it.refNum;
          }
        }
        return restarts;
      };
      const ordered = countRestarts(colMajor) <= countRestarts(rowMajor) ? colMajor : rowMajor;

      const items: ParsedExcelAnswerRow[] = [];
      let currentPart = 1;
      let prevRef = 0;
      let usedAutoSequence = false;
      for (const cell of ordered) {
        if (cell.refNum !== null) {
          if (prevRef > 0 && cell.refNum <= prevRef) {
            currentPart += 1;
            usedAutoSequence = true;
          }
          prevRef = cell.refNum;
        }
        items.push({
          rowNum: cell.rowNum,
          seqNum: items.length + 1,
          partNumber: currentPart,
          refNum: cell.refNum,
          examCode: '',
          questionText: '',
          options: [],
          rawCorrect: cell.rawCorrect,
          correctKey: cell.correctKey,
          correctKeys: cell.correctKeys,
          explanation: '',
        });
      }
      if (items.length > 0 && items.some((it) => (it.correctKeys && it.correctKeys.length > 0) || it.rawCorrect.trim() !== '')) {
        const refHeader = rows[r][pairCols[0].refCol]?.trim() || 'Câu';
        const corrHeader = rows[r][pairCols[0].correctCol]?.trim() || 'Đáp án';
        return {
          byExamCode: { '': items },
          hasExamCodes: false,
          detectedColumns: [`cột ${refHeader}`, `cột ${corrHeader} (${pairCols.length} cặp cột)`],
          hasPartColumn: false,
          usedPartMarkers: false,
          usedAutoSequence,
        };
      }
    }
  }

  // 2. Standard single-table vertical header ("Câu"/"STT" + "Đáp án", plus optional "Phần" / "Loại" / "Mã đề" / "Giải thích")
  for (let r = 0; r < scanLimit; r++) {
    const normRow = rows[r].map((c) => normalizeHeaderLabel(c || ''));
    const refCol = normRow.findIndex((cell) => VERTICAL_HEADER_ALIASES.ref.includes(cell));
    const correctCol = normRow.findIndex((cell) => VERTICAL_HEADER_ALIASES.correct.includes(cell));
    if (refCol < 0 || correctCol < 0) continue;

    const partCol = normRow.findIndex((cell) => VERTICAL_HEADER_ALIASES.part.includes(cell));
    const examCodeCol = normRow.findIndex((cell) => VERTICAL_HEADER_ALIASES.examCode.includes(cell));
    const explanationCol = normRow.findIndex((cell) => VERTICAL_HEADER_ALIASES.explanation.includes(cell));
    const typeCol = normRow.findIndex((cell) => VERTICAL_HEADER_ALIASES.type.includes(cell));

    const byExamCode: Record<string, ParsedExcelAnswerRow[]> = {};
    let activeBannerCode = '';
    let hasExamCodes = examCodeCol >= 0;
    const currentPartByCode = new Map<string, number>();
    const lastRefByCode = new Map<string, number>();
    let hasPartColumnValues = false;
    let usedPartMarkers = false;
    let usedAutoSequence = false;

    const subItemBuckets = new Map<
      string,
      {
        examCode: string;
        partNumber: number;
        refNum: number;
        rowNum: number;
        subMap: Partial<Record<'a' | 'b' | 'c' | 'd', string>>;
        explanation: string;
      }
    >();

    for (let dr = r + 1; dr < rows.length; dr++) {
      const cols = rows[dr];
      if (isRowEmpty(cols)) continue;

      // Inline "Phần I / II / III" divider row
      const rowPartMarker = extractExcelPartMarker(cols);
      const refRaw = (cols[refCol] || '').trim();
      const rawCorrect = (cols[correctCol] || '').trim();

      if (rowPartMarker !== null && parseRefInteger(refRaw) === null && !rawCorrect) {
        usedPartMarkers = true;
        if (currentPartByCode.size === 0) {
          currentPartByCode.set(activeBannerCode || '', rowPartMarker);
          lastRefByCode.set(activeBannerCode || '', 0);
        } else {
          for (const k of currentPartByCode.keys()) {
            currentPartByCode.set(k, rowPartMarker);
            lastRefByCode.set(k, 0);
          }
        }
        continue;
      }

      const rowType = typeCol >= 0 ? normalizeQuestionTypeTag(cols[typeCol] || '') || undefined : undefined;

      // Check for inline Mã đề banner row inside vertical table
      if (!refRaw && !rawCorrect) {
        const firstNonEmpty = cols.find((c) => c.trim().length > 0) || '';
        const banner = extractExplicitExamCodeBanner(firstNonEmpty);
        if (banner) {
          activeBannerCode = banner;
          hasExamCodes = true;
          currentPartByCode.set(banner, 1);
          lastRefByCode.set(banner, 0);
        }
        continue;
      }

      let rowExamCode = activeBannerCode;
      if (examCodeCol >= 0) {
        const cellCode = extractBareExamCodeCell(cols[examCodeCol] || '');
        if (cellCode) rowExamCode = cellCode;
      }
      const key = rowExamCode || '';
      const explanation = explanationCol >= 0 ? (cols[explanationCol] || '').trim() : '';

      let partNumber = currentPartByCode.get(key) ?? 1;
      let explicitPartOnRow = false;
      if (partCol >= 0 && (cols[partCol] || '').trim()) {
        const parsedColPart = extractExcelPartCellNumber(cols[partCol] || '');
        if (parsedColPart !== null) {
          partNumber = parsedColPart;
          explicitPartOnRow = true;
          hasPartColumnValues = true;
        }
      }

      // Support vertical sub-rows like "1a | Đ", "1b | S", "Câu 1a | Đúng"
      const subRowMatch = refRaw.match(/^(?:câu\s*|cau\s*)?(\d+)\s*[.):\-\s]*([a-dA-D])$/i);
      if (subRowMatch) {
        const parentRefNum = Number(subRowMatch[1]);
        const subLetter = subRowMatch[2].toLowerCase() as 'a' | 'b' | 'c' | 'd';
        const prevRef = lastRefByCode.get(key) ?? 0;
        if (!explicitPartOnRow && prevRef > 0 && parentRefNum <= prevRef && subLetter === 'a') {
          partNumber += 1;
          usedAutoSequence = true;
        }
        currentPartByCode.set(key, partNumber);
        lastRefByCode.set(key, parentRefNum);

        const bucketKey = `${key}::${partNumber}::${parentRefNum}`;
        let bucket = subItemBuckets.get(bucketKey);
        if (!bucket) {
          bucket = {
            examCode: key,
            partNumber,
            refNum: parentRefNum,
            rowNum: dr + 1,
            subMap: {},
            explanation,
          };
          subItemBuckets.set(bucketKey, bucket);
        }
        bucket.subMap[subLetter] = rawCorrect;
        if (!bucket.explanation && explanation) bucket.explanation = explanation;
        if (
          bucket.subMap.a !== undefined &&
          bucket.subMap.b !== undefined &&
          bucket.subMap.c !== undefined &&
          bucket.subMap.d !== undefined
        ) {
          const combinedRaw = `a-${bucket.subMap.a}, b-${bucket.subMap.b}, c-${bucket.subMap.c}, d-${bucket.subMap.d}`;
          if (!byExamCode[key]) byExamCode[key] = [];
          byExamCode[key].push({
            rowNum: bucket.rowNum,
            seqNum: byExamCode[key].length + 1,
            partNumber: bucket.partNumber,
            refNum: bucket.refNum,
            examCode: key,
            questionType: 'true_false_group',
            questionText: '',
            options: [],
            rawCorrect: combinedRaw,
            correctKey: '',
            correctKeys: [],
            explanation: bucket.explanation,
          });
          subItemBuckets.delete(bucketKey);
        }
        continue;
      }

      const refNum = parseRefInteger(refRaw);
      const prevRef = lastRefByCode.get(key) ?? 0;
      if (refNum !== null) {
        if (!explicitPartOnRow && prevRef > 0 && refNum <= prevRef) {
          partNumber += 1;
          usedAutoSequence = true;
        }
        currentPartByCode.set(key, partNumber);
        lastRefByCode.set(key, refNum);
      }

      const correctKeys = normalizeCorrectAnswerKeys(rawCorrect);
      const correctKey = correctKeys.length === 1 ? correctKeys[0] : '';

      if (refNum === null && !rawCorrect && !rowType) continue;

      if (!byExamCode[key]) byExamCode[key] = [];
      byExamCode[key].push({
        rowNum: dr + 1,
        seqNum: byExamCode[key].length + 1,
        partNumber,
        refNum,
        examCode: key,
        questionType: rowType,
        questionText: '',
        options: [],
        rawCorrect,
        correctKey,
        correctKeys,
        explanation,
      });
    }

    const allItems = Object.values(byExamCode).flat();
    if (allItems.length > 0 && allItems.some((it) => it.rawCorrect.trim() !== '')) {
      const detectedColumns: string[] = [];
      if (examCodeCol >= 0 && rows[r][examCodeCol]?.trim()) {
        detectedColumns.push(`cột ${rows[r][examCodeCol].trim()}`);
      }
      if (partCol >= 0 && rows[r][partCol]?.trim()) {
        detectedColumns.push(`cột ${rows[r][partCol].trim()}`);
      }
      detectedColumns.push(`cột ${rows[r][refCol]?.trim() || 'Câu'}`);
      detectedColumns.push(`cột ${rows[r][correctCol]?.trim() || 'Đáp án'}`);
      if (typeCol >= 0 && rows[r][typeCol]?.trim()) {
        detectedColumns.push(`cột ${rows[r][typeCol].trim()}`);
      }
      if (explanationCol >= 0 && rows[r][explanationCol]?.trim()) {
        detectedColumns.push(`cột ${rows[r][explanationCol].trim()}`);
      }
      return {
        byExamCode,
        hasExamCodes: hasExamCodes || Object.keys(byExamCode).some((k) => k !== ''),
        detectedColumns,
        hasPartColumn: partCol >= 0 && hasPartColumnValues,
        usedPartMarkers,
        usedAutoSequence,
      };
    }
  }

  return null;
}

function parseHeaderlessVerticalTable(rows: string[][]): SingleSheetParseOutput | null {
  const colPairs: Array<{ refCol: number; ansCol: number }> = [];
  const maxCols = Math.max(0, ...rows.map((r) => r.length));
  for (let c = 0; c + 1 < maxCols; c++) {
    let refHits = 0;
    let ansHits = 0;
    for (const row of rows) {
      const refVal = parseRefInteger(row[c] || '');
      const ansVal = (row[c + 1] || '').trim();
      if (refVal !== null) {
        refHits++;
        if (isRecognizedExcelAnswerCell(ansVal, true)) {
          ansHits++;
        }
      }
    }
    if (refHits >= 2 && ansHits >= 2) {
      colPairs.push({ refCol: c, ansCol: c + 1 });
      c++; // avoid overlapping pairs
    }
  }
  if (colPairs.length === 0) return null;

  const items: ParsedExcelAnswerRow[] = [];
  let currentPart = 1;
  let prevRef = 0;
  let usedPartMarkers = false;
  let usedAutoSequence = false;

  for (const pair of colPairs) {
    for (let r = 0; r < rows.length; r++) {
      const row = rows[r];
      if (isRowEmpty(row)) continue;
      const marker = extractExcelPartMarker(row);
      if (marker !== null && parseRefInteger(row[pair.refCol] || '') === null) {
        currentPart = marker;
        prevRef = 0;
        usedPartMarkers = true;
        continue;
      }
      const refNum = parseRefInteger(row[pair.refCol] || '');
      const rawCorrect = (row[pair.ansCol] || '').trim();
      if (refNum === null || !rawCorrect) continue;
      if (prevRef > 0 && refNum <= prevRef) {
        currentPart += 1;
        usedAutoSequence = true;
      }
      prevRef = refNum;
      const correctKeys = normalizeCorrectAnswerKeys(rawCorrect);
      const correctKey = correctKeys.length === 1 ? correctKeys[0] : '';
      items.push({
        rowNum: r + 1,
        seqNum: items.length + 1,
        partNumber: currentPart,
        refNum,
        examCode: '',
        questionText: '',
        options: [],
        rawCorrect,
        correctKey,
        correctKeys,
        explanation: '',
      });
    }
  }

  if (items.length < 2) return null;
  return {
    byExamCode: { '': items },
    hasExamCodes: false,
    detectedColumns: ['cột Câu (không tiêu đề)', 'cột Đáp án (không tiêu đề)'],
    hasPartColumn: false,
    usedPartMarkers,
    usedAutoSequence,
  };
}

function parseCompactFallback(rows: string[][]): {
  items: ParsedExcelAnswerRow[];
  usedAutoSequence: boolean;
} | null {
  const inferredItems: ParsedExcelAnswerRow[] = [];
  let currentPart = 1;
  let prevRef = 0;
  let usedAutoSequence = false;
  for (let r = 0; r < rows.length; r++) {
    const cols = rows[r].map((c) => c.trim());
    const nonEmpty = cols.filter((c) => c.length > 0);
    if (nonEmpty.length === 0) continue;

    if (nonEmpty.length === 1) {
      const pairs = Array.from(nonEmpty[0].matchAll(/(?:câu\s*)?(\d+)\s*[:.\-)]?\s*([A-F])\b/gi));
      if (pairs.length > 0) {
        for (const p of pairs) {
          const refNum = Number(p[1]);
          const validRef = Number.isInteger(refNum) ? refNum : null;
          if (validRef !== null) {
            if (prevRef > 0 && validRef <= prevRef) {
              currentPart += 1;
              usedAutoSequence = true;
            }
            prevRef = validRef;
          }
          const key = p[2].toUpperCase();
          inferredItems.push({
            rowNum: r + 1,
            seqNum: inferredItems.length + 1,
            partNumber: currentPart,
            refNum: validRef,
            examCode: '',
            questionText: '',
            options: [],
            rawCorrect: key,
            correctKey: key,
            explanation: '',
          });
        }
      }
    }
  }
  return inferredItems.length > 0 ? { items: inferredItems, usedAutoSequence } : null;
}

function parseSingleSheetGrid(grid: string[][]): (SingleSheetParseOutput & {
  layout: 'horizontal' | 'vertical' | 'transposed_vertical' | 'compact';
}) | null {
  if (grid.length === 0) return null;

  // 1. Vertical matrix ("Câu | 7111 | 7112" -> transpose to horizontal blocks)
  const vMatrix = parseVerticalMatrixToCodes(grid);
  if (vMatrix) {
    return { ...vMatrix, layout: 'vertical' };
  }

  // 2. Vertical table with explicit headers ("Câu"/"STT" + "Đáp án", optionally with "Mã đề")
  const vTable = parseVerticalHeaderTables(grid);
  if (vTable) {
    return { ...vTable, layout: 'vertical' };
  }

  // 3. Horizontal answer blocks ("Câu 1..20" over "Đáp án A..D", stacked blocks, optional Mã đề)
  const hBlocks = parseHorizontalBlocks(grid);
  if (hBlocks) {
    return { ...hBlocks, layout: 'horizontal' };
  }

  // 4. Headerless vertical pairs ("1 | A", "2 | B", ..., "1 | ĐSĐS") with auto-part restart detection
  const vHeaderless = parseHeaderlessVerticalTable(grid);
  if (vHeaderless) {
    return { ...vHeaderless, layout: 'vertical' };
  }

  // 5. Transposed grid fallback (handles headerless horizontal grids)
  const transposed = transposeGrid(grid);
  const tBlocks = parseHorizontalBlocks(transposed);
  if (tBlocks) {
    return { ...tBlocks, layout: 'transposed_vertical' };
  }

  // 6. Compact single-cell pairs ("1A 2B 3C")
  const compact = parseCompactFallback(grid);
  if (compact) {
    return {
      byExamCode: { '': compact.items },
      hasExamCodes: false,
      detectedColumns: ['ô gộp Câu-Đáp án'],
      hasPartColumn: false,
      usedPartMarkers: false,
      usedAutoSequence: compact.usedAutoSequence,
      layout: 'compact',
    };
  }

  return null;
}

function formatDiagnosticError(sheets: SheetGrid[]): string {
  const nonEmptySheets = sheets.filter((s) => s.rowCount > 0 && s.colCount > 0);
  if (nonEmptySheets.length === 0) {
    return 'Không nhận diện được bảng đáp án vì tệp Excel trống (đã đọc: 0 hàng × 0 cột, không có ô dữ liệu).';
  }

  const summaries = nonEmptySheets.slice(0, 3).map((s) => {
    const previewCells =
      s.firstFiveCells.length > 0
        ? s.firstFiveCells.map((c) => `"${c.length > 40 ? c.slice(0, 40) + '...' : c}"`).join(', ')
        : '(trống)';
    return `Sheet "${s.sheetName}": ${s.rowCount} hàng × ${s.colCount} cột; 5 ô đầu tiên: [${previewCells}]`;
  });

  return (
    `Không nhận diện được bố cục bảng đáp án trong tệp Excel (${summaries.join(' | ')}). ` +
    'Hệ thống hỗ trợ bố cục ngang (hàng số câu tăng dần + hàng đáp án bên dưới) và bố cục dọc (cột Câu/STT + cột Đáp án).'
  );
}

function cleanSheetNameAsExamCode(sheetName: string): string {
  const explicit = extractExplicitExamCodeBanner(sheetName);
  if (explicit) return explicit;
  return sheetName.trim();
}

export function parseExcelWorkbookSheets(sheets: SheetGrid[]): ParsedWorkbookAnswers {
  if (sheets.length === 0) {
    return {
      hasExamCodes: false,
      availableExamCodes: [],
      byExamCode: {},
      fatalError: 'Tệp Excel đáp án không có sheet dữ liệu (0 hàng × 0 cột).',
    };
  }

  const parsedSheets: Array<{
    sheet: SheetGrid;
    parsed: NonNullable<ReturnType<typeof parseSingleSheetGrid>>;
  }> = [];

  for (const sheet of sheets) {
    if (sheet.rowCount === 0 || sheet.colCount === 0) continue;
    const res = parseSingleSheetGrid(sheet.grid);
    if (res) {
      parsedSheets.push({ sheet, parsed: res });
    }
  }

  if (parsedSheets.length === 0) {
    return {
      hasExamCodes: false,
      availableExamCodes: [],
      byExamCode: {},
      fatalError: formatDiagnosticError(sheets),
    };
  }

  // Merge results across sheets
  if (parsedSheets.length === 1) {
    const only = parsedSheets[0];
    const codes = Object.keys(only.parsed.byExamCode).filter((k) => k !== '');
    return {
      hasExamCodes: only.parsed.hasExamCodes && codes.length > 0,
      availableExamCodes: codes,
      byExamCode: only.parsed.byExamCode,
      detectedLayout: only.parsed.layout,
      detectedSheetName: only.sheet.sheetName,
      detectedColumns: only.parsed.detectedColumns,
      hasPartColumn: only.parsed.hasPartColumn,
      usedPartMarkers: only.parsed.usedPartMarkers,
      usedAutoSequence: only.parsed.usedAutoSequence,
    };
  }

  // Multiple sheets produced valid answer tables
  const mergedByExamCode: Record<string, ParsedExcelAnswerRow[]> = {};
  for (const entry of parsedSheets) {
    const entryCodes = Object.keys(entry.parsed.byExamCode).filter((k) => k !== '');
    if (entry.parsed.hasExamCodes && entryCodes.length > 0) {
      for (const code of entryCodes) {
        if (!mergedByExamCode[code]) mergedByExamCode[code] = [];
        mergedByExamCode[code].push(...entry.parsed.byExamCode[code]);
      }
    } else if (entry.parsed.byExamCode['']) {
      // Treat each distinct sheet as an exam code using its sheet name
      const sheetCode = cleanSheetNameAsExamCode(entry.sheet.sheetName);
      if (!mergedByExamCode[sheetCode]) mergedByExamCode[sheetCode] = [];
      mergedByExamCode[sheetCode].push(
        ...entry.parsed.byExamCode[''].map((item) => ({ ...item, examCode: sheetCode }))
      );
    }
  }

  const allCodes = Object.keys(mergedByExamCode).filter((k) => k !== '');
  const detectedCols = Array.from(
    new Set(parsedSheets.flatMap((p) => p.parsed.detectedColumns || []))
  );
  return {
    hasExamCodes: allCodes.length > 0,
    availableExamCodes: allCodes,
    byExamCode: mergedByExamCode,
    detectedLayout: parsedSheets[0].parsed.layout,
    detectedSheetName: parsedSheets.map((p) => p.sheet.sheetName).join(', '),
    detectedColumns: detectedCols,
    hasPartColumn: parsedSheets.some((p) => p.parsed.hasPartColumn),
    usedPartMarkers: parsedSheets.some((p) => p.parsed.usedPartMarkers),
    usedAutoSequence: parsedSheets.some((p) => p.parsed.usedAutoSequence),
  };
}

export function parseExcelAnswerSheetRows(rows: string[][]): {
  items: ParsedExcelAnswerRow[];
  fatalError?: string;
} {
  const nonEmptyCells: string[] = [];
  let maxCol = 0;
  for (const r of rows) {
    if (r.length > maxCol) maxCol = r.length;
    for (const c of r) {
      const t = (c || '').trim();
      if (t && nonEmptyCells.length < 5) nonEmptyCells.push(t);
    }
  }
  const sheet: SheetGrid = {
    sheetName: 'Sheet1',
    rowCount: rows.length,
    colCount: maxCol,
    firstFiveCells: nonEmptyCells,
    grid: rows.map((r) => r.map((c) => (c || '').trim())),
  };
  const parsed = parseExcelWorkbookSheets([sheet]);
  if (parsed.fatalError) {
    return { items: [], fatalError: parsed.fatalError };
  }
  const firstKey = parsed.availableExamCodes[0] ?? '';
  return { items: parsed.byExamCode[firstKey] || Object.values(parsed.byExamCode)[0] || [] };
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function matchExamCodeFromFilename(wordFilename: string, availableCodes: string[]): string | null {
  if (!wordFilename || availableCodes.length === 0) return null;

  // Prefer explicit trailing 3-5 digit exam code from filename (e.g. "1.KT-HKI_TIN-10_7111.docx" -> "7111")
  const trailingCode = examCodeFromFileName(wordFilename);
  if (trailingCode) {
    const exactTrailing = availableCodes.find((c) => normalizeHeaderLabel(c) === normalizeHeaderLabel(trailingCode));
    if (exactTrailing) return exactTrailing;
    const containedTrailing = availableCodes.filter((c) => c.includes(trailingCode));
    if (containedTrailing.length === 1) return containedTrailing[0];
  }

  const baseName = wordFilename.replace(/\.[^.]+$/, '');
  const normBase = normalizeHeaderLabel(baseName);
  const tokens = normBase.split(/\s+/).filter(Boolean);

  const exactTokenMatches: string[] = [];
  const attachedMatches: string[] = [];

  for (const code of availableCodes) {
    const normCode = normalizeHeaderLabel(code);
    if (!normCode) continue;

    if (tokens.includes(normCode)) {
      exactTokenMatches.push(code);
      continue;
    }

    const pattern = new RegExp(`(?:^|[^a-z0-9])(?:ma\\s*de|de|code)?${escapeRegExp(normCode)}(?:$|[^a-z0-9])`, 'i');
    if (pattern.test(normBase) || pattern.test(baseName.toLowerCase())) {
      attachedMatches.push(code);
    }
  }

  if (exactTokenMatches.length === 1) return exactTokenMatches[0];
  if (exactTokenMatches.length > 1) {
    // Prefer longest exact token match
    const sorted = [...exactTokenMatches].sort((a, b) => b.length - a.length);
    if (sorted[0].length > sorted[1].length) return sorted[0];
    return null;
  }

  if (attachedMatches.length === 1) return attachedMatches[0];
  if (attachedMatches.length > 1) {
    const sorted = [...attachedMatches].sort((a, b) => b.length - a.length);
    if (sorted[0].length > sorted[1].length) return sorted[0];
    return null;
  }

  return null;
}

function resolveCorrectFromRaw(
  rawCorrect: string,
  correctKey: string,
  candidateOptions: Array<{ key: string; text: string }>
): { key: string; byText: boolean } | null {
  if (correctKey && candidateOptions.some((o) => o.key === correctKey)) {
    return { key: correctKey, byText: false };
  }

  const trimmed = rawCorrect.trim();
  if (!trimmed) return null;

  // Handle "A. Hà Nội" or "B) 2x"
  const prefixMatch = trimmed.match(/^\(?([A-F])\)?\s*[.)\-:]\s*(.+)$/i);
  if (prefixMatch) {
    const pKey = prefixMatch[1].toUpperCase();
    if (candidateOptions.some((o) => o.key === pKey)) {
      return { key: pKey, byText: false };
    }
  }

  // Full-text comparison against Word's own option texts (without overwriting Word text)
  const normRaw = normalizeCompareText(prefixMatch ? prefixMatch[2] : trimmed);
  if (!normRaw) return null;

  const exactMatches = candidateOptions.filter((o) => normalizeCompareText(o.text) === normRaw);
  if (exactMatches.length === 1) {
    return { key: exactMatches[0].key, byText: true };
  }

  if (normRaw.length >= 4) {
    const partialMatches = candidateOptions.filter((o) => {
      const normOpt = normalizeCompareText(o.text);
      return normOpt.length >= 3 && (normOpt.includes(normRaw) || normRaw.includes(normOpt));
    });
    if (partialMatches.length === 1) {
      return { key: partialMatches[0].key, byText: true };
    }
  }

  return null;
}

function resolveMultipleCorrectFromRaw(
  rawCorrect: string,
  correctKeys: string[] | undefined,
  candidateOptions: Array<{ key: string; text: string }>
): { keys: string[]; byText: boolean } | null {
  const keysList = correctKeys && correctKeys.length > 0 ? correctKeys : normalizeCorrectAnswerKeys(rawCorrect);
  const validOptionKeys = new Set(candidateOptions.map((o) => o.key));

  if (keysList.length > 0 && keysList.every((k) => validOptionKeys.has(k))) {
    return { keys: keysList, byText: false };
  }

  const trimmed = rawCorrect.trim();
  if (!trimmed) return null;

  // True/False Vietnamese/English cell values matched against 2 options
  const normLower = normalizeHeaderLabel(trimmed);
  if (candidateOptions.length === 2 && ['dung', 'true', 'sai', 'false', 't', 'f', 'd', 's'].includes(normLower)) {
    const wantTrue = normLower === 'dung' || normLower === 'true' || normLower === 't' || normLower === 'd';
    const matched = candidateOptions.find((o) => {
      const optNorm = normalizeHeaderLabel(o.text);
      return wantTrue
        ? optNorm === 'dung' || optNorm === 'true'
        : optNorm === 'sai' || optNorm === 'false';
    });
    if (matched) {
      return { keys: [matched.key], byText: true };
    }
  }

  const single = resolveCorrectFromRaw(rawCorrect, keysList.length === 1 ? keysList[0] : '', candidateOptions);
  if (single) {
    return { keys: [single.key], byText: single.byText };
  }

  return null;
}

export function analyzeWordAndExcelWorkbook(
  wordRawText: string,
  sheets: SheetGrid[],
  options: { wordFilename?: string; requestedExamCode?: string } = {}
): AnalyzeWordExcelResult {
  const parsedExam = parseExamText(wordRawText);
  const detectedWordExamCode = parsedExam.examCode || extractExamCodeFromWordText(wordRawText);
  const fileExamCode = options.wordFilename ? examCodeFromFileName(options.wordFilename) ?? null : null;
  const wordBlocks = parsedExam.questions;

  if (wordBlocks.length === 0) {
    return {
      items: [],
      errors: [],
      totalWordCount: 0,
      validCount: 0,
      matchedAnswerCount: 0,
      detectedExamCode: detectedWordExamCode,
      fileExamCode,
      wordWarnings: parsedExam.warnings,
      fatalError:
        'Không nhận diện được câu hỏi trong tệp Word (.docx). Hãy đánh số "Câu 1: ...", "Câu 2: ..." hoặc "1. ...".',
    };
  }

  const parsedWorkbook = parseExcelWorkbookSheets(sheets);
  if (parsedWorkbook.fatalError) {
    return {
      items: [],
      errors: [],
      totalWordCount: wordBlocks.length,
      validCount: 0,
      matchedAnswerCount: 0,
      detectedExamCode: detectedWordExamCode,
      fileExamCode,
      wordWarnings: parsedExam.warnings,
      fatalError: parsedWorkbook.fatalError,
    };
  }

  let selectedExamCode: string | null = null;
  let answerRows: ParsedExcelAnswerRow[] = [];
  let excelCodeMissing = false;
  let needsExamCodeSelection = false;
  let missingCodeErrorBanner = '';

  if (parsedWorkbook.hasExamCodes && parsedWorkbook.availableExamCodes.length > 0) {
    const available = parsedWorkbook.availableExamCodes;
    const requested = (options.requestedExamCode || '').trim();
    const candidateWordCode = detectedWordExamCode || fileExamCode || '';

    if (requested) {
      const exactReq = available.find((c) => normalizeHeaderLabel(c) === normalizeHeaderLabel(requested));
      if (exactReq && parsedWorkbook.byExamCode[exactReq]) {
        selectedExamCode = exactReq;
      } else {
        excelCodeMissing = true;
        needsExamCodeSelection = true;
        missingCodeErrorBanner = `Không tìm thấy đáp án cho Mã đề "${requested}" trong tệp Excel (Excel chỉ có: ${available.join(', ')}).`;
      }
    } else {
      if (detectedWordExamCode) {
        const normWordCode = normalizeHeaderLabel(detectedWordExamCode);
        const exactCode = available.find((c) => normalizeHeaderLabel(c) === normWordCode);
        if (exactCode) {
          selectedExamCode = exactCode;
        } else {
          const contained = available.filter(
            (c) =>
              normalizeHeaderLabel(c).includes(normWordCode) || normWordCode.includes(normalizeHeaderLabel(c))
          );
          if (contained.length === 1) {
            selectedExamCode = contained[0];
          }
        }
      }

      if (!selectedExamCode && !detectedWordExamCode && options.wordFilename) {
        selectedExamCode = matchExamCodeFromFilename(options.wordFilename, available);
      }

      if (!selectedExamCode) {
        needsExamCodeSelection = true;
        if (candidateWordCode) {
          excelCodeMissing = true;
          missingCodeErrorBanner = `Không tìm thấy đáp án cho Mã đề "${candidateWordCode}" trong tệp Excel (Excel chỉ có: ${available.join(', ')}). Hệ thống không tự lấy đáp án của mã đề khác.`;
        }
      }
    }

    answerRows = selectedExamCode ? parsedWorkbook.byExamCode[selectedExamCode] || [] : [];
  } else {
    answerRows = parsedWorkbook.byExamCode[''] || Object.values(parsedWorkbook.byExamCode)[0] || [];
  }

  // Build strict composite index keyed by (partNumber, refNum) ONLY — never match across parts or codes by row order
  const byPartAndRef = new Map<string, ParsedExcelAnswerRow>();
  const bySeqNum = new Map<number, ParsedExcelAnswerRow>();
  const answerMap: Record<number, string> = {};
  const distinctExcelParts = new Set<number>();

  for (let i = 0; i < answerRows.length; i++) {
    const item = answerRows[i];
    const seq = item.seqNum || i + 1;
    const partNum = item.partNumber ?? 1;
    distinctExcelParts.add(partNum);
    if (item.refNum !== null) {
      const compositeKey = `${partNum}::${item.refNum}`;
      if (!byPartAndRef.has(compositeKey)) {
        byPartAndRef.set(compositeKey, item);
      }
      if (partNum === 1 && !answerMap[item.refNum]) {
        if (item.correctKey) {
          answerMap[item.refNum] = item.correctKey;
        } else if (item.correctKeys && item.correctKeys.length > 0) {
          answerMap[item.refNum] = item.correctKeys.join(',');
        }
      }
    }
    bySeqNum.set(seq, item);
  }

  const hasExcelRefNums = byPartAndRef.size > 0;
  const wordCompositeKeySet = new Set<string>();
  const items: AnalyzedWordExcelItem[] = [];
  const errors: string[] = [];
  if (missingCodeErrorBanner) {
    errors.push(missingCodeErrorBanner);
  }
  const missingInExcel: number[] = [];
  let matchedAnswerCount = 0;
  let validCount = 0;

  wordBlocks.forEach((wordQ, idx) => {
    const qPart = wordQ.part || 1;
    const qNum = wordQ.questionNumber ?? idx + 1;
    const compositeKey = `${qPart}::${qNum}`;
    wordCompositeKeySet.add(compositeKey);

    let excelRow: ParsedExcelAnswerRow | undefined;
    if (!excelCodeMissing && !needsExamCodeSelection) {
      if (hasExcelRefNums) {
        excelRow = byPartAndRef.get(compositeKey);
      } else if (qPart === 1 && distinctExcelParts.size <= 1) {
        excelRow = bySeqNum.get(idx + 1);
      }
    }

    const blockingReasons: string[] = [];
    const nonBlockingWarnings: string[] = [...(wordQ.warnings || [])];
    let hasBlockingError = false;

    const qLocationLabel = `Phần ${qPart} · Câu ${qNum}`;

    if (!wordQ.content.trim()) {
      blockingReasons.push(`${qLocationLabel}: thiếu nội dung câu hỏi trong tệp Word.`);
      hasBlockingError = true;
    }

    const excelTfGroupTuple = excelRow?.rawCorrect ? parseTrueFalseKey(excelRow.rawCorrect) : null;

    let qType: ParsedQuestionType =
      excelRow?.questionType ||
      wordQ.questionType ||
      (qPart === 2 && (wordQ.statements?.length === 4 || wordQ.options.length === 4)
        ? 'true_false_group'
        : qPart >= 3 && wordQ.options.length === 0
          ? 'short_answer'
          : excelTfGroupTuple && wordQ.options.length === 4
            ? 'true_false_group'
            : wordQ.options.length >= 2
              ? 'single_choice'
              : 'short_answer');

    if (
      qType === 'single_choice' &&
      excelTfGroupTuple &&
      (wordQ.statements?.length === 4 || wordQ.options.length === 4) &&
      !excelRow?.correctKeys?.length
    ) {
      qType = 'true_false_group';
    }

    if (
      qType === 'single_choice' &&
      excelRow?.correctKeys &&
      excelRow.correctKeys.length >= 2 &&
      wordQ.options.length >= 2
    ) {
      qType = 'multiple_choice';
    }

    const isTextType = qType === 'fill_blank' || qType === 'short_answer' || qType === 'essay';
    const sectionHeader = wordQ.section || wordQ.partTitle || wordQ.answerConfig?.section_header;

    let finalOptions = (wordQ.options || []).map((o) => ({
      key: o.key,
      text: cleanExamText(stripLeakedSectionHeaderFromText(o.text)),
      isCorrect: Boolean(o.isCorrect),
    }));
    let answerConfig: ParsedQuestionAnswerConfig | undefined = wordQ.answerConfig
      ? {
          ...wordQ.answerConfig,
          ...(sectionHeader ? { section_header: sectionHeader } : {}),
        }
      : sectionHeader
        ? { section_header: sectionHeader }
        : undefined;
    let hasConfirmedAnswer = false;
    let matchSource = '';

    if (qType === 'true_false_group') {
      const statementKeys: Array<'a' | 'b' | 'c' | 'd'> = ['a', 'b', 'c', 'd'];
      let statements = (wordQ.statements || wordQ.answerConfig?.statements || []).map((st, sIdx) => ({
        key: statementKeys[sIdx] || st.key,
        text: cleanExamText(stripLeakedSectionHeaderFromText(st.text)),
        ...(typeof st.correct === 'boolean' ? { correct: st.correct } : {}),
      }));

      if (statements.length === 0 && finalOptions.length > 0) {
        statements = finalOptions.slice(0, 4).map((o, sIdx) => ({
          key: statementKeys[sIdx] || 'd',
          text: o.text,
          ...(wordQ.hasDetectedAnswer ? { correct: Boolean(o.isCorrect) } : {}),
        }));
      }
      finalOptions = [];

      if (statements.length !== 4 || statements.some((s) => !s.text.trim())) {
        blockingReasons.push(
          `${qLocationLabel}: câu Đúng/Sai cần đủ 4 ý a, b, c, d trong tệp Word (hiện có ${statements.filter((s) => s.text.trim()).length} ý).`
        );
        hasBlockingError = true;
      }

      if (excelCodeMissing || needsExamCodeSelection) {
        statements = statements.map((st) => {
          const copy = { ...st };
          delete copy.correct;
          return copy;
        });
        blockingReasons.push(
          `${qLocationLabel}: ${
            excelCodeMissing
              ? `không tìm thấy Mã đề "${detectedWordExamCode || options.requestedExamCode || fileExamCode || '?'}" trong tệp Excel.`
              : 'chưa chọn đúng Mã đề trong tệp Excel.'
          }`
        );
        missingInExcel.push(qNum);
        hasBlockingError = true;
        matchSource = 'Không khớp mã đề Excel';
      } else if (excelTfGroupTuple && statements.length === 4) {
        statements = statements.map((st, sIdx) => ({
          ...st,
          correct: excelTfGroupTuple[sIdx],
        }));
        hasConfirmedAnswer = true;
        const label = formatTrueFalseKeyLabel(excelTfGroupTuple);
        matchSource = selectedExamCode
          ? `Mã đề ${selectedExamCode} · ${qLocationLabel}: ${label}`
          : `${qLocationLabel} · ${label}`;
      } else if (statements.length === 4 && statements.every((s) => typeof s.correct === 'boolean')) {
        hasConfirmedAnswer = true;
        const label = statements.map((s) => `${s.key}-${s.correct ? 'Đ' : 'S'}`).join(', ');
        matchSource = `Từ Word · ${label}`;
      } else if (!excelRow || !excelRow.rawCorrect.trim()) {
        blockingReasons.push(
          `${qLocationLabel}: thiếu đáp án Đúng/Sai (a, b, c, d) trong Excel${selectedExamCode ? ` cho Mã đề ${selectedExamCode}` : ''}.`
        );
        missingInExcel.push(qNum);
        hasBlockingError = true;
        matchSource = 'Thiếu đáp án trong Excel';
      } else {
        blockingReasons.push(
          `${qLocationLabel}: đáp án "${excelRow.rawCorrect}" trong Excel chưa đúng định dạng Đúng/Sai 4 ý (vd: ĐSĐS, Đúng,Sai,Đúng,Sai, TRUE/FALSE hoặc 1010).`
        );
        hasBlockingError = true;
        matchSource = 'Đáp án Excel không hợp lệ';
      }

      answerConfig = {
        statements,
        partial_weights: wordQ.answerConfig?.partial_weights || [0.1, 0.25, 0.5, 1],
        ...(sectionHeader ? { section_header: sectionHeader } : {}),
      };
    } else if (isTextType) {
      finalOptions = [];
      const rawAns = (excelRow?.rawCorrect || '').trim();
      if (qType === 'essay') {
        const sample = rawAns || wordQ.answerConfig?.sample_answer || '';
        answerConfig = {
          ...(sample ? { sample_answer: sample } : {}),
          ...(sectionHeader ? { section_header: sectionHeader } : {}),
        };
        hasConfirmedAnswer = true;
        matchSource = sample
          ? `${qLocationLabel} · Tự luận (có đáp án mẫu)`
          : `${qLocationLabel} · Tự luận (chấm tay)`;
      } else if (qType === 'fill_blank') {
        if (!excelCodeMissing && !needsExamCodeSelection && rawAns) {
          const blanks = rawAns
            .split(/\s*\|\s*/)
            .map((slot) => ({
              answers: splitShortAnswerAlternatives(slot),
            }))
            .filter((b) => b.answers.length > 0);
          if (blanks.length > 0) {
            answerConfig = {
              blanks,
              case_sensitive: false,
              ...(sectionHeader ? { section_header: sectionHeader } : {}),
            };
            hasConfirmedAnswer = true;
            matchSource = selectedExamCode
              ? `Mã đề ${selectedExamCode} · ${qLocationLabel}: Điền khuyết (${blanks.length} ô)`
              : `${qLocationLabel} · Điền khuyết (${blanks.length} ô)`;
          }
        } else if (
          !excelCodeMissing &&
          wordQ.answerConfig?.blanks &&
          wordQ.answerConfig.blanks.length > 0 &&
          wordQ.hasDetectedAnswer
        ) {
          answerConfig = {
            ...wordQ.answerConfig,
            ...(sectionHeader ? { section_header: sectionHeader } : {}),
          };
          hasConfirmedAnswer = true;
          matchSource = `Từ Word · Điền khuyết`;
        }
        if (!hasConfirmedAnswer) {
          blockingReasons.push(
            `${qLocationLabel}: thiếu đáp án điền khuyết trong Excel${selectedExamCode ? ` cho Mã đề ${selectedExamCode}` : ''}.`
          );
          missingInExcel.push(qNum);
          hasBlockingError = true;
          matchSource = excelCodeMissing ? 'Không khớp mã đề Excel' : 'Thiếu đáp án trong Excel';
        }
      } else {
        // short_answer (Phần III)
        if (!excelCodeMissing && !needsExamCodeSelection && rawAns) {
          const accepted = splitShortAnswerAlternatives(rawAns);
          // For Vietnamese decimal answers like "-2,5" or "-2.5", also accept dot/comma equivalent automatically
          const expanded = new Set<string>(accepted);
          for (const val of accepted) {
            if (/^[-+]?\d+,\d+$/.test(val)) expanded.add(val.replace(',', '.'));
            if (/^[-+]?\d+\.\d+$/.test(val)) expanded.add(val.replace('.', ','));
          }
          const finalAccepted = Array.from(expanded);
          if (finalAccepted.length > 0) {
            answerConfig = {
              accepted_answers: finalAccepted,
              case_sensitive: false,
              ...(sectionHeader ? { section_header: sectionHeader } : {}),
            };
            hasConfirmedAnswer = true;
            matchSource = selectedExamCode
              ? `Mã đề ${selectedExamCode} · ${qLocationLabel}: ${accepted.join(' | ')}`
              : `${qLocationLabel} · ${accepted.join(' | ')}`;
          }
        } else if (
          !excelCodeMissing &&
          wordQ.answerConfig?.accepted_answers &&
          wordQ.answerConfig.accepted_answers.length > 0 &&
          wordQ.hasDetectedAnswer
        ) {
          answerConfig = {
            ...wordQ.answerConfig,
            ...(sectionHeader ? { section_header: sectionHeader } : {}),
          };
          hasConfirmedAnswer = true;
          matchSource = `Từ Word · Trả lời ngắn`;
        }
        if (!hasConfirmedAnswer) {
          blockingReasons.push(
            `${qLocationLabel}: thiếu đáp án trả lời ngắn trong Excel${selectedExamCode ? ` cho Mã đề ${selectedExamCode}` : ''}.`
          );
          missingInExcel.push(qNum);
          hasBlockingError = true;
          matchSource = excelCodeMissing ? 'Không khớp mã đề Excel' : 'Thiếu đáp án trong Excel';
        }
      }
    } else {
      // Option-based types (single_choice, multiple_choice, true_false)
      if (qType === 'true_false' && finalOptions.length === 0) {
        finalOptions = [
          { key: 'A', text: 'Đúng', isCorrect: false },
          { key: 'B', text: 'Sai', isCorrect: false },
        ];
      }

      if (finalOptions.length < 2) {
        blockingReasons.push(
          `${qLocationLabel}: thiếu phương án trả lời trong tệp Word (chỉ tìm thấy ${finalOptions.length} phương án).`
        );
        hasBlockingError = true;
      }

      if (excelCodeMissing || needsExamCodeSelection) {
        finalOptions = finalOptions.map((o) => ({ ...o, isCorrect: false }));
        blockingReasons.push(
          `${qLocationLabel}: ${
            excelCodeMissing
              ? `không tìm thấy Mã đề "${detectedWordExamCode || options.requestedExamCode || fileExamCode || '?'}" trong tệp Excel.`
              : 'chưa chọn đúng Mã đề trong tệp Excel.'
          }`
        );
        missingInExcel.push(qNum);
        hasBlockingError = true;
        matchSource = 'Không khớp mã đề Excel';
      } else if (!excelRow) {
        if (wordQ.hasDetectedAnswer && finalOptions.some((o) => o.isCorrect)) {
          hasConfirmedAnswer = true;
          matchSource = `Từ Word · Đáp án ${finalOptions
            .filter((o) => o.isCorrect)
            .map((o) => o.key)
            .join(', ')}`;
        } else {
          blockingReasons.push(
            `${qLocationLabel}: thiếu đáp án trong Excel (không tìm thấy Phần ${qPart} · Câu ${qNum}${selectedExamCode ? ` cho Mã đề ${selectedExamCode}` : ''}).`
          );
          missingInExcel.push(qNum);
          hasBlockingError = true;
          matchSource = 'Thiếu đáp án trong Excel';
        }
      } else if (!excelRow.rawCorrect.trim()) {
        if (wordQ.hasDetectedAnswer && finalOptions.some((o) => o.isCorrect)) {
          hasConfirmedAnswer = true;
          matchSource = `Từ Word · Đáp án ${finalOptions
            .filter((o) => o.isCorrect)
            .map((o) => o.key)
            .join(', ')}`;
        } else {
          blockingReasons.push(`${qLocationLabel}: ô đáp án trong Excel đang để trống.`);
          missingInExcel.push(qNum);
          hasBlockingError = true;
          matchSource = 'Thiếu đáp án trong Excel';
        }
      } else {
        const resolved = resolveMultipleCorrectFromRaw(
          excelRow.rawCorrect,
          excelRow.correctKeys,
          finalOptions
        );
        if (resolved) {
          const keySet = new Set(resolved.keys);
          finalOptions = finalOptions.map((o) => ({
            ...o,
            isCorrect: keySet.has(o.key),
          }));
          if (resolved.keys.length > 1) {
            qType = 'multiple_choice';
          }
          hasConfirmedAnswer = true;
          if (qPart === 1 && excelRow.refNum !== null && !answerMap[excelRow.refNum]) {
            answerMap[excelRow.refNum] = resolved.keys.join(',');
          }
          const labelKey = resolved.keys.join(', ');
          matchSource = selectedExamCode
            ? `Mã đề ${selectedExamCode} · ${qLocationLabel}: ${labelKey}`
            : resolved.byText
              ? `${qLocationLabel} · Nội dung đáp án (${labelKey})`
              : `${qLocationLabel} · Đáp án ${labelKey}`;
        } else if (excelRow.correctKeys && excelRow.correctKeys.length > 0) {
          blockingReasons.push(`${qLocationLabel}: không tìm thấy phương án ${excelRow.correctKeys.join(', ')}.`);
          hasBlockingError = true;
          matchSource = `Không tìm thấy phương án ${excelRow.correctKeys.join(', ')}`;
        } else {
          blockingReasons.push(`${qLocationLabel}: đáp án "${excelRow.rawCorrect}" trong Excel không hợp lệ.`);
          hasBlockingError = true;
          matchSource = 'Đáp án Excel không hợp lệ';
        }
      }
    }

    if (hasConfirmedAnswer) {
      matchedAnswerCount++;
    }
    const tfGroupValid =
      qType === 'true_false_group' &&
      Boolean(
        answerConfig?.statements &&
          answerConfig.statements.length === 4 &&
          answerConfig.statements.every((s) => s.text.trim() && typeof s.correct === 'boolean')
      );
    if (
      !hasBlockingError &&
      wordQ.content.trim() &&
      hasConfirmedAnswer &&
      (isTextType || tfGroupValid || (finalOptions.length >= 2 && finalOptions.some((o) => o.isCorrect)))
    ) {
      validCount++;
    }

    for (const r of blockingReasons) {
      errors.push(r);
    }

    const mergedWarnings = Array.from(new Set([...nonBlockingWarnings, ...blockingReasons]));

    items.push({
      index: idx + 1,
      partNumber: qPart,
      ...(wordQ.partTitle ? { partTitle: wordQ.partTitle } : {}),
      ...(wordQ.section ? { section: wordQ.section } : {}),
      questionNumber: qNum,
      questionType: qType,
      ...(sectionHeader ? { sectionHeader } : {}),
      content: wordQ.content,
      imageUrl: wordQ.imageUrl,
      topic: wordQ.topic && wordQ.topic !== 'Chung' ? wordQ.topic : '',
      explanation: cleanExamText(excelRow?.explanation || wordQ.explanation || ''),
      options: finalOptions,
      answerConfig,
      hasConfirmedAnswer,
      hasBlockingError,
      matchSource,
      warning: mergedWarnings.length > 0 ? mergedWarnings.join(' ') : undefined,
      warnings: mergedWarnings,
    });
  });

  // Report questions present in Excel for the matched code but missing in Word (using composite key (part, qNum))
  const missingInWord: number[] = [];
  if (hasExcelRefNums && !excelCodeMissing && !needsExamCodeSelection) {
    const missingPairs: string[] = [];
    for (const [compKey, row] of byPartAndRef.entries()) {
      if (!wordCompositeKeySet.has(compKey) && row.refNum !== null) {
        missingInWord.push(row.refNum);
        missingPairs.push(`Phần ${row.partNumber ?? 1} · Câu ${row.refNum}`);
      }
    }
    missingInWord.sort((a, b) => a - b);
    if (missingPairs.length > 0) {
      errors.push(
        `Lệch số câu: Tệp Excel có đáp án cho ${missingPairs.join(', ')} nhưng không tìm thấy trong tệp Word.`
      );
    }
  }

  const partRoman = (n: number): string => {
    if (n === 1) return 'I';
    if (n === 2) return 'II';
    if (n === 3) return 'III';
    if (n === 4) return 'IV';
    return String(n);
  };

  const excelPartMap = new Map<number, ExcelPartRangeSummary>();
  for (const row of answerRows) {
    const p = row.partNumber ?? 1;
    const cur = excelPartMap.get(p);
    if (!cur) {
      excelPartMap.set(p, {
        partNumber: p,
        rowCount: 1,
        firstQuestionNumber: row.refNum,
        lastQuestionNumber: row.refNum,
      });
    } else {
      cur.rowCount += 1;
      if (cur.firstQuestionNumber === null && row.refNum !== null) {
        cur.firstQuestionNumber = row.refNum;
      }
      if (row.refNum !== null) {
        cur.lastQuestionNumber = row.refNum;
      }
    }
  }
  const partRanges = Array.from(excelPartMap.values()).sort((a, b) => a.partNumber - b.partNumber);
  const detectedColumns =
    parsedWorkbook.detectedColumns && parsedWorkbook.detectedColumns.length > 0
      ? parsedWorkbook.detectedColumns
      : ['cột Câu', 'cột Đáp án'];
  const hasPartColumn = Boolean(parsedWorkbook.hasPartColumn);
  const partInferenceMethod: ExcelMatchSummary['partInferenceMethod'] = hasPartColumn
    ? 'explicit_column'
    : parsedWorkbook.usedPartMarkers
      ? 'explicit_marker'
      : partRanges.length > 1 || parsedWorkbook.usedAutoSequence
        ? 'auto_sequence'
        : 'single_part';

  const rangeText = partRanges
    .map((pr) => {
      const qSpan =
        pr.firstQuestionNumber !== null && pr.lastQuestionNumber !== null
          ? pr.firstQuestionNumber === pr.lastQuestionNumber
            ? `Câu ${pr.firstQuestionNumber}`
            : `Câu ${pr.firstQuestionNumber}–${pr.lastQuestionNumber}`
          : `${pr.rowCount} dòng`;
      return `Phần ${partRoman(pr.partNumber)} (${qSpan})`;
    })
    .join(', ');

  const methodLabel =
    partInferenceMethod === 'explicit_column'
      ? `ghép theo (Phần, Câu${selectedExamCode ? `, Mã đề ${selectedExamCode}` : ''})`
      : partInferenceMethod === 'explicit_marker'
        ? `ghép theo mốc Phần trong Excel${rangeText ? ` (${rangeText})` : ''}`
        : partInferenceMethod === 'auto_sequence'
          ? `không có cột Phần → tự suy ra theo thứ tự câu: ${rangeText}`
          : `ghép theo ${selectedExamCode ? `(Mã đề ${selectedExamCode}, Câu)` : 'cột Câu'}${rangeText ? ` (${rangeText})` : ''}`;

  const excelSummary: ExcelMatchSummary = {
    totalRowsForCode: answerRows.length,
    detectedColumns,
    hasPartColumn,
    hasExamCodeColumn: Boolean(parsedWorkbook.hasExamCodes),
    partInferenceMethod,
    partRanges,
    matchStrategyNote: `Excel: ${answerRows.length} dòng, ${detectedColumns.join(', ')} · ${methodLabel}`,
  };

  return {
    items,
    errors,
    totalWordCount: wordBlocks.length,
    validCount,
    matchedAnswerCount,
    parts: parsedExam.parts,
    excelSummary,
    answerMap,
    missingInExcel,
    missingInWord,
    availableExamCodes: parsedWorkbook.availableExamCodes,
    selectedExamCode,
    detectedExamCode: selectedExamCode || detectedWordExamCode || fileExamCode || null,
    fileExamCode,
    excelMatchedCode: selectedExamCode,
    excelCodeMissing,
    needsExamCodeSelection,
    detectedLayout: parsedWorkbook.detectedLayout,
    detectedSheetName: parsedWorkbook.detectedSheetName,
    wordWarnings: parsedExam.warnings,
  };
}

export function analyzeWordAndExcel(wordRawText: string, excelRows: string[][]): AnalyzeWordExcelResult {
  const nonEmptyCells: string[] = [];
  let maxCol = 0;
  for (const r of excelRows) {
    if (r.length > maxCol) maxCol = r.length;
    for (const c of r) {
      const t = (c || '').trim();
      if (t && nonEmptyCells.length < 5) nonEmptyCells.push(t);
    }
  }
  return analyzeWordAndExcelWorkbook(wordRawText, [
    {
      sheetName: 'Sheet1',
      rowCount: excelRows.length,
      colCount: maxCol,
      firstFiveCells: nonEmptyCells,
      grid: excelRows.map((r) => r.map((c) => (c || '').trim())),
    },
  ]);
}
