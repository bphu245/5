export type ParsedQuestionType =
  | 'single_choice'
  | 'multiple_choice'
  | 'true_false'
  | 'true_false_group'
  | 'fill_blank'
  | 'short_answer'
  | 'essay';

export interface ParsedTrueFalseStatement {
  key: 'a' | 'b' | 'c' | 'd';
  text: string;
  correct?: boolean;
}

export interface ParsedQuestionAnswerConfig {
  accepted_answers?: string[];
  blanks?: Array<{ answers: string[] }>;
  case_sensitive?: boolean;
  sample_answer?: string;
  statements?: ParsedTrueFalseStatement[];
  partial_weights?: [number, number, number, number];
  section_header?: string;
}

export interface ParsedQuestionOption {
  key: string;
  text: string;
  isCorrect: boolean;
}

export interface ParsedQuestionBlock {
  questionNumber: number | null;
  questionType?: ParsedQuestionType;
  sectionHeader?: string;
  content: string;
  imageUrl?: string;
  options: ParsedQuestionOption[];
  answerConfig?: ParsedQuestionAnswerConfig;
  explanation: string;
  topic: string;
  hasDetectedAnswer: boolean;
}

function foldVietnamese(raw: string): string {
  return raw
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

export function normalizeQuestionTypeTag(raw: string): ParsedQuestionType | null {
  const cleaned = foldVietnamese(raw)
    .replace(/[_\-/]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleaned) return null;
  if (
    cleaned === 'true false group' ||
    cleaned === 'tf group' ||
    cleaned === 'trac nghiem dung sai' ||
    cleaned === 'cau trac nghiem dung sai' ||
    cleaned === 'dung sai nhom' ||
    cleaned === 'nhom dung sai' ||
    cleaned === 'dung sai 4 y'
  ) {
    return 'true_false_group';
  }
  if (
    cleaned === 'single choice' ||
    cleaned === 'single' ||
    cleaned === 'mcq' ||
    cleaned === '1 dap an' ||
    cleaned === 'trac nghiem' ||
    cleaned === 'trac nghiem 1 dap an' ||
    cleaned === 'mot dap an'
  ) {
    return 'single_choice';
  }
  if (
    cleaned === 'multiple choice' ||
    cleaned === 'multi choice' ||
    cleaned === 'multiple' ||
    cleaned === 'multi' ||
    cleaned === 'nhieu dap an' ||
    cleaned === 'nhieu lua chon' ||
    cleaned === 'chon nhieu' ||
    cleaned === 'trac nghiem nhieu dap an'
  ) {
    return 'multiple_choice';
  }
  if (
    cleaned === 'true false' ||
    cleaned === 'tf' ||
    cleaned === 'dung sai' ||
    cleaned === 'dung hoac sai'
  ) {
    return 'true_false';
  }
  if (
    cleaned === 'fill blank' ||
    cleaned === 'fill in the blank' ||
    cleaned === 'fill in blank' ||
    cleaned === 'dien khuyet' ||
    cleaned === 'dien tu' ||
    cleaned === 'dien vao cho trong'
  ) {
    return 'fill_blank';
  }
  if (
    cleaned === 'short answer' ||
    cleaned === 'short' ||
    cleaned === 'tra loi ngan' ||
    cleaned === 'dap an ngan'
  ) {
    return 'short_answer';
  }
  if (cleaned === 'essay' || cleaned === 'tu luan' || cleaned === 'viet') {
    return 'essay';
  }
  return null;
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

function splitInlineOptions(
  line: string,
  expectedStartKey = 'A'
): Array<{ key: string; text: string; starred: boolean }> | null {
  const trimmed = line.trim();
  if (!trimmed) return null;

  // Must start with an option label A..F
  const firstOpt = trimmed.match(/^(\*?)\s*([A-F])\s*(?:[.)](?!\s*[A-Za-z]\.)|[:\-]\s)\s*(.*)$/i);
  if (!firstOpt) return null;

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

  let matches = collectMatches(/(?:^|\t|\s{2,})(\*?)\s*([A-F])\s*(?:[.)]|[:\-]\s)\s*/gi);

  if (matches.length < 2) {
    const singleSpaceMatches = collectMatches(/(?:^|\s)(\*?)\s*([A-F])\s*[.)]\s*/gi);
    if (
      singleSpaceMatches.length >= 2 &&
      (singleSpaceMatches[0].key === 'A' || singleSpaceMatches[0].key === expectedStartKey)
    ) {
      matches = singleSpaceMatches;
    }
  }

  if (matches.length < 2) {
    return null;
  }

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

function matchSingleOptionLine(line: string): { key: string; text: string; starred: boolean } | null {
  const m = line.match(/^(\*?)\s*([A-F])\s*(?:([.)])(\s*)|([:\-])(\s+))(.*)$/i);
  if (!m) return null;
  const key = m[2].toUpperCase();
  const sep = m[3] || m[5];
  const space = m[4] || m[6] || '';
  const rest = (m[7] || '').trim();
  if (!rest) return null;
  if (sep === '.' && space.length === 0 && /^[A-Za-z]\./.test(rest)) return null;
  return {
    key,
    text: rest,
    starred: m[1] === '*',
  };
}

function cleanOptionTextAndDetectCorrect(rawText: string, starred: boolean): { text: string; isCorrect: boolean } {
  let text = rawText.trim();
  let isCorrect = starred;

  const markerMatch = text.match(/^(.*?)\s*(?:\[(?:x|đúng|dung|correct)\]|\((?:đúng|dung|correct)\)|✓|✔)\s*$/i);
  if (markerMatch && markerMatch[1].trim()) {
    text = markerMatch[1].trim();
    isCorrect = true;
  }

  return { text, isCorrect };
}

