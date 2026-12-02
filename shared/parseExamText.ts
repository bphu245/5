import {
  detectSectionHeader,
  extractExamCodeFromWordText,
  normalizeBlankMarkers,
  normalizeQuestionTypeTag,
  parseAnswerLetterList,
  parseStrictSectionHeaderPart,
  stripLeakedSectionHeaderFromText,
  type ParsedQuestionAnswerConfig,
  type ParsedQuestionBlock,
  type ParsedQuestionType,
  type ParsedTrueFalseStatement,
} from './questionParser.ts';

export type ExamQuestionType = ParsedQuestionType;

export interface ParsedExamOption {
  key: string;
  text: string;
  isCorrect: boolean;
}

export interface ParsedExamStatement {
  key: 'a' | 'b' | 'c' | 'd';
  text: string;
  correct?: boolean;
}

export interface ParsedExamQuestion {
  part: number;
  partTitle?: string;
  section?: string;
  questionNumber: number | null;
  questionType: ExamQuestionType;
  content: string;
  imageUrl?: string;
  options: ParsedExamOption[];
  statements?: ParsedExamStatement[];
  answerConfig?: ParsedQuestionAnswerConfig;
  explanation: string;
  topic: string;
  hasDetectedAnswer: boolean;
  warnings: string[];
}

export interface ParsedExamPartSummary {
  part: number;
  title: string;
  questionType: ExamQuestionType | null;
  questionCount: number;
  firstQuestionNumber: number | null;
  lastQuestionNumber: number | null;
}

export interface ParsedExamResult {
  examCode: string | null;
  parts: ParsedExamPartSummary[];
  questions: ParsedExamQuestion[];
  warnings: string[];
}

const DEFAULT_TF_PARTIAL_WEIGHTS: [number, number, number, number] = [0.1, 0.25, 0.5, 1];
const TF_KEYS: Array<'a' | 'b' | 'c' | 'd'> = ['a', 'b', 'c', 'd'];

function foldVn(raw: string): string {
  return raw
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

/**
 * Parses a 4-statement True/False answer key from Excel or Word footer.
 * Supports:
 * - "ĐSĐS", "DSDS", "TFTF", "1010"
 * - "Đúng,Sai,Đúng,Sai", "Đúng; Sai; Đúng; Sai", "Đ-S-Đ-S"
 * - "TRUE/FALSE/TRUE/FALSE", "TRUE, FALSE, TRUE, FALSE", "T F T F", "1,0,1,0"
 * - "a-Đ, b-S, c-Đ, d-S", "a) Đúng; b) Sai; c) Đúng; d) Sai"
 */
export function parseTrueFalseKey(raw: string): [boolean, boolean, boolean, boolean] | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw
    .replace(/^(?:đáp\s*án(?:\s*đúng)?|answer|key|da|chọn)\s*[:=\-]?\s*(?:đáp\s*án\s*)?/i, '')
    .trim();
  if (!trimmed) return null;

  const parseToken = (tok: string): boolean | null => {
    const norm = foldVn(tok).replace(/[()[\].:;,\s]/g, '');
    if (norm === 'd' || norm === 'dung' || norm === 't' || norm === 'true' || norm === '1' || norm === 'x') {
      return true;
    }
    if (norm === 's' || norm === 'sai' || norm === 'f' || norm === 'false' || norm === '0') {
      return false;
    }
    return null;
  };

  // 1. Labeled pairs: "a-Đ, b-S, c-Đ, d-S" / "a) Đúng; b) Sai; ..." / "a: TRUE b: FALSE..."
  const pairSource = foldVn(trimmed);
  const pairRegex =
    /(?:^|[\s,;|/()\-–]+)\s*([a-d])\s*(?:[):.\-–=\s]+)\s*(dung|sai|true|false|[dstf01])(?=$|[\s,;|/()\-–.])/gi;
  const labeled: Partial<Record<'a' | 'b' | 'c' | 'd', boolean>> = {};
  let m: RegExpExecArray | null;
  let labeledCount = 0;
  while ((m = pairRegex.exec(pairSource)) !== null) {
    const letter = m[1].toLowerCase() as 'a' | 'b' | 'c' | 'd';
    const boolVal = parseToken(m[2]);
    if (boolVal !== null) {
      labeled[letter] = boolVal;
      labeledCount++;
    }
  }
  if (
    labeledCount >= 4 &&
    typeof labeled.a === 'boolean' &&
    typeof labeled.b === 'boolean' &&
    typeof labeled.c === 'boolean' &&
    typeof labeled.d === 'boolean'
  ) {
    return [labeled.a, labeled.b, labeled.c, labeled.d];
  }

  // 2. Positional 4 tokens separated by commas / slashes / semicolons / dashes / whitespace
  const folded = foldVn(trimmed).replace(/[()[\]]/g, ' ').trim();
  const splitTokens = folded
    .split(/[\s,;|/\-–]+/)
    .map((t) => t.trim())
    .filter(Boolean);
  if (splitTokens.length === 4) {
    const vals = splitTokens.map(parseToken);
    if (vals.every((v): v is boolean => typeof v === 'boolean')) {
      return [vals[0], vals[1], vals[2], vals[3]];
    }
  }

  // 3. Compact 4-char key: "ĐSĐS", "DSDS", "TFTF", "1010"
  const compact = folded.replace(/[\s,;|/\-–.]/g, '');
  if (/^[dstf01]{4}$/.test(compact)) {
    const vals = compact.split('').map(parseToken);
    if (vals.every((v): v is boolean => typeof v === 'boolean')) {
      return [vals[0], vals[1], vals[2], vals[3]];
    }
  }

  return null;
}

export function formatTrueFalseKeyLabel(vals: [boolean, boolean, boolean, boolean]): string {
  return vals.map((v, i) => `${TF_KEYS[i]}-${v ? 'Đ' : 'S'}`).join(', ');
}

function getMathRanges(line: string): Array<[number, number]> {
  const ranges: Array<[number, number]> = [];
  const mathRegex = /\$\$[\s\S]+?\$\$|\\\[[\s\S]+?\\\]|\$[^$\n]+?\$|\\\([^\n]+?\\\)/g;
  let m: RegExpExecArray | null;
  while ((m = mathRegex.exec(line)) !== null) {
    ranges.push([m.index, m.index + m[0].length]);
  }
  return ranges;
}

function isInsideRanges(pos: number, ranges: Array<[number, number]>): boolean {
  for (const [start, end] of ranges) {
    if (pos >= start && pos < end) return true;
  }
  return false;
}

