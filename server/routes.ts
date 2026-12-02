import crypto from 'crypto';
import ExcelJS from 'exceljs';
import type { NextFunction, Response, IRouter } from 'express';
import fs from 'fs';
import JSZip from 'jszip';
import mammoth from 'mammoth';
import multer from 'multer';
import path from 'path';
import {
  AuthenticatedRequest,
  AuthUser,
  clearSessionCookie,
  requireAuth,
  requireRole,
  sanitizeImageUrl,
  setSessionCookie,
  signToken,
  UserRole,
} from './auth.ts';
import {
  BACKUPS_DIR,
  createSqliteBackupFile,
  DATA_DIR,
  db,
  generateUniqueClassCode,
  getAutoBackupConfig,
  hashPassword,
  listBackupFiles,
  resolveBackupFilePath,
  restoreSqliteFromFile,
  runBackupSnapshot,
  saveAutoBackupConfig,
  seedAcademicData,
  UPLOADS_DIR,
  verifyPassword,
} from './db.ts';
import { extractWordDocumentText, QUESTION_IMAGES_DIR } from './docxReader.ts';
import { notifyAdminsNewTicket, notifyUserAdminReply } from './supportMailer.ts';
import {
  analyzeWordAndExcelWorkbook,
  type AnalyzeWordExcelResult,
  type SheetGrid,
} from '../shared/wordExcelAnalyzer.ts';
import { stripLeakedSectionHeaderFromText } from '../shared/questionParser.ts';
import {
  buildExamResultsWorkbook,
  type ExportAttemptRecord,
  type ExportCanonicalOption,
  type ExportCanonicalQuestion,
  type ExportSnapshotOption,
  type ExportStoredAnswer,
} from './examExportXlsx.ts';

function sanitizeSupportText(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/\r\n/g, '\n')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '')
    .replace(/<iframe\b[^>]*>[\s\S]*?<\/iframe>/gi, '')
    .replace(/<\/?[a-zA-Z][a-zA-Z0-9:-]*(?:\s+[^>]*)?>/g, '')
    .replace(/\b(?:javascript|vbscript):/gi, '')
    .replace(/\bdata\s*:\s*text\/html/gi, '')
    .trim();
}

function sanitizeExamRichText(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  let text = raw
    .replace(/\r\n/g, '\n')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '')
    .replace(/<iframe\b[^>]*>[\s\S]*?<\/iframe>/gi, '')
    .replace(/<object\b[^>]*>[\s\S]*?<\/object>/gi, '')
    .replace(/<embed\b[^>]*>[\s\S]*?<\/embed>/gi, '')
    .replace(/<svg\b[^>]*>[\s\S]*?<\/svg>/gi, '')
    .replace(/\bon[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/\b(?:javascript|vbscript):/gi, '')
    .replace(/\bdata\s*:\s*text\/html/gi, '');

  // Strip HTML tags outside KaTeX delimiters so mathematical "<" / ">" remain intact
  const mathRegex = /\$\$[\s\S]+?\$\$|\\\[[\s\S]+?\\\]|\$[^$\n]+?\$|\\\([^\n]+?\\\)/g;
  let out = '';
  let lastIdx = 0;
  let match: RegExpExecArray | null;
  while ((match = mathRegex.exec(text)) !== null) {
    if (match.index > lastIdx) {
      out += text
        .slice(lastIdx, match.index)
        .replace(/<\/?(?:[a-zA-Z][a-zA-Z0-9:-]*)(?:\s+[^>]*)?>/g, '');
    }
    out += match[0];
    lastIdx = mathRegex.lastIndex;
  }
  if (lastIdx < text.length) {
    out += text
      .slice(lastIdx)
      .replace(/<\/?(?:[a-zA-Z][a-zA-Z0-9:-]*)(?:\s+[^>]*)?>/g, '');
  }
  return out.trim();
}

function parseTargetUserIds(rawJson: unknown): number[] {
  if (typeof rawJson !== 'string' || !rawJson.trim()) return [];
  try {
    const parsed = JSON.parse(rawJson);
    if (!Array.isArray(parsed)) return [];
    return Array.from(new Set(parsed.map((v) => Number(v)).filter((n) => Number.isInteger(n) && n > 0)));
  } catch {
    return [];
  }
}

const rawUploadMaxMb = Number(process.env.UPLOAD_MAX_MB || 15);
const UPLOAD_MAX_MB =
  Number.isFinite(rawUploadMaxMb) && rawUploadMaxMb >= 1 && rawUploadMaxMb <= 100
    ? Math.round(rawUploadMaxMb)
    : 15;
const MAX_WORD_EXCEL_BYTES = UPLOAD_MAX_MB * 1024 * 1024;

async function validateWordOrExcelBinary(
  buffer: Buffer,
  expectedType: 'docx' | 'xlsx'
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!buffer || buffer.length === 0) {
    return {
      ok: false,
      error: expectedType === 'docx' ? 'Tệp Word (.docx) bị rỗng.' : 'Tệp Excel (.xlsx) bị rỗng.',
    };
  }
  if (buffer.length > MAX_WORD_EXCEL_BYTES) {
    return {
      ok: false,
      error: `Tệp ${expectedType === 'docx' ? 'Word' : 'Excel'} vượt quá dung lượng tối đa ${UPLOAD_MAX_MB} MB.`,
    };
  }
  const isLegacyOle2 =
    buffer.length >= 4 &&
    buffer[0] === 0xd0 &&
    buffer[1] === 0xcf &&
    buffer[2] === 0x11 &&
    buffer[3] === 0xe0;
  if (isLegacyOle2) {
    return {
      ok: false,
      error:
        expectedType === 'xlsx'
          ? 'Tệp Excel đang ở định dạng cũ (.xls). Vui lòng mở bằng Excel hoặc Google Sheets và lưu thành "Excel Workbook (.xlsx)" rồi tải lên lại.'
          : 'Tệp Word đang ở định dạng cũ (.doc). Vui lòng lưu lại dưới dạng Word Document (.docx) chuẩn rồi tải lên lại.',
    };
  }
  const isZipSig =
    buffer.length >= 4 &&
    buffer[0] === 0x50 &&
    buffer[1] === 0x4b &&
    (buffer[2] === 0x03 || buffer[2] === 0x05) &&
    (buffer[3] === 0x04 || buffer[3] === 0x06);
  if (!isZipSig) {
    return {
      ok: false,
      error:
        expectedType === 'docx'
          ? 'Tệp tải lên không phải định dạng Word (.docx) hợp lệ.'
          : 'Tệp tải lên không phải định dạng Excel (.xlsx) hợp lệ.',
    };
  }
  try {
    const zip = await JSZip.loadAsync(buffer);
    const hasContentTypes = Boolean(zip.file('[Content_Types].xml'));
    if (expectedType === 'docx') {
      if (!hasContentTypes || !zip.file('word/document.xml')) {
        return {
          ok: false,
          error: 'Tệp không có cấu trúc tài liệu Word (.docx) hợp lệ.',
        };
      }
    } else {
      if (!hasContentTypes || !zip.file('xl/workbook.xml')) {
        return {
          ok: false,
          error: 'Tệp không có cấu trúc bảng tính Excel (.xlsx) hợp lệ.',
        };
      }
    }
    return { ok: true };
  } catch {
    return {
      ok: false,
      error:
        expectedType === 'docx'
          ? 'Không thể đọc cấu trúc tệp Word (.docx). Vui lòng kiểm tra lại tệp.'
          : 'Không thể đọc cấu trúc tệp Excel (.xlsx). Vui lòng kiểm tra lại tệp.',
    };
  }
}

function escapeXmlText(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

async function buildSampleDocxBuffer(): Promise<Buffer> {
  const zip = new JSZip();
  zip.file(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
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
  zip.file(
    'word/_rels/document.xml.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"/>`
  );
  const lines = [
    'ĐỀ THI MẪU ĐA DẠNG CÂU HỎI (CHUẨN NHẬP NHANH)',
    'Câu 1: Cho hàm số $f(x) = x^3$. Giá trị của $f\'(2)$ bằng bao nhiêu?',
    'A. $12$',
    'B. $6$',
    'C. $8$',
    'D. $4$',
    'Câu 2: Trong các hàm số sau, hàm số nào đồng biến trên $\\mathbb{R}$?',
    'A. $y = x^2 + 1$',
    'B. $y = x^3 + x$',
    'C. $y = -2x + 3$',
    'D. $y = \\frac{1}{x}$',
    'Câu 3: [Loại: nhiều đáp án] Những số nào sau đây là số nguyên tố?',
    'A. 2',
    'B. 4',
    'C. 5',
    'D. 9',
    'Câu 4: [Loại: đúng/sai] Phương trình $x^2 + 1 = 0$ có nghiệm thực.',
    'A. Đúng',
    'B. Sai',
    'Câu 5: [Loại: điền khuyết] Thủ đô của Việt Nam là [___] và thành phố lớn nhất ở miền Nam là [___].',
    'Câu 6: [Loại: trả lời ngắn] Tính giá trị biểu thức $\\sqrt{144} + 3$.',
    'Câu 7: [Loại: tự luận] Trình bày ngắn gọn định lý Py-ta-go và nêu một ví dụ minh họa.',
  ];
  const paragraphsXml = lines
    .map(
      (line) =>
        `<w:p><w:r><w:t xml:space="preserve">${escapeXmlText(line)}</w:t></w:r></w:p>`
    )
    .join('');
  zip.file(
    'word/document.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>${paragraphsXml}<w:sectPr/></w:body>
</w:document>`
  );
  return zip.generateAsync({ type: 'nodebuffer' });
}

const uploadAssignIdempotencyCache = new Map<string, { createdAt: number; payload: Record<string, unknown> }>();
const uploadAssignInFlightKeys = new Set<string>();

function pruneUploadAssignIdempotencyCache(nowMs: number): void {
  for (const [k, v] of uploadAssignIdempotencyCache.entries()) {
    if (nowMs - v.createdAt > 120_000) {
      uploadAssignIdempotencyCache.delete(k);
    }
  }
}

const ALLOWED_MATERIAL_EXTS = new Set(['.doc', '.docx', '.xls', '.xlsx', '.pdf', '.csv']);
const ALLOWED_CLASSROOM_FILE_EXTS = new Set([
  '.doc',
  '.docx',
  '.xls',
  '.xlsx',
  '.ppt',
  '.pptx',
  '.pdf',
  '.csv',
  '.txt',
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.zip',
]);
const uploadMiddleware = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_WORD_EXCEL_BYTES },
});

const wordExcelUploadMiddleware = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_WORD_EXCEL_BYTES, files: 2 },
});

const sqliteUploadMiddleware = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 50 * 1024 * 1024 },
});

const MAX_QUESTION_IMAGE_BYTES = 5 * 1024 * 1024;
const imageUploadMiddleware = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_QUESTION_IMAGE_BYTES },
});

function detectImageExtension(buffer: Buffer): '.png' | '.jpg' | '.gif' | '.webp' | '.bmp' | null {
  if (!buffer || buffer.length < 12) return null;
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return '.png';
  }
  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return '.jpg';
  }
  // GIF: GIF87a or GIF89a
  if (
    buffer[0] === 0x47 &&
    buffer[1] === 0x49 &&
    buffer[2] === 0x46 &&
    buffer[3] === 0x38 &&
    (buffer[4] === 0x37 || buffer[4] === 0x39) &&
    buffer[5] === 0x61
  ) {
    return '.gif';
  }
  // WEBP: RIFF....WEBP
  if (
    buffer[0] === 0x52 &&
    buffer[1] === 0x49 &&
    buffer[2] === 0x46 &&
    buffer[3] === 0x46 &&
    buffer[8] === 0x57 &&
    buffer[9] === 0x45 &&
    buffer[10] === 0x42 &&
    buffer[11] === 0x50
  ) {
    return '.webp';
  }
  // BMP: 42 4D
  if (buffer[0] === 0x42 && buffer[1] === 0x4d) {
    return '.bmp';
  }
  return null;
}

function sanitizeHttpUrl(raw: unknown): { ok: true; value: string } | { ok: false } {
  if (raw === null || raw === undefined) return { ok: true, value: '' };
  if (typeof raw !== 'string') return { ok: false };
  const trimmed = raw.trim();
  if (!trimmed) return { ok: true, value: '' };
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return { ok: true, value: parsed.toString() };
    }
    return { ok: false };
  } catch {
    return { ok: false };
  }
}

function saveUploadedBufferToUploads(file: Express.Multer.File, allowedExts: Set<string>): {
  ok: true;
  originalName: string;
  storedName: string;
  ext: string;
  mimeType: string;
  size: number;
} | { ok: false; error: string } {
  const originalName = decodeUploadedFilename(file.originalname);
  const ext = path.extname(originalName).toLowerCase();
  if (!allowedExts.has(ext)) {
    return {
      ok: false,
      error: `Định dạng tệp "${ext || 'không xác định'}" không được hỗ trợ.`,
    };
  }
  if (!fs.existsSync(UPLOADS_DIR)) {
    fs.mkdirSync(UPLOADS_DIR, { recursive: true });
  }
  const storedName = `${crypto.randomUUID()}${ext}`;
  const targetPath = path.resolve(UPLOADS_DIR, storedName);
  if (!targetPath.startsWith(UPLOADS_DIR + path.sep)) {
    return { ok: false, error: 'Đường dẫn lưu tệp không hợp lệ.' };
  }
  fs.writeFileSync(targetPath, file.buffer);
  return {
    ok: true,
    originalName,
    storedName,
    ext,
    mimeType: file.mimetype || 'application/octet-stream',
    size: file.size,
  };
}

function unlinkStoredUpload(storedName: string | null | undefined): void {
  if (!storedName) return;
  const resolvedPath = path.resolve(UPLOADS_DIR, storedName);
  if (resolvedPath.startsWith(UPLOADS_DIR + path.sep) && fs.existsSync(resolvedPath)) {
    try {
      fs.unlinkSync(resolvedPath);
    } catch {
      // ignore unlink error
    }
  }
}

function sendStoredUpload(res: Response, storedName: string, originalName: string, mimeType: string): void {
  const resolvedPath = path.resolve(UPLOADS_DIR, storedName);
  if (!resolvedPath.startsWith(UPLOADS_DIR + path.sep) || !fs.existsSync(resolvedPath)) {
    res.status(404).json({ error: 'Tệp không tồn tại trên máy chủ.' });
    return;
  }
  const safeName = (originalName || 'file').replace(/[\r\n"]/g, '_');
  res.setHeader('Content-Type', mimeType || 'application/octet-stream');
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="${encodeURIComponent(safeName)}"; filename*=UTF-8''${encodeURIComponent(safeName)}`
  );
  res.sendFile(resolvedPath);
}

function handleSingleFileUpload(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  uploadMiddleware.single('file')(req, res, (err: unknown) => {
    if (!err) {
      next();
      return;
    }
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        res.status(413).json({ error: 'Tệp vượt quá dung lượng tối đa 15 MB.' });
        return;
      }
      res.status(400).json({ error: `Lỗi tải tệp lên (${err.code}). Vui lòng kiểm tra lại tệp.` });
      return;
    }
    res.status(400).json({ error: err instanceof Error ? err.message : 'Không thể tiếp nhận tệp tải lên.' });
  });
}

function handleSqliteFileUpload(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  sqliteUploadMiddleware.single('file')(req, res, (err: unknown) => {
    if (!err) {
      next();
      return;
    }
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        res.status(413).json({ error: 'Tệp cơ sở dữ liệu vượt quá dung lượng tối đa 50 MB.' });
        return;
      }
      res.status(400).json({ error: `Lỗi tải tệp lên (${err.code}). Vui lòng kiểm tra lại tệp.` });
      return;
    }
    res.status(400).json({ error: err instanceof Error ? err.message : 'Không thể tiếp nhận tệp SQLite.' });
  });
}

function handleWordExcelPairUpload(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  wordExcelUploadMiddleware.fields([
    { name: 'word_file', maxCount: 1 },
    { name: 'excel_file', maxCount: 1 },
  ])(req, res, (err: unknown) => {
    if (!err) {
      next();
      return;
    }
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        res.status(413).json({ error: `Một trong các tệp vượt quá dung lượng tối đa ${UPLOAD_MAX_MB} MB.` });
        return;
      }
      res.status(400).json({ error: `Lỗi tải tệp lên (${err.code}). Vui lòng kiểm tra lại tệp.` });
      return;
    }
    res.status(400).json({ error: err instanceof Error ? err.message : 'Không thể tiếp nhận tệp tải lên.' });
  });
}

function handleSingleImageUpload(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  imageUploadMiddleware.single('image')(req, res, (err: unknown) => {
    if (!err) {
      next();
      return;
    }
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        res.status(413).json({ error: 'Ảnh vượt quá dung lượng tối đa 5 MB.' });
        return;
      }
      res.status(400).json({ error: `Lỗi tải ảnh lên (${err.code}).` });
      return;
    }
    res.status(400).json({ error: err instanceof Error ? err.message : 'Không thể tiếp nhận ảnh tải lên.' });
  });
}

function decodeUploadedFilename(rawName: string): string {
  if (!rawName) return 'file';
  try {
    if (/[\u0080-\u00ff]/.test(rawName) && !/[\u0100-\uffff]/.test(rawName)) {
      const decoded = Buffer.from(rawName, 'latin1').toString('utf8');
      if (!decoded.includes('\uFFFD')) {
        return decoded;
      }
    }
  } catch {
    // Keep original filename if decoding fails
  }
  return rawName;
}

type QuestionType =
  | 'single_choice'
  | 'multiple_choice'
  | 'true_false'
  | 'true_false_group'
  | 'fill_blank'
  | 'short_answer'
  | 'essay';

const VALID_QUESTION_TYPES: readonly QuestionType[] = [
  'single_choice',
  'multiple_choice',
  'true_false',
  'true_false_group',
  'fill_blank',
  'short_answer',
  'essay',
];

const OPTION_BASED_TYPES = new Set<QuestionType>(['single_choice', 'multiple_choice', 'true_false']);

const DEFAULT_TF_GROUP_WEIGHTS: [number, number, number, number] = [0.1, 0.25, 0.5, 1];

interface TrueFalseStatementItem {
  key: 'a' | 'b' | 'c' | 'd';
  text: string;
  correct?: boolean;
}

interface QuestionAnswerConfig {
  blanks?: Array<{ answers: string[] }>;
  accepted_answers?: string[];
  case_sensitive?: boolean;
  sample_answer?: string;
  blank_count?: number;
  statements?: TrueFalseStatementItem[];
  partial_weights?: [number, number, number, number];
  section_header?: string;
}

function normalizeQuestionType(raw: unknown): QuestionType {
  if (typeof raw === 'string') {
    const trimmed = raw.trim() as QuestionType;
    if ((VALID_QUESTION_TYPES as readonly string[]).includes(trimmed)) {
      return trimmed;
    }
    const lower = trimmed
      .replace(/đ/g, 'd')
      .replace(/Đ/g, 'D')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase();
    if (/true\s*false\s*group|tf\s*group|trac\s*nghiem\s*dung\s*[\/\\-]?\s*sai|dung\s*[\/\\-]?\s*sai\s*(?:nhom|4\s*y)/.test(lower)) {
      return 'true_false_group';
    }
    if (/nhieu\s*dap\s*an|multiple\s*choice|multi\s*choice|nhieu\s*lua\s*chon/.test(lower)) return 'multiple_choice';
    if (/dung\s*[\/\\-]?\s*sai|true\s*[\/\\-]?\s*false|\btf\b/.test(lower)) return 'true_false';
    if (/dien\s*khuyet|dien\s*cho\s*trong|fill\s*in?\s*the?\s*blank|fill\s*blank/.test(lower)) return 'fill_blank';
    if (/tra\s*loi\s*ngan|short\s*answer/.test(lower)) return 'short_answer';
    if (/tu\s*luan|essay/.test(lower)) return 'essay';
  }
  return 'single_choice';
}

function normalizePartialWeights(raw: unknown): [number, number, number, number] {
  if (!Array.isArray(raw) || raw.length !== 4) {
    return [...DEFAULT_TF_GROUP_WEIGHTS];
  }
  const nums = raw.map((v) => {
    const n = Number(v);
    if (!Number.isFinite(n)) return 0;
    const clamped = Math.max(0, Math.min(1, n));
    return Math.round(clamped * 10000) / 10000;
  });
  return [nums[0], nums[1], nums[2], nums[3]];
}

function parseAnswerConfig(raw: unknown): QuestionAnswerConfig {
  let obj: Record<string, unknown> | null = null;
  if (typeof raw === 'string') {
    if (!raw.trim()) return {};
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        obj = parsed as Record<string, unknown>;
      }
    } catch {
      return {};
    }
  } else if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    obj = raw as Record<string, unknown>;
  }
  if (!obj) return {};

  const out: QuestionAnswerConfig = {};
  if (Array.isArray(obj.blanks)) {
    const cleanBlanks = obj.blanks
      .slice(0, 30)
      .map((slot) => {
        const rawAnswers =
          slot && typeof slot === 'object' && Array.isArray((slot as { answers?: unknown }).answers)
            ? ((slot as { answers: unknown[] }).answers)
            : typeof slot === 'string'
              ? slot.split('|').map((s) => s.trim())
              : [];
        const answers = Array.from(
          new Set(
            rawAnswers
              .filter((v): v is string => typeof v === 'string')
              .map((v) => v.trim().slice(0, 500))
              .filter(Boolean)
          )
        );
        return { answers };
      });
    if (cleanBlanks.length > 0) out.blanks = cleanBlanks;
  }

  if (Array.isArray(obj.accepted_answers)) {
    const accepted = Array.from(
      new Set(
        obj.accepted_answers
          .filter((v): v is string => typeof v === 'string')
          .map((v) => v.trim().slice(0, 500))
          .filter(Boolean)
      )
    ).slice(0, 50);
    if (accepted.length > 0) out.accepted_answers = accepted;
  }

  if (obj.case_sensitive !== undefined) {
    out.case_sensitive = Boolean(obj.case_sensitive);
  }

  if (typeof obj.sample_answer === 'string' && obj.sample_answer.trim()) {
    out.sample_answer = sanitizeExamRichText(obj.sample_answer).slice(0, 10000);
  }

  if (typeof obj.blank_count === 'number' && Number.isInteger(obj.blank_count) && obj.blank_count > 0) {
    out.blank_count = obj.blank_count;
  }

  if (Array.isArray(obj.statements)) {
    const statementKeys: Array<'a' | 'b' | 'c' | 'd'> = ['a', 'b', 'c', 'd'];
    const cleanStatements: TrueFalseStatementItem[] = obj.statements.slice(0, 4).map((st, idx) => {
      const sObj = (st && typeof st === 'object' ? st : {}) as {
        key?: unknown;
        text?: unknown;
        correct?: unknown;
      };
      const rawKey = typeof sObj.key === 'string' ? sObj.key.trim().toLowerCase() : '';
      const key = (statementKeys.includes(rawKey as 'a' | 'b' | 'c' | 'd')
        ? rawKey
        : statementKeys[idx] || 'd') as 'a' | 'b' | 'c' | 'd';
      const text = stripLeakedSectionHeaderFromText(sanitizeExamRichText(sObj.text)).slice(0, 5000);
      const item: TrueFalseStatementItem = { key, text };
      if (typeof sObj.correct === 'boolean') {
        item.correct = sObj.correct;
      }
      return item;
    });
    if (cleanStatements.length > 0) out.statements = cleanStatements;
  }

  if (Array.isArray(obj.partial_weights) && obj.partial_weights.length === 4) {
    out.partial_weights = normalizePartialWeights(obj.partial_weights);
  }

  if (typeof obj.section_header === 'string' && obj.section_header.trim()) {
    out.section_header = sanitizeExamRichText(obj.section_header).slice(0, 800);
  }

  return out;
}

function sanitizeAnswerConfigForStudent(
  qType: QuestionType,
  config: QuestionAnswerConfig
): QuestionAnswerConfig {
  const sectionPart = config.section_header ? { section_header: config.section_header } : {};
  if (qType === 'fill_blank') {
    return {
      blank_count: Math.max(1, config.blanks?.length || config.blank_count || 1),
      case_sensitive: Boolean(config.case_sensitive),
      ...sectionPart,
    };
  }
  if (qType === 'short_answer') {
    return {
      case_sensitive: Boolean(config.case_sensitive),
      ...sectionPart,
    };
  }
  if (qType === 'true_false_group') {
    return {
      statements: (config.statements || []).slice(0, 4).map((s) => ({
        key: s.key,
        text: s.text,
      })),
      partial_weights: config.partial_weights || [...DEFAULT_TF_GROUP_WEIGHTS],
      ...sectionPart,
    };
  }
  return sectionPart;
}

function normalizeBlankPromptMarkers(text: string): string {
  return text.replace(/\[\s*_+\s*\]/g, '[___]').replace(/_{3,}/g, '[___]');
}

function countBlankMarkers(text: string): number {
  const matches = normalizeBlankPromptMarkers(text).match(/\[___\]/g);
  return matches ? matches.length : 0;
}

function validateAndNormalizeQuestionPayload(
  raw: Record<string, unknown>,
  opts?: {
    defaultTopic?: string;
    defaultDifficulty?: 'easy' | 'medium' | 'hard';
    fallbackSubjectId?: number | null;
  }
):
  | {
      ok: true;
      data: {
        subjectId?: number;
        topic: string;
        content: string;
        imageUrl: string;
        explanation: string;
        difficulty: 'easy' | 'medium' | 'hard';
        questionType: QuestionType;
        answerConfig: QuestionAnswerConfig;
        options: Array<{ content: string; is_correct: boolean }>;
      };
    }
  | { ok: false; error: string } {
  const rawSub = raw.subject_id !== undefined ? Number(raw.subject_id) : opts?.fallbackSubjectId ?? 0;
  const subjectId = Number.isInteger(rawSub) && rawSub > 0 ? rawSub : 0;

  const questionType = normalizeQuestionType(raw.question_type ?? raw.questionType ?? raw.type);
  const topic = sanitizeExamRichText(raw.topic) || opts?.defaultTopic || 'Chung';
  let content = sanitizeExamRichText(raw.content);
  if (questionType === 'fill_blank') {
    content = normalizeBlankPromptMarkers(content);
  }
  if (!content) {
    return { ok: false, error: 'Nội dung câu hỏi là bắt buộc.' };
  }

  const rawImg = raw.image_url ?? raw.imageUrl;
  const imageUrl = sanitizeImageUrl(rawImg);
  if (typeof rawImg === 'string' && rawImg.trim() && !imageUrl) {
    return { ok: false, error: 'Đường dẫn ảnh minh họa không hợp lệ.' };
  }

  const explanation = sanitizeExamRichText(raw.explanation);
  const rawDiff = typeof raw.difficulty === 'string' ? raw.difficulty.trim() : '';
  const difficulty: 'easy' | 'medium' | 'hard' =
    rawDiff === 'easy' || rawDiff === 'medium' || rawDiff === 'hard'
      ? rawDiff
      : opts?.defaultDifficulty || 'medium';

  const rawOpts = Array.isArray(raw.options) ? raw.options : [];
  const cleanOptions = rawOpts
    .map((o: unknown) => {
      const obj = (o && typeof o === 'object' ? o : {}) as {
        content?: unknown;
        text?: unknown;
        is_correct?: unknown;
        isCorrect?: unknown;
      };
      const rawText = sanitizeExamRichText(typeof obj.content === 'string' ? obj.content : obj.text);
      const text = stripLeakedSectionHeaderFromText(rawText) || rawText;
      return {
        content: text,
        is_correct: Boolean(obj.is_correct ?? obj.isCorrect),
      };
    })
    .filter((o) => o.content.length > 0);

  const rawCfg = parseAnswerConfig(raw.answer_config ?? raw.answerConfig);
  const sectionHeaderPart = rawCfg.section_header ? { section_header: rawCfg.section_header } : {};

  if (questionType === 'single_choice') {
    if (cleanOptions.length < 2 || cleanOptions.filter((o) => o.is_correct).length !== 1) {
      return { ok: false, error: 'Câu trắc nghiệm 1 đáp án cần ít nhất 2 phương án và chính xác 1 đáp án đúng.' };
    }
    return {
      ok: true,
      data: {
        subjectId,
        topic,
        content,
        imageUrl,
        explanation,
        difficulty,
        questionType,
        answerConfig: { ...sectionHeaderPart },
        options: cleanOptions,
      },
    };
  }

  if (questionType === 'multiple_choice') {
    if (cleanOptions.length < 2 || cleanOptions.filter((o) => o.is_correct).length < 1) {
      return { ok: false, error: 'Câu hỏi nhiều đáp án đúng cần ít nhất 2 phương án và ít nhất 1 đáp án đúng.' };
    }
    return {
      ok: true,
      data: {
        subjectId,
        topic,
        content,
        imageUrl,
        explanation,
        difficulty,
        questionType,
        answerConfig: { ...sectionHeaderPart },
        options: cleanOptions,
      },
    };
  }

  if (questionType === 'true_false') {
    if (cleanOptions.length < 2 || cleanOptions.filter((o) => o.is_correct).length !== 1) {
      return { ok: false, error: 'Câu hỏi Đúng/Sai cần ít nhất 2 phương án (Đúng/Sai) và chính xác 1 đáp án đúng.' };
    }
    return {
      ok: true,
      data: {
        subjectId,
        topic,
        content,
        imageUrl,
        explanation,
        difficulty,
        questionType,
        answerConfig: { ...sectionHeaderPart },
        options: cleanOptions,
      },
    };
  }

  if (questionType === 'true_false_group') {
    const statementKeys: Array<'a' | 'b' | 'c' | 'd'> = ['a', 'b', 'c', 'd'];
    const rawStatements = rawCfg.statements || [];
    if (rawStatements.length !== 4) {
      return { ok: false, error: 'Câu Trắc nghiệm Đúng/Sai cần chính xác 4 ý (a, b, c, d).' };
    }
    const normalizedStatements: TrueFalseStatementItem[] = [];
    for (let i = 0; i < 4; i++) {
      const st = rawStatements[i];
      const text = stripLeakedSectionHeaderFromText(sanitizeExamRichText(st?.text));
      if (!text) {
        return { ok: false, error: `Ý ${statementKeys[i]}) của câu Đúng/Sai không được để trống.` };
      }
      if (typeof st?.correct !== 'boolean') {
        return { ok: false, error: `Ý ${statementKeys[i]}) cần được chọn đáp án Đúng hoặc Sai.` };
      }
      normalizedStatements.push({
        key: statementKeys[i],
        text,
        correct: st.correct,
      });
    }
    return {
      ok: true,
      data: {
        subjectId,
        topic,
        content,
        imageUrl,
        explanation,
        difficulty,
        questionType: 'true_false_group',
        answerConfig: {
          statements: normalizedStatements,
          partial_weights: rawCfg.partial_weights || [...DEFAULT_TF_GROUP_WEIGHTS],
          ...sectionHeaderPart,
        },
        options: [],
      },
    };
  }

  if (questionType === 'fill_blank') {
    const blanks = (rawCfg.blanks || []).filter((b) => b.answers.length > 0);
    if (blanks.length === 0) {
      return { ok: false, error: 'Câu điền khuyết cần ít nhất 1 ô trống và đáp án chấp nhận tương ứng.' };
    }
    const markerCount = countBlankMarkers(content);
    if (markerCount > 0 && markerCount !== blanks.length) {
      return {
        ok: false,
        error: `Nội dung có ${markerCount} vị trí [___] nhưng cấu hình lại có ${blanks.length} ô trống đáp án.`,
      };
    }
    return {
      ok: true,
      data: {
        subjectId,
        topic,
        content,
        imageUrl,
        explanation,
        difficulty,
        questionType,
        answerConfig: {
          blanks,
          case_sensitive: Boolean(rawCfg.case_sensitive),
          ...sectionHeaderPart,
        },
        options: [],
      },
    };
  }

  if (questionType === 'short_answer') {
    const accepted = rawCfg.accepted_answers || [];
    if (accepted.length === 0) {
      return { ok: false, error: 'Câu trả lời ngắn cần ít nhất 1 đáp án được chấp nhận.' };
    }
    return {
      ok: true,
      data: {
        subjectId,
        topic,
        content,
        imageUrl,
        explanation,
        difficulty,
        questionType,
        answerConfig: {
          accepted_answers: accepted,
          case_sensitive: Boolean(rawCfg.case_sensitive),
          ...sectionHeaderPart,
        },
        options: [],
      },
    };
  }

  // essay
  const sampleAnswer = rawCfg.sample_answer || '';
  return {
    ok: true,
    data: {
      subjectId,
      topic,
      content,
      imageUrl,
      explanation,
      difficulty,
      questionType: 'essay',
      answerConfig: {
        ...(sampleAnswer ? { sample_answer: sampleAnswer } : {}),
        ...sectionHeaderPart,
      },
      options: [],
    },
  };
}

function normalizeTextForGrading(val: string, caseSensitive: boolean): string {
  const s = val.normalize('NFC').trim().replace(/\s+/g, ' ');
  return caseSensitive ? s : s.toLowerCase();
}

function parseSelectedOptionIdsJson(rawJson: unknown, legacyOptionId: number | null): number[] {
  let ids: number[] = [];
  if (typeof rawJson === 'string' && rawJson.trim()) {
    try {
      const parsed = JSON.parse(rawJson);
      if (Array.isArray(parsed)) {
        ids = parsed.map(Number).filter((n) => Number.isInteger(n) && n > 0);
      }
    } catch {
      ids = [];
    }
  }
  if (ids.length === 0 && legacyOptionId !== null && legacyOptionId !== undefined && Number.isInteger(legacyOptionId)) {
    ids = [legacyOptionId];
  }
  return Array.from(new Set(ids));
}

function parseFillBlankAnswerValues(rawText: string): string[] {
  if (!rawText) return [];
  const trimmed = rawText.trim();
  if (trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) {
        return parsed.map((v) => (typeof v === 'string' ? v : String(v ?? '')));
      }
    } catch {
      // fall through
    }
  }
  if (rawText.includes('|||')) {
    return rawText.split('|||');
  }
  return [rawText];
}

interface StoredAnswerRow {
  question_id: number;
  option_id: number | null;
  selected_option_ids_json?: string | null;
  answer_text?: string | null;
  manual_score?: number | null;
  time_spent_sec?: number | null;
}

function parseTrueFalseGroupAnswersJson(rawText: string): Array<boolean | null> {
  if (!rawText) return [null, null, null, null];
  try {
    const parsed = JSON.parse(rawText);
    if (Array.isArray(parsed)) {
      return [0, 1, 2, 3].map((i) => (typeof parsed[i] === 'boolean' ? parsed[i] : null));
    }
  } catch {
    // fallback
  }
  return [null, null, null, null];
}

function evaluateQuestionAnswer(
  qType: QuestionType,
  options: SnapshotOptionItem[],
  answerConfig: QuestionAnswerConfig,
  points: number,
  ansRow: StoredAnswerRow | undefined
): {
  answered: boolean;
  isCorrect: boolean | null;
  earnedPoints: number;
  needsManualGrading: boolean;
  selectedOptionId: number | null;
  selectedOptionIds: number[];
  answerText: string;
  trueFalseAnswers?: Array<boolean | null>;
  manualScore: number | null;
} {
  const selectedOptionId = ansRow?.option_id ?? null;
  const selectedOptionIds = parseSelectedOptionIdsJson(ansRow?.selected_option_ids_json, selectedOptionId);
  const answerText = typeof ansRow?.answer_text === 'string' ? ansRow.answer_text : '';
  const manualScore =
    ansRow?.manual_score !== null && ansRow?.manual_score !== undefined && Number.isFinite(Number(ansRow.manual_score))
      ? Number(ansRow.manual_score)
      : null;

  if (qType === 'single_choice' || qType === 'true_false') {
    const answered = selectedOptionId !== null && selectedOptionId !== undefined;
    const pickedOpt = answered ? options.find((o) => o.id === selectedOptionId) : undefined;
    const isCorrect = Boolean(pickedOpt && Number(pickedOpt.is_correct) === 1);
    return {
      answered,
      isCorrect,
      earnedPoints: isCorrect ? points : 0,
      needsManualGrading: false,
      selectedOptionId,
      selectedOptionIds: answered ? [selectedOptionId!] : [],
      answerText: '',
      manualScore: null,
    };
  }

  if (qType === 'multiple_choice') {
    const validSet = new Set(options.map((o) => o.id));
    const filteredIds = options.length > 0 ? selectedOptionIds.filter((id) => validSet.has(id)) : selectedOptionIds;
    const answered = filteredIds.length > 0;
    const correctIds = options.filter((o) => Number(o.is_correct) === 1).map((o) => o.id);
    const isCorrect =
      answered &&
      correctIds.length > 0 &&
      filteredIds.length === correctIds.length &&
      correctIds.every((id) => filteredIds.includes(id));
    return {
      answered,
      isCorrect,
      earnedPoints: isCorrect ? points : 0,
      needsManualGrading: false,
      selectedOptionId: null,
      selectedOptionIds: filteredIds,
      answerText: '',
      manualScore: null,
    };
  }

  if (qType === 'true_false_group') {
    const tfAnswers = parseTrueFalseGroupAnswersJson(answerText);
    const answered = tfAnswers.some((v) => typeof v === 'boolean');
    const statements = Array.isArray(answerConfig.statements) ? answerConfig.statements : [];
    const weights =
      Array.isArray(answerConfig.partial_weights) && answerConfig.partial_weights.length === 4
        ? answerConfig.partial_weights
        : DEFAULT_TF_GROUP_WEIGHTS;

    let correctSubCount = 0;
    for (let i = 0; i < 4; i++) {
      const stu = tfAnswers[i];
      const expected = statements[i]?.correct;
      if (typeof stu === 'boolean' && typeof expected === 'boolean' && stu === expected) {
        correctSubCount++;
      }
    }

    const ratio = correctSubCount >= 1 && correctSubCount <= 4 ? weights[correctSubCount - 1] : 0;
    const earnedPoints = Math.round(points * ratio * 100) / 100;
    const isCorrect = statements.length === 4 && correctSubCount === 4;

    return {
      answered,
      isCorrect,
      earnedPoints,
      needsManualGrading: false,
      selectedOptionId: null,
      selectedOptionIds: [],
      answerText,
      trueFalseAnswers: tfAnswers,
      manualScore: null,
    };
  }

  if (qType === 'fill_blank') {
    const slots = parseFillBlankAnswerValues(answerText);
    const answered = slots.some((s) => s.trim().length > 0);
    const blanksCfg = Array.isArray(answerConfig.blanks) ? answerConfig.blanks : [];
    const caseSens = Boolean(answerConfig.case_sensitive);
    const isCorrect =
      answered &&
      blanksCfg.length > 0 &&
      blanksCfg.every((cfgSlot, idx) => {
        const userNorm = normalizeTextForGrading(slots[idx] || '', caseSens);
        if (!userNorm) return false;
        return (cfgSlot.answers || []).some((acc) => normalizeTextForGrading(acc, caseSens) === userNorm);
      });
    return {
      answered,
      isCorrect,
      earnedPoints: isCorrect ? points : 0,
      needsManualGrading: false,
      selectedOptionId: null,
      selectedOptionIds: [],
      answerText,
      manualScore: null,
    };
  }

  if (qType === 'short_answer') {
    const answered = answerText.trim().length > 0;
    const caseSens = Boolean(answerConfig.case_sensitive);
    const accepted = Array.isArray(answerConfig.accepted_answers) ? answerConfig.accepted_answers : [];
    const userNorm = normalizeTextForGrading(answerText, caseSens);
    const isCorrect = answered && accepted.some((acc) => normalizeTextForGrading(acc, caseSens) === userNorm);
    return {
      answered,
      isCorrect,
      earnedPoints: isCorrect ? points : 0,
      needsManualGrading: false,
      selectedOptionId: null,
      selectedOptionIds: [],
      answerText,
      manualScore: null,
    };
  }

  // essay
  const answered = answerText.trim().length > 0;
  if (manualScore !== null) {
    const clamped = Math.round(Math.min(points, Math.max(0, manualScore)) * 100) / 100;
    return {
      answered,
      isCorrect: points > 0 ? clamped >= points * 0.5 && clamped > 0 : clamped > 0,
      earnedPoints: clamped,
      needsManualGrading: false,
      selectedOptionId: null,
      selectedOptionIds: [],
      answerText,
      manualScore: clamped,
    };
  }

  return {
    answered,
    isCorrect: answered ? null : false,
    earnedPoints: 0,
    needsManualGrading: answered,
    selectedOptionId: null,
    selectedOptionIds: [],
    answerText,
    manualScore: null,
  };
}

interface StoredOrderItem {
  questionId: number;
  optionIds: number[];
}

interface SnapshotOptionItem {
  id: number;
  content: string;
  is_correct: number;
}

interface SnapshotQuestionItem {
  questionId: number;
  topic: string;
  content: string;
  image_url: string;
  explanation: string;
  difficulty: string;
  question_type?: QuestionType;
  answer_config?: QuestionAnswerConfig;
  points: number;
  options: SnapshotOptionItem[];
}

function parseSnapshotQuestions(rawJson: unknown): SnapshotQuestionItem[] {
  if (typeof rawJson !== 'string' || !rawJson.trim()) return [];
  try {
    const parsed = JSON.parse(rawJson);
    if (!Array.isArray(parsed)) return [];
    return parsed.map((item: SnapshotQuestionItem) => ({
      ...item,
      question_type: normalizeQuestionType(item.question_type),
      answer_config: parseAnswerConfig(item.answer_config),
    }));
  } catch {
    return [];
  }
}

function parseOptionalIsoDate(raw: unknown): { ok: true; value: string } | { ok: false } {
  if (raw === null || raw === undefined) return { ok: true, value: '' };
  if (typeof raw !== 'string') return { ok: false };
  const trimmed = raw.trim();
  if (!trimmed) return { ok: true, value: '' };
  const ts = Date.parse(trimmed);
  if (!Number.isFinite(ts)) return { ok: false };
  return { ok: true, value: new Date(ts).toISOString() };
}

type ExamReviewMode = 'never' | 'after_submit' | 'after_close';

function parseReviewMode(rawMode: unknown, fallbackAllowReview?: unknown): ExamReviewMode {
  if (rawMode === 'never' || rawMode === 'after_submit' || rawMode === 'after_close') {
    return rawMode;
  }
  if (fallbackAllowReview !== undefined) {
    return Number(fallbackAllowReview) === 0 || fallbackAllowReview === false ? 'never' : 'after_submit';
  }
  return 'after_submit';
}

type ExamScoreMode = 'highest' | 'latest' | 'average';

function parseScoreMode(rawMode: unknown): ExamScoreMode {
  if (rawMode === 'latest' || rawMode === 'average' || rawMode === 'highest') {
    return rawMode;
  }
  return 'highest';
}

interface AnnotatableAttemptRow {
  id: number;
  exam_id: number;
  status: string;
  score: number | null;
  max_score: number;
  final_score_10?: number | null;
  started_at?: string;
  submitted_at?: string | null;
  score_hidden?: boolean;
}

function getComparableScore10(a: AnnotatableAttemptRow): number {
  if (a.final_score_10 !== null && a.final_score_10 !== undefined && Number.isFinite(Number(a.final_score_10))) {
    return Math.round(Number(a.final_score_10) * 100) / 100;
  }
  const maxS = Number(a.max_score || 0);
  if (maxS > 0 && a.score !== null && a.score !== undefined && Number.isFinite(Number(a.score))) {
    return Math.round(((Number(a.score) / maxS) * 10) * 100) / 100;
  }
  return 0;
}

function computeOfficialSummaryForExamAttempts(
  attempts: AnnotatableAttemptRow[],
  scoreMode: ExamScoreMode,
  hideScore: boolean
): {
  officialAttemptId: number | null;
  officialScore10: number | null;
  includedAttemptIds: Set<number>;
} {
  const completed = attempts.filter((a) => a.status !== 'in_progress');
  const includedAttemptIds = new Set<number>();
  if (completed.length === 0) {
    return { officialAttemptId: null, officialScore10: null, includedAttemptIds };
  }

  // Chronological oldest -> newest
  const chronological = [...completed].sort((a, b) => {
    const aMs = a.submitted_at ? Date.parse(a.submitted_at) : a.started_at ? Date.parse(a.started_at) : 0;
    const bMs = b.submitted_at ? Date.parse(b.submitted_at) : b.started_at ? Date.parse(b.started_at) : 0;
    const safeA = Number.isFinite(aMs) ? aMs : 0;
    const safeB = Number.isFinite(bMs) ? bMs : 0;
    if (safeA !== safeB) return safeA - safeB;
    return Number(a.id) - Number(b.id);
  });

  if (hideScore) {
    // Do not leak hidden score magnitudes or ranking; only latest/average participation is score-neutral
    if (scoreMode === 'latest') {
      const latest = chronological[chronological.length - 1];
      return { officialAttemptId: Number(latest.id), officialScore10: null, includedAttemptIds };
    }
    if (scoreMode === 'average') {
      for (const a of chronological) includedAttemptIds.add(Number(a.id));
    }
    return { officialAttemptId: null, officialScore10: null, includedAttemptIds };
  }

  if (scoreMode === 'latest') {
    const latest = chronological[chronological.length - 1];
    return {
      officialAttemptId: Number(latest.id),
      officialScore10: getComparableScore10(latest),
      includedAttemptIds,
    };
  }

  if (scoreMode === 'average') {
    let sum = 0;
    for (const a of chronological) {
      includedAttemptIds.add(Number(a.id));
      sum += getComparableScore10(a);
    }
    return {
      officialAttemptId: null,
      officialScore10: Math.round((sum / chronological.length) * 100) / 100,
      includedAttemptIds,
    };
  }

  // scoreMode === 'highest'
  let best = chronological[0];
  let bestScore = getComparableScore10(best);
  for (let i = 1; i < chronological.length; i++) {
    const cand = chronological[i];
    const candScore = getComparableScore10(cand);
    if (candScore >= bestScore) {
      bestScore = candScore;
      best = cand;
    }
  }
  return {
    officialAttemptId: Number(best.id),
    officialScore10: bestScore,
    includedAttemptIds,
  };
}

function parsePassScore(raw: unknown): { ok: true; value: number | null } | { ok: false } {
  if (raw === null || raw === undefined || raw === '') return { ok: true, value: null };
  const num = Number(raw);
  if (!Number.isFinite(num) || num < 0 || num > 10) {
    return { ok: false };
  }
  return { ok: true, value: Math.round(num * 100) / 100 };
}

function validateExamDateWindow(startIso: string, endIso: string, durationMin: number): string | null {
  if (!startIso || !endIso) return null;
  const startMs = Date.parse(startIso);
  const endMs = Date.parse(endIso);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) {
    return 'Định dạng thời gian mở/đóng đề thi không hợp lệ.';
  }
  if (endMs <= startMs) {
    return 'Thời gian đóng đề phải sau thời gian mở đề.';
  }
  if (endMs - startMs < durationMin * 60 * 1000) {
    return 'Khoảng thời gian mở đề phải lớn hơn hoặc bằng thời gian làm bài.';
  }
  return null;
}

function sanitizeExamForClient<T extends Record<string, unknown>>(exam: T): Omit<T, 'password_hash'> & {
  has_password: boolean;
  review_mode: ExamReviewMode;
  score_mode: ExamScoreMode;
  allow_review: number;
  pass_score: number | null;
  is_public: number;
} {
  const { password_hash: rawHash, ...rest } = exam;
  const hasPassword = typeof rawHash === 'string' && rawHash.trim().length > 0;
  const reviewMode = parseReviewMode(rest.review_mode, rest.allow_review);
  const scoreMode = parseScoreMode(rest.score_mode);
  const allowReview = reviewMode === 'never' ? 0 : 1;
  const passScore =
    rest.pass_score !== null && rest.pass_score !== undefined && rest.pass_score !== ''
      ? Number(rest.pass_score)
      : null;
  const isPublic = Number(rest.is_public ?? 0) === 1 ? 1 : 0;
  return {
    ...rest,
    has_password: hasPassword,
    review_mode: reviewMode,
    score_mode: scoreMode,
    allow_review: allowReview,
    pass_score: passScore,
    is_public: isPublic,
  };
}

const VIOLATION_EVENT_TYPES = [
  'fullscreen_exit',
  'tab_switch',
  'window_blur',
  'copy_attempt',
  'paste_attempt',
  'context_menu',
] as const;

type ViolationEventType = (typeof VIOLATION_EVENT_TYPES)[number];
type ViolationWeights = Record<ViolationEventType, number>;

const DEFAULT_VIOLATION_WEIGHTS: ViolationWeights = {
  fullscreen_exit: 1,
  tab_switch: 1,
  window_blur: 1,
  copy_attempt: 1,
  paste_attempt: 1,
  context_menu: 1,
};

const FOCUS_VIOLATION_TYPES = ['fullscreen_exit', 'tab_switch', 'window_blur'] as const;

const ALL_BEHAVIOR_EVENT_TYPES = [...VIOLATION_EVENT_TYPES, 'offline', 'online'] as const;

const VIOLATION_SQL_LIST =
  "'fullscreen_exit', 'tab_switch', 'window_blur', 'copy_attempt', 'paste_attempt', 'context_menu'";

function getClientIp(req: { ip?: string; headers?: Record<string, string | string[] | undefined>; socket?: { remoteAddress?: string } }): string {
  const xff = req.headers?.['x-forwarded-for'];
  const raw = typeof xff === 'string' ? xff.split(',')[0].trim() : req.ip || req.socket?.remoteAddress || '127.0.0.1';
  return raw.slice(0, 64);
}

function logActivity(params: {
  actorId?: number | null;
  actorUsername?: string;
  actorName?: string;
  actorRole?: string;
  category: 'auth' | 'users' | 'subjects' | 'settings' | 'backup' | 'support' | 'attempts' | 'system';
  action: string;
  targetType?: string;
  targetId?: string | number | null;
  targetLabel?: string;
  details?: string;
  ipAddress?: string;
}): void {
  try {
    db.prepare(
      `INSERT INTO activity_logs
       (actor_id, actor_username, actor_name, actor_role, category, action, target_type, target_id, target_label, details, ip_address, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      params.actorId ?? null,
      (params.actorUsername || '').slice(0, 64),
      (params.actorName || '').slice(0, 120),
      (params.actorRole || '').slice(0, 32),
      params.category,
      params.action.slice(0, 120),
      (params.targetType || '').slice(0, 64),
      params.targetId !== null && params.targetId !== undefined ? String(params.targetId).slice(0, 64) : '',
      (params.targetLabel || '').slice(0, 200),
      (params.details || '').slice(0, 500),
      (params.ipAddress || '').slice(0, 64),
      new Date().toISOString()
    );
  } catch {
    // Non-critical audit logging should never break primary flows
  }
}

function sanitizeNotificationLink(rawLink: string): string {
  const trimmed = String(rawLink || '').trim();
  if (!trimmed.startsWith('/') || trimmed.startsWith('//') || /[\u0000-\u001F\u007F]/.test(trimmed)) {
    return '/';
  }
  return trimmed.slice(0, 300);
}

function formatExamScheduleWindowVi(openAt: string, closeAt: string): string {
  const fmt = (iso: string): string => {
    try {
      const d = new Date(iso);
      if (Number.isNaN(d.getTime())) return iso;
      return d.toLocaleString('vi-VN', {
        hour: '2-digit',
        minute: '2-digit',
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
      });
    } catch {
      return iso;
    }
  };
  if (openAt && closeAt) return `Mở ${fmt(openAt)} · Đóng ${fmt(closeAt)}`;
  if (openAt) return `Mở từ ${fmt(openAt)}`;
  if (closeAt) return `Hạn đóng ${fmt(closeAt)}`;
  return 'Mở tự do ngay lập tức';
}

function getClassNotificationStudentIds(classId: number, targetUserIds?: number[]): number[] {
  if (!Number.isInteger(classId) || classId <= 0) return [];
  const rows = db
    .prepare(
      `SELECT cm.user_id
       FROM class_members cm
       JOIN users u ON u.id = cm.user_id
       WHERE cm.class_id = ?
         AND COALESCE(cm.status, 'approved') = 'approved'
         AND u.role = 'student'
         AND COALESCE(u.status, 'active') = 'active'`
    )
    .all(classId) as Array<{ user_id: number }>;

  const allStudentIds = rows.map((r) => Number(r.user_id)).filter((id) => Number.isInteger(id) && id > 0);
  if (targetUserIds && targetUserIds.length > 0) {
    const allowedSet = new Set(targetUserIds);
    return allStudentIds.filter((id) => allowedSet.has(id));
  }
  return allStudentIds;
}

function isExamWindowOpen(openAt: string, closeAt: string, nowMs = Date.now()): boolean {
  const openMs = openAt ? Date.parse(openAt) : NaN;
  const closeMs = closeAt ? Date.parse(closeAt) : NaN;
  if (Number.isFinite(openMs) && nowMs < openMs) return false;
  if (Number.isFinite(closeMs) && nowMs > closeMs) return false;
  return true;
}

function getActiveAdminIds(): number[] {
  const rows = db.prepare("SELECT id FROM users WHERE role = 'admin' AND status = 'active'").all() as Array<{ id: number }>;
  return rows.map((r) => Number(r.id)).filter((id) => Number.isInteger(id) && id > 0);
}

interface NotificationMetadata {
  examId?: number;
  examTitle?: string;
  classId?: number;
  className?: string;
  classNames?: string[];
  openAt?: string;
  closeAt?: string;
  durationMin?: number;
  questionCount?: number;
}

function parseNotificationMetadata(raw: unknown): NotificationMetadata {
  if (typeof raw !== 'string' || !raw.trim()) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as NotificationMetadata) : {};
  } catch {
    return {};
  }
}

const notificationSubscribers = new Map<number, Set<Response>>();

function emitNotificationsUpdateToUsers(userIds: number[]): void {
  if (!userIds || userIds.length === 0) return;
  const uniqueIds = Array.from(new Set(userIds.filter((id) => Number.isInteger(id) && id > 0)));
  if (uniqueIds.length === 0) return;
  const payload = `event: notifications\ndata: ${JSON.stringify({ type: 'refresh', ts: Date.now() })}\n\n`;
  for (const uid of uniqueIds) {
    const subs = notificationSubscribers.get(uid);
    if (!subs || subs.size === 0) continue;
    for (const res of Array.from(subs)) {
      try {
        if (res.writableEnded || res.destroyed) {
          subs.delete(res);
          continue;
        }
        res.write(payload);
      } catch {
        subs.delete(res);
      }
    }
    if (subs.size === 0) {
      notificationSubscribers.delete(uid);
    }
  }
}

function cleanupClassMemberExamNotifications(classId: number, userId: number): void {
  try {
    if (!Number.isInteger(classId) || classId <= 0 || !Number.isInteger(userId) || userId <= 0) return;
    db.prepare(
      "DELETE FROM notifications WHERE user_id = ? AND class_id = ? AND type IN ('exam_assigned', 'exam_schedule')"
    ).run(userId, classId);
    emitNotificationsUpdateToUsers([userId]);
  } catch {
    // Non-critical cleanup should never break primary mutations
  }
}

function createNotificationsForUsers(
  userIds: number[],
  payload: {
    type: string;
    title: string;
    body: string;
    link: string;
    examId?: number | null;
    classId?: number | null;
    metadata?: NotificationMetadata | null;
  }
): void {
  try {
    const uniqueIds = Array.from(new Set(userIds.filter((id) => Number.isInteger(id) && id > 0)));
    if (uniqueIds.length === 0) return;
    const type = String(payload.type || 'info').trim().slice(0, 64) || 'info';
    const title = String(payload.title || '').trim().slice(0, 200);
    if (!title) return;
    const body = String(payload.body || '').trim().slice(0, 400);
    const link = sanitizeNotificationLink(payload.link);
    const examId = payload.examId && Number.isInteger(payload.examId) && payload.examId > 0 ? payload.examId : null;
    const classId = payload.classId && Number.isInteger(payload.classId) && payload.classId > 0 ? payload.classId : null;
    const metadataJson = JSON.stringify(payload.metadata && typeof payload.metadata === 'object' ? payload.metadata : {});
    const createdAt = new Date().toISOString();

    const insertStmt = db.prepare(
      `INSERT INTO notifications (user_id, type, title, body, link, exam_id, class_id, metadata_json, is_read, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`
    );
    db.transaction(() => {
      for (const uid of uniqueIds) {
        insertStmt.run(uid, type, title, body, link, examId, classId, metadataJson, createdAt);
      }
    })();
    emitNotificationsUpdateToUsers(uniqueIds);
  } catch {
    // Non-critical notifications should never break primary mutations
  }
}

function ensureExamNoticeClassPost(params: {
  classId: number;
  authorId: number;
  examId: number;
  title: string;
  questionCount?: number;
  durationMin: number;
  closeAt?: string;
  targetUserIds?: number[];
}): void {
  try {
    const exists = db
      .prepare("SELECT id FROM class_posts WHERE class_id = ? AND post_type = 'exam_notice' AND ref_id = ? LIMIT 1")
      .get(params.classId, params.examId);
    if (exists) return;

    const deadlineHint = params.closeAt
      ? ` Hạn đóng đề: ${new Date(params.closeAt).toLocaleString('vi-VN')}.`
      : '';
    const targetHint =
      params.targetUserIds && params.targetUserIds.length > 0
        ? ` (Giao riêng cho ${params.targetUserIds.length} thành viên).`
        : '';
    const countLabel =
      params.questionCount && params.questionCount > 0 ? `${params.questionCount} câu, thời lượng: ` : 'Thời lượng: ';
    const noticeText = `Đã giao bài thi mới: "${params.title}" (${countLabel}${params.durationMin} phút).${targetHint}${deadlineHint}`;

    db.prepare(
      `INSERT INTO class_posts (class_id, author_id, post_type, content, ref_id)
       VALUES (?, ?, 'exam_notice', ?, ?)`
    ).run(params.classId, params.authorId, noticeText, params.examId);
  } catch {
    // Non-critical class post creation should never break primary mutations
  }
}

function notifyStudentsExamAssigned(params: {
  examId: number;
  title: string;
  durationMin: number;
  questionCount?: number;
  openAt?: string;
  closeAt?: string;
  authorId: number;
  assignments: Array<{
    classId: number;
    className: string;
    openAt?: string;
    closeAt?: string;
    targetUserIds?: number[];
  }>;
  skipClassPost?: boolean;
}): number {
  let createdCount = 0;
  try {
    if (!params.assignments || params.assignments.length === 0) return 0;

    const pendingInserts: Array<{
      studentId: number;
      classId: number;
      className: string;
      openAt: string;
      closeAt: string;
    }> = [];

    for (const item of params.assignments) {
      if (!Number.isInteger(item.classId) || item.classId <= 0) continue;
      if (!params.skipClassPost) {
        ensureExamNoticeClassPost({
          classId: item.classId,
          authorId: params.authorId,
          examId: params.examId,
          title: params.title,
          questionCount: params.questionCount,
          durationMin: params.durationMin,
          closeAt: item.closeAt || params.closeAt || '',
          targetUserIds: item.targetUserIds,
        });
      }

      const studentIds = getClassNotificationStudentIds(item.classId, item.targetUserIds);
      const effectiveOpen = item.openAt || params.openAt || '';
      const effectiveClose = item.closeAt || params.closeAt || '';
      for (const sid of studentIds) {
        if (!pendingInserts.some((p) => p.studentId === sid && p.classId === item.classId)) {
          pendingInserts.push({
            studentId: sid,
            classId: item.classId,
            className: item.className,
            openAt: effectiveOpen,
            closeAt: effectiveClose,
          });
        }
      }
    }

    if (pendingInserts.length === 0) return 0;

    const existingStmt = db.prepare(
      "SELECT id FROM notifications WHERE user_id = ? AND exam_id = ? AND type = 'exam_assigned' AND (class_id = ? OR class_id IS NULL) LIMIT 1"
    );
    const insertStmt = db.prepare(
      `INSERT INTO notifications (user_id, type, title, body, link, exam_id, class_id, metadata_json, is_read, created_at)
       VALUES (?, 'exam_assigned', ?, ?, ?, ?, ?, ?, 0, ?)`
    );
    const createdAt = new Date().toISOString();
    const title = `Bài thi mới: ${params.title}`.slice(0, 200);
    const questionPart =
      params.questionCount && params.questionCount > 0 ? `${params.questionCount} câu · ` : '';

    const notifiedUserIds: number[] = [];
    db.transaction(() => {
      for (const entry of pendingInserts) {
        if (existingStmt.get(entry.studentId, params.examId, entry.classId)) continue;

        const link = sanitizeNotificationLink(`/de-thi/${params.examId}`);
        const body = `Lớp ${entry.className} · ${questionPart}${params.durationMin} phút · ${formatExamScheduleWindowVi(
          entry.openAt,
          entry.closeAt
        )}`.slice(0, 400);
        const metadata: NotificationMetadata = {
          examId: params.examId,
          examTitle: params.title,
          classId: entry.classId,
          className: entry.className,
          classNames: [entry.className],
          openAt: entry.openAt,
          closeAt: entry.closeAt,
          durationMin: params.durationMin,
          ...(params.questionCount ? { questionCount: params.questionCount } : {}),
        };

        insertStmt.run(
          entry.studentId,
          title,
          body,
          link,
          params.examId,
          entry.classId,
          JSON.stringify(metadata),
          createdAt
        );
        createdCount++;
        notifiedUserIds.push(entry.studentId);
      }
    })();
    if (notifiedUserIds.length > 0) {
      emitNotificationsUpdateToUsers(notifiedUserIds);
    }
  } catch {
    // Non-critical notifications should never break primary mutations
  }
  return createdCount;
}

function notifyStudentOpenExamsInClass(classId: number, targetStudentIds?: number[]): number {
  let createdCount = 0;
  try {
    if (!Number.isInteger(classId) || classId <= 0) return 0;
    const classroom = db
      .prepare('SELECT id, name, teacher_id, is_archived FROM classes WHERE id = ?')
      .get(classId) as
      | { id: number; name: string; teacher_id: number; is_archived: number }
      | undefined;
    if (!classroom || Number(classroom.is_archived ?? 0) === 1) return 0;

    const assignedExams = db
      .prepare(
        `SELECT e.id as exam_id, e.title, e.duration_min, e.start_at, e.end_at, e.created_by,
                ec.open_at, ec.close_at, ec.target_user_ids_json,
                (SELECT COUNT(*) FROM exam_questions eq WHERE eq.exam_id = e.id) as question_count
         FROM exam_classes ec
         JOIN exams e ON e.id = ec.exam_id
         WHERE ec.class_id = ? AND e.is_published = 1
         ORDER BY ec.assigned_at ASC, e.id ASC`
      )
      .all(classId) as Array<{
      exam_id: number;
      title: string;
      duration_min: number;
      start_at: string;
      end_at: string;
      created_by: number;
      open_at: string;
      close_at: string;
      target_user_ids_json: string;
      question_count: number;
    }>;

    if (assignedExams.length === 0) return 0;
    const nowMs = Date.now();
    const filterStudentIds = targetStudentIds
      ? Array.from(new Set(targetStudentIds.filter((id) => Number.isInteger(id) && id > 0)))
      : null;

    for (const row of assignedExams) {
      const effectiveOpen = String(row.open_at || row.start_at || '');
      const effectiveClose = String(row.close_at || row.end_at || '');
      if (!isExamWindowOpen(effectiveOpen, effectiveClose, nowMs)) continue;

      const ecTargets = parseTargetUserIds(row.target_user_ids_json);
      let finalTargetIds: number[] | undefined = ecTargets.length > 0 ? ecTargets : undefined;
      if (filterStudentIds) {
        if (filterStudentIds.length === 0) continue;
        finalTargetIds =
          ecTargets.length > 0
            ? filterStudentIds.filter((id) => ecTargets.includes(id))
            : filterStudentIds;
        if (finalTargetIds.length === 0) continue;
      }

      createdCount += notifyStudentsExamAssigned({
        examId: Number(row.exam_id),
        title: String(row.title),
        durationMin: Number(row.duration_min || 30),
        questionCount: Number(row.question_count || 0),
        openAt: effectiveOpen,
        closeAt: effectiveClose,
        authorId: Number(row.created_by || classroom.teacher_id || 1),
        assignments: [
          {
            classId,
            className: classroom.name,
            openAt: effectiveOpen,
            closeAt: effectiveClose,
            targetUserIds: finalTargetIds,
          },
        ],
        skipClassPost: true,
      });
    }
  } catch {
    // Non-critical notifications should never break primary mutations
  }
  return createdCount;
}

export function backfillOpenExamNotifications(onlyUserId?: number): number {
  let createdCount = 0;
  try {
    const nowMs = Date.now();
    const rows = db
      .prepare(
        `SELECT ec.exam_id, ec.class_id, ec.open_at, ec.close_at, ec.target_user_ids_json,
                e.title, e.duration_min, e.start_at, e.end_at, e.created_by, c.name as class_name,
                (SELECT COUNT(*) FROM exam_questions eq WHERE eq.exam_id = e.id) as question_count
         FROM exam_classes ec
         JOIN exams e ON e.id = ec.exam_id
         JOIN classes c ON c.id = ec.class_id
         WHERE e.is_published = 1 AND COALESCE(c.is_archived, 0) = 0
         ORDER BY ec.exam_id ASC, ec.class_id ASC`
      )
      .all() as Array<{
      exam_id: number;
      class_id: number;
      open_at: string;
      close_at: string;
      target_user_ids_json: string;
      title: string;
      duration_min: number;
      start_at: string;
      end_at: string;
      created_by: number;
      class_name: string;
      question_count: number;
    }>;

    for (const row of rows) {
      const effectiveOpen = String(row.open_at || row.start_at || '');
      const effectiveClose = String(row.close_at || row.end_at || '');
      if (!isExamWindowOpen(effectiveOpen, effectiveClose, nowMs)) continue;

      const ecTargets = parseTargetUserIds(row.target_user_ids_json);
      let finalTargetIds: number[] | undefined = ecTargets.length > 0 ? ecTargets : undefined;
      if (onlyUserId !== undefined) {
        if (!Number.isInteger(onlyUserId) || onlyUserId <= 0) continue;
        if (ecTargets.length > 0 && !ecTargets.includes(onlyUserId)) continue;
        finalTargetIds = [onlyUserId];
      }

      createdCount += notifyStudentsExamAssigned({
        examId: Number(row.exam_id),
        title: String(row.title),
        durationMin: Number(row.duration_min || 30),
        questionCount: Number(row.question_count || 0),
        openAt: effectiveOpen,
        closeAt: effectiveClose,
        authorId: Number(row.created_by || 1),
        assignments: [
          {
            classId: Number(row.class_id),
            className: String(row.class_name || ''),
            openAt: effectiveOpen,
            closeAt: effectiveClose,
            targetUserIds: finalTargetIds,
          },
        ],
        skipClassPost: true,
      });
    }
  } catch {
    // Non-critical backfill should never break startup or reads
  }
  return createdCount;
}

function syncExistingExamAssignedNotifications(params: {
  examId: number;
  title: string;
  durationMin: number;
  questionCount?: number;
  classId?: number;
  openAt?: string;
  closeAt?: string;
}): void {
  try {
    if (!Number.isInteger(params.examId) || params.examId <= 0) return;
    const rows = params.classId
      ? (db
          .prepare(
            "SELECT id, user_id, metadata_json FROM notifications WHERE exam_id = ? AND class_id = ? AND type = 'exam_assigned'"
          )
          .all(params.examId, params.classId) as Array<{ id: number; user_id: number; metadata_json: string }>)
      : (db
          .prepare(
            "SELECT id, user_id, metadata_json FROM notifications WHERE exam_id = ? AND type = 'exam_assigned'"
          )
          .all(params.examId) as Array<{ id: number; user_id: number; metadata_json: string }>);

    if (rows.length === 0) return;

    const updStmt = db.prepare(
      'UPDATE notifications SET title = ?, body = ?, link = ?, metadata_json = ? WHERE id = ?'
    );
    const nextTitle = `Bài thi mới: ${params.title}`.slice(0, 200);
    const nextLink = sanitizeNotificationLink(`/de-thi/${params.examId}`);
    const touchedUsers: number[] = [];

    db.transaction(() => {
      for (const row of rows) {
        const meta = parseNotificationMetadata(row.metadata_json);
        const classDisplay =
          (Array.isArray(meta.classNames) && meta.classNames.length > 0
            ? meta.classNames.join(', ')
            : meta.className) || '';
        const effOpen = params.openAt !== undefined ? params.openAt : String(meta.openAt || '');
        const effClose = params.closeAt !== undefined ? params.closeAt : String(meta.closeAt || '');
        const qCount = params.questionCount ?? meta.questionCount;
        const questionPart = qCount && qCount > 0 ? `${qCount} câu · ` : '';
        const classPrefix = classDisplay ? `Lớp ${classDisplay} · ` : '';
        const nextBody = `${classPrefix}${questionPart}${params.durationMin} phút · ${formatExamScheduleWindowVi(
          effOpen,
          effClose
        )}`.slice(0, 400);
        const nextMeta: NotificationMetadata = {
          ...meta,
          examId: params.examId,
          examTitle: params.title,
          openAt: effOpen,
          closeAt: effClose,
          durationMin: params.durationMin,
          ...(qCount ? { questionCount: qCount } : {}),
        };
        updStmt.run(nextTitle, nextBody, nextLink, JSON.stringify(nextMeta), row.id);
        touchedUsers.push(row.user_id);
      }
    })();
    if (touchedUsers.length > 0) {
      emitNotificationsUpdateToUsers(touchedUsers);
    }
  } catch {
    // Non-critical metadata sync should never break primary mutations
  }
}

function cleanupExamNotifications(params: { examId: number; classId?: number; userIds?: number[] }): void {
  try {
    if (!Number.isInteger(params.examId) || params.examId <= 0) return;

    if (params.userIds && params.userIds.length > 0) {
      const uniqueUids = Array.from(new Set(params.userIds.filter((id) => Number.isInteger(id) && id > 0)));
      if (uniqueUids.length === 0) return;
      const delStmt = params.classId
        ? db.prepare(
            "DELETE FROM notifications WHERE exam_id = ? AND class_id = ? AND user_id = ? AND type IN ('exam_assigned', 'exam_schedule')"
          )
        : db.prepare(
            "DELETE FROM notifications WHERE exam_id = ? AND user_id = ? AND type IN ('exam_assigned', 'exam_schedule')"
          );
      db.transaction(() => {
        for (const uid of uniqueUids) {
          if (params.classId) {
            delStmt.run(params.examId, params.classId, uid);
          } else {
            delStmt.run(params.examId, uid);
          }
        }
      })();
      emitNotificationsUpdateToUsers(uniqueUids);
      return;
    }

    if (params.classId && Number.isInteger(params.classId) && params.classId > 0) {
      let affectedUserIds: number[] = [];
      db.transaction(() => {
        db.prepare("DELETE FROM class_posts WHERE class_id = ? AND post_type = 'exam_notice' AND ref_id = ?").run(
          params.classId,
          params.examId
        );

        const affectedRows = db
          .prepare(
            "SELECT id, user_id, type, title, body, metadata_json FROM notifications WHERE exam_id = ? AND class_id = ? AND type IN ('exam_assigned', 'exam_schedule')"
          )
          .all(params.examId, params.classId) as Array<{
          id: number;
          user_id: number;
          type: string;
          title: string;
          body: string;
          metadata_json: string;
        }>;

        if (affectedRows.length === 0) return;
        affectedUserIds = affectedRows.map((r) => r.user_id);

        const remainingClasses = db
          .prepare(
            `SELECT ec.class_id, ec.open_at, ec.close_at, ec.target_user_ids_json, c.name as class_name
             FROM exam_classes ec
             JOIN classes c ON c.id = ec.class_id
             WHERE ec.exam_id = ? AND ec.class_id != ? AND COALESCE(c.is_archived, 0) = 0`
          )
          .all(params.examId, params.classId) as Array<{
          class_id: number;
          open_at: string;
          close_at: string;
          target_user_ids_json: string;
          class_name: string;
        }>;

        const examMeta = db
          .prepare('SELECT duration_min, start_at, end_at FROM exams WHERE id = ?')
          .get(params.examId) as { duration_min: number; start_at: string; end_at: string } | undefined;

        const delNotifStmt = db.prepare('DELETE FROM notifications WHERE id = ?');
        const checkDupStmt = db.prepare(
          'SELECT id FROM notifications WHERE user_id = ? AND exam_id = ? AND class_id = ? AND type = ? AND id != ? LIMIT 1'
        );
        const updNotifStmt = db.prepare(
          'UPDATE notifications SET class_id = ?, link = ?, metadata_json = ?, body = ? WHERE id = ?'
        );
        const memberStmt = db.prepare(
          "SELECT 1 FROM class_members WHERE class_id = ? AND user_id = ? AND status = 'approved' LIMIT 1"
        );

        for (const row of affectedRows) {
          const matching = remainingClasses.filter((rc) => {
            if (!memberStmt.get(rc.class_id, row.user_id)) return false;
            const targets = parseTargetUserIds(rc.target_user_ids_json);
            return targets.length === 0 || targets.includes(row.user_id);
          });

          if (matching.length === 0) {
            delNotifStmt.run(row.id);
          } else {
            const primary = matching[0];
            if (checkDupStmt.get(row.user_id, params.examId, primary.class_id, row.type, row.id)) {
              delNotifStmt.run(row.id);
              continue;
            }
            const classNames = matching.map((m) => m.class_name);
            const classDisplay = classNames.join(', ');
            const meta = parseNotificationMetadata(row.metadata_json);
            const openAt = primary.open_at || meta.openAt || String(examMeta?.start_at || '');
            const closeAt = primary.close_at || meta.closeAt || String(examMeta?.end_at || '');
            const nextMeta: NotificationMetadata = {
              ...meta,
              classId: primary.class_id,
              className: classDisplay,
              classNames,
              openAt,
              closeAt,
            };
            const duration = meta.durationMin || Number(examMeta?.duration_min || 30);
            const nextBody =
              row.type === 'exam_schedule'
                ? `Lớp ${classDisplay} · ${formatExamScheduleWindowVi(openAt, closeAt)}`
                : `Lớp ${classDisplay} · ${duration} phút · ${formatExamScheduleWindowVi(openAt, closeAt)}`;
            updNotifStmt.run(
              primary.class_id,
              sanitizeNotificationLink(`/de-thi/${params.examId}`),
              JSON.stringify(nextMeta),
              nextBody.slice(0, 400),
              row.id
            );
          }
        }
      })();
      if (affectedUserIds.length > 0) {
        emitNotificationsUpdateToUsers(affectedUserIds);
      }
      return;
    }

    const existingUsers = db
      .prepare(
        "SELECT DISTINCT user_id FROM notifications WHERE exam_id = ? AND type IN ('exam_assigned', 'exam_schedule')"
      )
      .all(params.examId) as Array<{ user_id: number }>;

    db.transaction(() => {
      db.prepare("DELETE FROM notifications WHERE exam_id = ? AND type IN ('exam_assigned', 'exam_schedule')").run(
        params.examId
      );
      db.prepare("DELETE FROM class_posts WHERE post_type = 'exam_notice' AND ref_id = ?").run(params.examId);
    })();
    if (existingUsers.length > 0) {
      emitNotificationsUpdateToUsers(existingUsers.map((r) => r.user_id));
    }
  } catch {
    // Non-critical cleanup should never break primary mutations
  }
}

function getVisibleNotificationsForUser(user: AuthUser, limit = 25): {
  notifications: Array<{
    id: number;
    user_id: number;
    type: string;
    title: string;
    body: string;
    link: string;
    exam_id: number | null;
    class_id: number | null;
    metadata: NotificationMetadata;
    is_read: number;
    created_at: string;
  }>;
  unreadCount: number;
} {
  const rows = db
    .prepare(
      `SELECT n.id, n.user_id, n.type, n.title, n.body, n.link, n.exam_id, n.class_id, n.metadata_json, n.is_read, n.created_at,
              e.is_published as exam_is_published, e.is_public as exam_is_public
       FROM notifications n
       LEFT JOIN exams e ON e.id = n.exam_id
       WHERE n.user_id = ?
       ORDER BY n.created_at DESC, n.id DESC
       LIMIT 200`
    )
    .all(user.id) as Array<{
    id: number;
    user_id: number;
    type: string;
    title: string;
    body: string;
    link: string;
    exam_id: number | null;
    class_id: number | null;
    metadata_json: string;
    is_read: number;
    created_at: string;
    exam_is_published: number | null;
    exam_is_public: number | null;
  }>;

  let myClassIds: Set<number> | null = null;
  const examClassesCache = new Map<
    number,
    Array<{ class_id: number; target_user_ids_json: string }>
  >();

  const getMyClasses = (): Set<number> => {
    if (myClassIds) return myClassIds;
    const memberRows = db
      .prepare(
        `SELECT cm.class_id
         FROM class_members cm
         JOIN classes c ON c.id = cm.class_id
         WHERE cm.user_id = ? AND COALESCE(cm.status, 'approved') = 'approved' AND COALESCE(c.is_archived, 0) = 0`
      )
      .all(user.id) as Array<{ class_id: number }>;
    myClassIds = new Set(memberRows.map((r) => Number(r.class_id)));
    return myClassIds;
  };

  const getExamClassesFor = (examId: number) => {
    if (!examClassesCache.has(examId)) {
      const ecRows = db
        .prepare(
          `SELECT ec.class_id, ec.target_user_ids_json
           FROM exam_classes ec
           JOIN classes c ON c.id = ec.class_id
           WHERE ec.exam_id = ? AND COALESCE(c.is_archived, 0) = 0`
        )
        .all(examId) as Array<{ class_id: number; target_user_ids_json: string }>;
      examClassesCache.set(examId, ecRows);
    }
    return examClassesCache.get(examId)!;
  };

  const visible = rows.filter((row) => {
    if (user.role !== 'student') return true;
    const isExamNotif = row.type === 'exam_assigned' || row.type === 'exam_schedule';
    if (!isExamNotif) return true;

    const meta = parseNotificationMetadata(row.metadata_json);
    const examId = row.exam_id || meta.examId || null;
    if (!examId) return true;

    if (row.exam_is_published !== 1) return false;
    if (row.exam_is_public === 1) return true;

    const enrolledSet = getMyClasses();
    const ecRows = getExamClassesFor(examId);
    const matchingClasses = ecRows.filter((ec) => {
      if (!enrolledSet.has(Number(ec.class_id))) return false;
      const targets = parseTargetUserIds(ec.target_user_ids_json);
      return targets.length === 0 || targets.includes(user.id);
    });
    if (matchingClasses.length === 0) return false;
    if (row.class_id && !matchingClasses.some((ec) => Number(ec.class_id) === Number(row.class_id))) {
      return false;
    }
    return true;
  });

  const unreadCount = visible.filter((r) => r.is_read === 0).length;
  const sliced = visible.slice(0, Math.max(1, Math.min(100, limit))).map((row) => ({
    id: row.id,
    user_id: row.user_id,
    type: row.type,
    title: row.title,
    body: row.body,
    link: row.link,
    exam_id: row.exam_id ?? null,
    class_id: row.class_id ?? null,
    metadata: parseNotificationMetadata(row.metadata_json),
    is_read: row.is_read,
    created_at: row.created_at,
  }));

  return { notifications: sliced, unreadCount };
}

function shuffleArray<T>(items: T[]): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function csvSafeCell(value: unknown): string {
  const raw = String(value ?? '');
  const trimmed = raw.replace(/\r?\n/g, ' ');
  const neutralized = /^[=+\-@\t\r]/.test(trimmed) ? `'${trimmed}` : trimmed;
  return `"${neutralized.replace(/"/g, '""')}"`;
}

function parseCsvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let current = '';
  let inQuotes = false;
  const cleanText = text.replace(/^\uFEFF/, '');

  for (let i = 0; i < cleanText.length; i++) {
    const ch = cleanText[i];
    const next = cleanText[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        current += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        current += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(current.trim());
      current = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && next === '\n') i++;
      row.push(current.trim());
      if (row.some((cell) => cell.length > 0)) {
        rows.push(row);
      }
      row = [];
      current = '';
    } else {
      current += ch;
    }
  }
  row.push(current.trim());
  if (row.some((cell) => cell.length > 0)) {
    rows.push(row);
  }
  return rows;
}

function extractExcelCellValue(val: ExcelJS.CellValue): string {
  if (val === null || val === undefined) return '';
  if (typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean') {
    return String(val);
  }
  if (val instanceof Date) {
    return val.toISOString();
  }
  if (typeof val === 'object') {
    if ('richText' in val && Array.isArray(val.richText)) {
      return val.richText.map((part) => part.text ?? '').join('');
    }
    if ('result' in val && val.result !== undefined && val.result !== null) {
      return extractExcelCellValue(val.result as ExcelJS.CellValue);
    }
    if ('text' in val && typeof val.text === 'string') {
      return val.text;
    }
    if ('error' in val && typeof val.error === 'string') {
      return val.error;
    }
  }
  return '';
}

function extractExcelCellText(cell: ExcelJS.Cell): string {
  if (cell.isMerged && cell.master && cell.master.address !== cell.address) {
    return '';
  }
  const fromValue = extractExcelCellValue(cell.value);
  if (fromValue !== '') return fromValue.trim();
  try {
    return (cell.text || '').trim();
  } catch {
    return '';
  }
}

type ResourceType = 'exam' | 'class' | 'material';
type ResourcePermission = 'owner' | 'edit' | 'view';

function getResourcePermission(
  user: { id: number; role: UserRole },
  resourceType: ResourceType,
  resourceId: number,
  ownerId: number
): ResourcePermission | null {
  if (user.role === 'admin') return 'owner';
  if (user.role !== 'teacher') return null;
  if (ownerId === user.id) return 'owner';
  const row = db
    .prepare(
      'SELECT permission FROM resource_shares WHERE resource_type = ? AND resource_id = ? AND target_user_id = ?'
    )
    .get(resourceType, resourceId, user.id) as { permission: 'view' | 'edit' } | undefined;
  return row ? row.permission : null;
}

function canViewResource(perm: ResourcePermission | null): boolean {
  return perm !== null;
}

function canEditResource(perm: ResourcePermission | null): boolean {
  return perm === 'owner' || perm === 'edit';
}

function canOwnOrAdminResource(perm: ResourcePermission | null): boolean {
  return perm === 'owner';
}

function getResourceOwnerId(resourceType: ResourceType, resourceId: number): number | null {
  if (resourceType === 'exam') {
    const row = db.prepare('SELECT created_by FROM exams WHERE id = ?').get(resourceId) as
      | { created_by: number }
      | undefined;
    return row ? row.created_by : null;
  }
  if (resourceType === 'class') {
    const row = db.prepare('SELECT teacher_id FROM classes WHERE id = ?').get(resourceId) as
      | { teacher_id: number }
      | undefined;
    return row ? row.teacher_id : null;
  }
  const row = db.prepare('SELECT uploaded_by FROM materials WHERE id = ?').get(resourceId) as
    | { uploaded_by: number }
    | undefined;
  return row ? row.uploaded_by : null;
}

function getResourceShareCountMap(resourceType: ResourceType): Map<number, number> {
  const rows = db
    .prepare('SELECT resource_id, COUNT(*) as cnt FROM resource_shares WHERE resource_type = ? GROUP BY resource_id')
    .all(resourceType) as Array<{ resource_id: number; cnt: number }>;
  return new Map(rows.map((r) => [r.resource_id, r.cnt]));
}

function getResourceShareCount(resourceType: ResourceType, resourceId: number): number {
  const row = db
    .prepare('SELECT COUNT(*) as cnt FROM resource_shares WHERE resource_type = ? AND resource_id = ?')
    .get(resourceType, resourceId) as { cnt: number };
  return row.cnt;
}

function cleanupResourceShares(resourceType: ResourceType, resourceId: number): void {
  db.prepare('DELETE FROM resource_shares WHERE resource_type = ? AND resource_id = ?').run(resourceType, resourceId);
  db.prepare('DELETE FROM share_activity_logs WHERE resource_type = ? AND resource_id = ?').run(resourceType, resourceId);
}


function normalizeViolationWeights(raw: unknown): ViolationWeights {
  const weights: ViolationWeights = { ...DEFAULT_VIOLATION_WEIGHTS };
  if (raw && typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    for (const key of VIOLATION_EVENT_TYPES) {
      const val = Number(obj[key]);
      if (Number.isFinite(val) && val >= 0 && val <= 10) {
        weights[key] = Math.round(val * 100) / 100;
      }
    }
  }
  return weights;
}

function getProctoringPenaltyConfig(): {
  freeWarnings: number;
  penaltyPerViolation: number;
  violationWeights: ViolationWeights;
  autoSubmitEnabled: boolean;
  autoSubmitThreshold: number;
  updatedAt: string | null;
} {
  const rows = db
    .prepare(
      `SELECT key, value, updated_at
       FROM system_settings
       WHERE key IN (
         'proctoring_free_warnings',
         'proctoring_penalty_per_violation',
         'proctoring_violation_weights',
         'proctoring_auto_submit_enabled',
         'proctoring_auto_submit_threshold'
       )`
    )
    .all() as Array<{ key: string; value: string; updated_at: string }>;

  let freeWarnings = 3;
  let penaltyPerViolation = 1;
  let violationWeights: ViolationWeights = { ...DEFAULT_VIOLATION_WEIGHTS };
  let autoSubmitEnabled = false;
  let autoSubmitThreshold = 5;
  let updatedAt: string | null = null;

  for (const r of rows) {
    if (r.key === 'proctoring_free_warnings') {
      const parsed = Number(r.value);
      if (Number.isFinite(parsed) && parsed >= 0 && parsed <= 50) {
        freeWarnings = Math.floor(parsed);
      }
    } else if (r.key === 'proctoring_penalty_per_violation') {
      const parsed = Number(r.value);
      if (Number.isFinite(parsed) && parsed >= 0 && parsed <= 10) {
        penaltyPerViolation = Math.round(parsed * 100) / 100;
      }
    } else if (r.key === 'proctoring_violation_weights') {
      try {
        violationWeights = normalizeViolationWeights(JSON.parse(r.value));
      } catch {
        violationWeights = { ...DEFAULT_VIOLATION_WEIGHTS };
      }
    } else if (r.key === 'proctoring_auto_submit_enabled') {
      autoSubmitEnabled = r.value === 'true';
    } else if (r.key === 'proctoring_auto_submit_threshold') {
      const parsed = Number(r.value);
      if (Number.isFinite(parsed) && parsed >= 1 && parsed <= 100) {
        autoSubmitThreshold = Math.round(parsed * 100) / 100;
      }
    }
    if (r.updated_at && (!updatedAt || r.updated_at > updatedAt)) {
      updatedAt = r.updated_at;
    }
  }

  return {
    freeWarnings,
    penaltyPerViolation,
    violationWeights,
    autoSubmitEnabled,
    autoSubmitThreshold,
    updatedAt,
  };
}

function computeWeightedViolationsForAttempt(
  attemptId: number,
  rawViolationCount: number,
  weights: ViolationWeights
): { rawCount: number; weightedViolations: number } {
  const rows = db
    .prepare(
      `SELECT event_type, COUNT(*) as cnt
       FROM behavior_logs
       WHERE attempt_id = ? AND event_type IN (${VIOLATION_SQL_LIST})
       GROUP BY event_type`
    )
    .all(attemptId) as Array<{ event_type: string; cnt: number }>;

  let logCount = 0;
  let weightedSum = 0;
  for (const r of rows) {
    const cnt = Number(r.cnt || 0);
    logCount += cnt;
    const w = weights[r.event_type as ViolationEventType] ?? 1;
    weightedSum += cnt * w;
  }

  const extraCount = Math.max(0, Number(rawViolationCount || 0) - logCount);
  const totalWeighted = Math.round((weightedSum + extraCount) * 100) / 100;
  return {
    rawCount: Math.max(Number(rawViolationCount || 0), logCount),
    weightedViolations: totalWeighted,
  };
}

function computeAttemptEarnedRawAndMax(
  attemptId: number,
  examId: number,
  questionSnapshotsJson: string
): { earnedRaw: number; maxScore: number } {
  const snapshots = parseSnapshotQuestions(questionSnapshotsJson);
  const answerRows = db
    .prepare(
      'SELECT question_id, option_id, selected_option_ids_json, answer_text, manual_score FROM attempt_answers WHERE attempt_id = ?'
    )
    .all(attemptId) as StoredAnswerRow[];
  const answerMap = new Map<number, StoredAnswerRow>(answerRows.map((a) => [a.question_id, a]));

  let totalPts = 0;
  let earnedPts = 0;

  if (snapshots.length > 0) {
    for (const snap of snapshots) {
      const pts = Number(snap.points) || 1;
      totalPts += pts;
      const evalRes = evaluateQuestionAnswer(
        normalizeQuestionType(snap.question_type),
        snap.options,
        parseAnswerConfig(snap.answer_config),
        pts,
        answerMap.get(snap.questionId)
      );
      earnedPts += evalRes.earnedPoints;
    }
  } else {
    const eqRows = db
      .prepare(
        `SELECT id as question_id, points, question_type, answer_config_json
         FROM exam_questions
         WHERE exam_id = ?`
      )
      .all(examId) as Array<{
      question_id: number;
      points: number;
      question_type?: string;
      answer_config_json?: string;
    }>;
    const optStmt = db.prepare(
      'SELECT id, content, is_correct FROM exam_question_options WHERE exam_question_id = ? ORDER BY order_index ASC, id ASC'
    );
    for (const eq of eqRows) {
      const pts = Number(eq.points) || 1;
      totalPts += pts;
      const opts = optStmt.all(eq.question_id) as SnapshotOptionItem[];
      const evalRes = evaluateQuestionAnswer(
        normalizeQuestionType(eq.question_type),
        opts,
        parseAnswerConfig(eq.answer_config_json),
        pts,
        answerMap.get(eq.question_id)
      );
      earnedPts += evalRes.earnedPoints;
    }
  }

  return {
    earnedRaw: Math.round(earnedPts * 100) / 100,
    maxScore: Math.round(totalPts * 100) / 100,
  };
}

function computeAttemptScoreBreakdown(
  earnedRaw: number,
  maxScore: number,
  violationCount: number,
  freeWarnings: number,
  penaltyPerViolation: number,
  penaltyWaived: boolean
): {
  original10: number;
  penaltyPoints: number;
  final10: number;
  finalRaw: number;
} {
  const original10 = maxScore > 0 ? Math.round(((earnedRaw / maxScore) * 10) * 100) / 100 : 0;
  const rawPenalty = Math.max(0, violationCount - freeWarnings) * penaltyPerViolation;
  const penaltyPoints = Math.round(rawPenalty * 100) / 100;
  const effectivePenalty = penaltyWaived ? 0 : penaltyPoints;
  const final10 = Math.max(0, Math.round((original10 - effectivePenalty) * 100) / 100);
  const finalRaw = maxScore > 0 ? Math.round(((final10 / 10) * maxScore) * 100) / 100 : 0;
  return { original10, penaltyPoints, final10, finalRaw };
}

function finalizeAttempt(
  attemptId: number,
  targetStatus: 'submitted' | 'expired'
): {
  score: number;
  raw_score: number;
  original_score_10: number;
  max_score: number;
  penalty_points: number;
  final_score_10: number;
} {
  const tx = db.transaction(() => {
    const attempt = db
      .prepare(
        `SELECT id, exam_id, status, score, raw_score, max_score, penalty_points, final_score_10,
                COALESCE(violation_count, 0) as violation_count,
                question_snapshots_json
         FROM attempts WHERE id = ?`
      )
      .get(attemptId) as
      | {
          id: number;
          exam_id: number;
          status: string;
          score: number | null;
          raw_score: number | null;
          max_score: number;
          penalty_points: number;
          final_score_10: number | null;
          violation_count: number;
          question_snapshots_json: string;
        }
      | undefined;

    if (!attempt) {
      throw new Error('Attempt not found');
    }
    if (attempt.status !== 'in_progress') {
      const existingFinal10 =
        attempt.final_score_10 !== null && attempt.final_score_10 !== undefined
          ? Number(attempt.final_score_10)
          : attempt.max_score > 0
            ? Math.round((((attempt.score ?? 0) / attempt.max_score) * 10) * 100) / 100
            : 0;
      const existingRaw = attempt.raw_score ?? attempt.score ?? 0;
      const existingOriginal10 =
        attempt.max_score > 0 ? Math.round(((existingRaw / attempt.max_score) * 10) * 100) / 100 : 0;
      return {
        score: attempt.score ?? 0,
        raw_score: existingRaw,
        original_score_10: existingOriginal10,
        max_score: attempt.max_score,
        penalty_points: Number(attempt.penalty_points || 0),
        final_score_10: existingFinal10,
      };
    }

    const { earnedRaw, maxScore } = computeAttemptEarnedRawAndMax(
      attemptId,
      attempt.exam_id,
      attempt.question_snapshots_json
    );

    const proctoringCfg = getProctoringPenaltyConfig();
    const { rawCount: serverViolations, weightedViolations } = computeWeightedViolationsForAttempt(
      attemptId,
      Number(attempt.violation_count || 0),
      proctoringCfg.violationWeights
    );

    const breakdown = computeAttemptScoreBreakdown(
      earnedRaw,
      maxScore,
      weightedViolations,
      proctoringCfg.freeWarnings,
      proctoringCfg.penaltyPerViolation,
      false
    );

    const nowIso = new Date().toISOString();

    db.prepare(
      `UPDATE attempts
       SET status = ?, submitted_at = ?, score = ?, raw_score = ?, max_score = ?,
           penalty_points = ?, final_score_10 = ?, violation_count = ?,
           penalty_waived = 0, admin_adjusted = 0, penalty_rule_applied = 1
       WHERE id = ?`
    ).run(
      targetStatus,
      nowIso,
      breakdown.finalRaw,
      earnedRaw,
      maxScore,
      breakdown.penaltyPoints,
      breakdown.final10,
      serverViolations,
      attemptId
    );

    return {
      score: breakdown.finalRaw,
      raw_score: earnedRaw,
      original_score_10: breakdown.original10,
      max_score: maxScore,
      penalty_points: breakdown.penaltyPoints,
      final_score_10: breakdown.final10,
    };
  });

  return tx();
}

export function registerRoutes(app: IRouter): void {
  backfillOpenExamNotifications();

  // ---------------- AUTH & FIRST-RUN BOOTSTRAP ----------------
  app.get('/api/auth/bootstrap-status', (_req, res: Response) => {
    const adminRow = db.prepare("SELECT COUNT(*) as cnt FROM users WHERE role = 'admin'").get() as { cnt: number };
    const userRow = db.prepare('SELECT COUNT(*) as cnt FROM users').get() as { cnt: number };
    const subjectRow = db.prepare('SELECT COUNT(*) as cnt FROM subjects').get() as { cnt: number };
    const examRow = db.prepare('SELECT COUNT(*) as cnt FROM exams').get() as { cnt: number };

    res.json({
      hasAdmin: adminRow.cnt > 0,
      userCount: userRow.cnt,
      subjectCount: subjectRow.cnt,
      examCount: examRow.cnt,
    });
  });

  app.post('/api/auth/bootstrap-admin', (req, res: Response) => {
    const username = typeof req.body?.username === 'string' ? req.body.username.trim().toLowerCase() : '';
    const fullName = typeof req.body?.full_name === 'string' ? req.body.full_name.trim() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const seedSample = Boolean(req.body?.seed_sample);
    const starterAccounts = Array.isArray(req.body?.starter_accounts) ? req.body.starter_accounts : [];

    if (!/^[a-z0-9_.-]{3,32}$/.test(username)) {
      res.status(400).json({ error: 'Tên đăng nhập gồm 3–32 ký tự chữ thường, số hoặc _.-' });
      return;
    }
    if (fullName.length < 2) {
      res.status(400).json({ error: 'Họ và tên phải có ít nhất 2 ký tự.' });
      return;
    }
    if (password.length < 6) {
      res.status(400).json({ error: 'Mật khẩu phải có ít nhất 6 ký tự.' });
      return;
    }

    const validatedStarters: Array<{ username: string; full_name: string; password: string; role: 'teacher' | 'student' }> = [];
    const seenUsernames = new Set<string>([username]);

    for (const item of starterAccounts) {
      const sUser = typeof item?.username === 'string' ? item.username.trim().toLowerCase() : '';
      const sName = typeof item?.full_name === 'string' ? item.full_name.trim() : '';
      const sPass = typeof item?.password === 'string' ? item.password : '';
      const sRole = item?.role === 'teacher' ? 'teacher' : item?.role === 'student' ? 'student' : null;
      if (!sRole) continue;
      if (!/^[a-z0-9_.-]{3,32}$/.test(sUser) || sName.length < 2 || sPass.length < 6) {
        res.status(400).json({
          error: 'Tài khoản Giáo viên/Học sinh khởi đầu cần tên đăng nhập 3–32 ký tự, họ tên >= 2 ký tự và mật khẩu >= 6 ký tự.',
        });
        return;
      }
      if (seenUsernames.has(sUser)) {
        res.status(400).json({ error: `Tên đăng nhập "${sUser}" bị trùng lặp.` });
        return;
      }
      seenUsernames.add(sUser);
      validatedStarters.push({ username: sUser, full_name: sName, password: sPass, role: sRole });
    }

    const tx = db.transaction(() => {
      const existingAdmin = db.prepare("SELECT id FROM users WHERE role = 'admin' LIMIT 1").get();
      if (existingAdmin) {
        return { conflict: true as const };
      }
      const existingUsername = db.prepare('SELECT id FROM users WHERE username = ?').get(username);
      if (existingUsername) {
        return { duplicate: true as const };
      }

      const passwordHash = hashPassword(password);
      const info = db
        .prepare("INSERT INTO users (username, password_hash, full_name, role, status) VALUES (?, ?, ?, 'admin', 'active')")
        .run(username, passwordHash, fullName);
      const userId = Number(info.lastInsertRowid);

      const insertStarter = db.prepare(
        "INSERT INTO users (username, password_hash, full_name, role, status) VALUES (?, ?, ?, ?, 'active')"
      );
      for (const st of validatedStarters) {
        insertStarter.run(st.username, hashPassword(st.password), st.full_name, st.role);
      }

      return { conflict: false as const, duplicate: false as const, userId };
    });

    const result = tx();
    if ('conflict' in result && result.conflict) {
      res.status(409).json({ error: 'Tài khoản Quản trị viên đã được thiết lập trước đó.' });
      return;
    }
    if ('duplicate' in result && result.duplicate) {
      res.status(409).json({ error: 'Tên đăng nhập đã tồn tại.' });
      return;
    }

    if (seedSample) {
      seedAcademicData(result.userId);
    }

    const createdUser = db
      .prepare('SELECT id, username, full_name, email, phone, avatar_url, birth_date, bio, unit, preferences_json, role, status, created_at FROM users WHERE id = ?')
      .get(result.userId);
    const token = signToken(result.userId);
    setSessionCookie(req, res, token);
    res.status(201).json({ token, user: createdUser });
  });

  const forgotPasswordAttempts = new Map<string, { count: number; resetAt: number }>();

  function checkForgotRateLimit(key: string): boolean {
    const now = Date.now();
    const rec = forgotPasswordAttempts.get(key);
    if (!rec || now > rec.resetAt) {
      return true;
    }
    return rec.count < 5;
  }

  function recordForgotAttempt(key: string): void {
    const now = Date.now();
    const rec = forgotPasswordAttempts.get(key);
    if (!rec || now > rec.resetAt) {
      forgotPasswordAttempts.set(key, { count: 1, resetAt: now + 10 * 60 * 1000 });
    } else {
      rec.count += 1;
    }
    if (forgotPasswordAttempts.size > 2000) {
      for (const [k, v] of forgotPasswordAttempts.entries()) {
        if (now > v.resetAt) forgotPasswordAttempts.delete(k);
      }
    }
  }

  function clearForgotAttempt(key: string): void {
    forgotPasswordAttempts.delete(key);
  }

  function generateResetCode(): string {
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    const bytes = crypto.randomBytes(8);
    let out = '';
    for (let i = 0; i < 8; i++) {
      out += alphabet[bytes[i] % alphabet.length];
    }
    return out;
  }

  type ServerLang = 'vi' | 'en' | 'es';

  function resolveRequestLang(req: { body?: Record<string, unknown>; query?: Record<string, unknown>; headers?: Record<string, unknown> }, fallbackRaw?: string): ServerLang {
    const raw =
      (typeof req.body?.lang === 'string' && req.body.lang) ||
      (typeof req.query?.lang === 'string' && req.query.lang) ||
      fallbackRaw ||
      (typeof req.headers?.['accept-language'] === 'string' && req.headers['accept-language']) ||
      'vi';
    const normalized = raw.trim().toLowerCase().slice(0, 2);
    if (normalized === 'en') return 'en';
    if (normalized === 'es') return 'es';
    return 'vi';
  }

  function buildLocalizedEmailNotification(
    kind: 'verification' | 'password_reset',
    lang: ServerLang,
    params: { username: string; fullName?: string; resetCode?: string }
  ): { lang: ServerLang; subject: string; body: string } {
    const displayName = params.fullName || params.username;
    if (kind === 'verification') {
      if (lang === 'en') {
        return {
          lang,
          subject: '[NTPEXION] Welcome & Account Verification',
          body: `Hello ${displayName}, your NTPEXION account (${params.username}) has been registered and verified.`,
        };
      }
      if (lang === 'es') {
        return {
          lang,
          subject: '[NTPEXION] Bienvenida y verificación de cuenta',
          body: `Hola ${displayName}, tu cuenta de NTPEXION (${params.username}) ha sido registrada y verificada.`,
        };
      }
      return {
        lang,
        subject: '[NTPEXION] Chào mừng & Xác minh tài khoản',
        body: `Xin chào ${displayName}, tài khoản NTPEXION (${params.username}) của bạn đã được đăng ký và xác minh thành công.`,
      };
    }

    if (lang === 'en') {
      return {
        lang,
        subject: '[NTPEXION] Password Reset Instructions',
        body: params.resetCode
          ? `Hello ${displayName}, your one-time password reset code is ${params.resetCode} (valid for 30 minutes).`
          : `Hello ${displayName}, we received a password reset request for account ${params.username}.`,
      };
    }
    if (lang === 'es') {
      return {
        lang,
        subject: '[NTPEXION] Instrucciones para restablecer tu contraseña',
        body: params.resetCode
          ? `Hola ${displayName}, tu código único para restablecer la contraseña es ${params.resetCode} (válido por 30 minutos).`
          : `Hola ${displayName}, hemos recibido una solicitud para restablecer la contraseña de la cuenta ${params.username}.`,
      };
    }
    return {
      lang,
      subject: '[NTPEXION] Hướng dẫn đặt lại mật khẩu',
      body: params.resetCode
        ? `Xin chào ${displayName}, mã đặt lại mật khẩu dùng 1 lần của bạn là ${params.resetCode} (hiệu lực 30 phút).`
        : `Xin chào ${displayName}, chúng tôi đã tiếp nhận yêu cầu đặt lại mật khẩu cho tài khoản ${params.username}.`,
    };
  }

  app.post('/api/auth/register', (req, res: Response) => {
    const lang = resolveRequestLang(req);
    const username = typeof req.body?.username === 'string' ? req.body.username.trim().toLowerCase() : '';
    const fullName = typeof req.body?.full_name === 'string' ? req.body.full_name.trim() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const recoveryCode = typeof req.body?.recovery_code === 'string' ? req.body.recovery_code.trim() : '';
    const accountType = req.body?.account_type === 'teacher' ? 'teacher' : 'student';
    const classCode =
      typeof req.body?.class_code === 'string'
        ? req.body.class_code.trim().toUpperCase().replace(/[^A-Z0-9]/g, '')
        : '';

    if (!/^[a-z0-9_.-]{3,32}$/.test(username)) {
      res.status(400).json({ code: 'AUTH_INVALID_USERNAME', error: 'Tên đăng nhập gồm 3–32 ký tự chữ thường không dấu, số hoặc _.-' });
      return;
    }
    if (fullName.length < 2) {
      res.status(400).json({ code: 'AUTH_INVALID_FULLNAME', error: 'Họ và tên phải có ít nhất 2 ký tự.' });
      return;
    }
    if (password.length < 6) {
      res.status(400).json({ code: 'AUTH_PASSWORD_TOO_SHORT', error: 'Mật khẩu phải có ít nhất 6 ký tự.' });
      return;
    }
    if (recoveryCode && recoveryCode.length < 4) {
      res.status(400).json({ code: 'AUTH_RECOVERY_CODE_TOO_SHORT', error: 'Mã khôi phục mật khẩu phải có ít nhất 4 ký tự (hoặc để trống).' });
      return;
    }

    const passwordHash = hashPassword(password);
    const recoveryCodeHash = recoveryCode ? hashPassword(recoveryCode) : '';
    const initialPrefs = JSON.stringify({ language: lang });

    if (accountType === 'teacher') {
      const existing = db.prepare('SELECT id FROM users WHERE username = ?').get(username);
      if (existing) {
        res.status(409).json({ code: 'AUTH_USERNAME_TAKEN', error: 'Tên đăng nhập đã được sử dụng.' });
        return;
      }
      const info = db
        .prepare(
          "INSERT INTO users (username, password_hash, full_name, preferences_json, role, status, recovery_code_hash) VALUES (?, ?, ?, ?, 'teacher', 'active', ?)"
        )
        .run(username, passwordHash, fullName, initialPrefs, recoveryCodeHash);
      const userId = Number(info.lastInsertRowid);
      const user = db
        .prepare('SELECT id, username, full_name, email, phone, avatar_url, birth_date, bio, unit, preferences_json, role, status, created_at FROM users WHERE id = ?')
        .get(userId);
      const token = signToken(userId);
      setSessionCookie(req, res, token);
      res.status(201).json({
        pending: false,
        token,
        user,
        emailNotification: buildLocalizedEmailNotification('verification', lang, { username, fullName }),
      });
      return;
    }

    const tx = db.transaction(() => {
      const existing = db.prepare('SELECT id FROM users WHERE username = ?').get(username);
      if (existing) {
        return { errorStatus: 409 as const, errorCode: 'AUTH_USERNAME_TAKEN', errorMsg: 'Tên đăng nhập đã được sử dụng.' };
      }

      let classroom: { id: number; name: string; code: string; is_archived: number; require_approval: number } | undefined;
      if (classCode) {
        classroom = db
          .prepare('SELECT id, name, code, is_archived, require_approval FROM classes WHERE code = ?')
          .get(classCode) as
          | { id: number; name: string; code: string; is_archived: number; require_approval: number }
          | undefined;
        if (!classroom || classroom.is_archived === 1) {
          return {
            errorStatus: 404 as const,
            errorCode: 'AUTH_CLASS_NOT_FOUND',
            errorMsg: `Mã lớp "${classCode}" không tồn tại hoặc lớp đã được lưu trữ. Vui lòng kiểm tra lại hoặc để trống.`,
          };
        }
      }

      const info = db
        .prepare(
          "INSERT INTO users (username, password_hash, full_name, preferences_json, role, status, recovery_code_hash) VALUES (?, ?, ?, ?, 'student', 'active', ?)"
        )
        .run(username, passwordHash, fullName, initialPrefs, recoveryCodeHash);
      const userId = Number(info.lastInsertRowid);

      let joinedPending = false;
      if (classroom) {
        const memberStatus = classroom.require_approval === 1 ? 'pending' : 'approved';
        joinedPending = memberStatus === 'pending';
        db.prepare('INSERT OR IGNORE INTO class_members (class_id, user_id, status) VALUES (?, ?, ?)').run(
          classroom.id,
          userId,
          memberStatus
        );
      }

      return {
        errorStatus: null,
        userId,
        classroom: classroom ? { id: classroom.id, name: classroom.name, pending: joinedPending } : null,
      };
    });

    const outcome = tx();
    if (outcome.errorStatus !== null) {
      res.status(outcome.errorStatus).json({ code: outcome.errorCode, error: outcome.errorMsg });
      return;
    }

    if (outcome.classroom && !outcome.classroom.pending) {
      notifyStudentOpenExamsInClass(outcome.classroom.id, [outcome.userId]);
    }

    const user = db
      .prepare('SELECT id, username, full_name, email, phone, avatar_url, birth_date, bio, unit, preferences_json, role, status, created_at FROM users WHERE id = ?')
      .get(outcome.userId);
    const token = signToken(outcome.userId);
    setSessionCookie(req, res, token);
    res.status(201).json({
      pending: false,
      token,
      user,
      joinedClass: outcome.classroom,
      emailNotification: buildLocalizedEmailNotification('verification', lang, { username, fullName }),
    });
  });

  app.post('/api/auth/forgot-password/request', (req, res: Response) => {
    const lang = resolveRequestLang(req);
    const username = typeof req.body?.username === 'string' ? req.body.username.trim().toLowerCase() : '';
    if (!/^[a-z0-9_.-]{3,32}$/.test(username)) {
      res.status(400).json({ code: 'AUTH_INVALID_USERNAME', error: 'Vui lòng nhập tên đăng nhập hợp lệ (3–32 ký tự).' });
      return;
    }

    const rateKey = `req:${req.ip || 'local'}:${username}`;
    if (!checkForgotRateLimit(rateKey)) {
      res.status(429).json({ code: 'AUTH_RATE_LIMITED', error: 'Bạn đã gửi quá nhiều yêu cầu. Vui lòng thử lại sau ít phút.' });
      return;
    }
    recordForgotAttempt(rateKey);

    const row = db
      .prepare('SELECT id, username, full_name, status, preferences_json FROM users WHERE username = ?')
      .get(username) as { id: number; username: string; full_name: string; status: string; preferences_json: string } | undefined;

    if (row && row.status === 'active') {
      const recentPending = db
        .prepare(
          "SELECT id FROM password_reset_requests WHERE user_id = ? AND status = 'pending' AND datetime(created_at) > datetime('now', '-5 minutes')"
        )
        .get(row.id);
      if (!recentPending) {
        db.prepare(
          "INSERT INTO password_reset_requests (user_id, username, status) VALUES (?, ?, 'pending')"
        ).run(row.id, row.username);
      }
    }

    res.json({
      ok: true,
      code: 'RESET_REQUEST_SENT',
      emailNotification: buildLocalizedEmailNotification('password_reset', lang, {
        username,
        fullName: row?.full_name || username,
      }),
      message:
        'Nếu tên đăng nhập tồn tại, yêu cầu đã được gửi tới Quản trị viên để cấp mã tạo lại mật khẩu 1 lần.',
    });
  });

  app.post('/api/auth/forgot-password/reset', (req, res: Response) => {
    const username = typeof req.body?.username === 'string' ? req.body.username.trim().toLowerCase() : '';
    const recoveryCode = typeof req.body?.recovery_code === 'string' ? req.body.recovery_code.trim() : '';
    const newPassword = typeof req.body?.new_password === 'string' ? req.body.new_password : '';

    if (!username || !recoveryCode) {
      res.status(400).json({ code: 'AUTH_RESET_MISSING_FIELDS', error: 'Vui lòng nhập đầy đủ tên đăng nhập và mã khôi phục.' });
      return;
    }
    if (newPassword.length < 6) {
      res.status(400).json({ code: 'AUTH_PASSWORD_TOO_SHORT', error: 'Mật khẩu mới phải có ít nhất 6 ký tự.' });
      return;
    }

    const rateKey = `reset:${req.ip || 'local'}:${username}`;
    if (!checkForgotRateLimit(rateKey)) {
      res.status(429).json({ code: 'AUTH_RESET_RATE_LIMITED', error: 'Bạn đã thử sai quá nhiều lần. Vui lòng đợi 10 phút rồi thử lại.' });
      return;
    }

    const userRow = db
      .prepare('SELECT id, username, status, recovery_code_hash FROM users WHERE username = ?')
      .get(username) as
      | { id: number; username: string; status: string; recovery_code_hash: string }
      | undefined;

    if (!userRow || userRow.status === 'rejected') {
      recordForgotAttempt(rateKey);
      res.status(400).json({ code: 'AUTH_INVALID_RESET_CODE', error: 'Tên đăng nhập hoặc mã khôi phục chưa đúng, hoặc mã đã hết hạn.' });
      return;
    }

    let authorized = false;
    if (userRow.recovery_code_hash && verifyPassword(recoveryCode, userRow.recovery_code_hash)) {
      authorized = true;
    } else {
      const issuedReq = db
        .prepare(
          "SELECT id, reset_code_hash FROM password_reset_requests WHERE user_id = ? AND status = 'issued' AND datetime(expires_at) > datetime('now') ORDER BY id DESC LIMIT 1"
        )
        .get(userRow.id) as { id: number; reset_code_hash: string } | undefined;

      if (
        issuedReq &&
        issuedReq.reset_code_hash &&
        verifyPassword(recoveryCode.toUpperCase(), issuedReq.reset_code_hash)
      ) {
        authorized = true;
      }
    }

    if (!authorized) {
      recordForgotAttempt(rateKey);
      res.status(400).json({ code: 'AUTH_INVALID_RESET_CODE', error: 'Tên đăng nhập hoặc mã khôi phục chưa đúng, hoặc mã đã hết hạn.' });
      return;
    }

    const newHash = hashPassword(newPassword);
    db.transaction(() => {
      db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(newHash, userRow.id);
      db.prepare(
        "UPDATE password_reset_requests SET status = 'completed', reset_code_hash = '' WHERE user_id = ? AND status IN ('pending', 'issued')"
      ).run(userRow.id);
    })();

    clearForgotAttempt(rateKey);
    res.json({
      ok: true,
      code: 'RESET_PASSWORD_SUCCESS',
      message: 'Đã tạo lại mật khẩu mới thành công! Bạn có thể đăng nhập bằng mật khẩu mới ngay bây giờ.',
    });
  });

  const loginAttemptBuckets = new Map<string, { count: number; resetAt: number }>();
  const LOGIN_WINDOW_MS = 15 * 60 * 1000;
  const LOGIN_MAX_PER_USER_IP = 8;
  const LOGIN_MAX_PER_IP = 30;

  function checkLoginRateLimit(clientIp: string, username: string): { allowed: true } | { allowed: false; retryAfterSec: number } {
    const now = Date.now();
    const userIpKey = `lu:${clientIp}:${username}`;
    const ipKey = `li:${clientIp}`;
    const userRec = loginAttemptBuckets.get(userIpKey);
    if (userRec && now < userRec.resetAt && userRec.count >= LOGIN_MAX_PER_USER_IP) {
      return { allowed: false, retryAfterSec: Math.max(1, Math.ceil((userRec.resetAt - now) / 1000)) };
    }
    const ipRec = loginAttemptBuckets.get(ipKey);
    if (ipRec && now < ipRec.resetAt && ipRec.count >= LOGIN_MAX_PER_IP) {
      return { allowed: false, retryAfterSec: Math.max(1, Math.ceil((ipRec.resetAt - now) / 1000)) };
    }
    return { allowed: true };
  }

  function recordFailedLoginAttempt(clientIp: string, username: string): void {
    const now = Date.now();
    for (const key of [`lu:${clientIp}:${username}`, `li:${clientIp}`]) {
      const rec = loginAttemptBuckets.get(key);
      if (!rec || now >= rec.resetAt) {
        loginAttemptBuckets.set(key, { count: 1, resetAt: now + LOGIN_WINDOW_MS });
      } else {
        rec.count += 1;
      }
    }
    if (loginAttemptBuckets.size > 2000) {
      for (const [k, v] of loginAttemptBuckets.entries()) {
        if (now >= v.resetAt) loginAttemptBuckets.delete(k);
      }
    }
  }

  function clearFailedLoginAttempt(clientIp: string, username: string): void {
    loginAttemptBuckets.delete(`lu:${clientIp}:${username}`);
  }

  app.post('/api/auth/login', (req, res: Response) => {
    const username = typeof req.body?.username === 'string' ? req.body.username.trim().toLowerCase() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    if (!username || !password) {
      res.status(400).json({ code: 'AUTH_MISSING_CREDENTIALS', error: 'Vui lòng nhập đầy đủ tên đăng nhập và mật khẩu.' });
      return;
    }

    const clientIp = getClientIp(req) || '127.0.0.1';
    const rateStatus = checkLoginRateLimit(clientIp, username);
    if (!rateStatus.allowed) {
      res.setHeader('Retry-After', String(rateStatus.retryAfterSec));
      res.status(429).json({
        code: 'AUTH_LOGIN_RATE_LIMITED',
        error: 'Bạn đã đăng nhập sai quá nhiều lần. Vui lòng thử lại sau ít phút.',
      });
      return;
    }

    const row = db
      .prepare('SELECT id, username, password_hash, full_name, email, phone, avatar_url, birth_date, bio, unit, preferences_json, role, status, created_at FROM users WHERE username = ?')
      .get(username) as
      | {
          id: number;
          username: string;
          password_hash: string;
          full_name: string;
          email: string;
          phone: string;
          avatar_url: string;
          birth_date: string;
          bio: string;
          unit: string;
          preferences_json: string;
          role: UserRole;
          status: string;
          created_at: string;
        }
      | undefined;

    if (!row || !verifyPassword(password, row.password_hash)) {
      recordFailedLoginAttempt(clientIp, username);
      res.status(401).json({ code: 'AUTH_INVALID_CREDENTIALS', error: 'Tên đăng nhập hoặc mật khẩu không chính xác.' });
      return;
    }

    if (row.status === 'pending') {
      res.status(403).json({
        code: 'AUTH_ACCOUNT_PENDING',
        error: 'Tài khoản Giáo viên của bạn đang chờ Quản trị viên phê duyệt.',
      });
      return;
    }
    if (row.status === 'rejected') {
      res.status(403).json({
        code: 'AUTH_ACCOUNT_REJECTED',
        error: 'Tài khoản này đã bị từ chối hoặc tạm khóa bởi Quản trị viên.',
      });
      return;
    }

    clearFailedLoginAttempt(clientIp, username);
    const ua = String(req.headers['user-agent'] || 'Web Browser').slice(0, 120);
    const maskedIp = clientIp.includes('.')
      ? clientIp.replace(/^(\d+\.\d+)\.\d+\.(\d+)$/, '$1.***.$2')
      : '127.0.***.1';
    db.prepare('INSERT INTO security_logs (user_id, action, detail, ip_masked, device_info) VALUES (?, ?, ?, ?, ?)').run(
      row.id,
      'LOGIN',
      'PASSWORD_LOGIN',
      maskedIp,
      ua
    );
    logActivity({
      actorId: row.id,
      actorUsername: row.username,
      actorName: row.full_name,
      actorRole: row.role,
      category: 'auth',
      action: 'LOGIN',
      targetType: 'user',
      targetId: row.id,
      targetLabel: row.username,
      details: 'Đăng nhập thành công',
      ipAddress: clientIp,
    });

    const token = signToken(row.id);
    setSessionCookie(req, res, token);
    res.json({
      token,
      user: {
        id: row.id,
        username: row.username,
        full_name: row.full_name,
        email: row.email,
        phone: row.phone,
        avatar_url: row.avatar_url,
        birth_date: row.birth_date,
        bio: row.bio,
        unit: row.unit,
        preferences_json: row.preferences_json,
        role: row.role,
        status: row.status,
        created_at: row.created_at,
      },
    });
  });

  app.post('/api/auth/logout', (req, res: Response) => {
    clearSessionCookie(req, res);
    res.json({ ok: true });
  });

  app.get('/api/auth/me', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    res.json({ user: req.user });
  });

  app.get('/api/auth/profile-insights', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const uid = req.user!.id;
    const role = req.user!.role;

    let stats: Record<string, string | number> = {};
    if (role === 'student') {
      const row = db
        .prepare(
          `SELECT COUNT(*) as total_attempts,
                  COALESCE(AVG(CASE WHEN e.max_score_sum > 0 THEN (a.score / e.max_score_sum) * 10 ELSE 0 END), 0) as avg_10,
                  COALESCE(MAX(CASE WHEN e.max_score_sum > 0 THEN (a.score / e.max_score_sum) * 10 ELSE 0 END), 0) as max_10
           FROM attempts a
           JOIN (
             SELECT exam_id, SUM(points) as max_score_sum FROM exam_questions GROUP BY exam_id
           ) e ON e.exam_id = a.exam_id
           WHERE a.user_id = ? AND a.status != 'in_progress'`
        )
        .get(uid) as { total_attempts: number; avg_10: number; max_10: number };
      stats = {
        attemptsCount: row?.total_attempts || 0,
        avgScore: Number((row?.avg_10 || 0).toFixed(2)),
        bestScore: Number((row?.max_10 || 0).toFixed(2)),
      };
    } else if (role === 'teacher') {
      const qCount = (
        db
          .prepare('SELECT COUNT(*) as cnt FROM exam_questions eq JOIN exams e ON e.id = eq.exam_id WHERE e.created_by = ?')
          .get(uid) as { cnt: number }
      ).cnt;
      const eCount = (db.prepare('SELECT COUNT(*) as cnt FROM exams WHERE created_by = ?').get(uid) as { cnt: number }).cnt;
      const cCount = (db.prepare('SELECT COUNT(*) as cnt FROM classes WHERE teacher_id = ?').get(uid) as { cnt: number }).cnt;
      stats = {
        questionsCount: qCount,
        examsCount: eCount,
        classesCount: cCount,
      };
    } else {
      const uCount = (db.prepare('SELECT COUNT(*) as cnt FROM users').get() as { cnt: number }).cnt;
      const eCount = (db.prepare('SELECT COUNT(*) as cnt FROM exams').get() as { cnt: number }).cnt;
      const lastLogin = db
        .prepare("SELECT created_at FROM security_logs WHERE user_id = ? AND action IN ('LOGIN', 'Đăng nhập hệ thống') ORDER BY id DESC LIMIT 1")
        .get(uid) as { created_at: string } | undefined;
      stats = {
        totalUsers: uCount,
        totalExams: eCount,
        lastLoginAt: lastLogin?.created_at || new Date().toISOString(),
      };
    }

    const logs = db
      .prepare('SELECT id, action, detail, ip_masked, device_info, created_at FROM security_logs WHERE user_id = ? ORDER BY id DESC LIMIT 5')
      .all(uid);

    res.json({ stats, securityLogs: logs });
  });

  app.put('/api/auth/profile', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const fullName = typeof req.body?.full_name === 'string' ? req.body.full_name.trim() : '';
    const email = typeof req.body?.email === 'string' ? req.body.email.trim() : '';
    const phone = typeof req.body?.phone === 'string' ? req.body.phone.trim() : '';
    const birthDate = typeof req.body?.birth_date === 'string' ? req.body.birth_date.trim() : '';
    const bio = typeof req.body?.bio === 'string' ? req.body.bio.trim() : '';
    const unit = typeof req.body?.unit === 'string' ? req.body.unit.trim() : '';
    const hasAvatarField = Object.prototype.hasOwnProperty.call(req.body || {}, 'avatar_url');
    let nextAvatarUrl = req.user!.avatar_url || '';

    if (fullName.length < 2 || fullName.length > 100) {
      res.status(400).json({ code: 'PROFILE_INVALID_NAME', error: 'Họ và tên phải từ 2 đến 100 ký tự.' });
      return;
    }
    if (email && (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 120)) {
      res.status(400).json({ code: 'PROFILE_INVALID_EMAIL', error: 'Địa chỉ email không đúng định dạng.' });
      return;
    }
    if (phone && !/^(03|05|07|08|09)\d{8}$/.test(phone.replace(/\s+/g, ''))) {
      res.status(400).json({
        code: 'PROFILE_INVALID_PHONE',
        error: 'Số điện thoại Việt Nam phải gồm 10 chữ số, bắt đầu bằng 03, 05, 07, 08 hoặc 09.',
      });
      return;
    }
    if (birthDate && !/^\d{4}-\d{2}-\d{2}$/.test(birthDate)) {
      res.status(400).json({ code: 'PROFILE_INVALID_BIRTHDATE', error: 'Ngày sinh không hợp lệ.' });
      return;
    }
    if (bio.length > 200) {
      res.status(400).json({ code: 'PROFILE_BIO_TOO_LONG', error: 'Giới thiệu ngắn tối đa 200 ký tự.' });
      return;
    }
    if (unit.length > 120) {
      res.status(400).json({ code: 'PROFILE_UNIT_TOO_LONG', error: 'Lớp / Đơn vị công tác tối đa 120 ký tự.' });
      return;
    }

    if (hasAvatarField) {
      if (typeof req.body.avatar_url !== 'string') {
        res.status(400).json({ code: 'AVATAR_INVALID_DATA', error: 'Dữ liệu ảnh đại diện không hợp lệ.' });
        return;
      }
      const rawAvatar = req.body.avatar_url.trim();
      if (rawAvatar === '') {
        nextAvatarUrl = '';
      } else if (/^initial:#[0-9a-fA-F]{6}$/.test(rawAvatar)) {
        nextAvatarUrl = rawAvatar;
      } else if (/^preset:[a-z0-9-]{2,32}$/.test(rawAvatar)) {
        nextAvatarUrl = rawAvatar;
      } else {
        const match = rawAvatar.match(/^data:image\/(png|jpeg|jpg|webp);base64,([A-Za-z0-9+/=]+)$/);
        if (!match) {
          res.status(400).json({
            code: 'AVATAR_INVALID_FORMAT',
            error: 'Định dạng ảnh đại diện không hợp lệ. Chỉ hỗ trợ JPG, PNG, WEBP.',
          });
          return;
        }
        const estimatedBytes = Math.floor((match[2].length * 3) / 4);
        if (estimatedBytes > 2 * 1024 * 1024) {
          res.status(400).json({ code: 'AVATAR_TOO_LARGE', error: 'Ảnh đại diện vượt quá 2MB.' });
          return;
        }
        nextAvatarUrl = rawAvatar;
      }
    }

    const cleanPhone = phone.replace(/\s+/g, '');
    db.prepare('UPDATE users SET full_name = ?, email = ?, phone = ?, avatar_url = ?, birth_date = ?, bio = ?, unit = ? WHERE id = ?').run(
      fullName,
      email,
      cleanPhone,
      nextAvatarUrl,
      birthDate,
      bio,
      unit,
      req.user!.id
    );

    db.prepare('INSERT INTO security_logs (user_id, action, detail, ip_masked, device_info) VALUES (?, ?, ?, ?, ?)').run(
      req.user!.id,
      'UPDATE_PROFILE',
      'PROFILE_OR_AVATAR_SAVED',
      '14.161.***.42',
      String(req.headers['user-agent'] || 'Web Browser').slice(0, 120)
    );

    const updatedUser = db
      .prepare('SELECT id, username, full_name, email, phone, avatar_url, birth_date, bio, unit, preferences_json, role, status, created_at FROM users WHERE id = ?')
      .get(req.user!.id);

    res.json({ code: 'PROFILE_UPDATED', user: updatedUser, message: 'Đã lưu thay đổi thông tin cá nhân.' });
  });

  app.put('/api/auth/preferences', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const prefs = req.body?.preferences;
    if (!prefs || typeof prefs !== 'object') {
      res.status(400).json({ code: 'PREFERENCES_INVALID', error: 'Cài đặt tuỳ chọn không hợp lệ.' });
      return;
    }
    const serialized = JSON.stringify(prefs).slice(0, 2000);
    db.prepare('UPDATE users SET preferences_json = ? WHERE id = ?').run(serialized, req.user!.id);
    const updatedUser = db
      .prepare('SELECT id, username, full_name, email, phone, avatar_url, birth_date, bio, unit, preferences_json, role, status, created_at FROM users WHERE id = ?')
      .get(req.user!.id);
    res.json({ code: 'PREFERENCES_UPDATED', user: updatedUser, message: 'Đã lưu tuỳ chọn giao diện & thông báo.' });
  });

  app.post('/api/auth/change-password', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const currentPassword = typeof req.body?.current_password === 'string' ? req.body.current_password : '';
    const newPassword = typeof req.body?.new_password === 'string' ? req.body.new_password : '';
    const confirmPassword = typeof req.body?.confirm_password === 'string' ? req.body.confirm_password : '';

    if (!currentPassword || !newPassword) {
      res.status(400).json({ code: 'PASSWORD_MISSING_FIELDS', error: 'Vui lòng nhập đầy đủ mật khẩu hiện tại và mật khẩu mới.' });
      return;
    }
    if (newPassword.length < 6 || newPassword.length > 128) {
      res.status(400).json({ code: 'AUTH_PASSWORD_TOO_SHORT', error: 'Mật khẩu mới phải có từ 6 đến 128 ký tự.' });
      return;
    }
    if (newPassword === currentPassword) {
      res.status(400).json({ code: 'PASSWORD_SAME_AS_CURRENT', error: 'Mật khẩu mới không được trùng với mật khẩu hiện tại.' });
      return;
    }
    if (confirmPassword && newPassword !== confirmPassword) {
      res.status(400).json({ code: 'PASSWORD_MISMATCH', error: 'Xác nhận mật khẩu mới không khớp.' });
      return;
    }

    const row = db
      .prepare('SELECT password_hash FROM users WHERE id = ?')
      .get(req.user!.id) as { password_hash: string } | undefined;

    if (!row || !verifyPassword(currentPassword, row.password_hash)) {
      res.status(400).json({ code: 'PASSWORD_WRONG_CURRENT', error: 'Mật khẩu hiện tại không chính xác.' });
      return;
    }

    const nextHash = hashPassword(newPassword);
    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(nextHash, req.user!.id);

    db.prepare('INSERT INTO security_logs (user_id, action, detail, ip_masked, device_info) VALUES (?, ?, ?, ?, ?)').run(
      req.user!.id,
      'CHANGE_PASSWORD',
      'PASSWORD_CHANGED_SUCCESS',
      '14.161.***.42',
      String(req.headers['user-agent'] || 'Web Browser').slice(0, 120)
    );

    res.json({ ok: true, code: 'PASSWORD_CHANGED', message: 'Đổi mật khẩu thành công!' });
  });

  // ---------------- IN-APP NOTIFICATIONS ----------------
  app.get('/api/notifications/stream', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const userId = req.user!.id;
    res.status(200);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    let subs = notificationSubscribers.get(userId);
    if (!subs) {
      subs = new Set<Response>();
      notificationSubscribers.set(userId, subs);
    }
    subs.add(res);

    try {
      res.write(`event: notifications\ndata: ${JSON.stringify({ type: 'connected', ts: Date.now() })}\n\n`);
    } catch {
      // Ignore write error on closed stream
    }

    const heartbeat = setInterval(() => {
      try {
        if (res.writableEnded || res.destroyed) {
          cleanup();
          return;
        }
        res.write(': keepalive\n\n');
      } catch {
        cleanup();
      }
    }, 20_000);
    heartbeat.unref?.();

    let cleaned = false;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      clearInterval(heartbeat);
      const userSubs = notificationSubscribers.get(userId);
      if (userSubs) {
        userSubs.delete(res);
        if (userSubs.size === 0) {
          notificationSubscribers.delete(userId);
        }
      }
    };

    req.on('close', cleanup);
    res.on('close', cleanup);
  });

  app.get('/api/notifications', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    if (req.user!.role === 'student') {
      backfillOpenExamNotifications(req.user!.id);
    }
    const result = getVisibleNotificationsForUser(req.user!, 25);
    res.json(result);
  });

  app.post('/api/notifications/read-all', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    db.prepare('UPDATE notifications SET is_read = 1 WHERE user_id = ? AND is_read = 0').run(req.user!.id);
    emitNotificationsUpdateToUsers([req.user!.id]);
    res.json({ ok: true, unreadCount: 0 });
  });

  app.post('/api/notifications/:id/read', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const notificationId = Number(req.params.id);
    if (!Number.isInteger(notificationId) || notificationId <= 0) {
      res.status(400).json({ error: 'ID thông báo không hợp lệ.' });
      return;
    }

    const visibleBefore = getVisibleNotificationsForUser(req.user!, 200);
    const existing = visibleBefore.notifications.find((n) => n.id === notificationId);

    if (!existing) {
      res.status(404).json({ error: 'Không tìm thấy thông báo.' });
      return;
    }

    if (existing.is_read !== 1) {
      db.prepare('UPDATE notifications SET is_read = 1 WHERE id = ? AND user_id = ?').run(notificationId, req.user!.id);
      emitNotificationsUpdateToUsers([req.user!.id]);
    }

    const { unreadCount } = getVisibleNotificationsForUser(req.user!, 1);
    res.json({ ok: true, unreadCount });
  });

  // ---------------- SUPPORT TICKETS (USER & ADMIN) ----------------
  const createSupportTicketHandler = (req: AuthenticatedRequest, res: Response): void => {
    const rawSubject = sanitizeSupportText(req.body?.subject);
    const rawMessage = sanitizeSupportText(req.body?.message);

    if (rawSubject.length > 150) {
      res.status(400).json({ code: 'SUPPORT_SUBJECT_TOO_LONG', error: 'Tiêu đề yêu cầu tối đa 150 ký tự.' });
      return;
    }
    if (rawMessage.length < 10 || rawMessage.length > 2000) {
      res.status(400).json({
        code: 'SUPPORT_MESSAGE_INVALID_LENGTH',
        error: 'Nội dung yêu cầu hỗ trợ cần từ 10 đến 2000 ký tự.',
      });
      return;
    }

    // Persistent rate limit: max 5 tickets per hour per user account
    const recentCountRow = db
      .prepare(
        "SELECT COUNT(*) as cnt FROM support_tickets WHERE user_id = ? AND created_at >= datetime('now', '-1 hour')"
      )
      .get(req.user!.id) as { cnt: number };
    if (recentCountRow.cnt >= 5) {
      res.status(429).json({
        code: 'SUPPORT_RATE_LIMITED',
        error: 'Bạn đã gửi tối đa 5 yêu cầu hỗ trợ trong 1 giờ. Vui lòng thử lại sau.',
      });
      return;
    }

    const finalSubject = rawSubject || rawMessage.replace(/\s+/g, ' ').slice(0, 50);

    let createdTicketId = 0;
    db.transaction(() => {
      const ticketInfo = db
        .prepare(
          `INSERT INTO support_tickets (user_id, subject, status, priority, unread_for_admin, unread_for_user)
           VALUES (?, ?, 'open', 'normal', 1, 0)`
        )
        .run(req.user!.id, finalSubject);
      createdTicketId = Number(ticketInfo.lastInsertRowid);

      db.prepare(
        `INSERT INTO support_messages (ticket_id, sender_id, sender_role, content)
         VALUES (?, ?, 'user', ?)`
      ).run(createdTicketId, req.user!.id, rawMessage);

      // Keep legacy table in sync if inspected
      db.prepare('INSERT INTO support_requests (user_id, subject, message) VALUES (?, ?, ?)').run(
        req.user!.id,
        finalSubject,
        rawMessage
      );
    })();

    const createdTicket = db
      .prepare(
        `SELECT t.*,
                (SELECT COUNT(*) FROM support_messages m WHERE m.ticket_id = t.id) as message_count,
                (SELECT m.content FROM support_messages m WHERE m.ticket_id = t.id ORDER BY m.id DESC LIMIT 1) as last_message_preview,
                (SELECT m.sender_role FROM support_messages m WHERE m.ticket_id = t.id ORDER BY m.id DESC LIMIT 1) as last_sender_role
         FROM support_tickets t
         WHERE t.id = ?`
      )
      .get(createdTicketId);

    void notifyAdminsNewTicket({
      ticketId: createdTicketId,
      subject: finalSubject,
      senderName: req.user!.full_name,
      senderUsername: req.user!.username,
      senderRole: req.user!.role,
      preview: rawMessage,
    });

    const adminRecipients = getActiveAdminIds().filter((id) => id !== req.user!.id);
    createNotificationsForUsers(adminRecipients, {
      type: 'support_ticket',
      title: `Phiếu hỗ trợ mới: ${finalSubject}`,
      body: `${req.user!.full_name}: ${rawMessage.slice(0, 120)}`,
      link: `/admin/support?ticketId=${createdTicketId}`,
    });

    res.status(201).json({
      ok: true,
      code: 'SUPPORT_SENT',
      id: createdTicketId,
      ticket: createdTicket,
      message: 'Đã gửi yêu cầu hỗ trợ thành công. Chúng tôi sẽ phản hồi sớm nhất.',
    });
  };

  app.post('/api/support/requests', requireAuth, createSupportTicketHandler);
  app.post('/api/support/tickets', requireAuth, createSupportTicketHandler);

  app.get('/api/support/unread-count', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const row = db
      .prepare('SELECT COUNT(*) as cnt FROM support_tickets WHERE user_id = ? AND unread_for_user = 1')
      .get(req.user!.id) as { cnt: number };
    res.json({ unreadCount: row.cnt || 0 });
  });

  app.get('/api/support/tickets', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const tickets = db
      .prepare(
        `SELECT t.id, t.user_id, t.subject, t.status, t.priority, t.created_at, t.updated_at,
                t.last_message_at, t.unread_for_admin, t.unread_for_user,
                (SELECT COUNT(*) FROM support_messages m WHERE m.ticket_id = t.id) as message_count,
                (SELECT m.content FROM support_messages m WHERE m.ticket_id = t.id ORDER BY m.id DESC LIMIT 1) as last_message_preview,
                (SELECT m.sender_role FROM support_messages m WHERE m.ticket_id = t.id ORDER BY m.id DESC LIMIT 1) as last_sender_role
         FROM support_tickets t
         WHERE t.user_id = ?
         ORDER BY t.unread_for_user DESC, t.last_message_at DESC, t.id DESC`
      )
      .all(req.user!.id);

    res.json({ tickets });
  });

  app.get('/api/support/tickets/:id', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const ticketId = Number(req.params.id);
    if (!Number.isInteger(ticketId) || ticketId <= 0) {
      res.status(400).json({ code: 'SUPPORT_TICKET_NOT_FOUND', error: 'Mã phiếu hỗ trợ không hợp lệ.' });
      return;
    }

    const ticket = db.prepare('SELECT * FROM support_tickets WHERE id = ?').get(ticketId) as
      | { id: number; user_id: number; unread_for_user: number }
      | undefined;

    if (!ticket) {
      res.status(404).json({ code: 'SUPPORT_TICKET_NOT_FOUND', error: 'Không tìm thấy phiếu hỗ trợ.' });
      return;
    }

    // Strict ownership check: users can NEVER read another user's ticket
    if (ticket.user_id !== req.user!.id) {
      res.status(403).json({ code: 'AUTH_FORBIDDEN', error: 'Bạn không có quyền xem phiếu hỗ trợ này.' });
      return;
    }

    if (ticket.unread_for_user === 1) {
      db.prepare('UPDATE support_tickets SET unread_for_user = 0 WHERE id = ?').run(ticketId);
    }

    const refreshedTicket = db.prepare('SELECT * FROM support_tickets WHERE id = ?').get(ticketId);
    const messages = db
      .prepare(
        `SELECT m.id, m.ticket_id, m.sender_id, m.sender_role, m.content, m.created_at,
                u.full_name as sender_name, u.username as sender_username, u.avatar_url as sender_avatar_url
         FROM support_messages m
         JOIN users u ON u.id = m.sender_id
         WHERE m.ticket_id = ?
         ORDER BY m.id ASC`
      )
      .all(ticketId);

    const unreadRow = db
      .prepare('SELECT COUNT(*) as cnt FROM support_tickets WHERE user_id = ? AND unread_for_user = 1')
      .get(req.user!.id) as { cnt: number };

    res.json({
      ticket: refreshedTicket,
      messages,
      unreadCount: unreadRow.cnt || 0,
    });
  });

  app.post('/api/support/tickets/:id/messages', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const ticketId = Number(req.params.id);
    if (!Number.isInteger(ticketId) || ticketId <= 0) {
      res.status(400).json({ code: 'SUPPORT_TICKET_NOT_FOUND', error: 'Mã phiếu hỗ trợ không hợp lệ.' });
      return;
    }

    const ticket = db.prepare('SELECT * FROM support_tickets WHERE id = ?').get(ticketId) as
      | { id: number; user_id: number; subject: string; status: string }
      | undefined;

    if (!ticket) {
      res.status(404).json({ code: 'SUPPORT_TICKET_NOT_FOUND', error: 'Không tìm thấy phiếu hỗ trợ.' });
      return;
    }

    if (ticket.user_id !== req.user!.id) {
      res.status(403).json({ code: 'AUTH_FORBIDDEN', error: 'Bạn không có quyền gửi tin nhắn vào phiếu này.' });
      return;
    }

    if (ticket.status === 'closed') {
      res.status(400).json({ code: 'SUPPORT_TICKET_CLOSED', error: 'Phiếu hỗ trợ này đã được đóng.' });
      return;
    }

    const content = sanitizeSupportText(req.body?.content);
    if (content.length < 1 || content.length > 2000) {
      res.status(400).json({
        code: 'SUPPORT_INVALID_REPLY',
        error: 'Nội dung phản hồi cần từ 1 đến 2000 ký tự.',
      });
      return;
    }

    const replyBurstRow = db
      .prepare(
        `SELECT COUNT(*) as cnt
         FROM support_messages
         WHERE sender_id = ? AND sender_role = 'user' AND created_at >= datetime('now', '-10 minutes')`
      )
      .get(req.user!.id) as { cnt: number };
    if (replyBurstRow.cnt >= 30) {
      res.status(429).json({
        code: 'SUPPORT_REPLY_RATE_LIMITED',
        error: 'Bạn đang gửi tin nhắn quá nhanh. Vui lòng đợi vài phút.',
      });
      return;
    }

    let newMessageId = 0;
    db.transaction(() => {
      const info = db
        .prepare(
          `INSERT INTO support_messages (ticket_id, sender_id, sender_role, content)
           VALUES (?, ?, 'user', ?)`
        )
        .run(ticketId, req.user!.id, content);
      newMessageId = Number(info.lastInsertRowid);

      db.prepare(
        `UPDATE support_tickets
         SET status = 'open',
             unread_for_admin = 1,
             unread_for_user = 0,
             updated_at = datetime('now'),
             last_message_at = datetime('now')
         WHERE id = ?`
      ).run(ticketId);
    })();

    const updatedTicket = db.prepare('SELECT * FROM support_tickets WHERE id = ?').get(ticketId);
    const createdMessage = db
      .prepare(
        `SELECT m.id, m.ticket_id, m.sender_id, m.sender_role, m.content, m.created_at,
                u.full_name as sender_name, u.username as sender_username, u.avatar_url as sender_avatar_url
         FROM support_messages m
         JOIN users u ON u.id = m.sender_id
         WHERE m.id = ?`
      )
      .get(newMessageId);

    const adminRecipients = getActiveAdminIds().filter((id) => id !== req.user!.id);
    createNotificationsForUsers(adminRecipients, {
      type: 'support_message',
      title: `Tin nhắn hỗ trợ mới: ${ticket.subject}`,
      body: `${req.user!.full_name}: ${content.slice(0, 120)}`,
      link: `/admin/support?ticketId=${ticketId}`,
    });

    res.status(201).json({ ok: true, ticket: updatedTicket, message: createdMessage });
  });

  app.post('/api/support/tickets/:id/close', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const ticketId = Number(req.params.id);
    if (!Number.isInteger(ticketId) || ticketId <= 0) {
      res.status(400).json({ code: 'SUPPORT_TICKET_NOT_FOUND', error: 'Mã phiếu hỗ trợ không hợp lệ.' });
      return;
    }

    const ticket = db.prepare('SELECT id, user_id, status FROM support_tickets WHERE id = ?').get(ticketId) as
      | { id: number; user_id: number; status: string }
      | undefined;

    if (!ticket) {
      res.status(404).json({ code: 'SUPPORT_TICKET_NOT_FOUND', error: 'Không tìm thấy phiếu hỗ trợ.' });
      return;
    }

    if (ticket.user_id !== req.user!.id) {
      res.status(403).json({ code: 'AUTH_FORBIDDEN', error: 'Bạn không có quyền đóng phiếu hỗ trợ này.' });
      return;
    }

    db.prepare(
      `UPDATE support_tickets
       SET status = 'closed',
           unread_for_user = 0,
           updated_at = datetime('now')
       WHERE id = ?`
    ).run(ticketId);

    const updatedTicket = db.prepare('SELECT * FROM support_tickets WHERE id = ?').get(ticketId);
    res.json({ ok: true, ticket: updatedTicket });
  });

  // ---------------- ADMIN: SUPPORT INBOX ----------------
  app.get('/api/admin/support/unread-count', requireAuth, requireRole('admin'), (_req: AuthenticatedRequest, res: Response) => {
    const row = db
      .prepare('SELECT COUNT(*) as cnt FROM support_tickets WHERE unread_for_admin = 1')
      .get() as { cnt: number };
    res.json({ unreadCount: row.cnt || 0 });
  });

  app.get('/api/admin/support/tickets', requireAuth, requireRole('admin'), (req: AuthenticatedRequest, res: Response) => {
    const q = typeof req.query?.q === 'string' ? req.query.q.trim().toLowerCase() : '';
    const statusFilter = typeof req.query?.status === 'string' ? req.query.status : 'all';
    const roleFilter = typeof req.query?.role === 'string' ? req.query.role : 'all';
    const sortParam = typeof req.query?.sort === 'string' ? req.query.sort : 'newest';

    const whereClauses: string[] = [];
    const params: Array<string | number> = [];

    if (statusFilter === 'unread') {
      whereClauses.push('t.unread_for_admin = 1');
    } else if (statusFilter === 'open' || statusFilter === 'answered' || statusFilter === 'closed') {
      whereClauses.push('t.status = ?');
      params.push(statusFilter);
    }

    if (roleFilter === 'teacher' || roleFilter === 'student') {
      whereClauses.push('u.role = ?');
      params.push(roleFilter);
    }

    if (q) {
      const normalizedQ = q.startsWith('#') ? q.slice(1).trim() : q;
      const numericId = /^\d+$/.test(normalizedQ) ? Number(normalizedQ) : null;
      const likePattern = `%${q}%`;
      if (numericId !== null) {
        whereClauses.push(
          `(t.id = ? OR LOWER(t.subject) LIKE ? OR LOWER(u.full_name) LIKE ? OR LOWER(u.username) LIKE ? OR EXISTS (SELECT 1 FROM support_messages m WHERE m.ticket_id = t.id AND LOWER(m.content) LIKE ?))`
        );
        params.push(numericId, likePattern, likePattern, likePattern, likePattern);
      } else {
        whereClauses.push(
          `(LOWER(t.subject) LIKE ? OR LOWER(u.full_name) LIKE ? OR LOWER(u.username) LIKE ? OR EXISTS (SELECT 1 FROM support_messages m WHERE m.ticket_id = t.id AND LOWER(m.content) LIKE ?))`
        );
        params.push(likePattern, likePattern, likePattern, likePattern);
      }
    }

    const whereSql = whereClauses.length > 0 ? `WHERE ${whereClauses.join(' AND ')}` : '';
    const orderSql =
      sortParam === 'unread_first'
        ? 'ORDER BY t.unread_for_admin DESC, t.last_message_at DESC, t.id DESC'
        : sortParam === 'priority_high'
          ? `ORDER BY CASE t.priority WHEN 'high' THEN 0 WHEN 'normal' THEN 1 ELSE 2 END ASC, t.unread_for_admin DESC, t.last_message_at DESC, t.id DESC`
          : 'ORDER BY t.last_message_at DESC, t.id DESC';

    const tickets = db
      .prepare(
        `SELECT t.id, t.user_id, t.subject, t.status, t.priority, t.created_at, t.updated_at,
                t.last_message_at, t.unread_for_admin, t.unread_for_user,
                u.username as user_username, u.full_name as user_full_name, u.role as user_role,
                u.avatar_url as user_avatar_url, u.email as user_email, u.unit as user_unit,
                (SELECT COUNT(*) FROM support_messages m WHERE m.ticket_id = t.id) as message_count,
                (SELECT m.content FROM support_messages m WHERE m.ticket_id = t.id ORDER BY m.id DESC LIMIT 1) as last_message_preview,
                (SELECT m.sender_role FROM support_messages m WHERE m.ticket_id = t.id ORDER BY m.id DESC LIMIT 1) as last_sender_role
         FROM support_tickets t
         JOIN users u ON u.id = t.user_id
         ${whereSql}
         ${orderSql}`
      )
      .all(...params);

    const stats = db
      .prepare(
        `SELECT
           COUNT(*) as total,
           COALESCE(SUM(CASE WHEN unread_for_admin = 1 THEN 1 ELSE 0 END), 0) as unread,
           COALESCE(SUM(CASE WHEN status = 'open' THEN 1 ELSE 0 END), 0) as open,
           COALESCE(SUM(CASE WHEN status = 'closed' AND date(updated_at) = date('now') THEN 1 ELSE 0 END), 0) as closedToday
         FROM support_tickets`
      )
      .get() as { total: number; unread: number; open: number; closedToday: number };

    res.json({ tickets, stats });
  });

  app.get('/api/admin/support/tickets/:id', requireAuth, requireRole('admin'), (req: AuthenticatedRequest, res: Response) => {
    const ticketId = Number(req.params.id);
    if (!Number.isInteger(ticketId) || ticketId <= 0) {
      res.status(400).json({ code: 'SUPPORT_TICKET_NOT_FOUND', error: 'Mã phiếu hỗ trợ không hợp lệ.' });
      return;
    }

    const existing = db.prepare('SELECT id, unread_for_admin FROM support_tickets WHERE id = ?').get(ticketId) as
      | { id: number; unread_for_admin: number }
      | undefined;
    if (!existing) {
      res.status(404).json({ code: 'SUPPORT_TICKET_NOT_FOUND', error: 'Không tìm thấy phiếu hỗ trợ.' });
      return;
    }

    if (existing.unread_for_admin === 1) {
      db.prepare('UPDATE support_tickets SET unread_for_admin = 0 WHERE id = ?').run(ticketId);
    }

    const ticket = db
      .prepare(
        `SELECT t.*,
                u.username as user_username, u.full_name as user_full_name, u.role as user_role,
                u.avatar_url as user_avatar_url, u.email as user_email, u.unit as user_unit
         FROM support_tickets t
         JOIN users u ON u.id = t.user_id
         WHERE t.id = ?`
      )
      .get(ticketId);

    const messages = db
      .prepare(
        `SELECT m.id, m.ticket_id, m.sender_id, m.sender_role, m.content, m.created_at,
                u.full_name as sender_name, u.username as sender_username, u.avatar_url as sender_avatar_url
         FROM support_messages m
         JOIN users u ON u.id = m.sender_id
         WHERE m.ticket_id = ?
         ORDER BY m.id ASC`
      )
      .all(ticketId);

    const unreadRow = db
      .prepare('SELECT COUNT(*) as cnt FROM support_tickets WHERE unread_for_admin = 1')
      .get() as { cnt: number };

    res.json({ ticket, messages, unreadCount: unreadRow.cnt || 0 });
  });

  app.post('/api/admin/support/tickets/:id/messages', requireAuth, requireRole('admin'), (req: AuthenticatedRequest, res: Response) => {
    const ticketId = Number(req.params.id);
    if (!Number.isInteger(ticketId) || ticketId <= 0) {
      res.status(400).json({ code: 'SUPPORT_TICKET_NOT_FOUND', error: 'Mã phiếu hỗ trợ không hợp lệ.' });
      return;
    }

    const ticket = db
      .prepare(
        `SELECT t.id, t.user_id, t.subject, u.email, u.full_name, u.preferences_json
         FROM support_tickets t
         JOIN users u ON u.id = t.user_id
         WHERE t.id = ?`
      )
      .get(ticketId) as
      | { id: number; user_id: number; subject: string; email: string; full_name: string; preferences_json: string }
      | undefined;

    if (!ticket) {
      res.status(404).json({ code: 'SUPPORT_TICKET_NOT_FOUND', error: 'Không tìm thấy phiếu hỗ trợ.' });
      return;
    }

    const content = sanitizeSupportText(req.body?.content);
    if (content.length < 1 || content.length > 2000) {
      res.status(400).json({
        code: 'SUPPORT_INVALID_REPLY',
        error: 'Nội dung trả lời cần từ 1 đến 2000 ký tự.',
      });
      return;
    }

    let newMessageId = 0;
    db.transaction(() => {
      const info = db
        .prepare(
          `INSERT INTO support_messages (ticket_id, sender_id, sender_role, content)
           VALUES (?, ?, 'admin', ?)`
        )
        .run(ticketId, req.user!.id, content);
      newMessageId = Number(info.lastInsertRowid);

      db.prepare(
        `UPDATE support_tickets
         SET status = 'answered',
             unread_for_admin = 0,
             unread_for_user = 1,
             updated_at = datetime('now'),
             last_message_at = datetime('now')
         WHERE id = ?`
      ).run(ticketId);
    })();

    const updatedTicket = db
      .prepare(
        `SELECT t.*,
                u.username as user_username, u.full_name as user_full_name, u.role as user_role,
                u.avatar_url as user_avatar_url, u.email as user_email, u.unit as user_unit
         FROM support_tickets t
         JOIN users u ON u.id = t.user_id
         WHERE t.id = ?`
      )
      .get(ticketId);

    const createdMessage = db
      .prepare(
        `SELECT m.id, m.ticket_id, m.sender_id, m.sender_role, m.content, m.created_at,
                u.full_name as sender_name, u.username as sender_username, u.avatar_url as sender_avatar_url
         FROM support_messages m
         JOIN users u ON u.id = m.sender_id
         WHERE m.id = ?`
      )
      .get(newMessageId);

    if (ticket.email) {
      void notifyUserAdminReply({
        ticketId,
        subject: ticket.subject,
        recipientEmail: ticket.email,
        recipientName: ticket.full_name,
        recipientPreferencesJson: ticket.preferences_json,
        replyContent: content,
      });
    }

    logActivity({
      actorId: req.user!.id,
      actorUsername: req.user!.username,
      actorName: req.user!.full_name,
      actorRole: req.user!.role,
      category: 'support',
      action: 'SUPPORT_REPLY',
      targetType: 'support_ticket',
      targetId: ticketId,
      targetLabel: ticket.subject,
      details: `Trả lời phiếu hỗ trợ #${ticketId}`,
      ipAddress: getClientIp(req),
    });

    if (ticket.user_id !== req.user!.id) {
      createNotificationsForUsers([ticket.user_id], {
        type: 'support_reply',
        title: `Phản hồi hỗ trợ: ${ticket.subject}`,
        body: `${req.user!.full_name}: ${content.slice(0, 120)}`,
        link: `/support?ticketId=${ticketId}`,
      });
    }

    res.status(201).json({ ok: true, ticket: updatedTicket, message: createdMessage });
  });

  app.patch('/api/admin/support/tickets/:id', requireAuth, requireRole('admin'), (req: AuthenticatedRequest, res: Response) => {
    const ticketId = Number(req.params.id);
    if (!Number.isInteger(ticketId) || ticketId <= 0) {
      res.status(400).json({ code: 'SUPPORT_TICKET_NOT_FOUND', error: 'Mã phiếu hỗ trợ không hợp lệ.' });
      return;
    }

    const existing = db.prepare('SELECT id, status, priority, unread_for_admin FROM support_tickets WHERE id = ?').get(ticketId) as
      | { id: number; status: string; priority: string; unread_for_admin: number }
      | undefined;
    if (!existing) {
      res.status(404).json({ code: 'SUPPORT_TICKET_NOT_FOUND', error: 'Không tìm thấy phiếu hỗ trợ.' });
      return;
    }

    const nextStatus =
      req.body?.status !== undefined ? String(req.body.status) : existing.status;
    const nextPriority =
      req.body?.priority !== undefined ? String(req.body.priority) : existing.priority;
    const nextUnreadAdmin =
      req.body?.unread_for_admin !== undefined
        ? req.body.unread_for_admin ? 1 : 0
        : existing.unread_for_admin;

    if (!['open', 'answered', 'closed'].includes(nextStatus)) {
      res.status(400).json({ error: 'Trạng thái phiếu không hợp lệ.' });
      return;
    }
    if (!['low', 'normal', 'high'].includes(nextPriority)) {
      res.status(400).json({ error: 'Mức ưu tiên không hợp lệ.' });
      return;
    }

    db.prepare(
      `UPDATE support_tickets
       SET status = ?, priority = ?, unread_for_admin = ?, updated_at = datetime('now')
       WHERE id = ?`
    ).run(nextStatus, nextPriority, nextUnreadAdmin, ticketId);

    const updatedTicket = db
      .prepare(
        `SELECT t.*,
                u.username as user_username, u.full_name as user_full_name, u.role as user_role,
                u.avatar_url as user_avatar_url, u.email as user_email, u.unit as user_unit
         FROM support_tickets t
         JOIN users u ON u.id = t.user_id
         WHERE t.id = ?`
      )
      .get(ticketId);

    res.json({ ok: true, ticket: updatedTicket });
  });

  app.delete('/api/admin/support/tickets/:id', requireAuth, requireRole('admin'), (req: AuthenticatedRequest, res: Response) => {
    const ticketId = Number(req.params.id);
    if (!Number.isInteger(ticketId) || ticketId <= 0) {
      res.status(400).json({ code: 'SUPPORT_TICKET_NOT_FOUND', error: 'Mã phiếu hỗ trợ không hợp lệ.' });
      return;
    }

    const info = db.prepare('DELETE FROM support_tickets WHERE id = ?').run(ticketId);
    if (info.changes === 0) {
      res.status(404).json({ code: 'SUPPORT_TICKET_NOT_FOUND', error: 'Không tìm thấy phiếu hỗ trợ.' });
      return;
    }

    logActivity({
      actorId: req.user!.id,
      actorUsername: req.user!.username,
      actorName: req.user!.full_name,
      actorRole: req.user!.role,
      category: 'support',
      action: 'SUPPORT_TICKET_DELETE',
      targetType: 'support_ticket',
      targetId: ticketId,
      targetLabel: `#${ticketId}`,
      details: `Xóa phiếu hỗ trợ #${ticketId}`,
      ipAddress: getClientIp(req),
    });

    res.json({ ok: true });
  });

  app.get('/api/admin/support/canned-replies', requireAuth, requireRole('admin'), (_req: AuthenticatedRequest, res: Response) => {
    const replies = db
      .prepare('SELECT id, title, content, created_by, created_at FROM support_canned_replies ORDER BY id ASC')
      .all();
    res.json({ replies });
  });

  app.post('/api/admin/support/canned-replies', requireAuth, requireRole('admin'), (req: AuthenticatedRequest, res: Response) => {
    const title = sanitizeSupportText(req.body?.title);
    const content = sanitizeSupportText(req.body?.content);

    if (title.length < 1 || title.length > 80 || content.length < 2 || content.length > 1000) {
      res.status(400).json({
        code: 'SUPPORT_CANNED_INVALID',
        error: 'Tiêu đề mẫu (1–80 ký tự) và nội dung mẫu (2–1000 ký tự) không hợp lệ.',
      });
      return;
    }

    const info = db
      .prepare('INSERT INTO support_canned_replies (title, content, created_by) VALUES (?, ?, ?)')
      .run(title, content, req.user!.id);

    const created = db
      .prepare('SELECT id, title, content, created_by, created_at FROM support_canned_replies WHERE id = ?')
      .get(info.lastInsertRowid);

    res.status(201).json({ ok: true, reply: created });
  });

  app.delete('/api/admin/support/canned-replies/:id', requireAuth, requireRole('admin'), (req: AuthenticatedRequest, res: Response) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'ID mẫu câu trả lời không hợp lệ.' });
      return;
    }
    const info = db.prepare('DELETE FROM support_canned_replies WHERE id = ?').run(id);
    if (info.changes === 0) {
      res.status(404).json({ error: 'Không tìm thấy mẫu câu trả lời.' });
      return;
    }
    res.json({ ok: true });
  });

  // ---------------- ADMIN: USERS & BACKUP ----------------
  app.get('/api/admin/pending-count', requireAuth, requireRole('admin'), (_req: AuthenticatedRequest, res: Response) => {
    const row = db.prepare("SELECT COUNT(*) as cnt FROM users WHERE status = 'pending'").get() as { cnt: number };
    res.json({ pendingCount: row.cnt });
  });

  app.get('/api/admin/users', requireAuth, requireRole('admin'), (_req: AuthenticatedRequest, res: Response) => {
    const users = db
      .prepare(
        `SELECT id, username, full_name, email, phone, unit, avatar_url, role, status, created_at
         FROM users
         ORDER BY CASE WHEN status = 'pending' THEN 0 ELSE 1 END, id DESC`
      )
      .all();
    res.json({ users });
  });

  app.post('/api/admin/users', requireAuth, requireRole('admin'), (req: AuthenticatedRequest, res: Response) => {
    const username = typeof req.body?.username === 'string' ? req.body.username.trim().toLowerCase() : '';
    const fullName = typeof req.body?.full_name === 'string' ? req.body.full_name.trim() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().slice(0, 120) : '';
    const phone = typeof req.body?.phone === 'string' ? req.body.phone.trim().slice(0, 32) : '';
    const unit = typeof req.body?.unit === 'string' ? req.body.unit.trim().slice(0, 120) : '';
    const role = req.body?.role as UserRole;

    if (!/^[a-z0-9_.-]{3,32}$/.test(username)) {
      res.status(400).json({ error: 'Tên đăng nhập gồm 3–32 ký tự chữ thường, số hoặc _.-' });
      return;
    }
    if (fullName.length < 2 || password.length < 6) {
      res.status(400).json({ error: 'Họ tên tối thiểu 2 ký tự và mật khẩu tối thiểu 6 ký tự.' });
      return;
    }
    if (!['admin', 'teacher', 'student'].includes(role)) {
      res.status(400).json({ error: 'Vai trò không hợp lệ.' });
      return;
    }
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      res.status(400).json({ error: 'Định dạng email không hợp lệ.' });
      return;
    }

    const exists = db.prepare('SELECT id FROM users WHERE username = ?').get(username);
    if (exists) {
      res.status(409).json({ error: 'Tên đăng nhập đã tồn tại.' });
      return;
    }

    const info = db
      .prepare(
        "INSERT INTO users (username, password_hash, full_name, email, phone, unit, role, status) VALUES (?, ?, ?, ?, ?, ?, ?, 'active')"
      )
      .run(username, hashPassword(password), fullName, email, phone, unit, role);

    const created = db
      .prepare('SELECT id, username, full_name, email, phone, unit, avatar_url, role, status, created_at FROM users WHERE id = ?')
      .get(info.lastInsertRowid);

    logActivity({
      actorId: req.user!.id,
      actorUsername: req.user!.username,
      actorName: req.user!.full_name,
      actorRole: req.user!.role,
      category: 'users',
      action: 'USER_CREATE',
      targetType: 'user',
      targetId: Number(info.lastInsertRowid),
      targetLabel: `${fullName} (${username})`,
      details: `Tạo tài khoản mới với vai trò ${role}`,
      ipAddress: getClientIp(req),
    });

    res.status(201).json({ user: created });
  });

  app.post('/api/admin/users/bulk-csv', requireAuth, requireRole('admin'), (req: AuthenticatedRequest, res: Response) => {
    const csvText = typeof req.body?.csv === 'string' ? req.body.csv : '';
    if (!csvText.trim()) {
      res.status(400).json({ error: 'Nội dung CSV trống.' });
      return;
    }

    const rows = parseCsvRows(csvText);
    if (rows.length < 2) {
      res.status(400).json({ error: 'CSV cần có dòng tiêu đề và ít nhất 1 tài khoản.' });
      return;
    }

    const header = rows[0].map((h) => h.toLowerCase());
    const idxUsername = header.indexOf('username') >= 0 ? header.indexOf('username') : 0;
    const idxFullName = header.indexOf('full_name') >= 0 ? header.indexOf('full_name') : 1;
    const idxPassword = header.indexOf('password') >= 0 ? header.indexOf('password') : 2;
    const idxRole = header.indexOf('role') >= 0 ? header.indexOf('role') : 3;

    let createdCount = 0;
    const errors: string[] = [];
    const checkExists = db.prepare('SELECT id FROM users WHERE username = ?');
    const insertUser = db.prepare(
      "INSERT INTO users (username, password_hash, full_name, role, status) VALUES (?, ?, ?, ?, 'active')"
    );

    const tx = db.transaction(() => {
      for (let i = 1; i < rows.length; i++) {
        const cols = rows[i];
        const username = (cols[idxUsername] || '').trim().toLowerCase();
        const fullName = (cols[idxFullName] || '').trim();
        const password = cols[idxPassword] || '';
        const roleRaw = (cols[idxRole] || 'student').trim().toLowerCase();
        const role = roleRaw === 'teacher' || roleRaw === 'giaovien' ? 'teacher' : roleRaw === 'admin' ? 'admin' : 'student';

        if (!/^[a-z0-9_.-]{3,32}$/.test(username) || fullName.length < 2 || password.length < 6) {
          errors.push(`Dòng ${i + 1}: username/họ tên/mật khẩu không hợp lệ.`);
          continue;
        }
        if (checkExists.get(username)) {
          errors.push(`Dòng ${i + 1}: tài khoản "${username}" đã tồn tại.`);
          continue;
        }
        insertUser.run(username, hashPassword(password), fullName, role);
        createdCount++;
      }
    });

    tx();

    logActivity({
      actorId: req.user!.id,
      actorUsername: req.user!.username,
      actorName: req.user!.full_name,
      actorRole: req.user!.role,
      category: 'users',
      action: 'USER_BULK_IMPORT',
      targetType: 'users',
      targetLabel: `CSV (${createdCount} tài khoản)`,
      details: `Nhập hàng loạt: thành công ${createdCount}, bỏ qua ${errors.length}`,
      ipAddress: getClientIp(req),
    });

    res.json({ createdCount, errors });
  });

  app.patch('/api/admin/users/:id', requireAuth, requireRole('admin'), (req: AuthenticatedRequest, res: Response) => {
    const targetId = Number(req.params.id);
    if (!Number.isInteger(targetId)) {
      res.status(400).json({ error: 'ID người dùng không hợp lệ.' });
      return;
    }

    const existing = db.prepare('SELECT id, username, full_name, role, status FROM users WHERE id = ?').get(targetId) as
      | { id: number; username: string; full_name: string; role: UserRole; status: string }
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Không tìm thấy người dùng.' });
      return;
    }

    const hasFullName = req.body?.full_name !== undefined;
    const fullName = typeof req.body?.full_name === 'string' ? req.body.full_name.trim() : '';
    const hasEmail = req.body?.email !== undefined;
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().slice(0, 120) : '';
    const hasPhone = req.body?.phone !== undefined;
    const phone = typeof req.body?.phone === 'string' ? req.body.phone.trim().slice(0, 32) : '';
    const hasUnit = req.body?.unit !== undefined;
    const unit = typeof req.body?.unit === 'string' ? req.body.unit.trim().slice(0, 120) : '';
    const role = req.body?.role as UserRole | undefined;
    const status = req.body?.status as string | undefined;
    const newPassword = typeof req.body?.password === 'string' ? req.body.password : '';

    if (hasFullName && fullName.length < 2) {
      res.status(400).json({ error: 'Họ tên phải có ít nhất 2 ký tự.' });
      return;
    }
    if (hasEmail && email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      res.status(400).json({ error: 'Định dạng email không hợp lệ.' });
      return;
    }
    if (role && !['admin', 'teacher', 'student'].includes(role)) {
      res.status(400).json({ error: 'Vai trò không hợp lệ.' });
      return;
    }
    if (status && !['active', 'pending', 'rejected'].includes(status)) {
      res.status(400).json({ error: 'Trạng thái tài khoản không hợp lệ.' });
      return;
    }
    if (targetId === req.user!.id && ((role && role !== 'admin') || (status && status !== 'active'))) {
      res.status(400).json({ error: 'Không thể tự hạ quyền hoặc khóa tài khoản Quản trị viên của chính bạn.' });
      return;
    }
    if (newPassword && newPassword.length < 6) {
      res.status(400).json({ error: 'Mật khẩu mới phải có ít nhất 6 ký tự.' });
      return;
    }

    const changes: string[] = [];
    db.transaction(() => {
      if (hasFullName && fullName) {
        db.prepare('UPDATE users SET full_name = ? WHERE id = ?').run(fullName, targetId);
        changes.push('họ tên');
      }
      if (hasEmail) {
        db.prepare('UPDATE users SET email = ? WHERE id = ?').run(email, targetId);
        changes.push('email');
      }
      if (hasPhone) {
        db.prepare('UPDATE users SET phone = ? WHERE id = ?').run(phone, targetId);
        changes.push('số điện thoại');
      }
      if (hasUnit) {
        db.prepare('UPDATE users SET unit = ? WHERE id = ?').run(unit, targetId);
        changes.push('đơn vị');
      }
      if (role && role !== existing.role) {
        db.prepare('UPDATE users SET role = ? WHERE id = ?').run(role, targetId);
        changes.push(`vai trò (${existing.role} → ${role})`);
      }
      if (status && status !== existing.status) {
        db.prepare('UPDATE users SET status = ? WHERE id = ?').run(status, targetId);
        changes.push(`trạng thái (${existing.status} → ${status})`);
      }
      if (newPassword) {
        db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hashPassword(newPassword), targetId);
        changes.push('đặt lại mật khẩu');
      }
    })();

    const updated = db
      .prepare('SELECT id, username, full_name, email, phone, unit, avatar_url, role, status, created_at FROM users WHERE id = ?')
      .get(targetId);

    logActivity({
      actorId: req.user!.id,
      actorUsername: req.user!.username,
      actorName: req.user!.full_name,
      actorRole: req.user!.role,
      category: 'users',
      action: 'USER_UPDATE',
      targetType: 'user',
      targetId,
      targetLabel: `${fullName || existing.full_name} (${existing.username})`,
      details: changes.length > 0 ? `Cập nhật: ${changes.join(', ')}` : 'Cập nhật thông tin tài khoản',
      ipAddress: getClientIp(req),
    });

    res.json({ user: updated });
  });

  app.get(
    '/api/admin/password-reset-requests',
    requireAuth,
    requireRole('admin'),
    (_req: AuthenticatedRequest, res: Response) => {
      const requests = db
        .prepare(
          `SELECT r.id, r.user_id, r.username, r.status, r.expires_at, r.created_at,
                  u.full_name, u.role
           FROM password_reset_requests r
           JOIN users u ON u.id = r.user_id
           WHERE r.status IN ('pending', 'issued')
           ORDER BY r.id DESC`
        )
        .all();
      res.json({ requests });
    }
  );

  app.post(
    '/api/admin/users/:id/issue-reset-code',
    requireAuth,
    requireRole('admin'),
    (req: AuthenticatedRequest, res: Response) => {
      const targetId = Number(req.params.id);
      if (!Number.isInteger(targetId)) {
        res.status(400).json({ error: 'ID người dùng không hợp lệ.' });
        return;
      }

      const user = db.prepare('SELECT id, username, full_name, preferences_json FROM users WHERE id = ?').get(targetId) as
        | { id: number; username: string; full_name: string; preferences_json: string }
        | undefined;
      if (!user) {
        res.status(404).json({ code: 'USER_NOT_FOUND', error: 'Không tìm thấy người dùng.' });
        return;
      }

      let userPrefLang: string | undefined;
      try {
        const parsed = JSON.parse(user.preferences_json || '{}') as { language?: string };
        userPrefLang = parsed.language;
      } catch {
        userPrefLang = undefined;
      }
      const lang = resolveRequestLang(req, userPrefLang);

      const code = generateResetCode();
      const codeHash = hashPassword(code);

      db.transaction(() => {
        db.prepare(
          "UPDATE password_reset_requests SET status = 'rejected', reset_code_hash = '' WHERE user_id = ? AND status IN ('pending', 'issued')"
        ).run(user.id);
        db.prepare(
          "INSERT INTO password_reset_requests (user_id, username, status, reset_code_hash, expires_at) VALUES (?, ?, 'issued', ?, datetime('now', '+30 minutes'))"
        ).run(user.id, user.username, codeHash);
      })();

      logActivity({
        actorId: req.user!.id,
        actorUsername: req.user!.username,
        actorName: req.user!.full_name,
        actorRole: req.user!.role,
        category: 'users',
        action: 'USER_ISSUE_RESET_CODE',
        targetType: 'user',
        targetId: user.id,
        targetLabel: `${user.full_name} (${user.username})`,
        details: 'Cấp mã đặt lại mật khẩu 1 lần',
        ipAddress: getClientIp(req),
      });

      res.json({
        code,
        username: user.username,
        full_name: user.full_name,
        expiresInMinutes: 30,
        emailNotification: buildLocalizedEmailNotification('password_reset', lang, {
          username: user.username,
          fullName: user.full_name,
          resetCode: code,
        }),
      });
    }
  );

  app.delete(
    '/api/admin/password-reset-requests/:id',
    requireAuth,
    requireRole('admin'),
    (req: AuthenticatedRequest, res: Response) => {
      const reqId = Number(req.params.id);
      if (!Number.isInteger(reqId)) {
        res.status(400).json({ error: 'ID yêu cầu không hợp lệ.' });
        return;
      }
      db.prepare('DELETE FROM password_reset_requests WHERE id = ?').run(reqId);
      res.json({ ok: true });
    }
  );

  app.delete('/api/admin/users/:id', requireAuth, requireRole('admin'), (req: AuthenticatedRequest, res: Response) => {
    const targetId = Number(req.params.id);
    if (!Number.isInteger(targetId) || targetId === req.user!.id) {
      res.status(400).json({ error: 'Không thể xóa tài khoản hiện tại.' });
      return;
    }
    const existing = db.prepare('SELECT id, username, full_name, role FROM users WHERE id = ?').get(targetId) as
      | { id: number; username: string; full_name: string; role: string }
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Không tìm thấy người dùng.' });
      return;
    }
    db.prepare('DELETE FROM users WHERE id = ?').run(targetId);

    logActivity({
      actorId: req.user!.id,
      actorUsername: req.user!.username,
      actorName: req.user!.full_name,
      actorRole: req.user!.role,
      category: 'users',
      action: 'USER_DELETE',
      targetType: 'user',
      targetId,
      targetLabel: `${existing.full_name} (${existing.username})`,
      details: `Xóa tài khoản vai trò ${existing.role}`,
      ipAddress: getClientIp(req),
    });

    res.json({ ok: true });
  });

  app.post('/api/admin/seed-sample', requireAuth, requireRole('admin'), (req: AuthenticatedRequest, res: Response) => {
    const stats = seedAcademicData(req.user!.id);
    if (stats.subjectsCreated > 0) {
      logActivity({
        actorId: req.user!.id,
        actorUsername: req.user!.username,
        actorName: req.user!.full_name,
        actorRole: req.user!.role,
        category: 'backup',
        action: 'SEED_SAMPLE_DATA',
        targetType: 'system',
        targetLabel: 'Dữ liệu mẫu',
        details: `Khởi tạo ${stats.subjectsCreated} môn, ${stats.questionsCreated} câu hỏi, ${stats.examsCreated} đề thi`,
        ipAddress: getClientIp(req),
      });
    }
    res.json({ ok: true, ...stats });
  });

  app.get('/api/admin/backup', requireAuth, requireRole('admin'), (req: AuthenticatedRequest, res: Response) => {
    const snapshot = {
      exported_at: new Date().toISOString(),
      users: db.prepare('SELECT id, username, full_name, email, phone, avatar_url, role, created_at FROM users').all(),
      subjects: db.prepare('SELECT * FROM subjects').all(),
      subject_teachers: db.prepare('SELECT * FROM subject_teachers').all(),
      classes: db.prepare('SELECT * FROM classes').all(),
      class_members: db.prepare('SELECT * FROM class_members').all(),
      exams: db.prepare('SELECT * FROM exams').all(),
      exam_questions: db.prepare('SELECT * FROM exam_questions').all(),
      exam_question_options: db.prepare('SELECT * FROM exam_question_options').all(),
      exam_classes: db.prepare('SELECT * FROM exam_classes').all(),
      attempts: db.prepare('SELECT * FROM attempts').all(),
      attempt_answers: db.prepare('SELECT * FROM attempt_answers').all(),
      materials: db.prepare('SELECT * FROM materials').all(),
      resource_shares: db.prepare('SELECT * FROM resource_shares').all(),
      support_tickets: db.prepare('SELECT * FROM support_tickets').all(),
      support_messages: db.prepare('SELECT * FROM support_messages').all(),
      support_canned_replies: db.prepare('SELECT * FROM support_canned_replies').all(),
      system_settings: db.prepare('SELECT * FROM system_settings').all(),
      attempt_audit_logs: db.prepare('SELECT * FROM attempt_audit_logs').all(),
    };
    logActivity({
      actorId: req.user!.id,
      actorUsername: req.user!.username,
      actorName: req.user!.full_name,
      actorRole: req.user!.role,
      category: 'backup',
      action: 'BACKUP_DOWNLOAD_JSON',
      targetType: 'backup',
      targetLabel: 'JSON snapshot',
      details: 'Tải xuống bản sao lưu JSON',
      ipAddress: getClientIp(req),
    });
    const fileName = `ntpexion-backup-${new Date().toISOString().slice(0, 10)}.json`;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    res.send(JSON.stringify(snapshot, null, 2));
  });

  app.get('/api/admin/backup/sqlite', requireAuth, requireRole('admin'), async (req: AuthenticatedRequest, res: Response) => {
    const tmpFile = path.resolve(DATA_DIR, `export-${crypto.randomUUID()}.db`);
    try {
      await createSqliteBackupFile(tmpFile);
      logActivity({
        actorId: req.user!.id,
        actorUsername: req.user!.username,
        actorName: req.user!.full_name,
        actorRole: req.user!.role,
        category: 'backup',
        action: 'BACKUP_DOWNLOAD_SQLITE',
        targetType: 'backup',
        targetLabel: 'SQLite .db',
        details: 'Tải xuống bản sao lưu SQLite (.db)',
        ipAddress: getClientIp(req),
      });
      const fileName = `ntpexion-backup-${new Date().toISOString().slice(0, 10)}.db`;
      res.setHeader('Content-Type', 'application/vnd.sqlite3');
      res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
      res.sendFile(tmpFile, () => {
        if (fs.existsSync(tmpFile)) {
          try {
            fs.unlinkSync(tmpFile);
          } catch {
            // ignore
          }
        }
      });
    } catch (err) {
      if (fs.existsSync(tmpFile)) {
        try {
          fs.unlinkSync(tmpFile);
        } catch {
          // ignore
        }
      }
      res.status(500).json({ error: err instanceof Error ? err.message : 'Không thể tạo bản sao lưu SQLite.' });
    }
  });

  app.post(
    '/api/admin/backup/restore-sqlite',
    requireAuth,
    requireRole('admin'),
    handleSqliteFileUpload,
    async (req: AuthenticatedRequest, res: Response) => {
      if (!req.file || !req.file.buffer) {
        res.status(400).json({ error: 'Vui lòng chọn tệp cơ sở dữ liệu SQLite (.db) để khôi phục.' });
        return;
      }
      const ext = path.extname(req.file.originalname || '').toLowerCase();
      if (ext && !['.db', '.sqlite', '.sqlite3'].includes(ext)) {
        res.status(400).json({ error: 'Chỉ hỗ trợ tệp SQLite (.db, .sqlite, .sqlite3).' });
        return;
      }

      const tmpUpload = path.resolve(DATA_DIR, `upload-restore-${crypto.randomUUID()}.db`);
      try {
        fs.writeFileSync(tmpUpload, req.file.buffer);
        const result = await restoreSqliteFromFile(tmpUpload);
        backfillOpenExamNotifications();

        logActivity({
          actorId: req.user!.id,
          actorUsername: req.user!.username,
          actorName: req.user!.full_name,
          actorRole: req.user!.role,
          category: 'backup',
          action: 'BACKUP_RESTORE_SQLITE',
          targetType: 'backup',
          targetLabel: decodeUploadedFilename(req.file.originalname || 'uploaded.db'),
          details: `Khôi phục SQLite (${result.stats.users} tài khoản, ${result.stats.questions} câu hỏi, ${result.stats.exams} đề thi). Bản dự phòng: ${result.preRestoreFilename}`,
          ipAddress: getClientIp(req),
        });

        res.json({ ok: true, ...result });
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Không thể khôi phục tệp SQLite.' });
      } finally {
        if (fs.existsSync(tmpUpload)) {
          try {
            fs.unlinkSync(tmpUpload);
          } catch {
            // ignore
          }
        }
      }
    }
  );

  app.get('/api/admin/backups', requireAuth, requireRole('admin'), (_req: AuthenticatedRequest, res: Response) => {
    res.json({
      config: getAutoBackupConfig(),
      files: listBackupFiles(),
    });
  });

  app.put('/api/admin/backups/config', requireAuth, requireRole('admin'), (req: AuthenticatedRequest, res: Response) => {
    const enabled = Boolean(req.body?.enabled);
    const intervalHours = Number(req.body?.intervalHours);
    const keepCount = Number(req.body?.keepCount);

    if (!Number.isInteger(intervalHours) || intervalHours < 1 || intervalHours > 720) {
      res.status(400).json({ error: 'Chu kỳ sao lưu tự động phải là số nguyên từ 1 đến 720 giờ.' });
      return;
    }
    if (!Number.isInteger(keepCount) || keepCount < 1 || keepCount > 50) {
      res.status(400).json({ error: 'Số bản sao lưu giữ lại phải là số nguyên từ 1 đến 50.' });
      return;
    }

    const config = saveAutoBackupConfig({
      enabled,
      intervalHours,
      keepCount,
      updatedBy: req.user!.id,
    });

    logActivity({
      actorId: req.user!.id,
      actorUsername: req.user!.username,
      actorName: req.user!.full_name,
      actorRole: req.user!.role,
      category: 'backup',
      action: 'AUTO_BACKUP_CONFIG_UPDATE',
      targetType: 'backup_config',
      targetLabel: enabled ? `Bật (${intervalHours}h)` : 'Tắt',
      details: `Sao lưu tự động: ${enabled ? 'Bật' : 'Tắt'}, chu kỳ ${intervalHours} giờ, giữ tối đa ${keepCount} bản`,
      ipAddress: getClientIp(req),
    });

    res.json({ ok: true, config, files: listBackupFiles() });
  });

  app.post('/api/admin/backups/run-now', requireAuth, requireRole('admin'), async (req: AuthenticatedRequest, res: Response) => {
    try {
      const file = await runBackupSnapshot('manual', req.user!.id);
      logActivity({
        actorId: req.user!.id,
        actorUsername: req.user!.username,
        actorName: req.user!.full_name,
        actorRole: req.user!.role,
        category: 'backup',
        action: 'BACKUP_SNAPSHOT_CREATE',
        targetType: 'backup_file',
        targetLabel: file.filename,
        details: `Tạo bản chụp SQLite trên máy chủ (${file.filename})`,
        ipAddress: getClientIp(req),
      });
      res.json({ ok: true, file, files: listBackupFiles(), config: getAutoBackupConfig() });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Không thể tạo bản sao lưu ngay.' });
    }
  });

  app.get('/api/admin/backups/files/:filename', requireAuth, requireRole('admin'), (req: AuthenticatedRequest, res: Response) => {
    const filename = String(req.params.filename || '');
    const resolved = resolveBackupFilePath(filename);
    if (!resolved || !fs.existsSync(resolved)) {
      res.status(404).json({ error: 'Không tìm thấy tệp sao lưu.' });
      return;
    }
    res.setHeader('Content-Type', 'application/vnd.sqlite3');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.sendFile(resolved);
  });

  app.post(
    '/api/admin/backups/restore-file/:filename',
    requireAuth,
    requireRole('admin'),
    async (req: AuthenticatedRequest, res: Response) => {
      const filename = String(req.params.filename || '');
      const resolved = resolveBackupFilePath(filename);
      if (!resolved || !fs.existsSync(resolved)) {
        res.status(404).json({ error: 'Không tìm thấy tệp sao lưu.' });
        return;
      }
      try {
        const result = await restoreSqliteFromFile(resolved);
        backfillOpenExamNotifications();
        logActivity({
          actorId: req.user!.id,
          actorUsername: req.user!.username,
          actorName: req.user!.full_name,
          actorRole: req.user!.role,
          category: 'backup',
          action: 'BACKUP_RESTORE_SAVED',
          targetType: 'backup_file',
          targetLabel: filename,
          details: `Khôi phục từ bản lưu ${filename} (${result.stats.users} tài khoản, ${result.stats.questions} câu hỏi). Bản dự phòng: ${result.preRestoreFilename}`,
          ipAddress: getClientIp(req),
        });
        res.json({ ok: true, ...result, files: listBackupFiles() });
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Không thể khôi phục từ bản sao lưu này.' });
      }
    }
  );

  app.delete('/api/admin/backups/files/:filename', requireAuth, requireRole('admin'), (req: AuthenticatedRequest, res: Response) => {
    const filename = String(req.params.filename || '');
    const resolved = resolveBackupFilePath(filename);
    if (!resolved || !fs.existsSync(resolved)) {
      res.status(404).json({ error: 'Không tìm thấy tệp sao lưu.' });
      return;
    }
    try {
      fs.unlinkSync(resolved);
      logActivity({
        actorId: req.user!.id,
        actorUsername: req.user!.username,
        actorName: req.user!.full_name,
        actorRole: req.user!.role,
        category: 'backup',
        action: 'BACKUP_FILE_DELETE',
        targetType: 'backup_file',
        targetLabel: filename,
        details: `Xóa tệp sao lưu ${filename}`,
        ipAddress: getClientIp(req),
      });
      res.json({ ok: true, files: listBackupFiles() });
    } catch {
      res.status(500).json({ error: 'Không thể xóa tệp sao lưu.' });
    }
  });

  // ---------------- ADMIN: ACTIVITY LOGS ----------------
  app.get('/api/admin/activity-logs', requireAuth, requireRole('admin'), (req: AuthenticatedRequest, res: Response) => {
    const category = typeof req.query.category === 'string' ? req.query.category.trim() : 'all';
    const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
    const dateFrom = typeof req.query.dateFrom === 'string' ? req.query.dateFrom.trim() : '';
    const dateTo = typeof req.query.dateTo === 'string' ? req.query.dateTo.trim() : '';
    const page = Math.max(1, Math.floor(Number(req.query.page) || 1));
    const pageSize = Math.max(10, Math.min(100, Math.floor(Number(req.query.pageSize) || 20)));

    const whereParts: string[] = [];
    const params: Array<string | number> = [];

    if (category && category !== 'all') {
      whereParts.push('category = ?');
      params.push(category);
    }
    if (dateFrom && /^\d{4}-\d{2}-\d{2}$/.test(dateFrom)) {
      whereParts.push('substr(created_at, 1, 10) >= ?');
      params.push(dateFrom);
    }
    if (dateTo && /^\d{4}-\d{2}-\d{2}$/.test(dateTo)) {
      whereParts.push('substr(created_at, 1, 10) <= ?');
      params.push(dateTo);
    }
    if (q) {
      const like = `%${q}%`;
      whereParts.push(
        '(LOWER(actor_username) LIKE ? OR LOWER(actor_name) LIKE ? OR LOWER(action) LIKE ? OR LOWER(target_label) LIKE ? OR LOWER(details) LIKE ?)'
      );
      params.push(like, like, like, like, like);
    }

    const whereSql = whereParts.length > 0 ? `WHERE ${whereParts.join(' AND ')}` : '';
    const totalRow = db
      .prepare(`SELECT COUNT(*) as cnt FROM activity_logs ${whereSql}`)
      .get(...params) as { cnt: number };
    const total = Number(totalRow?.cnt || 0);
    const offset = (page - 1) * pageSize;

    const logs = db
      .prepare(
        `SELECT id, actor_id, actor_username, actor_name, actor_role, category, action,
                target_type, target_id, target_label, details, ip_address, created_at
         FROM activity_logs
         ${whereSql}
         ORDER BY id DESC
         LIMIT ? OFFSET ?`
      )
      .all(...params, pageSize, offset);

    const todayStr = new Date().toISOString().slice(0, 10);
    const stats = db
      .prepare(
        `SELECT
           COUNT(*) as total,
           COALESCE(SUM(CASE WHEN substr(created_at, 1, 10) = ? THEN 1 ELSE 0 END), 0) as today,
           COALESCE(SUM(CASE WHEN actor_role = 'admin' THEN 1 ELSE 0 END), 0) as adminActions,
           COALESCE(SUM(CASE WHEN category IN ('backup', 'settings', 'auth') THEN 1 ELSE 0 END), 0) as securityAndBackup
         FROM activity_logs`
      )
      .get(todayStr) as { total: number; today: number; adminActions: number; securityAndBackup: number };

    res.json({
      logs,
      total,
      page,
      pageSize,
      stats,
    });
  });

  app.get('/api/admin/activity-logs/export', requireAuth, requireRole('admin'), (req: AuthenticatedRequest, res: Response) => {
    const category = typeof req.query.category === 'string' ? req.query.category.trim() : 'all';
    const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
    const dateFrom = typeof req.query.dateFrom === 'string' ? req.query.dateFrom.trim() : '';
    const dateTo = typeof req.query.dateTo === 'string' ? req.query.dateTo.trim() : '';

    const whereParts: string[] = [];
    const params: Array<string | number> = [];

    if (category && category !== 'all') {
      whereParts.push('category = ?');
      params.push(category);
    }
    if (dateFrom && /^\d{4}-\d{2}-\d{2}$/.test(dateFrom)) {
      whereParts.push('substr(created_at, 1, 10) >= ?');
      params.push(dateFrom);
    }
    if (dateTo && /^\d{4}-\d{2}-\d{2}$/.test(dateTo)) {
      whereParts.push('substr(created_at, 1, 10) <= ?');
      params.push(dateTo);
    }
    if (q) {
      const like = `%${q}%`;
      whereParts.push(
        '(LOWER(actor_username) LIKE ? OR LOWER(actor_name) LIKE ? OR LOWER(action) LIKE ? OR LOWER(target_label) LIKE ? OR LOWER(details) LIKE ?)'
      );
      params.push(like, like, like, like, like);
    }

    const whereSql = whereParts.length > 0 ? `WHERE ${whereParts.join(' AND ')}` : '';
    const rows = db
      .prepare(
        `SELECT id, created_at, actor_username, actor_name, actor_role, category, action, target_type, target_id, target_label, details, ip_address
         FROM activity_logs
         ${whereSql}
         ORDER BY id DESC
         LIMIT 5000`
      )
      .all(...params) as Array<Record<string, unknown>>;

    const headers = ['ID', 'Thoi gian', 'Tai khoan', 'Ho ten', 'Vai tro', 'Nhom', 'Hanh dong', 'Doi tuong', 'Chi tiet', 'IP'];
    const csvLines = [
      headers.map((h) => csvSafeCell(h)).join(','),
      ...rows.map((r) =>
        [
          r.id,
          r.created_at,
          r.actor_username,
          r.actor_name,
          r.actor_role,
          r.category,
          r.action,
          r.target_label || `${r.target_type || ''}#${r.target_id || ''}`,
          r.details,
          r.ip_address,
        ]
          .map((cell) => csvSafeCell(cell))
          .join(',')
      ),
    ];

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="activity-logs-${new Date().toISOString().slice(0, 10)}.csv"`);
    res.send(`\uFEFF${csvLines.join('\n')}`);
  });

  // ---------------- PROCTORING SYSTEM SETTINGS & ADMIN RESULT MANAGEMENT ----------------
  app.get('/api/proctoring-config', requireAuth, (_req: AuthenticatedRequest, res: Response) => {
    const cfg = getProctoringPenaltyConfig();
    res.json({
      freeWarnings: cfg.freeWarnings,
      penaltyPerViolation: cfg.penaltyPerViolation,
      violationWeights: cfg.violationWeights,
      autoSubmitEnabled: cfg.autoSubmitEnabled,
      autoSubmitThreshold: cfg.autoSubmitThreshold,
    });
  });

  app.get('/api/admin/settings', requireAuth, requireRole('admin'), (_req: AuthenticatedRequest, res: Response) => {
    const cfg = getProctoringPenaltyConfig();
    res.json(cfg);
  });

  app.put('/api/admin/settings', requireAuth, requireRole('admin'), (req: AuthenticatedRequest, res: Response) => {
    const rawFree = req.body?.freeWarnings;
    const rawPenalty = req.body?.penaltyPerViolation;
    const rawWeights = req.body?.violationWeights;
    const autoSubmitEnabled = Boolean(req.body?.autoSubmitEnabled);
    const rawThreshold = req.body?.autoSubmitThreshold;

    const freeWarnings = Number(rawFree);
    const penaltyPerViolation = Number(rawPenalty);
    const autoSubmitThreshold = rawThreshold === undefined ? 5 : Number(rawThreshold);

    if (!Number.isInteger(freeWarnings) || freeWarnings < 0 || freeWarnings > 50) {
      res.status(400).json({ error: 'Số lần cảnh báo miễn phí phải là số nguyên từ 0 đến 50.' });
      return;
    }
    if (!Number.isFinite(penaltyPerViolation) || penaltyPerViolation < 0 || penaltyPerViolation > 10) {
      res.status(400).json({ error: 'Điểm trừ mỗi lần vi phạm phải từ 0 đến 10.' });
      return;
    }
    if (!Number.isFinite(autoSubmitThreshold) || autoSubmitThreshold < 1 || autoSubmitThreshold > 100) {
      res.status(400).json({ error: 'Ngưỡng tự động nộp bài phải từ 1 đến 100.' });
      return;
    }

    const violationWeights = normalizeViolationWeights(rawWeights);
    const cleanPenalty = Math.round(penaltyPerViolation * 100) / 100;
    const cleanThreshold = Math.round(autoSubmitThreshold * 100) / 100;
    const nowIso = new Date().toISOString();

    db.transaction(() => {
      const upsert = db.prepare(
        `INSERT INTO system_settings (key, value, updated_at, updated_by)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at, updated_by = excluded.updated_by`
      );
      upsert.run('proctoring_free_warnings', String(freeWarnings), nowIso, req.user!.id);
      upsert.run('proctoring_penalty_per_violation', String(cleanPenalty), nowIso, req.user!.id);
      upsert.run('proctoring_violation_weights', JSON.stringify(violationWeights), nowIso, req.user!.id);
      upsert.run('proctoring_auto_submit_enabled', autoSubmitEnabled ? 'true' : 'false', nowIso, req.user!.id);
      upsert.run('proctoring_auto_submit_threshold', String(cleanThreshold), nowIso, req.user!.id);
    })();

    logActivity({
      actorId: req.user!.id,
      actorUsername: req.user!.username,
      actorName: req.user!.full_name,
      actorRole: req.user!.role,
      category: 'settings',
      action: 'PROCTORING_SETTINGS_UPDATE',
      targetType: 'system_settings',
      targetLabel: 'Cấu hình giám sát',
      details: `Miễn phí: ${freeWarnings}, trừ: ${cleanPenalty}/điểm, tự nộp: ${autoSubmitEnabled ? `Bật (ngưỡng ${cleanThreshold})` : 'Tắt'}`,
      ipAddress: getClientIp(req),
    });

    res.json({
      ok: true,
      freeWarnings,
      penaltyPerViolation: cleanPenalty,
      violationWeights,
      autoSubmitEnabled,
      autoSubmitThreshold: cleanThreshold,
      updatedAt: nowIso,
    });
  });

  app.get('/api/admin/attempts', requireAuth, requireRole('admin'), (req: AuthenticatedRequest, res: Response) => {
    const rawExamId = req.query.exam_id ? Number(req.query.exam_id) : null;
    const examIdFilter = rawExamId && Number.isInteger(rawExamId) && rawExamId > 0 ? rawExamId : null;
    const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';

    const whereParts: string[] = ["a.status != 'in_progress'"];
    const params: Array<string | number> = [];

    if (examIdFilter) {
      whereParts.push('a.exam_id = ?');
      params.push(examIdFilter);
    }

    if (search) {
      const numericSearch = Number(search.replace(/^#/, ''));
      if (Number.isInteger(numericSearch) && numericSearch > 0) {
        whereParts.push('(a.id = ? OR LOWER(u.full_name) LIKE ? OR LOWER(u.username) LIKE ? OR LOWER(e.title) LIKE ?)');
        params.push(numericSearch, `%${search}%`, `%${search}%`, `%${search}%`);
      } else {
        whereParts.push('(LOWER(u.full_name) LIKE ? OR LOWER(u.username) LIKE ? OR LOWER(e.title) LIKE ?)');
        params.push(`%${search}%`, `%${search}%`, `%${search}%`);
      }
    }

    const whereSql = whereParts.join(' AND ');
    const rows = db
      .prepare(
        `SELECT a.id, a.exam_id, a.user_id, a.started_at, a.submitted_at, a.score, a.raw_score, a.max_score,
                a.penalty_points, a.final_score_10, a.status,
                COALESCE(a.violation_count, 0) as violation_count,
                COALESCE(a.is_flagged, 0) as is_flagged,
                COALESCE(a.penalty_waived, 0) as penalty_waived,
                COALESCE(a.admin_adjusted, 0) as admin_adjusted,
                COALESCE(a.penalty_rule_applied, 0) as penalty_rule_applied,
                e.title as exam_title, s.name as subject_name,
                u.username, u.full_name
         FROM attempts a
         JOIN exams e ON e.id = a.exam_id
         JOIN subjects s ON s.id = e.subject_id
         JOIN users u ON u.id = a.user_id
         WHERE ${whereSql}
         ORDER BY a.id DESC
         LIMIT 100`
      )
      .all(...params) as Array<Record<string, unknown>>;

    const attempts = rows.map((r): Record<string, unknown> => {
      const maxScore = Number(r.max_score || 0);
      const rawScore = r.raw_score !== null && r.raw_score !== undefined ? Number(r.raw_score) : Number(r.score ?? 0);
      const original10 = maxScore > 0 ? Math.round(((rawScore / maxScore) * 10) * 100) / 100 : 0;
      const final10 =
        r.final_score_10 !== null && r.final_score_10 !== undefined
          ? Number(r.final_score_10)
          : maxScore > 0 && r.score !== null
            ? Math.round(((Number(r.score) / maxScore) * 10) * 100) / 100
            : 0;
      return {
        ...r,
        raw_score: rawScore,
        original_score_10: original10,
        final_score_10: final10,
        penalty_points: Number(r.penalty_points ?? 0),
      };
    });

    const attemptIds = attempts.map((a) => Number(a.id));
    let behaviorLogs: Array<Record<string, unknown>> = [];
    let auditLogs: Array<Record<string, unknown>> = [];

    if (attemptIds.length > 0) {
      const placeholders = attemptIds.map(() => '?').join(',');
      behaviorLogs = db
        .prepare(
          `SELECT bl.*, u.username, u.full_name
           FROM behavior_logs bl
           JOIN users u ON u.id = bl.user_id
           WHERE bl.attempt_id IN (${placeholders})
           ORDER BY bl.id DESC`
        )
        .all(...attemptIds) as Array<Record<string, unknown>>;

      auditLogs = db
        .prepare(
          `SELECT al.*, ad.full_name as admin_name, ad.username as admin_username
           FROM attempt_audit_logs al
           JOIN users ad ON ad.id = al.admin_id
           WHERE al.attempt_id IN (${placeholders})
           ORDER BY al.id DESC`
        )
        .all(...attemptIds) as Array<Record<string, unknown>>;
    }

    res.json({
      attempts,
      behaviorLogs,
      auditLogs,
      proctoringConfig: getProctoringPenaltyConfig(),
    });
  });

  app.post('/api/admin/attempts/:id/adjust', requireAuth, requireRole('admin'), (req: AuthenticatedRequest, res: Response) => {
    const attemptId = Number(req.params.id);
    const action = typeof req.body?.action === 'string' ? req.body.action : '';
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim().slice(0, 500) : '';

    if (!Number.isInteger(attemptId) || attemptId <= 0) {
      res.status(400).json({ error: 'ID bài làm không hợp lệ.' });
      return;
    }
    if (!['waive_penalty', 'restore_penalty', 'set_score'].includes(action)) {
      res.status(400).json({ error: 'Thao tác điều chỉnh không hợp lệ.' });
      return;
    }
    if (reason.length < 3) {
      res.status(400).json({ error: 'Quản trị viên bắt buộc phải nhập lý do (ít nhất 3 ký tự).' });
      return;
    }

    const attempt = db
      .prepare('SELECT * FROM attempts WHERE id = ?')
      .get(attemptId) as
      | {
          id: number;
          exam_id: number;
          user_id: number;
          status: string;
          score: number | null;
          raw_score: number | null;
          max_score: number;
          penalty_points: number;
          final_score_10: number | null;
          violation_count: number;
          penalty_waived: number;
          penalty_rule_applied: number;
        }
      | undefined;

    if (!attempt) {
      res.status(404).json({ error: 'Không tìm thấy bài làm.' });
      return;
    }
    if (attempt.status === 'in_progress') {
      res.status(409).json({ error: 'Không thể điều chỉnh điểm khi bài làm chưa nộp.' });
      return;
    }

    const maxScore = Number(attempt.max_score || 0);
    const rawScore = attempt.raw_score !== null && attempt.raw_score !== undefined ? Number(attempt.raw_score) : Number(attempt.score ?? 0);
    const oldRaw = Number(attempt.score ?? 0);
    const oldScore10 =
      attempt.final_score_10 !== null && attempt.final_score_10 !== undefined
        ? Number(attempt.final_score_10)
        : maxScore > 0
          ? Math.round(((oldRaw / maxScore) * 10) * 100) / 100
          : 0;

    let newScore10 = oldScore10;
    let newRaw = oldRaw;
    let nextWaived = Number(attempt.penalty_waived || 0);
    let nextPenaltyPoints = Number(attempt.penalty_points || 0);
    let auditAction: 'adjust_score' | 'waive_penalty' | 'restore_penalty' = 'adjust_score';

    if (action === 'waive_penalty') {
      auditAction = 'waive_penalty';
      nextWaived = 1;
      newScore10 = maxScore > 0 ? Math.round(((rawScore / maxScore) * 10) * 100) / 100 : 0;
      newRaw = Math.round(rawScore * 100) / 100;
    } else if (action === 'restore_penalty') {
      auditAction = 'restore_penalty';
      nextWaived = 0;
      const cfg = getProctoringPenaltyConfig();
      const { weightedViolations } = computeWeightedViolationsForAttempt(
        attemptId,
        Number(attempt.violation_count || 0),
        cfg.violationWeights
      );
      const recomputedPenalty =
        Number(attempt.penalty_rule_applied || 0) === 1
          ? Math.round(Math.max(0, weightedViolations - cfg.freeWarnings) * cfg.penaltyPerViolation * 100) / 100
          : Number(attempt.penalty_points || 0);
      nextPenaltyPoints = Math.max(nextPenaltyPoints, recomputedPenalty);
      const breakdown = computeAttemptScoreBreakdown(rawScore, maxScore, weightedViolations, cfg.freeWarnings, cfg.penaltyPerViolation, false);
      if (Number(attempt.penalty_rule_applied || 0) === 1) {
        nextPenaltyPoints = breakdown.penaltyPoints;
        newScore10 = breakdown.final10;
        newRaw = breakdown.finalRaw;
      } else {
        const orig10 = maxScore > 0 ? Math.round(((rawScore / maxScore) * 10) * 100) / 100 : 0;
        newScore10 = Math.max(0, Math.round((orig10 - nextPenaltyPoints) * 100) / 100);
        newRaw = maxScore > 0 ? Math.round(((newScore10 / 10) * maxScore) * 100) / 100 : 0;
      }
    } else if (action === 'set_score') {
      const parsedNew10 = Number(req.body?.new_score_10);
      if (!Number.isFinite(parsedNew10) || parsedNew10 < 0 || parsedNew10 > 10) {
        res.status(400).json({ error: 'Điểm mới (thang 10) phải nằm trong khoảng từ 0 đến 10.' });
        return;
      }
      auditAction = 'adjust_score';
      newScore10 = Math.round(parsedNew10 * 100) / 100;
      newRaw = maxScore > 0 ? Math.round(((newScore10 / 10) * maxScore) * 100) / 100 : newScore10;
    }

    const nowIso = new Date().toISOString();
    db.transaction(() => {
      db.prepare(
        `UPDATE attempts
         SET score = ?, raw_score = ?, penalty_points = ?, final_score_10 = ?, penalty_waived = ?, admin_adjusted = 1
         WHERE id = ?`
      ).run(newRaw, rawScore, nextPenaltyPoints, newScore10, nextWaived, attemptId);

      db.prepare(
        `INSERT INTO attempt_audit_logs
         (attempt_id, exam_id, student_id, admin_id, action, old_score_10, new_score_10, old_raw_score, new_raw_score, reason, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        attemptId,
        attempt.exam_id,
        attempt.user_id,
        req.user!.id,
        auditAction,
        oldScore10,
        newScore10,
        oldRaw,
        newRaw,
        reason,
        nowIso
      );
    })();

    res.json({
      ok: true,
      attempt_id: attemptId,
      score: newRaw,
      raw_score: rawScore,
      penalty_points: nextPenaltyPoints,
      final_score_10: newScore10,
      penalty_waived: nextWaived === 1,
      admin_adjusted: true,
    });
  });

  app.post('/api/admin/attempts/:id/regrade', requireAuth, requireRole('admin'), (req: AuthenticatedRequest, res: Response) => {
    const attemptId = Number(req.params.id);
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim().slice(0, 500) : '';

    if (!Number.isInteger(attemptId) || attemptId <= 0) {
      res.status(400).json({ error: 'ID bài làm không hợp lệ.' });
      return;
    }
    if (reason.length < 3) {
      res.status(400).json({ error: 'Quản trị viên bắt buộc phải nhập lý do chấm lại (ít nhất 3 ký tự).' });
      return;
    }

    const attempt = db
      .prepare('SELECT * FROM attempts WHERE id = ?')
      .get(attemptId) as
      | {
          id: number;
          exam_id: number;
          user_id: number;
          status: string;
          score: number | null;
          raw_score: number | null;
          max_score: number;
          penalty_points: number;
          final_score_10: number | null;
          violation_count: number;
          penalty_waived: number;
          penalty_rule_applied: number;
          question_snapshots_json: string;
        }
      | undefined;

    if (!attempt) {
      res.status(404).json({ error: 'Không tìm thấy bài làm.' });
      return;
    }
    if (attempt.status === 'in_progress') {
      res.status(409).json({ error: 'Không thể chấm lại bài làm đang trong quá trình thi.' });
      return;
    }

    const oldRaw = Number(attempt.score ?? 0);
    const oldMax = Number(attempt.max_score || 0);
    const oldScore10 =
      attempt.final_score_10 !== null && attempt.final_score_10 !== undefined
        ? Number(attempt.final_score_10)
        : oldMax > 0
          ? Math.round(((oldRaw / oldMax) * 10) * 100) / 100
          : 0;

    const { earnedRaw, maxScore } = computeAttemptEarnedRawAndMax(
      attemptId,
      attempt.exam_id,
      attempt.question_snapshots_json
    );

    const cfg = getProctoringPenaltyConfig();
    const { rawCount: serverViolations, weightedViolations } = computeWeightedViolationsForAttempt(
      attemptId,
      Number(attempt.violation_count || 0),
      cfg.violationWeights
    );
    const isWaived = Number(attempt.penalty_waived || 0) === 1;
    const applyRule = Number(attempt.penalty_rule_applied || 0) === 1;

    let penaltyPoints = 0;
    let final10 = maxScore > 0 ? Math.round(((earnedRaw / maxScore) * 10) * 100) / 100 : 0;
    let finalRaw = earnedRaw;

    if (applyRule) {
      const breakdown = computeAttemptScoreBreakdown(
        earnedRaw,
        maxScore,
        weightedViolations,
        cfg.freeWarnings,
        cfg.penaltyPerViolation,
        isWaived
      );
      penaltyPoints = breakdown.penaltyPoints;
      final10 = breakdown.final10;
      finalRaw = breakdown.finalRaw;
    }

    const nowIso = new Date().toISOString();
    db.transaction(() => {
      db.prepare(
        `UPDATE attempts
         SET score = ?, raw_score = ?, max_score = ?, penalty_points = ?, final_score_10 = ?,
             violation_count = ?, admin_adjusted = 1
         WHERE id = ?`
      ).run(finalRaw, earnedRaw, maxScore, penaltyPoints, final10, serverViolations, attemptId);

      db.prepare(
        `INSERT INTO attempt_audit_logs
         (attempt_id, exam_id, student_id, admin_id, action, old_score_10, new_score_10, old_raw_score, new_raw_score, reason, created_at)
         VALUES (?, ?, ?, ?, 'regrade', ?, ?, ?, ?, ?, ?)`
      ).run(attemptId, attempt.exam_id, attempt.user_id, req.user!.id, oldScore10, final10, oldRaw, finalRaw, reason, nowIso);
    })();

    res.json({
      ok: true,
      attempt_id: attemptId,
      score: finalRaw,
      raw_score: earnedRaw,
      max_score: maxScore,
      penalty_points: penaltyPoints,
      final_score_10: final10,
    });
  });

  app.delete('/api/admin/attempts/:id', requireAuth, requireRole('admin'), (req: AuthenticatedRequest, res: Response) => {
    const attemptId = Number(req.params.id);
    const rawReason =
      typeof req.body?.reason === 'string'
        ? req.body.reason
        : typeof req.query.reason === 'string'
          ? req.query.reason
          : '';
    const reason = rawReason.trim().slice(0, 500);

    if (!Number.isInteger(attemptId) || attemptId <= 0) {
      res.status(400).json({ error: 'ID bài làm không hợp lệ.' });
      return;
    }
    if (reason.length < 3) {
      res.status(400).json({ error: 'Quản trị viên bắt buộc phải nhập lý do xóa bài làm (ít nhất 3 ký tự).' });
      return;
    }

    const attempt = db
      .prepare('SELECT id, exam_id, user_id, score, max_score, final_score_10 FROM attempts WHERE id = ?')
      .get(attemptId) as
      | {
          id: number;
          exam_id: number;
          user_id: number;
          score: number | null;
          max_score: number;
          final_score_10: number | null;
        }
      | undefined;

    if (!attempt) {
      res.status(404).json({ error: 'Không tìm thấy bài làm.' });
      return;
    }

    const oldRaw = attempt.score ?? 0;
    const oldScore10 =
      attempt.final_score_10 !== null && attempt.final_score_10 !== undefined
        ? Number(attempt.final_score_10)
        : attempt.max_score > 0
          ? Math.round(((oldRaw / attempt.max_score) * 10) * 100) / 100
          : 0;
    const nowIso = new Date().toISOString();

    db.transaction(() => {
      db.prepare(
        `INSERT INTO attempt_audit_logs
         (attempt_id, exam_id, student_id, admin_id, action, old_score_10, new_score_10, old_raw_score, new_raw_score, reason, created_at)
         VALUES (?, ?, ?, ?, 'delete_attempt', ?, NULL, ?, NULL, ?, ?)`
      ).run(attemptId, attempt.exam_id, attempt.user_id, req.user!.id, oldScore10, oldRaw, reason, nowIso);

      db.prepare('DELETE FROM attempts WHERE id = ?').run(attemptId);
    })();

    logActivity({
      actorId: req.user!.id,
      actorUsername: req.user!.username,
      actorName: req.user!.full_name,
      actorRole: req.user!.role,
      category: 'attempts',
      action: 'ATTEMPT_DELETE',
      targetType: 'attempt',
      targetId: attemptId,
      targetLabel: `Lượt thi #${attemptId}`,
      details: `Xóa lượt thi #${attemptId}. Lý do: ${reason}`,
      ipAddress: getClientIp(req),
    });

    res.json({ ok: true, deleted_attempt_id: attemptId });
  });

  // ---------------- TEACHER LOOKUP & RESOURCE SHARING ----------------
  app.get('/api/teachers', requireAuth, requireRole('admin', 'teacher'), (req: AuthenticatedRequest, res: Response) => {
    const teachers = db
      .prepare(
        `SELECT id, username, full_name
         FROM users
         WHERE role = 'teacher' AND status = 'active' AND id != ?
         ORDER BY full_name ASC`
      )
      .all(req.user!.id);
    res.json({ teachers });
  });

  app.get('/api/shares/:type/:id', requireAuth, requireRole('admin', 'teacher'), (req: AuthenticatedRequest, res: Response) => {
    const rawType = req.params.type;
    const resourceId = Number(req.params.id);
    if (!['exam', 'class', 'material'].includes(rawType) || !Number.isInteger(resourceId) || resourceId <= 0) {
      res.status(400).json({ error: 'Thông tin tài nguyên chia sẻ không hợp lệ.' });
      return;
    }
    const resourceType = rawType as ResourceType;
    const ownerId = getResourceOwnerId(resourceType, resourceId);
    if (ownerId === null) {
      res.status(404).json({ error: 'Không tìm thấy tài nguyên.' });
      return;
    }
    if (req.user!.role !== 'admin' && ownerId !== req.user!.id) {
      res.status(403).json({ error: 'Chỉ chủ sở hữu hoặc quản trị viên mới có quyền xem danh sách chia sẻ.' });
      return;
    }

    const shares = db
      .prepare(
        `SELECT rs.id, rs.resource_type, rs.resource_id, rs.target_user_id, rs.permission, rs.created_at,
                u.username, u.full_name
         FROM resource_shares rs
         JOIN users u ON u.id = rs.target_user_id
         WHERE rs.resource_type = ? AND rs.resource_id = ?
         ORDER BY u.full_name ASC`
      )
      .all(resourceType, resourceId);
    const logs = db
      .prepare(
        `SELECT id, actor_name, action, message, created_at
         FROM share_activity_logs
         WHERE resource_type = ? AND resource_id = ? AND undone = 0
         ORDER BY id DESC
         LIMIT 20`
      )
      .all(resourceType, resourceId);
    res.json({ shares, logs });
  });

  app.post('/api/shares', requireAuth, requireRole('admin', 'teacher'), (req: AuthenticatedRequest, res: Response) => {
    const rawType = typeof req.body?.resource_type === 'string' ? req.body.resource_type : '';
    const resourceId = Number(req.body?.resource_id);
    const targetUserId = Number(req.body?.target_user_id);
    const permission = req.body?.permission === 'edit' ? 'edit' : req.body?.permission === 'view' ? 'view' : null;

    if (
      !['exam', 'class', 'material'].includes(rawType) ||
      !Number.isInteger(resourceId) ||
      resourceId <= 0 ||
      !Number.isInteger(targetUserId) ||
      targetUserId <= 0 ||
      !permission
    ) {
      res.status(400).json({ error: 'Dữ liệu chia sẻ không hợp lệ.' });
      return;
    }

    const resourceType = rawType as ResourceType;
    const ownerId = getResourceOwnerId(resourceType, resourceId);
    if (ownerId === null) {
      res.status(404).json({ error: 'Không tìm thấy tài nguyên cần chia sẻ.' });
      return;
    }
    if (req.user!.role !== 'admin' && ownerId !== req.user!.id) {
      res.status(403).json({ error: 'Chỉ chủ sở hữu hoặc quản trị viên mới có quyền chia sẻ tài nguyên này.' });
      return;
    }
    if (targetUserId === ownerId) {
      res.status(400).json({ error: 'Không thể chia sẻ cho chính chủ sở hữu tài nguyên.' });
      return;
    }

    const targetTeacher = db
      .prepare("SELECT id, username, full_name FROM users WHERE id = ? AND role = 'teacher' AND status = 'active'")
      .get(targetUserId) as { id: number; username: string; full_name: string } | undefined;
    if (!targetTeacher) {
      res.status(404).json({ error: 'Không tìm thấy tài khoản giáo viên hợp lệ để chia sẻ.' });
      return;
    }

    db.prepare(
      `INSERT INTO resource_shares (resource_type, resource_id, owner_id, target_user_id, permission)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(resource_type, resource_id, target_user_id)
       DO UPDATE SET permission = excluded.permission, owner_id = excluded.owner_id`
    ).run(resourceType, resourceId, ownerId, targetUserId, permission);

    res.status(201).json({
      ok: true,
      share: {
        resource_type: resourceType,
        resource_id: resourceId,
        target_user_id: targetUserId,
        permission,
        username: targetTeacher.username,
        full_name: targetTeacher.full_name,
      },
    });
  });

  app.delete('/api/shares/:type/:id/:targetUserId', requireAuth, requireRole('admin', 'teacher'), (req: AuthenticatedRequest, res: Response) => {
    const rawType = req.params.type;
    const resourceId = Number(req.params.id);
    const targetUserId = Number(req.params.targetUserId);
    if (
      !['exam', 'class', 'material'].includes(rawType) ||
      !Number.isInteger(resourceId) ||
      !Number.isInteger(targetUserId)
    ) {
      res.status(400).json({ error: 'Thông tin thu hồi chia sẻ không hợp lệ.' });
      return;
    }
    const resourceType = rawType as ResourceType;
    const ownerId = getResourceOwnerId(resourceType, resourceId);
    if (ownerId === null) {
      res.status(404).json({ error: 'Không tìm thấy tài nguyên.' });
      return;
    }
    if (req.user!.role !== 'admin' && ownerId !== req.user!.id) {
      res.status(403).json({ error: 'Chỉ chủ sở hữu hoặc quản trị viên mới có quyền thu hồi chia sẻ.' });
      return;
    }

    db.prepare('DELETE FROM resource_shares WHERE resource_type = ? AND resource_id = ? AND target_user_id = ?').run(
      resourceType,
      resourceId,
      targetUserId
    );
    res.json({ ok: true });
  });

  app.post('/api/shares/:type/:id/leave', requireAuth, requireRole('admin', 'teacher'), (req: AuthenticatedRequest, res: Response) => {
    const rawType = req.params.type;
    const resourceId = Number(req.params.id);
    if (!['exam', 'class', 'material'].includes(rawType) || !Number.isInteger(resourceId) || resourceId <= 0) {
      res.status(400).json({ error: 'Thông tin tài nguyên chia sẻ không hợp lệ.' });
      return;
    }

    const resourceType = rawType as ResourceType;
    const ownerId = getResourceOwnerId(resourceType, resourceId);
    if (ownerId === null) {
      res.status(404).json({ error: 'Không tìm thấy tài nguyên.' });
      return;
    }
    if (ownerId === req.user!.id) {
      res.status(400).json({ error: 'Bạn là chủ sở hữu tài nguyên này nên không thể thoát chia sẻ.' });
      return;
    }

    const shareRow = db
      .prepare(
        'SELECT id, owner_id, permission FROM resource_shares WHERE resource_type = ? AND resource_id = ? AND target_user_id = ?'
      )
      .get(resourceType, resourceId, req.user!.id) as
      | { id: number; owner_id: number; permission: 'view' | 'edit' }
      | undefined;

    if (!shareRow) {
      res.status(403).json({ error: 'Bạn không nằm trong danh sách được chia sẻ của tài nguyên này.' });
      return;
    }

    const undoToken = crypto.randomBytes(24).toString('hex');
    const undoTokenHash = crypto.createHash('sha256').update(undoToken).digest('hex');
    const undoExpiresAt = new Date(Date.now() + 20 * 1000).toISOString();
    const timeStr = new Date().toLocaleString('vi-VN', {
      hour: '2-digit',
      minute: '2-digit',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    });
    const logMessage = `Giáo viên ${req.user!.full_name} đã tự thoát chia sẻ lúc ${timeStr}`;

    db.transaction(() => {
      db.prepare('DELETE FROM resource_shares WHERE id = ? AND target_user_id = ?').run(shareRow.id, req.user!.id);
      db.prepare(
        `INSERT INTO share_activity_logs
           (resource_type, resource_id, owner_id, actor_user_id, actor_name, action, message, previous_permission, undo_token_hash, undo_expires_at, undone)
         VALUES (?, ?, ?, ?, ?, 'left_share', ?, ?, ?, ?, 0)`
      ).run(
        resourceType,
        resourceId,
        shareRow.owner_id,
        req.user!.id,
        req.user!.full_name,
        logMessage,
        shareRow.permission,
        undoTokenHash,
        undoExpiresAt
      );
    })();

    res.json({
      ok: true,
      undo_token: undoToken,
      resource_type: resourceType,
      resource_id: resourceId,
    });
  });

  app.post('/api/shares/self/undo', requireAuth, requireRole('admin', 'teacher'), (req: AuthenticatedRequest, res: Response) => {
    const undoToken = typeof req.body?.undo_token === 'string' ? req.body.undo_token.trim() : '';
    if (!undoToken || undoToken.length > 128) {
      res.status(400).json({ error: 'Mã hoàn tác không hợp lệ.' });
      return;
    }

    const tokenHash = crypto.createHash('sha256').update(undoToken).digest('hex');
    const logRow = db
      .prepare(
        `SELECT id, resource_type, resource_id, owner_id, previous_permission
         FROM share_activity_logs
         WHERE undo_token_hash = ?
           AND actor_user_id = ?
           AND action = 'left_share'
           AND undone = 0
           AND datetime(undo_expires_at) > datetime('now')
         LIMIT 1`
      )
      .get(tokenHash, req.user!.id) as
      | {
          id: number;
          resource_type: ResourceType;
          resource_id: number;
          owner_id: number;
          previous_permission: 'view' | 'edit';
        }
      | undefined;

    if (!logRow) {
      res.status(400).json({ error: 'Đã hết thời gian hoàn tác hoặc yêu cầu không còn hợp lệ.' });
      return;
    }

    const currentOwnerId = getResourceOwnerId(logRow.resource_type, logRow.resource_id);
    if (currentOwnerId === null) {
      res.status(404).json({ error: 'Tài nguyên này không còn tồn tại.' });
      return;
    }

    db.transaction(() => {
      db.prepare(
        `INSERT INTO resource_shares (resource_type, resource_id, owner_id, target_user_id, permission)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(resource_type, resource_id, target_user_id)
         DO UPDATE SET permission = excluded.permission, owner_id = excluded.owner_id`
      ).run(logRow.resource_type, logRow.resource_id, currentOwnerId, req.user!.id, logRow.previous_permission);

      db.prepare("UPDATE share_activity_logs SET undone = 1, undo_token_hash = '' WHERE id = ?").run(logRow.id);
    })();

    res.json({
      ok: true,
      resource_type: logRow.resource_type,
      resource_id: logRow.resource_id,
    });
  });

  // ---------------- SUBJECTS ----------------
  function attachAssignedTeachersToSubjects(subjects: Array<Record<string, unknown>>) {
    const teacherRows = db
      .prepare(
        `SELECT st.subject_id, u.id, u.username, u.full_name, u.avatar_url
         FROM subject_teachers st
         JOIN users u ON u.id = st.teacher_id
         ORDER BY u.full_name ASC`
      )
      .all() as Array<{
      subject_id: number;
      id: number;
      username: string;
      full_name: string;
      avatar_url: string;
    }>;

    const bySubject = new Map<
      number,
      Array<{ id: number; username: string; full_name: string; avatar_url: string }>
    >();
    for (const row of teacherRows) {
      const list = bySubject.get(row.subject_id) || [];
      list.push({
        id: row.id,
        username: row.username,
        full_name: row.full_name,
        avatar_url: row.avatar_url || '',
      });
      bySubject.set(row.subject_id, list);
    }

    return subjects.map((s) => ({
      ...s,
      assigned_teachers: bySubject.get(Number(s.id)) || [],
    }));
  }

  app.get('/api/subjects', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.user!;
    if (user.role === 'admin') {
      const subjects = db
        .prepare(
          `SELECT s.*,
                  (SELECT COUNT(*) FROM exam_questions eq JOIN exams e ON e.id = eq.exam_id WHERE e.subject_id = s.id) as question_count,
                  (SELECT COUNT(*) FROM exams e WHERE e.subject_id = s.id) as exam_count
           FROM subjects s
           ORDER BY s.name ASC`
        )
        .all() as Array<Record<string, unknown>>;
      res.json({ subjects: attachAssignedTeachersToSubjects(subjects) });
      return;
    }

    if (user.role === 'teacher') {
      const subjects = db
        .prepare(
          `SELECT s.*,
                  (SELECT COUNT(*) FROM exam_questions eq JOIN exams e ON e.id = eq.exam_id
                   WHERE e.subject_id = s.id
                     AND (e.created_by = ? OR EXISTS (SELECT 1 FROM resource_shares rs WHERE rs.resource_type = 'exam' AND rs.resource_id = e.id AND rs.target_user_id = ?))) as question_count,
                  (SELECT COUNT(*) FROM exams e
                   WHERE e.subject_id = s.id
                     AND (e.created_by = ? OR EXISTS (SELECT 1 FROM resource_shares rs WHERE rs.resource_type = 'exam' AND rs.resource_id = e.id AND rs.target_user_id = ?))) as exam_count
           FROM subjects s
           ORDER BY s.name ASC`
        )
        .all(user.id, user.id, user.id, user.id) as Array<Record<string, unknown>>;
      res.json({ subjects: attachAssignedTeachersToSubjects(subjects) });
      return;
    }

    const subjects = db
      .prepare(
        `SELECT s.*, 0 as question_count, 0 as exam_count
         FROM subjects s
         ORDER BY s.name ASC`
      )
      .all();
    res.json({ subjects });
  });

  app.post('/api/subjects', requireAuth, requireRole('admin', 'teacher'), (req: AuthenticatedRequest, res: Response) => {
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const description = typeof req.body?.description === 'string' ? req.body.description.trim() : '';
    if (name.length < 2) {
      res.status(400).json({ error: 'Tên môn học phải có ít nhất 2 ký tự.' });
      return;
    }
    const existing = db.prepare('SELECT id FROM subjects WHERE LOWER(name) = LOWER(?)').get(name);
    if (existing) {
      res.status(409).json({ error: 'Môn học đã tồn tại.' });
      return;
    }
    const info = db.prepare('INSERT INTO subjects (name, description) VALUES (?, ?)').run(name, description);
    const subject = db.prepare('SELECT * FROM subjects WHERE id = ?').get(info.lastInsertRowid);

    logActivity({
      actorId: req.user!.id,
      actorUsername: req.user!.username,
      actorName: req.user!.full_name,
      actorRole: req.user!.role,
      category: 'subjects',
      action: 'SUBJECT_CREATE',
      targetType: 'subject',
      targetId: Number(info.lastInsertRowid),
      targetLabel: name,
      details: description || 'Tạo môn học mới',
      ipAddress: getClientIp(req),
    });

    res.status(201).json({ subject });
  });

  const updateSubjectHandler = (req: AuthenticatedRequest, res: Response) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'ID môn học không hợp lệ.' });
      return;
    }

    const existing = db.prepare('SELECT id, name, description FROM subjects WHERE id = ?').get(id) as
      | { id: number; name: string; description: string }
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Không tìm thấy môn học.' });
      return;
    }

    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const description = typeof req.body?.description === 'string' ? req.body.description.trim() : '';

    if (name.length < 2) {
      res.status(400).json({ error: 'Tên môn học phải có ít nhất 2 ký tự.' });
      return;
    }

    const duplicate = db
      .prepare('SELECT id FROM subjects WHERE LOWER(name) = LOWER(?) AND id != ?')
      .get(name, id);
    if (duplicate) {
      res.status(409).json({ error: 'Tên môn học đã tồn tại.' });
      return;
    }

    db.prepare('UPDATE subjects SET name = ?, description = ? WHERE id = ?').run(name, description, id);
    const updated = db.prepare('SELECT * FROM subjects WHERE id = ?').get(id) as Record<string, unknown>;

    logActivity({
      actorId: req.user!.id,
      actorUsername: req.user!.username,
      actorName: req.user!.full_name,
      actorRole: req.user!.role,
      category: 'subjects',
      action: 'SUBJECT_UPDATE',
      targetType: 'subject',
      targetId: id,
      targetLabel: name,
      details: `Cập nhật môn học "${existing.name}" → "${name}"`,
      ipAddress: getClientIp(req),
    });

    res.json({ subject: attachAssignedTeachersToSubjects([updated])[0] });
  };

  app.put('/api/subjects/:id', requireAuth, requireRole('admin'), updateSubjectHandler);
  app.patch('/api/subjects/:id', requireAuth, requireRole('admin'), updateSubjectHandler);

  app.put('/api/subjects/:id/teachers', requireAuth, requireRole('admin'), (req: AuthenticatedRequest, res: Response) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'ID môn học không hợp lệ.' });
      return;
    }

    const subject = db.prepare('SELECT id, name FROM subjects WHERE id = ?').get(id) as
      | { id: number; name: string }
      | undefined;
    if (!subject) {
      res.status(404).json({ error: 'Không tìm thấy môn học.' });
      return;
    }

    const rawTeacherIds = Array.isArray(req.body?.teacherIds) ? req.body.teacherIds : [];
    const teacherIds = Array.from(
      new Set(rawTeacherIds.map((v: unknown) => Number(v)).filter((n: number) => Number.isInteger(n) && n > 0))
    );

    if (teacherIds.length > 0) {
      const placeholders = teacherIds.map(() => '?').join(', ');
      const validTeachers = db
        .prepare(`SELECT id FROM users WHERE id IN (${placeholders}) AND role = 'teacher'`)
        .all(...teacherIds) as Array<{ id: number }>;
      if (validTeachers.length !== teacherIds.length) {
        res.status(400).json({ error: 'Danh sách có tài khoản không phải Giáo viên.' });
        return;
      }
    }

    db.transaction(() => {
      db.prepare('DELETE FROM subject_teachers WHERE subject_id = ?').run(id);
      const insertStmt = db.prepare(
        'INSERT INTO subject_teachers (subject_id, teacher_id, assigned_by) VALUES (?, ?, ?)'
      );
      for (const teacherId of teacherIds) {
        insertStmt.run(id, teacherId, req.user!.id);
      }
    })();

    const assignedTeachers = db
      .prepare(
        `SELECT u.id, u.username, u.full_name, u.avatar_url
         FROM subject_teachers st
         JOIN users u ON u.id = st.teacher_id
         WHERE st.subject_id = ?
         ORDER BY u.full_name ASC`
      )
      .all(id);

    logActivity({
      actorId: req.user!.id,
      actorUsername: req.user!.username,
      actorName: req.user!.full_name,
      actorRole: req.user!.role,
      category: 'subjects',
      action: 'SUBJECT_ASSIGN_TEACHERS',
      targetType: 'subject',
      targetId: id,
      targetLabel: subject.name,
      details: `Gán ${teacherIds.length} giáo viên phụ trách môn "${subject.name}"`,
      ipAddress: getClientIp(req),
    });

    res.json({ ok: true, assigned_teachers: assignedTeachers });
  });

  app.delete('/api/subjects/:id', requireAuth, requireRole('admin'), (req: AuthenticatedRequest, res: Response) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) {
      res.status(400).json({ error: 'ID môn học không hợp lệ.' });
      return;
    }

    const subject = db.prepare('SELECT id, name FROM subjects WHERE id = ?').get(id) as
      | { id: number; name: string }
      | undefined;
    if (!subject) {
      res.status(404).json({ error: 'Không tìm thấy môn học.' });
      return;
    }

    const examRow = db.prepare('SELECT COUNT(*) as cnt FROM exams WHERE subject_id = ?').get(id) as { cnt: number };
    const eCount = Number(examRow?.cnt || 0);

    if (eCount > 0) {
      res.status(409).json({
        code: 'SUBJECT_IN_USE',
        error: `Không thể xóa môn học "${subject.name}" vì vẫn còn ${eCount} đề thi liên kết.`,
      });
      return;
    }

    db.prepare('DELETE FROM subjects WHERE id = ?').run(id);

    logActivity({
      actorId: req.user!.id,
      actorUsername: req.user!.username,
      actorName: req.user!.full_name,
      actorRole: req.user!.role,
      category: 'subjects',
      action: 'SUBJECT_DELETE',
      targetType: 'subject',
      targetId: id,
      targetLabel: subject.name,
      details: `Xóa môn học "${subject.name}"`,
      ipAddress: getClientIp(req),
    });

    res.json({ ok: true });
  });

  // ---------------- EXAM QUESTION IMAGE UPLOAD ----------------
  app.post(
    '/api/exams/upload-image',
    requireAuth,
    requireRole('admin', 'teacher'),
    handleSingleImageUpload,
    (req: AuthenticatedRequest, res: Response) => {
      if (!req.file || !req.file.buffer) {
        res.status(400).json({ error: 'Vui lòng chọn tệp ảnh hợp lệ (PNG, JPG, GIF, WEBP, BMP).' });
        return;
      }
      const detectedExt = detectImageExtension(req.file.buffer);
      if (!detectedExt) {
        res.status(400).json({ error: 'Tệp tải lên không phải ảnh hợp lệ (chỉ hỗ trợ PNG, JPG, GIF, WEBP, BMP).' });
        return;
      }
      if (!fs.existsSync(QUESTION_IMAGES_DIR)) {
        fs.mkdirSync(QUESTION_IMAGES_DIR, { recursive: true });
      }
      const filename = `q_${crypto.randomBytes(12).toString('hex')}${detectedExt}`;
      const resolvedPath = path.resolve(QUESTION_IMAGES_DIR, filename);
      if (!resolvedPath.startsWith(QUESTION_IMAGES_DIR + path.sep)) {
        res.status(400).json({ error: 'Đường dẫn lưu ảnh không hợp lệ.' });
        return;
      }
      fs.writeFileSync(resolvedPath, req.file.buffer);
      res.status(201).json({ ok: true, image_url: `/api/question-images/${filename}` });
    }
  );

  // ---------------- CLASSES & GROUPS ----------------
  const getClassRecord = (classId: number) =>
    db
      .prepare(
        `SELECT c.*, u.full_name as teacher_name, u.username as teacher_username, s.name as subject_name
         FROM classes c
         JOIN users u ON u.id = c.teacher_id
         LEFT JOIN subjects s ON s.id = c.subject_id
         WHERE c.id = ?`
      )
      .get(classId) as
      | {
          id: number;
          name: string;
          code: string;
          subject_id: number | null;
          subject_name: string | null;
          description: string;
          is_archived: number;
          require_approval: number;
          teacher_id: number;
          teacher_name: string;
          teacher_username: string;
          created_at: string;
        }
      | undefined;

  const getClassDeleteSummary = (classId: number) =>
    db
      .prepare(
        `SELECT
           (SELECT COUNT(*) FROM exam_classes WHERE class_id = ?) as exam_count,
           (SELECT COUNT(*) FROM class_assignments WHERE class_id = ?) as assignment_count,
           (SELECT COUNT(*) FROM assignment_submissions s JOIN class_assignments ca ON ca.id = s.assignment_id WHERE ca.class_id = ?) as submission_count,
           (SELECT COUNT(DISTINCT a.id) FROM attempts a JOIN exam_classes ec ON ec.exam_id = a.exam_id JOIN class_members cm ON cm.class_id = ec.class_id AND cm.user_id = a.user_id WHERE ec.class_id = ?) as attempt_count,
           (SELECT COUNT(*) FROM class_posts WHERE class_id = ?) as post_count,
           (SELECT COUNT(*) FROM materials WHERE class_id = ?) as material_count,
           (SELECT COUNT(*) FROM class_members WHERE class_id = ? AND status = 'approved') as member_count`
      )
      .get(classId, classId, classId, classId, classId, classId, classId) as {
      exam_count: number;
      assignment_count: number;
      submission_count: number;
      attempt_count: number;
      post_count: number;
      material_count: number;
      member_count: number;
    };

  const canOwnerOrAdminClass = (user: NonNullable<AuthenticatedRequest['user']>, classRow: { teacher_id: number }) =>
    user.role === 'admin' || (user.role === 'teacher' && classRow.teacher_id === user.id);

  const canManageClass = (
    user: NonNullable<AuthenticatedRequest['user']>,
    classRow: { id?: number; teacher_id: number }
  ) => {
    if (user.role === 'admin') return true;
    if (user.role !== 'teacher') return false;
    if (classRow.teacher_id === user.id) return true;
    if (typeof classRow.id === 'number') {
      const share = getResourcePermission(user, 'class', classRow.id, classRow.teacher_id);
      return share === 'edit';
    }
    return false;
  };

  const canAccessClass = (user: NonNullable<AuthenticatedRequest['user']>, classRow: { id: number; teacher_id: number }) => {
    if (canManageClass(user, classRow)) return true;
    if (user.role === 'teacher') {
      const share = getResourcePermission(user, 'class', classRow.id, classRow.teacher_id);
      if (share !== null) return true;
    }
    const member = db
      .prepare("SELECT 1 FROM class_members WHERE class_id = ? AND user_id = ? AND status = 'approved'")
      .get(classRow.id, user.id);
    return Boolean(member);
  };

  app.get('/api/classes', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.user!;
    const includeArchived = req.query.include_archived === '1';

    if (user.role === 'student') {
      const classes = db
        .prepare(
          `SELECT c.id, c.name, c.subject_id, c.description, c.is_archived, c.teacher_id, c.created_at,
                  u.full_name as teacher_name, s.name as subject_name,
                  (SELECT COUNT(*) FROM class_members cm2 WHERE cm2.class_id = c.id AND cm2.status = 'approved') as member_count,
                  (SELECT COUNT(*) FROM class_posts cp WHERE cp.class_id = c.id) as post_count,
                  (SELECT COUNT(*) FROM exam_classes ec JOIN exams ex ON ex.id = ec.exam_id WHERE ec.class_id = c.id AND ex.is_published = 1) as exam_count,
                  (SELECT COUNT(*) FROM class_assignments ca WHERE ca.class_id = c.id) as assignment_count
           FROM classes c
           JOIN class_members cm ON cm.class_id = c.id AND cm.user_id = ? AND cm.status = 'approved'
           JOIN users u ON u.id = c.teacher_id
           LEFT JOIN subjects s ON s.id = c.subject_id
           WHERE c.is_archived = 0
           ORDER BY c.id DESC`
        )
        .all(user.id) as Array<Record<string, unknown>>;

      const pendingClasses = db
        .prepare(
          `SELECT c.id, c.name, c.subject_id, u.full_name as teacher_name, s.name as subject_name, cm.joined_at
           FROM classes c
           JOIN class_members cm ON cm.class_id = c.id AND cm.user_id = ? AND cm.status = 'pending'
           JOIN users u ON u.id = c.teacher_id
           LEFT JOIN subjects s ON s.id = c.subject_id
           WHERE c.is_archived = 0
           ORDER BY cm.joined_at DESC`
        )
        .all(user.id) as Array<Record<string, unknown>>;

      res.json({
        classes: classes.map((c) => ({ ...c, can_manage: false, is_owner: false })),
        pending_classes: pendingClasses,
      });
      return;
    }

    const teacherVisibility = `(c.teacher_id = ? OR EXISTS (SELECT 1 FROM resource_shares rs WHERE rs.resource_type = 'class' AND rs.resource_id = c.id AND rs.target_user_id = ?) OR EXISTS (SELECT 1 FROM class_members cmx WHERE cmx.class_id = c.id AND cmx.user_id = ? AND cmx.status = 'approved'))`;
    const whereSql =
      user.role === 'admin'
        ? includeArchived
          ? '1 = 1'
          : 'c.is_archived = 0'
        : includeArchived
          ? teacherVisibility
          : `c.is_archived = 0 AND ${teacherVisibility}`;

    const params = user.role === 'admin' ? [] : [user.id, user.id, user.id];

    const classes = db
      .prepare(
        `SELECT c.*, u.full_name as teacher_name, s.name as subject_name,
                (SELECT COUNT(*) FROM class_members cm WHERE cm.class_id = c.id AND cm.status = 'approved') as member_count,
                (SELECT COUNT(*) FROM class_members cmp WHERE cmp.class_id = c.id AND cmp.status = 'pending') as pending_count,
                (SELECT COUNT(*) FROM class_posts cp WHERE cp.class_id = c.id) as post_count,
                (SELECT COUNT(*) FROM exam_classes ec WHERE ec.class_id = c.id) as exam_count,
                (SELECT COUNT(*) FROM class_assignments ca WHERE ca.class_id = c.id) as assignment_count,
                (SELECT COUNT(*) FROM assignment_submissions sub JOIN class_assignments ca2 ON ca2.id = sub.assignment_id WHERE ca2.class_id = c.id) as submission_count,
                (SELECT COUNT(DISTINCT a.id) FROM attempts a JOIN exam_classes ec2 ON ec2.exam_id = a.exam_id JOIN class_members cm2 ON cm2.class_id = ec2.class_id AND cm2.user_id = a.user_id WHERE ec2.class_id = c.id) as attempt_count
         FROM classes c
         JOIN users u ON u.id = c.teacher_id
         LEFT JOIN subjects s ON s.id = c.subject_id
         WHERE ${whereSql}
         ORDER BY c.is_archived ASC, c.id DESC`
      )
      .all(...params) as Array<Record<string, unknown>>;

    const shareMap = new Map<number, ResourcePermission>();
    if (user.role === 'teacher') {
      const shareRows = db
        .prepare("SELECT resource_id, permission FROM resource_shares WHERE resource_type = 'class' AND target_user_id = ?")
        .all(user.id) as Array<{ resource_id: number; permission: 'view' | 'edit' }>;
      for (const s of shareRows) {
        shareMap.set(s.resource_id, s.permission);
      }
    }
    const shareCountMap = getResourceShareCountMap('class');

    const enriched = classes.map((c) => {
      const cId = Number(c.id);
      const isOwner = Number(c.teacher_id) === user.id;
      const isShared = user.role === 'teacher' && !isOwner && shareMap.has(cId);
      const perm: ResourcePermission =
        user.role === 'admin' || isOwner ? 'owner' : (shareMap.get(cId) || 'view');
      return {
        ...c,
        is_owner: user.role === 'admin' || isOwner,
        is_shared: isShared,
        permission: perm,
        shared_count: user.role === 'admin' || isOwner ? (shareCountMap.get(cId) || 0) : 0,
        can_manage: user.role === 'admin' || isOwner || shareMap.get(cId) === 'edit',
      };
    });
    res.json({ classes: enriched });
  });

  app.post('/api/classes', requireAuth, requireRole('admin', 'teacher'), (req: AuthenticatedRequest, res: Response) => {
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    let code = typeof req.body?.code === 'string' ? req.body.code.trim().toUpperCase().replace(/[^A-Z0-9]/g, '') : '';
    const rawSubId = req.body?.subject_id ? Number(req.body.subject_id) : null;
    const subjectId = rawSubId && Number.isInteger(rawSubId) && rawSubId > 0 ? rawSubId : null;
    const description = typeof req.body?.description === 'string' ? req.body.description.trim() : '';
    const requireApproval = req.body?.require_approval ? 1 : 0;

    if (!name) {
      res.status(400).json({ error: 'Tên lớp học là bắt buộc.' });
      return;
    }
    if (!code) {
      code = generateUniqueClassCode(7);
    } else if (code.length < 3 || code.length > 16) {
      res.status(400).json({ error: 'Mã lớp cần từ 3 đến 16 ký tự chữ in hoa hoặc số.' });
      return;
    }

    const exists = db.prepare('SELECT id FROM classes WHERE code = ?').get(code);
    if (exists) {
      res.status(409).json({ error: 'Mã lớp đã tồn tại.' });
      return;
    }

    const info = db
      .prepare('INSERT INTO classes (name, code, subject_id, description, require_approval, teacher_id) VALUES (?, ?, ?, ?, ?, ?)')
      .run(name, code, subjectId, description, requireApproval, req.user!.id);
    const created = getClassRecord(Number(info.lastInsertRowid));
    res.status(201).json({ classroom: created });
  });

  app.get('/api/classes/import-template-xlsx', requireAuth, requireRole('admin', 'teacher'), async (_req: AuthenticatedRequest, res: Response) => {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('DanhSachHocSinh');
    sheet.columns = [
      { header: 'ho_ten', key: 'ho_ten', width: 28 },
      { header: 'ten_dang_nhap', key: 'ten_dang_nhap', width: 22 },
      { header: 'mat_khau', key: 'mat_khau', width: 18 },
    ];
    sheet.addRow({ ho_ten: 'Nguyễn Văn An', ten_dang_nhap: 'hs.an01', mat_khau: '123456' });
    sheet.addRow({ ho_ten: 'Trần Thị Bình', ten_dang_nhap: 'hs.binh02', mat_khau: '123456' });

    const buffer = await workbook.xlsx.writeBuffer();
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="mau-nhap-hoc-sinh-lop.xlsx"');
    res.send(Buffer.from(buffer));
  });

  app.post('/api/classes/join', requireAuth, requireRole('admin', 'student'), (req: AuthenticatedRequest, res: Response) => {
    let rawCode = typeof req.body?.code === 'string' ? req.body.code.trim() : '';
    if (rawCode.includes('joinCode=')) {
      const m = rawCode.match(/joinCode=([A-Za-z0-9]+)/i);
      if (m) rawCode = m[1];
    } else if (/\/tham-gia\/([A-Za-z0-9]+)/i.test(rawCode)) {
      const m = rawCode.match(/\/tham-gia\/([A-Za-z0-9]+)/i);
      if (m) rawCode = m[1];
    }
    const code = rawCode.trim().toUpperCase();
    if (!code) {
      res.status(400).json({ code: 'CLASS_CODE_REQUIRED', error: 'Vui lòng nhập mã lớp.' });
      return;
    }
    const classroom = db
      .prepare(
        `SELECT c.id, c.name, c.is_archived, c.require_approval, s.name as subject_name
         FROM classes c
         LEFT JOIN subjects s ON s.id = c.subject_id
         WHERE c.code = ?`
      )
      .get(code) as
      | { id: number; name: string; is_archived: number; require_approval: number; subject_name: string | null }
      | undefined;
    if (!classroom || classroom.is_archived === 1) {
      res.status(404).json({ code: 'CLASS_NOT_FOUND_OR_ARCHIVED', error: 'Mã lớp không tồn tại hoặc lớp đã được lưu trữ.' });
      return;
    }

    const existing = db
      .prepare('SELECT status FROM class_members WHERE class_id = ? AND user_id = ?')
      .get(classroom.id, req.user!.id) as { status: 'approved' | 'pending' } | undefined;

    if (existing) {
      res.json({
        ok: true,
        status: existing.status,
        pending: existing.status === 'pending',
        already_member: existing.status === 'approved',
        already_pending: existing.status === 'pending',
        classroom: { id: classroom.id, name: classroom.name, subject_name: classroom.subject_name },
      });
      return;
    }

    const nextStatus = req.user!.role === 'student' && classroom.require_approval === 1 ? 'pending' : 'approved';
    db.prepare('INSERT INTO class_members (class_id, user_id, status) VALUES (?, ?, ?)').run(
      classroom.id,
      req.user!.id,
      nextStatus
    );
    if (nextStatus === 'approved' && req.user!.role === 'student') {
      notifyStudentOpenExamsInClass(classroom.id, [req.user!.id]);
    }
    res.json({
      ok: true,
      status: nextStatus,
      pending: nextStatus === 'pending',
      classroom: { id: classroom.id, name: classroom.name, subject_name: classroom.subject_name },
    });
  });

  app.get('/api/classes/:id', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const classId = Number(req.params.id);
    if (!Number.isInteger(classId)) {
      res.status(400).json({ error: 'ID lớp học không hợp lệ.' });
      return;
    }
    const classroom = getClassRecord(classId);
    if (!classroom) {
      res.status(404).json({ error: 'Không tìm thấy lớp học.' });
      return;
    }
    if (!canAccessClass(req.user!, classroom)) {
      res.status(403).json({ error: 'Bạn chưa thuộc lớp học này nên không có quyền truy cập.' });
      return;
    }

    const memberRows = db
      .prepare(
        `SELECT u.id, u.username, u.full_name, u.avatar_url, u.role, u.status,
                COALESCE(cm.status, 'approved') as membership_status, cm.joined_at
         FROM class_members cm
         JOIN users u ON u.id = cm.user_id
         WHERE cm.class_id = ?
         ORDER BY u.full_name ASC`
      )
      .all(classId) as Array<{
        id: number;
        username: string;
        full_name: string;
        avatar_url: string;
        role: UserRole;
        status: string;
        membership_status: 'approved' | 'pending';
        joined_at: string;
      }>;

    const ownerUser = db
      .prepare('SELECT id, username, full_name, avatar_url, role, status, created_at FROM users WHERE id = ?')
      .get(classroom.teacher_id) as
      | { id: number; username: string; full_name: string; avatar_url: string; role: UserRole; status: string; created_at: string }
      | undefined;

    const teachersMap = new Map<
      number,
      { id: number; username: string; full_name: string; avatar_url: string; role: UserRole; status: string; is_owner: boolean; joined_at: string }
    >();
    if (ownerUser) {
      teachersMap.set(ownerUser.id, {
        ...ownerUser,
        is_owner: true,
        joined_at: classroom.created_at,
      });
    }
    const approvedStudents: Array<{
      id: number;
      username: string;
      full_name: string;
      avatar_url: string;
      role: UserRole;
      status: string;
      joined_at: string;
    }> = [];
    const pendingStudents: Array<{
      id: number;
      username: string;
      full_name: string;
      avatar_url: string;
      role: UserRole;
      status: string;
      joined_at: string;
    }> = [];

    for (const m of memberRows) {
      if (m.role === 'teacher' || m.role === 'admin') {
        if (!teachersMap.has(m.id)) {
          teachersMap.set(m.id, {
            id: m.id,
            username: m.username,
            full_name: m.full_name,
            avatar_url: m.avatar_url || '',
            role: m.role,
            status: m.status,
            is_owner: m.id === classroom.teacher_id,
            joined_at: m.joined_at,
          });
        }
      } else if (m.membership_status === 'pending') {
        pendingStudents.push({
          id: m.id,
          username: m.username,
          full_name: m.full_name,
          avatar_url: m.avatar_url || '',
          role: m.role,
          status: m.status,
          joined_at: m.joined_at,
        });
      } else {
        approvedStudents.push({
          id: m.id,
          username: m.username,
          full_name: m.full_name,
          avatar_url: m.avatar_url || '',
          role: m.role,
          status: m.status,
          joined_at: m.joined_at,
        });
      }
    }

    const deleteSummary = getClassDeleteSummary(classId);

    if (req.user!.role === 'student') {
      res.json({
        classroom: {
          id: classroom.id,
          name: classroom.name,
          subject_id: classroom.subject_id,
          subject_name: classroom.subject_name,
          description: classroom.description,
          is_archived: classroom.is_archived,
          teacher_id: classroom.teacher_id,
          teacher_name: classroom.teacher_name,
          created_at: classroom.created_at,
          is_owner: false,
          is_shared: false,
          shared_count: 0,
          member_count: approvedStudents.length,
          post_count: deleteSummary.post_count,
          exam_count: deleteSummary.exam_count,
          assignment_count: deleteSummary.assignment_count,
          material_count: deleteSummary.material_count,
        },
        teachers: Array.from(teachersMap.values()).map((t) => ({
          id: t.id,
          full_name: t.full_name,
          avatar_url: t.avatar_url || '',
          role: t.role,
          is_owner: t.is_owner,
        })),
        students: approvedStudents.map((s) => ({
          id: s.id,
          full_name: s.full_name,
          avatar_url: s.avatar_url || '',
        })),
        can_manage: false,
      });
      return;
    }

    const sharePerm =
      req.user!.role === 'teacher' && classroom.teacher_id !== req.user!.id
        ? getResourcePermission(req.user!, 'class', classId, classroom.teacher_id)
        : null;
    const classPerm =
      req.user!.role === 'admin' || classroom.teacher_id === req.user!.id
        ? ('owner' as const)
        : (sharePerm || ('view' as const));
    const canShare = req.user!.role === 'admin' || classroom.teacher_id === req.user!.id;

    res.json({
      classroom: {
        ...classroom,
        is_owner: canShare,
        is_shared: sharePerm !== null,
        permission: classPerm,
        shared_count: canShare ? getResourceShareCount('class', classId) : 0,
        member_count: approvedStudents.length,
        pending_count: pendingStudents.length,
        post_count: deleteSummary.post_count,
        exam_count: deleteSummary.exam_count,
        assignment_count: deleteSummary.assignment_count,
        material_count: deleteSummary.material_count,
        submission_count: deleteSummary.submission_count,
        attempt_count: deleteSummary.attempt_count,
      },
      teachers: Array.from(teachersMap.values()),
      students: approvedStudents,
      pending_students: pendingStudents,
      can_manage: canManageClass(req.user!, classroom),
    });
  });

  app.patch('/api/classes/:id', requireAuth, requireRole('admin', 'teacher'), (req: AuthenticatedRequest, res: Response) => {
    const classId = Number(req.params.id);
    if (!Number.isInteger(classId)) {
      res.status(400).json({ error: 'ID lớp học không hợp lệ.' });
      return;
    }
    const classroom = getClassRecord(classId);
    if (!classroom) {
      res.status(404).json({ error: 'Không tìm thấy lớp học.' });
      return;
    }
    if (!canManageClass(req.user!, classroom)) {
      res.status(403).json({ error: 'Bạn chỉ có quyền chỉnh sửa lớp do mình phụ trách.' });
      return;
    }

    const name = typeof req.body?.name === 'string' && req.body.name.trim() ? req.body.name.trim() : classroom.name;
    const description = typeof req.body?.description === 'string' ? req.body.description.trim() : classroom.description;
    let subjectId = classroom.subject_id;
    if (req.body?.subject_id !== undefined) {
      const parsed = Number(req.body.subject_id);
      subjectId = Number.isInteger(parsed) && parsed > 0 ? parsed : null;
    }

    let code = classroom.code;
    if (req.body?.regenerate_code === true) {
      code = generateUniqueClassCode(7);
    } else if (typeof req.body?.code === 'string' && req.body.code.trim()) {
      const cleaned = req.body.code.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
      if (cleaned.length < 3) {
        res.status(400).json({ error: 'Mã lớp cần ít nhất 3 ký tự chữ cái hoặc số.' });
        return;
      }
      code = cleaned;
    }

    if (code !== classroom.code) {
      const dup = db.prepare('SELECT id FROM classes WHERE code = ? AND id != ?').get(code, classId);
      if (dup) {
        res.status(409).json({ error: `Mã lớp "${code}" đã được sử dụng bởi lớp khác.` });
        return;
      }
    }

    const isArchived =
      req.body?.is_archived !== undefined ? (req.body.is_archived ? 1 : 0) : classroom.is_archived;
    const requireApproval =
      req.body?.require_approval !== undefined ? (req.body.require_approval ? 1 : 0) : classroom.require_approval;

    db.prepare(
      'UPDATE classes SET name = ?, code = ?, subject_id = ?, description = ?, is_archived = ?, require_approval = ? WHERE id = ?'
    ).run(name, code, subjectId, description, isArchived, requireApproval, classId);

    if (Number(classroom.is_archived ?? 0) !== Number(isArchived ?? 0)) {
      emitNotificationsUpdateToUsers(getClassNotificationStudentIds(classId));
    }

    res.json({ classroom: getClassRecord(classId) });
  });

  app.get('/api/classes/:id/delete-summary', requireAuth, requireRole('admin', 'teacher'), (req: AuthenticatedRequest, res: Response) => {
    const classId = Number(req.params.id);
    if (!Number.isInteger(classId)) {
      res.status(400).json({ error: 'ID lớp học không hợp lệ.' });
      return;
    }
    const classroom = getClassRecord(classId);
    if (!classroom) {
      res.status(404).json({ error: 'Không tìm thấy lớp học.' });
      return;
    }
    if (!canOwnerOrAdminClass(req.user!, classroom)) {
      res.status(403).json({ error: 'Chỉ giáo viên chủ sở hữu lớp hoặc quản trị viên mới có quyền xóa lớp.' });
      return;
    }
    res.json({ summary: getClassDeleteSummary(classId) });
  });

  app.delete('/api/classes/:id', requireAuth, requireRole('admin', 'teacher'), (req: AuthenticatedRequest, res: Response) => {
    const classId = Number(req.params.id);
    if (!Number.isInteger(classId)) {
      res.status(400).json({ error: 'ID lớp học không hợp lệ.' });
      return;
    }
    const classroom = getClassRecord(classId);
    if (!classroom) {
      res.status(404).json({ error: 'Không tìm thấy lớp học.' });
      return;
    }
    if (!canOwnerOrAdminClass(req.user!, classroom)) {
      res.status(403).json({ error: 'Chỉ giáo viên chủ sở hữu lớp hoặc quản trị viên mới có quyền xóa lớp.' });
      return;
    }

    // Clean up stored files owned by this class before cascading delete
    const classStudentIds = getClassNotificationStudentIds(classId);
    const postFiles = db.prepare('SELECT attachment_stored FROM class_posts WHERE class_id = ?').all(classId) as Array<{
      attachment_stored: string;
    }>;
    const assignFiles = db
      .prepare('SELECT attachment_stored FROM class_assignments WHERE class_id = ?')
      .all(classId) as Array<{ attachment_stored: string }>;
    const subFiles = db
      .prepare(
        `SELECT s.file_stored FROM assignment_submissions s
         JOIN class_assignments a ON a.id = s.assignment_id
         WHERE a.class_id = ?`
      )
      .all(classId) as Array<{ file_stored: string }>;
    const matFiles = db.prepare('SELECT stored_name FROM materials WHERE class_id = ?').all(classId) as Array<{
      stored_name: string;
    }>;

    db.transaction(() => {
      db.prepare('DELETE FROM classes WHERE id = ?').run(classId);
      cleanupResourceShares('class', classId);
    })();
    for (const f of postFiles) unlinkStoredUpload(f.attachment_stored);
    for (const f of assignFiles) unlinkStoredUpload(f.attachment_stored);
    for (const f of subFiles) unlinkStoredUpload(f.file_stored);
    for (const f of matFiles) unlinkStoredUpload(f.stored_name);

    if (classStudentIds.length > 0) {
      emitNotificationsUpdateToUsers(classStudentIds);
    }

    res.json({ ok: true });
  });

  app.post('/api/classes/:id/members', requireAuth, requireRole('admin', 'teacher'), (req: AuthenticatedRequest, res: Response) => {
    const classId = Number(req.params.id);
    const username = typeof req.body?.username === 'string' ? req.body.username.trim().toLowerCase() : '';
    if (!Number.isInteger(classId) || !username) {
      res.status(400).json({ error: 'Thiếu thông tin lớp học hoặc tên đăng nhập thí sinh.' });
      return;
    }

    const classroom = db.prepare('SELECT id, teacher_id FROM classes WHERE id = ?').get(classId) as
      | { id: number; teacher_id: number }
      | undefined;
    if (!classroom) {
      res.status(404).json({ error: 'Không tìm thấy lớp học.' });
      return;
    }
    if (!canManageClass(req.user!, classroom)) {
      res.status(403).json({ error: 'Bạn chỉ có quyền quản lý thành viên lớp do mình phụ trách.' });
      return;
    }

    const memberUser = db.prepare('SELECT id, username, full_name, role, status FROM users WHERE username = ?').get(username) as
      | { id: number; username: string; full_name: string; role: UserRole; status: string }
      | undefined;
    if (!memberUser) {
      res.status(404).json({ error: `Không tìm thấy tài khoản "${username}".` });
      return;
    }

    db.prepare(
      `INSERT INTO class_members (class_id, user_id, status) VALUES (?, ?, 'approved')
       ON CONFLICT(class_id, user_id) DO UPDATE SET status = 'approved'`
    ).run(classId, memberUser.id);
    if (memberUser.role === 'student') {
      notifyStudentOpenExamsInClass(classId, [memberUser.id]);
    }
    res.json({ ok: true, member: memberUser });
  });

  app.post('/api/classes/:id/register-student', requireAuth, requireRole('admin', 'teacher'), (req: AuthenticatedRequest, res: Response) => {
    const classId = Number(req.params.id);
    const username = typeof req.body?.username === 'string' ? req.body.username.trim().toLowerCase() : '';
    const fullName = typeof req.body?.full_name === 'string' ? req.body.full_name.trim() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    if (!Number.isInteger(classId)) {
      res.status(400).json({ error: 'ID lớp học không hợp lệ.' });
      return;
    }
    if (!/^[a-z0-9_.-]{3,32}$/.test(username)) {
      res.status(400).json({ error: 'Tên đăng nhập gồm 3–32 ký tự chữ thường không dấu, số hoặc _.-' });
      return;
    }
    if (fullName.length < 2) {
      res.status(400).json({ error: 'Họ và tên học sinh phải có ít nhất 2 ký tự.' });
      return;
    }
    if (password.length < 6) {
      res.status(400).json({ error: 'Mật khẩu phải có ít nhất 6 ký tự.' });
      return;
    }

    const classroom = db.prepare('SELECT id, name, teacher_id FROM classes WHERE id = ?').get(classId) as
      | { id: number; name: string; teacher_id: number }
      | undefined;
    if (!classroom) {
      res.status(404).json({ error: 'Không tìm thấy lớp học.' });
      return;
    }
    if (!canManageClass(req.user!, classroom)) {
      res.status(403).json({ error: 'Bạn chỉ có quyền đăng ký học sinh vào lớp do mình phụ trách.' });
      return;
    }

    const tx = db.transaction(() => {
      const existing = db.prepare('SELECT id FROM users WHERE username = ?').get(username);
      if (existing) {
        return { duplicate: true as const };
      }
      const info = db
        .prepare("INSERT INTO users (username, password_hash, full_name, role, status) VALUES (?, ?, ?, 'student', 'active')")
        .run(username, hashPassword(password), fullName);
      const userId = Number(info.lastInsertRowid);
      db.prepare("INSERT OR IGNORE INTO class_members (class_id, user_id, status) VALUES (?, ?, 'approved')").run(classId, userId);
      return { duplicate: false as const, userId };
    });

    const result = tx();
    if (result.duplicate) {
      res.status(409).json({
        error: `Tên đăng nhập "${username}" đã tồn tại. Nếu học sinh đã có tài khoản, hãy dùng mục "Thêm" bên cạnh.`,
      });
      return;
    }

    notifyStudentOpenExamsInClass(classId, [result.userId]);

    res.status(201).json({
      ok: true,
      member: { id: result.userId, username, full_name: fullName, role: 'student' },
    });
  });

  app.post(
    '/api/classes/:id/import-students',
    requireAuth,
    requireRole('admin', 'teacher'),
    handleSingleFileUpload,
    async (req: AuthenticatedRequest, res: Response) => {
      const classId = Number(req.params.id);
      if (!Number.isInteger(classId)) {
        res.status(400).json({ error: 'ID lớp học không hợp lệ.' });
        return;
      }
      const classroom = db.prepare('SELECT id, teacher_id FROM classes WHERE id = ?').get(classId) as
        | { id: number; teacher_id: number }
        | undefined;
      if (!classroom) {
        res.status(404).json({ error: 'Không tìm thấy lớp học.' });
        return;
      }
      if (!canManageClass(req.user!, classroom)) {
        res.status(403).json({ error: 'Bạn chỉ có quyền nhập danh sách học sinh vào lớp do mình phụ trách.' });
        return;
      }
      if (!req.file) {
        res.status(400).json({ error: 'Vui lòng chọn tệp Excel (.xlsx, .xls) hoặc CSV (.csv).' });
        return;
      }

      const defaultPassword = typeof req.body?.default_password === 'string' ? req.body.default_password : '';
      const originalName = decodeUploadedFilename(req.file.originalname);
      const ext = path.extname(originalName).toLowerCase();

      let rows: string[][] = [];
      try {
        if (ext === '.csv') {
          rows = parseCsvRows(req.file.buffer.toString('utf8'));
        } else if (ext === '.xlsx' || ext === '.xls') {
          const workbook = new ExcelJS.Workbook();
          await workbook.xlsx.load(req.file.buffer as unknown as ArrayBuffer);
          const sheet = workbook.worksheets[0];
          if (!sheet) {
            res.status(400).json({ error: 'Tệp Excel không có sheet dữ liệu.' });
            return;
          }
          sheet.eachRow((row) => {
            const vals = row.values as unknown[];
            const line: string[] = [];
            for (let c = 1; c < vals.length; c++) {
              const cell = vals[c];
              line.push(cell === null || cell === undefined ? '' : String(cell).trim());
            }
            if (line.some((s) => s.length > 0)) {
              rows.push(line);
            }
          });
        } else {
          res.status(400).json({ error: 'Chỉ hỗ trợ tệp Excel (.xlsx) hoặc CSV (.csv).' });
          return;
        }
      } catch {
        res.status(400).json({ error: 'Không thể đọc tệp Excel/CSV. Vui lòng kiểm tra định dạng tệp.' });
        return;
      }

      if (rows.length < 2) {
        res.status(400).json({ error: 'Tệp cần có dòng tiêu đề và ít nhất 1 dòng học sinh.' });
        return;
      }

      const normHeader = (s: string) =>
        s
          .toLowerCase()
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .replace(/[^a-z0-9]/g, '');

      const headers = rows[0].map(normHeader);
      const findIdx = (keys: string[], fallback: number) => {
        const idx = headers.findIndex((h) => keys.some((k) => h.includes(k)));
        return idx >= 0 ? idx : fallback;
      };
      const idxName = findIdx(['hoten', 'fullname', 'name', 'hovaten'], 0);
      const idxUser = findIdx(['tendangnhap', 'username', 'masv', 'taikhoan'], 1);
      const idxPass = headers.findIndex((h) => ['matkhau', 'password', 'pass'].some((k) => h.includes(k)));

      let createdCount = 0;
      let addedExistingCount = 0;
      const errors: string[] = [];

      const findUserStmt = db.prepare('SELECT id, role FROM users WHERE username = ?');
      const createUserStmt = db.prepare(
        "INSERT INTO users (username, password_hash, full_name, role, status) VALUES (?, ?, ?, 'student', 'active')"
      );
      const addMemberStmt = db.prepare(
        `INSERT INTO class_members (class_id, user_id, status) VALUES (?, ?, 'approved')
         ON CONFLICT(class_id, user_id) DO UPDATE SET status = 'approved'`
      );
      const addedStudentIds: number[] = [];

      db.transaction(() => {
        for (let i = 1; i < rows.length; i++) {
          const cols = rows[i];
          const fullName = (cols[idxName] || '').trim();
          const username = (cols[idxUser] || '').trim().toLowerCase();
          const rowPass = idxPass >= 0 ? (cols[idxPass] || '').trim() : '';
          const effectivePass = rowPass || defaultPassword;

          if (!username) {
            errors.push(`Dòng ${i + 1}: thiếu tên đăng nhập.`);
            continue;
          }
          if (!/^[a-z0-9_.-]{3,32}$/.test(username)) {
            errors.push(`Dòng ${i + 1}: tên đăng nhập "${username}" không hợp lệ (3-32 ký tự a-z, 0-9, _.-).`);
            continue;
          }

          const existing = findUserStmt.get(username) as { id: number; role: string } | undefined;
          if (existing) {
            const info = addMemberStmt.run(classId, existing.id);
            if (info.changes > 0) addedExistingCount++;
            if (existing.role === 'student') {
              addedStudentIds.push(existing.id);
            }
            continue;
          }

          if (fullName.length < 2) {
            errors.push(`Dòng ${i + 1}: họ tên cho tài khoản mới "${username}" phải tối thiểu 2 ký tự.`);
            continue;
          }
          if (effectivePass.length < 6) {
            errors.push(
              `Dòng ${i + 1}: thiếu mật khẩu tối thiểu 6 ký tự cho tài khoản mới "${username}" (hãy thêm cột mat_khau hoặc nhập mật khẩu mặc định).`
            );
            continue;
          }

          const userInfo = createUserStmt.run(username, hashPassword(effectivePass), fullName);
          const newUserId = Number(userInfo.lastInsertRowid);
          addMemberStmt.run(classId, newUserId);
          addedStudentIds.push(newUserId);
          createdCount++;
        }
      })();

      if (addedStudentIds.length > 0) {
        notifyStudentOpenExamsInClass(classId, addedStudentIds);
      }

      res.json({ createdCount, addedExistingCount, errors });
    }
  );

  app.delete('/api/classes/:id/members/:userId', requireAuth, requireRole('admin', 'teacher'), (req: AuthenticatedRequest, res: Response) => {
    const classId = Number(req.params.id);
    const userId = Number(req.params.userId);
    const classroom = db.prepare('SELECT id, teacher_id FROM classes WHERE id = ?').get(classId) as
      | { id: number; teacher_id: number }
      | undefined;
    if (!classroom) {
      res.status(404).json({ error: 'Không tìm thấy lớp học.' });
      return;
    }
    if (!canManageClass(req.user!, classroom)) {
      res.status(403).json({ error: 'Bạn chỉ có quyền xóa thành viên lớp do mình phụ trách.' });
      return;
    }
    if (userId === classroom.teacher_id) {
      res.status(400).json({ error: 'Không thể xóa giáo viên chủ nhiệm khỏi lớp.' });
      return;
    }
    db.prepare('DELETE FROM class_members WHERE class_id = ? AND user_id = ?').run(classId, userId);
    cleanupClassMemberExamNotifications(classId, userId);
    res.json({ ok: true });
  });

  app.patch('/api/classes/:id/members/:userId', requireAuth, requireRole('admin', 'teacher'), (req: AuthenticatedRequest, res: Response) => {
    const classId = Number(req.params.id);
    const userId = Number(req.params.userId);
    const action = req.body?.action === 'approve' ? 'approve' : req.body?.action === 'reject' ? 'reject' : null;
    if (!Number.isInteger(classId) || !Number.isInteger(userId) || !action) {
      res.status(400).json({ error: 'Yêu cầu duyệt thành viên không hợp lệ.' });
      return;
    }
    const classroom = db.prepare('SELECT id, teacher_id FROM classes WHERE id = ?').get(classId) as
      | { id: number; teacher_id: number }
      | undefined;
    if (!classroom) {
      res.status(404).json({ error: 'Không tìm thấy lớp học.' });
      return;
    }
    if (!canManageClass(req.user!, classroom)) {
      res.status(403).json({ error: 'Bạn không có quyền duyệt học sinh cho lớp này.' });
      return;
    }
    const member = db
      .prepare('SELECT status FROM class_members WHERE class_id = ? AND user_id = ?')
      .get(classId, userId) as { status: string } | undefined;
    if (!member) {
      res.status(404).json({ error: 'Không tìm thấy yêu cầu tham gia lớp của học sinh này.' });
      return;
    }
    if (action === 'approve') {
      db.prepare("UPDATE class_members SET status = 'approved', joined_at = datetime('now') WHERE class_id = ? AND user_id = ?").run(
        classId,
        userId
      );
      notifyStudentOpenExamsInClass(classId, [userId]);
      res.json({ ok: true, status: 'approved' });
      return;
    }
    db.prepare('DELETE FROM class_members WHERE class_id = ? AND user_id = ?').run(classId, userId);
    cleanupClassMemberExamNotifications(classId, userId);
    res.json({ ok: true, status: 'rejected' });
  });

  app.post('/api/classes/:id/leave', requireAuth, requireRole('admin', 'student'), (req: AuthenticatedRequest, res: Response) => {
    const classId = Number(req.params.id);
    if (!Number.isInteger(classId)) {
      res.status(400).json({ error: 'ID lớp học không hợp lệ.' });
      return;
    }
    const classroom = db.prepare('SELECT id, name FROM classes WHERE id = ?').get(classId) as
      | { id: number; name: string }
      | undefined;
    if (!classroom) {
      res.status(404).json({ error: 'Không tìm thấy lớp học.' });
      return;
    }
    const member = db
      .prepare('SELECT 1 FROM class_members WHERE class_id = ? AND user_id = ?')
      .get(classId, req.user!.id);
    if (!member) {
      res.status(404).json({ error: 'Bạn không phải thành viên của lớp học này.' });
      return;
    }
    // Remove only the membership record; historical exam attempts & assignment submissions remain intact for teachers.
    db.prepare('DELETE FROM class_members WHERE class_id = ? AND user_id = ?').run(classId, req.user!.id);
    cleanupClassMemberExamNotifications(classId, req.user!.id);
    res.json({ ok: true, classroom_name: classroom.name });
  });

  // ---------------- CLASS TAB 1: BẢNG TIN (FEED & COMMENTS) ----------------
  app.get('/api/classes/:id/posts', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const classId = Number(req.params.id);
    const classroom = getClassRecord(classId);
    if (!classroom) {
      res.status(404).json({ error: 'Không tìm thấy lớp học.' });
      return;
    }
    if (!canAccessClass(req.user!, classroom)) {
      res.status(403).json({ error: 'Bạn không thuộc lớp học này.' });
      return;
    }

    const posts = db
      .prepare(
        `SELECT cp.id, cp.class_id, cp.author_id, cp.post_type, cp.content, cp.link_url,
                cp.attachment_name, cp.attachment_ext, cp.attachment_size, cp.is_pinned, cp.ref_id, cp.created_at,
                u.full_name as author_name, u.username as author_username, u.role as author_role
         FROM class_posts cp
         JOIN users u ON u.id = cp.author_id
         WHERE cp.class_id = ?
         ORDER BY cp.is_pinned DESC, cp.id DESC`
      )
      .all(classId) as Array<Record<string, unknown>>;

    const visiblePosts =
      req.user!.role === 'student'
        ? posts.filter((p) => {
            if (p.post_type !== 'exam_notice' || !p.ref_id) return true;
            const refExamId = Number(p.ref_id);
            const examRow = db
              .prepare('SELECT is_published FROM exams WHERE id = ?')
              .get(refExamId) as { is_published: number } | undefined;
            if (!examRow || examRow.is_published !== 1) return false;
            const ecRow = db
              .prepare('SELECT target_user_ids_json FROM exam_classes WHERE exam_id = ? AND class_id = ?')
              .get(refExamId, classId) as { target_user_ids_json: string } | undefined;
            if (!ecRow) return false;
            const targets = parseTargetUserIds(ecRow.target_user_ids_json);
            return targets.length === 0 || targets.includes(req.user!.id);
          })
        : posts;

    const commentStmt = db.prepare(
      `SELECT c.id, c.post_id, c.user_id, c.content, c.created_at, u.username, u.full_name, u.role
       FROM class_post_comments c
       JOIN users u ON u.id = c.user_id
       WHERE c.post_id = ?
       ORDER BY c.id ASC`
    );

    const enriched = visiblePosts.map((p) => ({
      ...p,
      comments: commentStmt.all(p.id),
    }));

    res.json({ posts: enriched });
  });

  app.post(
    '/api/classes/:id/posts',
    requireAuth,
    requireRole('admin', 'teacher'),
    handleSingleFileUpload,
    (req: AuthenticatedRequest, res: Response) => {
      const classId = Number(req.params.id);
      const classroom = getClassRecord(classId);
      if (!classroom) {
        res.status(404).json({ error: 'Không tìm thấy lớp học.' });
        return;
      }
      if (!canManageClass(req.user!, classroom)) {
        res.status(403).json({ error: 'Chỉ giáo viên phụ trách hoặc quản trị viên mới có quyền đăng thông báo.' });
        return;
      }

      const content = typeof req.body?.content === 'string' ? req.body.content.trim() : '';
      const isPinned = req.body?.is_pinned === 'true' || req.body?.is_pinned === true || req.body?.is_pinned === '1' ? 1 : 0;
      const linkCheck = sanitizeHttpUrl(req.body?.link_url);
      if (!linkCheck.ok) {
        res.status(400).json({ error: 'Liên kết đính kèm phải bắt đầu bằng http:// hoặc https://' });
        return;
      }
      if (!content && !req.file && !linkCheck.value) {
        res.status(400).json({ error: 'Vui lòng nhập nội dung thông báo hoặc đính kèm tệp/liên kết.' });
        return;
      }

      let att = { originalName: '', storedName: '', ext: '', mimeType: '', size: 0 };
      if (req.file) {
        const saved = saveUploadedBufferToUploads(req.file, ALLOWED_CLASSROOM_FILE_EXTS);
        if (!saved.ok) {
          res.status(400).json({ error: saved.error });
          return;
        }
        att = saved;
      }

      const info = db
        .prepare(
          `INSERT INTO class_posts (class_id, author_id, post_type, content, link_url, attachment_name, attachment_stored, attachment_mime, attachment_ext, attachment_size, is_pinned)
           VALUES (?, ?, 'announcement', ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          classId,
          req.user!.id,
          content || '(Đính kèm tệp / liên kết)',
          linkCheck.value,
          att.originalName,
          att.storedName,
          att.mimeType,
          att.ext,
          att.size,
          isPinned
        );

      res.status(201).json({ id: Number(info.lastInsertRowid) });
    }
  );

  app.patch('/api/classes/:id/posts/:postId', requireAuth, requireRole('admin', 'teacher'), (req: AuthenticatedRequest, res: Response) => {
    const classId = Number(req.params.id);
    const postId = Number(req.params.postId);
    const classroom = getClassRecord(classId);
    if (!classroom) {
      res.status(404).json({ error: 'Không tìm thấy lớp học.' });
      return;
    }
    if (!canManageClass(req.user!, classroom)) {
      res.status(403).json({ error: 'Không có quyền chỉnh sửa bài đăng.' });
      return;
    }
    const post = db.prepare('SELECT id, is_pinned, content FROM class_posts WHERE id = ? AND class_id = ?').get(postId, classId) as
      | { id: number; is_pinned: number; content: string }
      | undefined;
    if (!post) {
      res.status(404).json({ error: 'Không tìm thấy bài đăng.' });
      return;
    }

    const isPinned = req.body?.is_pinned !== undefined ? (req.body.is_pinned ? 1 : 0) : post.is_pinned;
    const content = typeof req.body?.content === 'string' && req.body.content.trim() ? req.body.content.trim() : post.content;
    db.prepare('UPDATE class_posts SET is_pinned = ?, content = ? WHERE id = ?').run(isPinned, content, postId);
    res.json({ ok: true });
  });

  app.delete('/api/classes/:id/posts/:postId', requireAuth, requireRole('admin', 'teacher'), (req: AuthenticatedRequest, res: Response) => {
    const classId = Number(req.params.id);
    const postId = Number(req.params.postId);
    const classroom = getClassRecord(classId);
    if (!classroom) {
      res.status(404).json({ error: 'Không tìm thấy lớp học.' });
      return;
    }
    if (!canManageClass(req.user!, classroom)) {
      res.status(403).json({ error: 'Chỉ giáo viên phụ trách hoặc quản trị viên mới được xóa bài đăng.' });
      return;
    }
    const post = db
      .prepare('SELECT id, attachment_stored FROM class_posts WHERE id = ? AND class_id = ?')
      .get(postId, classId) as { id: number; attachment_stored: string } | undefined;
    if (!post) {
      res.status(404).json({ error: 'Không tìm thấy bài đăng.' });
      return;
    }
    db.prepare('DELETE FROM class_posts WHERE id = ?').run(postId);
    unlinkStoredUpload(post.attachment_stored);
    res.json({ ok: true });
  });

  app.get('/api/classes/:id/posts/:postId/attachment', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const classId = Number(req.params.id);
    const postId = Number(req.params.postId);
    const classroom = getClassRecord(classId);
    if (!classroom || !canAccessClass(req.user!, classroom)) {
      res.status(403).json({ error: 'Không có quyền truy cập tệp đính kèm.' });
      return;
    }
    const post = db
      .prepare('SELECT attachment_name, attachment_stored, attachment_mime FROM class_posts WHERE id = ? AND class_id = ?')
      .get(postId, classId) as { attachment_name: string; attachment_stored: string; attachment_mime: string } | undefined;
    if (!post || !post.attachment_stored) {
      res.status(404).json({ error: 'Bài đăng không có tệp đính kèm.' });
      return;
    }
    sendStoredUpload(res, post.attachment_stored, post.attachment_name, post.attachment_mime);
  });

  app.post('/api/classes/:id/posts/:postId/comments', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const classId = Number(req.params.id);
    const postId = Number(req.params.postId);
    const classroom = getClassRecord(classId);
    if (!classroom || !canAccessClass(req.user!, classroom)) {
      res.status(403).json({ error: 'Bạn không thuộc lớp học này.' });
      return;
    }
    const post = db.prepare('SELECT id FROM class_posts WHERE id = ? AND class_id = ?').get(postId, classId);
    if (!post) {
      res.status(404).json({ error: 'Không tìm thấy bài đăng.' });
      return;
    }
    const content = typeof req.body?.content === 'string' ? req.body.content.trim() : '';
    if (!content) {
      res.status(400).json({ error: 'Nội dung bình luận không được để trống.' });
      return;
    }

    const info = db
      .prepare('INSERT INTO class_post_comments (post_id, user_id, content) VALUES (?, ?, ?)')
      .run(postId, req.user!.id, content);
    res.status(201).json({ id: Number(info.lastInsertRowid) });
  });

  app.delete('/api/classes/:id/posts/:postId/comments/:commentId', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const classId = Number(req.params.id);
    const postId = Number(req.params.postId);
    const commentId = Number(req.params.commentId);
    const classroom = getClassRecord(classId);
    if (!classroom || !canAccessClass(req.user!, classroom)) {
      res.status(403).json({ error: 'Không có quyền thực hiện.' });
      return;
    }
    const comment = db
      .prepare(
        `SELECT c.id, c.user_id FROM class_post_comments c
         JOIN class_posts p ON p.id = c.post_id
         WHERE c.id = ? AND c.post_id = ? AND p.class_id = ?`
      )
      .get(commentId, postId, classId) as { id: number; user_id: number } | undefined;
    if (!comment) {
      res.status(404).json({ error: 'Không tìm thấy bình luận.' });
      return;
    }
    if (!canManageClass(req.user!, classroom) && comment.user_id !== req.user!.id) {
      res.status(403).json({ error: 'Bạn không có quyền xóa bình luận này.' });
      return;
    }
    db.prepare('DELETE FROM class_post_comments WHERE id = ?').run(commentId);
    res.json({ ok: true });
  });

  // ---------------- CLASS TAB 2: BÀI THI CỦA LỚP ----------------
  app.get('/api/classes/:id/exams', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const classId = Number(req.params.id);
    const classroom = getClassRecord(classId);
    if (!classroom) {
      res.status(404).json({ error: 'Không tìm thấy lớp học.' });
      return;
    }
    if (!canAccessClass(req.user!, classroom)) {
      res.status(403).json({ error: 'Bạn không thuộc lớp học này.' });
      return;
    }

    const isStudent = req.user!.role === 'student';
    const studentCountRow = db
      .prepare(
        `SELECT COUNT(*) as cnt FROM class_members cm
         JOIN users u ON u.id = cm.user_id
         WHERE cm.class_id = ? AND u.role = 'student' AND cm.status = 'approved'`
      )
      .get(classId) as { cnt: number };

    const rows = db
      .prepare(
        `SELECT e.id, e.title, e.subject_id, s.name as subject_name, e.description, e.duration_min,
                e.is_published, e.start_at, e.end_at, e.max_attempts, e.show_score_after_submit,
                e.shuffle_questions, e.shuffle_options, e.allow_review, e.review_mode, e.score_mode, e.pass_score,
                e.password_hash, e.is_public,
                COALESCE(e.require_fullscreen, 1) as require_fullscreen,
                COALESCE(e.block_copy_context, 1) as block_copy_context,
                COALESCE(e.block_tab_key, 1) as block_tab_key,
                COALESCE(e.max_violations, 3) as max_violations,
                COALESCE(e.violation_action, 'flag') as violation_action,
                ec.open_at, ec.close_at, ec.max_attempts_override, ec.target_user_ids_json, ec.assigned_at,
                (SELECT COUNT(*) FROM exam_questions eq WHERE eq.exam_id = e.id) as question_count,
                (SELECT COALESCE(SUM(eq.points), 0) FROM exam_questions eq WHERE eq.exam_id = e.id) as total_points
         FROM exam_classes ec
         JOIN exams e ON e.id = ec.exam_id
         JOIN subjects s ON s.id = e.subject_id
         WHERE ec.class_id = ? ${isStudent ? 'AND e.is_published = 1' : ''}
         ORDER BY ec.assigned_at DESC, e.id DESC`
      )
      .all(classId) as Array<Record<string, unknown>>;

    const submittedCountStmt = db.prepare(
      `SELECT COUNT(DISTINCT a.user_id) as cnt
       FROM attempts a
       JOIN class_members cm ON cm.class_id = ? AND cm.user_id = a.user_id AND cm.status = 'approved'
       WHERE a.exam_id = ? AND a.status != 'in_progress'`
    );
    const myAttemptsStmt = db.prepare(
      `SELECT id, exam_id, status, score, max_score, final_score_10, started_at, deadline_at, submitted_at
       FROM attempts WHERE exam_id = ? AND user_id = ? ORDER BY id DESC`
    );

    const nowMs = Date.now();
    const exams = rows
      .map((r) => {
        const targetUserIds = parseTargetUserIds(r.target_user_ids_json);
        if (isStudent && targetUserIds.length > 0 && !targetUserIds.includes(req.user!.id)) {
          return null;
        }
        const openAt = String(r.open_at || r.start_at || '');
        const closeAt = String(r.close_at || r.end_at || '');
        const maxAttempts = Number(r.max_attempts_override ?? r.max_attempts ?? 1);
        const openMs = openAt ? Date.parse(openAt) : NaN;
        const closeMs = closeAt ? Date.parse(closeAt) : NaN;

        let statusCode: 'upcoming' | 'open' | 'closed' = 'open';
        if (Number.isFinite(openMs) && nowMs < openMs) statusCode = 'upcoming';
        else if (Number.isFinite(closeMs) && nowMs > closeMs) statusCode = 'closed';

        const subRow = submittedCountStmt.get(classId, r.id) as { cnt: number };
        const showScore = Number(r.show_score_after_submit ?? 1) === 1;
        const scoreMode = parseScoreMode(r.score_mode);
        const rawMyAttempts = isStudent
          ? (myAttemptsStmt.all(r.id, req.user!.id) as Array<AnnotatableAttemptRow>)
          : [];
        const officialSummary = isStudent
          ? computeOfficialSummaryForExamAttempts(rawMyAttempts, scoreMode, !showScore)
          : null;
        const myAttempts = isStudent
          ? rawMyAttempts.map((a) => ({
              ...a,
              score: showScore ? a.score : null,
              final_score_10: showScore ? a.final_score_10 : null,
              score_hidden: !showScore && a.status !== 'in_progress',
              exam_score_mode: scoreMode,
              is_official_attempt: officialSummary ? officialSummary.officialAttemptId === Number(a.id) : false,
              included_in_official_avg: officialSummary ? officialSummary.includedAttemptIds.has(Number(a.id)) : false,
              official_score_10: officialSummary ? officialSummary.officialScore10 : null,
            }))
          : undefined;

        const reviewMode = parseReviewMode(r.review_mode, r.allow_review);
        const hasPassword = typeof r.password_hash === 'string' && r.password_hash.trim().length > 0;
        const passScore = r.pass_score !== null && r.pass_score !== undefined ? Number(r.pass_score) : null;

        return {
          id: r.id,
          title: r.title,
          subject_id: r.subject_id,
          subject_name: r.subject_name,
          description: r.description,
          duration_min: r.duration_min,
          question_count: r.question_count,
          total_points: r.total_points,
          is_published: r.is_published,
          shuffle_questions: Number(r.shuffle_questions ?? 1),
          shuffle_options: Number(r.shuffle_options ?? 1),
          allow_review: reviewMode === 'never' ? 0 : 1,
          review_mode: reviewMode,
          score_mode: scoreMode,
          pass_score: passScore,
          has_password: hasPassword,
          is_public: Number(r.is_public ?? 0) === 1 ? 1 : 0,
          show_score_after_submit: Number(r.show_score_after_submit ?? 1),
          require_fullscreen: Number(r.require_fullscreen ?? 1),
          block_copy_context: Number(r.block_copy_context ?? 1),
          block_tab_key: Number(r.block_tab_key ?? 1),
          max_violations: Number(r.max_violations ?? 3),
          violation_action: String(r.violation_action || 'flag'),
          open_at: openAt,
          close_at: closeAt,
          max_attempts: maxAttempts,
          target_user_ids: targetUserIds,
          assigned_at: r.assigned_at,
          status_code: statusCode,
          submitted_student_count: subRow.cnt,
          total_students: targetUserIds.length > 0 ? targetUserIds.length : studentCountRow.cnt,
          my_attempts: myAttempts,
        };
      })
      .filter(Boolean);

    res.json({ exams });
  });

  app.post('/api/classes/:id/exams', requireAuth, requireRole('admin', 'teacher'), (req: AuthenticatedRequest, res: Response) => {
    const classId = Number(req.params.id);
    const examId = Number(req.body?.exam_id);
    const classroom = getClassRecord(classId);
    if (!classroom) {
      res.status(404).json({ error: 'Không tìm thấy lớp học.' });
      return;
    }
    if (!canManageClass(req.user!, classroom)) {
      res.status(403).json({ error: 'Chỉ giáo viên phụ trách hoặc quản trị viên mới có thể giao đề thi cho lớp.' });
      return;
    }
    if (!Number.isInteger(examId)) {
      res.status(400).json({ error: 'Vui lòng chọn đề thi hợp lệ.' });
      return;
    }

    const exam = db
      .prepare('SELECT id, title, duration_min, start_at, end_at, is_published, created_by FROM exams WHERE id = ?')
      .get(examId) as
      | {
          id: number;
          title: string;
          duration_min: number;
          start_at: string;
          end_at: string;
          is_published: number;
          created_by: number;
        }
      | undefined;
    if (!exam) {
      res.status(404).json({ error: 'Không tìm thấy đề thi.' });
      return;
    }
    const examPerm = getResourcePermission(req.user!, 'exam', examId, exam.created_by);
    if (!canViewResource(examPerm)) {
      res.status(403).json({ error: 'Bạn không có quyền giao đề thi thuộc sở hữu của giáo viên khác.' });
      return;
    }
    if (exam.is_published !== 1) {
      res.status(400).json({ error: 'Chỉ có thể giao các đề thi ở trạng thái Đã xuất bản.' });
      return;
    }

    const parsedOpen = parseOptionalIsoDate(req.body?.open_at);
    const parsedClose = parseOptionalIsoDate(req.body?.close_at);
    if (!parsedOpen.ok || !parsedClose.ok) {
      res.status(400).json({ error: 'Định dạng thời gian mở/đóng đề thi không hợp lệ.' });
      return;
    }
    const windowErr = validateExamDateWindow(parsedOpen.value, parsedClose.value, exam.duration_min);
    if (windowErr) {
      res.status(400).json({ error: windowErr });
      return;
    }

    const rawMax = req.body?.max_attempts !== undefined && req.body?.max_attempts !== '' ? Number(req.body.max_attempts) : null;
    const maxAttemptsOverride = rawMax !== null && Number.isFinite(rawMax) ? Math.max(1, Math.min(20, Math.round(rawMax))) : null;

    const existingAssign = db
      .prepare('SELECT open_at, close_at, target_user_ids_json FROM exam_classes WHERE exam_id = ? AND class_id = ?')
      .get(examId, classId) as { open_at: string; close_at: string; target_user_ids_json: string } | undefined;

    const qCountRow = db
      .prepare('SELECT COUNT(*) as cnt FROM exam_questions WHERE exam_id = ?')
      .get(examId) as { cnt: number } | undefined;
    const questionCount = Number(qCountRow?.cnt || 0);
    const effectiveOpen = parsedOpen.value || String(exam.start_at || '');
    const effectiveClose = parsedClose.value || String(exam.end_at || '');

    db.transaction(() => {
      db.prepare(
        `INSERT INTO exam_classes (exam_id, class_id, open_at, close_at, max_attempts_override, assigned_at)
         VALUES (?, ?, ?, ?, ?, datetime('now'))
         ON CONFLICT(exam_id, class_id) DO UPDATE SET
           open_at = excluded.open_at,
           close_at = excluded.close_at,
           max_attempts_override = excluded.max_attempts_override,
           assigned_at = datetime('now')`
      ).run(examId, classId, parsedOpen.value, parsedClose.value, maxAttemptsOverride);

      if (!existingAssign && Number(classroom.is_archived ?? 0) === 0) {
        const deadlineHint = effectiveClose
          ? ` Hạn đóng đề: ${new Date(effectiveClose).toLocaleString('vi-VN')}.`
          : '';
        const countLabel = questionCount > 0 ? `${questionCount} câu, thời lượng: ` : 'Thời lượng: ';
        const noticeText = `Đã giao bài thi mới: "${exam.title}" (${countLabel}${exam.duration_min} phút).${deadlineHint}`;
        db.prepare(
          `INSERT INTO class_posts (class_id, author_id, post_type, content, ref_id)
           VALUES (?, ?, 'exam_notice', ?, ?)`
        ).run(classId, req.user!.id, noticeText, examId);
      }
    })();

    if (Number(classroom.is_archived ?? 0) === 0) {
      const targetUserIds = existingAssign ? parseTargetUserIds(existingAssign.target_user_ids_json) : undefined;
      notifyStudentsExamAssigned({
        examId,
        title: exam.title,
        durationMin: exam.duration_min,
        questionCount,
        openAt: effectiveOpen,
        closeAt: effectiveClose,
        authorId: req.user!.id,
        assignments: [
          {
            classId,
            className: classroom.name,
            openAt: effectiveOpen,
            closeAt: effectiveClose,
            ...(targetUserIds && targetUserIds.length > 0 ? { targetUserIds } : {}),
          },
        ],
        skipClassPost: true,
      });

      if (
        existingAssign &&
        (parsedOpen.value !== String(existingAssign.open_at || '') ||
          parsedClose.value !== String(existingAssign.close_at || ''))
      ) {
        const studentIds = getClassNotificationStudentIds(classId, targetUserIds);
        createNotificationsForUsers(studentIds, {
          type: 'exam_schedule',
          title: `Cập nhật lịch thi: ${exam.title}`,
          body: `Lớp ${classroom.name} · ${formatExamScheduleWindowVi(effectiveOpen, effectiveClose)}`,
          link: `/de-thi/${examId}`,
          examId,
          classId,
          metadata: {
            examId,
            examTitle: exam.title,
            classId,
            className: classroom.name,
            classNames: [classroom.name],
            openAt: effectiveOpen,
            closeAt: effectiveClose,
            durationMin: exam.duration_min,
            ...(questionCount > 0 ? { questionCount } : {}),
          },
        });
        syncExistingExamAssignedNotifications({
          examId,
          title: exam.title,
          durationMin: exam.duration_min,
          questionCount,
          classId,
          openAt: effectiveOpen,
          closeAt: effectiveClose,
        });
      }
    }

    res.status(201).json({ ok: true });
  });

  app.post(
    '/api/classes/:id/exams/upload-and-assign',
    requireAuth,
    requireRole('admin', 'teacher'),
    (req: AuthenticatedRequest, res: Response) => {
      const classId = Number(req.params.id);
      const classroom = getClassRecord(classId);
      if (!classroom) {
        res.status(404).json({ error: 'Không tìm thấy lớp học.' });
        return;
      }
      if (!canManageClass(req.user!, classroom)) {
        res.status(403).json({ error: 'Chỉ giáo viên phụ trách hoặc quản trị viên mới có thể tạo và giao đề cho lớp này.' });
        return;
      }

      const nowMs = Date.now();
      pruneUploadAssignIdempotencyCache(nowMs);
      const rawIdemKey = typeof req.body?.idempotency_key === 'string' ? req.body.idempotency_key.trim().slice(0, 100) : '';
      const cacheKey = rawIdemKey ? `${req.user!.id}:${classId}:${rawIdemKey}` : '';

      if (cacheKey) {
        const cached = uploadAssignIdempotencyCache.get(cacheKey);
        if (cached) {
          res.status(201).json(cached.payload);
          return;
        }
        if (uploadAssignInFlightKeys.has(cacheKey)) {
          res.status(409).json({ error: 'Yêu cầu giao đề đang được xử lý, vui lòng đợi trong giây lát.' });
          return;
        }
        uploadAssignInFlightKeys.add(cacheKey);
      }

      try {
        const title = sanitizeExamRichText(req.body?.title).slice(0, 200);
        if (!title || title.length < 2) {
          res.status(400).json({ error: 'Tên đề thi phải có ít nhất 2 ký tự.' });
          return;
        }

        const subjectId = Number(req.body?.subject_id);
        if (!Number.isInteger(subjectId) || subjectId <= 0) {
          res.status(400).json({ error: 'Vui lòng chọn môn học hợp lệ.' });
          return;
        }
        const subjectExists = db.prepare('SELECT id FROM subjects WHERE id = ?').get(subjectId);
        if (!subjectExists) {
          res.status(404).json({ error: 'Môn học đã chọn không tồn tại.' });
          return;
        }

        const description = sanitizeExamRichText(req.body?.description).slice(0, 2000);
        const durationMin = Math.max(1, Math.min(300, Math.round(Number(req.body?.duration_min) || 45)));
        const maxAttempts = Math.max(1, Math.min(20, Math.round(Number(req.body?.max_attempts) || 1)));
        const defaultTopic = sanitizeExamRichText(req.body?.topic || 'Chung').slice(0, 120) || 'Chung';
        const difficulty = ['easy', 'medium', 'hard'].includes(req.body?.difficulty) ? String(req.body.difficulty) : 'medium';
        const pointsPerQuestion = Math.max(0.01, Math.min(100, Number(req.body?.points_per_question) || 1.0));

        const parsedOpen = parseOptionalIsoDate(req.body?.open_at);
        const parsedClose = parseOptionalIsoDate(req.body?.close_at);
        if (!parsedOpen.ok || !parsedClose.ok) {
          res.status(400).json({ error: 'Định dạng thời gian mở/đóng đề thi không hợp lệ.' });
          return;
        }
        const windowErr = validateExamDateWindow(parsedOpen.value, parsedClose.value, durationMin);
        if (windowErr) {
          res.status(400).json({ error: windowErr });
          return;
        }

        const parsedPassScore = parsePassScore(req.body?.pass_score);
        if (!parsedPassScore.ok) {
          res.status(400).json({ error: 'Điểm đạt phải nằm trong khoảng từ 0 đến 10.' });
          return;
        }
        const rawExamPassword = typeof req.body?.exam_password === 'string' ? req.body.exam_password.trim() : '';
        const passwordHash = rawExamPassword ? hashPassword(rawExamPassword) : '';
        const reviewMode = parseReviewMode(req.body?.review_mode, req.body?.allow_review);
        const scoreMode = parseScoreMode(req.body?.score_mode);

        const shuffleQuestions = req.body?.shuffle_questions !== false ? 1 : 0;
        const shuffleOptions = req.body?.shuffle_options !== false ? 1 : 0;
        const allowReview = reviewMode === 'never' ? 0 : 1;
        const showScoreAfterSubmit = req.body?.show_score_after_submit !== false ? 1 : 0;
        const requireFullscreen = req.body?.require_fullscreen !== false ? 1 : 0;
        const blockCopyContext = req.body?.block_copy_context !== false ? 1 : 0;
        const blockTabKey = req.body?.block_tab_key !== false ? 1 : 0;
        const maxViolations = Math.max(1, Math.min(50, Math.round(Number(req.body?.max_violations) || 3)));
        const rawViolationAction = typeof req.body?.violation_action === 'string' ? req.body.violation_action : 'flag';
        const violationAction: 'warn' | 'flag' | 'auto_submit' =
          rawViolationAction === 'warn' || rawViolationAction === 'auto_submit' ? rawViolationAction : 'flag';

        const targetMode = req.body?.target_mode === 'selected' ? 'selected' : 'all';
        let targetUserIds: number[] = [];
        if (targetMode === 'selected') {
          const requestedIds: number[] = Array.isArray(req.body?.target_student_ids)
            ? Array.from(new Set<number>((req.body.target_student_ids as unknown[]).map(Number).filter((n: number) => Number.isInteger(n) && n > 0)))
            : [];
          if (requestedIds.length === 0) {
            res.status(400).json({ error: 'Vui lòng chọn ít nhất 1 học sinh trong lớp hoặc chọn giao cho cả lớp.' });
            return;
          }
          const validStudentRows = db
            .prepare(
              `SELECT cm.user_id FROM class_members cm
               JOIN users u ON u.id = cm.user_id
               WHERE cm.class_id = ? AND u.role = 'student' AND cm.status = 'approved'`
            )
            .all(classId) as Array<{ user_id: number }>;
          const classStudentSet = new Set(validStudentRows.map((r) => r.user_id));
          targetUserIds = requestedIds.filter((id) => classStudentSet.has(id));
          if (targetUserIds.length === 0) {
            res.status(400).json({ error: 'Các thành viên được chọn không thuộc danh sách học sinh của lớp này.' });
            return;
          }
        }

        const rawItems = Array.isArray(req.body?.items) ? req.body.items : [];
        if (rawItems.length === 0) {
          res.status(400).json({ error: 'Chưa có câu hỏi hợp lệ để tạo đề thi.' });
          return;
        }

        interface UploadItemInput {
          questionNumber?: unknown;
          questionType?: unknown;
          question_type?: unknown;
          answerConfig?: unknown;
          answer_config?: unknown;
          content?: unknown;
          imageUrl?: unknown;
          image_url?: unknown;
          topic?: unknown;
          difficulty?: unknown;
          explanation?: unknown;
          points?: unknown;
          options?: unknown;
        }

        const prepared: Array<{
          content: string;
          imageUrl: string;
          topic: string;
          difficulty: 'easy' | 'medium' | 'hard';
          explanation: string;
          points: number;
          questionType: QuestionType;
          answerConfig: QuestionAnswerConfig;
          options: Array<{ content: string; is_correct: boolean }>;
        }> = [];
        const errors: string[] = [];

        rawItems.slice(0, 500).forEach((raw: UploadItemInput, idx: number) => {
          const qNum = typeof raw?.questionNumber === 'number' && Number.isInteger(raw.questionNumber) ? raw.questionNumber : idx + 1;
          const validated = validateAndNormalizeQuestionPayload(
            {
              subject_id: subjectId,
              topic: raw?.topic,
              content: raw?.content,
              image_url: raw?.imageUrl ?? raw?.image_url,
              explanation: raw?.explanation,
              difficulty: raw?.difficulty || difficulty,
              question_type: raw?.questionType ?? raw?.question_type,
              answer_config: raw?.answerConfig ?? raw?.answer_config,
              options: raw?.options,
            },
            { defaultTopic, defaultDifficulty: difficulty as 'easy' | 'medium' | 'hard' }
          );
          if (!validated.ok) {
            errors.push(`Câu ${qNum}: ${validated.error}`);
            return;
          }
          const rawPts = Number(raw?.points);
          const itemPts = Number.isFinite(rawPts) && rawPts >= 0.01 && rawPts <= 100
            ? Math.round(rawPts * 10000) / 10000
            : pointsPerQuestion;
          prepared.push({
            content: validated.data.content,
            imageUrl: validated.data.imageUrl,
            topic: validated.data.topic,
            difficulty: validated.data.difficulty,
            explanation: validated.data.explanation,
            points: itemPts,
            questionType: validated.data.questionType,
            answerConfig: validated.data.answerConfig,
            options: validated.data.options,
          });
        });

        if (errors.length > 0 || prepared.length === 0) {
          res.status(400).json({
            error: `Không thể tạo đề vì còn ${errors.length} câu lỗi hoặc thiếu đáp án đúng.`,
            errors,
          });
          return;
        }

        const insertExam = db.prepare(
          `INSERT INTO exams (title, subject_id, description, duration_min, start_at, end_at, shuffle_questions, shuffle_options, max_attempts, allow_review, review_mode, score_mode, pass_score, password_hash, is_public, show_score_after_submit, require_fullscreen, block_copy_context, block_tab_key, max_violations, violation_action, is_published, created_by)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, 1, ?)`
        );
        const insertEq = db.prepare(
          `INSERT INTO exam_questions
             (exam_id, topic, content, image_url, explanation, difficulty, question_type, answer_config_json, points, order_index)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        );
        const insertOpt = db.prepare(
          'INSERT INTO exam_question_options (exam_question_id, content, is_correct, order_index) VALUES (?, ?, ?, ?)'
        );
        const insertEc = db.prepare(
          `INSERT INTO exam_classes (exam_id, class_id, open_at, close_at, max_attempts_override, target_user_ids_json, assigned_at)
           VALUES (?, ?, ?, ?, ?, ?, datetime('now'))`
        );

        const createdExamId = db.transaction(() => {
          const examInfo = insertExam.run(
            title,
            subjectId,
            description,
            durationMin,
            parsedOpen.value,
            parsedClose.value,
            shuffleQuestions,
            shuffleOptions,
            maxAttempts,
            allowReview,
            reviewMode,
            scoreMode,
            parsedPassScore.value,
            passwordHash,
            showScoreAfterSubmit,
            requireFullscreen,
            blockCopyContext,
            blockTabKey,
            maxViolations,
            violationAction,
            req.user!.id
          );
          const examId = Number(examInfo.lastInsertRowid);

          prepared.forEach((item, qIdx) => {
            const eqId = Number(
              insertEq.run(
                examId,
                item.topic,
                item.content,
                item.imageUrl,
                item.explanation,
                item.difficulty,
                item.questionType,
                JSON.stringify(item.answerConfig),
                item.points,
                qIdx
              ).lastInsertRowid
            );
            item.options.forEach((opt, optIdx) => {
              insertOpt.run(eqId, opt.content, opt.is_correct ? 1 : 0, optIdx);
            });
          });

          insertEc.run(
            examId,
            classId,
            parsedOpen.value,
            parsedClose.value,
            maxAttempts,
            JSON.stringify(targetUserIds)
          );

          const deadlineHint = parsedClose.value
            ? ` Hạn đóng đề: ${new Date(parsedClose.value).toLocaleString('vi-VN')}.`
            : '';
          const targetHint =
            targetUserIds.length > 0 ? ` (Giao riêng cho ${targetUserIds.length} thành viên).` : '';
          const noticeText = `Đã giao bài thi mới: "${title}" (${prepared.length} câu, thời lượng: ${durationMin} phút).${targetHint}${deadlineHint}`;
          db.prepare(
            `INSERT INTO class_posts (class_id, author_id, post_type, content, ref_id)
             VALUES (?, ?, 'exam_notice', ?, ?)`
          ).run(classId, req.user!.id, noticeText, examId);

          return examId;
        })();

        const createdExam = db.prepare('SELECT * FROM exams WHERE id = ?').get(createdExamId) as Record<string, unknown>;

        if (Number(classroom.is_archived ?? 0) === 0) {
          notifyStudentsExamAssigned({
            examId: createdExamId,
            title,
            durationMin,
            questionCount: prepared.length,
            openAt: parsedOpen.value,
            closeAt: parsedClose.value,
            authorId: req.user!.id,
            assignments: [
              {
                classId,
                className: classroom.name,
                openAt: parsedOpen.value,
                closeAt: parsedClose.value,
                targetUserIds,
              },
            ],
            skipClassPost: true,
          });
        }

        const responsePayload: Record<string, unknown> = {
          ok: true,
          exam: sanitizeExamForClient(createdExam),
          question_count: prepared.length,
        };
        if (cacheKey) {
          uploadAssignIdempotencyCache.set(cacheKey, {
            createdAt: Date.now(),
            payload: responsePayload,
          });
        }
        res.status(201).json(responsePayload);
      } finally {
        if (cacheKey) {
          uploadAssignInFlightKeys.delete(cacheKey);
        }
      }
    }
  );

  app.patch(
    '/api/classes/:id/exams/:examId',
    requireAuth,
    requireRole('admin', 'teacher'),
    (req: AuthenticatedRequest, res: Response) => {
      const classId = Number(req.params.id);
      const examId = Number(req.params.examId);
      const classroom = getClassRecord(classId);
      if (!classroom) {
        res.status(404).json({ error: 'Không tìm thấy lớp học.' });
        return;
      }
      if (!canManageClass(req.user!, classroom)) {
        res.status(403).json({ error: 'Chỉ giáo viên phụ trách hoặc quản trị viên mới có quyền sửa cài đặt bài thi trong lớp.' });
        return;
      }

      const ecRow = db
        .prepare('SELECT * FROM exam_classes WHERE exam_id = ? AND class_id = ?')
        .get(examId, classId) as Record<string, unknown> | undefined;
      if (!ecRow) {
        res.status(404).json({ error: 'Bài thi chưa được giao cho lớp này.' });
        return;
      }

      const examRow = db.prepare('SELECT * FROM exams WHERE id = ?').get(examId) as Record<string, unknown> | undefined;
      if (!examRow) {
        res.status(404).json({ error: 'Không tìm thấy đề thi.' });
        return;
      }

      const parsedOpen =
        req.body?.open_at !== undefined
          ? parseOptionalIsoDate(req.body.open_at)
          : { ok: true as const, value: String(ecRow.open_at || '') };
      const parsedClose =
        req.body?.close_at !== undefined
          ? parseOptionalIsoDate(req.body.close_at)
          : { ok: true as const, value: String(ecRow.close_at || '') };
      if (!parsedOpen.ok || !parsedClose.ok) {
        res.status(400).json({ error: 'Định dạng thời gian mở/đóng đề thi không hợp lệ.' });
        return;
      }
      const nextDurationCheck =
        req.body?.duration_min !== undefined
          ? Math.max(1, Math.min(300, Math.round(Number(req.body.duration_min) || Number(examRow.duration_min))))
          : Number(examRow.duration_min);
      const windowErr = validateExamDateWindow(parsedOpen.value, parsedClose.value, nextDurationCheck);
      if (windowErr) {
        res.status(400).json({ error: windowErr });
        return;
      }

      let nextPassScore: number | null =
        examRow.pass_score !== null && examRow.pass_score !== undefined ? Number(examRow.pass_score) : null;
      if (req.body?.pass_score !== undefined) {
        const parsedPs = parsePassScore(req.body.pass_score);
        if (!parsedPs.ok) {
          res.status(400).json({ error: 'Điểm đạt phải nằm trong khoảng từ 0 đến 10.' });
          return;
        }
        nextPassScore = parsedPs.value;
      }

      let nextPasswordHash = String(examRow.password_hash || '');
      if (req.body?.clear_exam_password === true) {
        nextPasswordHash = '';
      } else if (typeof req.body?.exam_password === 'string' && req.body.exam_password.trim()) {
        nextPasswordHash = hashPassword(req.body.exam_password.trim());
      }

      const rawMax =
        req.body?.max_attempts !== undefined && req.body?.max_attempts !== ''
          ? Number(req.body.max_attempts)
          : ecRow.max_attempts_override !== null && ecRow.max_attempts_override !== undefined
            ? Number(ecRow.max_attempts_override)
            : null;
      const maxAttemptsOverride =
        rawMax !== null && Number.isFinite(rawMax) ? Math.max(1, Math.min(20, Math.round(rawMax))) : null;

      let nextTargetUserIds = parseTargetUserIds(ecRow.target_user_ids_json);
      if (req.body?.target_mode !== undefined) {
        if (req.body.target_mode === 'all') {
          nextTargetUserIds = [];
        } else if (req.body.target_mode === 'selected') {
          const requestedIds: number[] = Array.isArray(req.body?.target_student_ids)
            ? Array.from(new Set<number>((req.body.target_student_ids as unknown[]).map(Number).filter((n: number) => Number.isInteger(n) && n > 0)))
            : [];
          const validStudentRows = db
            .prepare(
              `SELECT cm.user_id FROM class_members cm
               JOIN users u ON u.id = cm.user_id
               WHERE cm.class_id = ? AND u.role = 'student' AND cm.status = 'approved'`
            )
            .all(classId) as Array<{ user_id: number }>;
          const classStudentSet = new Set(validStudentRows.map((r) => r.user_id));
          nextTargetUserIds = requestedIds.filter((id) => classStudentSet.has(id));
          if (nextTargetUserIds.length === 0) {
            res.status(400).json({ error: 'Vui lòng chọn ít nhất 1 học sinh hợp lệ trong lớp.' });
            return;
          }
        }
      }

      const examPerm = getResourcePermission(req.user!, 'exam', examId, Number(examRow.created_by));
      const canEditExam = canEditResource(examPerm);
      const oldOpenAt = String(ecRow.open_at || '');
      const oldCloseAt = String(ecRow.close_at || '');
      const oldTargetUserIds = parseTargetUserIds(ecRow.target_user_ids_json);
      const wasPublished = Number(examRow.is_published) === 1;
      const oldEligibleStudentIds = wasPublished ? getClassNotificationStudentIds(classId, oldTargetUserIds) : [];
      const oldEligibleSet = new Set(oldEligibleStudentIds);
      let finalTitle = String(examRow.title);
      let finalDuration = Number(examRow.duration_min);
      let finalPublished = Number(examRow.is_published) === 1;

      db.transaction(() => {
        db.prepare(
          `UPDATE exam_classes
           SET open_at = ?, close_at = ?, max_attempts_override = ?, target_user_ids_json = ?
           WHERE exam_id = ? AND class_id = ?`
        ).run(
          parsedOpen.value,
          parsedClose.value,
          maxAttemptsOverride,
          JSON.stringify(nextTargetUserIds),
          examId,
          classId
        );

        if (canEditExam) {
          const nextTitle =
            typeof req.body?.title === 'string' && sanitizeExamRichText(req.body.title).length >= 2
              ? sanitizeExamRichText(req.body.title).slice(0, 200)
              : String(examRow.title);
          const nextDuration =
            req.body?.duration_min !== undefined
              ? Math.max(1, Math.min(300, Math.round(Number(req.body.duration_min) || Number(examRow.duration_min))))
              : Number(examRow.duration_min);
          const nextShuffleQ =
            req.body?.shuffle_questions !== undefined ? (req.body.shuffle_questions ? 1 : 0) : Number(examRow.shuffle_questions);
          const nextShuffleOpt =
            req.body?.shuffle_options !== undefined ? (req.body.shuffle_options ? 1 : 0) : Number(examRow.shuffle_options);
          const nextReviewMode =
            req.body?.review_mode !== undefined
              ? parseReviewMode(req.body.review_mode, req.body?.allow_review)
              : req.body?.allow_review !== undefined
                ? parseReviewMode(undefined, req.body.allow_review)
                : parseReviewMode(examRow.review_mode, examRow.allow_review);
          const nextScoreMode =
            req.body?.score_mode !== undefined ? parseScoreMode(req.body.score_mode) : parseScoreMode(examRow.score_mode);
          const nextAllowReview = nextReviewMode === 'never' ? 0 : 1;
          const nextShowScore =
            req.body?.show_score_after_submit !== undefined
              ? req.body.show_score_after_submit
                ? 1
                : 0
              : Number(examRow.show_score_after_submit ?? 1);
          const nextFullscreen =
            req.body?.require_fullscreen !== undefined
              ? req.body.require_fullscreen
                ? 1
                : 0
              : Number(examRow.require_fullscreen ?? 1);
          const nextBlockCopy =
            req.body?.block_copy_context !== undefined
              ? req.body.block_copy_context
                ? 1
                : 0
              : Number(examRow.block_copy_context ?? 1);
          const nextBlockTab =
            req.body?.block_tab_key !== undefined ? (req.body.block_tab_key ? 1 : 0) : Number(examRow.block_tab_key ?? 1);
          const nextMaxViolations =
            req.body?.max_violations !== undefined
              ? Math.max(1, Math.min(50, Math.round(Number(req.body.max_violations) || 3)))
              : Number(examRow.max_violations ?? 3);
          const rawAct = req.body?.violation_action !== undefined ? String(req.body.violation_action) : String(examRow.violation_action || 'flag');
          const nextAct = rawAct === 'warn' || rawAct === 'auto_submit' ? rawAct : 'flag';
          const nextPublished =
            req.body?.is_published !== undefined ? (req.body.is_published ? 1 : 0) : Number(examRow.is_published);

          finalTitle = nextTitle;
          finalDuration = nextDuration;
          finalPublished = nextPublished === 1;

          db.prepare(
            `UPDATE exams
             SET title = ?, duration_min = ?, shuffle_questions = ?, shuffle_options = ?,
                 allow_review = ?, review_mode = ?, score_mode = ?, pass_score = ?, password_hash = ?,
                 show_score_after_submit = ?, require_fullscreen = ?,
                 block_copy_context = ?, block_tab_key = ?, max_violations = ?,
                 violation_action = ?, is_published = ?
             WHERE id = ?`
          ).run(
            nextTitle,
            nextDuration,
            nextShuffleQ,
            nextShuffleOpt,
            nextAllowReview,
            nextReviewMode,
            nextScoreMode,
            nextPassScore,
            nextPasswordHash,
            nextShowScore,
            nextFullscreen,
            nextBlockCopy,
            nextBlockTab,
            nextMaxViolations,
            nextAct,
            nextPublished,
            examId
          );
        }
      })();

      if (!finalPublished) {
        if (wasPublished) {
          cleanupExamNotifications({ examId });
        }
      } else {
        const examStartAt = String(examRow.start_at || '');
        const examEndAt = String(examRow.end_at || '');
        const effOpen = parsedOpen.value || examStartAt;
        const effClose = parsedClose.value || examEndAt;
        const nextEligibleIds = getClassNotificationStudentIds(classId, nextTargetUserIds);
        const nextEligibleSet = new Set(nextEligibleIds);

        if (wasPublished) {
          const removedIds = oldEligibleStudentIds.filter((id) => !nextEligibleSet.has(id));
          if (removedIds.length > 0) {
            cleanupExamNotifications({ examId, classId, userIds: removedIds });
          }
        }

        const qCountRow = db
          .prepare('SELECT COUNT(*) as cnt FROM exam_questions WHERE exam_id = ?')
          .get(examId) as { cnt: number } | undefined;
        const qCount = Number(qCountRow?.cnt || 0);

        if (!wasPublished) {
          const allAssignedRows = db
            .prepare(
              `SELECT ec.class_id, ec.open_at, ec.close_at, ec.target_user_ids_json, c.name as class_name
               FROM exam_classes ec
               JOIN classes c ON c.id = ec.class_id
               WHERE ec.exam_id = ? AND COALESCE(c.is_archived, 0) = 0`
            )
            .all(examId) as Array<{
            class_id: number;
            open_at: string;
            close_at: string;
            target_user_ids_json: string;
            class_name: string;
          }>;
          const allAssignments = allAssignedRows.map((row) => ({
            classId: Number(row.class_id),
            className: row.class_name,
            openAt: row.open_at || examStartAt,
            closeAt: row.close_at || examEndAt,
            targetUserIds: parseTargetUserIds(row.target_user_ids_json),
          }));
          if (allAssignments.length > 0) {
            notifyStudentsExamAssigned({
              examId,
              title: finalTitle,
              durationMin: finalDuration,
              questionCount: qCount,
              openAt: examStartAt,
              closeAt: examEndAt,
              authorId: req.user!.id,
              assignments: allAssignments,
            });
          }
        } else if (Number(classroom.is_archived ?? 0) === 0) {
          const newlyAddedTargets = nextEligibleIds.filter((id) => !oldEligibleSet.has(id));
          if (newlyAddedTargets.length > 0) {
            notifyStudentsExamAssigned({
              examId,
              title: finalTitle,
              durationMin: finalDuration,
              questionCount: qCount,
              openAt: effOpen,
              closeAt: effClose,
              authorId: req.user!.id,
              assignments: [
                {
                  classId,
                  className: classroom.name,
                  openAt: effOpen,
                  closeAt: effClose,
                  targetUserIds: newlyAddedTargets,
                },
              ],
            });
          } else {
            ensureExamNoticeClassPost({
              classId,
              authorId: req.user!.id,
              examId,
              title: finalTitle,
              questionCount: qCount,
              durationMin: finalDuration,
              closeAt: effClose,
              targetUserIds: nextTargetUserIds,
            });
          }

          if (parsedOpen.value !== oldOpenAt || parsedClose.value !== oldCloseAt) {
            const existingNotified = nextEligibleIds.filter((id) => oldEligibleSet.has(id));
            if (existingNotified.length > 0) {
              createNotificationsForUsers(existingNotified, {
                type: 'exam_schedule',
                title: `Cập nhật lịch thi: ${finalTitle}`,
                body: `Lớp ${classroom.name} · ${formatExamScheduleWindowVi(effOpen, effClose)}`,
                link: `/de-thi/${examId}`,
                examId,
                classId,
                metadata: {
                  examId,
                  examTitle: finalTitle,
                  classId,
                  className: classroom.name,
                  classNames: [classroom.name],
                  openAt: effOpen,
                  closeAt: effClose,
                  durationMin: finalDuration,
                  ...(qCount > 0 ? { questionCount: qCount } : {}),
                },
              });
            }
          }

          if (
            finalTitle !== String(examRow.title) ||
            finalDuration !== Number(examRow.duration_min) ||
            parsedOpen.value !== oldOpenAt ||
            parsedClose.value !== oldCloseAt
          ) {
            syncExistingExamAssignedNotifications({
              examId,
              title: finalTitle,
              durationMin: finalDuration,
              questionCount: qCount,
              classId,
              openAt: effOpen,
              closeAt: effClose,
            });
          }
        }
      }

      res.json({ ok: true });
    }
  );

  app.post(
    '/api/classes/:id/exams/:examId/duplicate',
    requireAuth,
    requireRole('admin', 'teacher'),
    (req: AuthenticatedRequest, res: Response) => {
      const classId = Number(req.params.id);
      const examId = Number(req.params.examId);
      const classroom = getClassRecord(classId);
      if (!classroom) {
        res.status(404).json({ error: 'Không tìm thấy lớp học.' });
        return;
      }
      if (!canManageClass(req.user!, classroom)) {
        res.status(403).json({ error: 'Chỉ giáo viên phụ trách hoặc quản trị viên mới có quyền nhân bản đề thi trong lớp.' });
        return;
      }
      const ecRow = db
        .prepare('SELECT * FROM exam_classes WHERE exam_id = ? AND class_id = ?')
        .get(examId, classId) as Record<string, unknown> | undefined;
      if (!ecRow) {
        res.status(404).json({ error: 'Bài thi không tồn tại trong lớp này.' });
        return;
      }
      const source = db.prepare('SELECT * FROM exams WHERE id = ?').get(examId) as Record<string, unknown> | undefined;
      if (!source) {
        res.status(404).json({ error: 'Không tìm thấy đề thi.' });
        return;
      }

      const sourceQuestions = db
        .prepare(
          `SELECT id, topic, content, image_url, explanation, difficulty, question_type, answer_config_json, points, order_index
           FROM exam_questions WHERE exam_id = ? ORDER BY order_index ASC, id ASC`
        )
        .all(examId) as Array<{
          id: number;
          topic: string;
          content: string;
          image_url: string;
          explanation: string;
          difficulty: string;
          question_type: string;
          answer_config_json: string;
          points: number;
          order_index: number;
        }>;
      const sourceOptStmt = db.prepare(
        'SELECT content, is_correct, order_index FROM exam_question_options WHERE exam_question_id = ? ORDER BY order_index ASC, id ASC'
      );

      const newTitle = `Bản sao - ${String(source.title)}`;
      const newExamId = db.transaction(() => {
        const info = db
          .prepare(
            `INSERT INTO exams (title, subject_id, description, duration_min, start_at, end_at, shuffle_questions, shuffle_options, max_attempts, allow_review, review_mode, score_mode, pass_score, password_hash, is_public, show_score_after_submit, require_fullscreen, block_copy_context, block_tab_key, max_violations, violation_action, is_published, created_by)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`
          )
          .run(
            newTitle,
            source.subject_id,
            source.description || '',
            source.duration_min,
            source.start_at || '',
            source.end_at || '',
            source.shuffle_questions,
            source.shuffle_options,
            source.max_attempts,
            source.allow_review,
            parseReviewMode(source.review_mode, source.allow_review),
            parseScoreMode(source.score_mode),
            source.pass_score ?? null,
            source.password_hash || '',
            Number(source.is_public ?? 0) === 1 ? 1 : 0,
            source.show_score_after_submit ?? 1,
            source.require_fullscreen ?? 1,
            source.block_copy_context ?? 1,
            source.block_tab_key ?? 1,
            source.max_violations ?? 3,
            source.violation_action ?? 'flag',
            req.user!.id
          );
        const createdId = Number(info.lastInsertRowid);
        const insertEq = db.prepare(
          `INSERT INTO exam_questions
             (exam_id, topic, content, image_url, explanation, difficulty, question_type, answer_config_json, points, order_index)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        );
        const insertOpt = db.prepare(
          'INSERT INTO exam_question_options (exam_question_id, content, is_correct, order_index) VALUES (?, ?, ?, ?)'
        );
        for (const eq of sourceQuestions) {
          const newEqId = Number(
            insertEq.run(
              createdId,
              eq.topic || 'Chung',
              eq.content,
              eq.image_url || '',
              eq.explanation || '',
              eq.difficulty || 'medium',
              normalizeQuestionType(eq.question_type),
              eq.answer_config_json || '{}',
              eq.points,
              eq.order_index
            ).lastInsertRowid
          );
          const opts = sourceOptStmt.all(eq.id) as Array<{ content: string; is_correct: number; order_index: number }>;
          opts.forEach((opt, idx) => {
            insertOpt.run(newEqId, opt.content, opt.is_correct ? 1 : 0, opt.order_index ?? idx);
          });
        }
        db.prepare(
          `INSERT INTO exam_classes (exam_id, class_id, open_at, close_at, max_attempts_override, target_user_ids_json, assigned_at)
           VALUES (?, ?, ?, ?, ?, ?, datetime('now'))`
        ).run(
          createdId,
          classId,
          ecRow.open_at || '',
          ecRow.close_at || '',
          ecRow.max_attempts_override ?? null,
          ecRow.target_user_ids_json || '[]'
        );
        return createdId;
      })();

      const created = db.prepare('SELECT * FROM exams WHERE id = ?').get(newExamId);
      res.status(201).json({ exam: created });
    }
  );

  app.get('/api/classes/:id/exams/:examId/results', requireAuth, requireRole('admin', 'teacher'), (req: AuthenticatedRequest, res: Response) => {
    const classId = Number(req.params.id);
    const examId = Number(req.params.examId);
    const classroom = getClassRecord(classId);
    if (!classroom) {
      res.status(404).json({ error: 'Không tìm thấy lớp học.' });
      return;
    }
    if (!canManageClass(req.user!, classroom)) {
      res.status(403).json({ error: 'Không có quyền xem kết quả lớp này.' });
      return;
    }

    const exam = db
      .prepare('SELECT e.id, e.title, s.name as subject_name FROM exams e JOIN subjects s ON s.id = e.subject_id WHERE e.id = ?')
      .get(examId) as { id: number; title: string; subject_name: string } | undefined;
    if (!exam) {
      res.status(404).json({ error: 'Không tìm thấy đề thi.' });
      return;
    }

    const ecMeta = db
      .prepare('SELECT target_user_ids_json FROM exam_classes WHERE exam_id = ? AND class_id = ?')
      .get(examId, classId) as { target_user_ids_json?: string } | undefined;
    const targetUserIds = parseTargetUserIds(ecMeta?.target_user_ids_json);

    const activeAttempts = db
      .prepare(
        `SELECT a.id, a.deadline_at FROM attempts a
         JOIN class_members cm ON cm.class_id = ? AND cm.user_id = a.user_id AND cm.status = 'approved'
         WHERE a.exam_id = ? AND a.status = 'in_progress'`
      )
      .all(classId, examId) as Array<{ id: number; deadline_at: string }>;
    const nowMs = Date.now();
    for (const a of activeAttempts) {
      if (nowMs > new Date(a.deadline_at).getTime()) {
        finalizeAttempt(a.id, 'expired');
      }
    }

    const allStudents = db
      .prepare(
        `SELECT u.id as user_id, u.username, u.full_name
         FROM class_members cm
         JOIN users u ON u.id = cm.user_id
         WHERE cm.class_id = ? AND u.role = 'student' AND cm.status = 'approved'
         ORDER BY u.full_name ASC`
      )
      .all(classId) as Array<{ user_id: number; username: string; full_name: string }>;
    const students =
      targetUserIds.length > 0
        ? allStudents.filter((st) => targetUserIds.includes(st.user_id))
        : allStudents;

    const attemptStmt = db.prepare(
      `SELECT id, score, max_score, final_score_10, status, submitted_at
       FROM attempts
       WHERE exam_id = ? AND user_id = ?
       ORDER BY id DESC`
    );

    const bestScores10: number[] = [];
    const rows = students.map((st) => {
      const atts = attemptStmt.all(examId, st.user_id) as Array<{
        id: number;
        score: number | null;
        max_score: number;
        final_score_10: number | null;
        status: string;
        submitted_at: string | null;
      }>;
      const done = atts.filter((a) => a.status !== 'in_progress' && a.score !== null);
      let bestScore10: number | null = null;
      let bestScoreRaw: number | null = null;
      let maxScore = 0;

      for (const a of done) {
        const s10 =
          a.final_score_10 !== null && a.final_score_10 !== undefined
            ? Number(a.final_score_10)
            : a.max_score > 0
              ? Math.round(((a.score || 0) / a.max_score) * 1000) / 100
              : 0;
        if (bestScore10 === null || s10 > bestScore10) {
          bestScore10 = s10;
          bestScoreRaw = a.score;
          maxScore = a.max_score;
        }
      }
      if (bestScore10 !== null) bestScores10.push(bestScore10);

      const latest = atts[0];
      return {
        user_id: st.user_id,
        username: st.username,
        full_name: st.full_name,
        best_score_10: bestScore10,
        best_score_raw: bestScoreRaw,
        max_score: maxScore,
        attempt_count: atts.length,
        latest_status: latest ? latest.status : null,
        latest_submitted_at: latest ? latest.submitted_at : null,
        latest_attempt_id: latest ? latest.id : null,
      };
    });

    const avg10 =
      bestScores10.length > 0
        ? Math.round((bestScores10.reduce((s, v) => s + v, 0) / bestScores10.length) * 100) / 100
        : 0;
    const max10 = bestScores10.length > 0 ? Math.max(...bestScores10) : 0;
    const min10 = bestScores10.length > 0 ? Math.min(...bestScores10) : 0;

    res.json({
      exam,
      summary: {
        total_students: students.length,
        submitted_students: bestScores10.length,
        avg_score_10: avg10,
        max_score_10: max10,
        min_score_10: min10,
      },
      rows,
    });
  });

  app.delete('/api/classes/:id/exams/:examId', requireAuth, requireRole('admin', 'teacher'), (req: AuthenticatedRequest, res: Response) => {
    const classId = Number(req.params.id);
    const examId = Number(req.params.examId);
    const classroom = getClassRecord(classId);
    if (!classroom) {
      res.status(404).json({ error: 'Không tìm thấy lớp học.' });
      return;
    }
    if (!canManageClass(req.user!, classroom)) {
      res.status(403).json({ error: 'Chỉ giáo viên phụ trách hoặc quản trị viên mới có quyền gỡ đề thi khỏi lớp.' });
      return;
    }
    db.prepare('DELETE FROM exam_classes WHERE exam_id = ? AND class_id = ?').run(examId, classId);
    cleanupExamNotifications({ examId, classId });
    res.json({ ok: true });
  });

  // ---------------- CLASS TAB 3: BÀI TẬP & NỘP BÀI ----------------
  app.get('/api/classes/:id/assignments', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const classId = Number(req.params.id);
    const classroom = getClassRecord(classId);
    if (!classroom || !canAccessClass(req.user!, classroom)) {
      res.status(403).json({ error: 'Bạn không có quyền truy cập lớp học này.' });
      return;
    }

    const totalStudentsRow = db
      .prepare(
        `SELECT COUNT(*) as cnt FROM class_members cm
         JOIN users u ON u.id = cm.user_id
         WHERE cm.class_id = ? AND u.role = 'student' AND cm.status = 'approved'`
      )
      .get(classId) as { cnt: number };

    const rows = db
      .prepare(
        `SELECT ca.*, u.full_name as creator_name,
                (SELECT COUNT(*) FROM assignment_submissions s WHERE s.assignment_id = ca.id) as submitted_count,
                (SELECT COUNT(*) FROM assignment_submissions s WHERE s.assignment_id = ca.id AND s.score IS NOT NULL) as graded_count
         FROM class_assignments ca
         JOIN users u ON u.id = ca.created_by
         WHERE ca.class_id = ?
         ORDER BY ca.id DESC`
      )
      .all(classId) as Array<Record<string, unknown>>;

    const mySubStmt = db.prepare(
      `SELECT id, text_content, file_name, file_ext, file_size, submitted_at, is_late, score, feedback, graded_at
       FROM assignment_submissions WHERE assignment_id = ? AND user_id = ?`
    );

    const assignments = rows.map((a) => ({
      ...a,
      total_students: totalStudentsRow.cnt,
      my_submission: req.user!.role === 'student' ? mySubStmt.get(a.id, req.user!.id) || null : undefined,
    }));

    res.json({ assignments });
  });

  app.post(
    '/api/classes/:id/assignments',
    requireAuth,
    requireRole('admin', 'teacher'),
    handleSingleFileUpload,
    (req: AuthenticatedRequest, res: Response) => {
      const classId = Number(req.params.id);
      const classroom = getClassRecord(classId);
      if (!classroom) {
        res.status(404).json({ error: 'Không tìm thấy lớp học.' });
        return;
      }
      if (!canManageClass(req.user!, classroom)) {
        res.status(403).json({ error: 'Chỉ giáo viên phụ trách hoặc quản trị viên mới có thể tạo bài tập.' });
        return;
      }

      const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
      const description = typeof req.body?.description === 'string' ? req.body.description.trim() : '';
      const maxScore = Math.max(1, Math.min(1000, Number(req.body?.max_score) || 10));
      const parsedDue = parseOptionalIsoDate(req.body?.due_at);
      if (!parsedDue.ok) {
        res.status(400).json({ error: 'Hạn nộp bài tập không hợp lệ.' });
        return;
      }
      if (!title) {
        res.status(400).json({ error: 'Vui lòng nhập tiêu đề bài tập.' });
        return;
      }

      let att = { originalName: '', storedName: '', ext: '', mimeType: '', size: 0 };
      if (req.file) {
        const saved = saveUploadedBufferToUploads(req.file, ALLOWED_CLASSROOM_FILE_EXTS);
        if (!saved.ok) {
          res.status(400).json({ error: saved.error });
          return;
        }
        att = saved;
      }

      const assignmentId = db.transaction(() => {
        const info = db
          .prepare(
            `INSERT INTO class_assignments (class_id, title, description, attachment_name, attachment_stored, attachment_mime, attachment_ext, attachment_size, due_at, max_score, created_by)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            classId,
            title,
            description,
            att.originalName,
            att.storedName,
            att.mimeType,
            att.ext,
            att.size,
            parsedDue.value,
            maxScore,
            req.user!.id
          );
        const newId = Number(info.lastInsertRowid);
        const dueHint = parsedDue.value ? ` Hạn nộp: ${new Date(parsedDue.value).toLocaleString('vi-VN')}.` : '';
        db.prepare(
          `INSERT INTO class_posts (class_id, author_id, post_type, content, ref_id)
           VALUES (?, ?, 'assignment_notice', ?, ?)`
        ).run(classId, req.user!.id, `Đã giao bài tập mới: "${title}" (Thang điểm: ${maxScore}).${dueHint}`, newId);
        return newId;
      })();

      res.status(201).json({ id: assignmentId });
    }
  );

  app.get('/api/classes/:id/assignments/:assignmentId/attachment', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const classId = Number(req.params.id);
    const assignmentId = Number(req.params.assignmentId);
    const classroom = getClassRecord(classId);
    if (!classroom || !canAccessClass(req.user!, classroom)) {
      res.status(403).json({ error: 'Không có quyền tải tệp bài tập.' });
      return;
    }
    const row = db
      .prepare('SELECT attachment_name, attachment_stored, attachment_mime FROM class_assignments WHERE id = ? AND class_id = ?')
      .get(assignmentId, classId) as { attachment_name: string; attachment_stored: string; attachment_mime: string } | undefined;
    if (!row || !row.attachment_stored) {
      res.status(404).json({ error: 'Bài tập không có tệp đính kèm.' });
      return;
    }
    sendStoredUpload(res, row.attachment_stored, row.attachment_name, row.attachment_mime);
  });

  app.delete('/api/classes/:id/assignments/:assignmentId', requireAuth, requireRole('admin', 'teacher'), (req: AuthenticatedRequest, res: Response) => {
    const classId = Number(req.params.id);
    const assignmentId = Number(req.params.assignmentId);
    const classroom = getClassRecord(classId);
    if (!classroom || !canManageClass(req.user!, classroom)) {
      res.status(403).json({ error: 'Không có quyền xóa bài tập.' });
      return;
    }
    const assign = db
      .prepare('SELECT id, attachment_stored FROM class_assignments WHERE id = ? AND class_id = ?')
      .get(assignmentId, classId) as { id: number; attachment_stored: string } | undefined;
    if (!assign) {
      res.status(404).json({ error: 'Không tìm thấy bài tập.' });
      return;
    }
    const subFiles = db
      .prepare('SELECT file_stored FROM assignment_submissions WHERE assignment_id = ?')
      .all(assignmentId) as Array<{ file_stored: string }>;
    db.prepare('DELETE FROM class_assignments WHERE id = ?').run(assignmentId);
    unlinkStoredUpload(assign.attachment_stored);
    for (const s of subFiles) unlinkStoredUpload(s.file_stored);
    res.json({ ok: true });
  });

  app.post(
    '/api/classes/:id/assignments/:assignmentId/submit',
    requireAuth,
    requireRole('admin', 'student'),
    handleSingleFileUpload,
    (req: AuthenticatedRequest, res: Response) => {
      const classId = Number(req.params.id);
      const assignmentId = Number(req.params.assignmentId);
      const classroom = getClassRecord(classId);
      if (!classroom || !canAccessClass(req.user!, classroom)) {
        res.status(403).json({ error: 'Bạn không thuộc lớp học này.' });
        return;
      }
      const assign = db
        .prepare('SELECT id, due_at FROM class_assignments WHERE id = ? AND class_id = ?')
        .get(assignmentId, classId) as { id: number; due_at: string } | undefined;
      if (!assign) {
        res.status(404).json({ error: 'Không tìm thấy bài tập.' });
        return;
      }

      const existing = db
        .prepare('SELECT id, file_stored, file_name, file_mime, file_ext, file_size FROM assignment_submissions WHERE assignment_id = ? AND user_id = ?')
        .get(assignmentId, req.user!.id) as
        | { id: number; file_stored: string; file_name: string; file_mime: string; file_ext: string; file_size: number }
        | undefined;

      const nowMs = Date.now();
      const dueMs = assign.due_at ? Date.parse(assign.due_at) : NaN;
      const isPastDue = Number.isFinite(dueMs) && nowMs > dueMs;

      if (existing && isPastDue) {
        res.status(403).json({ error: 'Đã quá hạn nộp bài, không thể nộp lại.' });
        return;
      }

      const textContent = typeof req.body?.text_content === 'string' ? req.body.text_content.trim() : '';
      if (!textContent && !req.file && !existing?.file_stored) {
        res.status(400).json({ error: 'Vui lòng nhập nội dung bài làm hoặc đính kèm tệp nộp bài.' });
        return;
      }

      let fileInfo = {
        originalName: existing?.file_name || '',
        storedName: existing?.file_stored || '',
        ext: existing?.file_ext || '',
        mimeType: existing?.file_mime || '',
        size: existing?.file_size || 0,
      };
      let oldFileToDelete = '';

      if (req.file) {
        const saved = saveUploadedBufferToUploads(req.file, ALLOWED_CLASSROOM_FILE_EXTS);
        if (!saved.ok) {
          res.status(400).json({ error: saved.error });
          return;
        }
        oldFileToDelete = existing?.file_stored || '';
        fileInfo = saved;
      }

      const nowIso = new Date(nowMs).toISOString();
      const isLate = isPastDue ? 1 : 0;

      if (existing) {
        db.prepare(
          `UPDATE assignment_submissions
           SET text_content = ?, file_name = ?, file_stored = ?, file_mime = ?, file_ext = ?, file_size = ?, submitted_at = ?, is_late = ?
           WHERE id = ?`
        ).run(
          textContent,
          fileInfo.originalName,
          fileInfo.storedName,
          fileInfo.mimeType,
          fileInfo.ext,
          fileInfo.size,
          nowIso,
          isLate,
          existing.id
        );
        if (oldFileToDelete) unlinkStoredUpload(oldFileToDelete);
      } else {
        db.prepare(
          `INSERT INTO assignment_submissions (assignment_id, user_id, text_content, file_name, file_stored, file_mime, file_ext, file_size, submitted_at, is_late)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          assignmentId,
          req.user!.id,
          textContent,
          fileInfo.originalName,
          fileInfo.storedName,
          fileInfo.mimeType,
          fileInfo.ext,
          fileInfo.size,
          nowIso,
          isLate
        );
      }

      res.json({ ok: true, is_late: isLate });
    }
  );

  app.get('/api/classes/:id/assignments/:assignmentId/submissions', requireAuth, requireRole('admin', 'teacher'), (req: AuthenticatedRequest, res: Response) => {
    const classId = Number(req.params.id);
    const assignmentId = Number(req.params.assignmentId);
    const classroom = getClassRecord(classId);
    if (!classroom || !canManageClass(req.user!, classroom)) {
      res.status(403).json({ error: 'Không có quyền xem danh sách bài nộp.' });
      return;
    }
    const assign = db
      .prepare('SELECT id, title, max_score, due_at FROM class_assignments WHERE id = ? AND class_id = ?')
      .get(assignmentId, classId) as { id: number; title: string; max_score: number; due_at: string } | undefined;
    if (!assign) {
      res.status(404).json({ error: 'Không tìm thấy bài tập.' });
      return;
    }

    const currentStudents = db
      .prepare(
        `SELECT u.id as user_id, u.username, u.full_name
         FROM class_members cm
         JOIN users u ON u.id = cm.user_id
         WHERE cm.class_id = ? AND u.role = 'student' AND cm.status = 'approved'
         ORDER BY u.full_name ASC`
      )
      .all(classId) as Array<{ user_id: number; username: string; full_name: string }>;
    const currentSet = new Set(currentStudents.map((s) => s.user_id));

    const submissions = db
      .prepare(
        `SELECT s.*, u.username, u.full_name
         FROM assignment_submissions s
         JOIN users u ON u.id = s.user_id
         WHERE s.assignment_id = ?`
      )
      .all(assignmentId) as Array<{
        id: number;
        user_id: number;
        username: string;
        full_name: string;
        text_content: string;
        file_name: string;
        file_ext: string;
        file_size: number;
        submitted_at: string;
        is_late: number;
        score: number | null;
        feedback: string;
        graded_at: string | null;
      }>;
    const subMap = new Map(submissions.map((s) => [s.user_id, s]));

    const rows = currentStudents.map((st) => {
      const sub = subMap.get(st.user_id);
      if (!sub) {
        return {
          user_id: st.user_id,
          username: st.username,
          full_name: st.full_name,
          is_current_member: true,
          submission_id: null,
          status: 'missing' as const,
          text_content: '',
          file_name: '',
          file_ext: '',
          file_size: 0,
          submitted_at: null,
          score: null,
          feedback: '',
          graded_at: null,
        };
      }
      return {
        user_id: st.user_id,
        username: st.username,
        full_name: st.full_name,
        is_current_member: true,
        submission_id: sub.id,
        status: sub.is_late === 1 ? ('late' as const) : ('submitted' as const),
        text_content: sub.text_content,
        file_name: sub.file_name,
        file_ext: sub.file_ext,
        file_size: sub.file_size,
        submitted_at: sub.submitted_at,
        score: sub.score,
        feedback: sub.feedback,
        graded_at: sub.graded_at,
      };
    });

    // Preserve historical submissions from students who were later removed from the class
    for (const sub of submissions) {
      if (!currentSet.has(sub.user_id)) {
        rows.push({
          user_id: sub.user_id,
          username: sub.username,
          full_name: sub.full_name,
          is_current_member: false,
          submission_id: sub.id,
          status: sub.is_late === 1 ? 'late' : 'submitted',
          text_content: sub.text_content,
          file_name: sub.file_name,
          file_ext: sub.file_ext,
          file_size: sub.file_size,
          submitted_at: sub.submitted_at,
          score: sub.score,
          feedback: sub.feedback,
          graded_at: sub.graded_at,
        });
      }
    }

    res.json({ assignment: assign, submissions: rows });
  });

  app.get('/api/classes/:id/assignments/:assignmentId/submissions/:submissionId/download', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const classId = Number(req.params.id);
    const assignmentId = Number(req.params.assignmentId);
    const submissionId = Number(req.params.submissionId);
    const classroom = getClassRecord(classId);
    if (!classroom || !canAccessClass(req.user!, classroom)) {
      res.status(403).json({ error: 'Không có quyền tải bài nộp.' });
      return;
    }

    const sub = db
      .prepare(
        `SELECT s.user_id, s.file_name, s.file_stored, s.file_mime
         FROM assignment_submissions s
         JOIN class_assignments a ON a.id = s.assignment_id
         WHERE s.id = ? AND s.assignment_id = ? AND a.class_id = ?`
      )
      .get(submissionId, assignmentId, classId) as
      | { user_id: number; file_name: string; file_stored: string; file_mime: string }
      | undefined;

    if (!sub || !sub.file_stored) {
      res.status(404).json({ error: 'Bài nộp không có tệp đính kèm.' });
      return;
    }
    if (!canManageClass(req.user!, classroom) && sub.user_id !== req.user!.id) {
      res.status(403).json({ error: 'Bạn không có quyền tải bài nộp của thí sinh khác.' });
      return;
    }
    sendStoredUpload(res, sub.file_stored, sub.file_name, sub.file_mime);
  });

  app.patch('/api/classes/:id/assignments/:assignmentId/submissions/:submissionId/grade', requireAuth, requireRole('admin', 'teacher'), (req: AuthenticatedRequest, res: Response) => {
    const classId = Number(req.params.id);
    const assignmentId = Number(req.params.assignmentId);
    const submissionId = Number(req.params.submissionId);
    const classroom = getClassRecord(classId);
    if (!classroom || !canManageClass(req.user!, classroom)) {
      res.status(403).json({ error: 'Không có quyền chấm bài tập.' });
      return;
    }

    const assign = db
      .prepare('SELECT id, title, max_score FROM class_assignments WHERE id = ? AND class_id = ?')
      .get(assignmentId, classId) as { id: number; title: string; max_score: number } | undefined;
    if (!assign) {
      res.status(404).json({ error: 'Không tìm thấy bài tập.' });
      return;
    }

    const rawScore = req.body?.score;
    const score = rawScore === null || rawScore === '' ? null : Number(rawScore);
    if (score !== null && (!Number.isFinite(score) || score < 0 || score > assign.max_score)) {
      res.status(400).json({ error: `Điểm phải nằm trong khoảng 0 đến ${assign.max_score}.` });
      return;
    }
    const feedback = typeof req.body?.feedback === 'string' ? req.body.feedback.trim() : '';

    const submission = db
      .prepare('SELECT id, user_id FROM assignment_submissions WHERE id = ? AND assignment_id = ?')
      .get(submissionId, assignmentId) as { id: number; user_id: number } | undefined;
    if (!submission) {
      res.status(404).json({ error: 'Không tìm thấy bài nộp.' });
      return;
    }

    const info = db
      .prepare(
        `UPDATE assignment_submissions
         SET score = ?, feedback = ?, graded_by = ?, graded_at = datetime('now')
         WHERE id = ? AND assignment_id = ?`
      )
      .run(score, feedback, req.user!.id, submissionId, assignmentId);

    if (info.changes === 0) {
      res.status(404).json({ error: 'Không tìm thấy bài nộp.' });
      return;
    }

    if (score !== null || feedback.length > 0) {
      const scoreHint = score !== null ? `Điểm: ${score}/${assign.max_score}` : 'Giáo viên đã gửi nhận xét bài làm';
      createNotificationsForUsers([submission.user_id], {
        type: 'assignment_graded',
        title: `Đã chấm xong bài tập: ${assign.title}`,
        body: `Lớp ${classroom.name} · ${scoreHint}`,
        link: `/lop/${classId}`,
      });
    }

    res.json({ ok: true });
  });

  // ---------------- CLASS TAB 4: TÀI LIỆU LỚP HỌC (THƯ MỤC, TỆP, LIÊN KẾT) ----------------
  app.get('/api/classes/:id/materials', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const classId = Number(req.params.id);
    const classroom = getClassRecord(classId);
    if (!classroom || !canAccessClass(req.user!, classroom)) {
      res.status(403).json({ error: 'Bạn không thuộc lớp học này.' });
      return;
    }

    const materials = db
      .prepare(
        `SELECT m.id, m.title, m.description, COALESCE(NULLIF(m.folder, ''), 'Chung') as folder, COALESCE(m.link_url, '') as link_url,
                m.subject_id, m.class_id, m.original_name, m.file_ext, m.file_size, m.created_at,
                u.full_name as uploader_name
         FROM materials m
         JOIN users u ON u.id = m.uploaded_by
         WHERE m.class_id = ?
         ORDER BY folder ASC, m.id DESC`
      )
      .all(classId);

    res.json({ materials });
  });

  app.post(
    '/api/classes/:id/materials',
    requireAuth,
    requireRole('admin', 'teacher'),
    handleSingleFileUpload,
    (req: AuthenticatedRequest, res: Response) => {
      const classId = Number(req.params.id);
      const classroom = getClassRecord(classId);
      if (!classroom || !canManageClass(req.user!, classroom)) {
        res.status(403).json({ error: 'Chỉ giáo viên phụ trách hoặc quản trị viên mới có quyền thêm tài liệu lớp.' });
        return;
      }

      const folder = typeof req.body?.folder === 'string' && req.body.folder.trim() ? req.body.folder.trim() : 'Chung';
      const description = typeof req.body?.description === 'string' ? req.body.description.trim() : '';
      const linkCheck = sanitizeHttpUrl(req.body?.link_url);
      if (!linkCheck.ok) {
        res.status(400).json({ error: 'Liên kết tài liệu phải bắt đầu bằng http:// hoặc https://' });
        return;
      }

      if (!req.file && !linkCheck.value) {
        res.status(400).json({ error: 'Vui lòng chọn tệp tài liệu hoặc nhập liên kết chia sẻ.' });
        return;
      }

      let fileInfo = {
        originalName: '',
        storedName: '',
        ext: 'link',
        mimeType: '',
        size: 0,
      };
      if (req.file) {
        const saved = saveUploadedBufferToUploads(req.file, ALLOWED_CLASSROOM_FILE_EXTS);
        if (!saved.ok) {
          res.status(400).json({ error: saved.error });
          return;
        }
        fileInfo = saved;
      }

      const rawTitle = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
      const title =
        rawTitle ||
        (fileInfo.originalName ? path.basename(fileInfo.originalName, fileInfo.ext) : linkCheck.value);

      const info = db
        .prepare(
          `INSERT INTO materials (title, description, folder, link_url, subject_id, class_id, original_name, stored_name, mime_type, file_ext, file_size, uploaded_by)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          title,
          description,
          folder,
          linkCheck.value,
          classroom.subject_id || null,
          classId,
          fileInfo.originalName,
          fileInfo.storedName,
          fileInfo.mimeType,
          fileInfo.ext,
          fileInfo.size,
          req.user!.id
        );

      res.status(201).json({ id: Number(info.lastInsertRowid) });
    }
  );

  app.patch('/api/classes/:id/materials/:materialId', requireAuth, requireRole('admin', 'teacher'), (req: AuthenticatedRequest, res: Response) => {
    const classId = Number(req.params.id);
    const materialId = Number(req.params.materialId);
    const classroom = getClassRecord(classId);
    if (!classroom || !canManageClass(req.user!, classroom)) {
      res.status(403).json({ error: 'Không có quyền sửa tài liệu lớp này.' });
      return;
    }
    const mat = db.prepare('SELECT id, title, folder, description FROM materials WHERE id = ? AND class_id = ?').get(materialId, classId) as
      | { id: number; title: string; folder: string; description: string }
      | undefined;
    if (!mat) {
      res.status(404).json({ error: 'Không tìm thấy tài liệu trong lớp.' });
      return;
    }

    const title = typeof req.body?.title === 'string' && req.body.title.trim() ? req.body.title.trim() : mat.title;
    const folder = typeof req.body?.folder === 'string' && req.body.folder.trim() ? req.body.folder.trim() : mat.folder || 'Chung';
    const description = typeof req.body?.description === 'string' ? req.body.description.trim() : mat.description;

    db.prepare('UPDATE materials SET title = ?, folder = ?, description = ? WHERE id = ?').run(
      title,
      folder,
      description,
      materialId
    );
    res.json({ ok: true });
  });

  app.delete('/api/classes/:id/materials/:materialId', requireAuth, requireRole('admin', 'teacher'), (req: AuthenticatedRequest, res: Response) => {
    const classId = Number(req.params.id);
    const materialId = Number(req.params.materialId);
    const classroom = getClassRecord(classId);
    if (!classroom || !canManageClass(req.user!, classroom)) {
      res.status(403).json({ error: 'Không có quyền xóa tài liệu lớp này.' });
      return;
    }
    const mat = db
      .prepare('SELECT id, stored_name FROM materials WHERE id = ? AND class_id = ?')
      .get(materialId, classId) as { id: number; stored_name: string } | undefined;
    if (!mat) {
      res.status(404).json({ error: 'Không tìm thấy tài liệu.' });
      return;
    }
    db.prepare('DELETE FROM materials WHERE id = ?').run(materialId);
    unlinkStoredUpload(mat.stored_name);
    res.json({ ok: true });
  });

  // ---------------- EXAMS ----------------
  app.get('/api/exams', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.user!;
    const teacherWhereSql =
      user.role === 'teacher'
        ? `WHERE (e.created_by = ? OR EXISTS (SELECT 1 FROM resource_shares rs WHERE rs.resource_type = 'exam' AND rs.resource_id = e.id AND rs.target_user_id = ?))`
        : '';
    const examsQueryParams = user.role === 'teacher' ? [user.id, user.id] : [];

    const exams = db
      .prepare(
        `SELECT e.*, s.name as subject_name, u.full_name as creator_name,
                (SELECT COUNT(*) FROM exam_questions eq WHERE eq.exam_id = e.id) as question_count,
                (SELECT COALESCE(SUM(eq.points), 0) FROM exam_questions eq WHERE eq.exam_id = e.id) as total_points,
                (SELECT COUNT(*) FROM attempts a WHERE a.exam_id = e.id) as total_attempts
         FROM exams e
         JOIN subjects s ON s.id = e.subject_id
         JOIN users u ON u.id = e.created_by
         ${teacherWhereSql}
         ORDER BY e.id DESC`
      )
      .all(...examsQueryParams) as Array<Record<string, unknown>>;

    const examClassStmt = db.prepare(
      `SELECT c.id, c.name, c.code, ec.open_at, ec.close_at, ec.max_attempts_override, ec.target_user_ids_json
       FROM exam_classes ec
       JOIN classes c ON c.id = ec.class_id
       WHERE ec.exam_id = ? AND COALESCE(c.is_archived, 0) = 0`
    );

    if (user.role === 'student') {
      const memberClassRows = db
        .prepare(
          `SELECT cm.class_id
           FROM class_members cm
           JOIN classes c ON c.id = cm.class_id
           WHERE cm.user_id = ? AND cm.status = 'approved' AND COALESCE(c.is_archived, 0) = 0`
        )
        .all(user.id) as Array<{ class_id: number }>;
      const myClassIds = new Set(memberClassRows.map((r) => r.class_id));

      const myAttemptsStmt = db.prepare(
        'SELECT id, exam_id, status, score, max_score, final_score_10, started_at, deadline_at, submitted_at FROM attempts WHERE exam_id = ? AND user_id = ? ORDER BY id DESC'
      );

      const visible = exams
        .filter((e) => Number(e.is_published) === 1)
        .map((e) => {
          const assignedClasses = examClassStmt.all(e.id) as Array<{
            id: number;
            name: string;
            code: string;
            open_at: string;
            close_at: string;
            max_attempts_override: number | null;
            target_user_ids_json?: string;
          }>;
          const matchingMemberClasses = assignedClasses.filter((c) => {
            if (!myClassIds.has(c.id)) return false;
            const targetIds = parseTargetUserIds(c.target_user_ids_json);
            return targetIds.length === 0 || targetIds.includes(user.id);
          });
          const isPublicExam = Number(e.is_public ?? 0) === 1;
          const allowed = isPublicExam || matchingMemberClasses.length > 0;
          if (!allowed) return null;
          const primaryOverride = matchingMemberClasses[0];
          const effectiveStart = (primaryOverride?.open_at || String(e.start_at || ''));
          const effectiveEnd = (primaryOverride?.close_at || String(e.end_at || ''));
          const effectiveMaxAttempts = Number(primaryOverride?.max_attempts_override ?? e.max_attempts ?? 1);

          const showScore = Number(e.show_score_after_submit ?? 1) === 1;
          const scoreMode = parseScoreMode(e.score_mode);
          const rawAttempts = myAttemptsStmt.all(e.id, user.id) as Array<AnnotatableAttemptRow>;
          const officialSummary = computeOfficialSummaryForExamAttempts(rawAttempts, scoreMode, !showScore);
          const myAttempts = rawAttempts.map((a) => ({
            ...a,
            score: showScore ? a.score : null,
            final_score_10: showScore ? a.final_score_10 : null,
            show_score_after_submit: showScore ? 1 : 0,
            score_hidden: !showScore && a.status !== 'in_progress',
            exam_score_mode: scoreMode,
            is_official_attempt: officialSummary.officialAttemptId === Number(a.id),
            included_in_official_avg: officialSummary.includedAttemptIds.has(Number(a.id)),
            official_score_10: officialSummary.officialScore10,
          }));
          return {
            ...sanitizeExamForClient(e),
            start_at: effectiveStart,
            end_at: effectiveEnd,
            max_attempts: effectiveMaxAttempts,
            assigned_classes: matchingMemberClasses.map((c) => ({
              id: c.id,
              name: c.name,
              open_at: c.open_at,
              close_at: c.close_at,
              max_attempts_override: c.max_attempts_override,
            })),
            my_attempts: myAttempts,
          };
        })
        .filter(Boolean);

      res.json({ exams: visible });
      return;
    }

    const shareMap = new Map<number, ResourcePermission>();
    if (user.role === 'teacher') {
      const shareRows = db
        .prepare("SELECT resource_id, permission FROM resource_shares WHERE resource_type = 'exam' AND target_user_id = ?")
        .all(user.id) as Array<{ resource_id: number; permission: 'view' | 'edit' }>;
      for (const s of shareRows) {
        shareMap.set(s.resource_id, s.permission);
      }
    }
    const shareCountMap = getResourceShareCountMap('exam');
    const pendingIssueCounts = new Map<number, number>();
    for (const r of db
      .prepare("SELECT exam_id, COUNT(*) as cnt FROM question_issue_reports WHERE status IN ('pending', 'reviewing') GROUP BY exam_id")
      .all() as Array<{ exam_id: number; cnt: number }>) {
      pendingIssueCounts.set(Number(r.exam_id), Number(r.cnt));
    }
    const pendingRegradeCounts = new Map<number, number>();
    for (const r of db
      .prepare("SELECT exam_id, COUNT(*) as cnt FROM regrade_requests WHERE status IN ('pending', 'reviewing') GROUP BY exam_id")
      .all() as Array<{ exam_id: number; cnt: number }>) {
      pendingRegradeCounts.set(Number(r.exam_id), Number(r.cnt));
    }

    const enriched = exams.map((e) => {
      const eId = Number(e.id);
      const isOwner = Number(e.created_by) === user.id;
      const perm: ResourcePermission =
        user.role === 'admin' || isOwner ? 'owner' : (shareMap.get(eId) || 'view');
      const pendingFeedbackCount = (pendingIssueCounts.get(eId) || 0) + (pendingRegradeCounts.get(eId) || 0);
      return {
        ...sanitizeExamForClient(e),
        is_owner: user.role === 'admin' || isOwner,
        permission: perm,
        shared_count: user.role === 'admin' || isOwner ? (shareCountMap.get(eId) || 0) : 0,
        pending_feedback_count: pendingFeedbackCount,
        assigned_classes: examClassStmt.all(e.id),
      };
    });
    res.json({ exams: enriched });
  });

  app.get('/api/exams/:id/entry', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const examId = Number(req.params.id);
    if (!Number.isInteger(examId) || examId <= 0) {
      res.status(400).json({ code: 'EXAM_NOT_FOUND', error: 'ID đề thi không hợp lệ.' });
      return;
    }

    const exam = db
      .prepare(
        `SELECT e.*, s.name as subject_name, u.full_name as creator_name,
                (SELECT COUNT(*) FROM exam_questions eq WHERE eq.exam_id = e.id) as question_count,
                (SELECT COALESCE(SUM(eq.points), 0) FROM exam_questions eq WHERE eq.exam_id = e.id) as total_points
         FROM exams e
         JOIN subjects s ON s.id = e.subject_id
         JOIN users u ON u.id = e.created_by
         WHERE e.id = ?`
      )
      .get(examId) as Record<string, unknown> | undefined;

    if (!exam) {
      res.status(404).json({ code: 'EXAM_NOT_FOUND', error: 'Không tìm thấy đề thi.' });
      return;
    }

    const user = req.user!;
    const assignedClasses = db
      .prepare(
        `SELECT c.id, c.name, c.code, ec.open_at, ec.close_at, ec.max_attempts_override, ec.target_user_ids_json
         FROM exam_classes ec
         JOIN classes c ON c.id = ec.class_id
         WHERE ec.exam_id = ? AND COALESCE(c.is_archived, 0) = 0`
      )
      .all(examId) as Array<{
      id: number;
      name: string;
      code: string;
      open_at: string;
      close_at: string;
      max_attempts_override: number | null;
      target_user_ids_json?: string;
    }>;

    if (user.role === 'student') {
      if (Number(exam.is_published) !== 1) {
        res.status(403).json({ code: 'EXAM_NOT_PUBLISHED', error: 'Đề thi chưa được xuất bản.' });
        return;
      }
      const memberRows = db
        .prepare(
          `SELECT cm.class_id
           FROM class_members cm
           JOIN classes c ON c.id = cm.class_id
           WHERE cm.user_id = ? AND cm.status = 'approved' AND COALESCE(c.is_archived, 0) = 0`
        )
        .all(user.id) as Array<{ class_id: number }>;
      const myClassIds = new Set(memberRows.map((m) => m.class_id));
      const matchingClasses = assignedClasses.filter((c) => {
        if (!myClassIds.has(c.id)) return false;
        const targets = parseTargetUserIds(c.target_user_ids_json);
        return targets.length === 0 || targets.includes(user.id);
      });
      const isPublicExam = Number(exam.is_public ?? 0) === 1;
      if (!isPublicExam && matchingClasses.length === 0) {
        res.status(403).json({ code: 'EXAM_CLASS_RESTRICTED', error: 'Đề thi chỉ dành cho lớp học hoặc danh sách thí sinh được giao.' });
        return;
      }
      const primaryOverride = matchingClasses[0];
      const effectiveStart = primaryOverride?.open_at || String(exam.start_at || '');
      const effectiveEnd = primaryOverride?.close_at || String(exam.end_at || '');
      const effectiveMaxAttempts = Number(primaryOverride?.max_attempts_override ?? exam.max_attempts ?? 1);
      const showScore = Number(exam.show_score_after_submit ?? 1) === 1;
      const myAttempts = (
        db
          .prepare(
            'SELECT id, exam_id, status, score, max_score, started_at, deadline_at, submitted_at FROM attempts WHERE exam_id = ? AND user_id = ? ORDER BY id DESC'
          )
          .all(examId, user.id) as Array<Record<string, unknown>>
      ).map((a) => ({
        ...a,
        score: showScore ? a.score : null,
        show_score_after_submit: showScore ? 1 : 0,
        score_hidden: !showScore && a.status !== 'in_progress',
      }));

      res.json({
        exam: {
          ...sanitizeExamForClient(exam),
          start_at: effectiveStart,
          end_at: effectiveEnd,
          max_attempts: effectiveMaxAttempts,
          assigned_classes: matchingClasses.map((c) => ({
            id: c.id,
            name: c.name,
            open_at: c.open_at,
            close_at: c.close_at,
            max_attempts_override: c.max_attempts_override,
          })),
          my_attempts: myAttempts,
        },
      });
      return;
    }

    if (user.role === 'teacher') {
      const perm = getResourcePermission(user, 'exam', examId, Number(exam.created_by));
      if (!canViewResource(perm)) {
        res.status(403).json({ code: 'EXAM_PREVIEW_FORBIDDEN', error: 'Bạn không có quyền truy cập đề thi này.' });
        return;
      }
    }

    res.json({
      exam: {
        ...sanitizeExamForClient(exam),
        assigned_classes: assignedClasses,
      },
    });
  });

  app.get('/api/schedule', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.user!;
    const teacherWhereSql =
      user.role === 'teacher'
        ? `WHERE (e.created_by = ? OR EXISTS (SELECT 1 FROM resource_shares rs WHERE rs.resource_type = 'exam' AND rs.resource_id = e.id AND rs.target_user_id = ?))`
        : user.role === 'student'
          ? 'WHERE e.is_published = 1'
          : '';
    const params = user.role === 'teacher' ? [user.id, user.id] : [];

    const rows = db
      .prepare(
        `SELECT e.*, s.name as subject_name, u.full_name as creator_name,
                (SELECT COUNT(*) FROM exam_questions eq WHERE eq.exam_id = e.id) as question_count,
                (SELECT COUNT(*) FROM attempts a WHERE a.exam_id = e.id) as total_attempts
         FROM exams e
         JOIN subjects s ON s.id = e.subject_id
         JOIN users u ON u.id = e.created_by
         ${teacherWhereSql}
         ORDER BY CASE WHEN e.start_at != '' THEN 0 ELSE 1 END ASC, e.start_at ASC, e.end_at ASC, e.id DESC`
      )
      .all(...params) as Array<Record<string, unknown>>;

    const examClassStmt = db.prepare(
      `SELECT c.id, c.name, c.code, ec.open_at, ec.close_at, ec.max_attempts_override, ec.target_user_ids_json
       FROM exam_classes ec
       JOIN classes c ON c.id = ec.class_id
       WHERE ec.exam_id = ? AND COALESCE(c.is_archived, 0) = 0`
    );

    const nowMs = Date.now();

    if (user.role === 'student') {
      const memberRows = db
        .prepare(
          `SELECT cm.class_id
           FROM class_members cm
           JOIN classes c ON c.id = cm.class_id
           WHERE cm.user_id = ? AND cm.status = 'approved' AND COALESCE(c.is_archived, 0) = 0`
        )
        .all(user.id) as Array<{ class_id: number }>;
      const myClassIds = new Set(memberRows.map((m) => m.class_id));
      const myAttemptsStmt = db.prepare(
        'SELECT id, exam_id, status, score, max_score, final_score_10, started_at, deadline_at, submitted_at FROM attempts WHERE exam_id = ? AND user_id = ? ORDER BY id DESC'
      );

      const items = rows
        .map((e) => {
          const assignedClasses = examClassStmt.all(e.id) as Array<{
            id: number;
            name: string;
            code: string;
            open_at: string;
            close_at: string;
            max_attempts_override: number | null;
            target_user_ids_json?: string;
          }>;
          const matchingClasses = assignedClasses.filter((c) => {
            if (!myClassIds.has(c.id)) return false;
            const targets = parseTargetUserIds(c.target_user_ids_json);
            return targets.length === 0 || targets.includes(user.id);
          });
          const isPublicExam = Number(e.is_public ?? 0) === 1;
          if (!isPublicExam && matchingClasses.length === 0) return null;

          const primaryOverride = matchingClasses[0];
          const startAt = primaryOverride?.open_at || String(e.start_at || '');
          const endAt = primaryOverride?.close_at || String(e.end_at || '');
          const maxAttempts = Number(primaryOverride?.max_attempts_override ?? e.max_attempts ?? 1);
          const startMs = startAt ? Date.parse(startAt) : NaN;
          const endMs = endAt ? Date.parse(endAt) : NaN;
          let statusCode: 'upcoming' | 'open' | 'closed' = 'open';
          if (Number.isFinite(startMs) && nowMs < startMs) statusCode = 'upcoming';
          else if (Number.isFinite(endMs) && nowMs > endMs) statusCode = 'closed';

          const showScore = Number(e.show_score_after_submit ?? 1) === 1;
          const scoreMode = parseScoreMode(e.score_mode);
          const rawMyAttempts = myAttemptsStmt.all(e.id, user.id) as Array<AnnotatableAttemptRow>;
          const officialSummary = computeOfficialSummaryForExamAttempts(rawMyAttempts, scoreMode, !showScore);
          const myAttempts = rawMyAttempts.map((a) => ({
            ...a,
            score: showScore ? a.score : null,
            final_score_10: showScore ? a.final_score_10 : null,
            show_score_after_submit: showScore ? 1 : 0,
            score_hidden: !showScore && a.status !== 'in_progress',
            exam_score_mode: scoreMode,
            is_official_attempt: officialSummary.officialAttemptId === Number(a.id),
            included_in_official_avg: officialSummary.includedAttemptIds.has(Number(a.id)),
            official_score_10: officialSummary.officialScore10,
          }));

          return {
            ...sanitizeExamForClient(e),
            start_at: startAt,
            end_at: endAt,
            max_attempts: maxAttempts,
            status_code: statusCode,
            assigned_classes: matchingClasses.map((c) => ({
              id: c.id,
              name: c.name,
              open_at: c.open_at,
              close_at: c.close_at,
              max_attempts_override: c.max_attempts_override,
            })),
            my_attempts: myAttempts,
          };
        })
        .filter(Boolean);

      res.json({ items, server_now: new Date(nowMs).toISOString() });
      return;
    }

    const items = rows.map((e) => {
      const assignedClasses = examClassStmt.all(e.id) as Array<{
        id: number;
        name: string;
        code: string;
        open_at: string;
        close_at: string;
        max_attempts_override: number | null;
      }>;
      const effectiveStart = String(e.start_at || assignedClasses.find((c) => c.open_at)?.open_at || '');
      const effectiveEnd = String(e.end_at || assignedClasses.find((c) => c.close_at)?.close_at || '');
      const startMs = effectiveStart ? Date.parse(effectiveStart) : NaN;
      const endMs = effectiveEnd ? Date.parse(effectiveEnd) : NaN;
      let statusCode: 'upcoming' | 'open' | 'closed' = 'open';
      if (Number.isFinite(startMs) && nowMs < startMs) statusCode = 'upcoming';
      else if (Number.isFinite(endMs) && nowMs > endMs) statusCode = 'closed';

      return {
        ...sanitizeExamForClient(e),
        start_at: effectiveStart,
        end_at: effectiveEnd,
        status_code: statusCode,
        assigned_classes: assignedClasses,
      };
    });

    res.json({ items, server_now: new Date(nowMs).toISOString() });
  });

  app.get('/api/student/overview', requireAuth, requireRole('admin', 'student'), (req: AuthenticatedRequest, res: Response) => {
    const user = req.user!;
    if (user.role === 'student') {
      backfillOpenExamNotifications(user.id);
    }
    const nowMs = Date.now();
    const sevenDaysMs = 7 * 24 * 60 * 60 * 1000;

    const memberClassRows = db
      .prepare(
        `SELECT cm.class_id
         FROM class_members cm
         JOIN classes c ON c.id = cm.class_id
         WHERE cm.user_id = ? AND cm.status = 'approved' AND COALESCE(c.is_archived, 0) = 0`
      )
      .all(user.id) as Array<{ class_id: number }>;
    const myClassIds = new Set(memberClassRows.map((r) => r.class_id));

    const publishedExams = db
      .prepare(
        `SELECT e.*, s.name as subject_name, u.full_name as creator_name,
                (SELECT COUNT(*) FROM exam_questions eq WHERE eq.exam_id = e.id) as question_count,
                (SELECT COALESCE(SUM(eq.points), 0) FROM exam_questions eq WHERE eq.exam_id = e.id) as total_points
         FROM exams e
         JOIN subjects s ON s.id = e.subject_id
         JOIN users u ON u.id = e.created_by
         WHERE e.is_published = 1
         ORDER BY e.id DESC`
      )
      .all() as Array<Record<string, unknown>>;

    const examClassStmt = db.prepare(
      `SELECT c.id, c.name, c.code, ec.open_at, ec.close_at, ec.max_attempts_override, ec.target_user_ids_json
       FROM exam_classes ec
       JOIN classes c ON c.id = ec.class_id
       WHERE ec.exam_id = ? AND COALESCE(c.is_archived, 0) = 0`
    );

    const allMyAttempts = db
      .prepare(
        `SELECT a.id, a.exam_id, a.started_at, a.deadline_at, a.submitted_at, a.score, a.raw_score, a.max_score,
                a.final_score_10, a.status, COALESCE(a.penalty_points, 0) as penalty_points,
                COALESCE(a.penalty_waived, 0) as penalty_waived, COALESCE(a.admin_adjusted, 0) as admin_adjusted,
                COALESCE(a.violation_count, 0) as violation_count,
                e.title as exam_title, e.score_mode, COALESCE(e.show_score_after_submit, 1) as show_score_after_submit,
                COALESCE(e.require_fullscreen, 1) as require_fullscreen, e.review_mode, e.allow_review,
                s.name as subject_name
         FROM attempts a
         JOIN exams e ON e.id = a.exam_id
         JOIN subjects s ON s.id = e.subject_id
         WHERE a.user_id = ?
         ORDER BY COALESCE(a.submitted_at, a.started_at) DESC, a.id DESC`
      )
      .all(user.id) as Array<Record<string, unknown>>;

    const attemptsByExamId = new Map<number, Array<AnnotatableAttemptRow & Record<string, unknown>>>();
    for (const att of allMyAttempts) {
      const eId = Number(att.exam_id);
      const list = attemptsByExamId.get(eId) || [];
      list.push(att as AnnotatableAttemptRow & Record<string, unknown>);
      attemptsByExamId.set(eId, list);
    }

    interface StudentOverviewExamCard {
      id: number;
      title: string;
      subject_id: number;
      subject_name: string;
      description: string;
      duration_min: number;
      question_count: number;
      total_points: number;
      start_at: string;
      end_at: string;
      max_attempts: number;
      score_mode: ExamScoreMode;
      has_password: boolean;
      is_public: number;
      require_fullscreen: number;
      block_tab_key: number;
      status_code: 'upcoming' | 'open' | 'closed';
      assigned_classes: Array<{ id: number; name: string; code: string }>;
      my_attempts: Array<Record<string, unknown>>;
    }

    const dueSoonExams: Array<StudentOverviewExamCard & { _endMs: number }> = [];
    const unattemptedExams: Array<StudentOverviewExamCard & { _endMs: number }> = [];
    let openExamsCount = 0;

    for (const e of publishedExams) {
      const assignedClasses = examClassStmt.all(e.id) as Array<{
        id: number;
        name: string;
        code: string;
        open_at: string;
        close_at: string;
        max_attempts_override: number | null;
        target_user_ids_json?: string;
      }>;
      const matchingClasses = assignedClasses.filter((c) => {
        if (!myClassIds.has(c.id)) return false;
        const targets = parseTargetUserIds(c.target_user_ids_json);
        return targets.length === 0 || targets.includes(user.id);
      });
      const isPublicExam = Number(e.is_public ?? 0) === 1;
      if (!isPublicExam && matchingClasses.length === 0) continue;

      const primaryOverride = matchingClasses[0];
      const startAt = primaryOverride?.open_at || String(e.start_at || '');
      const endAt = primaryOverride?.close_at || String(e.end_at || '');
      const maxAttempts = Number(primaryOverride?.max_attempts_override ?? e.max_attempts ?? 1);
      const startMs = startAt ? Date.parse(startAt) : NaN;
      const endMs = endAt ? Date.parse(endAt) : NaN;

      let statusCode: 'upcoming' | 'open' | 'closed' = 'open';
      if (Number.isFinite(startMs) && nowMs < startMs) statusCode = 'upcoming';
      else if (Number.isFinite(endMs) && nowMs > endMs) statusCode = 'closed';

      if (statusCode === 'open') {
        openExamsCount++;
      }

      const showScore = Number(e.show_score_after_submit ?? 1) === 1;
      const scoreMode = parseScoreMode(e.score_mode);
      const rawAtts = attemptsByExamId.get(Number(e.id)) || [];
      const officialSummary = computeOfficialSummaryForExamAttempts(rawAtts, scoreMode, !showScore);
      const safeMyAttempts = rawAtts.map((a) => ({
        id: a.id,
        exam_id: a.exam_id,
        status: a.status,
        score: showScore ? a.score : null,
        max_score: a.max_score,
        final_score_10: showScore ? a.final_score_10 : null,
        started_at: a.started_at,
        deadline_at: a.deadline_at,
        submitted_at: a.submitted_at,
        score_hidden: !showScore && a.status !== 'in_progress',
        exam_score_mode: scoreMode,
        is_official_attempt: officialSummary.officialAttemptId === Number(a.id),
        included_in_official_avg: officialSummary.includedAttemptIds.has(Number(a.id)),
        official_score_10: officialSummary.officialScore10,
      }));

      const sanitized = sanitizeExamForClient(e);
      const card: StudentOverviewExamCard & { _endMs: number } = {
        id: Number(e.id),
        title: String(e.title || ''),
        subject_id: Number(e.subject_id),
        subject_name: String(e.subject_name || ''),
        description: String(e.description || ''),
        duration_min: Number(e.duration_min || 30),
        question_count: Number(e.question_count || 0),
        total_points: Number(e.total_points || 0),
        start_at: startAt,
        end_at: endAt,
        max_attempts: maxAttempts,
        score_mode: sanitized.score_mode,
        has_password: sanitized.has_password,
        is_public: sanitized.is_public,
        require_fullscreen: Number(e.require_fullscreen ?? 1),
        block_tab_key: Number(e.block_tab_key ?? 1),
        status_code: statusCode,
        assigned_classes: matchingClasses.map((c) => ({ id: c.id, name: c.name, code: c.code })),
        my_attempts: safeMyAttempts,
        _endMs: Number.isFinite(endMs) ? endMs : Number.MAX_SAFE_INTEGER,
      };

      // 1. Due within 7 days (not yet closed)
      if (Number.isFinite(endMs) && endMs > nowMs && endMs - nowMs <= sevenDaysMs) {
        dueSoonExams.push(card);
      }

      // 2. Unattempted & not closed yet
      if (rawAtts.length === 0 && statusCode !== 'closed') {
        unattemptedExams.push(card);
      }
    }

    dueSoonExams.sort((a, b) => a._endMs - b._endMs || a.id - b.id);
    unattemptedExams.sort((a, b) => {
      if (a.status_code !== b.status_code) {
        return a.status_code === 'open' ? -1 : 1;
      }
      if (a._endMs !== b._endMs) return a._endMs - b._endMs;
      return b.id - a.id;
    });

    // 3. Latest completed attempt
    const completedAttempts = allMyAttempts.filter((a) => a.status !== 'in_progress');
    let latestCompletedAttempt: Record<string, unknown> | null = null;
    if (completedAttempts.length > 0) {
      const latest = completedAttempts[0];
      const examId = Number(latest.exam_id);
      const examAttempts = attemptsByExamId.get(examId) || [];
      const showScore = Number(latest.show_score_after_submit ?? 1) === 1;
      const hideScore = !showScore;
      const scoreMode = parseScoreMode(latest.score_mode);
      const officialSummary = computeOfficialSummaryForExamAttempts(examAttempts, scoreMode, hideScore);
      const maxS = Number(latest.max_score || 0);
      const final10 =
        latest.final_score_10 !== null && latest.final_score_10 !== undefined
          ? Number(latest.final_score_10)
          : latest.score !== null && maxS > 0
            ? Math.round(((Number(latest.score) / maxS) * 10) * 100) / 100
            : null;

      latestCompletedAttempt = {
        id: latest.id,
        exam_id: examId,
        exam_title: latest.exam_title,
        subject_name: latest.subject_name,
        status: latest.status,
        score: hideScore ? null : latest.score,
        max_score: latest.max_score,
        final_score_10: hideScore ? null : final10,
        started_at: latest.started_at,
        submitted_at: latest.submitted_at,
        score_hidden: hideScore,
        exam_score_mode: scoreMode,
        is_official_attempt: officialSummary.officialAttemptId === Number(latest.id),
        included_in_official_avg: officialSummary.includedAttemptIds.has(Number(latest.id)),
        official_score_10: officialSummary.officialScore10,
        exam_completed_count: examAttempts.filter((x) => x.status !== 'in_progress').length,
      };
    }

    // 4. Recent announcements from approved classes (filter out unpublished/untargeted exam_notice posts)
    const rawAnnouncements = db
      .prepare(
        `SELECT cp.id, cp.class_id, cp.post_type, cp.content, cp.link_url, cp.attachment_name,
                cp.is_pinned, cp.ref_id, cp.created_at,
                c.name as class_name, c.code as class_code,
                u.full_name as author_name, COALESCE(u.avatar_url, '') as author_avatar_url
         FROM class_posts cp
         JOIN class_members cm ON cm.class_id = cp.class_id AND cm.user_id = ? AND cm.status = 'approved'
         JOIN classes c ON c.id = cp.class_id
         JOIN users u ON u.id = cp.author_id
         WHERE COALESCE(c.is_archived, 0) = 0
         ORDER BY cp.is_pinned DESC, cp.created_at DESC, cp.id DESC
         LIMIT 20`
      )
      .all(user.id) as Array<Record<string, unknown>>;

    const recentAnnouncements = rawAnnouncements
      .filter((cp) => {
        if (cp.post_type !== 'exam_notice' || !cp.ref_id) return true;
        const refExamId = Number(cp.ref_id);
        const exRow = db
          .prepare('SELECT is_published FROM exams WHERE id = ?')
          .get(refExamId) as { is_published: number } | undefined;
        if (!exRow || exRow.is_published !== 1) return false;
        const ecRow = db
          .prepare('SELECT target_user_ids_json FROM exam_classes WHERE exam_id = ? AND class_id = ?')
          .get(refExamId, Number(cp.class_id)) as { target_user_ids_json: string } | undefined;
        if (!ecRow) return false;
        const targets = parseTargetUserIds(ecRow.target_user_ids_json);
        return targets.length === 0 || targets.includes(user.id);
      })
      .slice(0, 8);

    const visibleNotifs = getVisibleNotificationsForUser(user, 25);
    const examNotifications = visibleNotifs.notifications
      .filter((n) => n.type === 'exam_assigned' || n.type === 'exam_schedule')
      .slice(0, 12);

    res.json({
      stats: {
        dueSoonCount: dueSoonExams.length,
        unattemptedCount: unattemptedExams.length,
        openExamsCount,
        completedAttemptsCount: completedAttempts.length,
      },
      dueSoonExams: dueSoonExams.slice(0, 6).map(({ _endMs: _unused, ...rest }) => rest),
      unattemptedExams: unattemptedExams.slice(0, 6).map(({ _endMs: _unused, ...rest }) => rest),
      latestCompletedAttempt,
      recentAnnouncements,
      examNotifications,
      unreadNotificationCount: visibleNotifs.unreadCount,
      server_now: new Date(nowMs).toISOString(),
    });
  });

  app.get('/api/teacher/overview', requireAuth, requireRole('admin', 'teacher'), (req: AuthenticatedRequest, res: Response) => {
    const user = req.user!;
    const isAdmin = user.role === 'admin';
    const nowMs = Date.now();
    const { freeWarnings } = getProctoringPenaltyConfig();
    const violationThreshold = Math.max(2, freeWarnings);

    // 1. Total questions across accessible exams
    const totalQuestionsRow = isAdmin
      ? (db.prepare('SELECT COUNT(*) as cnt FROM exam_questions').get() as { cnt: number })
      : (db
          .prepare(
            `SELECT COUNT(*) as cnt
             FROM exam_questions eq
             JOIN exams e ON e.id = eq.exam_id
             WHERE (e.created_by = ? OR EXISTS (
               SELECT 1 FROM resource_shares rs
               WHERE rs.resource_type = 'exam' AND rs.resource_id = e.id AND rs.target_user_id = ?
             ))`
          )
          .get(user.id, user.id) as { cnt: number });
    const totalQuestions = Number(totalQuestionsRow?.cnt || 0);

    // 2. Exams accessible to this teacher/admin -> compute openExamsCount & top 5 upcomingExams
    const examWhereSql = isAdmin
      ? ''
      : `WHERE (e.created_by = ? OR EXISTS (
           SELECT 1 FROM resource_shares rs
           WHERE rs.resource_type = 'exam' AND rs.resource_id = e.id AND rs.target_user_id = ?
         ))`;
    const examParams = isAdmin ? [] : [user.id, user.id];

    const examRows = db
      .prepare(
        `SELECT e.id, e.title, e.subject_id, e.duration_min, e.start_at, e.end_at, e.is_published,
                s.name as subject_name,
                (SELECT COUNT(*) FROM exam_questions eq WHERE eq.exam_id = e.id) as question_count
         FROM exams e
         JOIN subjects s ON s.id = e.subject_id
         ${examWhereSql}
         ORDER BY e.id DESC`
      )
      .all(...examParams) as Array<{
        id: number;
        title: string;
        subject_id: number;
        duration_min: number;
        start_at: string;
        end_at: string;
        is_published: number;
        subject_name: string;
        question_count: number;
      }>;

    const examClassStmt = db.prepare(
      `SELECT c.id, c.name, c.code, ec.open_at, ec.close_at
       FROM exam_classes ec
       JOIN classes c ON c.id = ec.class_id
       WHERE ec.exam_id = ?`
    );

    let openExamsCount = 0;
    const upcomingWithMs: Array<{
      id: number;
      title: string;
      subject_name: string;
      start_at: string;
      end_at: string;
      duration_min: number;
      question_count: number;
      is_published: number;
      assigned_classes: Array<{ id: number; name: string; code: string }>;
      _startMs: number;
    }> = [];

    for (const ex of examRows) {
      const assignedClasses = examClassStmt.all(ex.id) as Array<{
        id: number;
        name: string;
        code: string;
        open_at: string;
        close_at: string;
      }>;
      const effectiveStart = String(ex.start_at || assignedClasses.find((c) => c.open_at)?.open_at || '');
      const effectiveEnd = String(ex.end_at || assignedClasses.find((c) => c.close_at)?.close_at || '');
      const startMs = effectiveStart ? Date.parse(effectiveStart) : NaN;
      const endMs = effectiveEnd ? Date.parse(effectiveEnd) : NaN;

      const isUpcoming = Number.isFinite(startMs) && nowMs < startMs;
      const isClosed = Number.isFinite(endMs) && nowMs > endMs;
      const isOpen = Number(ex.is_published) === 1 && !isUpcoming && !isClosed;

      if (isOpen) {
        openExamsCount += 1;
      } else if (isUpcoming) {
        upcomingWithMs.push({
          id: ex.id,
          title: ex.title,
          subject_name: ex.subject_name,
          start_at: effectiveStart,
          end_at: effectiveEnd,
          duration_min: Number(ex.duration_min || 0),
          question_count: Number(ex.question_count || 0),
          is_published: Number(ex.is_published || 0),
          assigned_classes: assignedClasses.map((c) => ({ id: c.id, name: c.name, code: c.code })),
          _startMs: startMs,
        });
      }
    }

    upcomingWithMs.sort((a, b) => a._startMs - b._startMs);
    const upcomingExams = upcomingWithMs.slice(0, 5).map(({ _startMs: _ignored, ...rest }) => rest);

    // 3. Active candidates currently taking exams (in_progress and not past deadline)
    const inProgressRows = db
      .prepare(
        `SELECT a.id, a.user_id, a.deadline_at
         FROM attempts a
         JOIN exams e ON e.id = a.exam_id
         WHERE a.status = 'in_progress'
           ${isAdmin ? '' : `AND (e.created_by = ? OR EXISTS (
             SELECT 1 FROM resource_shares rs
             WHERE rs.resource_type = 'exam' AND rs.resource_id = e.id AND rs.target_user_id = ?
           ))`}`
      )
      .all(...examParams) as Array<{ id: number; user_id: number; deadline_at: string }>;

    const activeUserIds = new Set<number>();
    for (const row of inProgressRows) {
      const dlMs = row.deadline_at ? Date.parse(row.deadline_at) : NaN;
      if (!Number.isFinite(dlMs) || dlMs > nowMs) {
        activeUserIds.add(Number(row.user_id));
      }
    }
    const activeCandidatesCount = activeUserIds.size;

    // 4. Pending grading count (ungraded class assignment submissions + answered ungraded essay exam questions)
    const classScopeSql = isAdmin
      ? ''
      : `AND (c.teacher_id = ? OR EXISTS (
           SELECT 1 FROM resource_shares rs
           WHERE rs.resource_type = 'class' AND rs.resource_id = c.id AND rs.target_user_id = ?
         ))`;
    const pendingRow = db
      .prepare(
        `SELECT COUNT(*) as cnt
         FROM assignment_submissions sub
         JOIN class_assignments ca ON ca.id = sub.assignment_id
         JOIN classes c ON c.id = ca.class_id
         WHERE sub.score IS NULL
           ${classScopeSql}`
      )
      .get(...examParams) as { cnt: number };

    const pendingEssayRow = db
      .prepare(
        `SELECT COUNT(DISTINCT a.id) as cnt
         FROM attempt_answers aa
         JOIN attempts a ON a.id = aa.attempt_id
         JOIN exams e ON e.id = a.exam_id
         JOIN exam_questions eq ON eq.id = aa.question_id AND eq.exam_id = e.id
         WHERE a.status != 'in_progress'
           AND COALESCE(eq.question_type, 'single_choice') = 'essay'
           AND aa.manual_score IS NULL
           AND TRIM(COALESCE(aa.answer_text, '')) != ''
           ${isAdmin ? '' : `AND (e.created_by = ? OR EXISTS (
             SELECT 1 FROM resource_shares rs
             WHERE rs.resource_type = 'exam' AND rs.resource_id = e.id AND rs.target_user_id = ?
           ))`}`
      )
      .get(...examParams) as { cnt: number };
    const pendingGradingCount = Number(pendingRow?.cnt || 0) + Number(pendingEssayRow?.cnt || 0);

    // 5. Violation alerts (flagged or >= 2 violations)
    const alertRows = db
      .prepare(
        `SELECT a.id as attempt_id, a.exam_id, a.user_id, a.status, a.started_at, a.submitted_at,
                COALESCE(a.violation_count, 0) as violation_count,
                COALESCE(a.is_flagged, 0) as is_flagged,
                e.title as exam_title,
                u.full_name as student_name, u.username, u.avatar_url
         FROM attempts a
         JOIN exams e ON e.id = a.exam_id
         JOIN users u ON u.id = a.user_id
         WHERE (COALESCE(a.violation_count, 0) >= 2 OR COALESCE(a.is_flagged, 0) = 1)
           ${isAdmin ? '' : `AND (e.created_by = ? OR EXISTS (
             SELECT 1 FROM resource_shares rs
             WHERE rs.resource_type = 'exam' AND rs.resource_id = e.id AND rs.target_user_id = ?
           ))`}
         ORDER BY COALESCE(a.is_flagged, 0) DESC, COALESCE(a.violation_count, 0) DESC, a.id DESC
         LIMIT 6`
      )
      .all(...examParams) as Array<{
        attempt_id: number;
        exam_id: number;
        user_id: number;
        status: 'in_progress' | 'submitted' | 'expired';
        started_at: string;
        submitted_at: string | null;
        violation_count: number;
        is_flagged: number;
        exam_title: string;
        student_name: string;
        username: string;
        avatar_url: string;
      }>;

    const behaviorSummaryStmt = db.prepare(
      `SELECT event_type, COUNT(*) as cnt
       FROM behavior_logs
       WHERE attempt_id = ?
       GROUP BY event_type
       ORDER BY cnt DESC
       LIMIT 3`
    );

    const violationAlerts = alertRows.map((row) => ({
      ...row,
      is_flagged: Number(row.is_flagged) === 1,
      high_severity: Number(row.is_flagged) === 1 || Number(row.violation_count) >= violationThreshold,
      top_events: behaviorSummaryStmt.all(row.attempt_id) as Array<{ event_type: string; count: number }>,
    })).map((row) => ({
      ...row,
      top_events: (row.top_events as unknown as Array<{ event_type: string; cnt: number }>).map((ev) => ({
        event_type: ev.event_type,
        count: Number(ev.cnt || 0),
      })),
    }));

    // 6. Recent activities (exam attempts + assignment submissions + class posts)
    const recentAttemptRows = db
      .prepare(
        `SELECT a.id as attempt_id, a.exam_id, a.status, a.score, a.max_score, a.final_score_10,
                a.started_at, a.submitted_at,
                e.title as exam_title,
                u.full_name as actor_name, u.username as actor_username, u.avatar_url as actor_avatar_url
         FROM attempts a
         JOIN exams e ON e.id = a.exam_id
         JOIN users u ON u.id = a.user_id
         ${isAdmin ? '' : `WHERE (e.created_by = ? OR EXISTS (
           SELECT 1 FROM resource_shares rs
           WHERE rs.resource_type = 'exam' AND rs.resource_id = e.id AND rs.target_user_id = ?
         ))`}
         ORDER BY COALESCE(a.submitted_at, a.started_at) DESC, a.id DESC
         LIMIT 6`
      )
      .all(...examParams) as Array<{
        attempt_id: number;
        exam_id: number;
        status: 'in_progress' | 'submitted' | 'expired';
        score: number | null;
        max_score: number;
        final_score_10: number | null;
        started_at: string;
        submitted_at: string | null;
        exam_title: string;
        actor_name: string;
        actor_username: string;
        actor_avatar_url: string;
      }>;

    const recentSubmissionRows = db
      .prepare(
        `SELECT sub.id as submission_id, sub.submitted_at, sub.is_late, sub.score,
                ca.id as assignment_id, ca.title as assignment_title, ca.max_score,
                c.id as class_id, c.name as class_name,
                u.full_name as actor_name, u.username as actor_username, u.avatar_url as actor_avatar_url
         FROM assignment_submissions sub
         JOIN class_assignments ca ON ca.id = sub.assignment_id
         JOIN classes c ON c.id = ca.class_id
         JOIN users u ON u.id = sub.user_id
         WHERE 1=1 ${classScopeSql}
         ORDER BY sub.submitted_at DESC, sub.id DESC
         LIMIT 6`
      )
      .all(...examParams) as Array<{
        submission_id: number;
        submitted_at: string;
        is_late: number;
        score: number | null;
        assignment_id: number;
        assignment_title: string;
        max_score: number;
        class_id: number;
        class_name: string;
        actor_name: string;
        actor_username: string;
        actor_avatar_url: string;
      }>;

    const recentPostRows = db
      .prepare(
        `SELECT cp.id as post_id, cp.post_type, cp.content, cp.created_at,
                c.id as class_id, c.name as class_name,
                u.full_name as actor_name, u.username as actor_username, u.avatar_url as actor_avatar_url
         FROM class_posts cp
         JOIN classes c ON c.id = cp.class_id
         JOIN users u ON u.id = cp.author_id
         WHERE 1=1 ${classScopeSql}
         ORDER BY cp.created_at DESC, cp.id DESC
         LIMIT 5`
      )
      .all(...examParams) as Array<{
        post_id: number;
        post_type: string;
        content: string;
        created_at: string;
        class_id: number;
        class_name: string;
        actor_name: string;
        actor_username: string;
        actor_avatar_url: string;
      }>;

    const normalizeIso = (raw: string): number => {
      if (!raw) return 0;
      const s = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}(:\d{2})?$/.test(raw) && !raw.includes('T')
        ? raw.replace(' ', 'T') + 'Z'
        : raw;
      const ms = Date.parse(s);
      return Number.isFinite(ms) ? ms : 0;
    };

    const mergedActivities: Array<{
      id: string;
      type: 'attempt_submitted' | 'attempt_started' | 'assignment_submitted' | 'class_post';
      actor_name: string;
      actor_username: string;
      actor_avatar_url: string;
      title: string;
      subtitle: string;
      timestamp: string;
      exam_id?: number;
      attempt_id?: number;
      class_id?: number;
      score_label?: string | null;
      needs_grading?: boolean;
      _ts: number;
    }> = [];

    for (const a of recentAttemptRows) {
      const tsStr = a.status === 'in_progress' ? a.started_at : (a.submitted_at || a.started_at);
      const score10 =
        a.final_score_10 !== null && a.final_score_10 !== undefined
          ? Number(a.final_score_10)
          : a.score !== null && a.max_score > 0
            ? Math.round((Number(a.score) / Number(a.max_score)) * 1000) / 100
            : null;
      mergedActivities.push({
        id: `attempt-${a.attempt_id}`,
        type: a.status === 'in_progress' ? 'attempt_started' : 'attempt_submitted',
        actor_name: a.actor_name,
        actor_username: a.actor_username,
        actor_avatar_url: a.actor_avatar_url,
        title: a.exam_title,
        subtitle: a.status,
        timestamp: tsStr,
        exam_id: a.exam_id,
        attempt_id: a.attempt_id,
        score_label: a.status !== 'in_progress' && score10 !== null ? `${score10}/10` : null,
        _ts: normalizeIso(tsStr),
      });
    }

    for (const s of recentSubmissionRows) {
      mergedActivities.push({
        id: `sub-${s.submission_id}`,
        type: 'assignment_submitted',
        actor_name: s.actor_name,
        actor_username: s.actor_username,
        actor_avatar_url: s.actor_avatar_url,
        title: s.assignment_title,
        subtitle: s.class_name,
        timestamp: s.submitted_at,
        class_id: s.class_id,
        score_label: s.score !== null ? `${s.score}/${s.max_score}` : null,
        needs_grading: s.score === null,
        _ts: normalizeIso(s.submitted_at),
      });
    }

    for (const p of recentPostRows) {
      mergedActivities.push({
        id: `post-${p.post_id}`,
        type: 'class_post',
        actor_name: p.actor_name,
        actor_username: p.actor_username,
        actor_avatar_url: p.actor_avatar_url,
        title: p.class_name,
        subtitle: p.content.slice(0, 90),
        timestamp: p.created_at,
        class_id: p.class_id,
        _ts: normalizeIso(p.created_at),
      });
    }

    mergedActivities.sort((a, b) => b._ts - a._ts);
    const recentActivities = mergedActivities.slice(0, 8).map(({ _ts: _ignored, ...rest }) => rest);

    res.json({
      stats: {
        totalQuestions,
        openExamsCount,
        activeCandidatesCount,
        pendingGradingCount,
      },
      upcomingExams,
      recentActivities,
      violationAlerts,
      violationThreshold,
      server_now: new Date(nowMs).toISOString(),
    });
  });

  // ---------------- EXCEL & WORD ANSWER/EXAM TEMPLATES ----------------
  app.get('/api/exams/template-docx', requireAuth, requireRole('admin', 'teacher'), async (_req: AuthenticatedRequest, res: Response) => {
    const buffer = await buildSampleDocxBuffer();
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    res.setHeader('Content-Disposition', 'attachment; filename="mau-de-thi-trac-nghiem.docx"');
    res.send(buffer);
  });

  app.get('/api/exams/template-xlsx', requireAuth, requireRole('admin', 'teacher'), async (_req: AuthenticatedRequest, res: Response) => {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('CauTraLoi');
    sheet.columns = [
      { header: 'cau', key: 'cau', width: 10 },
      { header: 'type', key: 'type', width: 18 },
      { header: 'option_a', key: 'option_a', width: 22 },
      { header: 'option_b', key: 'option_b', width: 22 },
      { header: 'option_c', key: 'option_c', width: 22 },
      { header: 'option_d', key: 'option_d', width: 22 },
      { header: 'correct', key: 'correct', width: 28 },
      { header: 'explanation', key: 'explanation', width: 42 },
    ];
    sheet.addRow({
      cau: 1,
      type: 'single_choice',
      option_a: '$12$',
      option_b: '$6$',
      option_c: '$8$',
      option_d: '$4$',
      correct: 'A',
      explanation: "Ta có $f'(x) = 3x^2$, suy ra $f'(2) = 12$.",
    });
    sheet.addRow({
      cau: 2,
      type: 'single_choice',
      option_a: '',
      option_b: '',
      option_c: '',
      option_d: '',
      correct: 'B',
      explanation: 'Hàm số $y = x^3 + x$ có đạo hàm dương với mọi x.',
    });
    sheet.addRow({
      cau: 3,
      type: 'multiple_choice',
      option_a: '',
      option_b: '',
      option_c: '',
      option_d: '',
      correct: 'A, C',
      explanation: '2 và 5 là các số nguyên tố.',
    });
    sheet.addRow({
      cau: 4,
      type: 'true_false',
      option_a: '',
      option_b: '',
      option_c: '',
      option_d: '',
      correct: 'Sai',
      explanation: 'Phương trình $x^2 + 1 = 0$ vô nghiệm trên tập số thực.',
    });
    sheet.addRow({
      cau: 5,
      type: 'fill_blank',
      option_a: '',
      option_b: '',
      option_c: '',
      option_d: '',
      correct: 'Hà Nội / Ha Noi | TP. Hồ Chí Minh / TP.HCM',
      explanation: 'Ngăn cách các ô trống bằng dấu gạch đứng (|), các đáp án đồng nghĩa bằng dấu gạch chéo (/).',
    });
    sheet.addRow({
      cau: 6,
      type: 'short_answer',
      option_a: '',
      option_b: '',
      option_c: '',
      option_d: '',
      correct: '15 | mười lăm',
      explanation: '$\\sqrt{144} + 3 = 12 + 3 = 15$.',
    });
    sheet.addRow({
      cau: 7,
      type: 'essay',
      option_a: '',
      option_b: '',
      option_c: '',
      option_d: '',
      correct: 'Trong tam giác vuông, bình phương cạnh huyền bằng tổng bình phương hai cạnh góc vuông ($a^2 + b^2 = c^2$). Ví dụ tam giác 3-4-5.',
      explanation: 'Giáo viên chấm điểm thủ công trên bài nộp của thí sinh.',
    });

    const buffer = await workbook.xlsx.writeBuffer();
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="mau-nhap-cau-tra-loi.xlsx"');
    res.send(Buffer.from(buffer));
  });

  app.get('/api/exams/:id', requireAuth, requireRole('admin', 'teacher'), (req: AuthenticatedRequest, res: Response) => {
    const examId = Number(req.params.id);
    if (!Number.isInteger(examId)) {
      res.status(400).json({ error: 'ID đề thi không hợp lệ.' });
      return;
    }

    const exam = db
      .prepare(
        `SELECT e.*, s.name as subject_name, u.full_name as creator_name,
                (SELECT COUNT(*) FROM exam_questions eq WHERE eq.exam_id = e.id) as question_count,
                (SELECT COALESCE(SUM(eq.points), 0) FROM exam_questions eq WHERE eq.exam_id = e.id) as total_points,
                (SELECT COUNT(*) FROM attempts a WHERE a.exam_id = e.id) as total_attempts
         FROM exams e
         JOIN subjects s ON s.id = e.subject_id
         JOIN users u ON u.id = e.created_by
         WHERE e.id = ?`
      )
      .get(examId) as Record<string, unknown> | undefined;

    if (!exam) {
      res.status(404).json({ error: 'Không tìm thấy đề thi.' });
      return;
    }

    const perm = getResourcePermission(req.user!, 'exam', examId, Number(exam.created_by));
    if (!canViewResource(perm)) {
      res.status(403).json({ error: 'Bạn không có quyền xem đề thi thuộc sở hữu của giáo viên khác.' });
      return;
    }

    const assignedClasses = db
      .prepare(
        `SELECT c.id, c.name, c.code
         FROM exam_classes ec
         JOIN classes c ON c.id = ec.class_id
         WHERE ec.exam_id = ?`
      )
      .all(examId);

    const examQuestions = db
      .prepare(
        `SELECT eq.id, eq.exam_id, e.subject_id, s.name as subject_name,
                eq.topic, eq.content, eq.image_url, eq.explanation, eq.difficulty,
                eq.question_type, eq.answer_config_json, eq.points, eq.order_index, eq.created_at
         FROM exam_questions eq
         JOIN exams e ON e.id = eq.exam_id
         JOIN subjects s ON s.id = e.subject_id
         WHERE eq.exam_id = ?
         ORDER BY eq.order_index ASC, eq.id ASC`
      )
      .all(examId) as Array<Record<string, unknown>>;

    const optStmt = db.prepare(
      'SELECT id, exam_question_id as question_id, content, is_correct FROM exam_question_options WHERE exam_question_id = ? ORDER BY order_index ASC, id ASC'
    );
    const enrichedQuestions = examQuestions.map((q) => {
      const { answer_config_json: rawCfgJson, ...restQ } = q;
      return {
        ...restQ,
        question_type: normalizeQuestionType(q.question_type),
        answer_config: parseAnswerConfig(rawCfgJson),
        options: optStmt.all(q.id),
      };
    });

    const isOwner = req.user!.role === 'admin' || Number(exam.created_by) === req.user!.id;
    res.json({
      exam: {
        ...sanitizeExamForClient(exam),
        is_owner: isOwner,
        permission: perm,
        shared_count: isOwner ? getResourceShareCount('exam', examId) : 0,
        assigned_classes: assignedClasses,
      },
      questions: enrichedQuestions,
    });
  });

  app.post('/api/exams', requireAuth, requireRole('admin', 'teacher'), (req: AuthenticatedRequest, res: Response) => {
    const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
    const subjectId = Number(req.body?.subject_id);
    const description = typeof req.body?.description === 'string' ? req.body.description.trim() : '';
    const durationMin = Math.max(1, Math.min(300, Number(req.body?.duration_min) || 30));

    const parsedStart = parseOptionalIsoDate(req.body?.start_at);
    const parsedEnd = parseOptionalIsoDate(req.body?.end_at);
    if (!parsedStart.ok || !parsedEnd.ok) {
      res.status(400).json({ error: 'Định dạng thời gian mở/đóng đề thi không hợp lệ.' });
      return;
    }
    const startAt = parsedStart.value;
    const endAt = parsedEnd.value;
    const windowErr = validateExamDateWindow(startAt, endAt, durationMin);
    if (windowErr) {
      res.status(400).json({ error: windowErr });
      return;
    }

    const parsedPassScore = parsePassScore(req.body?.pass_score);
    if (!parsedPassScore.ok) {
      res.status(400).json({ error: 'Điểm đạt phải nằm trong khoảng từ 0 đến 10.' });
      return;
    }
    const rawExamPassword = typeof req.body?.exam_password === 'string' ? req.body.exam_password.trim() : '';
    const passwordHash = rawExamPassword ? hashPassword(rawExamPassword) : '';
    const reviewMode = parseReviewMode(req.body?.review_mode, req.body?.allow_review);
    const scoreMode = parseScoreMode(req.body?.score_mode);

    const shuffleQuestions = req.body?.shuffle_questions !== false ? 1 : 0;
    const shuffleOptions = req.body?.shuffle_options !== false ? 1 : 0;
    const maxAttempts = Math.max(1, Math.min(20, Number(req.body?.max_attempts) || 1));
    const allowReview = reviewMode === 'never' ? 0 : 1;
    const showScoreAfterSubmit = req.body?.show_score_after_submit !== false ? 1 : 0;
    const requireFullscreen = req.body?.require_fullscreen !== false ? 1 : 0;
    const blockCopyContext = req.body?.block_copy_context !== false ? 1 : 0;
    const blockTabKey = req.body?.block_tab_key !== false ? 1 : 0;
    const maxViolations = Math.max(1, Math.min(50, Math.round(Number(req.body?.max_violations) || 3)));
    const rawViolationAction = typeof req.body?.violation_action === 'string' ? req.body.violation_action : 'flag';
    const violationAction: 'warn' | 'flag' | 'auto_submit' =
      rawViolationAction === 'warn' || rawViolationAction === 'auto_submit' ? rawViolationAction : 'flag';
    const isPublished = req.body?.is_published !== false ? 1 : 0;
    const rawClassIds: number[] = Array.isArray(req.body?.class_ids)
      ? Array.from(new Set(req.body.class_ids.map(Number).filter((n: number) => Number.isInteger(n) && n > 0)))
      : [];
    const isPublic =
      req.body?.is_public !== undefined ? (req.body.is_public ? 1 : 0) : rawClassIds.length === 0 ? 1 : 0;
    const classIds = isPublic === 1 ? [] : rawClassIds;

    if (!title || !Number.isInteger(subjectId) || subjectId <= 0) {
      res.status(400).json({ error: 'Tiêu đề đề thi và môn học là bắt buộc.' });
      return;
    }
    const subjectExists = db.prepare('SELECT id FROM subjects WHERE id = ?').get(subjectId);
    if (!subjectExists) {
      res.status(404).json({ error: 'Môn học đã chọn không tồn tại.' });
      return;
    }
    if (isPublic === 0 && classIds.length === 0) {
      res.status(400).json({ error: 'Vui lòng chọn ít nhất 1 lớp/nhóm hoặc chọn công khai cho mọi thí sinh có link.' });
      return;
    }

    if (req.user!.role === 'teacher' && classIds.length > 0) {
      for (const cId of classIds) {
        const cls = getClassRecord(cId);
        if (!cls) {
          res.status(404).json({ error: `Lớp học #${cId} không tồn tại.` });
          return;
        }
        if (!canManageClass(req.user!, cls)) {
          res.status(403).json({ error: `Bạn không có quyền giao đề thi cho lớp "${cls.name}".` });
          return;
        }
      }
    }

    const rawQuestions = Array.isArray(req.body?.questions) ? req.body.questions : [];
    if (rawQuestions.length === 0) {
      res.status(400).json({ error: 'Vui lòng thêm ít nhất 1 câu hỏi cho đề thi.' });
      return;
    }

    interface InlineExamQuestionInput {
      topic?: unknown;
      content?: unknown;
      image_url?: unknown;
      imageUrl?: unknown;
      explanation?: unknown;
      difficulty?: unknown;
      question_type?: unknown;
      questionType?: unknown;
      answer_config?: unknown;
      answerConfig?: unknown;
      options?: unknown;
      points?: unknown;
    }

    const preparedQuestions: Array<{
      topic: string;
      content: string;
      imageUrl: string;
      explanation: string;
      difficulty: 'easy' | 'medium' | 'hard';
      questionType: QuestionType;
      answerConfig: QuestionAnswerConfig;
      options: Array<{ content: string; is_correct: boolean }>;
      points: number;
    }> = [];

    for (let idx = 0; idx < rawQuestions.slice(0, 500).length; idx++) {
      const rawItem = rawQuestions[idx] as InlineExamQuestionInput;
      const validated = validateAndNormalizeQuestionPayload({
        subject_id: subjectId,
        topic: rawItem?.topic,
        content: rawItem?.content,
        image_url: rawItem?.image_url ?? rawItem?.imageUrl,
        explanation: rawItem?.explanation,
        difficulty: rawItem?.difficulty,
        question_type: rawItem?.question_type ?? rawItem?.questionType,
        answer_config: rawItem?.answer_config ?? rawItem?.answerConfig,
        options: rawItem?.options,
      });
      if (!validated.ok) {
        res.status(400).json({ error: `Câu ${idx + 1}: ${validated.error}` });
        return;
      }
      const rawPts = Number(rawItem?.points);
      const pts = Number.isFinite(rawPts) && rawPts >= 0.01 && rawPts <= 100
        ? Math.round(rawPts * 10000) / 10000
        : 1.0;
      preparedQuestions.push({
        topic: validated.data.topic,
        content: validated.data.content,
        imageUrl: validated.data.imageUrl,
        explanation: validated.data.explanation,
        difficulty: validated.data.difficulty,
        questionType: validated.data.questionType,
        answerConfig: validated.data.answerConfig,
        options: validated.data.options,
        points: pts,
      });
    }

    const tx = db.transaction(() => {
      const info = db
        .prepare(
          `INSERT INTO exams (title, subject_id, description, duration_min, start_at, end_at, shuffle_questions, shuffle_options, max_attempts, allow_review, review_mode, score_mode, pass_score, password_hash, is_public, show_score_after_submit, require_fullscreen, block_copy_context, block_tab_key, max_violations, violation_action, is_published, created_by)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          title,
          subjectId,
          description,
          durationMin,
          startAt,
          endAt,
          shuffleQuestions,
          shuffleOptions,
          maxAttempts,
          allowReview,
          reviewMode,
          scoreMode,
          parsedPassScore.value,
          passwordHash,
          isPublic,
          showScoreAfterSubmit,
          requireFullscreen,
          blockCopyContext,
          blockTabKey,
          maxViolations,
          violationAction,
          isPublished,
          req.user!.id
        );

      const examId = Number(info.lastInsertRowid);
      const insertEq = db.prepare(
        `INSERT INTO exam_questions
           (exam_id, topic, content, image_url, explanation, difficulty, question_type, answer_config_json, points, order_index)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      const insertOpt = db.prepare(
        'INSERT INTO exam_question_options (exam_question_id, content, is_correct, order_index) VALUES (?, ?, ?, ?)'
      );
      preparedQuestions.forEach((item, idx) => {
        const eqId = Number(
          insertEq.run(
            examId,
            item.topic,
            item.content,
            item.imageUrl,
            item.explanation,
            item.difficulty,
            item.questionType,
            JSON.stringify(item.answerConfig),
            item.points,
            idx
          ).lastInsertRowid
        );
        item.options.forEach((opt, optIdx) => {
          insertOpt.run(eqId, opt.content, opt.is_correct ? 1 : 0, optIdx);
        });
      });

      const insertEc = db.prepare('INSERT OR IGNORE INTO exam_classes (exam_id, class_id) VALUES (?, ?)');
      for (const cId of classIds) {
        insertEc.run(examId, cId);
      }
      return examId;
    });

    const examId = tx();
    const created = db.prepare('SELECT * FROM exams WHERE id = ?').get(examId) as Record<string, unknown>;

    if (isPublished === 1 && isPublic === 0 && classIds.length > 0) {
      const assignments = classIds
        .map((cId) => {
          const cls = getClassRecord(cId);
          return cls && Number(cls.is_archived ?? 0) === 0
            ? {
                classId: cId,
                className: cls.name,
                openAt: startAt,
                closeAt: endAt,
              }
            : null;
        })
        .filter((item): item is NonNullable<typeof item> => Boolean(item));

      notifyStudentsExamAssigned({
        examId,
        title,
        durationMin,
        questionCount: preparedQuestions.length,
        openAt: startAt,
        closeAt: endAt,
        authorId: req.user!.id,
        assignments,
      });
    }

    res.status(201).json({ exam: sanitizeExamForClient(created) });
  });

  app.put('/api/exams/:id', requireAuth, requireRole('admin', 'teacher'), (req: AuthenticatedRequest, res: Response) => {
    const examId = Number(req.params.id);
    if (!Number.isInteger(examId)) {
      res.status(400).json({ error: 'ID đề thi không hợp lệ.' });
      return;
    }

    const existing = db.prepare('SELECT * FROM exams WHERE id = ?').get(examId) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Không tìm thấy đề thi.' });
      return;
    }

    const perm = getResourcePermission(req.user!, 'exam', examId, Number(existing.created_by));
    if (!canEditResource(perm)) {
      res.status(403).json({ error: 'Bạn không có quyền chỉnh sửa đề thi thuộc sở hữu của giáo viên khác.' });
      return;
    }

    const title = typeof req.body?.title === 'string' && req.body.title.trim() ? req.body.title.trim() : String(existing.title);
    const subjectId =
      req.body?.subject_id !== undefined && Number.isInteger(Number(req.body.subject_id))
        ? Number(req.body.subject_id)
        : Number(existing.subject_id);
    const description =
      typeof req.body?.description === 'string' ? req.body.description.trim() : String(existing.description || '');
    const durationMin =
      req.body?.duration_min !== undefined
        ? Math.max(1, Math.min(300, Number(req.body.duration_min) || 30))
        : Number(existing.duration_min);
    const maxAttempts =
      req.body?.max_attempts !== undefined
        ? Math.max(1, Math.min(20, Number(req.body.max_attempts) || 1))
        : Number(existing.max_attempts);

    let startAt = String(existing.start_at || '');
    let endAt = String(existing.end_at || '');
    if (req.body?.start_at !== undefined) {
      const parsedStart = parseOptionalIsoDate(req.body.start_at);
      if (!parsedStart.ok) {
        res.status(400).json({ error: 'Thời gian mở đề không hợp lệ.' });
        return;
      }
      startAt = parsedStart.value;
    }
    if (req.body?.end_at !== undefined) {
      const parsedEnd = parseOptionalIsoDate(req.body.end_at);
      if (!parsedEnd.ok) {
        res.status(400).json({ error: 'Thời gian đóng đề không hợp lệ.' });
        return;
      }
      endAt = parsedEnd.value;
    }
    const windowErr = validateExamDateWindow(startAt, endAt, durationMin);
    if (windowErr) {
      res.status(400).json({ error: windowErr });
      return;
    }

    let passScore: number | null =
      existing.pass_score !== null && existing.pass_score !== undefined ? Number(existing.pass_score) : null;
    if (req.body?.pass_score !== undefined) {
      const parsedPs = parsePassScore(req.body.pass_score);
      if (!parsedPs.ok) {
        res.status(400).json({ error: 'Điểm đạt phải nằm trong khoảng từ 0 đến 10.' });
        return;
      }
      passScore = parsedPs.value;
    }

    let passwordHash = String(existing.password_hash || '');
    if (req.body?.clear_exam_password === true) {
      passwordHash = '';
    } else if (typeof req.body?.exam_password === 'string' && req.body.exam_password.trim()) {
      passwordHash = hashPassword(req.body.exam_password.trim());
    }

    const reviewMode =
      req.body?.review_mode !== undefined
        ? parseReviewMode(req.body.review_mode, req.body?.allow_review)
        : req.body?.allow_review !== undefined
          ? parseReviewMode(undefined, req.body.allow_review)
          : parseReviewMode(existing.review_mode, existing.allow_review);
    const scoreMode =
      req.body?.score_mode !== undefined ? parseScoreMode(req.body.score_mode) : parseScoreMode(existing.score_mode);

    const shuffleQuestions =
      req.body?.shuffle_questions !== undefined
        ? req.body.shuffle_questions
          ? 1
          : 0
        : Number(existing.shuffle_questions);
    const shuffleOptions =
      req.body?.shuffle_options !== undefined ? (req.body.shuffle_options ? 1 : 0) : Number(existing.shuffle_options);
    const allowReview = reviewMode === 'never' ? 0 : 1;
    const showScoreAfterSubmit =
      req.body?.show_score_after_submit !== undefined
        ? req.body.show_score_after_submit
          ? 1
          : 0
        : Number(existing.show_score_after_submit ?? 1);
    const requireFullscreen =
      req.body?.require_fullscreen !== undefined
        ? req.body.require_fullscreen
          ? 1
          : 0
        : Number(existing.require_fullscreen ?? 1);
    const blockCopyContext =
      req.body?.block_copy_context !== undefined
        ? req.body.block_copy_context
          ? 1
          : 0
        : Number(existing.block_copy_context ?? 1);
    const blockTabKey =
      req.body?.block_tab_key !== undefined
        ? req.body.block_tab_key
          ? 1
          : 0
        : Number(existing.block_tab_key ?? 1);
    const maxViolations =
      req.body?.max_violations !== undefined
        ? Math.max(1, Math.min(50, Math.round(Number(req.body.max_violations) || 3)))
        : Number(existing.max_violations ?? 3);
    const rawViolationAction =
      req.body?.violation_action !== undefined
        ? String(req.body.violation_action)
        : String(existing.violation_action ?? 'flag');
    const violationAction: 'warn' | 'flag' | 'auto_submit' =
      rawViolationAction === 'warn' || rawViolationAction === 'auto_submit' ? rawViolationAction : 'flag';
    const isPublished =
      req.body?.is_published !== undefined ? (req.body.is_published ? 1 : 0) : Number(existing.is_published);

    interface InlineExamQuestionUpdateInput {
      id?: unknown;
      topic?: unknown;
      content?: unknown;
      image_url?: unknown;
      imageUrl?: unknown;
      explanation?: unknown;
      difficulty?: unknown;
      question_type?: unknown;
      questionType?: unknown;
      answer_config?: unknown;
      answerConfig?: unknown;
      options?: unknown;
      points?: unknown;
    }

    let newQuestions: Array<{
      id: number | null;
      topic: string;
      content: string;
      imageUrl: string;
      explanation: string;
      difficulty: 'easy' | 'medium' | 'hard';
      questionType: QuestionType;
      answerConfig: QuestionAnswerConfig;
      options: Array<{ content: string; is_correct: boolean }>;
      points: number;
    }> | null = null;

    if (Array.isArray(req.body?.questions)) {
      if (req.body.questions.length === 0) {
        res.status(400).json({ error: 'Đề thi phải có ít nhất 1 câu hỏi.' });
        return;
      }
      const existingIdSet = new Set(
        (db.prepare('SELECT id FROM exam_questions WHERE exam_id = ?').all(examId) as Array<{ id: number }>).map(
          (r) => r.id
        )
      );
      const usedExistingIds = new Set<number>();
      newQuestions = [];
      for (let idx = 0; idx < (req.body.questions as InlineExamQuestionUpdateInput[]).slice(0, 500).length; idx++) {
        const rawItem = req.body.questions[idx] as InlineExamQuestionUpdateInput;
        const validated = validateAndNormalizeQuestionPayload({
          subject_id: subjectId,
          topic: rawItem?.topic,
          content: rawItem?.content,
          image_url: rawItem?.image_url ?? rawItem?.imageUrl,
          explanation: rawItem?.explanation,
          difficulty: rawItem?.difficulty,
          question_type: rawItem?.question_type ?? rawItem?.questionType,
          answer_config: rawItem?.answer_config ?? rawItem?.answerConfig,
          options: rawItem?.options,
        });
        if (!validated.ok) {
          res.status(400).json({ error: `Câu ${idx + 1}: ${validated.error}` });
          return;
        }
        const rawPts = Number(rawItem?.points);
        const pts = Number.isFinite(rawPts) && rawPts >= 0.01 && rawPts <= 100
          ? Math.round(rawPts * 100) / 100
          : 1.0;
        const candidateId = Number(rawItem?.id);
        const keepId =
          Number.isInteger(candidateId) && candidateId > 0 && existingIdSet.has(candidateId) && !usedExistingIds.has(candidateId)
            ? candidateId
            : null;
        if (keepId !== null) {
          usedExistingIds.add(keepId);
        }
        newQuestions.push({
          id: keepId,
          topic: validated.data.topic,
          content: validated.data.content,
          imageUrl: validated.data.imageUrl,
          explanation: validated.data.explanation,
          difficulty: validated.data.difficulty,
          questionType: validated.data.questionType,
          answerConfig: validated.data.answerConfig,
          options: validated.data.options,
          points: pts,
        });
      }
    }

    let nextClassIds: number[] | null = null;
    if (Array.isArray(req.body?.class_ids)) {
      nextClassIds = Array.from(
        new Set(req.body.class_ids.map(Number).filter((n: number) => Number.isInteger(n) && n > 0))
      );
    }

    const isPublic =
      req.body?.is_public !== undefined
        ? req.body.is_public
          ? 1
          : 0
        : nextClassIds !== null
          ? nextClassIds.length === 0
            ? 1
            : 0
          : Number(existing.is_public ?? 0) === 1
            ? 1
            : 0;

    if (isPublic === 1 && nextClassIds !== null) {
      nextClassIds = [];
    }

    if (isPublic === 0 && nextClassIds !== null && nextClassIds.length === 0) {
      res.status(400).json({ error: 'Vui lòng chọn ít nhất 1 lớp/nhóm hoặc chọn công khai cho mọi thí sinh có link.' });
      return;
    }

    if (nextClassIds !== null && req.user!.role === 'teacher') {
      const existingClassSet = new Set(
        (db.prepare('SELECT class_id FROM exam_classes WHERE exam_id = ?').all(examId) as Array<{ class_id: number }>).map(
          (r) => r.class_id
        )
      );
      for (const cId of nextClassIds) {
        if (!existingClassSet.has(cId)) {
          const cls = getClassRecord(cId);
          if (!cls) {
            res.status(404).json({ error: `Lớp học #${cId} không tồn tại.` });
            return;
          }
          if (!canManageClass(req.user!, cls)) {
            res.status(403).json({ error: `Bạn không có quyền giao đề thi cho lớp "${cls.name}".` });
            return;
          }
        }
      }
    }

    const oldStartAt = String(existing.start_at || '');
    const oldEndAt = String(existing.end_at || '');
    const wasPublished = Number(existing.is_published) === 1;
    const oldClassIds = new Set(
      (db.prepare('SELECT class_id FROM exam_classes WHERE exam_id = ?').all(examId) as Array<{ class_id: number }>).map(
        (r) => Number(r.class_id)
      )
    );

    const tx = db.transaction(() => {
      db.prepare(
        `UPDATE exams
         SET title = ?, subject_id = ?, description = ?, duration_min = ?, start_at = ?, end_at = ?,
             shuffle_questions = ?, shuffle_options = ?, max_attempts = ?, allow_review = ?,
             review_mode = ?, score_mode = ?, pass_score = ?, password_hash = ?, is_public = ?,
             show_score_after_submit = ?, require_fullscreen = ?, block_copy_context = ?, block_tab_key = ?,
             max_violations = ?, violation_action = ?, is_published = ?
         WHERE id = ?`
      ).run(
        title,
        subjectId,
        description,
        durationMin,
        startAt,
        endAt,
        shuffleQuestions,
        shuffleOptions,
        maxAttempts,
        allowReview,
        reviewMode,
        scoreMode,
        passScore,
        passwordHash,
        isPublic,
        showScoreAfterSubmit,
        requireFullscreen,
        blockCopyContext,
        blockTabKey,
        maxViolations,
        violationAction,
        isPublished,
        examId
      );

      if (newQuestions !== null) {
        const keptIds = new Set(newQuestions.map((q) => q.id).filter((id): id is number => id !== null));
        const existingRows = db
          .prepare('SELECT id FROM exam_questions WHERE exam_id = ?')
          .all(examId) as Array<{ id: number }>;
        const deleteEq = db.prepare('DELETE FROM exam_questions WHERE id = ? AND exam_id = ?');
        for (const row of existingRows) {
          if (!keptIds.has(row.id)) {
            deleteEq.run(row.id, examId);
          }
        }

        const updateEq = db.prepare(
          `UPDATE exam_questions
           SET topic = ?, content = ?, image_url = ?, explanation = ?, difficulty = ?,
               question_type = ?, answer_config_json = ?, points = ?, order_index = ?
           WHERE id = ? AND exam_id = ?`
        );
        const insertEq = db.prepare(
          `INSERT INTO exam_questions
             (exam_id, topic, content, image_url, explanation, difficulty, question_type, answer_config_json, points, order_index)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        );
        const deleteOpts = db.prepare('DELETE FROM exam_question_options WHERE exam_question_id = ?');
        const insertOpt = db.prepare(
          'INSERT INTO exam_question_options (exam_question_id, content, is_correct, order_index) VALUES (?, ?, ?, ?)'
        );

        newQuestions.forEach((item, idx) => {
          let eqId: number;
          if (item.id !== null) {
            updateEq.run(
              item.topic,
              item.content,
              item.imageUrl,
              item.explanation,
              item.difficulty,
              item.questionType,
              JSON.stringify(item.answerConfig),
              item.points,
              idx,
              item.id,
              examId
            );
            deleteOpts.run(item.id);
            eqId = item.id;
          } else {
            eqId = Number(
              insertEq.run(
                examId,
                item.topic,
                item.content,
                item.imageUrl,
                item.explanation,
                item.difficulty,
                item.questionType,
                JSON.stringify(item.answerConfig),
                item.points,
                idx
              ).lastInsertRowid
            );
          }
          item.options.forEach((opt, optIdx) => {
            insertOpt.run(eqId, opt.content, opt.is_correct ? 1 : 0, optIdx);
          });
        });
      }

      if (nextClassIds !== null) {
        const nextSet = new Set(nextClassIds);
        const delEcStmt = db.prepare('DELETE FROM exam_classes WHERE exam_id = ? AND class_id = ?');
        for (const oldCId of oldClassIds) {
          if (!nextSet.has(oldCId)) {
            delEcStmt.run(examId, oldCId);
          }
        }
        const insertEc = db.prepare('INSERT OR IGNORE INTO exam_classes (exam_id, class_id) VALUES (?, ?)');
        for (const cId of nextClassIds) {
          insertEc.run(examId, cId);
        }
      }
    });

    tx();
    const updated = db.prepare('SELECT * FROM exams WHERE id = ?').get(examId) as Record<string, unknown>;

    if (isPublished === 0) {
      if (wasPublished) {
        cleanupExamNotifications({ examId });
      }
    } else if (isPublic === 1) {
      for (const oldCId of oldClassIds) {
        cleanupExamNotifications({ examId, classId: oldCId });
      }
    } else {
      const assignedRows = db
        .prepare(
          `SELECT ec.class_id, ec.open_at, ec.close_at, ec.target_user_ids_json, c.name as class_name
           FROM exam_classes ec
           JOIN classes c ON c.id = ec.class_id
           WHERE ec.exam_id = ? AND COALESCE(c.is_archived, 0) = 0`
        )
        .all(examId) as Array<{
        class_id: number;
        open_at: string;
        close_at: string;
        target_user_ids_json: string;
        class_name: string;
      }>;

      const currentClassIdSet = new Set(assignedRows.map((r) => Number(r.class_id)));
      for (const oldCId of oldClassIds) {
        if (!currentClassIdSet.has(oldCId)) {
          cleanupExamNotifications({ examId, classId: oldCId });
        }
      }

      const qCountRow = db
        .prepare('SELECT COUNT(*) as cnt FROM exam_questions WHERE exam_id = ?')
        .get(examId) as { cnt: number } | undefined;
      const qCount = Number(qCountRow?.cnt || 0);

      const notifyAssignments: Array<{
        classId: number;
        className: string;
        openAt: string;
        closeAt: string;
        targetUserIds: number[];
      }> = [];
      const scheduleChangedClasses: Array<{
        classId: number;
        className: string;
        openAt: string;
        closeAt: string;
        studentIds: number[];
      }> = [];
      const scheduleChanged = startAt !== oldStartAt || endAt !== oldEndAt;

      for (const row of assignedRows) {
        const cId = Number(row.class_id);
        const targets = parseTargetUserIds(row.target_user_ids_json);
        const effOpen = row.open_at || startAt;
        const effClose = row.close_at || endAt;
        if (!wasPublished || !oldClassIds.has(cId)) {
          notifyAssignments.push({
            classId: cId,
            className: row.class_name,
            openAt: effOpen,
            closeAt: effClose,
            targetUserIds: targets,
          });
        } else if (scheduleChanged && !row.open_at && !row.close_at) {
          scheduleChangedClasses.push({
            classId: cId,
            className: row.class_name,
            openAt: effOpen,
            closeAt: effClose,
            studentIds: getClassNotificationStudentIds(cId, targets),
          });
        }
      }

      if (notifyAssignments.length > 0) {
        notifyStudentsExamAssigned({
          examId,
          title,
          durationMin,
          questionCount: qCount,
          openAt: startAt,
          closeAt: endAt,
          authorId: req.user!.id,
          assignments: notifyAssignments,
        });
      }

      if (scheduleChangedClasses.length > 0) {
        const newlyNotifiedSet = new Set(
          notifyAssignments.flatMap((a) => getClassNotificationStudentIds(a.classId, a.targetUserIds))
        );
        for (const sc of scheduleChangedClasses) {
          const recipients = sc.studentIds.filter((sid) => !newlyNotifiedSet.has(sid));
          if (recipients.length === 0) continue;
          createNotificationsForUsers(recipients, {
            type: 'exam_schedule',
            title: `Cập nhật lịch thi: ${title}`,
            body: `Lớp ${sc.className} · ${formatExamScheduleWindowVi(sc.openAt, sc.closeAt)}`,
            link: `/de-thi/${examId}`,
            examId,
            classId: sc.classId,
            metadata: {
              examId,
              examTitle: title,
              classId: sc.classId,
              className: sc.className,
              classNames: [sc.className],
              openAt: sc.openAt,
              closeAt: sc.closeAt,
              durationMin,
              ...(qCount > 0 ? { questionCount: qCount } : {}),
            },
          });
        }
      }

      if (
        wasPublished &&
        (title !== String(existing.title) || durationMin !== Number(existing.duration_min) || scheduleChanged)
      ) {
        for (const row of assignedRows) {
          const cId = Number(row.class_id);
          if (!oldClassIds.has(cId)) continue;
          syncExistingExamAssignedNotifications({
            examId,
            title,
            durationMin,
            questionCount: qCount,
            classId: cId,
            openAt: row.open_at || startAt,
            closeAt: row.close_at || endAt,
          });
        }
      }
    }

    res.json({ exam: sanitizeExamForClient(updated) });
  });

  app.post('/api/exams/:id/duplicate', requireAuth, requireRole('admin', 'teacher'), (req: AuthenticatedRequest, res: Response) => {
    const examId = Number(req.params.id);
    if (!Number.isInteger(examId)) {
      res.status(400).json({ error: 'ID đề thi không hợp lệ.' });
      return;
    }

    const source = db.prepare('SELECT * FROM exams WHERE id = ?').get(examId) as Record<string, unknown> | undefined;
    if (!source) {
      res.status(404).json({ error: 'Không tìm thấy đề thi để nhân bản.' });
      return;
    }

    const perm = getResourcePermission(req.user!, 'exam', examId, Number(source.created_by));
    if (!canEditResource(perm)) {
      res.status(403).json({ error: 'Bạn không có quyền nhân bản đề thi của giáo viên khác.' });
      return;
    }

    const sourceQuestions = db
      .prepare(
        `SELECT id, topic, content, image_url, explanation, difficulty, question_type, answer_config_json, points, order_index
         FROM exam_questions WHERE exam_id = ? ORDER BY order_index ASC, id ASC`
      )
      .all(examId) as Array<{
        id: number;
        topic: string;
        content: string;
        image_url: string;
        explanation: string;
        difficulty: string;
        question_type: string;
        answer_config_json: string;
        points: number;
        order_index: number;
      }>;
    const sourceOptStmt = db.prepare(
      'SELECT content, is_correct, order_index FROM exam_question_options WHERE exam_question_id = ? ORDER BY order_index ASC, id ASC'
    );

    const sourceClasses = db
      .prepare('SELECT class_id FROM exam_classes WHERE exam_id = ?')
      .all(examId) as Array<{ class_id: number }>;

    const newTitle = `Bản sao - ${String(source.title)}`;

    const newExamId = db.transaction(() => {
      const info = db
        .prepare(
          `INSERT INTO exams (title, subject_id, description, duration_min, start_at, end_at, shuffle_questions, shuffle_options, max_attempts, allow_review, review_mode, score_mode, pass_score, password_hash, is_public, show_score_after_submit, require_fullscreen, block_copy_context, block_tab_key, max_violations, violation_action, is_published, created_by)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`
        )
        .run(
          newTitle,
          source.subject_id,
          source.description || '',
          source.duration_min,
          source.start_at || '',
          source.end_at || '',
          source.shuffle_questions,
          source.shuffle_options,
          source.max_attempts,
          source.allow_review,
          parseReviewMode(source.review_mode, source.allow_review),
          parseScoreMode(source.score_mode),
          source.pass_score ?? null,
          source.password_hash || '',
          Number(source.is_public ?? 0) === 1 ? 1 : 0,
          source.show_score_after_submit ?? 1,
          source.require_fullscreen ?? 1,
          source.block_copy_context ?? 1,
          source.block_tab_key ?? 1,
          source.max_violations ?? 3,
          source.violation_action ?? 'flag',
          req.user!.id
        );

      const createdId = Number(info.lastInsertRowid);
      const insertEq = db.prepare(
        `INSERT INTO exam_questions
           (exam_id, topic, content, image_url, explanation, difficulty, question_type, answer_config_json, points, order_index)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      const insertOpt = db.prepare(
        'INSERT INTO exam_question_options (exam_question_id, content, is_correct, order_index) VALUES (?, ?, ?, ?)'
      );
      for (const eq of sourceQuestions) {
        const newEqId = Number(
          insertEq.run(
            createdId,
            eq.topic || 'Chung',
            eq.content,
            eq.image_url || '',
            eq.explanation || '',
            eq.difficulty || 'medium',
            normalizeQuestionType(eq.question_type),
            eq.answer_config_json || '{}',
            eq.points,
            eq.order_index
          ).lastInsertRowid
        );
        const opts = sourceOptStmt.all(eq.id) as Array<{ content: string; is_correct: number; order_index: number }>;
        opts.forEach((opt, idx) => {
          insertOpt.run(newEqId, opt.content, opt.is_correct ? 1 : 0, opt.order_index ?? idx);
        });
      }

      const insertEc = db.prepare('INSERT OR IGNORE INTO exam_classes (exam_id, class_id) VALUES (?, ?)');
      for (const ec of sourceClasses) {
        if (req.user!.role === 'admin') {
          insertEc.run(createdId, ec.class_id);
        } else {
          const cls = getClassRecord(ec.class_id);
          if (cls && canManageClass(req.user!, cls)) {
            insertEc.run(createdId, ec.class_id);
          }
        }
      }
      return createdId;
    })();

    const created = db.prepare('SELECT * FROM exams WHERE id = ?').get(newExamId) as Record<string, unknown>;
    res.status(201).json({ exam: sanitizeExamForClient(created) });
  });

  // ---------------- SELF-CONTAINED EXAM QUESTIONS CRUD ----------------
  app.post('/api/exams/:id/questions', requireAuth, requireRole('admin', 'teacher'), (req: AuthenticatedRequest, res: Response) => {
    const examId = Number(req.params.id);
    if (!Number.isInteger(examId) || examId <= 0) {
      res.status(400).json({ error: 'ID đề thi không hợp lệ.' });
      return;
    }
    const exam = db.prepare('SELECT id, subject_id, created_by FROM exams WHERE id = ?').get(examId) as
      | { id: number; subject_id: number; created_by: number }
      | undefined;
    if (!exam) {
      res.status(404).json({ error: 'Không tìm thấy đề thi.' });
      return;
    }
    const perm = getResourcePermission(req.user!, 'exam', examId, exam.created_by);
    if (!canEditResource(perm)) {
      res.status(403).json({ error: 'Bạn không có quyền thêm câu hỏi vào đề thi này.' });
      return;
    }

    const validated = validateAndNormalizeQuestionPayload({
      ...(req.body || {}),
      subject_id: exam.subject_id,
    });
    if (!validated.ok) {
      res.status(400).json({ error: validated.error });
      return;
    }
    const data = validated.data;
    const rawPts = Number(req.body?.points);
    const points = Number.isFinite(rawPts) && rawPts >= 0.01 && rawPts <= 100
      ? Math.round(rawPts * 100) / 100
      : 1.0;

    const maxOrderRow = db
      .prepare('SELECT COALESCE(MAX(order_index), -1) as max_idx FROM exam_questions WHERE exam_id = ?')
      .get(examId) as { max_idx: number };
    const nextOrder = Number(maxOrderRow?.max_idx ?? -1) + 1;

    const newEqId = db.transaction(() => {
      const info = db
        .prepare(
          `INSERT INTO exam_questions
             (exam_id, topic, content, image_url, explanation, difficulty, question_type, answer_config_json, points, order_index)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          examId,
          data.topic,
          data.content,
          data.imageUrl,
          data.explanation,
          data.difficulty,
          data.questionType,
          JSON.stringify(data.answerConfig),
          points,
          nextOrder
        );
      const eqId = Number(info.lastInsertRowid);
      const optInsert = db.prepare(
        'INSERT INTO exam_question_options (exam_question_id, content, is_correct, order_index) VALUES (?, ?, ?, ?)'
      );
      data.options.forEach((opt, idx) => {
        optInsert.run(eqId, opt.content, opt.is_correct ? 1 : 0, idx);
      });
      return eqId;
    })();

    const createdRow = db
      .prepare(
        `SELECT eq.id, eq.exam_id, e.subject_id, s.name as subject_name,
                eq.topic, eq.content, eq.image_url, eq.explanation, eq.difficulty,
                eq.question_type, eq.answer_config_json, eq.points, eq.order_index, eq.created_at
         FROM exam_questions eq
         JOIN exams e ON e.id = eq.exam_id
         JOIN subjects s ON s.id = e.subject_id
         WHERE eq.id = ?`
      )
      .get(newEqId) as Record<string, unknown>;
    const createdOptions = db
      .prepare(
        'SELECT id, exam_question_id as question_id, content, is_correct FROM exam_question_options WHERE exam_question_id = ? ORDER BY order_index ASC, id ASC'
      )
      .all(newEqId);
    const { answer_config_json: _ignored, ...restCreated } = createdRow;
    res.status(201).json({
      question: {
        ...restCreated,
        question_type: data.questionType,
        answer_config: data.answerConfig,
        options: createdOptions,
      },
    });
  });

  app.put('/api/exams/:id/questions/:qId', requireAuth, requireRole('admin', 'teacher'), (req: AuthenticatedRequest, res: Response) => {
    const examId = Number(req.params.id);
    const qId = Number(req.params.qId);
    if (!Number.isInteger(examId) || examId <= 0 || !Number.isInteger(qId) || qId <= 0) {
      res.status(400).json({ error: 'ID đề thi hoặc câu hỏi không hợp lệ.' });
      return;
    }
    const exam = db.prepare('SELECT id, subject_id, created_by FROM exams WHERE id = ?').get(examId) as
      | { id: number; subject_id: number; created_by: number }
      | undefined;
    if (!exam) {
      res.status(404).json({ error: 'Không tìm thấy đề thi.' });
      return;
    }
    const perm = getResourcePermission(req.user!, 'exam', examId, exam.created_by);
    if (!canEditResource(perm)) {
      res.status(403).json({ error: 'Bạn không có quyền sửa câu hỏi trong đề thi này.' });
      return;
    }

    const existingEq = db
      .prepare('SELECT id, points FROM exam_questions WHERE id = ? AND exam_id = ?')
      .get(qId, examId) as { id: number; points: number } | undefined;
    if (!existingEq) {
      res.status(404).json({ error: 'Không tìm thấy câu hỏi trong đề thi.' });
      return;
    }

    const validated = validateAndNormalizeQuestionPayload({
      ...(req.body || {}),
      subject_id: exam.subject_id,
    });
    if (!validated.ok) {
      res.status(400).json({ error: validated.error });
      return;
    }
    const data = validated.data;
    const rawPts = Number(req.body?.points);
    const points =
      req.body?.points !== undefined && Number.isFinite(rawPts) && rawPts >= 0.01 && rawPts <= 100
        ? Math.round(rawPts * 100) / 100
        : Number(existingEq.points || 1);

    db.transaction(() => {
      db.prepare(
        `UPDATE exam_questions
         SET topic = ?, content = ?, image_url = ?, explanation = ?, difficulty = ?,
             question_type = ?, answer_config_json = ?, points = ?
         WHERE id = ? AND exam_id = ?`
      ).run(
        data.topic,
        data.content,
        data.imageUrl,
        data.explanation,
        data.difficulty,
        data.questionType,
        JSON.stringify(data.answerConfig),
        points,
        qId,
        examId
      );

      db.prepare('DELETE FROM exam_question_options WHERE exam_question_id = ?').run(qId);
      const optInsert = db.prepare(
        'INSERT INTO exam_question_options (exam_question_id, content, is_correct, order_index) VALUES (?, ?, ?, ?)'
      );
      data.options.forEach((opt, idx) => {
        optInsert.run(qId, opt.content, opt.is_correct ? 1 : 0, idx);
      });
    })();

    const updatedRow = db
      .prepare(
        `SELECT eq.id, eq.exam_id, e.subject_id, s.name as subject_name,
                eq.topic, eq.content, eq.image_url, eq.explanation, eq.difficulty,
                eq.question_type, eq.answer_config_json, eq.points, eq.order_index, eq.created_at
         FROM exam_questions eq
         JOIN exams e ON e.id = eq.exam_id
         JOIN subjects s ON s.id = e.subject_id
         WHERE eq.id = ?`
      )
      .get(qId) as Record<string, unknown>;
    const updatedOptions = db
      .prepare(
        'SELECT id, exam_question_id as question_id, content, is_correct FROM exam_question_options WHERE exam_question_id = ? ORDER BY order_index ASC, id ASC'
      )
      .all(qId);
    const { answer_config_json: _ignored, ...restUpdated } = updatedRow;
    res.json({
      question: {
        ...restUpdated,
        question_type: data.questionType,
        answer_config: data.answerConfig,
        options: updatedOptions,
      },
    });
  });

  app.delete('/api/exams/:id/questions/:qId', requireAuth, requireRole('admin', 'teacher'), (req: AuthenticatedRequest, res: Response) => {
    const examId = Number(req.params.id);
    const qId = Number(req.params.qId);
    if (!Number.isInteger(examId) || examId <= 0 || !Number.isInteger(qId) || qId <= 0) {
      res.status(400).json({ error: 'ID đề thi hoặc câu hỏi không hợp lệ.' });
      return;
    }
    const exam = db.prepare('SELECT id, is_published, created_by FROM exams WHERE id = ?').get(examId) as
      | { id: number; is_published: number; created_by: number }
      | undefined;
    if (!exam) {
      res.status(404).json({ error: 'Không tìm thấy đề thi.' });
      return;
    }
    const perm = getResourcePermission(req.user!, 'exam', examId, exam.created_by);
    if (!canEditResource(perm)) {
      res.status(403).json({ error: 'Bạn không có quyền xóa câu hỏi trong đề thi này.' });
      return;
    }

    const existingEq = db
      .prepare('SELECT id FROM exam_questions WHERE id = ? AND exam_id = ?')
      .get(qId, examId) as { id: number } | undefined;
    if (!existingEq) {
      res.status(404).json({ error: 'Không tìm thấy câu hỏi trong đề thi.' });
      return;
    }

    const totalRow = db.prepare('SELECT COUNT(*) as cnt FROM exam_questions WHERE exam_id = ?').get(examId) as { cnt: number };
    if (Number(exam.is_published) === 1 && Number(totalRow?.cnt || 0) <= 1) {
      res.status(400).json({ error: 'Không thể xóa câu hỏi cuối cùng của đề thi đã xuất bản.' });
      return;
    }

    db.transaction(() => {
      db.prepare('DELETE FROM exam_questions WHERE id = ? AND exam_id = ?').run(qId, examId);
      const remaining = db
        .prepare('SELECT id FROM exam_questions WHERE exam_id = ? ORDER BY order_index ASC, id ASC')
        .all(examId) as Array<{ id: number }>;
      const updateOrder = db.prepare('UPDATE exam_questions SET order_index = ? WHERE id = ?');
      remaining.forEach((row, idx) => {
        updateOrder.run(idx, row.id);
      });
    })();

    res.json({ ok: true });
  });

  app.delete('/api/exams/:id', requireAuth, requireRole('admin', 'teacher'), (req: AuthenticatedRequest, res: Response) => {
    const examId = Number(req.params.id);
    if (!Number.isInteger(examId)) {
      res.status(400).json({ error: 'ID đề thi không hợp lệ.' });
      return;
    }
    const existing = db.prepare('SELECT id, created_by FROM exams WHERE id = ?').get(examId) as
      | { id: number; created_by: number }
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Không tìm thấy đề thi.' });
      return;
    }
    const perm = getResourcePermission(req.user!, 'exam', examId, existing.created_by);
    if (!canOwnOrAdminResource(perm)) {
      res.status(403).json({ error: 'Chỉ chủ sở hữu hoặc quản trị viên mới có quyền xóa đề thi này.' });
      return;
    }

    db.transaction(() => {
      db.prepare('DELETE FROM exams WHERE id = ?').run(examId);
      cleanupResourceShares('exam', examId);
    })();
    cleanupExamNotifications({ examId });
    res.json({ ok: true });
  });

  app.post('/api/exams/bulk-delete', requireAuth, requireRole('admin', 'teacher'), (req: AuthenticatedRequest, res: Response) => {
    const rawIds: unknown[] = Array.isArray(req.body?.ids) ? req.body.ids : [];
    const ids: number[] = Array.from(
      new Set<number>(rawIds.map((v: unknown) => Number(v)).filter((n: number) => Number.isInteger(n) && n > 0))
    ).slice(0, 500);

    if (ids.length === 0) {
      res.status(400).json({ error: 'Vui lòng chọn ít nhất 1 đề thi để xóa.' });
      return;
    }

    const selectOwner = db.prepare('SELECT id, created_by FROM exams WHERE id = ?');
    if (req.user!.role !== 'admin') {
      for (const id of ids) {
        const row = selectOwner.get(id) as { id: number; created_by: number } | undefined;
        if (row && row.created_by !== req.user!.id) {
          res.status(403).json({ error: `Bạn không có quyền xóa đề thi #${id} thuộc giáo viên khác.` });
          return;
        }
      }
    }

    const delStmt = db.prepare('DELETE FROM exams WHERE id = ?');
    const deletedIds: number[] = [];
    const deletedCount = db.transaction(() => {
      let count = 0;
      for (const id of ids) {
        const changes = delStmt.run(id).changes;
        if (changes > 0) {
          cleanupResourceShares('exam', id);
          deletedIds.push(id);
          count += changes;
        }
      }
      return count;
    })();

    for (const deletedId of deletedIds) {
      cleanupExamNotifications({ examId: deletedId });
    }

    res.json({ ok: true, deletedCount });
  });

  // ---------------- TEACHER RESULTS, ANALYTICS, CSV EXPORT, BEHAVIOR LOGS ----------------
  app.get('/api/exams/:id/results', requireAuth, requireRole('admin', 'teacher'), (req: AuthenticatedRequest, res: Response) => {
    const examId = Number(req.params.id);
    const rawClassId = req.query.class_id ? Number(req.query.class_id) : null;
    const classIdFilter = rawClassId && Number.isInteger(rawClassId) && rawClassId > 0 ? rawClassId : null;

    const exam = db
      .prepare('SELECT e.*, s.name as subject_name FROM exams e JOIN subjects s ON s.id = e.subject_id WHERE e.id = ?')
      .get(examId) as Record<string, unknown> | undefined;

    if (!exam) {
      res.status(404).json({ error: 'Không tìm thấy đề thi.' });
      return;
    }
    const perm = getResourcePermission(req.user!, 'exam', examId, Number(exam.created_by));
    if (!canViewResource(perm)) {
      res.status(403).json({ error: 'Bạn không có quyền xem kết quả đề thi của giáo viên khác.' });
      return;
    }
    if (classIdFilter && req.user!.role === 'teacher') {
      const cls = getClassRecord(classIdFilter);
      if (!cls || !canAccessClass(req.user!, cls)) {
        res.status(403).json({ error: 'Bạn không có quyền lọc kết quả theo lớp học này.' });
        return;
      }
    }

    // Finalize any expired in-progress attempts before computing stats
    const activeAttempts = db
      .prepare("SELECT id, deadline_at FROM attempts WHERE exam_id = ? AND status = 'in_progress'")
      .all(examId) as Array<{ id: number; deadline_at: string }>;

    const nowMs = Date.now();
    for (const a of activeAttempts) {
      if (nowMs > new Date(a.deadline_at).getTime()) {
        finalizeAttempt(a.id, 'expired');
      }
    }

    const classes = (
      req.user!.role === 'admin'
        ? db.prepare('SELECT id, name, code FROM classes ORDER BY name ASC').all()
        : db
            .prepare(
              `SELECT id, name, code FROM classes c
               WHERE c.teacher_id = ?
                  OR EXISTS (SELECT 1 FROM resource_shares rs WHERE rs.resource_type = 'class' AND rs.resource_id = c.id AND rs.target_user_id = ?)
               ORDER BY name ASC`
            )
            .all(req.user!.id, req.user!.id)
    ) as Array<{ id: number; name: string; code: string }>;

    const classFilterSql = classIdFilter
      ? "AND EXISTS (SELECT 1 FROM class_members cmf WHERE cmf.class_id = ? AND cmf.user_id = a.user_id AND cmf.status = 'approved')"
      : '';
    const attemptParams: Array<number> = classIdFilter ? [examId, classIdFilter] : [examId];

    const attemptsRaw = db
      .prepare(
        `SELECT a.id, a.user_id, a.started_at, a.deadline_at, a.submitted_at, a.score, a.raw_score, a.max_score, a.status,
                COALESCE(a.penalty_points, 0) as penalty_points,
                a.final_score_10,
                COALESCE(a.penalty_waived, 0) as penalty_waived,
                COALESCE(a.admin_adjusted, 0) as admin_adjusted,
                COALESCE(a.penalty_rule_applied, 0) as penalty_rule_applied,
                COALESCE(a.violation_count, 0) as violation_count,
                COALESCE(a.is_flagged, 0) as is_flagged,
                a.question_snapshots_json,
                u.username, u.full_name,
                (SELECT GROUP_CONCAT(c.code, ', ')
                 FROM class_members cm
                 JOIN classes c ON c.id = cm.class_id
                 WHERE cm.user_id = a.user_id AND cm.status = 'approved') as class_names,
                (SELECT COUNT(*) FROM behavior_logs bl WHERE bl.attempt_id = a.id AND bl.event_type IN (${VIOLATION_SQL_LIST})) as focus_warnings,
                (SELECT COUNT(*) FROM behavior_logs bl WHERE bl.attempt_id = a.id AND bl.event_type = 'fullscreen_exit') as fullscreen_exit_count,
                (SELECT COUNT(*) FROM behavior_logs bl WHERE bl.attempt_id = a.id AND bl.event_type = 'tab_switch') as tab_switch_count,
                (SELECT COUNT(*) FROM behavior_logs bl WHERE bl.attempt_id = a.id AND bl.event_type = 'window_blur') as window_blur_count,
                (SELECT COUNT(*) FROM behavior_logs bl WHERE bl.attempt_id = a.id AND bl.event_type = 'copy_attempt') as copy_attempt_count,
                (SELECT COUNT(*) FROM behavior_logs bl WHERE bl.attempt_id = a.id AND bl.event_type = 'paste_attempt') as paste_attempt_count,
                (SELECT COUNT(*) FROM behavior_logs bl WHERE bl.attempt_id = a.id AND bl.event_type = 'context_menu') as context_menu_count,
                (SELECT COUNT(*) FROM behavior_logs bl WHERE bl.attempt_id = a.id AND bl.event_type = 'offline') as offline_events
         FROM attempts a
         JOIN users u ON u.id = a.user_id
         WHERE a.exam_id = ? ${classFilterSql}
         ORDER BY a.id DESC`
      )
      .all(...attemptParams) as Array<Record<string, unknown>>;

    const attempts = attemptsRaw.map((a): Record<string, unknown> => {
      const maxS = Number(a.max_score || 0);
      const rawS = a.raw_score !== null && a.raw_score !== undefined ? Number(a.raw_score) : a.score !== null ? Number(a.score) : null;
      const original10 = rawS !== null && maxS > 0 ? Math.round(((rawS / maxS) * 10) * 100) / 100 : null;
      const final10 =
        a.final_score_10 !== null && a.final_score_10 !== undefined
          ? Number(a.final_score_10)
          : a.score !== null && maxS > 0
            ? Math.round(((Number(a.score) / maxS) * 10) * 100) / 100
            : null;
      return {
        ...a,
        raw_score: rawS,
        original_score_10: original10,
        final_score_10: final10,
      };
    });

    const completed = attempts.filter((a) => a.status !== 'in_progress');
    const scores = completed.map((a) =>
      a.final_score_10 !== null && a.final_score_10 !== undefined
        ? Number(a.final_score_10)
        : Number(a.max_score) > 0
          ? (Number(a.score) / Number(a.max_score)) * 10
          : 0
    );

    const avg10 = scores.length > 0 ? Math.round((scores.reduce((s, v) => s + v, 0) / scores.length) * 100) / 100 : 0;
    const max10 = scores.length > 0 ? Math.round(Math.max(...scores) * 100) / 100 : 0;
    const min10 = scores.length > 0 ? Math.round(Math.min(...scores) * 100) / 100 : 0;
    const passThreshold = exam.pass_score !== null && exam.pass_score !== undefined ? Number(exam.pass_score) : 5;
    const passCount = scores.filter((s) => s >= passThreshold).length;
    const passRate = scores.length > 0 ? Math.round((passCount / scores.length) * 100) : 0;

    const distribution = [
      { label: '0 - 2', count: scores.filter((s) => s < 2).length },
      { label: '2 - 4', count: scores.filter((s) => s >= 2 && s < 4).length },
      { label: '4 - 5', count: scores.filter((s) => s >= 4 && s < 5).length },
      { label: '5 - 7', count: scores.filter((s) => s >= 5 && s < 7).length },
      { label: '7 - 8.5', count: scores.filter((s) => s >= 7 && s < 8.5).length },
      { label: '8.5 - 10', count: scores.filter((s) => s >= 8.5).length },
    ];

    // Snapshot-aware item analysis across completed attempts in the selected scope
    const eqMetaRows = db
      .prepare(
        `SELECT id as question_id, content, topic, question_type, answer_config_json, points
         FROM exam_questions
         WHERE exam_id = ?`
      )
      .all(examId) as Array<{
      question_id: number;
      content: string;
      topic: string;
      question_type?: string;
      answer_config_json?: string;
      points: number;
    }>;

    const itemStatsMap = new Map<
      number,
      {
        question_id: number;
        content: string;
        topic: string;
        question_type: QuestionType;
        points: number;
        total_completed_attempts: number;
        graded_attempts: number;
        correct_count: number;
      }
    >();
    for (const eq of eqMetaRows) {
      itemStatsMap.set(eq.question_id, {
        question_id: eq.question_id,
        content: eq.content,
        topic: eq.topic,
        question_type: normalizeQuestionType(eq.question_type),
        points: eq.points,
        total_completed_attempts: 0,
        graded_attempts: 0,
        correct_count: 0,
      });
    }

    const ansByAttemptStmt = db.prepare(
      'SELECT question_id, option_id, selected_option_ids_json, answer_text, manual_score FROM attempt_answers WHERE attempt_id = ?'
    );
    const liveOptsStmt = db.prepare(
      'SELECT id, content, is_correct FROM exam_question_options WHERE exam_question_id = ? ORDER BY order_index ASC, id ASC'
    );

    for (const att of completed) {
      const attId = Number(att.id);
      const ansRows = ansByAttemptStmt.all(attId) as StoredAnswerRow[];
      const ansMap = new Map<number, StoredAnswerRow>(ansRows.map((r) => [r.question_id, r]));
      const snapshots = parseSnapshotQuestions(att.question_snapshots_json);

      if (snapshots.length > 0) {
        for (const snap of snapshots) {
          const qType = normalizeQuestionType(snap.question_type);
          let entry = itemStatsMap.get(snap.questionId);
          if (!entry) {
            entry = {
              question_id: snap.questionId,
              content: snap.content,
              topic: snap.topic,
              question_type: qType,
              points: snap.points,
              total_completed_attempts: 0,
              graded_attempts: 0,
              correct_count: 0,
            };
            itemStatsMap.set(snap.questionId, entry);
          }
          entry.total_completed_attempts++;
          const evalRes = evaluateQuestionAnswer(
            qType,
            snap.options,
            parseAnswerConfig(snap.answer_config),
            snap.points,
            ansMap.get(snap.questionId)
          );
          if (evalRes.isCorrect !== null) {
            entry.graded_attempts++;
            if (evalRes.isCorrect) entry.correct_count++;
          }
        }
      } else {
        for (const eq of eqMetaRows) {
          const entry = itemStatsMap.get(eq.question_id)!;
          entry.total_completed_attempts++;
          const opts = liveOptsStmt.all(eq.question_id) as SnapshotOptionItem[];
          const evalRes = evaluateQuestionAnswer(
            normalizeQuestionType(eq.question_type),
            opts,
            parseAnswerConfig(eq.answer_config_json),
            eq.points,
            ansMap.get(eq.question_id)
          );
          if (evalRes.isCorrect !== null) {
            entry.graded_attempts++;
            if (evalRes.isCorrect) entry.correct_count++;
          }
        }
      }
    }

    const itemAnalysis = Array.from(itemStatsMap.values()).sort((a, b) => {
      const ra = a.correct_count / Math.max(1, a.total_completed_attempts);
      const rb = b.correct_count / Math.max(1, b.total_completed_attempts);
      return ra - rb;
    });

    const behaviorSql = classIdFilter
      ? `SELECT bl.*, u.username, u.full_name
         FROM behavior_logs bl
         JOIN users u ON u.id = bl.user_id
         WHERE bl.exam_id = ?
           AND EXISTS (SELECT 1 FROM class_members cmf WHERE cmf.class_id = ? AND cmf.user_id = bl.user_id AND cmf.status = 'approved')
         ORDER BY bl.id DESC
         LIMIT 500`
      : `SELECT bl.*, u.username, u.full_name
         FROM behavior_logs bl
         JOIN users u ON u.id = bl.user_id
         WHERE bl.exam_id = ?
         ORDER BY bl.id DESC
         LIMIT 500`;
    const behaviorLogs = db.prepare(behaviorSql).all(...attemptParams);

    const safeAttempts = attempts.map(({ question_snapshots_json: _ignored, ...rest }) => rest);

    const auditLogs = db
      .prepare(
        `SELECT al.*, ad.full_name as admin_name, ad.username as admin_username
         FROM attempt_audit_logs al
         JOIN users ad ON ad.id = al.admin_id
         WHERE al.exam_id = ?
         ORDER BY al.id DESC
         LIMIT 300`
      )
      .all(examId);

    const reportClassFilterSql = classIdFilter
      ? "AND EXISTS (SELECT 1 FROM class_members cmf WHERE cmf.class_id = ? AND cmf.user_id = r.student_id AND cmf.status = 'approved')"
      : '';
    const questionReports = db
      .prepare(
        `SELECT r.id, r.attempt_id, r.exam_id, r.question_id, r.student_id, r.issue_type, r.note,
                r.status, r.teacher_note, r.resolved_by, r.resolved_at, r.created_at,
                u.full_name as student_name, u.username as student_username,
                COALESCE(q.content, '') as question_content, COALESCE(q.topic, '') as question_topic,
                COALESCE(ru.full_name, '') as resolved_by_name
         FROM question_issue_reports r
         JOIN users u ON u.id = r.student_id
         LEFT JOIN exam_questions q ON q.id = r.question_id AND q.exam_id = r.exam_id
         LEFT JOIN users ru ON ru.id = r.resolved_by
         WHERE r.exam_id = ? ${reportClassFilterSql}
         ORDER BY CASE WHEN r.status = 'pending' THEN 0 WHEN r.status = 'reviewing' THEN 1 ELSE 2 END, r.id DESC
         LIMIT 300`
      )
      .all(...attemptParams);

    const regradeClassFilterSql = classIdFilter
      ? "AND EXISTS (SELECT 1 FROM class_members cmf WHERE cmf.class_id = ? AND cmf.user_id = rr.student_id AND cmf.status = 'approved')"
      : '';
    const regradeRequests = db
      .prepare(
        `SELECT rr.id, rr.attempt_id, rr.exam_id, rr.student_id, rr.note,
                rr.status, rr.teacher_note, rr.resolved_by, rr.resolved_at, rr.created_at,
                u.full_name as student_name, u.username as student_username,
                a.final_score_10 as attempt_score_10, a.score as attempt_score, a.max_score as attempt_max_score, a.status as attempt_status,
                COALESCE(ru.full_name, '') as resolved_by_name
         FROM regrade_requests rr
         JOIN users u ON u.id = rr.student_id
         JOIN attempts a ON a.id = rr.attempt_id
         LEFT JOIN users ru ON ru.id = rr.resolved_by
         WHERE rr.exam_id = ? ${regradeClassFilterSql}
         ORDER BY CASE WHEN rr.status = 'pending' THEN 0 WHEN rr.status = 'reviewing' THEN 1 ELSE 2 END, rr.id DESC
         LIMIT 300`
      )
      .all(...attemptParams);

    res.json({
      exam: sanitizeExamForClient(exam),
      classes,
      selected_class_id: classIdFilter,
      proctoringConfig: getProctoringPenaltyConfig(),
      summary: {
        total_attempts: safeAttempts.length,
        completed_count: completed.length,
        in_progress_count: safeAttempts.length - completed.length,
        avg_score_10: avg10,
        max_score_10: max10,
        min_score_10: min10,
        pass_rate: passRate,
        pass_threshold: passThreshold,
      },
      distribution,
      attempts: safeAttempts,
      itemAnalysis,
      behaviorLogs,
      auditLogs,
      questionReports,
      regradeRequests,
    });
  });

  app.get('/api/exams/:id/export-csv', requireAuth, requireRole('admin', 'teacher'), (req: AuthenticatedRequest, res: Response) => {
    const examId = Number(req.params.id);
    const rawClassId = req.query.class_id ? Number(req.query.class_id) : null;
    const classIdFilter = rawClassId && Number.isInteger(rawClassId) && rawClassId > 0 ? rawClassId : null;

    const exam = db.prepare('SELECT id, title, created_by FROM exams WHERE id = ?').get(examId) as
      | { id: number; title: string; created_by: number }
      | undefined;
    if (!exam) {
      res.status(404).json({ error: 'Không tìm thấy đề thi.' });
      return;
    }
    const perm = getResourcePermission(req.user!, 'exam', examId, exam.created_by);
    if (!canViewResource(perm)) {
      res.status(403).json({ error: 'Bạn không có quyền xuất bảng điểm đề thi của giáo viên khác.' });
      return;
    }
    if (classIdFilter && req.user!.role === 'teacher') {
      const cls = getClassRecord(classIdFilter);
      if (!cls || !canAccessClass(req.user!, cls)) {
        res.status(403).json({ error: 'Bạn không có quyền xuất bảng điểm theo lớp học này.' });
        return;
      }
    }

    const classFilterSql = classIdFilter
      ? "AND EXISTS (SELECT 1 FROM class_members cmf WHERE cmf.class_id = ? AND cmf.user_id = a.user_id AND cmf.status = 'approved')"
      : '';
    const params: Array<number> = classIdFilter ? [examId, classIdFilter] : [examId];

    const rows = db
      .prepare(
        `SELECT u.username, u.full_name, a.status, a.score, a.raw_score, a.max_score,
                COALESCE(a.penalty_points, 0) as penalty_points, a.final_score_10,
                COALESCE(a.penalty_waived, 0) as penalty_waived, COALESCE(a.admin_adjusted, 0) as admin_adjusted,
                a.started_at, a.submitted_at,
                COALESCE(a.violation_count, 0) as violation_count,
                COALESCE(a.is_flagged, 0) as is_flagged,
                (SELECT GROUP_CONCAT(c.code, ', ')
                 FROM class_members cm
                 JOIN classes c ON c.id = cm.class_id
                 WHERE cm.user_id = a.user_id AND cm.status = 'approved') as class_names,
                (SELECT COUNT(*) FROM behavior_logs bl WHERE bl.attempt_id = a.id AND bl.event_type IN (${VIOLATION_SQL_LIST})) as focus_warnings,
                (SELECT COUNT(*) FROM behavior_logs bl WHERE bl.attempt_id = a.id AND bl.event_type = 'fullscreen_exit') as fullscreen_exit_count,
                (SELECT COUNT(*) FROM behavior_logs bl WHERE bl.attempt_id = a.id AND bl.event_type = 'tab_switch') as tab_switch_count,
                (SELECT COUNT(*) FROM behavior_logs bl WHERE bl.attempt_id = a.id AND bl.event_type = 'window_blur') as window_blur_count,
                (SELECT COUNT(*) FROM behavior_logs bl WHERE bl.attempt_id = a.id AND bl.event_type = 'copy_attempt') as copy_attempt_count,
                (SELECT COUNT(*) FROM behavior_logs bl WHERE bl.attempt_id = a.id AND bl.event_type = 'paste_attempt') as paste_attempt_count,
                (SELECT COUNT(*) FROM behavior_logs bl WHERE bl.attempt_id = a.id AND bl.event_type = 'context_menu') as context_menu_count
         FROM attempts a
         JOIN users u ON u.id = a.user_id
         WHERE a.exam_id = ? ${classFilterSql}
         ORDER BY a.id DESC`
      )
      .all(...params) as Array<{
        username: string;
        full_name: string;
        class_names: string | null;
        status: string;
        score: number | null;
        raw_score: number | null;
        max_score: number;
        penalty_points: number;
        final_score_10: number | null;
        penalty_waived: number;
        admin_adjusted: number;
        started_at: string;
        submitted_at: string | null;
        violation_count: number;
        is_flagged: number;
        focus_warnings: number;
        fullscreen_exit_count: number;
        tab_switch_count: number;
        window_blur_count: number;
        copy_attempt_count: number;
        paste_attempt_count: number;
        context_menu_count: number;
      }>;

    const header = [
      'STT',
      'Ten dang nhap',
      'Ho va ten',
      'Lop',
      'Trang thai',
      'Diem lam bai (he 10)',
      'Diem bi tru',
      'Huy tru diem',
      'Diem cuoi cung (he 10)',
      'Diem tho quy doi',
      'Thang diem',
      'Tong vi pham',
      'Thoat toan man hinh',
      'Chuyen tab',
      'Mat tieu diem',
      'Sao chep',
      'Dan noi dung',
      'Chuot phai',
      'Danh dau nghi van',
      'Admin dieu chinh',
      'Bat dau',
      'Nop bai',
    ];
    const lines = [header.map(csvSafeCell).join(',')];

    rows.forEach((r, idx) => {
      const rawVal = r.raw_score !== null && r.raw_score !== undefined ? r.raw_score : r.score;
      const orig10 = rawVal !== null && r.max_score > 0 ? ((rawVal / r.max_score) * 10).toFixed(2) : '';
      const final10 =
        r.final_score_10 !== null && r.final_score_10 !== undefined
          ? Number(r.final_score_10).toFixed(2)
          : r.score !== null && r.max_score > 0
            ? ((r.score / r.max_score) * 10).toFixed(2)
            : '';
      const totalViolations = Math.max(Number(r.violation_count || 0), Number(r.focus_warnings || 0));
      lines.push(
        [
          idx + 1,
          r.username,
          r.full_name,
          r.class_names || '',
          r.status,
          orig10,
          r.penalty_waived ? 0 : r.penalty_points,
          r.penalty_waived ? 'Co' : 'Khong',
          final10,
          r.score ?? '',
          r.max_score,
          totalViolations,
          r.fullscreen_exit_count,
          r.tab_switch_count,
          r.window_blur_count,
          r.copy_attempt_count,
          r.paste_attempt_count,
          r.context_menu_count,
          r.is_flagged ? 'Co' : 'Khong',
          r.admin_adjusted ? 'Co' : 'Khong',
          r.started_at,
          r.submitted_at ?? '',
        ]
          .map(csvSafeCell)
          .join(',')
      );
    });

    const csvBody = '\uFEFF' + lines.join('\r\n');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="bang-diem-de-${examId}.csv"`);
    res.send(csvBody);
  });

  app.get('/api/exams/:id/export-xlsx', requireAuth, requireRole('admin', 'teacher'), async (req: AuthenticatedRequest, res: Response) => {
    const examId = Number(req.params.id);
    if (!Number.isInteger(examId) || examId <= 0) {
      res.status(400).json({ error: 'ID đề thi không hợp lệ.' });
      return;
    }

    const rawClassParam = req.query.classId ?? req.query.class_id;
    let classIdFilter: number | null = null;
    if (rawClassParam !== undefined && rawClassParam !== null && String(rawClassParam).trim() !== '') {
      const parsedClassId = Number(rawClassParam);
      if (!Number.isInteger(parsedClassId) || parsedClassId <= 0) {
        res.status(400).json({ error: 'ID lớp học không hợp lệ.' });
        return;
      }
      classIdFilter = parsedClassId;
    }

    const exam = db
      .prepare('SELECT id, title, max_attempts, score_mode, created_by FROM exams WHERE id = ?')
      .get(examId) as
      | { id: number; title: string; max_attempts: number; score_mode?: string; created_by: number }
      | undefined;
    if (!exam) {
      res.status(404).json({ error: 'Không tìm thấy đề thi.' });
      return;
    }

    // Only the exam owner or an admin may export the official Excel gradebook
    if (req.user!.role !== 'admin' && Number(exam.created_by) !== req.user!.id) {
      res.status(403).json({ error: 'Chỉ giáo viên sở hữu đề thi hoặc quản trị viên mới được xuất bảng điểm Excel.' });
      return;
    }

    let filteredClassName = '';
    let effectiveMaxAttempts = Number(exam.max_attempts || 1);
    if (classIdFilter !== null) {
      const cls = getClassRecord(classIdFilter);
      if (!cls) {
        res.status(404).json({ error: 'Không tìm thấy lớp học được chọn.' });
        return;
      }
      if (req.user!.role === 'teacher' && !canAccessClass(req.user!, cls)) {
        res.status(403).json({ error: 'Bạn không có quyền xuất bảng điểm theo lớp học này.' });
        return;
      }
      filteredClassName = String(cls.name || '').trim();
      const ecOverride = db
        .prepare('SELECT max_attempts_override FROM exam_classes WHERE exam_id = ? AND class_id = ?')
        .get(examId, classIdFilter) as { max_attempts_override: number | null } | undefined;
      if (ecOverride?.max_attempts_override !== null && ecOverride?.max_attempts_override !== undefined) {
        effectiveMaxAttempts = Math.max(1, Number(ecOverride.max_attempts_override));
      }
    }

    // Finalize any expired in-progress attempts before exporting
    const activeAttempts = db
      .prepare("SELECT id, deadline_at FROM attempts WHERE exam_id = ? AND status = 'in_progress'")
      .all(examId) as Array<{ id: number; deadline_at: string }>;
    const nowMs = Date.now();
    for (const a of activeAttempts) {
      if (nowMs > new Date(a.deadline_at).getTime()) {
        finalizeAttempt(a.id, 'expired');
      }
    }

    const eqRows = db
      .prepare(
        `SELECT id as question_id, points, question_type, answer_config_json
         FROM exam_questions
         WHERE exam_id = ?
         ORDER BY order_index ASC, id ASC`
      )
      .all(examId) as Array<{
      question_id: number;
      points: number;
      question_type?: string;
      answer_config_json?: string;
    }>;

    const canonicalOptStmt = db.prepare(
      'SELECT id, content, is_correct FROM exam_question_options WHERE exam_question_id = ? ORDER BY order_index ASC, id ASC'
    );
    const canonicalQuestions: ExportCanonicalQuestion[] = eqRows.map((eq) => ({
      questionId: eq.question_id,
      points: Number(eq.points || 0),
      questionType: normalizeQuestionType(eq.question_type),
      answerConfig: parseAnswerConfig(eq.answer_config_json) as Record<string, unknown>,
      options: canonicalOptStmt.all(eq.question_id) as ExportCanonicalOption[],
    }));

    const classFilterSql = classIdFilter
      ? "AND EXISTS (SELECT 1 FROM class_members cmf WHERE cmf.class_id = ? AND cmf.user_id = a.user_id AND cmf.status = 'approved')"
      : '';
    const attemptParams: Array<number> = classIdFilter ? [examId, classIdFilter] : [examId];

    const attemptRows = db
      .prepare(
        `SELECT a.id, a.user_id, a.started_at, a.submitted_at, a.score, a.raw_score, a.max_score,
                a.final_score_10, COALESCE(a.admin_adjusted, 0) as admin_adjusted,
                COALESCE(a.violation_count, 0) as violation_count,
                a.question_snapshots_json,
                u.full_name, COALESCE(u.unit, '') as unit,
                (SELECT GROUP_CONCAT(c.name, ', ')
                 FROM class_members cm
                 JOIN classes c ON c.id = cm.class_id
                 WHERE cm.user_id = a.user_id AND cm.status = 'approved') as class_names,
                (SELECT COUNT(*) FROM behavior_logs bl WHERE bl.attempt_id = a.id AND bl.event_type IN (${VIOLATION_SQL_LIST})) as focus_warnings
         FROM attempts a
         JOIN users u ON u.id = a.user_id
         WHERE a.exam_id = ? AND a.status != 'in_progress' ${classFilterSql}
         ORDER BY a.id ASC`
      )
      .all(...attemptParams) as Array<{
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
      question_snapshots_json: string;
      full_name: string;
      unit: string;
      class_names: string | null;
      focus_warnings: number;
    }>;

    const ansByAttemptStmt = db.prepare(
      'SELECT question_id, option_id, selected_option_ids_json, answer_text, manual_score FROM attempt_answers WHERE attempt_id = ?'
    );

    const completedAttempts: ExportAttemptRecord[] = attemptRows.map((row) => {
      const memberClassNames = classIdFilter
        ? filteredClassName || String(row.class_names || '').trim()
        : String(row.class_names || '').trim();
      const snapshots = parseSnapshotQuestions(row.question_snapshots_json).map((s) => ({
        questionId: s.questionId,
        question_type: normalizeQuestionType(s.question_type),
        answer_config: (s.answer_config || {}) as Record<string, unknown>,
        points: Number(s.points || 0),
        options: s.options,
      }));
      const answers = ansByAttemptStmt.all(row.id) as ExportStoredAnswer[];

      return {
        id: row.id,
        user_id: row.user_id,
        started_at: row.started_at,
        submitted_at: row.submitted_at,
        score: row.score,
        raw_score: row.raw_score,
        max_score: row.max_score,
        final_score_10: row.final_score_10,
        admin_adjusted: row.admin_adjusted,
        violation_count: row.violation_count,
        focus_warnings: row.focus_warnings,
        full_name: row.full_name,
        unit: row.unit,
        class_names: memberClassNames,
        is_class_member: classIdFilter !== null ? true : memberClassNames.length > 0,
        snapshots,
        answers,
      };
    });

    try {
      const workbook = await buildExamResultsWorkbook({
        examTitle: String(exam.title || `Đề thi #${examId}`).trim(),
        maxAttempts: effectiveMaxAttempts,
        scoreMode: parseScoreMode(exam.score_mode),
        questions: canonicalQuestions,
        completedAttempts,
        evaluateAnswer: (qType, opts, cfg, pts, ansRow) =>
          evaluateQuestionAnswer(
            normalizeQuestionType(qType),
            opts as ExportSnapshotOption[],
            parseAnswerConfig(cfg),
            pts,
            ansRow as StoredAnswerRow | undefined
          ),
      });

      const buffer = await workbook.xlsx.writeBuffer();
      const safeTitle =
        String(exam.title || `De_thi_${examId}`)
          .replace(/[\\/:*?"<>|\r\n\t\u0000-\u001F\u007F]+/g, ' ')
          .replace(/\s+/g, ' ')
          .trim() || `De_thi_${examId}`;
      const asciiFallback =
        safeTitle
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .replace(/đ/g, 'd')
          .replace(/Đ/g, 'D')
          .replace(/[^a-zA-Z0-9._ -]+/g, '_')
          .replace(/\s+/g, ' ')
          .trim() || `De_thi_${examId}`;

      res.setHeader(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      );
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${asciiFallback}.xlsx"; filename*=UTF-8''${encodeURIComponent(`${safeTitle}.xlsx`)}`
      );
      res.send(Buffer.from(buffer));
    } catch {
      res.status(500).json({ error: 'Không thể tạo tệp Excel bảng điểm.' });
    }
  });

  // ---------------- STUDENT EXAM TAKING, AUTO-SAVE & SERVER GRADING ----------------
  app.post('/api/exams/:id/start', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const examId = Number(req.params.id);
    const user = req.user!;

    const exam = db.prepare('SELECT * FROM exams WHERE id = ?').get(examId) as
      | {
          id: number;
          title: string;
          duration_min: number;
          start_at: string;
          end_at: string;
          shuffle_questions: number;
          shuffle_options: number;
          max_attempts: number;
          is_published: number;
          is_public: number;
          password_hash: string;
          created_by: number;
        }
      | undefined;

    if (!exam) {
      res.status(404).json({ code: 'EXAM_NOT_FOUND', error: 'Không tìm thấy đề thi.' });
      return;
    }

    const nowMs = Date.now();
    let effectiveStartStr = exam.start_at || '';
    let effectiveEndStr = exam.end_at || '';
    let effectiveMaxAttempts = exam.max_attempts;

    if (user.role === 'teacher') {
      const perm = getResourcePermission(user, 'exam', examId, exam.created_by);
      if (!canViewResource(perm)) {
        res.status(403).json({ code: 'EXAM_PREVIEW_FORBIDDEN', error: 'Bạn không có quyền làm thử đề thi thuộc sở hữu của giáo viên khác.' });
        return;
      }
    }

    if (user.role === 'student') {
      if (exam.is_published !== 1) {
        res.status(403).json({ code: 'EXAM_NOT_PUBLISHED', error: 'Đề thi chưa được xuất bản.' });
        return;
      }
      const assignedClasses = db
        .prepare(
          `SELECT ec.class_id, ec.open_at, ec.close_at, ec.max_attempts_override, ec.target_user_ids_json
           FROM exam_classes ec
           JOIN classes c ON c.id = ec.class_id
           WHERE ec.exam_id = ? AND COALESCE(c.is_archived, 0) = 0`
        )
        .all(examId) as Array<{
        class_id: number;
        open_at: string;
        close_at: string;
        max_attempts_override: number | null;
        target_user_ids_json?: string;
      }>;
      const memberRows = db
        .prepare(
          `SELECT cm.class_id
           FROM class_members cm
           JOIN classes c ON c.id = cm.class_id
           WHERE cm.user_id = ? AND cm.status = 'approved' AND COALESCE(c.is_archived, 0) = 0`
        )
        .all(user.id) as Array<{ class_id: number }>;
      const memberSet = new Set(memberRows.map((m) => m.class_id));
      const matchedClass = assignedClasses.find((c) => {
        if (!memberSet.has(c.class_id)) return false;
        const targetIds = parseTargetUserIds(c.target_user_ids_json);
        return targetIds.length === 0 || targetIds.includes(user.id);
      });
      const isPublicExam = Number(exam.is_public ?? 0) === 1;
      if (!isPublicExam && !matchedClass) {
        res.status(403).json({ code: 'EXAM_CLASS_RESTRICTED', error: 'Đề thi chỉ dành cho lớp học hoặc danh sách thí sinh được giao.' });
        return;
      }
      if (matchedClass) {
        if (matchedClass.open_at) effectiveStartStr = matchedClass.open_at;
        if (matchedClass.close_at) effectiveEndStr = matchedClass.close_at;
        if (matchedClass.max_attempts_override !== null && matchedClass.max_attempts_override !== undefined) {
          effectiveMaxAttempts = Number(matchedClass.max_attempts_override);
        }
      }
      const checkStartMs = effectiveStartStr ? Date.parse(effectiveStartStr) : NaN;
      if (Number.isFinite(checkStartMs) && nowMs < checkStartMs) {
        res.status(403).json({ code: 'EXAM_NOT_OPEN_YET', error: 'Chưa đến thời gian mở đề thi.' });
        return;
      }
    }

    const startMs = effectiveStartStr ? Date.parse(effectiveStartStr) : NaN;
    const endMs = effectiveEndStr ? Date.parse(effectiveEndStr) : NaN;
    void startMs;

    // Check existing in_progress attempt
    const inProgress = db
      .prepare("SELECT id, deadline_at FROM attempts WHERE exam_id = ? AND user_id = ? AND status = 'in_progress' ORDER BY id DESC LIMIT 1")
      .get(examId, user.id) as { id: number; deadline_at: string } | undefined;

    if (inProgress) {
      if (nowMs <= new Date(inProgress.deadline_at).getTime()) {
        res.json({ attempt_id: inProgress.id, resumed: true });
        return;
      }
      finalizeAttempt(inProgress.id, 'expired');
    }

    if (user.role === 'student') {
      if (Number.isFinite(endMs) && nowMs > endMs) {
        res.status(403).json({ code: 'EXAM_CLOSED', error: 'Đã quá thời hạn đóng đề thi.' });
        return;
      }

      if (typeof exam.password_hash === 'string' && exam.password_hash.trim().length > 0) {
        const suppliedPassword = typeof req.body?.password === 'string' ? req.body.password.trim() : '';
        if (!suppliedPassword) {
          res.status(403).json({ code: 'EXAM_PASSWORD_REQUIRED', error: 'Đề thi yêu cầu nhập mật khẩu vào phòng thi.' });
          return;
        }
        if (!verifyPassword(suppliedPassword, exam.password_hash)) {
          res.status(403).json({ code: 'EXAM_PASSWORD_INVALID', error: 'Mật khẩu vào phòng thi không chính xác.' });
          return;
        }
      }

      const usedRow = db
        .prepare('SELECT COUNT(*) as cnt FROM attempts WHERE exam_id = ? AND user_id = ?')
        .get(examId, user.id) as { cnt: number };

      if (usedRow.cnt >= effectiveMaxAttempts) {
        res.status(403).json({
          code: 'EXAM_MAX_ATTEMPTS_REACHED',
          maxAttempts: effectiveMaxAttempts,
          error: `Bạn đã sử dụng hết ${effectiveMaxAttempts} lượt làm bài cho đề thi này.`,
        });
        return;
      }
    }

    const eqRows = db
      .prepare(
        `SELECT id as question_id, points, topic, content, image_url, explanation, difficulty, question_type, answer_config_json
         FROM exam_questions
         WHERE exam_id = ?
         ORDER BY order_index ASC, id ASC`
      )
      .all(examId) as Array<{
        question_id: number;
        points: number;
        topic: string;
        content: string;
        image_url: string;
        explanation: string;
        difficulty: string;
        question_type?: string;
        answer_config_json?: string;
      }>;

    if (eqRows.length === 0) {
      res.status(400).json({ code: 'EXAM_NO_QUESTIONS', error: 'Đề thi chưa có câu hỏi nào.' });
      return;
    }

    const orderedQuestions = exam.shuffle_questions ? shuffleArray(eqRows) : eqRows;
    const optStmt = db.prepare(
      'SELECT id, content, is_correct FROM exam_question_options WHERE exam_question_id = ? ORDER BY order_index ASC, id ASC'
    );

    const orderPayload: StoredOrderItem[] = [];
    const snapshotPayload: SnapshotQuestionItem[] = [];

    for (const row of orderedQuestions) {
      const qType = normalizeQuestionType(row.question_type);
      const ansCfg = parseAnswerConfig(row.answer_config_json);
      const rawOpts = OPTION_BASED_TYPES.has(qType) ? (optStmt.all(row.question_id) as SnapshotOptionItem[]) : [];
      const orderedOpts =
        exam.shuffle_options && OPTION_BASED_TYPES.has(qType) && rawOpts.length > 1 ? shuffleArray(rawOpts) : rawOpts;

      orderPayload.push({
        questionId: row.question_id,
        optionIds: orderedOpts.map((o) => o.id),
      });

      snapshotPayload.push({
        questionId: row.question_id,
        topic: row.topic,
        content: row.content,
        image_url: row.image_url,
        explanation: row.explanation,
        difficulty: row.difficulty,
        question_type: qType,
        answer_config: ansCfg,
        points: row.points,
        options: orderedOpts,
      });
    }

    const maxScore = Math.round(eqRows.reduce((sum, r) => sum + r.points, 0) * 100) / 100;
    const startedAtIso = new Date(nowMs).toISOString();
    const rawDeadlineMs = nowMs + exam.duration_min * 60 * 1000;
    const deadlineMs =
      user.role === 'student' && Number.isFinite(endMs) ? Math.min(rawDeadlineMs, endMs) : rawDeadlineMs;
    const deadlineIso = new Date(deadlineMs).toISOString();

    const info = db
      .prepare(
        `INSERT INTO attempts (exam_id, user_id, started_at, deadline_at, max_score, status, question_order_json, question_snapshots_json)
         VALUES (?, ?, ?, ?, ?, 'in_progress', ?, ?)`
      )
      .run(
        examId,
        user.id,
        startedAtIso,
        deadlineIso,
        maxScore,
        JSON.stringify(orderPayload),
        JSON.stringify(snapshotPayload)
      );

    res.status(201).json({ attempt_id: Number(info.lastInsertRowid), resumed: false });
  });

  app.get('/api/attempts/:id', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const attemptId = Number(req.params.id);
    if (!Number.isInteger(attemptId)) {
      res.status(400).json({ code: 'INVALID_ATTEMPT_ID', error: 'ID lượt thi không hợp lệ.' });
      return;
    }

    const selectAttemptSql = `SELECT a.*, e.title as exam_title, e.duration_min, e.allow_review, e.review_mode, e.pass_score, e.end_at as exam_end_at, e.created_by as exam_created_by,
                COALESCE(e.show_score_after_submit, 1) as show_score_after_submit,
                COALESCE(e.require_fullscreen, 1) as require_fullscreen,
                COALESCE(e.block_copy_context, 1) as block_copy_context,
                COALESCE(e.block_tab_key, 1) as block_tab_key,
                COALESCE(e.max_violations, 3) as max_violations,
                COALESCE(e.violation_action, 'flag') as violation_action,
                s.name as subject_name, u.full_name as student_name, u.username as student_username
         FROM attempts a
         JOIN exams e ON e.id = a.exam_id
         JOIN subjects s ON s.id = e.subject_id
         JOIN users u ON u.id = a.user_id
         WHERE a.id = ?`;

    let attempt = db.prepare(selectAttemptSql).get(attemptId) as Record<string, unknown> | undefined;

    if (!attempt) {
      res.status(404).json({ code: 'ATTEMPT_NOT_FOUND', error: 'Không tìm thấy bài làm.' });
      return;
    }

    const user = req.user!;
    if (Number(attempt.user_id) !== user.id) {
      if (user.role === 'student') {
        res.status(403).json({ code: 'ATTEMPT_FORBIDDEN', error: 'Bạn không có quyền xem bài làm của thí sinh khác.' });
        return;
      }
      if (user.role === 'teacher') {
        const perm = getResourcePermission(user, 'exam', Number(attempt.exam_id), Number(attempt.exam_created_by));
        if (!canViewResource(perm)) {
          res.status(403).json({ code: 'ATTEMPT_FORBIDDEN', error: 'Bạn không có quyền xem bài làm thuộc đề thi của giáo viên khác.' });
          return;
        }
      }
    }

    const nowMs = Date.now();
    if (attempt.status === 'in_progress' && nowMs > new Date(String(attempt.deadline_at)).getTime()) {
      finalizeAttempt(attemptId, 'expired');
      attempt = db.prepare(selectAttemptSql).get(attemptId) as Record<string, unknown>;
    }

    const answerRows = db
      .prepare(
        'SELECT question_id, option_id, selected_option_ids_json, answer_text, manual_score, COALESCE(time_spent_sec, 0) as time_spent_sec FROM attempt_answers WHERE attempt_id = ?'
      )
      .all(attemptId) as StoredAnswerRow[];
    const answerMap = new Map<number, StoredAnswerRow>(answerRows.map((a) => [a.question_id, a]));

    const isFinished = attempt.status !== 'in_progress';
    const showScoreFlag = Number(attempt.show_score_after_submit ?? 1) === 1;
    const reviewMode = parseReviewMode(attempt.review_mode, attempt.allow_review);

    let effectiveCloseAt = String(attempt.exam_end_at || '');
    const studentClassOverride = db
      .prepare(
        `SELECT ec.close_at FROM exam_classes ec
         JOIN class_members cm ON cm.class_id = ec.class_id AND cm.user_id = ? AND cm.status = 'approved'
         WHERE ec.exam_id = ? AND ec.close_at != ''
         ORDER BY ec.assigned_at DESC LIMIT 1`
      )
      .get(Number(attempt.user_id), Number(attempt.exam_id)) as { close_at: string } | undefined;
    if (studentClassOverride?.close_at) {
      effectiveCloseAt = studentClassOverride.close_at;
    }

    const closeAtMs = effectiveCloseAt ? Date.parse(effectiveCloseAt) : NaN;
    const isExamClosed = Number.isFinite(closeAtMs) && nowMs >= closeAtMs;
    const allowReviewFlag =
      reviewMode === 'after_submit' || (reviewMode === 'after_close' && isExamClosed);
    const hideScoreFromStudent = isFinished && user.role === 'student' && !showScoreFlag;
    const canShowSolutions = isFinished && !hideScoreFromStudent && (allowReviewFlag || user.role !== 'student');

    const snapshots = parseSnapshotQuestions(attempt.question_snapshots_json);

    let fullQuestionsForStats: Array<{
      id: number;
      topic: string;
      content: string;
      image_url: string;
      difficulty: string;
      question_type: QuestionType;
      answer_config: QuestionAnswerConfig;
      points: number;
      explanation: string;
      options: SnapshotOptionItem[];
      eval: ReturnType<typeof evaluateQuestionAnswer>;
    }> = [];

    if (snapshots.length > 0) {
      fullQuestionsForStats = snapshots.map((snap) => {
        const qType = normalizeQuestionType(snap.question_type);
        const cfg = parseAnswerConfig(snap.answer_config);
        return {
          id: snap.questionId,
          topic: snap.topic,
          content: snap.content,
          image_url: snap.image_url,
          difficulty: snap.difficulty,
          question_type: qType,
          answer_config: cfg,
          points: snap.points,
          explanation: snap.explanation,
          options: snap.options,
          eval: evaluateQuestionAnswer(qType, snap.options, cfg, snap.points, answerMap.get(snap.questionId)),
        };
      });
    } else {
      const storedOrder = JSON.parse(String(attempt.question_order_json || '[]')) as StoredOrderItem[];
      const questionStmt = db.prepare(
        `SELECT id, topic, content, image_url, difficulty, explanation, question_type, answer_config_json, points
         FROM exam_questions
         WHERE exam_id = ? AND id = ?`
      );
      const optionReviewStmt = db.prepare('SELECT id, content, is_correct FROM exam_question_options WHERE id = ?');

      fullQuestionsForStats = storedOrder
        .map((item) => {
          const q = questionStmt.get(attempt!.exam_id, item.questionId) as
            | {
                id: number;
                topic: string;
                content: string;
                image_url: string;
                difficulty: string;
                explanation: string;
                question_type?: string;
                answer_config_json?: string;
                points: number;
              }
            | undefined;
          if (!q) return null;
          const qType = normalizeQuestionType(q.question_type);
          const cfg = parseAnswerConfig(q.answer_config_json);
          const opts = OPTION_BASED_TYPES.has(qType)
            ? item.optionIds
                .map((optId) => optionReviewStmt.get(optId) as SnapshotOptionItem | undefined)
                .filter((o): o is SnapshotOptionItem => Boolean(o))
            : [];

          return {
            id: q.id,
            topic: q.topic,
            content: q.content,
            image_url: q.image_url,
            difficulty: q.difficulty,
            question_type: qType,
            answer_config: cfg,
            points: q.points,
            explanation: q.explanation,
            options: opts,
            eval: evaluateQuestionAnswer(qType, opts, cfg, q.points, answerMap.get(q.id)),
          };
        })
        .filter((x): x is NonNullable<typeof x> => x !== null);
    }

    let correctCount = 0;
    let wrongCount = 0;
    let unansweredCount = 0;
    let pendingGradingCount = 0;
    if (isFinished && !hideScoreFromStudent) {
      for (const q of fullQuestionsForStats) {
        if (!q.eval.answered) {
          unansweredCount++;
        } else if (q.eval.isCorrect === null) {
          pendingGradingCount++;
        } else if (q.eval.isCorrect) {
          correctCount++;
        } else {
          wrongCount++;
        }
      }
    }

    const durationUsedSec =
      isFinished && attempt.submitted_at
        ? Math.max(0, Math.round((Date.parse(String(attempt.submitted_at)) - Date.parse(String(attempt.started_at))) / 1000))
        : null;

    // IMPORTANT SECURITY CHECK: never leak is_correct, explanation, or answer keys while in_progress or when score/review hidden!
    const safeQuestions = hideScoreFromStudent
      ? []
      : fullQuestionsForStats.map((q) => ({
          id: q.id,
          topic: q.topic,
          content: q.content,
          image_url: q.image_url,
          difficulty: q.difficulty,
          question_type: q.question_type,
          answer_config: canShowSolutions
            ? q.answer_config
            : sanitizeAnswerConfigForStudent(q.question_type, q.answer_config),
          points: q.points,
          explanation: canShowSolutions ? q.explanation : undefined,
          selected_option_id: q.eval.selectedOptionId,
          selected_option_ids: q.eval.selectedOptionIds,
          answer_text: q.eval.answerText,
          true_false_answers: q.eval.trueFalseAnswers,
          earned_points: isFinished && !hideScoreFromStudent ? q.eval.earnedPoints : undefined,
          manual_score: isFinished ? q.eval.manualScore : null,
          time_spent_sec: Number(answerMap.get(q.id)?.time_spent_sec ?? 0),
          is_correct: canShowSolutions ? q.eval.isCorrect : undefined,
          options: q.options.map((opt) =>
            canShowSolutions ? { id: opt.id, content: opt.content, is_correct: opt.is_correct } : { id: opt.id, content: opt.content }
          ),
        }));

    const violationCountsRows = db
      .prepare('SELECT event_type, COUNT(*) as cnt FROM behavior_logs WHERE attempt_id = ? GROUP BY event_type')
      .all(attemptId) as Array<{ event_type: string; cnt: number }>;
    const breakdownMap: Record<string, number> = {};
    for (const row of violationCountsRows) {
      breakdownMap[row.event_type] = row.cnt;
    }

    const proctoringCfg = getProctoringPenaltyConfig();
    const maxScoreNum = Number(attempt.max_score || 0);
    const rawScoreVal =
      attempt.raw_score !== null && attempt.raw_score !== undefined
        ? Number(attempt.raw_score)
        : attempt.score !== null && attempt.score !== undefined
          ? Number(attempt.score)
          : null;
    const originalScore10 =
      rawScoreVal !== null && maxScoreNum > 0 ? Math.round(((rawScoreVal / maxScoreNum) * 10) * 100) / 100 : null;
    const finalScore10 =
      attempt.final_score_10 !== null && attempt.final_score_10 !== undefined
        ? Number(attempt.final_score_10)
        : attempt.score !== null && attempt.score !== undefined && maxScoreNum > 0
          ? Math.round(((Number(attempt.score) / maxScoreNum) * 10) * 100) / 100
          : null;

    const auditLogs =
      user.role === 'admin' || user.role === 'teacher'
        ? db
            .prepare(
              `SELECT al.*, ad.full_name as admin_name, ad.username as admin_username
               FROM attempt_audit_logs al
               JOIN users ad ON ad.id = al.admin_id
               WHERE al.attempt_id = ?
               ORDER BY al.id DESC`
            )
            .all(attemptId)
        : [];

    const myQuestionReports = isFinished
      ? db
          .prepare(
            `SELECT r.id, r.attempt_id, r.exam_id, r.question_id, r.issue_type, r.note,
                    r.status, r.teacher_note, r.resolved_at, r.created_at,
                    COALESCE(ru.full_name, '') as resolved_by_name
             FROM question_issue_reports r
             LEFT JOIN users ru ON ru.id = r.resolved_by
             WHERE r.attempt_id = ?
             ORDER BY r.id DESC`
          )
          .all(attemptId)
      : [];

    const myRegradeRequests = isFinished
      ? db
          .prepare(
            `SELECT rr.id, rr.attempt_id, rr.exam_id, rr.note,
                    rr.status, rr.teacher_note, rr.resolved_at, rr.created_at,
                    COALESCE(ru.full_name, '') as resolved_by_name
             FROM regrade_requests rr
             LEFT JOIN users ru ON ru.id = rr.resolved_by
             WHERE rr.attempt_id = ?
             ORDER BY rr.id DESC`
          )
          .all(attemptId)
      : [];

    // Anonymous peer comparison & topic accuracy (strictly hidden while in_progress or when score_hidden is true)
    let comparison: {
      cohort_type: 'class' | 'exam';
      cohort_name: string | null;
      sample_size: number;
      class_avg_10: number;
      student_score_10: number;
      delta_from_avg: number;
      higher_than_pct: number;
      top_pct: number;
      student_bucket_label: string;
      distribution: Array<{ label: string; count: number; pct: number; is_current_student: boolean }>;
      topic_breakdown: Array<{
        topic: string;
        total_questions: number;
        correct_count: number;
        wrong_count: number;
        unanswered_count: number;
        pending_count: number;
        student_accuracy_pct: number | null;
        class_accuracy_pct: number | null;
      }>;
    } | null = null;

    if (isFinished && !hideScoreFromStudent) {
      const studentAssignedClasses = db
        .prepare(
          `SELECT DISTINCT c.id, c.name
           FROM exam_classes ec
           JOIN class_members cm ON cm.class_id = ec.class_id
           JOIN classes c ON c.id = ec.class_id
           WHERE ec.exam_id = ? AND cm.user_id = ? AND cm.status = 'approved'
           ORDER BY c.name ASC`
        )
        .all(Number(attempt.exam_id), Number(attempt.user_id)) as Array<{ id: number; name: string }>;

      let cohortAttempts: Array<{
        id: number;
        score: number | null;
        max_score: number;
        final_score_10: number | null;
        question_snapshots_json: string | null;
      }> = [];
      let cohortType: 'class' | 'exam' = 'exam';
      let cohortName: string | null = null;

      if (studentAssignedClasses.length > 0) {
        const classIds = studentAssignedClasses.map((c) => c.id);
        const placeholders = classIds.map(() => '?').join(',');
        cohortAttempts = db
          .prepare(
            `SELECT DISTINCT a.id, a.score, a.max_score, a.final_score_10, a.question_snapshots_json
             FROM attempts a
             JOIN class_members cm ON cm.user_id = a.user_id AND cm.status = 'approved'
             WHERE a.exam_id = ? AND a.status != 'in_progress' AND cm.class_id IN (${placeholders})`
          )
          .all(Number(attempt.exam_id), ...classIds) as typeof cohortAttempts;
        if (cohortAttempts.length > 0) {
          cohortType = 'class';
          cohortName = studentAssignedClasses.map((c) => c.name).join(', ');
        }
      }

      if (cohortAttempts.length === 0) {
        cohortAttempts = db
          .prepare(
            `SELECT id, score, max_score, final_score_10, question_snapshots_json
             FROM attempts
             WHERE exam_id = ? AND status != 'in_progress'`
          )
          .all(Number(attempt.exam_id)) as typeof cohortAttempts;
      }

      const toScale10 = (row: { score: number | null; max_score: number; final_score_10: number | null }): number => {
        if (row.final_score_10 !== null && row.final_score_10 !== undefined) {
          return Number(row.final_score_10);
        }
        const m = Number(row.max_score || 0);
        if (m > 0 && row.score !== null && row.score !== undefined) {
          return Math.round(((Number(row.score) / m) * 10) * 100) / 100;
        }
        return 0;
      };

      const myScore10 = finalScore10 ?? 0;
      const cohortScores = cohortAttempts.map((c) => ({ id: Number(c.id), score10: toScale10(c) }));
      const sampleSize = cohortScores.length;
      const classAvg10 =
        sampleSize > 0
          ? Math.round((cohortScores.reduce((sum, item) => sum + item.score10, 0) / sampleSize) * 100) / 100
          : myScore10;
      const deltaFromAvg = Math.round((myScore10 - classAvg10) * 100) / 100;

      const others = cohortScores.filter((item) => item.id !== attemptId);
      const belowCount = others.filter((item) => item.score10 < myScore10).length;
      const aboveCount = others.filter((item) => item.score10 > myScore10).length;
      const higherThanPct = others.length > 0 ? Math.round((belowCount / others.length) * 100) : 100;
      const topPct =
        sampleSize > 0 ? Math.max(1, Math.min(100, Math.round(((aboveCount + 1) / sampleSize) * 100))) : 100;

      const bucketDefs = [
        { label: '0 - 2', match: (s: number) => s < 2 },
        { label: '2 - 4', match: (s: number) => s >= 2 && s < 4 },
        { label: '4 - 5', match: (s: number) => s >= 4 && s < 5 },
        { label: '5 - 7', match: (s: number) => s >= 5 && s < 7 },
        { label: '7 - 8.5', match: (s: number) => s >= 7 && s < 8.5 },
        { label: '8.5 - 10', match: (s: number) => s >= 8.5 },
      ];
      let studentBucketLabel = '0 - 2';
      const distribution = bucketDefs.map((b) => {
        const count = cohortScores.filter((item) => b.match(item.score10)).length;
        const isCurrent = b.match(myScore10);
        if (isCurrent) studentBucketLabel = b.label;
        return {
          label: b.label,
          count,
          pct: sampleSize > 0 ? Math.round((count / sampleSize) * 100) : 0,
          is_current_student: isCurrent,
        };
      });

      // Topic breakdown: student + anonymous cohort average per topic
      const studentTopicMap = new Map<
        string,
        {
          total: number;
          correct: number;
          wrong: number;
          unanswered: number;
          pending: number;
        }
      >();
      for (const q of fullQuestionsForStats) {
        const topicName = (q.topic || '').trim() || 'Chung';
        const acc = studentTopicMap.get(topicName) || {
          total: 0,
          correct: 0,
          wrong: 0,
          unanswered: 0,
          pending: 0,
        };
        acc.total++;
        if (!q.eval.answered) {
          acc.unanswered++;
        } else if (q.eval.isCorrect === null) {
          acc.pending++;
        } else if (q.eval.isCorrect) {
          acc.correct++;
        } else {
          acc.wrong++;
        }
        studentTopicMap.set(topicName, acc);
      }

      const cohortTopicStats = new Map<string, { graded: number; correct: number }>();
      const cohortAnsStmt = db.prepare(
        'SELECT question_id, option_id, selected_option_ids_json, answer_text, manual_score FROM attempt_answers WHERE attempt_id = ?'
      );
      const fallbackMetaRows = db
        .prepare(
          `SELECT id as question_id, topic, question_type, answer_config_json, points
           FROM exam_questions
           WHERE exam_id = ?`
        )
        .all(Number(attempt.exam_id)) as Array<{
        question_id: number;
        topic: string;
        question_type?: string;
        answer_config_json?: string;
        points: number;
      }>;
      const fallbackOptsStmt = db.prepare(
        'SELECT id, content, is_correct FROM exam_question_options WHERE exam_question_id = ? ORDER BY order_index ASC, id ASC'
      );
      const fallbackOptsCache = new Map<number, SnapshotOptionItem[]>();

      for (const ca of cohortAttempts) {
        const cAnsRows = cohortAnsStmt.all(ca.id) as StoredAnswerRow[];
        const cAnsMap = new Map<number, StoredAnswerRow>(cAnsRows.map((r) => [r.question_id, r]));
        const cSnaps = parseSnapshotQuestions(ca.question_snapshots_json);

        if (cSnaps.length > 0) {
          for (const snap of cSnaps) {
            const topicName = (snap.topic || '').trim() || 'Chung';
            if (!studentTopicMap.has(topicName)) continue;
            const qType = normalizeQuestionType(snap.question_type);
            const ev = evaluateQuestionAnswer(
              qType,
              snap.options,
              parseAnswerConfig(snap.answer_config),
              snap.points,
              cAnsMap.get(snap.questionId)
            );
            if (ev.isCorrect !== null) {
              const tAcc = cohortTopicStats.get(topicName) || { graded: 0, correct: 0 };
              tAcc.graded++;
              if (ev.isCorrect) tAcc.correct++;
              cohortTopicStats.set(topicName, tAcc);
            }
          }
        } else {
          for (const eq of fallbackMetaRows) {
            const topicName = (eq.topic || '').trim() || 'Chung';
            if (!studentTopicMap.has(topicName)) continue;
            let opts = fallbackOptsCache.get(eq.question_id);
            if (!opts) {
              opts = fallbackOptsStmt.all(eq.question_id) as SnapshotOptionItem[];
              fallbackOptsCache.set(eq.question_id, opts);
            }
            const ev = evaluateQuestionAnswer(
              normalizeQuestionType(eq.question_type),
              opts,
              parseAnswerConfig(eq.answer_config_json),
              eq.points,
              cAnsMap.get(eq.question_id)
            );
            if (ev.isCorrect !== null) {
              const tAcc = cohortTopicStats.get(topicName) || { graded: 0, correct: 0 };
              tAcc.graded++;
              if (ev.isCorrect) tAcc.correct++;
              cohortTopicStats.set(topicName, tAcc);
            }
          }
        }
      }

      const topicBreakdown = Array.from(studentTopicMap.entries()).map(([topic, st]) => {
        const gradableCount = st.total - st.pending;
        const studentAccuracyPct = gradableCount > 0 ? Math.round((st.correct / gradableCount) * 100) : null;
        const cStat = cohortTopicStats.get(topic);
        const classAccuracyPct =
          cStat && cStat.graded > 0 ? Math.round((cStat.correct / cStat.graded) * 100) : null;
        return {
          topic,
          total_questions: st.total,
          correct_count: st.correct,
          wrong_count: st.wrong,
          unanswered_count: st.unanswered,
          pending_count: st.pending,
          student_accuracy_pct: studentAccuracyPct,
          class_accuracy_pct: classAccuracyPct,
        };
      });

      comparison = {
        cohort_type: cohortType,
        cohort_name: cohortName,
        sample_size: sampleSize,
        class_avg_10: classAvg10,
        student_score_10: myScore10,
        delta_from_avg: deltaFromAvg,
        higher_than_pct: higherThanPct,
        top_pct: topPct,
        student_bucket_label: studentBucketLabel,
        distribution,
        topic_breakdown: topicBreakdown,
      };
    }

    res.json({
      attempt: {
        id: attempt.id,
        exam_id: attempt.exam_id,
        exam_title: attempt.exam_title,
        subject_name: attempt.subject_name,
        student_name: attempt.student_name,
        student_username: attempt.student_username,
        duration_min: attempt.duration_min,
        started_at: attempt.started_at,
        deadline_at: attempt.deadline_at,
        submitted_at: attempt.submitted_at,
        score: hideScoreFromStudent ? null : attempt.score,
        raw_score: hideScoreFromStudent ? null : rawScoreVal,
        original_score_10: hideScoreFromStudent ? null : originalScore10,
        penalty_points: hideScoreFromStudent ? null : Number(attempt.penalty_points ?? 0),
        final_score_10: hideScoreFromStudent ? null : finalScore10,
        penalty_waived: Boolean(attempt.penalty_waived),
        admin_adjusted: Boolean(attempt.admin_adjusted),
        penalty_rule_applied: Boolean(attempt.penalty_rule_applied),
        free_warnings: proctoringCfg.freeWarnings,
        penalty_per_violation: proctoringCfg.penaltyPerViolation,
        violation_weights: proctoringCfg.violationWeights,
        auto_submit_enabled: proctoringCfg.autoSubmitEnabled,
        auto_submit_threshold: proctoringCfg.autoSubmitThreshold,
        weighted_violations: computeWeightedViolationsForAttempt(
          attemptId,
          Number(attempt.violation_count ?? 0),
          proctoringCfg.violationWeights
        ).weightedViolations,
        max_score: attempt.max_score,
        status: attempt.status,
        allow_review: allowReviewFlag,
        review_mode: reviewMode,
        review_available_at: effectiveCloseAt || null,
        pass_score: attempt.pass_score !== null && attempt.pass_score !== undefined ? Number(attempt.pass_score) : null,
        show_score_after_submit: showScoreFlag,
        score_hidden: hideScoreFromStudent,
        can_submit_feedback: isFinished && Number(attempt.user_id) === user.id,
        require_fullscreen: Number(attempt.require_fullscreen ?? 1) === 1,
        block_copy_context: Number(attempt.block_copy_context ?? 1) === 1,
        block_tab_key: Number(attempt.block_tab_key ?? 1) === 1,
        max_violations: Number(attempt.max_violations ?? 3),
        violation_action: (String(attempt.violation_action || 'flag') as 'warn' | 'flag' | 'auto_submit'),
        violation_count: Number(attempt.violation_count ?? 0),
        is_flagged: Number(attempt.is_flagged ?? 0) === 1,
        violation_breakdown: {
          fullscreen_exit: breakdownMap.fullscreen_exit || 0,
          tab_switch: breakdownMap.tab_switch || 0,
          window_blur: breakdownMap.window_blur || 0,
          copy_attempt: breakdownMap.copy_attempt || 0,
          paste_attempt: breakdownMap.paste_attempt || 0,
          context_menu: breakdownMap.context_menu || 0,
          offline: breakdownMap.offline || 0,
        },
        audit_logs: auditLogs,
        can_grade_essays:
          isFinished &&
          canEditResource(getResourcePermission(user, 'exam', Number(attempt.exam_id), Number(attempt.exam_created_by))),
        correct_count: isFinished && !hideScoreFromStudent ? correctCount : undefined,
        wrong_count: isFinished && !hideScoreFromStudent ? wrongCount : undefined,
        unanswered_count: isFinished && !hideScoreFromStudent ? unansweredCount : undefined,
        pending_grading_count: isFinished && !hideScoreFromStudent ? pendingGradingCount : undefined,
        total_questions: fullQuestionsForStats.length,
        duration_used_sec: durationUsedSec,
      },
      server_now: new Date().toISOString(),
      questions: safeQuestions,
      comparison,
      my_question_reports: myQuestionReports,
      my_regrade_requests: myRegradeRequests,
    });
  });

  app.put('/api/attempts/:id/answer', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const attemptId = Number(req.params.id);
    const questionId = Number(req.body?.question_id);

    if (!Number.isInteger(attemptId) || !Number.isInteger(questionId)) {
      res.status(400).json({ code: 'INVALID_ANSWER_DATA', error: 'Dữ liệu câu trả lời không hợp lệ.' });
      return;
    }

    const attempt = db
      .prepare('SELECT id, exam_id, user_id, deadline_at, status, question_snapshots_json FROM attempts WHERE id = ?')
      .get(attemptId) as
      | { id: number; exam_id: number; user_id: number; deadline_at: string; status: string; question_snapshots_json: string }
      | undefined;

    if (!attempt || attempt.user_id !== req.user!.id) {
      res.status(403).json({ code: 'ATTEMPT_UPDATE_FORBIDDEN', error: 'Không có quyền cập nhật bài thi này.' });
      return;
    }

    if (attempt.status !== 'in_progress') {
      res.status(409).json({ code: 'ATTEMPT_ALREADY_SUBMITTED', error: 'Bài thi đã nộp.', expired: true });
      return;
    }

    const nowMs = Date.now();
    const deadlineMs = new Date(attempt.deadline_at).getTime();
    if (nowMs > deadlineMs + 3000) {
      finalizeAttempt(attemptId, 'expired');
      res.status(409).json({
        code: 'ATTEMPT_EXPIRED',
        error: 'Đã hết thời gian làm bài. Hệ thống đã tự động chốt điểm.',
        expired: true,
      });
      return;
    }

    const snapshots = parseSnapshotQuestions(attempt.question_snapshots_json);
    let qType: QuestionType = 'single_choice';
    let allowedOptionIds = new Set<number>();

    if (snapshots.length > 0) {
      const snapQ = snapshots.find((s) => s.questionId === questionId);
      if (!snapQ) {
        res.status(400).json({ error: 'Câu hỏi không thuộc đề thi này.' });
        return;
      }
      qType = normalizeQuestionType(snapQ.question_type);
      allowedOptionIds = new Set(snapQ.options.map((o) => o.id));
    } else {
      const eqRow = db
        .prepare(
          `SELECT question_type FROM exam_questions WHERE exam_id = ? AND id = ?`
        )
        .get(attempt.exam_id, questionId) as { question_type?: string } | undefined;
      if (!eqRow) {
        res.status(400).json({ error: 'Câu hỏi không thuộc đề thi này.' });
        return;
      }
      qType = normalizeQuestionType(eqRow.question_type);
      const optRows = db.prepare('SELECT id FROM exam_question_options WHERE exam_question_id = ?').all(questionId) as Array<{ id: number }>;
      allowedOptionIds = new Set(optRows.map((o) => o.id));
    }

    let nextOptionId: number | null = null;
    let nextSelectedIdsJson = '[]';
    let nextAnswerText = '';

    if (qType === 'single_choice' || qType === 'true_false') {
      const optionId = req.body?.option_id === null || req.body?.option_id === undefined ? null : Number(req.body.option_id);
      if (optionId !== null && (!Number.isInteger(optionId) || !allowedOptionIds.has(optionId))) {
        res.status(400).json({ error: 'Phương án không thuộc câu hỏi này.' });
        return;
      }
      nextOptionId = optionId;
    } else if (qType === 'multiple_choice') {
      const rawSelected = Array.isArray(req.body?.selected_option_ids) ? req.body.selected_option_ids : [];
      const cleanIds = Array.from(
        new Set<number>(rawSelected.map(Number).filter((n: number) => Number.isInteger(n) && n > 0))
      );
      for (const id of cleanIds) {
        if (!allowedOptionIds.has(id)) {
          res.status(400).json({ error: 'Phương án được chọn không thuộc câu hỏi này.' });
          return;
        }
      }
      nextSelectedIdsJson = JSON.stringify(cleanIds);
    } else if (qType === 'true_false_group') {
      const rawArr = req.body?.true_false_answers;
      if (!Array.isArray(rawArr) || rawArr.length !== 4 || !rawArr.every((v) => v === null || typeof v === 'boolean')) {
        res.status(400).json({ error: 'Dữ liệu đáp án Đúng/Sai phải gồm mảng 4 giá trị Đúng/Sai hoặc chưa chọn.' });
        return;
      }
      nextAnswerText = JSON.stringify(rawArr);
    } else {
      const rawText = typeof req.body?.answer_text === 'string' ? req.body.answer_text : '';
      nextAnswerText = rawText.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').slice(0, 20000);
    }

    const rawTimeSpent = Number(req.body?.time_spent_sec);
    const cleanTimeSpentSec =
      Number.isFinite(rawTimeSpent) && rawTimeSpent >= 0 ? Math.min(86400, Math.round(rawTimeSpent)) : 0;

    db.prepare(
      `INSERT INTO attempt_answers (attempt_id, question_id, option_id, selected_option_ids_json, answer_text, time_spent_sec, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, datetime('now'))
       ON CONFLICT(attempt_id, question_id) DO UPDATE SET
         option_id = excluded.option_id,
         selected_option_ids_json = excluded.selected_option_ids_json,
         answer_text = excluded.answer_text,
         time_spent_sec = MAX(attempt_answers.time_spent_sec, excluded.time_spent_sec),
         updated_at = datetime('now')`
    ).run(attemptId, questionId, nextOptionId, nextSelectedIdsJson, nextAnswerText, cleanTimeSpentSec);

    res.json({ ok: true, saved_at: new Date().toISOString() });
  });

  app.put('/api/attempts/:id/question-times', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const attemptId = Number(req.params.id);
    if (!Number.isInteger(attemptId) || attemptId <= 0) {
      res.status(400).json({ error: 'ID lượt thi không hợp lệ.' });
      return;
    }

    const attempt = db
      .prepare('SELECT id, exam_id, user_id, deadline_at, status, question_snapshots_json FROM attempts WHERE id = ?')
      .get(attemptId) as
      | { id: number; exam_id: number; user_id: number; deadline_at: string; status: string; question_snapshots_json: string }
      | undefined;

    if (!attempt || attempt.user_id !== req.user!.id) {
      res.status(403).json({ error: 'Không có quyền cập nhật bài thi này.' });
      return;
    }
    if (attempt.status !== 'in_progress') {
      res.status(409).json({ error: 'Bài thi đã nộp.', expired: true });
      return;
    }
    if (Date.now() > new Date(attempt.deadline_at).getTime() + 5000) {
      res.status(409).json({ error: 'Đã hết thời gian làm bài.', expired: true });
      return;
    }

    const rawTimes = Array.isArray(req.body?.times) ? req.body.times.slice(0, 300) : [];
    if (rawTimes.length === 0) {
      res.json({ ok: true });
      return;
    }

    const snapshots = parseSnapshotQuestions(attempt.question_snapshots_json);
    const validQuestionIds = new Set<number>(
      snapshots.length > 0
        ? snapshots.map((s) => s.questionId)
        : (
            db
              .prepare('SELECT id as question_id FROM exam_questions WHERE exam_id = ?')
              .all(attempt.exam_id) as Array<{ question_id: number }>
          ).map((r) => r.question_id)
    );

    const upsertTimeStmt = db.prepare(
      `INSERT INTO attempt_answers (attempt_id, question_id, time_spent_sec, updated_at)
       VALUES (?, ?, ?, datetime('now'))
       ON CONFLICT(attempt_id, question_id) DO UPDATE SET
         time_spent_sec = MAX(attempt_answers.time_spent_sec, excluded.time_spent_sec),
         updated_at = datetime('now')`
    );

    const tx = db.transaction(() => {
      for (const entry of rawTimes) {
        const qId = Number(entry?.question_id);
        const sec = Number(entry?.time_spent_sec);
        if (!Number.isInteger(qId) || !validQuestionIds.has(qId)) continue;
        if (!Number.isFinite(sec) || sec < 0) continue;
        upsertTimeStmt.run(attemptId, qId, Math.min(86400, Math.round(sec)));
      }
    });
    tx();

    res.json({ ok: true });
  });

  app.post('/api/attempts/:id/question-reports', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const attemptId = Number(req.params.id);
    const questionId = Number(req.body?.question_id);
    const rawIssueType = typeof req.body?.issue_type === 'string' ? req.body.issue_type.trim() : 'other';
    const validIssueTypes = new Set(['wrong_answer', 'unclear_content', 'typo', 'missing_image', 'other']);
    const issueType = validIssueTypes.has(rawIssueType) ? rawIssueType : 'other';
    const note = typeof req.body?.note === 'string' ? req.body.note.trim() : '';

    if (!Number.isInteger(attemptId) || attemptId <= 0 || !Number.isInteger(questionId) || questionId <= 0) {
      res.status(400).json({ error: 'Dữ liệu báo cáo câu hỏi không hợp lệ.' });
      return;
    }
    if (note.length < 3 || note.length > 1000) {
      res.status(400).json({ error: 'Vui lòng nhập mô tả vấn đề từ 3 đến 1000 ký tự.' });
      return;
    }

    const attempt = db
      .prepare('SELECT id, exam_id, user_id, status, question_snapshots_json, question_order_json FROM attempts WHERE id = ?')
      .get(attemptId) as
      | {
          id: number;
          exam_id: number;
          user_id: number;
          status: string;
          question_snapshots_json: string;
          question_order_json: string;
        }
      | undefined;

    if (!attempt) {
      res.status(404).json({ error: 'Không tìm thấy bài làm.' });
      return;
    }
    if (attempt.user_id !== req.user!.id) {
      res.status(403).json({ error: 'Bạn chỉ có thể báo vấn đề cho bài làm của chính mình.' });
      return;
    }
    if (attempt.status === 'in_progress') {
      res.status(409).json({ error: 'Chỉ có thể báo vấn đề sau khi nộp bài.' });
      return;
    }

    const snapshots = parseSnapshotQuestions(attempt.question_snapshots_json);
    const orderItems = (() => {
      try {
        return JSON.parse(String(attempt.question_order_json || '[]')) as StoredOrderItem[];
      } catch {
        return [];
      }
    })();
    const questionBelongs =
      snapshots.some((s) => s.questionId === questionId) ||
      orderItems.some((o) => o.questionId === questionId) ||
      Boolean(
        db
          .prepare('SELECT 1 FROM exam_questions WHERE exam_id = ? AND id = ?')
          .get(attempt.exam_id, questionId)
      );
    if (!questionBelongs) {
      res.status(400).json({ error: 'Câu hỏi không thuộc bài thi này.' });
      return;
    }

    const existingPending = db
      .prepare(
        "SELECT id FROM question_issue_reports WHERE attempt_id = ? AND question_id = ? AND student_id = ? AND status IN ('pending', 'reviewing')"
      )
      .get(attemptId, questionId, req.user!.id);
    if (existingPending) {
      res.status(409).json({ error: 'Bạn đã gửi báo cáo cho câu hỏi này và đang chờ giáo viên xử lý.' });
      return;
    }

    const info = db
      .prepare(
        `INSERT INTO question_issue_reports (attempt_id, exam_id, question_id, student_id, issue_type, note, status)
         VALUES (?, ?, ?, ?, ?, ?, 'pending')`
      )
      .run(attemptId, attempt.exam_id, questionId, req.user!.id, issueType, note);

    const created = db
      .prepare(
        `SELECT id, attempt_id, exam_id, question_id, issue_type, note, status, teacher_note, resolved_at, created_at
         FROM question_issue_reports WHERE id = ?`
      )
      .get(Number(info.lastInsertRowid));

    res.status(201).json({ report: created });
  });

  app.post('/api/attempts/:id/regrade-requests', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const attemptId = Number(req.params.id);
    const note = typeof req.body?.note === 'string' ? req.body.note.trim() : '';

    if (!Number.isInteger(attemptId) || attemptId <= 0) {
      res.status(400).json({ error: 'ID lượt thi không hợp lệ.' });
      return;
    }
    if (note.length < 5 || note.length > 1500) {
      res.status(400).json({ error: 'Vui lòng nhập lý do/ghi chú phúc khảo từ 5 đến 1500 ký tự.' });
      return;
    }

    const attempt = db
      .prepare('SELECT id, exam_id, user_id, status FROM attempts WHERE id = ?')
      .get(attemptId) as { id: number; exam_id: number; user_id: number; status: string } | undefined;

    if (!attempt) {
      res.status(404).json({ error: 'Không tìm thấy bài làm.' });
      return;
    }
    if (attempt.user_id !== req.user!.id) {
      res.status(403).json({ error: 'Bạn chỉ có thể gửi yêu cầu phúc khảo cho bài làm của chính mình.' });
      return;
    }
    if (attempt.status === 'in_progress') {
      res.status(409).json({ error: 'Chỉ có thể yêu cầu phúc khảo sau khi nộp bài.' });
      return;
    }

    const existingActive = db
      .prepare(
        "SELECT id FROM regrade_requests WHERE attempt_id = ? AND student_id = ? AND status IN ('pending', 'reviewing')"
      )
      .get(attemptId, req.user!.id);
    if (existingActive) {
      res.status(409).json({ error: 'Bài làm này đã có yêu cầu phúc khảo đang chờ xử lý.' });
      return;
    }

    const info = db
      .prepare(
        `INSERT INTO regrade_requests (attempt_id, exam_id, student_id, note, status)
         VALUES (?, ?, ?, ?, 'pending')`
      )
      .run(attemptId, attempt.exam_id, req.user!.id, note);

    const created = db
      .prepare(
        `SELECT id, attempt_id, exam_id, note, status, teacher_note, resolved_at, created_at
         FROM regrade_requests WHERE id = ?`
      )
      .get(Number(info.lastInsertRowid));

    res.status(201).json({ request: created });
  });

  app.patch('/api/question-reports/:reportId', requireAuth, requireRole('admin', 'teacher'), (req: AuthenticatedRequest, res: Response) => {
    const reportId = Number(req.params.reportId);
    if (!Number.isInteger(reportId) || reportId <= 0) {
      res.status(400).json({ error: 'ID báo cáo không hợp lệ.' });
      return;
    }

    const report = db
      .prepare(
        `SELECT r.*, e.created_by as exam_created_by
         FROM question_issue_reports r
         JOIN exams e ON e.id = r.exam_id
         WHERE r.id = ?`
      )
      .get(reportId) as { id: number; exam_id: number; exam_created_by: number } | undefined;

    if (!report) {
      res.status(404).json({ error: 'Không tìm thấy báo cáo vấn đề.' });
      return;
    }

    const perm = getResourcePermission(req.user!, 'exam', report.exam_id, report.exam_created_by);
    if (!canEditResource(perm)) {
      res.status(403).json({ error: 'Bạn không có quyền xử lý báo cáo của đề thi này.' });
      return;
    }

    const nextStatus = typeof req.body?.status === 'string' ? req.body.status.trim() : '';
    if (!['pending', 'reviewing', 'resolved', 'dismissed'].includes(nextStatus)) {
      res.status(400).json({ error: 'Trạng thái xử lý không hợp lệ.' });
      return;
    }
    const teacherNote = typeof req.body?.teacher_note === 'string' ? req.body.teacher_note.trim().slice(0, 1000) : '';
    const isTerminal = nextStatus === 'resolved' || nextStatus === 'dismissed';

    db.prepare(
      `UPDATE question_issue_reports
       SET status = ?, teacher_note = ?,
           resolved_by = CASE WHEN ? THEN ? ELSE resolved_by END,
           resolved_at = CASE WHEN ? THEN datetime('now') ELSE NULL END
       WHERE id = ?`
    ).run(nextStatus, teacherNote, isTerminal ? 1 : 0, req.user!.id, isTerminal ? 1 : 0, reportId);

    const updated = db
      .prepare(
        `SELECT r.*, u.full_name as student_name, u.username as student_username,
                COALESCE(q.content, '') as question_content, COALESCE(q.topic, '') as question_topic,
                COALESCE(ru.full_name, '') as resolved_by_name
         FROM question_issue_reports r
         JOIN users u ON u.id = r.student_id
         LEFT JOIN exam_questions q ON q.id = r.question_id AND q.exam_id = r.exam_id
         LEFT JOIN users ru ON ru.id = r.resolved_by
         WHERE r.id = ?`
      )
      .get(reportId);

    res.json({ report: updated });
  });

  app.patch('/api/regrade-requests/:requestId', requireAuth, requireRole('admin', 'teacher'), (req: AuthenticatedRequest, res: Response) => {
    const requestId = Number(req.params.requestId);
    if (!Number.isInteger(requestId) || requestId <= 0) {
      res.status(400).json({ error: 'ID yêu cầu phúc khảo không hợp lệ.' });
      return;
    }

    const rr = db
      .prepare(
        `SELECT rr.*, e.created_by as exam_created_by
         FROM regrade_requests rr
         JOIN exams e ON e.id = rr.exam_id
         WHERE rr.id = ?`
      )
      .get(requestId) as { id: number; exam_id: number; exam_created_by: number } | undefined;

    if (!rr) {
      res.status(404).json({ error: 'Không tìm thấy yêu cầu phúc khảo.' });
      return;
    }

    const perm = getResourcePermission(req.user!, 'exam', rr.exam_id, rr.exam_created_by);
    if (!canEditResource(perm)) {
      res.status(403).json({ error: 'Bạn không có quyền xử lý yêu cầu phúc khảo của đề thi này.' });
      return;
    }

    const nextStatus = typeof req.body?.status === 'string' ? req.body.status.trim() : '';
    if (!['pending', 'reviewing', 'approved', 'rejected'].includes(nextStatus)) {
      res.status(400).json({ error: 'Trạng thái xử lý không hợp lệ.' });
      return;
    }
    const teacherNote = typeof req.body?.teacher_note === 'string' ? req.body.teacher_note.trim().slice(0, 1000) : '';
    const isTerminal = nextStatus === 'approved' || nextStatus === 'rejected';

    db.prepare(
      `UPDATE regrade_requests
       SET status = ?, teacher_note = ?,
           resolved_by = CASE WHEN ? THEN ? ELSE resolved_by END,
           resolved_at = CASE WHEN ? THEN datetime('now') ELSE NULL END
       WHERE id = ?`
    ).run(nextStatus, teacherNote, isTerminal ? 1 : 0, req.user!.id, isTerminal ? 1 : 0, requestId);

    const updated = db
      .prepare(
        `SELECT rr.*, u.full_name as student_name, u.username as student_username,
                a.final_score_10 as attempt_score_10, a.score as attempt_score, a.max_score as attempt_max_score, a.status as attempt_status,
                COALESCE(ru.full_name, '') as resolved_by_name
         FROM regrade_requests rr
         JOIN users u ON u.id = rr.student_id
         JOIN attempts a ON a.id = rr.attempt_id
         LEFT JOIN users ru ON ru.id = rr.resolved_by
         WHERE rr.id = ?`
      )
      .get(requestId);

    res.json({ request: updated });
  });

  app.post('/api/attempts/:id/grade-essays', requireAuth, requireRole('admin', 'teacher'), (req: AuthenticatedRequest, res: Response) => {
    const attemptId = Number(req.params.id);
    if (!Number.isInteger(attemptId) || attemptId <= 0) {
      res.status(400).json({ error: 'ID bài làm không hợp lệ.' });
      return;
    }

    const attempt = db
      .prepare(
        `SELECT a.*, e.created_by as exam_created_by
         FROM attempts a
         JOIN exams e ON e.id = a.exam_id
         WHERE a.id = ?`
      )
      .get(attemptId) as Record<string, unknown> | undefined;

    if (!attempt) {
      res.status(404).json({ error: 'Không tìm thấy bài làm.' });
      return;
    }
    if (attempt.status === 'in_progress') {
      res.status(409).json({ error: 'Không thể chấm tự luận khi thí sinh vẫn đang thi.' });
      return;
    }
    const perm = getResourcePermission(req.user!, 'exam', Number(attempt.exam_id), Number(attempt.exam_created_by));
    if (!canEditResource(perm)) {
      res.status(403).json({ error: 'Bạn không có quyền chấm điểm đề thi này.' });
      return;
    }

    const rawGrades = Array.isArray(req.body?.grades) ? req.body.grades : [];
    if (rawGrades.length === 0) {
      res.status(400).json({ error: 'Vui lòng nhập điểm cho ít nhất 1 câu tự luận.' });
      return;
    }

    const snapshots = parseSnapshotQuestions(attempt.question_snapshots_json);
    const essayPointsMap = new Map<number, number>();
    if (snapshots.length > 0) {
      for (const s of snapshots) {
        if (normalizeQuestionType(s.question_type) === 'essay') {
          essayPointsMap.set(s.questionId, Number(s.points) || 1);
        }
      }
    } else {
      const eqRows = db
        .prepare("SELECT id as question_id, points FROM exam_questions WHERE exam_id = ? AND COALESCE(question_type, 'single_choice') = 'essay'")
        .all(Number(attempt.exam_id)) as Array<{ question_id: number; points: number }>;
      for (const eq of eqRows) {
        essayPointsMap.set(eq.question_id, Number(eq.points) || 1);
      }
    }

    const normalizedGrades: Array<{ questionId: number; manualScore: number }> = [];
    for (const g of rawGrades as Array<{ question_id?: unknown; manual_score?: unknown }>) {
      const qId = Number(g?.question_id);
      const maxPts = essayPointsMap.get(qId);
      if (maxPts === undefined) {
        res.status(400).json({ error: `Câu hỏi #${qId} không phải câu tự luận trong bài thi này.` });
        return;
      }
      const rawScore = Number(g?.manual_score);
      if (!Number.isFinite(rawScore) || rawScore < 0 || rawScore > maxPts) {
        res.status(400).json({ error: `Điểm câu #${qId} phải nằm trong khoảng từ 0 đến ${maxPts}.` });
        return;
      }
      normalizedGrades.push({
        questionId: qId,
        manualScore: Math.round(rawScore * 100) / 100,
      });
    }

    const oldRaw = Number(attempt.score ?? 0);
    const oldMax = Number(attempt.max_score || 0);
    const oldScore10 =
      attempt.final_score_10 !== null && attempt.final_score_10 !== undefined
        ? Number(attempt.final_score_10)
        : oldMax > 0
          ? Math.round(((oldRaw / oldMax) * 10) * 100) / 100
          : 0;

    const upsertGradeStmt = db.prepare(
      `INSERT INTO attempt_answers (attempt_id, question_id, option_id, selected_option_ids_json, answer_text, manual_score, updated_at)
       VALUES (?, ?, NULL, '[]', '', ?, datetime('now'))
       ON CONFLICT(attempt_id, question_id) DO UPDATE SET
         manual_score = excluded.manual_score,
         updated_at = datetime('now')`
    );

    const cfg = getProctoringPenaltyConfig();
    const isWaived = Number(attempt.penalty_waived || 0) === 1;
    const applyRule = Number(attempt.penalty_rule_applied || 0) === 1;
    const nowIso = new Date().toISOString();

    const updatedResult = db.transaction(() => {
      for (const item of normalizedGrades) {
        upsertGradeStmt.run(attemptId, item.questionId, item.manualScore);
      }

      const { earnedRaw, maxScore } = computeAttemptEarnedRawAndMax(
        attemptId,
        Number(attempt.exam_id),
        String(attempt.question_snapshots_json || '[]')
      );

      const { rawCount: serverViolations, weightedViolations } = computeWeightedViolationsForAttempt(
        attemptId,
        Number(attempt.violation_count || 0),
        cfg.violationWeights
      );

      let penaltyPoints = 0;
      let final10 = maxScore > 0 ? Math.round(((earnedRaw / maxScore) * 10) * 100) / 100 : 0;
      let finalRaw = earnedRaw;

      if (applyRule) {
        const breakdown = computeAttemptScoreBreakdown(
          earnedRaw,
          maxScore,
          weightedViolations,
          cfg.freeWarnings,
          cfg.penaltyPerViolation,
          isWaived
        );
        penaltyPoints = breakdown.penaltyPoints;
        final10 = breakdown.final10;
        finalRaw = breakdown.finalRaw;
      }

      db.prepare(
        `UPDATE attempts
         SET score = ?, raw_score = ?, max_score = ?, penalty_points = ?, final_score_10 = ?, violation_count = ?
         WHERE id = ?`
      ).run(finalRaw, earnedRaw, maxScore, penaltyPoints, final10, serverViolations, attemptId);

      db.prepare(
        `INSERT INTO attempt_audit_logs
         (attempt_id, exam_id, student_id, admin_id, action, old_score_10, new_score_10, old_raw_score, new_raw_score, reason, created_at)
         VALUES (?, ?, ?, ?, 'grade_essay', ?, ?, ?, ?, ?, ?)`
      ).run(
        attemptId,
        Number(attempt.exam_id),
        Number(attempt.user_id),
        req.user!.id,
        oldScore10,
        final10,
        oldRaw,
        finalRaw,
        `Chấm ${normalizedGrades.length} câu tự luận`,
        nowIso
      );

      return {
        score: finalRaw,
        raw_score: earnedRaw,
        original_score_10: maxScore > 0 ? Math.round(((earnedRaw / maxScore) * 10) * 100) / 100 : 0,
        max_score: maxScore,
        penalty_points: penaltyPoints,
        final_score_10: final10,
      };
    })();

    const gradedExam = db
      .prepare('SELECT title, COALESCE(show_score_after_submit, 1) as show_score_after_submit FROM exams WHERE id = ?')
      .get(Number(attempt.exam_id)) as { title: string; show_score_after_submit: number } | undefined;

    createNotificationsForUsers([Number(attempt.user_id)], {
      type: 'exam_graded',
      title: `Đã chấm xong bài: ${gradedExam?.title || 'Bài thi'}`,
      body:
        gradedExam?.show_score_after_submit === 0
          ? 'Giáo viên đã hoàn tất chấm bài tự luận. Bấm để xem chi tiết.'
          : `Điểm của bạn: ${updatedResult.final_score_10}/10. Bấm để xem chi tiết kết quả.`,
      link: `/ket-qua/${attemptId}`,
    });

    res.json({ ok: true, ...updatedResult });
  });

  app.post('/api/attempts/:id/submit', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const attemptId = Number(req.params.id);
    const attempt = db
      .prepare(
        `SELECT a.id, a.exam_id, a.user_id, a.deadline_at, a.status, e.created_by as exam_created_by
         FROM attempts a
         JOIN exams e ON e.id = a.exam_id
         WHERE a.id = ?`
      )
      .get(attemptId) as
      | { id: number; exam_id: number; user_id: number; deadline_at: string; status: string; exam_created_by: number }
      | undefined;

    if (!attempt) {
      res.status(404).json({ code: 'ATTEMPT_NOT_FOUND', error: 'Không tìm thấy bài thi.' });
      return;
    }
    if (attempt.user_id !== req.user!.id) {
      if (req.user!.role === 'student') {
        res.status(403).json({ code: 'ATTEMPT_SUBMIT_FORBIDDEN', error: 'Không có quyền nộp bài thi này.' });
        return;
      }
      if (req.user!.role === 'teacher') {
        const perm = getResourcePermission(req.user!, 'exam', attempt.exam_id, attempt.exam_created_by);
        if (!canEditResource(perm)) {
          res.status(403).json({ code: 'ATTEMPT_SUBMIT_FORBIDDEN', error: 'Không có quyền nộp bài thi thuộc đề của giáo viên khác.' });
          return;
        }
      }
    }

    const isLate = Date.now() > new Date(attempt.deadline_at).getTime() + 5000;
    const result = finalizeAttempt(attemptId, isLate ? 'expired' : 'submitted');
    res.json({ ok: true, ...result });
  });

  app.post('/api/attempts/:id/behavior', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const attemptId = Number(req.params.id);
    const eventType = typeof req.body?.event_type === 'string' ? req.body.event_type : '';
    const details = typeof req.body?.details === 'string' ? req.body.details.slice(0, 200) : '';
    const durationSec = Math.max(0, Math.min(86400, Math.round(Number(req.body?.duration_sec) || 0)));

    if (!ALL_BEHAVIOR_EVENT_TYPES.includes(eventType as (typeof ALL_BEHAVIOR_EVENT_TYPES)[number])) {
      res.status(400).json({ error: 'Loại sự kiện không hợp lệ.' });
      return;
    }

    if (!Number.isInteger(attemptId) || attemptId <= 0) {
      res.status(400).json({ error: 'ID lượt thi không hợp lệ.' });
      return;
    }

    const attempt = db
      .prepare(
        `SELECT a.id, a.exam_id, a.user_id, a.status, COALESCE(a.violation_count, 0) as violation_count,
                COALESCE(a.is_flagged, 0) as is_flagged,
                COALESCE(e.max_violations, 3) as max_violations,
                COALESCE(e.violation_action, 'flag') as violation_action
         FROM attempts a
         JOIN exams e ON e.id = a.exam_id
         WHERE a.id = ?`
      )
      .get(attemptId) as
      | {
          id: number;
          exam_id: number;
          user_id: number;
          status: string;
          violation_count: number;
          is_flagged: number;
          max_violations: number;
          violation_action: string;
        }
      | undefined;

    if (!attempt || attempt.user_id !== req.user!.id || attempt.status !== 'in_progress') {
      res.status(200).json({ ok: true, submitted: attempt?.status === 'submitted' || attempt?.status === 'expired' });
      return;
    }

    const countsAsViolation = (VIOLATION_EVENT_TYPES as readonly string[]).includes(eventType);
    const isFocusEvent = (FOCUS_VIOLATION_TYPES as readonly string[]).includes(eventType);
    const proctoringCfg = getProctoringPenaltyConfig();

    const txResult = db.transaction(() => {
      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();

      if (countsAsViolation) {
        const lastViolation = isFocusEvent
          ? (db
              .prepare(
                `SELECT id, event_type, created_at, created_at_ms
                 FROM behavior_logs
                 WHERE attempt_id = ? AND event_type IN ('fullscreen_exit', 'tab_switch', 'window_blur')
                 ORDER BY id DESC LIMIT 1`
              )
              .get(attemptId) as { id: number; event_type: string; created_at: string; created_at_ms: number } | undefined)
          : (db
              .prepare(
                `SELECT id, event_type, created_at, created_at_ms
                 FROM behavior_logs
                 WHERE attempt_id = ? AND event_type = ?
                 ORDER BY id DESC LIMIT 1`
              )
              .get(attemptId, eventType) as { id: number; event_type: string; created_at: string; created_at_ms: number } | undefined);

        const lastTsMs = lastViolation
          ? lastViolation.created_at_ms > 0
            ? lastViolation.created_at_ms
            : Date.parse(lastViolation.created_at.includes('T') ? lastViolation.created_at : `${lastViolation.created_at.replace(' ', 'T')}Z`) || 0
          : 0;
        const dedupeWindowMs = isFocusEvent ? 2000 : 600;

        if (lastViolation && lastTsMs > 0 && nowMs - lastTsMs < dedupeWindowMs) {
          const currentViolations = Number(attempt.violation_count || 0);
          const { weightedViolations } = computeWeightedViolationsForAttempt(
            attemptId,
            currentViolations,
            proctoringCfg.violationWeights
          );
          return {
            deduplicated: true,
            log_id: lastViolation.id,
            violation_count: currentViolations,
            weighted_violations: weightedViolations,
            is_flagged: Number(attempt.is_flagged || 0) === 1,
            action_triggered: null as string | null,
            auto_submit_reason: null as 'global_threshold' | 'exam_threshold' | null,
            shouldAutoSubmit: false,
          };
        }
      }

      const logInfo = db
        .prepare(
          'INSERT INTO behavior_logs (attempt_id, user_id, exam_id, event_type, details, duration_sec, created_at, created_at_ms) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
        )
        .run(attemptId, req.user!.id, attempt.exam_id, eventType, details, durationSec, nowIso, nowMs);

      let nextViolations = Number(attempt.violation_count || 0);
      let nextFlagged = Number(attempt.is_flagged || 0) === 1;
      let actionTriggered: string | null = null;
      let autoSubmitReason: 'global_threshold' | 'exam_threshold' | null = null;
      let shouldAutoSubmit = false;

      if (countsAsViolation) {
        nextViolations += 1;
      }

      const { weightedViolations } = computeWeightedViolationsForAttempt(
        attemptId,
        nextViolations,
        proctoringCfg.violationWeights
      );

      if (countsAsViolation) {
        const maxV = Math.max(1, Number(attempt.max_violations || 3));
        const action = attempt.violation_action || 'flag';

        if (proctoringCfg.autoSubmitEnabled && weightedViolations >= proctoringCfg.autoSubmitThreshold) {
          actionTriggered = 'auto_submit';
          autoSubmitReason = 'global_threshold';
          nextFlagged = true;
          shouldAutoSubmit = true;
        } else if (nextViolations >= maxV) {
          actionTriggered = action;
          if (action === 'flag') {
            nextFlagged = true;
          } else if (action === 'auto_submit') {
            autoSubmitReason = 'exam_threshold';
            nextFlagged = true;
            shouldAutoSubmit = true;
          }
        }

        db.prepare('UPDATE attempts SET violation_count = ?, is_flagged = ? WHERE id = ?').run(
          nextViolations,
          nextFlagged ? 1 : 0,
          attemptId
        );
      }

      return {
        deduplicated: false,
        log_id: Number(logInfo.lastInsertRowid),
        violation_count: nextViolations,
        weighted_violations: weightedViolations,
        is_flagged: nextFlagged,
        action_triggered: actionTriggered,
        auto_submit_reason: autoSubmitReason,
        shouldAutoSubmit,
      };
    })();

    let submitted = false;
    if (txResult.shouldAutoSubmit) {
      finalizeAttempt(attemptId, 'submitted');
      submitted = true;
      logActivity({
        actorId: req.user!.id,
        actorUsername: req.user!.username,
        actorName: req.user!.full_name,
        actorRole: req.user!.role,
        category: 'attempts',
        action: 'ATTEMPT_AUTO_SUBMIT_VIOLATION',
        targetType: 'attempt',
        targetId: attemptId,
        targetLabel: `Lượt thi #${attemptId}`,
        details: `Tự động nộp bài do vượt ngưỡng vi phạm (${txResult.weighted_violations} điểm vi phạm, ${txResult.violation_count} lần)`,
        ipAddress: getClientIp(req),
      });
    }

    const currentPenalty =
      Math.round(
        Math.max(0, txResult.weighted_violations - proctoringCfg.freeWarnings) *
          proctoringCfg.penaltyPerViolation *
          100
      ) / 100;
    const eventWeight = countsAsViolation
      ? proctoringCfg.violationWeights[eventType as ViolationEventType] ?? 1
      : 0;

    res.json({
      ok: true,
      deduplicated: txResult.deduplicated,
      log_id: txResult.log_id,
      violation_count: txResult.violation_count,
      weighted_violations: txResult.weighted_violations,
      event_weight: eventWeight,
      is_flagged: txResult.is_flagged,
      action_triggered: txResult.action_triggered,
      auto_submit_reason: txResult.auto_submit_reason,
      submitted,
      free_warnings: proctoringCfg.freeWarnings,
      penalty_per_violation: proctoringCfg.penaltyPerViolation,
      violation_weights: proctoringCfg.violationWeights,
      auto_submit_enabled: proctoringCfg.autoSubmitEnabled,
      auto_submit_threshold: proctoringCfg.autoSubmitThreshold,
      current_penalty: currentPenalty,
    });
  });

  app.patch('/api/attempts/:id/behavior/:logId', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const attemptId = Number(req.params.id);
    const logId = Number(req.params.logId);
    const durationSec = Math.max(0, Math.min(86400, Math.round(Number(req.body?.duration_sec) || 0)));

    if (!Number.isInteger(attemptId) || attemptId <= 0 || !Number.isInteger(logId) || logId <= 0) {
      res.status(400).json({ error: 'Thông tin nhật ký không hợp lệ.' });
      return;
    }

    const row = db
      .prepare(
        `SELECT bl.id, bl.user_id, bl.attempt_id, a.status as attempt_status
         FROM behavior_logs bl
         JOIN attempts a ON a.id = bl.attempt_id
         WHERE bl.id = ? AND bl.attempt_id = ?`
      )
      .get(logId, attemptId) as { id: number; user_id: number; attempt_id: number; attempt_status: string } | undefined;

    if (!row || row.user_id !== req.user!.id) {
      res.status(403).json({ error: 'Không có quyền cập nhật nhật ký giám sát này.' });
      return;
    }
    if (row.attempt_status !== 'in_progress') {
      res.status(409).json({ error: 'Không thể cập nhật nhật ký sau khi đã nộp bài.' });
      return;
    }

    db.prepare('UPDATE behavior_logs SET duration_sec = ? WHERE id = ?').run(durationSec, logId);
    res.json({ ok: true, duration_sec: durationSec });
  });

  app.get('/api/my-attempts', requireAuth, requireRole('admin', 'student'), (req: AuthenticatedRequest, res: Response) => {
    const user = req.user!;
    const rows = db
      .prepare(
        `SELECT a.id, a.exam_id, a.started_at, a.deadline_at, a.submitted_at, a.score, a.raw_score, a.max_score, a.status,
                COALESCE(a.penalty_points, 0) as penalty_points, a.final_score_10,
                COALESCE(a.penalty_waived, 0) as penalty_waived, COALESCE(a.admin_adjusted, 0) as admin_adjusted,
                COALESCE(a.violation_count, 0) as violation_count,
                e.title as exam_title, e.allow_review, e.review_mode, e.score_mode, e.pass_score, e.end_at as exam_end_at,
                COALESCE(e.show_score_after_submit, 1) as show_score_after_submit,
                COALESCE(e.require_fullscreen, 1) as require_fullscreen,
                s.name as subject_name
         FROM attempts a
         JOIN exams e ON e.id = a.exam_id
         JOIN subjects s ON s.id = e.subject_id
         WHERE a.user_id = ?
         ORDER BY a.id DESC`
      )
      .all(user.id) as Array<Record<string, unknown>>;

    // Compute per-exam official attempt & score according to each exam's score_mode
    const byExam = new Map<number, Array<AnnotatableAttemptRow>>();
    const examModeMap = new Map<number, ExamScoreMode>();
    const examHideMap = new Map<number, boolean>();
    for (const r of rows) {
      const eId = Number(r.exam_id);
      examModeMap.set(eId, parseScoreMode(r.score_mode));
      const hideScore = user.role === 'student' && Number(r.show_score_after_submit ?? 1) === 0;
      examHideMap.set(eId, hideScore);
      const list = byExam.get(eId) || [];
      list.push({
        id: Number(r.id),
        exam_id: eId,
        status: String(r.status || ''),
        score: r.score !== null && r.score !== undefined ? Number(r.score) : null,
        max_score: Number(r.max_score || 0),
        final_score_10: r.final_score_10 !== null && r.final_score_10 !== undefined ? Number(r.final_score_10) : null,
        started_at: String(r.started_at || ''),
        submitted_at: r.submitted_at ? String(r.submitted_at) : null,
      });
      byExam.set(eId, list);
    }

    const officialByExam = new Map<number, ReturnType<typeof computeOfficialSummaryForExamAttempts>>();
    for (const [eId, list] of byExam.entries()) {
      officialByExam.set(
        eId,
        computeOfficialSummaryForExamAttempts(list, examModeMap.get(eId) || 'highest', Boolean(examHideMap.get(eId)))
      );
    }

    const safeRows = rows.map((r) => {
      const eId = Number(r.exam_id);
      const hideScore = user.role === 'student' && r.status !== 'in_progress' && Number(r.show_score_after_submit ?? 1) === 0;
      const maxS = Number(r.max_score || 0);
      const rawS = r.raw_score !== null && r.raw_score !== undefined ? Number(r.raw_score) : r.score !== null ? Number(r.score) : null;
      const orig10 = rawS !== null && maxS > 0 ? Math.round(((rawS / maxS) * 10) * 100) / 100 : null;
      const final10 =
        r.final_score_10 !== null && r.final_score_10 !== undefined
          ? Number(r.final_score_10)
          : r.score !== null && maxS > 0
            ? Math.round(((Number(r.score) / maxS) * 10) * 100) / 100
            : null;
      const scoreMode = examModeMap.get(eId) || 'highest';
      const officialSummary = officialByExam.get(eId);
      const completedCount = (byExam.get(eId) || []).filter((a) => a.status !== 'in_progress').length;

      return {
        ...r,
        score: hideScore ? null : r.score,
        raw_score: hideScore ? null : rawS,
        original_score_10: hideScore ? null : orig10,
        final_score_10: hideScore ? null : final10,
        penalty_points: hideScore ? null : Number(r.penalty_points ?? 0),
        penalty_waived: Boolean(r.penalty_waived),
        admin_adjusted: Boolean(r.admin_adjusted),
        score_hidden: hideScore,
        exam_score_mode: scoreMode,
        is_official_attempt: !hideScore && r.status !== 'in_progress' && officialSummary?.officialAttemptId === Number(r.id),
        included_in_official_avg: !hideScore && r.status !== 'in_progress' && Boolean(officialSummary?.includedAttemptIds.has(Number(r.id))),
        official_score_10: hideScore ? null : (officialSummary?.officialScore10 ?? null),
        exam_completed_count: completedCount,
      };
    });

    res.json({ attempts: safeRows });
  });

  function extractWorkbookSheetGrids(workbook: ExcelJS.Workbook): SheetGrid[] {
    const sheets: SheetGrid[] = [];
    for (const ws of workbook.worksheets) {
      const rawRows: string[][] = [];
      let maxCol = 0;
      const maxRow = Math.max(ws.actualRowCount || 0, ws.rowCount || 0);
      const colLimit = Math.max(ws.actualColumnCount || 0, ws.columnCount || 0);

      for (let r = 1; r <= maxRow; r++) {
        const row = ws.getRow(r);
        const rowColCount = Math.max(colLimit, row.cellCount || 0);
        const cells: string[] = [];
        let lastNonEmpty = -1;
        for (let c = 1; c <= rowColCount; c++) {
          const val = extractExcelCellText(row.getCell(c)).trim();
          cells.push(val);
          if (val.length > 0) lastNonEmpty = c;
        }
        if (lastNonEmpty > maxCol) maxCol = lastNonEmpty;
        rawRows.push(cells);
      }

      // Trim leading & trailing completely empty rows, keeping internal rows intact for layout detection
      let startRow = 0;
      while (startRow < rawRows.length && rawRows[startRow].every((v) => v.length === 0)) {
        startRow++;
      }
      let endRow = rawRows.length - 1;
      while (endRow >= startRow && rawRows[endRow].every((v) => v.length === 0)) {
        endRow--;
      }

      const trimmedGrid =
        startRow <= endRow
          ? rawRows.slice(startRow, endRow + 1).map((r) => r.slice(0, maxCol))
          : [];

      const firstFiveCells: string[] = [];
      let nonEmptyRowCount = 0;
      for (const r of trimmedGrid) {
        if (r.some((v) => v.length > 0)) nonEmptyRowCount++;
        for (const c of r) {
          if (c.length > 0 && firstFiveCells.length < 5) {
            firstFiveCells.push(c);
          }
        }
      }

      sheets.push({
        sheetName: ws.name || `Sheet${sheets.length + 1}`,
        rowCount: nonEmptyRowCount,
        colCount: maxCol,
        firstFiveCells,
        grid: trimmedGrid,
      });
    }
    return sheets;
  }

  async function extractAndAnalyzeWordExcel(
    wordFile: Express.Multer.File,
    excelFile: Express.Multer.File,
    requestedExamCode?: string
  ): Promise<AnalyzeWordExcelResult> {
    const fail = (fatalError: string): AnalyzeWordExcelResult => ({
      items: [],
      errors: [],
      totalWordCount: 0,
      validCount: 0,
      matchedAnswerCount: 0,
      fatalError,
    });

    const wordFilename = decodeUploadedFilename(wordFile.originalname);
    const wordExt = path.extname(wordFilename).toLowerCase();
    if (wordExt !== '.docx') {
      return fail('Tệp đề câu hỏi phải có định dạng Word (.docx).');
    }

    const excelExt = path.extname(decodeUploadedFilename(excelFile.originalname)).toLowerCase();
    const wordValid = await validateWordOrExcelBinary(wordFile.buffer, 'docx');
    if (!wordValid.ok) {
      return fail(wordValid.error);
    }

    if (excelExt === '.xls') {
      return fail(
        'Tệp Excel đang ở định dạng cũ (.xls). Vui lòng mở bằng Excel hoặc Google Sheets và lưu thành "Excel Workbook (.xlsx)" rồi tải lên lại.'
      );
    }
    if (excelExt !== '.xlsx') {
      return fail('Tệp đáp án phải có định dạng Excel (.xlsx).');
    }
    const excelValid = await validateWordOrExcelBinary(excelFile.buffer, 'xlsx');
    if (!excelValid.ok) {
      return fail(excelValid.error);
    }

    const wordText = await extractWordDocumentText(wordFile.buffer);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(excelFile.buffer as unknown as ArrayBuffer);
    const sheets = extractWorkbookSheetGrids(workbook);
    if (sheets.length === 0) {
      return fail('Tệp Excel đáp án không có sheet dữ liệu (0 hàng × 0 cột).');
    }

    return analyzeWordAndExcelWorkbook(wordText, sheets, {
      wordFilename,
      requestedExamCode,
    });
  }

  app.get('/api/question-images/:filename', (req, res: Response) => {
    const filename = typeof req.params.filename === 'string' ? req.params.filename : '';
    if (!/^[a-zA-Z0-9_]+\.(png|jpe?g|gif|webp|bmp)$/i.test(filename)) {
      res.status(400).json({ error: 'Tên tệp ảnh không hợp lệ.' });
      return;
    }
    const resolvedPath = path.resolve(QUESTION_IMAGES_DIR, filename);
    if (!resolvedPath.startsWith(QUESTION_IMAGES_DIR + path.sep) || !fs.existsSync(resolvedPath)) {
      res.status(404).json({ error: 'Không tìm thấy ảnh.' });
      return;
    }
    const ext = path.extname(filename).toLowerCase();
    const mimeMap: Record<string, string> = {
      '.png': 'image/png',
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.gif': 'image/gif',
      '.webp': 'image/webp',
      '.bmp': 'image/bmp',
    };
    res.setHeader('Content-Type', mimeMap[ext] || 'application/octet-stream');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.sendFile(resolvedPath);
  });

  app.post(
    '/api/exams/analyze-word-excel',
    requireAuth,
    requireRole('admin', 'teacher'),
    handleWordExcelPairUpload,
    async (req: AuthenticatedRequest, res: Response) => {
      const filesMap = (req.files || {}) as Record<string, Express.Multer.File[]>;
      const wordFile = filesMap.word_file?.[0];
      const excelFile = filesMap.excel_file?.[0];

      if (!wordFile) {
        res.status(400).json({ error: 'Vui lòng chọn tệp Word đề câu hỏi (.docx).' });
        return;
      }
      if (!excelFile) {
        res.status(400).json({ error: 'Vui lòng chọn tệp Excel đáp án (.xlsx).' });
        return;
      }

      try {
        const requestedExamCode = typeof req.body?.exam_code === 'string' ? req.body.exam_code.trim() : undefined;
        const result = await extractAndAnalyzeWordExcel(wordFile, excelFile, requestedExamCode);
        if (result.fatalError) {
          res.status(400).json({ error: result.fatalError });
          return;
        }
        res.json(result);
      } catch (err) {
        const rawMsg = err instanceof Error ? err.message : '';
        const friendly = /zip|central directory|corrupted|signature/i.test(rawMsg)
          ? 'Tệp Word (.docx) hoặc Excel (.xlsx) không đúng định dạng chuẩn hoặc bị hỏng.'
          : rawMsg || 'Không thể phân tích tệp Word và Excel.';
        res.status(400).json({ error: friendly });
      }
    }
  );

  // ---------------- TEACHER MATERIALS (WORD, EXCEL, PDF, CSV) ----------------
  app.get('/api/materials', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.user!;
    if (user.role === 'student') {
      const rows = db
        .prepare(
          `SELECT m.id, m.title, m.description, m.subject_id, m.class_id, m.original_name, m.file_ext, m.file_size, m.created_at,
                  s.name as subject_name, c.name as class_name, u.full_name as uploader_name
           FROM materials m
           LEFT JOIN subjects s ON s.id = m.subject_id
           LEFT JOIN classes c ON c.id = m.class_id
           JOIN users u ON u.id = m.uploaded_by
           ORDER BY m.id DESC`
        )
        .all() as Array<Record<string, unknown>>;
      const memberRows = db
        .prepare("SELECT class_id FROM class_members WHERE user_id = ? AND status = 'approved'")
        .all(user.id) as Array<{ class_id: number }>;
      const myClasses = new Set(memberRows.map((m) => m.class_id));
      const visible = rows.filter((r) => r.class_id === null || myClasses.has(Number(r.class_id)));
      res.json({ materials: visible });
      return;
    }

    const whereSql =
      user.role === 'admin'
        ? '1 = 1'
        : `(m.uploaded_by = ? OR EXISTS (SELECT 1 FROM resource_shares rs WHERE rs.resource_type = 'material' AND rs.resource_id = m.id AND rs.target_user_id = ?))`;
    const params = user.role === 'admin' ? [] : [user.id, user.id];

    const rows = db
      .prepare(
        `SELECT m.id, m.title, m.description, m.subject_id, m.class_id, m.uploaded_by, m.original_name, m.file_ext, m.file_size, m.created_at,
                s.name as subject_name, c.name as class_name, c.code as class_code, u.full_name as uploader_name
         FROM materials m
         LEFT JOIN subjects s ON s.id = m.subject_id
         LEFT JOIN classes c ON c.id = m.class_id
         JOIN users u ON u.id = m.uploaded_by
         WHERE ${whereSql}
         ORDER BY m.id DESC`
      )
      .all(...params) as Array<Record<string, unknown>>;

    const shareMap = new Map<number, ResourcePermission>();
    if (user.role === 'teacher') {
      const shareRows = db
        .prepare("SELECT resource_id, permission FROM resource_shares WHERE resource_type = 'material' AND target_user_id = ?")
        .all(user.id) as Array<{ resource_id: number; permission: 'view' | 'edit' }>;
      for (const s of shareRows) {
        shareMap.set(s.resource_id, s.permission);
      }
    }
    const shareCountMap = getResourceShareCountMap('material');

    const enriched = rows.map((m) => {
      const mId = Number(m.id);
      const isOwner = Number(m.uploaded_by) === user.id;
      const perm: ResourcePermission =
        user.role === 'admin' || isOwner ? 'owner' : (shareMap.get(mId) || 'view');
      return {
        ...m,
        is_owner: user.role === 'admin' || isOwner,
        permission: perm,
        shared_count: user.role === 'admin' || isOwner ? (shareCountMap.get(mId) || 0) : 0,
      };
    });

    res.json({ materials: enriched });
  });

  app.post(
    '/api/materials',
    requireAuth,
    requireRole('admin', 'teacher'),
    handleSingleFileUpload,
    (req: AuthenticatedRequest, res: Response) => {
      if (!req.file) {
        res.status(400).json({ error: 'Vui lòng chọn tệp tài liệu để tải lên.' });
        return;
      }

      const originalName = decodeUploadedFilename(req.file.originalname);
      const ext = path.extname(originalName).toLowerCase();
      if (!ALLOWED_MATERIAL_EXTS.has(ext)) {
        res.status(400).json({
          error: 'Định dạng không hỗ trợ. Chỉ chấp nhận Word (.doc, .docx), Excel (.xls, .xlsx), PDF (.pdf) hoặc CSV (.csv).',
        });
        return;
      }

      const title = typeof req.body?.title === 'string' && req.body.title.trim()
        ? req.body.title.trim()
        : path.basename(originalName, ext);
      const description = typeof req.body?.description === 'string' ? req.body.description.trim() : '';
      const subjectId = req.body?.subject_id ? Number(req.body.subject_id) : null;
      const classId = req.body?.class_id ? Number(req.body.class_id) : null;

      if (classId && Number.isInteger(classId) && req.user!.role === 'teacher') {
        const cls = getClassRecord(classId);
        if (!cls) {
          res.status(404).json({ error: 'Không tìm thấy lớp học được chọn.' });
          return;
        }
        if (!canManageClass(req.user!, cls)) {
          res.status(403).json({ error: 'Bạn không có quyền tải tài liệu vào lớp của giáo viên khác.' });
          return;
        }
      }

      if (!fs.existsSync(UPLOADS_DIR)) {
        fs.mkdirSync(UPLOADS_DIR, { recursive: true });
      }

      const storedName = `${crypto.randomUUID()}${ext}`;
      const targetPath = path.resolve(UPLOADS_DIR, storedName);
      if (!targetPath.startsWith(UPLOADS_DIR + path.sep)) {
        res.status(400).json({ error: 'Đường dẫn lưu tệp không hợp lệ.' });
        return;
      }

      fs.writeFileSync(targetPath, req.file.buffer);

      const info = db
        .prepare(
          `INSERT INTO materials (title, description, subject_id, class_id, original_name, stored_name, mime_type, file_ext, file_size, uploaded_by)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          title,
          description,
          subjectId && Number.isInteger(subjectId) ? subjectId : null,
          classId && Number.isInteger(classId) ? classId : null,
          originalName,
          storedName,
          req.file.mimetype || 'application/octet-stream',
          ext,
          req.file.size,
          req.user!.id
        );

      const created = db.prepare('SELECT id, title, original_name, file_ext, file_size, created_at FROM materials WHERE id = ?').get(info.lastInsertRowid);
      res.status(201).json({ material: created });
    }
  );

  app.get('/api/materials/:id/download', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) {
      res.status(400).json({ error: 'ID tài liệu không hợp lệ.' });
      return;
    }

    const row = db
      .prepare('SELECT id, class_id, uploaded_by, original_name, stored_name, mime_type FROM materials WHERE id = ?')
      .get(id) as
      | { id: number; class_id: number | null; uploaded_by: number; original_name: string; stored_name: string; mime_type: string }
      | undefined;

    if (!row) {
      res.status(404).json({ error: 'Không tìm thấy tài liệu.' });
      return;
    }

    if (req.user!.role === 'student') {
      if (row.class_id !== null) {
        const member = db
          .prepare("SELECT 1 FROM class_members WHERE class_id = ? AND user_id = ? AND status = 'approved'")
          .get(row.class_id, req.user!.id);
        if (!member) {
          res.status(403).json({ error: 'Bạn không thuộc lớp học được cấp quyền tải tài liệu này.' });
          return;
        }
      }
    } else if (req.user!.role === 'teacher') {
      const perm = getResourcePermission(req.user!, 'material', row.id, row.uploaded_by);
      let allowed = canViewResource(perm);
      if (!allowed && row.class_id !== null) {
        const cls = getClassRecord(row.class_id);
        if (cls && canAccessClass(req.user!, cls)) {
          allowed = true;
        }
      }
      if (!allowed) {
        res.status(403).json({ error: 'Bạn không có quyền tải tài liệu thuộc sở hữu của giáo viên khác.' });
        return;
      }
    }

    const resolvedPath = path.resolve(UPLOADS_DIR, row.stored_name);
    if (!resolvedPath.startsWith(UPLOADS_DIR + path.sep) || !fs.existsSync(resolvedPath)) {
      res.status(404).json({ error: 'Tệp tài liệu không tồn tại trên máy chủ.' });
      return;
    }

    const safeName = row.original_name.replace(/[\r\n"]/g, '_');
    res.setHeader('Content-Type', row.mime_type || 'application/octet-stream');
    res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(safeName)}"; filename*=UTF-8''${encodeURIComponent(safeName)}`);
    res.sendFile(resolvedPath);
  });

  app.delete('/api/materials/:id', requireAuth, requireRole('admin', 'teacher'), (req: AuthenticatedRequest, res: Response) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) {
      res.status(400).json({ error: 'ID tài liệu không hợp lệ.' });
      return;
    }

    const row = db.prepare('SELECT id, uploaded_by, stored_name FROM materials WHERE id = ?').get(id) as
      | { id: number; uploaded_by: number; stored_name: string }
      | undefined;
    if (!row) {
      res.status(404).json({ error: 'Không tìm thấy tài liệu.' });
      return;
    }
    const perm = getResourcePermission(req.user!, 'material', row.id, row.uploaded_by);
    if (!canOwnOrAdminResource(perm)) {
      res.status(403).json({ error: 'Chỉ người đăng tài liệu hoặc quản trị viên mới có quyền xóa tài liệu này.' });
      return;
    }

    const resolvedPath = path.resolve(UPLOADS_DIR, row.stored_name);
    if (resolvedPath.startsWith(UPLOADS_DIR + path.sep) && fs.existsSync(resolvedPath)) {
      fs.unlinkSync(resolvedPath);
    }

    db.transaction(() => {
      db.prepare('DELETE FROM materials WHERE id = ?').run(id);
      cleanupResourceShares('material', id);
    })();
    res.json({ ok: true });
  });
}