export function parseAnswerLetterList(raw: string): string[] {
  const trimmed = raw
    .replace(/^(?:đáp\s*án(?:\s*đúng)?|answer|key|da|chọn)\s*[:=\-]?\s*(?:đáp\s*án\s*)?/i, '')
    .trim();
  if (!trimmed) return [];
  const compact = trimmed.replace(/[()[\].]/g, '').trim();
  if (/^[A-F](?:\s*[,;/&\s]+\s*[A-F])*$/i.test(compact)) {
    const keys = Array.from(new Set(compact.toUpperCase().match(/[A-F]/g) || []));
    return keys;
  }
  if (/^[A-F]{2,6}$/i.test(compact)) {
    return Array.from(new Set(compact.toUpperCase().split('')));
  }
  return [];
}

export function parseTrueFalseGroupAnswerString(
  raw: string
): [boolean, boolean, boolean, boolean] | null {
  const trimmed = raw
    .replace(/^(?:đáp\s*án(?:\s*đúng)?|answer|key|da|chọn)\s*[:=\-]?\s*(?:đáp\s*án\s*)?/i, '')
    .trim();
  if (!trimmed) return null;

  const parseToken = (tok: string): boolean | null => {
    const norm = foldVietnamese(tok).replace(/[()[\].:;,\s]/g, '');
    if (norm === 'd' || norm === 'dung' || norm === 't' || norm === 'true' || norm === '1') {
      return true;
    }
    if (norm === 's' || norm === 'sai' || norm === 'f' || norm === 'false' || norm === '0') {
      return false;
    }
    return null;
  };

  // 1. Labeled pairs: "a-Đ, b-S, c-Đ, d-S" / "a) Đúng; b) Sai; ..." / "a: T b: F c: T d: F"
  const pairSource = foldVietnamese(trimmed);
  const pairRegex = /(?:^|[\s,;|/()\-–]+)\s*([a-dA-D])\s*(?:[):.\-–=\s]+)\s*(dung|sai|true|false|[dstf01])(?=$|[\s,;|/()\-–.])/gi;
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

  // 2. Positional 4 tokens separated by whitespace / punctuation: "Đ-S-Đ-S", "Đ S Đ S", "Đúng, Sai, Đúng, Sai", "T-F-T-F", "1 0 1 0"
  const folded = foldVietnamese(trimmed)
    .replace(/[()[\]]/g, ' ')
    .trim();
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

  // 3. Compact 4-character code: "ĐSĐS", "DSDS", "TFTF", "1010"
  const compact = folded.replace(/[\s,;|/\-–.]/g, '');
  if (/^[dstf01]{4}$/.test(compact)) {
    const vals = compact.split('').map(parseToken);
    if (vals.every((v): v is boolean => typeof v === 'boolean')) {
      return [vals[0], vals[1], vals[2], vals[3]];
    }
  }

  return null;
}