function hasUnbalancedMathDelimiters(text: string): boolean {
  if (!text) return false;
  let i = 0;
  while (i < text.length) {
    if (text[i] === '\\') {
      const next = text[i + 1];
      if (next === '(') {
        const end = text.indexOf('\\)', i + 2);
        if (end === -1) return true;
        i = end + 2;
        continue;
      }
      if (next === '[') {
        const end = text.indexOf('\\]', i + 2);
        if (end === -1) return true;
        i = end + 2;
        continue;
      }
      i += 2;
      continue;
    }
    if (text[i] === '$') {
      const isDisplay = text[i + 1] === '$';
      const delim = isDisplay ? '$$' : '$';
      let scan = i + delim.length;
      let closed = false;
      while (scan < text.length) {
        if (text[scan] === '\\') {
          scan += 2;
          continue;
        }
        if (isDisplay) {
          if (text[scan] === '$' && text[scan + 1] === '$') {
            closed = true;
            break;
          }
        } else {
          if (text[scan] === '\n') return true;
          if (text[scan] === '$') {
            closed = true;
            break;
          }
        }
        scan += 1;
      }
      if (!closed) return true;
      i = scan + delim.length;
      continue;
    }
    i += 1;
  }
  return false;
}

function romanToInt(raw: string): number | null {
  const s = raw.trim().toUpperCase();
  if (/^\d+$/.test(s)) {
    const n = Number(s);
    return Number.isInteger(n) && n > 0 && n <= 20 ? n : null;
  }
  const map: Record<string, number> = { I: 1, V: 5, X: 10, L: 50, C: 100 };
  let total = 0;
  for (let i = 0; i < s.length; i++) {
    const cur = map[s[i]];
    if (!cur) return null;
    const next = map[s[i + 1]] ?? 0;
    total += cur < next ? -cur : cur;
  }
  return total > 0 && total <= 20 ? total : null;
}

/**
 * Collapses excessive whitespace & blank lines while preserving $...$ / $$...$$ math blocks cleanly.
 */
export function cleanExamText(raw: string): string {
  if (!raw || typeof raw !== 'string') return '';
  const mathRegex = /\$\$[\s\S]+?\$\$|\\\[[\s\S]+?\\\]|\$[^$\n]+?\$|\\\([^\n]+?\\\)/g;
  const preserved: string[] = [];
  const tokenized = raw.replace(/\r\n/g, '\n').replace(mathRegex, (match) => {
    const idx = preserved.length;
    preserved.push(match);
    return `\uE000MATH_${idx}\uE001`;
  });

  const cleaned = tokenized
    .split('\n')
    .map((line) => line.replace(/[ \t\u00A0]+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return cleaned.replace(/\uE000MATH_(\d+)\uE001/g, (_m, idxStr: string) => preserved[Number(idxStr)] ?? '');
}

const ANOMALY_MAX_OPTION_CHARS = 300;
const LEAKED_KEYWORD_PATTERN =
  /(?:\b(?:phần|phan)\s*(?:[ivxlcdm]{1,4}\b|\d+\b|:|\.)|\b(?:câu|cau)\s*\d+\s*[:.)\-]?|\b(?:phần|câu)\s+(?:trắc\s+nghiệm|đúng\s*[\/\\-]?\s*sai|trả\s+lời\s+ngắn|tự\s+luận))/i;

function detectOptionAnomalies(label: string, text: string, outWarnings: string[]): void {
  if (!text) return;
  if (text.length > ANOMALY_MAX_OPTION_CHARS) {
    outWarnings.push(
      `${label} quá dài (${text.length} > ${ANOMALY_MAX_OPTION_CHARS} ký tự), có thể bị dính nội dung khác.`
    );
  }
  if (LEAKED_KEYWORD_PATTERN.test(text)) {
    outWarnings.push(
      `${label} chứa từ khóa "Phần" hoặc "Câu", cần kiểm tra xem có bị dính ranh giới câu/phần không.`
    );
  }
}

export function extractPartNumberFromHeader(text: string): number | null {
  return parseStrictSectionHeaderPart(text)?.partNumber ?? null;
}

function splitInlineChoices(
  line: string,
  expectedStartKey: string,
  allowLowercaseOnly: boolean
): Array<{ key: string; text: string; starred: boolean }> | null {
  const trimmed = line.trim();
  if (!trimmed) return null;

  const firstOpt = trimmed.match(/^(\*?)\s*\(?([A-Fa-f])\)?\s*(?:[.)](?!\s*[A-Za-z]\.)|[:\-]\s)\s*(.*)$/);
  if (!firstOpt) return null;
  if (!allowLowercaseOnly && firstOpt[2] === firstOpt[2].toLowerCase() && firstOpt[2].toLowerCase() !== firstOpt[2].toUpperCase()) {
    // Only treat lowercase a)/b)/c)/d) as inline choices if expected or lowercase-statement mode is enabled
    // Unless all 4 lowercase a) b) c) d) appear on the same line
    if (!/^[a-d]$/i.test(firstOpt[2])) return null;
  }

  const mathRanges = getMathRanges(trimmed);
  const collectMatches = (regex: RegExp) => {
    const matches: Array<{ index: number; fullLen: number; key: string; starred: boolean }> = [];
    let m: RegExpExecArray | null;
    while ((m = regex.exec(trimmed)) !== null) {
      if (isInsideRanges(m.index, mathRanges)) continue;
      const afterPos = m.index + m[0].length;
      const hadTrailingSpace = /\s$/.test(m[0]);
      if (!hadTrailingSpace && /^[A-Za-z]\./.test(trimmed.slice(afterPos))) continue;
      matches.push({
        index: m.index,
        fullLen: m[0].length,
        starred: m[1] === '*',
        key: m[2].toUpperCase(),
      });
    }
    return matches;
  };

  let matches = collectMatches(/(?:^|\t|\s{2,})(\*?)\s*\(?([A-Fa-f])\)?\s*(?:[.)]|[:\-]\s)\s*/g);
  if (matches.length < 2) {
    const singleSpaceMatches = collectMatches(/(?:^|\s)(\*?)\s*\(?([A-Fa-f])\)?\s*[.)]\s*/g);
    if (
      singleSpaceMatches.length >= 2 &&
      (singleSpaceMatches[0].key === 'A' || singleSpaceMatches[0].key === expectedStartKey)
    ) {
      matches = singleSpaceMatches;
    }
  }
  if (matches.length < 2) return null;

  for (let i = 1; i < matches.length; i++) {
    if (matches[i].key.charCodeAt(0) !== matches[i - 1].key.charCodeAt(0) + 1) {
      return null;
    }
  }

  const result: Array<{ key: string; text: string; starred: boolean }> = [];
  for (let i = 0; i < matches.length; i++) {
    const start = matches[i].index + matches[i].fullLen;
    const end = i + 1 < matches.length ? matches[i + 1].index : trimmed.length;
    const text = trimmed.slice(start, end).trim();
    if (text) {
      result.push({
        key: matches[i].key,
        text,
        starred: matches[i].starred,
      });
    }
  }
  return result.length >= 2 ? result : null;
}

