import katex from 'katex';
import type { AnalyzedWordExcelItem } from '../../shared/wordExcelAnalyzer.ts';
import { isOptionBasedQuestionType, normalizeQuestionTypeClient } from './questionTypes.ts';

export function validateLatexString(
  rawText: string
): { ok: true } | { ok: false; reason: 'unclosed' | 'syntax'; detail?: string } {
  const input = rawText || '';
  if (!input) return { ok: true };

  let idx = 0;
  while (idx < input.length) {
    if (input[idx] === '\\') {
      const next = input[idx + 1];
      if (next === '(') {
        const end = input.indexOf('\\)', idx + 2);
        if (end === -1) return { ok: false, reason: 'unclosed' };
        const expr = input.slice(idx + 2, end).trim();
        if (!expr) return { ok: false, reason: 'unclosed' };
        try {
          katex.renderToString(expr, { displayMode: false, throwOnError: true, trust: false, strict: false });
        } catch (err) {
          return {
            ok: false,
            reason: 'syntax',
            detail: err instanceof Error ? err.message.replace(/^KaTeX parse error:\s*/i, '') : 'KaTeX',
          };
        }
        idx = end + 2;
        continue;
      }
      if (next === '[') {
        const end = input.indexOf('\\]', idx + 2);
        if (end === -1) return { ok: false, reason: 'unclosed' };
        const expr = input.slice(idx + 2, end).trim();
        if (!expr) return { ok: false, reason: 'unclosed' };
        try {
          katex.renderToString(expr, { displayMode: true, throwOnError: true, trust: false, strict: false });
        } catch (err) {
          return {
            ok: false,
            reason: 'syntax',
            detail: err instanceof Error ? err.message.replace(/^KaTeX parse error:\s*/i, '') : 'KaTeX',
          };
        }
        idx = end + 2;
        continue;
      }
      idx += 2;
      continue;
    }

    if (input[idx] === '$') {
      const isDisplay = input[idx + 1] === '$';
      const delim = isDisplay ? '$$' : '$';
      const start = idx + delim.length;
      let end = -1;
      let scan = start;
      while (scan < input.length) {
        if (input[scan] === '\\') {
          scan += 2;
          continue;
        }
        if (isDisplay) {
          if (input[scan] === '$' && input[scan + 1] === '$') {
            end = scan;
            break;
          }
        } else {
          if (input[scan] === '\n') {
            return { ok: false, reason: 'unclosed' };
          }
          if (input[scan] === '$') {
            end = scan;
            break;
          }
        }
        scan += 1;
      }
      if (end === -1) return { ok: false, reason: 'unclosed' };
      const expr = input.slice(start, end).trim();
      if (!expr) return { ok: false, reason: 'unclosed' };
      try {
        katex.renderToString(expr, { displayMode: isDisplay, throwOnError: true, trust: false, strict: false });
      } catch (err) {
        return {
          ok: false,
          reason: 'syntax',
          detail: err instanceof Error ? err.message.replace(/^KaTeX parse error:\s*/i, '') : 'KaTeX',
        };
      }
      idx = end + delim.length;
      continue;
    }

    idx += 1;
  }

  return { ok: true };
}

const ANOMALY_MAX_OPTION_CHARS = 300;
const LEAKED_SECTION_OR_Q_REGEX =
  /(?:\b(?:phần|phan)\s*(?:[ivxlcdm]{1,4}\b|\d+\b|:|\.)|\b(?:câu|cau)\s*\d+\s*[:.)\-]?|\b(?:phần|câu)\s+(?:trắc\s+nghiệm|đúng\s*[\/\\-]?\s*sai|trả\s+lời\s+ngắn|tự\s+luận))/i;