function extractCompactAnswerPairs(line: string): Array<{ num: number; keys: string[] }> {
  const pairs: Array<{ num: number; keys: string[] }> = [];
  const clean = line
    .replace(/^(?:bảng\s*)?(?:đáp\s*án(?:\s*đúng)?|answer(?:\s*key)?|key|đ[aá])\s*[:=\-]?\s*/i, '')
    .trim();
  if (!clean) return pairs;

  const pairRegex = /(?:câu\s*)?(\d+)\s*[:.\-\t\s]*([A-F](?:(?:\s*,\s*|\s*&\s*|\s*\/\s*)?[A-F])*)(?=$|[\s;|])/gi;
  let m: RegExpExecArray | null;
  let matchedChars = 0;
  while ((m = pairRegex.exec(clean)) !== null) {
    const keys = Array.from(new Set((m[2].toUpperCase().match(/[A-F]/g) || [])));
    if (keys.length > 0) {
      pairs.push({ num: Number(m[1]), keys });
      matchedChars += m[0].length;
    }
  }

  const strippedRemaining = clean
    .replace(/(?:câu\s*)?\d+\s*[:.\-\t\s]*[A-F](?:(?:\s*,\s*|\s*&\s*|\s*\/\s*)?[A-F])*/gi, '')
    .replace(/[\s,;|/\-–.()]+/g, '');
  if (pairs.length > 0 && strippedRemaining.length === 0 && matchedChars > 0) {
    return pairs;
  }
  return [];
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

function isExamFooterNoise(line: string): boolean {
  const trimmed = line.trim();
  return (
    /^[-–—*=_\s]*hết[-–—*=_\s]*$/i.test(trimmed) ||
    /^[-–—*\s]*(?:thí sinh không được sử dụng tài liệu|cán bộ coi thi không giải thích gì thêm)/i.test(trimmed) ||
    /^(?:trang|page)\s+\d+(?:\s*\/\s*\d+)?$/i.test(trimmed)
  );
}

const NON_EXAM_CODE_WORDS = new Set([
  'thi',
  'goc',
  'chung',
  'rieng',
  'chinh',
  'mau',
  'moi',
  'cu',
  'nay',
  'sau',
  'cua',
  'gom',
  'la',
  'cho',
  'va',
]);

export function extractExamCodeFromWordText(rawText: string): string | null {
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  if (lines.length === 0) return null;

  // Prefer scanning lines before the first question, then fallback to first 40 lines
  const firstQuestionIdx = lines.findIndex((l) => /^(?:Câu|Bài|Question)\s*\d+\s*(?:[:.)\-–—]|\s|$)/i.test(l));
  const candidates =
    firstQuestionIdx > 0
      ? lines.slice(0, firstQuestionIdx)
      : lines.slice(0, Math.min(lines.length, 40));

  const tryExtractFromLines = (pool: string[]): string | null => {
    for (const line of pool) {
      if (line.length > 120) continue;
      // 1. Explicit separator: "MÃ ĐỀ: 7113", "Mã đề thi: 101", "Exam code = A01"
      const sepMatch = line.match(
        /(?:^|[\s\t|;,])(?:mã\s*đề(?:\s*thi)?|ma\s*de(?:\s*thi)?|đề\s*(?:số|mã)|de\s*(?:so|ma)|exam\s*code)\s*[:=\-#]\s*([A-Za-z0-9][A-Za-z0-9_-]{0,19})\b/i
      );
      if (sepMatch) {
        const code = sepMatch[1].trim();
        const norm = code
          .replace(/đ/g, 'd')
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .toLowerCase();
        if (code && !NON_EXAM_CODE_WORDS.has(norm)) {
          return code;
        }
      }
      // 2. Without separator when token includes at least one digit: "MÃ ĐỀ 7113", "ĐỀ 7113"
      const digitMatch = line.match(
        /(?:^|[\s\t|;,])(?:mã\s*đề(?:\s*thi)?|ma\s*de(?:\s*thi)?|đề\s*(?:số|mã)?|de\s*(?:so|ma)?|exam\s*code)\s+([A-Za-z0-9_-]*\d[A-Za-z0-9_-]{0,19})\b/i
      );
      if (digitMatch) {
        const code = digitMatch[1].trim();
        if (code) return code;
      }
    }
    return null;
  };

  return tryExtractFromLines(candidates) || tryExtractFromLines(lines.slice(0, 60));
}

export interface DetectedSectionHeader {
  isSectionHeader: boolean;
  partNumber: number | null;
  inferredType: ParsedQuestionType | null;
  text: string;
}

const UNICODE_LETTER_FOLLOWS_RE = /^[A-Za-z\u00C0-\u024F\u1E00-\u1EFF]/;
const VALID_ROMAN_1_TO_4: Record<string, number> = {
  I: 1,
  II: 2,
  III: 3,
  IV: 4,
};

export function parseStrictSectionHeaderPart(raw: string): { partNumber: number; matchText: string } | null {
  const t = raw.trim();
  if (!t) return null;

  // 1. Explicit "Phần / Part / Section" + I..IV or 1..4
  const prefixMatch = t.match(/^(?:phần|phan|part|section)\s+(IV|III|II|I|[1-4])(.*)$/i);
  if (prefixMatch) {
    const token = prefixMatch[1];
    const rest = prefixMatch[2] || '';
    // Reject if immediately followed by any letter or digit (e.g. "Phần mềm", "Phần tử", "Phần in", "Phần 10", "Phần 2a")
    if (UNICODE_LETTER_FOLLOWS_RE.test(rest) || /^\d/.test(rest)) {
      return null;
    }
    // Reject decimal section like "Phần 2.5"
    if (/^\.\d/.test(rest)) {
      return null;
    }
    const isLowerRoman = /^[iv]+$/.test(token);
    const hasPunctSep = /^\s*[:.\-–—)]/.test(rest);
    const isValidFollow =
      rest.length === 0 ||
      hasPunctSep ||
      (!isLowerRoman && /^\s/.test(rest));
    if (!isValidFollow) {
      return null;
    }
    const partNumber = /^\d$/.test(token)
      ? Number(token)
      : VALID_ROMAN_1_TO_4[token.toUpperCase()] ?? null;
    if (partNumber !== null && partNumber >= 1 && partNumber <= 4) {
      return { partNumber, matchText: t };
    }
  }

  // 2. Standalone uppercase Roman I..IV followed by punctuation + exam section keyword
  const romanSectionMatch = t.match(
    /^(IV|III|II|I)\s*[.):\-–—]\s*(?:PH[AẦ]N|TR[AẮ]C\s*NGHI[EỆ]M|T[UỰ]\s*LU[AẬ]N|[ĐD][UÚ]NG\s*SAI|TR[AẢ]\s*L[OỜ]I\s*NG[AẮ]N|[ĐD][OỌ]C\s*HI[EỂ]U|KI[EẾ]N\s*TH[UỨ]C|CHUNG|RI[EÊ]NG)\b/i
  );
  if (romanSectionMatch && /^[IV]+$/.test(romanSectionMatch[1])) {
    const partNumber = VALID_ROMAN_1_TO_4[romanSectionMatch[1]] ?? null;
    if (partNumber !== null) {
      return { partNumber, matchText: t };
    }
  }

  return null;
}

export function detectSectionHeader(line: string): DetectedSectionHeader {
  const t = line.trim();
  if (!t) {
    return { isSectionHeader: false, partNumber: null, inferredType: null, text: '' };
  }
  // Never confuse a question start ("Câu 1: ...") or inline options ("A. ... B. ...") with a section header
  if (/^(?:Câu|Bài|Question)\s*\d+\s*(?:[:.)\-–—]|\s|$)/i.test(t)) {
    return { isSectionHeader: false, partNumber: null, inferredType: null, text: t };
  }
  if (splitInlineOptions(t)) {
    return { isSectionHeader: false, partNumber: null, inferredType: null, text: t };
  }
  if (matchSingleOptionLine(t)) {
    return { isSectionHeader: false, partNumber: null, inferredType: null, text: t };
  }

  const parsedPart = parseStrictSectionHeaderPart(t);
  if (!parsedPart) {
    return { isSectionHeader: false, partNumber: null, inferredType: null, text: t };
  }

  const folded = foldVietnamese(t);
  let inferredType: ParsedQuestionType | null = null;
  if (/(?:dung\s*[\/\\-]?\s*sai|true\s*[\/\\-]?\s*false)/.test(folded)) {
    inferredType = 'true_false_group';
  } else if (/(?:tra\s*loi\s*ngan|short\s*answer)/.test(folded)) {
    inferredType = 'short_answer';
  } else if (/(?:tu\s*luan|essay)/.test(folded)) {
    inferredType = 'essay';
  } else if (/(?:nhieu\s*dap\s*an|nhieu\s*lua\s*chon|multiple\s*choice)/.test(folded)) {
    inferredType = 'multiple_choice';
  } else if (/(?:trac\s*nghiem|1\s*dap\s*an|mot\s*lua\s*chon|single\s*choice)/.test(folded)) {
    inferredType = 'single_choice';
  }

  return {
    isSectionHeader: true,
    partNumber: parsedPart.partNumber,
    inferredType,
    text: t,
  };
}

function isSectionHeaderLine(line: string): boolean {
  return detectSectionHeader(line).isSectionHeader;
}