function matchSingleChoiceOrStatementLine(
  line: string,
  preferStatements: boolean
): { key: string; text: string; starred: boolean; isLowerStatement: boolean } | null {
  // Parenthesized e.g. "(a) Nội dung..." or "(A) Nội dung..."
  const parenLeading = line.match(/^(\*?)\s*\(([A-Fa-f])\)\s*(.+)$/);
  if (parenLeading) {
    const ch = parenLeading[2];
    const isLower = ch >= 'a' && ch <= 'd';
    const text = parenLeading[3].trim();
    if (text) {
      return {
        key: ch.toUpperCase(),
        text,
        starred: parenLeading[1] === '*',
        isLowerStatement: isLower,
      };
    }
  }

  const m = line.match(/^(\*?)\s*([A-Fa-f])\s*(?:([.)])(\s*)|([:\-])(\s+))(.*)$/);
  if (!m) return null;
  const rawLetter = m[2];
  const sep = m[3] || m[5];
  const space = m[4] || m[6] || '';
  const rest = (m[7] || '').trim();
  if (!rest) return null;
  if (sep === '.' && space.length === 0 && /^[A-Za-z]\./.test(rest)) return null;

  const isLower = rawLetter >= 'a' && rawLetter <= 'f';
  // Guard: lowercase words like "d. ..." only allowed as option/statement when inside TF/question or clear delimiter
  if (isLower && !preferStatements && sep === '.' && space.length === 0) return null;

  return {
    key: rawLetter.toUpperCase(),
    text: rest,
    starred: m[1] === '*',
    isLowerStatement: isLower && rawLetter <= 'd',
  };
}

function cleanOptionTextAndDetectCorrect(
  rawText: string,
  starred: boolean
): { text: string; isCorrect: boolean } {
  let text = rawText.trim();
  let isCorrect = starred;

  const markerMatch = text.match(/^(.*?)\s*(?:\[(?:x|đúng|dung|correct)\]|\((?:đúng|dung|correct)\)|✓|✔)\s*$/i);
  if (markerMatch && markerMatch[1].trim()) {
    text = markerMatch[1].trim();
    isCorrect = true;
  }

  return { text, isCorrect };
}

function extractPrimaryStemImage(rawContent: string): { content: string; imageUrl: string } {
  const imgRegex = /!\[[^\]]*\]\((\/api\/question-images\/[a-zA-Z0-9._-]+)\)/;
  const m = rawContent.match(imgRegex);
  if (!m) {
    return { content: rawContent, imageUrl: '' };
  }
  const imageUrl = m[1];
  const cleanedContent = rawContent
    .replace(m[0], '')
    .split('\n')
    .map((l) => l.trimEnd())
    .filter((l, idx, arr) => l.trim().length > 0 || (idx > 0 && idx < arr.length - 1))
    .join('\n')
    .trim();
  return {
    content: cleanedContent || rawContent.trim(),
    imageUrl,
  };
}

function isSectionInstructionLine(line: string): boolean {
  const folded = foldVn(line.trim());
  if (!folded || folded.length > 360) return false;
  return /^(?:thi\s+sinh\s+tra\s+loi|trong\s+moi\s+y\s*\(?a\)?\s*,?\s*\(?b\)?|moi\s+cau\s+hoi\s+thi\s+sinh|chon\s+mot\s+phuong\s+an|cac\s+cau\s+hoi\s+duoi\s+day|candidates?\s+answer|in\s+each\s+(?:statement|item))/.test(
    folded
  );
}

function isExamCodeLine(line: string): boolean {
  const t = line.trim();
  if (!t || t.length > 100 || /\?\s*$/.test(t)) return false;
  if (
    /^(?:mã\s*đề(?:\s*thi)?|ma\s*de(?:\s*thi)?|đề\s*(?:số|mã)|de\s*(?:so|ma)|exam\s*code)\s*[:=\-#]\s*[A-Za-z0-9][A-Za-z0-9_-]{0,19}(?:\s*(?:[·|\-/]|trang|page|\(|$).*)?$/i.test(
      t
    )
  ) {
    return true;
  }
  if (
    /^(?:(?:họ\s*(?:và\s*)?tên|số\s*báo\s*danh|sbd|lớp|phòng\s*thi)\b.*)?(?:mã\s*đề(?:\s*thi)?|ma\s*de(?:\s*thi)?|đề\s*(?:số|mã)|de\s*(?:so|ma)|exam\s*code)\s*(?:[:=\-#]\s*|\s+)[A-Za-z0-9_-]*\d[A-Za-z0-9_-]{0,19}(?:\s*(?:[·|\-/]|trang|page|\(|$).*)?$/i.test(
      t
    )
  ) {
    return true;
  }
  return false;
}

function isHeaderMetaNoise(line: string): boolean {
  const t = line.trim();
  if (!t || /\?\s*$/.test(t)) return false;
  return /^(?:đề\s*(?:kiểm\s*tra|thi)\b|trường\s+(?:thpt|thcs|tiểu\s*học|đại\s*học|cao\s*đẳng)\b|sở\s+giáo\s*dục\b|phòng\s+giáo\s*dục\b|kỳ\s+thi\b|năm\s+học\b|môn(?:\s+thi)?\s*[:\-]|thời\s+gian\s+làm\s+bài\s*[:\-]|họ\s*(?:và\s*)?tên\s*[:.\-_]|số\s*báo\s*danh\s*[:.\-_])/i.test(
    t
  );
}

function isFooterNoise(line: string): boolean {
  const t = line.trim();
  return (
    /^[-–—*=_\s]*hết[-–—*=_\s]*$/i.test(t) ||
    /^[-–—*\s]*(?:thí sinh không được sử dụng tài liệu|cán bộ coi thi không giải thích gì thêm)/i.test(t) ||
    /^(?:trang|page)\s+\d+(?:\s*\/\s*\d+)?$/i.test(t)
  );
}

function isSharedLeadIn(text: string): boolean {
  const t = text.trim();
  if (!t) return false;
  if (
    /^(?:đọc\s+(?:đoạn|văn\s+bản|bài|ngữ\s+liệu|thông\s+tin)|dựa\s+vào\s+(?:đoạn|bảng|biểu\s+đồ|hình|ngữ\s+liệu|thông\s+tin|tư\s+liệu)|cho\s+(?:đoạn\s+văn|bảng(?:\s+số\s+liệu)?|tình\s+huống|ngữ\s+liệu|thông\s+tin)|sử\s+dụng\s+(?:đoạn|bảng|hình|dữ\s+liệu|thông\s+tin)|thông\s+tin\s+(?:chung|dưới\s+đây))/i.test(
      t
    )
  ) {
    return true;
  }
  return /trả\s+lời\s+(?:các\s+)?câu(?:\s+hỏi)?\s*\d*/i.test(t) && t.length < 300;
}

function extractInlineTypeTag(text: string): { detectedType: ExamQuestionType | null; rest: string } {
  const m = text.match(/^\s*\[(?:Loại|Dạng|Type)\s*[:=\-]\s*([^\]]+)\]\s*(.*)$/i);
  if (!m) return { detectedType: null, rest: text };
  return {
    detectedType: normalizeQuestionTypeTag(m[1]),
    rest: (m[2] || '').trim(),
  };
}