export function getItemValidationErrors(
  item: AnalyzedWordExcelItem,
  qNum: number,
  t: (key: string, params?: Record<string, string | number>) => string
): { blockingErrors: string[]; warnings: string[] } {
  const blockingErrors: string[] = [];
  const warnings: string[] = [];

  const qt = normalizeQuestionTypeClient(item.questionType);
  const partNum = item.partNumber ?? 1;
  const numLabel = partNum > 1 ? `${qNum} (Phần ${partNum})` : qNum;
  const nonEmptyOptions = item.options.filter((o) => o.text.trim().length > 0);
  if (!item.content.trim()) {
    blockingErrors.push(t('classes.classExams.uploadWizard.step2.missingPromptError', { num: numLabel }));
  }

  if (qt === 'single_choice' || qt === 'true_false') {
    if (nonEmptyOptions.length < 2) {
      blockingErrors.push(t('classes.classExams.uploadWizard.step2.tooFewOptionsError', { num: numLabel }));
    } else if (qt === 'single_choice' && nonEmptyOptions.length !== 4) {
      warnings.push(
        t('classes.classExams.uploadWizard.step2.optionCountWarning', {
          num: numLabel,
          count: nonEmptyOptions.length,
        })
      );
    }
    const correctCount = nonEmptyOptions.filter((o) => o.isCorrect).length;
    if (!item.hasConfirmedAnswer || correctCount !== 1) {
      blockingErrors.push(t('classes.classExams.uploadWizard.step2.missingCorrectError', { num: numLabel }));
    }
    for (const opt of nonEmptyOptions) {
      if (opt.text.length > ANOMALY_MAX_OPTION_CHARS) {
        warnings.push(
          t('classes.classExams.uploadWizard.step2.optionTooLongWarning', {
            num: numLabel,
            key: opt.key,
            count: opt.text.length,
          })
        );
      }
      if (LEAKED_SECTION_OR_Q_REGEX.test(opt.text)) {
        warnings.push(
          t('classes.classExams.uploadWizard.step2.optionLeakedKeywordWarning', {
            num: numLabel,
            key: opt.key,
          })
        );
      }
    }
  } else if (qt === 'multiple_choice') {
    if (nonEmptyOptions.length < 2) {
      blockingErrors.push(t('classes.classExams.uploadWizard.step2.tooFewOptionsError', { num: numLabel }));
    }
    const correctCount = nonEmptyOptions.filter((o) => o.isCorrect).length;
    if (!item.hasConfirmedAnswer || correctCount < 1) {
      blockingErrors.push(t('classes.classExams.uploadWizard.step2.missingCorrectError', { num: numLabel }));
    }
    for (const opt of nonEmptyOptions) {
      if (opt.text.length > ANOMALY_MAX_OPTION_CHARS) {
        warnings.push(
          t('classes.classExams.uploadWizard.step2.optionTooLongWarning', {
            num: numLabel,
            key: opt.key,
            count: opt.text.length,
          })
        );
      }
      if (LEAKED_SECTION_OR_Q_REGEX.test(opt.text)) {
        warnings.push(
          t('classes.classExams.uploadWizard.step2.optionLeakedKeywordWarning', {
            num: numLabel,
            key: opt.key,
          })
        );
      }
    }
  } else if (qt === 'true_false_group') {
    const statements = item.answerConfig?.statements || [];
    if (statements.length !== 4 || statements.some((s) => !s.text.trim())) {
      blockingErrors.push(t('classes.classExams.uploadWizard.step2.tooFewOptionsError', { num: numLabel }));
    } else if (!item.hasConfirmedAnswer || !statements.every((s) => typeof s.correct === 'boolean')) {
      blockingErrors.push(t('classes.classExams.uploadWizard.step2.missingCorrectError', { num: numLabel }));
    }
    for (const st of statements) {
      if (!st.text.trim()) continue;
      if (st.text.length > ANOMALY_MAX_OPTION_CHARS) {
        warnings.push(
          t('classes.classExams.uploadWizard.step2.optionTooLongWarning', {
            num: numLabel,
            key: `${st.key})`,
            count: st.text.length,
          })
        );
      }
      if (LEAKED_SECTION_OR_Q_REGEX.test(st.text)) {
        warnings.push(
          t('classes.classExams.uploadWizard.step2.optionLeakedKeywordWarning', {
            num: numLabel,
            key: `${st.key})`,
          })
        );
      }
    }
  } else if (qt === 'fill_blank') {
    const blanks = item.answerConfig?.blanks || [];
    const hasInvalidBlank =
      !item.hasConfirmedAnswer ||
      blanks.length === 0 ||
      blanks.some((b) => !b.answers || !b.answers.some((a) => a.trim()));
    if (hasInvalidBlank) {
      blockingErrors.push(t('classes.classExams.uploadWizard.step2.missingCorrectError', { num: numLabel }));
    }
  } else if (qt === 'short_answer') {
    const accepted = item.answerConfig?.accepted_answers || [];
    if (!item.hasConfirmedAnswer || !accepted.some((a) => a.trim())) {
      blockingErrors.push(t('classes.classExams.uploadWizard.step2.missingCorrectError', { num: numLabel }));
    }
  }

  const textsToCheck = [
    item.content,
    ...(isOptionBasedQuestionType(qt) ? nonEmptyOptions.map((o) => o.text) : []),
    ...(qt === 'true_false_group' ? (item.answerConfig?.statements || []).map((s) => s.text) : []),
    item.explanation || '',
    item.answerConfig?.sample_answer || '',
  ];
  for (const txt of textsToCheck) {
    const check = validateLatexString(txt);
    if (!check.ok) {
      if (check.reason === 'unclosed') {
        blockingErrors.push(t('classes.classExams.uploadWizard.step2.katexUnclosedError', { num: numLabel }));
      } else {
        blockingErrors.push(
          t('classes.classExams.uploadWizard.step2.katexSyntaxError', {
            num: numLabel,
            detail: check.detail || 'KaTeX',
          })
        );
      }
      break;
    }
  }

  // Merge non-blocking parser warnings cleanly (avoid duplicating blocking errors or dynamic checks above)
  const extraParserWarnings = (item.warnings || []).filter(
    (w) =>
      w &&
      !blockingErrors.includes(w) &&
      !/quá dài|chứa từ khóa|Số đáp án là|Số ý Đúng\/Sai là|thiếu đáp án|chưa chọn đúng Mã đề|không tìm thấy Mã đề/i.test(
        w
      )
  );
  for (const pw of extraParserWarnings) {
    if (!warnings.includes(pw)) warnings.push(pw);
  }

  if (item.hasBlockingError && blockingErrors.length === 0 && item.warning) {
    blockingErrors.push(item.warning);
  } else if (!item.hasBlockingError && item.warning && (!item.warnings || item.warnings.length === 0)) {
    if (!warnings.includes(item.warning)) {
      warnings.push(item.warning);
    }
  }

  return { blockingErrors, warnings };
}