function isSectionInstructionContinuationLine(line: string): boolean {
  const folded = foldVietnamese(line.trim());
  if (!folded || folded.length > 350) return false;
  return /^(?:thi\s+sinh\s+tra\s+loi|trong\s+moi\s+y\s*\(?a\)?\s*,?\s*\(?b\)?|moi\s+cau\s+hoi\s+thi\s+sinh|chon\s+mot\s+phuong\s+an|cac\s+cau\s+hoi\s+duoi\s+day|candidates?\s+answer|in\s+each\s+(?:statement|item))/.test(
    folded
  );
}

export function stripLeakedSectionHeaderFromText(raw: string): string {
  if (!raw || typeof raw !== 'string') return raw || '';
  const normalized = raw.replace(/\r\n/g, '\n');
  const lines = normalized.split('\n');
  let cutIndex = lines.length;

  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (!trimmed) continue;
    // Only treat line 0 as leaked if it strictly matches a valid Phần/Part/Section header with section keywords
    if (i === 0) {
      const strictHdr = parseStrictSectionHeaderPart(trimmed);
      const folded0 = foldVietnamese(trimmed);
      if (
        strictHdr &&
        /^(?:phan|part|section)\s+/.test(folded0) &&
        /(?:trac\s*nghiem|dung\s*sai|tra\s*loi\s*ngan|tu\s*luan|thi\s*sinh\s*tra\s*loi)/.test(folded0)
      ) {
        return '';
      }
      continue;
    }
    if (detectSectionHeader(trimmed).isSectionHeader || isSectionInstructionContinuationLine(trimmed)) {
      cutIndex = i;
      break;
    }
  }

  let result = lines.slice(0, cutIndex).join('\n').trimEnd();
  // Defensive inline strip in case a leaked section header was concatenated with spaces instead of a newline
  const inlineLeakedMatch = result.match(
    /\s+(?=(?:phần|phan|part|section)\s+(?:IV|III|II|I|[1-4])\s*[:.\-–—]\s*(?:câu\s*trắc\s*nghiệm|cau\s*trac\s*nghiem|trắc\s*nghiệm|trac\s*nghiem|đúng\s*sai|dung\s*sai|trả\s*lời\s*ngắn|tra\s*loi\s*ngan|tự\s*luận|tu\s*luan))/i
  );
  if (inlineLeakedMatch && inlineLeakedMatch.index !== undefined && inlineLeakedMatch.index > 0) {
    result = result.slice(0, inlineLeakedMatch.index).trimEnd();
  }
  return result.trim();
}

function isExamCodeBannerLine(line: string): boolean {
  const t = line.trim();
  if (!t || t.length > 90 || /\?\s*$/.test(t)) return false;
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

function isHeaderMetadataLine(line: string): boolean {
  const t = line.trim();
  if (!t || /\?\s*$/.test(t)) return false;
  return /^(?:đề\s*(?:kiểm\s*tra|thi)\b|trường\s+(?:thpt|thcs|tiểu\s*học|đại\s*học|cao\s*đẳng)\b|sở\s+giáo\s*dục\b|phòng\s+giáo\s*dục\b|kỳ\s+thi\b|năm\s+học\b|môn(?:\s+thi)?\s*[:\-]|thời\s+gian\s+làm\s+bài\s*[:\-]|họ\s*(?:và\s*)?tên\s*[:.\-_]|số\s*báo\s*danh\s*[:.\-_])/i.test(
    t
  );
}

function isSharedLeadInText(text: string): boolean {
  const t = text.trim();
  if (!t) return false;
  if (
    /^(?:đọc\s+(?:đoạn|văn\s+bản|bài|ngữ\s+liệu|thông\s+tin)|dựa\s+vào\s+(?:đoạn|bảng|biểu\s+đồ|hình|ngữ\s+liệu|thông\s+tin|tư\s+liệu)|cho\s+(?:đoạn\s+văn|bảng(?:\s+số\s+liệu)?|tình\s+huống|ngữ\s+liệu|thông\s+tin)|sử\s+dụng\s+(?:đoạn|bảng|hình|dữ\s+liệu|thông\s+tin)|thông\s+tin\s+(?:chung|dưới\s+đây))/i.test(
      t
    )
  ) {
    return true;
  }
  if (/trả\s+lời\s+(?:các\s+)?câu(?:\s+hỏi)?\s*\d*/i.test(t) && t.length < 300) {
    return true;
  }
  return false;
}

function extractInlineTypePrefix(text: string): { detectedType: ParsedQuestionType | null; rest: string } {
  const m = text.match(/^\s*\[(?:Loại|Dạng|Type)\s*[:=\-]\s*([^\]]+)\]\s*(.*)$/i);
  if (!m) {
    return { detectedType: null, rest: text };
  }
  const detected = normalizeQuestionTypeTag(m[1]);
  return {
    detectedType: detected,
    rest: (m[2] || '').trim(),
  };
}

function matchQuestionStart(
  line: string,
  preferExplicitKeyword: boolean
): { questionNumber: number | null; text: string; detectedType: ParsedQuestionType | null } | null {
  const explicit = line.match(/^(?:Câu|Bài|Question)\s*(\d+)\s*(?:[:.)\-–—]\s*|\s+|$)(.*)$/i);
  if (explicit) {
    const qNum = Number(explicit[1]);
    const { detectedType, rest } = extractInlineTypePrefix((explicit[2] || '').trim());
    return {
      questionNumber: Number.isInteger(qNum) && qNum > 0 ? qNum : null,
      text: rest,
      detectedType,
    };
  }
  if (preferExplicitKeyword) {
    return null;
  }
  const numeric = line.match(/^(\d+)\s*[.)]\s*(.+)$/);
  if (numeric) {
    const qNum = Number(numeric[1]);
    if (Number.isInteger(qNum) && qNum > 0 && qNum <= 500) {
      const { detectedType, rest } = extractInlineTypePrefix(numeric[2].trim());
      return {
        questionNumber: qNum,
        text: rest,
        detectedType,
      };
    }
  }
  return null;
}

function isTrueFalseLabel(text: string): 'true' | 'false' | null {
  const norm = text
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase();
  if (norm === 'dung' || norm === 'true' || norm === 't' || norm === 'd') return 'true';
  if (norm === 'sai' || norm === 'false' || norm === 'f' || norm === 's') return 'false';
  return null;
}