function matchQStart(
  line: string,
  preferExplicitKeyword: boolean
): { questionNumber: number | null; text: string; detectedType: ExamQuestionType | null } | null {
  const explicit = line.match(/^(?:Câu|Bài|Question)\s*(\d+)\s*(?:[:.)\-–—]\s*|\s+|$)(.*)$/i);
  if (explicit) {
    const qNum = Number(explicit[1]);
    const { detectedType, rest } = extractInlineTypeTag((explicit[2] || '').trim());
    return {
      questionNumber: Number.isInteger(qNum) && qNum > 0 ? qNum : null,
      text: rest,
      detectedType,
    };
  }
  if (preferExplicitKeyword) return null;
  const numeric = line.match(/^(\d+)\s*[.)]\s*(.+)$/);
  if (numeric) {
    const qNum = Number(numeric[1]);
    if (Number.isInteger(qNum) && qNum > 0 && qNum <= 500) {
      const { detectedType, rest } = extractInlineTypeTag(numeric[2].trim());
      return {
        questionNumber: qNum,
        text: rest,
        detectedType,
      };
    }
  }
  return null;
}

function isTrueFalseScalarLabel(text: string): 'true' | 'false' | null {
  const norm = foldVn(text).trim();
  if (norm === 'dung' || norm === 'true' || norm === 't' || norm === 'd') return 'true';
  if (norm === 'sai' || norm === 'false' || norm === 'f' || norm === 's') return 'false';
  return null;
}

interface InternalQuestionBuilder {
  part: number;
  partTitle?: string;
  sectionInferredType: ExamQuestionType | null;
  explicitType: ExamQuestionType | null;
  questionNumber: number | null;
  contentLines: string[];
  options: Array<{ key: string; text: string; isCorrect: boolean; isLowerStatement: boolean }>;
  explicitAnswerKeys: string[];
  explicitTrueFalseGroupKeys: [boolean, boolean, boolean, boolean] | null;
  explicitAnswerText: string;
  explanationLines: string[];
  topic: string;
}

function finalizeBuilder(cur: InternalQuestionBuilder): {
  question: ParsedExamQuestion;
  hasExplicitType: boolean;
  isValidQuestionStructure: boolean;
} | null {
  const rawContent = cleanExamText(cur.contentLines.join('\n'));
  const { content: rawStemContent, imageUrl } = extractPrimaryStemImage(rawContent);
  const stemContent = cleanExamText(rawStemContent);

  if (!stemContent && cur.options.length === 0 && cur.questionNumber === null) {
    return null;
  }

  const warnings: string[] = [];
  let leakedDetected = false;
  const cleanedOpts = cur.options
    .map((o) => {
      const stripped = cleanExamText(stripLeakedSectionHeaderFromText(o.text));
      if (stripped !== cleanExamText(o.text)) {
        leakedDetected = true;
      }
      return {
        ...o,
        text: stripped,
      };
    })
    .filter((o) => o.text.length > 0);

  if (leakedDetected) {
    warnings.push('Phát hiện tiêu đề phần dính ở cuối lựa chọn, hệ thống đã tự tách sạch.');
  }

  const lowerStatementsCount = cleanedOpts.filter((o) => o.isLowerStatement).length;

  let qType: ExamQuestionType | undefined = cur.explicitType || cur.sectionInferredType || undefined;
  if (!qType) {
    if (cur.explicitTrueFalseGroupKeys && cleanedOpts.length === 4) {
      qType = 'true_false_group';
    } else if (cur.part === 2 && lowerStatementsCount >= 2) {
      qType = 'true_false_group';
    } else if (lowerStatementsCount >= 3 && cleanedOpts.length === 4) {
      qType = 'true_false_group';
    } else if (cleanedOpts.length >= 2) {
      const marked = cleanedOpts.filter((o) => o.isCorrect).length;
      if (cur.explicitAnswerKeys.length >= 2 || marked >= 2) {
        qType = 'multiple_choice';
      } else if (cleanedOpts.length === 2 && cleanedOpts.every((o) => isTrueFalseScalarLabel(o.text) !== null)) {
        qType = 'true_false';
      } else {
        qType = 'single_choice';
      }
    } else if (/\[___+\]|_{3,}/.test(stemContent)) {
      qType = 'fill_blank';
    } else if (cur.explicitAnswerText.trim()) {
      if (parseTrueFalseKey(cur.explicitAnswerText.trim())) {
        qType = 'true_false_group';
      } else if (isTrueFalseScalarLabel(cur.explicitAnswerText.trim())) {
        qType = 'true_false';
      } else {
        qType = 'short_answer';
      }
    } else if (cur.part >= 3 && cleanedOpts.length === 0) {
      qType = 'short_answer';
    } else {
      qType = 'single_choice';
    }
  }

  // Upgrade to true_false_group when inside Phần II with Đúng/Sai cues
  if (qType === 'single_choice' && (lowerStatementsCount >= 3 || cur.part === 2) && lowerStatementsCount >= 2 && cleanedOpts.length <= 4) {
    qType = 'true_false_group';
  }

  const qNumLabel = cur.questionNumber !== null ? `Phần ${cur.part} · Câu ${cur.questionNumber}` : `Phần ${cur.part}`;

  if (cur.questionNumber === null) {
    warnings.push(`${qNumLabel}: Không nhận diện được số thứ tự câu.`);
  }
  if (!stemContent.trim()) {
    warnings.push(`${qNumLabel}: Thiếu nội dung đề bài.`);
  }
  if (hasUnbalancedMathDelimiters(stemContent)) {
    warnings.push(`${qNumLabel}: Cú pháp công thức toán $...$ / $$...$$ trong đề bài có thể chưa đóng.`);
  }

  const partTitle = cur.partTitle ? cleanExamText(cur.partTitle) : undefined;
  let content = stemContent;

  if (qType === 'true_false_group') {
    const explicitTuple =
      cur.explicitTrueFalseGroupKeys ||
      (currentAnswerTrim(cur.explicitAnswerText) ? parseTrueFalseKey(currentAnswerTrim(cur.explicitAnswerText)) : null);
    const anyInlineMarked = cleanedOpts.some((o) => o.isCorrect);

    const statements: ParsedExamStatement[] = TF_KEYS.map((k, idx) => {
      const opt = cleanedOpts.find((o) => o.key.toLowerCase() === k) || cleanedOpts[idx];
      if (!opt) {
        return { key: k, text: '' };
      }
      let correct: boolean | undefined;
      if (explicitTuple) {
        correct = explicitTuple[idx];
      } else if (anyInlineMarked) {
        correct = opt.isCorrect;
      }
      return {
        key: k,
        text: opt.text,
        ...(typeof correct === 'boolean' ? { correct } : {}),
      };
    });

    const nonEmptyStatements = statements.filter((s) => s.text.trim().length > 0);
    if (nonEmptyStatements.length !== 4) {
      warnings.push(
        `${qNumLabel}: Số ý Đúng/Sai là ${nonEmptyStatements.length} (khác 4 ý chuẩn a, b, c, d).`
      );
    }
    for (const st of statements) {
      if (st.text) {
        detectOptionAnomalies(`${qNumLabel} ý ${st.key})`, st.text, warnings);
        if (hasUnbalancedMathDelimiters(st.text)) {
          warnings.push(`${qNumLabel} ý ${st.key}): Công thức toán $...$ chưa đóng.`);
        }
      }
    }

    const answerConfig: ParsedQuestionAnswerConfig = {
      statements:
        nonEmptyStatements.length === 4
          ? statements
          : statements.slice(0, Math.max(nonEmptyStatements.length, cleanedOpts.length)),
      partial_weights: [...DEFAULT_TF_PARTIAL_WEIGHTS],
      ...(partTitle ? { section_header: partTitle } : {}),
    };
    if (cleanedOpts.length > 0 && cleanedOpts.length < 4) {
      answerConfig.statements = statements;
    } else if (cleanedOpts.length === 0) {
      answerConfig.statements = [];
    }

    const hasDetectedAnswer =
      statements.length === 4 &&
      nonEmptyStatements.length === 4 &&
      statements.every((s) => typeof s.correct === 'boolean');

    const question: ParsedExamQuestion = {
      part: cur.part,
      ...(partTitle ? { partTitle, section: partTitle } : {}),
      questionNumber: cur.questionNumber,
      questionType: 'true_false_group',
      content,
      ...(imageUrl ? { imageUrl } : {}),
      options: [],
      statements: answerConfig.statements,
      answerConfig,
      explanation: cleanExamText(cur.explanationLines.join('\n')),
      topic: cur.topic.trim() || 'Chung',
      hasDetectedAnswer,
      warnings,
    };

    const hasExplicitType = cur.explicitType !== null || cur.sectionInferredType !== null;
    const isValidQuestionStructure = nonEmptyStatements.length >= 2 || hasExplicitType;
    return { question, hasExplicitType, isValidQuestionStructure };
  }

  if (qType === 'fill_blank') {
    content = normalizeBlankMarkers(content);
  }

  if (qType === 'fill_blank' || qType === 'short_answer' || qType === 'essay') {
    const rawAns = cur.explicitAnswerText.trim();
    const answerConfig: ParsedQuestionAnswerConfig = partTitle ? { section_header: partTitle } : {};
    let hasDetectedAnswer = false;
    if (qType === 'essay') {
      if (rawAns) answerConfig.sample_answer = rawAns;
      hasDetectedAnswer = true;
    } else if (qType === 'fill_blank') {
      const blanks = rawAns
        ? rawAns
            .split(/\s*\|\s*/)
            .map((slot) => ({
              answers: slot
                .split(/\s*(?:\/|;;)\s*/)
                .map((v) => v.trim())
                .filter(Boolean),
            }))
            .filter((b) => b.answers.length > 0)
        : [];
      answerConfig.blanks = blanks;
      answerConfig.case_sensitive = false;
      hasDetectedAnswer = blanks.length > 0;
    } else {
      const accepted = rawAns
        ? rawAns
            .split(/\s*(?:\||\/|;;)\s*/)
            .map((v) => v.trim())
            .filter(Boolean)
        : [];
      answerConfig.accepted_answers = accepted;
      answerConfig.case_sensitive = false;
      hasDetectedAnswer = accepted.length > 0;
    }

    const question: ParsedExamQuestion = {
      part: cur.part,
      ...(partTitle ? { partTitle, section: partTitle } : {}),
      questionNumber: cur.questionNumber,
      questionType: qType,
      content,
      ...(imageUrl ? { imageUrl } : {}),
      options: [],
      answerConfig,
      explanation: cleanExamText(cur.explanationLines.join('\n')),
      topic: cur.topic.trim() || 'Chung',
      hasDetectedAnswer,
      warnings,
    };
    const hasExplicitType = cur.explicitType !== null || cur.sectionInferredType !== null;
    return { question, hasExplicitType, isValidQuestionStructure: Boolean(content.trim()) && hasExplicitType };
  }

  // Option-based types (single_choice, multiple_choice, true_false)
  let opts: ParsedExamOption[] = cleanedOpts.map((o) => ({
    key: o.key,
    text: o.text,
    isCorrect: o.isCorrect,
  }));

  if (qType === 'true_false' && opts.length === 0) {
    const tf = isTrueFalseScalarLabel(cur.explicitAnswerText.trim());
    opts = [
      { key: 'A', text: 'Đúng', isCorrect: tf === 'true' },
      { key: 'B', text: 'Sai', isCorrect: tf === 'false' },
    ];
  }

  let hasDetectedAnswer = opts.some((o) => o.isCorrect);
  if (cur.explicitAnswerKeys.length > 0 && opts.length > 0) {
    const keySet = new Set(cur.explicitAnswerKeys);
    if (opts.some((o) => keySet.has(o.key))) {
      opts = opts.map((o) => ({ ...o, isCorrect: keySet.has(o.key) }));
      hasDetectedAnswer = true;
      if (keySet.size > 1) qType = 'multiple_choice';
    }
  } else if (qType === 'true_false' && cur.explicitAnswerText.trim() && opts.length === 2) {
    const tf = isTrueFalseScalarLabel(cur.explicitAnswerText.trim());
    if (tf) {
      opts = opts.map((o) => ({ ...o, isCorrect: isTrueFalseScalarLabel(o.text) === tf }));
      hasDetectedAnswer = opts.some((o) => o.isCorrect);
    }
  }

  if (qType !== 'multiple_choice') {
    const correctOpts = opts.filter((o) => o.isCorrect);
    if (correctOpts.length > 1) {
      const first = correctOpts[0];
      opts = opts.map((o) => ({ ...o, isCorrect: o === first }));
      hasDetectedAnswer = true;
    }
  }

  if (qType === 'single_choice' && opts.length !== 4) {
    warnings.push(`${qNumLabel}: Số đáp án là ${opts.length} (khác 4 phương án A, B, C, D).`);
  }

  for (const o of opts) {
    detectOptionAnomalies(`${qNumLabel} phương án ${o.key}`, o.text, warnings);
    if (hasUnbalancedMathDelimiters(o.text)) {
      warnings.push(`${qNumLabel} phương án ${o.key}: Công thức toán $...$ chưa đóng.`);
    }
  }

  const question: ParsedExamQuestion = {
    part: cur.part,
    ...(partTitle ? { partTitle, section: partTitle } : {}),
    questionNumber: cur.questionNumber,
    questionType: qType,
    content,
    ...(imageUrl ? { imageUrl } : {}),
    options: opts,
    ...(partTitle ? { answerConfig: { section_header: partTitle } } : {}),
    explanation: cleanExamText(cur.explanationLines.join('\n')),
    topic: cur.topic.trim() || 'Chung',
    hasDetectedAnswer,
    warnings,
  };

  const hasExplicitType = cur.explicitType !== null || cur.sectionInferredType !== null;
  const isValidQuestionStructure = opts.length >= 2 || hasExplicitType;
  return { question, hasExplicitType, isValidQuestionStructure };
}