function buildTextAnswerConfig(
  qType: ParsedQuestionType,
  rawAnswerText: string
): { answerConfig?: ParsedQuestionAnswerConfig; hasDetectedAnswer: boolean } {
  const trimmed = rawAnswerText.trim();
  if (qType === 'essay') {
    return {
      answerConfig: trimmed ? { sample_answer: trimmed } : {},
      hasDetectedAnswer: true,
    };
  }
  if (qType === 'fill_blank') {
    if (!trimmed) return { answerConfig: { blanks: [] }, hasDetectedAnswer: false };
    const slotStrings = trimmed
      .split(/\s*\|\s*/)
      .map((s) => s.trim())
      .filter(Boolean);
    const blanks = slotStrings.map((slot) => ({
      answers: slot
        .split(/\s*(?:\/|;;)\s*/)
        .map((v) => v.trim())
        .filter(Boolean),
    }));
    const valid = blanks.length > 0 && blanks.every((b) => b.answers.length > 0);
    return {
      answerConfig: { blanks, case_sensitive: false },
      hasDetectedAnswer: valid,
    };
  }
  if (qType === 'short_answer') {
    if (!trimmed) return { answerConfig: { accepted_answers: [] }, hasDetectedAnswer: false };
    const accepted = trimmed
      .split(/\s*(?:\||\/|;;)\s*/)
      .map((s) => s.trim())
      .filter(Boolean);
    return {
      answerConfig: { accepted_answers: accepted, case_sensitive: false },
      hasDetectedAnswer: accepted.length > 0,
    };
  }
  return { hasDetectedAnswer: false };
}

function countBlankMarkers(content: string): number {
  const bracketMatches = content.match(/\[___+\]/g);
  if (bracketMatches && bracketMatches.length > 0) return bracketMatches.length;
  const underscoreMatches = content.match(/_{3,}/g);
  return underscoreMatches ? underscoreMatches.length : 0;
}

export function normalizeBlankMarkers(content: string): string {
  return content.replace(/\[___+\]|_{3,}/g, '[___]');
}

const DEFAULT_TF_PARTIAL_WEIGHTS: [number, number, number, number] = [0.1, 0.25, 0.5, 1];

interface InternalParserState {
  questionNumber: number | null;
  explicitType: ParsedQuestionType | null;
  sectionInferredType: ParsedQuestionType | null;
  sectionHeader?: string;
  contentLines: string[];
  options: ParsedQuestionOption[];
  explicitAnswerKeys: string[];
  explicitTrueFalseGroupKeys: [boolean, boolean, boolean, boolean] | null;
  explicitAnswerText: string;
  explanationLines: string[];
  topic: string;
}