function currentAnswerTrim(raw: string): string {
  return (raw || '').trim();
}

/**
 * Canonical Word (.docx) plain-text exam parser for Tải đề & giao ngay.
 * - Detects examCode ("Mã đề: 7113")
 * - Tracks sections/parts ("Phần I", "Phần II", "Phần III") and restarts question numbering per part
 * - Parses Part II true_false_group (4 statements a, b, c, d) cleanly without leaking section headers
 * - Returns structured questions with (part, questionNumber) and per-question parser warnings[]
 */
export function parseExamText(rawText: string): ParsedExamResult {
  const examCode = extractExamCodeFromWordText(rawText);
  // Section headers are ONLY recognized as standalone lines (never split mid-line/mid-option)
  const lines = (rawText || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  const explicitKeywordCount = lines.filter((l) => /^(?:Câu|Bài|Question)\s*\d+\s*(?:[:.)\-–—]|\s|$)/i.test(l)).length;
  const preferExplicitKeyword = explicitKeywordCount >= 2;
  const hasAnyQuestionStart = lines.some((l) => matchQStart(l, preferExplicitKeyword) !== null);

  interface CollectedEntry {
    question: ParsedExamQuestion;
    hasExplicitType: boolean;
    isValidQuestionStructure: boolean;
  }

  const entries: CollectedEntry[] = [];
  const parserWarnings: string[] = [];
  let pendingLeadInLines: string[] = [];
  let activePart = 1;
  const acceptedSectionParts = new Set<number>();
  let hasQuestionsInActivePart = false;
  let activeSectionHeader: string | undefined;
  let activeSectionType: ExamQuestionType | null = null;
  let inSectionPreamble = false;
  let current: InternalQuestionBuilder | null = null;

  const flushCurrent = () => {
    if (!current) return;
    const finalized = finalizeBuilder(current);
    if (finalized) {
      entries.push(finalized);
    }
    current = null;
  };

  const isInMiddleOfQuestionOptions = (lineIdx: number): boolean => {
    if (!current) return false;
    const preferStatements =
      current.sectionInferredType === 'true_false_group' ||
      current.explicitType === 'true_false_group' ||
      activePart === 2;
    for (let j = lineIdx + 1; j < lines.length; j++) {
      const ahead = lines[j];
      if (matchQStart(ahead, preferExplicitKeyword)) break;
      if (isExamCodeLine(ahead) || isHeaderMetaNoise(ahead) || isFooterNoise(ahead)) continue;
      if (splitInlineChoices(ahead, 'A', preferStatements) || matchSingleChoiceOrStatementLine(ahead, preferStatements)) {
        return true;
      }
    }
    if (current.options.length === 1 && !matchQStart(lines[lineIdx + 1] || '', preferExplicitKeyword)) {
      return true;
    }
    return false;
  };

  for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
    const line = lines[lineIdx];
    const sectionInfo = detectSectionHeader(line);
    if (sectionInfo.isSectionHeader) {
      const extractedPart = sectionInfo.partNumber ?? extractPartNumberFromHeader(sectionInfo.text);
      if (isInMiddleOfQuestionOptions(lineIdx)) {
        const curLabel = current?.questionNumber !== null && current?.questionNumber !== undefined
          ? `Câu ${current.questionNumber}`
          : 'câu hiện tại';
        parserWarnings.push(
          `Đã bỏ qua dòng "${sectionInfo.text}" vì xuất hiện ngay giữa các đáp án của ${curLabel}.`
        );
      } else if (extractedPart !== null) {
        const isStartingPart1 =
          extractedPart === 1 && activePart === 1 && !acceptedSectionParts.has(1) && !hasQuestionsInActivePart;
        const isAscendingNext = extractedPart === activePart + 1;
        if (!isStartingPart1 && !isAscendingNext) {
          if (extractedPart < activePart) {
            parserWarnings.push(
              `Bỏ qua tiêu đề "${sectionInfo.text}" vì số phần bị lùi lại (đang ở Phần ${activePart}, gặp Phần ${extractedPart}).`
            );
          } else if (extractedPart === activePart) {
            parserWarnings.push(
              `Bỏ qua tiêu đề "${sectionInfo.text}" vì lặp lại Phần ${activePart}.`
            );
          } else {
            parserWarnings.push(
              `Bỏ qua tiêu đề "${sectionInfo.text}" vì nhảy phần bất thường (từ Phần ${activePart} sang Phần ${extractedPart}).`
            );
          }
        } else {
          flushCurrent();
          pendingLeadInLines = [];
          activePart = extractedPart;
          acceptedSectionParts.add(extractedPart);
          hasQuestionsInActivePart = false;
          activeSectionHeader = sectionInfo.text;
          activeSectionType = sectionInfo.inferredType;
          inSectionPreamble = true;
          continue;
        }
      }
    }

    if (inSectionPreamble) {
      const maybeQStart = matchQStart(line, preferExplicitKeyword);
      if (
        !maybeQStart &&
        !isSharedLeadIn(line) &&
        !isExamCodeLine(line) &&
        !isHeaderMetaNoise(line) &&
        !isFooterNoise(line)
      ) {
        if (isSectionInstructionLine(line) || !current) {
          activeSectionHeader = activeSectionHeader ? `${activeSectionHeader} ${line}` : line;
          const foldedHdr = foldVn(activeSectionHeader);
          if (!activeSectionType) {
            if (/(?:dung\s*[\/\\-]?\s*sai|true\s*[\/\\-]?\s*false|chon\s+dung\s+hoac\s+sai|moi\s+y\s+a\s*,?\s*b)/.test(foldedHdr)) {
              activeSectionType = 'true_false_group';
            } else if (/(?:tra\s*loi\s*ngan|short\s*answer)/.test(foldedHdr)) {
              activeSectionType = 'short_answer';
            } else if (/(?:tu\s*luan|essay)/.test(foldedHdr)) {
              activeSectionType = 'essay';
            } else if (/(?:trac\s*nghiem|1\s*dap\s*an|phuong\s+an)/.test(foldedHdr)) {
              activeSectionType = 'single_choice';
            }
          }
          continue;
        }
      }
      inSectionPreamble = false;
    }

    if (
      isSectionInstructionLine(line) &&
      (!current || current.options.length >= 2 || current.explicitType !== null)
    ) {
      flushCurrent();
      pendingLeadInLines = [];
      if (activeSectionHeader && !activeSectionHeader.includes(line)) {
        activeSectionHeader = `${activeSectionHeader} ${line}`;
      }
      continue;
    }

    if (isExamCodeLine(line) || isHeaderMetaNoise(line) || isFooterNoise(line)) {
      if (current && (current.options.length >= 2 || current.explicitType !== null)) {
        flushCurrent();
      }
      continue;
    }

    if (current && current.options.length >= 2 && isSharedLeadIn(line)) {
      flushCurrent();
      pendingLeadInLines.push(line);
      continue;
    }

    const qStart = matchQStart(line, preferExplicitKeyword);
    if (qStart) {
      flushCurrent();
      inSectionPreamble = false;
      hasQuestionsInActivePart = true;
      const leadInPrefix = entries.some((e) => e.isValidQuestionStructure) ? pendingLeadInLines : [];
      pendingLeadInLines = [];
      current = {
        part: activePart,
        partTitle: activeSectionHeader,
        sectionInferredType: activeSectionType,
        explicitType: qStart.detectedType,
        questionNumber: qStart.questionNumber,
        contentLines: [...leadInPrefix, ...(qStart.text ? [qStart.text] : [])],
        options: [],
        explicitAnswerKeys: [],
        explicitTrueFalseGroupKeys: null,
        explicitAnswerText: '',
        explanationLines: [],
        topic: 'Chung',
      };
      continue;
    }

    if (!current) {
      if (hasAnyQuestionStart) {
        if (entries.some((e) => e.isValidQuestionStructure)) {
          pendingLeadInLines.push(line);
        }
        continue;
      }
      const { detectedType, rest } = extractInlineTypeTag(line);
      current = {
        part: activePart,
        partTitle: activeSectionHeader,
        sectionInferredType: activeSectionType,
        explicitType: detectedType,
        questionNumber: null,
        contentLines: rest ? [rest] : [],
        options: [],
        explicitAnswerKeys: [],
        explicitTrueFalseGroupKeys: null,
        explicitAnswerText: '',
        explanationLines: [],
        topic: 'Chung',
      };
      continue;
    }

    const typeLineMatch = line.match(
      /^(?:Loại(?:\s*câu\s*hỏi)?|Dạng(?:\s*câu\s*hỏi)?|Question\s*Type|Type)\s*[:=\-]\s*(.+)$/i
    );
    if (typeLineMatch) {
      const parsedType = normalizeQuestionTypeTag(typeLineMatch[1]);
      if (parsedType) {
        current.explicitType = parsedType;
        continue;
      }
    }

    const preferStatements =
      current.sectionInferredType === 'true_false_group' ||
      current.explicitType === 'true_false_group' ||
      activePart === 2;

    const expectedNextKey = String.fromCharCode(65 + current.options.length);
    const inlineOpts = splitInlineChoices(line, expectedNextKey, preferStatements);
    if (inlineOpts) {
      for (const item of inlineOpts) {
        const cleaned = cleanOptionTextAndDetectCorrect(item.text, item.starred);
        const isLowerStmt = /^[a-d]\s*[.):]/i.test(line) && line.trim()[0] === line.trim()[0].toLowerCase();
        current.options.push({
          key: item.key,
          text: cleaned.text,
          isCorrect: cleaned.isCorrect,
          isLowerStatement: isLowerStmt,
        });
      }
      continue;
    }

    const singleOpt = matchSingleChoiceOrStatementLine(line, preferStatements);
    if (singleOpt) {
      const cleaned = cleanOptionTextAndDetectCorrect(singleOpt.text, singleOpt.starred);
      current.options.push({
        key: singleOpt.key,
        text: cleaned.text,
        isCorrect: cleaned.isCorrect,
        isLowerStatement: singleOpt.isLowerStatement,
      });
      continue;
    }

    const ansFullMatch = line.match(
      /^(?:Đáp\s*án(?:\s*đúng|\s*mẫu)?|Answer|Key|DA|Chọn|Sample\s*answer)\s*[:=\-]\s*(.+)$/i
    );
    if (ansFullMatch) {
      const val = ansFullMatch[1].trim();
      const tfTuple = parseTrueFalseKey(val);
      if (tfTuple) {
        current.explicitTrueFalseGroupKeys = tfTuple;
        if (!current.explicitType) current.explicitType = 'true_false_group';
        continue;
      }
      const letterKeys = parseAnswerLetterList(val);
      if (letterKeys.length > 0 && current.options.length > 0) {
        current.explicitAnswerKeys = letterKeys;
      } else {
        current.explicitAnswerText = val;
      }
      continue;
    }

    const ansLetterFallback = line.match(
      /^(?:Đáp\s*án(?:\s*đúng)?|Answer|Key|DA|Chọn)\s*[:=\-]?\s*(?:đáp\s*án\s*)?([A-F](?:\s*[,;/]\s*[A-F])*)\b/i
    );
    if (ansLetterFallback) {
      const letterKeys = parseAnswerLetterList(ansLetterFallback[1]);
      if (letterKeys.length > 0) {
        current.explicitAnswerKeys = letterKeys;
        continue;
      }
    }

    const expMatch = line.match(/^(?:Giải\s*thích|Hướng\s*dẫn(?:\s*giải)?|Lời\s*giải|Explanation)\s*[:=\-]\s*(.+)$/i);
    if (expMatch) {
      current.explanationLines.push(expMatch[1].trim());
      continue;
    }

    const topicMatch = line.match(/^(?:Chủ\s*đề|Topic)\s*[:=\-]\s*(.+)$/i);
    if (topicMatch) {
      current.topic = topicMatch[1].trim();
      continue;
    }

    if (current.explanationLines.length > 0) {
      current.explanationLines.push(line);
    } else if (current.options.length === 0) {
      current.contentLines.push(line);
    } else {
      const lastOpt = current.options[current.options.length - 1];
      const cleaned = cleanOptionTextAndDetectCorrect(`${lastOpt.text}\n${line}`, lastOpt.isCorrect);
      lastOpt.text = cleaned.text;
      lastOpt.isCorrect = cleaned.isCorrect;
    }
  }

  flushCurrent();

  // Filter leading preamble & merge shared lead-in passages cleanly
  const firstRealIdx = entries.findIndex((e) => e.isValidQuestionStructure);
  const questions: ParsedExamQuestion[] = [];
  if (firstRealIdx >= 0) {
    const sliced = entries.slice(firstRealIdx);
    const leadIns: string[] = [];
    let leadInImageUrl = '';
    for (const entry of sliced) {
      if (entry.isValidQuestionStructure) {
        let q = entry.question;
        if (leadIns.length > 0) {
          const prefix = leadIns.join('\n').trim();
          if (prefix) {
            q = {
              ...q,
              content: q.content ? `${prefix}\n\n${q.content}` : prefix,
              imageUrl: q.imageUrl || leadInImageUrl || undefined,
            };
          }
          leadIns.length = 0;
          leadInImageUrl = '';
        }
        questions.push(q);
      } else {
        const c = entry.question.content.trim();
        if (
          c &&
          !detectSectionHeader(c).isSectionHeader &&
          !isSectionInstructionLine(c) &&
          !isExamCodeLine(c) &&
          !isHeaderMetaNoise(c) &&
          !isFooterNoise(c) &&
          (isSharedLeadIn(c) || entry.question.questionNumber === null)
        ) {
          leadIns.push(c);
          if (!leadInImageUrl && entry.question.imageUrl) {
            leadInImageUrl = entry.question.imageUrl;
          }
        }
      }
    }
  }

  // Structural checks per part: duplicate (part, questionNumber) and numbering gaps
  const docWarnings: string[] = [...parserWarnings];
  if (!examCode) {
    docWarnings.push('Không tìm thấy dòng "Mã đề: ..." trong nội dung tệp Word.');
  }

  const seenPerPart = new Map<string, number>();
  const numbersByPart = new Map<number, number[]>();

  for (const q of questions) {
    if (q.questionNumber === null) continue;
    const key = `${q.part}::${q.questionNumber}`;
    const prevCount = seenPerPart.get(key) || 0;
    if (prevCount > 0) {
      q.warnings.push(`Phần ${q.part} · Câu ${q.questionNumber}: Trùng số câu trong cùng một phần.`);
    }
    seenPerPart.set(key, prevCount + 1);

    const list = numbersByPart.get(q.part) || [];
    list.push(q.questionNumber);
    numbersByPart.set(q.part, list);
  }

  for (const [partNum, nums] of numbersByPart.entries()) {
    for (let i = 1; i < nums.length; i++) {
      const prev = nums[i - 1];
      const curr = nums[i];
      if (curr > prev + 1) {
        const missingStart = prev + 1;
        const missingEnd = curr - 1;
        const gapMsg =
          missingStart === missingEnd
            ? `Phần ${partNum}: Thiếu Câu ${missingStart} (nhảy từ Câu ${prev} sang Câu ${curr}).`
            : `Phần ${partNum}: Thiếu Câu ${missingStart}–${missingEnd} (nhảy từ Câu ${prev} sang Câu ${curr}).`;
        docWarnings.push(gapMsg);
        const targetQ = questions.find((q) => q.part === partNum && q.questionNumber === curr);
        if (targetQ && !targetQ.warnings.includes(gapMsg)) {
          targetQ.warnings.push(gapMsg);
        }
      }
    }
  }

  // Build part summaries & check True/False section structure sanity
  const partMap = new Map<number, ParsedExamPartSummary>();
  const questionsByPart = new Map<number, ParsedExamQuestion[]>();
  for (const q of questions) {
    const bucket = questionsByPart.get(q.part) || [];
    bucket.push(q);
    questionsByPart.set(q.part, bucket);

    const existing = partMap.get(q.part);
    if (!existing) {
      partMap.set(q.part, {
        part: q.part,
        title: q.partTitle || `Phần ${q.part}`,
        questionType: q.questionType,
        questionCount: 1,
        firstQuestionNumber: q.questionNumber,
        lastQuestionNumber: q.questionNumber,
      });
    } else {
      existing.questionCount += 1;
      if (existing.firstQuestionNumber === null && q.questionNumber !== null) {
        existing.firstQuestionNumber = q.questionNumber;
      }
      if (q.questionNumber !== null) {
        existing.lastQuestionNumber = q.questionNumber;
      }
      if (!existing.title && q.partTitle) existing.title = q.partTitle;
    }
  }

  for (const [partNum, partQuestions] of questionsByPart.entries()) {
    const isTfPart =
      partNum === 2 || partQuestions.some((q) => q.questionType === 'true_false_group');
    if (isTfPart) {
      if (partQuestions.length > 6) {
        docWarnings.push(
          `Phần ${partNum} (Đúng/Sai) có ${partQuestions.length} câu (> 6 câu): cấu trúc phần có vẻ sai, cần kiểm tra lại tiêu đề Phần II.`
        );
      }
      const firstQ = partQuestions[0];
      if (partNum === 2 && firstQ && firstQ.questionNumber !== null && firstQ.questionNumber > 4) {
        docWarnings.push(
          `Phần II đứng trước Câu ${firstQ.questionNumber} (> 4): cấu trúc phần có vẻ sai, cần kiểm tra lại.`
        );
      }
    }
  }

  return {
    examCode,
    parts: Array.from(partMap.values()).sort((a, b) => a.part - b.part),
    questions,
    warnings: Array.from(new Set(docWarnings)),
  };
}

/**
 * Helper to map ParsedExamQuestion back into ParsedQuestionBlock (for shared compatibility).
 */
export function mapParsedExamQuestionToBlock(q: ParsedExamQuestion): ParsedQuestionBlock & {
  part: number;
  warnings: string[];
} {
  return {
    part: q.part,
    questionNumber: q.questionNumber,
    questionType: q.questionType,
    ...(q.partTitle ? { sectionHeader: q.partTitle } : {}),
    content: q.content,
    ...(q.imageUrl ? { imageUrl: q.imageUrl } : {}),
    options: q.options,
    ...(q.answerConfig ? { answerConfig: q.answerConfig } : {}),
    explanation: q.explanation,
    topic: q.topic,
    hasDetectedAnswer: q.hasDetectedAnswer,
    warnings: q.warnings,
  };
}