function finalizeParsedBlock(current: InternalParserState, isStrictWordMode: boolean): ParsedQuestionBlock | null {
  const rawContent = current.contentLines.join('\n').trim();
  const { content: rawStemContent, imageUrl } = extractPrimaryStemImage(rawContent);

  if (!rawStemContent && current.options.length === 0 && current.questionNumber === null) {
    return null;
  }

  let content = rawStemContent;
  let opts = current.options.map((o) => ({
    ...o,
    text: stripLeakedSectionHeaderFromText(o.text),
  })).filter((o) => o.text.length > 0);
  const sectionHeader = current.sectionHeader?.trim() || undefined;
  let qType: ParsedQuestionType | undefined = current.explicitType || current.sectionInferredType || undefined;

  if (!qType) {
    if (current.explicitTrueFalseGroupKeys && opts.length === 4) {
      qType = 'true_false_group';
    } else if (opts.length >= 2) {
      const markedCount = opts.filter((o) => o.isCorrect).length;
      if (current.explicitAnswerKeys.length >= 2 || markedCount >= 2) {
        qType = 'multiple_choice';
      } else if (
        opts.length === 2 &&
        opts.every((o) => isTrueFalseLabel(o.text) !== null)
      ) {
        qType = 'true_false';
      } else {
        qType = 'single_choice';
      }
    } else if (countBlankMarkers(content) > 0) {
      qType = 'fill_blank';
    } else if (current.explicitAnswerText.trim()) {
      const tfGroup = parseTrueFalseGroupAnswerString(current.explicitAnswerText.trim());
      if (tfGroup) {
        qType = 'true_false_group';
      } else {
        const tf = isTrueFalseLabel(current.explicitAnswerText.trim());
        if (tf) {
          qType = 'true_false';
        } else {
          qType = 'short_answer';
        }
      }
    } else if (!isStrictWordMode) {
      return null;
    }
  }

  // Handle true_false_group (1 stem + 4 sub-statements a, b, c, d)
  if (qType === 'true_false_group') {
    const keys: Array<'a' | 'b' | 'c' | 'd'> = ['a', 'b', 'c', 'd'];
    const explicitTuple =
      current.explicitTrueFalseGroupKeys ||
      (current.explicitAnswerText.trim()
        ? parseTrueFalseGroupAnswerString(current.explicitAnswerText.trim())
        : null);

    const anyInlineMarked = opts.some((o) => o.isCorrect);
    const statements: ParsedTrueFalseStatement[] = opts.slice(0, 4).map((o, idx) => {
      const key = keys[idx] || 'd';
      let correct: boolean | undefined;
      if (explicitTuple) {
        correct = explicitTuple[idx];
      } else if (anyInlineMarked) {
        correct = o.isCorrect;
      }
      return {
        key,
        text: o.text,
        ...(typeof correct === 'boolean' ? { correct } : {}),
      };
    });

    if (!isStrictWordMode && (!content || statements.length < 4)) {
      return null;
    }

    const hasDetectedAnswer =
      statements.length === 4 && statements.every((s) => typeof s.correct === 'boolean');

    return {
      questionNumber: current.questionNumber,
      questionType: 'true_false_group',
      ...(sectionHeader ? { sectionHeader } : {}),
      content,
      imageUrl: imageUrl || undefined,
      options: [],
      answerConfig: {
        statements,
        partial_weights: [...DEFAULT_TF_PARTIAL_WEIGHTS],
        ...(sectionHeader ? { section_header: sectionHeader } : {}),
      },
      explanation: current.explanationLines.join('\n').trim(),
      topic: current.topic.trim() || 'Chung',
      hasDetectedAnswer,
    };
  }

  // Handle true_false without explicit options (e.g. from "Loại: Đúng/Sai" + "Đáp án: Đúng")
  if (qType === 'true_false' && opts.length === 0) {
    const tf = isTrueFalseLabel(current.explicitAnswerText.trim());
    opts = [
      { key: 'A', text: 'Đúng', isCorrect: tf === 'true' },
      { key: 'B', text: 'Sai', isCorrect: tf === 'false' },
    ];
  }

  if (qType === 'fill_blank') {
    content = normalizeBlankMarkers(content);
  }

  if (qType === 'fill_blank' || qType === 'short_answer' || qType === 'essay') {
    const rawAns = current.explicitAnswerText.trim();
    const { answerConfig, hasDetectedAnswer } = buildTextAnswerConfig(qType, rawAns);
    return {
      questionNumber: current.questionNumber,
      questionType: qType,
      ...(sectionHeader ? { sectionHeader } : {}),
      content,
      imageUrl: imageUrl || undefined,
      options: [],
      answerConfig: {
        ...(answerConfig || {}),
        ...(sectionHeader ? { section_header: sectionHeader } : {}),
      },
      explanation: current.explanationLines.join('\n').trim(),
      topic: current.topic.trim() || 'Chung',
      hasDetectedAnswer,
    };
  }

  // Option-based types (single_choice, multiple_choice, true_false)
  if (!isStrictWordMode && (!content || opts.length < 2)) {
    return null;
  }

  let hasDetectedAnswer = opts.some((o) => o.isCorrect);

  if (current.explicitAnswerKeys.length > 0 && opts.length > 0) {
    const keySet = new Set(current.explicitAnswerKeys);
    const anyMatched = opts.some((o) => keySet.has(o.key));
    if (anyMatched) {
      opts = opts.map((o) => ({
        ...o,
        isCorrect: keySet.has(o.key),
      }));
      hasDetectedAnswer = true;
      if (keySet.size > 1) {
        qType = 'multiple_choice';
      }
    }
  } else if (qType === 'true_false' && current.explicitAnswerText.trim() && opts.length === 2) {
    const tf = isTrueFalseLabel(current.explicitAnswerText.trim());
    if (tf) {
      opts = opts.map((o) => ({
        ...o,
        isCorrect: isTrueFalseLabel(o.text) === tf,
      }));
      hasDetectedAnswer = opts.some((o) => o.isCorrect);
    }
  }

  if (qType !== 'multiple_choice') {
    const correctOpts = opts.filter((o) => o.isCorrect);
    if (correctOpts.length > 1) {
      const firstCorrect = correctOpts[0];
      opts = opts.map((o) => ({ ...o, isCorrect: o === firstCorrect }));
      hasDetectedAnswer = true;
    } else if (correctOpts.length === 0 && !isStrictWordMode && opts.length > 0) {
      opts[0].isCorrect = true;
      hasDetectedAnswer = false;
    }
  }

  return {
    questionNumber: current.questionNumber,
    questionType: qType || 'single_choice',
    ...(sectionHeader ? { sectionHeader } : {}),
    content,
    imageUrl: imageUrl || undefined,
    options: opts,
    ...(sectionHeader ? { answerConfig: { section_header: sectionHeader } } : {}),
    explanation: current.explanationLines.join('\n').trim(),
    topic: current.topic.trim() || 'Chung',
    hasDetectedAnswer,
  };
}

interface FinalizedEntry {
  block: ParsedQuestionBlock;
  hasExplicitType: boolean;
  isValidQuestion: boolean;
}

function isExplicitNonOptionType(qt: ParsedQuestionType | undefined, hasExplicitType: boolean): boolean {
  if (!hasExplicitType || !qt) return false;
  return (
    qt === 'fill_blank' ||
    qt === 'short_answer' ||
    qt === 'essay' ||
    qt === 'true_false' ||
    qt === 'true_false_group'
  );
}

function postFilterQuestionEntries(entries: FinalizedEntry[]): ParsedQuestionBlock[] {
  if (entries.length === 0) return [];

  // 1. Everything before the first real question (with >= 2 options or explicit non-option type or 4 TF statements) is preamble -> ignore
  const firstRealIdx = entries.findIndex((e) => e.isValidQuestion);
  if (firstRealIdx < 0) return [];

  const sliced = entries.slice(firstRealIdx);
  const result: ParsedQuestionBlock[] = [];
  const leadInTexts: string[] = [];
  let leadInImageUrl = '';

  for (const entry of sliced) {
    if (entry.isValidQuestion) {
      let block = entry.block;
      if (leadInTexts.length > 0) {
        const prefix = leadInTexts.join('\n').trim();
        if (prefix) {
          block = {
            ...block,
            content: block.content ? `${prefix}\n\n${block.content}` : prefix,
            imageUrl: block.imageUrl || leadInImageUrl || undefined,
          };
        }
        leadInTexts.length = 0;
        leadInImageUrl = '';
      }
      result.push(block);
    } else {
      // Optionless block after first real question:
      // Merge into the next question only if it looks like a shared lead-in/passage (and isn't noise/header)
      const content = entry.block.content.trim();
      if (
        content &&
        !isSectionHeaderLine(content) &&
        !isSectionInstructionContinuationLine(content) &&
        !isExamCodeBannerLine(content) &&
        !isHeaderMetadataLine(content) &&
        !isExamFooterNoise(content) &&
        (isSharedLeadInText(content) || entry.block.questionNumber === null)
      ) {
        leadInTexts.push(content);
        if (!leadInImageUrl && entry.block.imageUrl) {
          leadInImageUrl = entry.block.imageUrl;
        }
      }
    }
  }

  return result;
}

function parseQuestionsCore(rawText: string, mode: 'combined' | 'strict_word'): ParsedQuestionBlock[] {
  const isStrictWordMode = mode === 'strict_word';
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  const explicitKeywordCount = lines.filter((l) => /^(?:Câu|Bài|Question)\s*\d+\s*(?:[:.)\-–—]|\s|$)/i.test(l)).length;
  const preferExplicitKeyword = explicitKeywordCount >= 2;
  const hasAnyQuestionStart = lines.some((l) => matchQuestionStart(l, preferExplicitKeyword) !== null);

  const entries: FinalizedEntry[] = [];
  const footerAnswerMap = new Map<number, string[]>();
  const footerTfGroupMap = new Map<number, [boolean, boolean, boolean, boolean]>();
  let inAnswerKeySection = false;
  let pendingLeadInLines: string[] = [];
  let activeSectionHeader: string | undefined;
  let activeSectionType: ParsedQuestionType | null = null;
  let inSectionPreamble = false;

  let current: InternalParserState | null = null;

  const flushCurrent = () => {
    if (!current) return;
    const finalized = finalizeParsedBlock(current, isStrictWordMode);
    if (finalized) {
      const hasExplicitType = current.explicitType !== null || current.sectionInferredType !== null;
      const tfStatementCount = finalized.answerConfig?.statements?.length || 0;
      const isValidQuestion =
        finalized.options.length >= 2 ||
        (finalized.questionType === 'true_false_group' && tfStatementCount >= 2) ||
        isExplicitNonOptionType(finalized.questionType, hasExplicitType);
      entries.push({ block: finalized, hasExplicitType, isValidQuestion });
    }
    current = null;
  };

  let activePart = 1;
  const acceptedSectionParts = new Set<number>();
  let hasQuestionsInActivePart = false;

  const isInMiddleOfQuestionOptions = (lineIdx: number): boolean => {
    if (!current) return false;
    let upcomingOptionFound = false;
    for (let j = lineIdx + 1; j < lines.length; j++) {
      const ahead = lines[j];
      if (matchQuestionStart(ahead, preferExplicitKeyword)) break;
      if (isExamCodeBannerLine(ahead) || isHeaderMetadataLine(ahead) || isExamFooterNoise(ahead)) continue;
      if (splitInlineOptions(ahead, 'A') || matchSingleOptionLine(ahead)) {
        upcomingOptionFound = true;
        break;
      }
      if (/^\s*\(?[a-dA-D]\)\s*\S/.test(ahead)) {
        upcomingOptionFound = true;
        break;
      }
    }
    if (upcomingOptionFound) return true;
    if (current.options.length === 1 && !matchQuestionStart(lines[lineIdx + 1] || '', preferExplicitKeyword)) {
      return true;
    }
    return false;
  };

  for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
    const line = lines[lineIdx];
    if (!isStrictWordMode) {
      if (
        (entries.length > 0 ||
          (current && (current.options.length >= 2 || current.explicitType !== null))) &&
        /^(?:bảng\s*)?(?:đáp\s*án(?:\s*đúng)?|answer\s*key|key)\s*[:=\-]?\s*$/i.test(line)
      ) {
        flushCurrent();
        inAnswerKeySection = true;
        continue;
      }

      // Check footer TF group line like "Câu 1: a-Đ, b-S, c-Đ, d-S" or "1. Đ-S-Đ-S" when inside answer key section
      if (inAnswerKeySection) {
        const tfLineMatch = line.match(/^(?:câu\s*)?(\d+)\s*[:.\-\t\s]+(.+)$/i);
        if (tfLineMatch) {
          const tfVals = parseTrueFalseGroupAnswerString(tfLineMatch[2]);
          if (tfVals) {
            footerTfGroupMap.set(Number(tfLineMatch[1]), tfVals);
            continue;
          }
        }
      }

      const compactPairs = extractCompactAnswerPairs(line);
      if (
        compactPairs.length > 0 &&
        (inAnswerKeySection ||
          compactPairs.length >= 2 ||
          ((entries.length > 0 || (current && current.options.length >= 2)) &&
            !/^(?:Câu|Bài)\s*\d+\s*[:.)\-–—]\s*\S{4,}/i.test(line)))
      ) {
        if (current && current.options.length >= 2 && compactPairs.length === 1 && !inAnswerKeySection) {
          if (current.questionNumber === compactPairs[0].num) {
            current.explicitAnswerKeys = compactPairs[0].keys;
            continue;
          }
        }
        flushCurrent();
        inAnswerKeySection = true;
        for (const p of compactPairs) {
          footerAnswerMap.set(p.num, p.keys);
        }
        continue;
      }

      if (inAnswerKeySection) {
        continue;
      }
    }

    const sectionInfo = detectSectionHeader(line);
    if (sectionInfo.isSectionHeader && sectionInfo.partNumber !== null) {
      const nextPart = sectionInfo.partNumber;
      const isValidOrder =
        nextPart === activePart + 1 ||
        (nextPart === 1 && activePart === 1 && !acceptedSectionParts.has(1) && !hasQuestionsInActivePart);
      if (isValidOrder && !isInMiddleOfQuestionOptions(lineIdx)) {
        flushCurrent();
        pendingLeadInLines = [];
        activePart = nextPart;
        acceptedSectionParts.add(nextPart);
        hasQuestionsInActivePart = false;
        activeSectionHeader = sectionInfo.text;
        activeSectionType = sectionInfo.inferredType || null;
        inSectionPreamble = true;
        continue;
      }
    }

    // Absorb multi-line section instruction lines directly after a section header (before Q starts)
    if (inSectionPreamble) {
      const maybeQStart = matchQuestionStart(line, preferExplicitKeyword);
      if (!maybeQStart && !isSharedLeadInText(line) && !isExamCodeBannerLine(line) && !isHeaderMetadataLine(line) && !isExamFooterNoise(line)) {
        if (isSectionInstructionContinuationLine(line) || !current) {
          activeSectionHeader = activeSectionHeader ? `${activeSectionHeader} ${line}` : line;
          const foldedHdr = foldVietnamese(activeSectionHeader);
          if (!activeSectionType) {
            if (/(?:dung\s*[\/\\-]?\s*sai|true\s*[\/\\-]?\s*false|chon\s+dung\s+hoac\s+sai)/.test(foldedHdr)) {
              activeSectionType = 'true_false_group';
            } else if (/(?:tra\s*loi\s*ngan|short\s*answer)/.test(foldedHdr)) {
              activeSectionType = 'short_answer';
            }
          }
          continue;
        }
      }
      inSectionPreamble = false;
    }

    // Also guard if a section instruction continuation appears mid-document right before next question
    if (
      isSectionInstructionContinuationLine(line) &&
      (!current || current.options.length >= 2 || current.explicitType !== null)
    ) {
      flushCurrent();
      pendingLeadInLines = [];
      if (activeSectionHeader && !activeSectionHeader.includes(line)) {
        activeSectionHeader = `${activeSectionHeader} ${line}`;
      }
      continue;
    }

    const isStructuralNoise =
      isExamCodeBannerLine(line) ||
      isHeaderMetadataLine(line) ||
      isExamFooterNoise(line);

    if (isStructuralNoise) {
      if (current && (current.options.length >= 2 || current.explicitType !== null)) {
        flushCurrent();
      }
      continue;
    }

    if (current && current.options.length >= 2 && isSharedLeadInText(line)) {
      flushCurrent();
      pendingLeadInLines.push(line);
      continue;
    }

    const qStart = matchQuestionStart(line, preferExplicitKeyword);
    if (qStart) {
      flushCurrent();
      inSectionPreamble = false;
      hasQuestionsInActivePart = true;
      const leadInPrefix = entries.some((e) => e.isValidQuestion) ? pendingLeadInLines : [];
      pendingLeadInLines = [];
      current = {
        questionNumber: qStart.questionNumber,
        explicitType: qStart.detectedType,
        sectionInferredType: activeSectionType,
        sectionHeader: activeSectionHeader,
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
        if (entries.some((e) => e.isValidQuestion)) {
          pendingLeadInLines.push(line);
        }
        continue;
      }
      const { detectedType, rest } = extractInlineTypePrefix(line);
      current = {
        questionNumber: null,
        explicitType: detectedType,
        sectionInferredType: activeSectionType,
        sectionHeader: activeSectionHeader,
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

    const typeLineMatch = line.match(/^(?:Loại(?:\s*câu\s*hỏi)?|Dạng(?:\s*câu\s*hỏi)?|Question\s*Type|Type)\s*[:=\-]\s*(.+)$/i);
    if (typeLineMatch) {
      const parsedType = normalizeQuestionTypeTag(typeLineMatch[1]);
      if (parsedType) {
        current.explicitType = parsedType;
        continue;
      }
    }

    const expectedNextKey = String.fromCharCode(65 + current.options.length);
    const inlineOpts = splitInlineOptions(line, expectedNextKey);
    if (inlineOpts) {
      for (const item of inlineOpts) {
        const cleaned = cleanOptionTextAndDetectCorrect(item.text, item.starred);
        current.options.push({
          key: item.key,
          text: cleaned.text,
          isCorrect: cleaned.isCorrect,
        });
      }
      continue;
    }

    const singleOpt = matchSingleOptionLine(line);
    if (singleOpt) {
      const cleaned = cleanOptionTextAndDetectCorrect(singleOpt.text, singleOpt.starred);
      current.options.push({ key: singleOpt.key, text: cleaned.text, isCorrect: cleaned.isCorrect });
      continue;
    }

    const ansFullMatch = line.match(/^(?:Đáp\s*án(?:\s*đúng|\s*mẫu)?|Answer|Key|DA|Chọn|Sample\s*answer)\s*[:=\-]\s*(.+)$/i);
    if (ansFullMatch) {
      const val = ansFullMatch[1].trim();
      const tfGroupVals = parseTrueFalseGroupAnswerString(val);
      if (tfGroupVals) {
        current.explicitTrueFalseGroupKeys = tfGroupVals;
        if (!current.explicitType) {
          current.explicitType = 'true_false_group';
        }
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

    const ansLetterFallback = line.match(/^(?:Đáp\s*án(?:\s*đúng)?|Answer|Key|DA|Chọn)\s*[:=\-]?\s*(?:đáp\s*án\s*)?([A-F](?:\s*[,;/]\s*[A-F])*)\b/i);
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

  const blocks = postFilterQuestionEntries(entries);

  if (!isStrictWordMode && (footerAnswerMap.size > 0 || footerTfGroupMap.size > 0)) {
    blocks.forEach((block, idx) => {
      const lookupNum = block.questionNumber ?? idx + 1;
      if (block.questionType === 'true_false_group' && block.answerConfig?.statements?.length === 4) {
        const tfVals = footerTfGroupMap.get(lookupNum);
        if (tfVals) {
          block.answerConfig.statements = block.answerConfig.statements.map((st, sIdx) => ({
            ...st,
            correct: tfVals[sIdx],
          }));
          block.hasDetectedAnswer = true;
        }
        return;
      }
      const keys = footerAnswerMap.get(lookupNum);
      if (keys && keys.length > 0 && block.options.length > 0) {
        const keySet = new Set(keys);
        if (block.options.some((o) => keySet.has(o.key))) {
          block.options = block.options.map((o) => ({
            ...o,
            isCorrect: keySet.has(o.key),
          }));
          if (keySet.size > 1) {
            block.questionType = 'multiple_choice';
          }
          block.hasDetectedAnswer = true;
        }
      }
    });
  }

  return blocks;
}

export function parseCombinedQuestionsText(rawText: string): ParsedQuestionBlock[] {
  return parseQuestionsCore(rawText, 'combined');
}

/**
 * Parses Word text preserving verbatim question stems, options A..F, formulas, and image markers
 * for Word + Excel merging. Ignores exam preamble before the first real question, skips section
 * headers / exam code lines (while capturing section headers and inferred types), requires >= 2
 * options (or explicit non-option type / true_false_group), and merges shared lead-in passages
 * into the following question.
 */
export function parseWordQuestionStems(rawText: string): ParsedQuestionBlock[] {
  return parseQuestionsCore(rawText, 'strict_word');
}
