import type { AttemptQuestion, Question, QuestionAnswerConfig, QuestionType } from '../types.ts';

export const ALL_QUESTION_TYPES: QuestionType[] = [
  'single_choice',
  'multiple_choice',
  'true_false',
  'true_false_group',
  'fill_blank',
  'short_answer',
  'essay',
];

export const OPTION_BASED_TYPES: QuestionType[] = [
  'single_choice',
  'multiple_choice',
  'true_false',
];

export function normalizeQuestionTypeClient(raw?: string | null): QuestionType {
  switch (raw) {
    case 'multiple_choice':
    case 'true_false':
    case 'true_false_group':
    case 'fill_blank':
    case 'short_answer':
    case 'essay':
      return raw;
    case 'single_choice':
    default:
      return 'single_choice';
  }
}

export function isOptionBasedQuestionType(raw?: string | null): boolean {
  const qt = normalizeQuestionTypeClient(raw);
  return qt === 'single_choice' || qt === 'multiple_choice' || qt === 'true_false';
}

export function countBlankMarkers(content: string): number {
  const matches = (content || '').match(/\[_{2,}\]/g);
  return matches ? matches.length : 0;
}

export function splitFillBlankSegments(content: string): string[] {
  return (content || '').split(/\[_{2,}\]/g);
}

export function parseFillBlankAnswerText(rawText: string | undefined, expectedCount: number): string[] {
  const parts = (rawText || '').split('|||');
  const count = Math.max(1, expectedCount);
  const result: string[] = [];
  for (let i = 0; i < count; i++) {
    result.push(parts[i] ?? '');
  }
  return result;
}

export function serializeFillBlankValues(values: string[]): string {
  return values.map((v) => v.replace(/\|\|\|/g, '|')).join('|||');
}

export function getQuestionBlankCount(q: Pick<Question, 'content' | 'answer_config'> | Pick<AttemptQuestion, 'content' | 'answer_config'>): number {
  const cfgCount = q.answer_config?.blank_count ?? q.answer_config?.blanks?.length ?? 0;
  const markerCount = countBlankMarkers(q.content || '');
  return Math.max(1, cfgCount || markerCount || 1);
}

export function normalizeAnswerConfigForView(cfg?: QuestionAnswerConfig | null): QuestionAnswerConfig {
  if (!cfg || typeof cfg !== 'object') return {};
  return {
    accepted_answers: Array.isArray(cfg.accepted_answers) ? cfg.accepted_answers : [],
    blanks: Array.isArray(cfg.blanks) ? cfg.blanks : [],
    case_sensitive: Boolean(cfg.case_sensitive),
    sample_answer: typeof cfg.sample_answer === 'string' ? cfg.sample_answer : '',
    blank_count: typeof cfg.blank_count === 'number' ? cfg.blank_count : undefined,
    statements: Array.isArray(cfg.statements) ? cfg.statements : undefined,
    partial_weights: Array.isArray(cfg.partial_weights) ? cfg.partial_weights : undefined,
    section_header: typeof cfg.section_header === 'string' ? cfg.section_header : undefined,
  };
}

export function parseTrueFalseAnswers(q: {
  true_false_answers?: (boolean | null)[];
  answer_text?: string;
}): [boolean | null, boolean | null, boolean | null, boolean | null] {
  if (Array.isArray(q.true_false_answers) && q.true_false_answers.length === 4) {
    return [0, 1, 2, 3].map((i) =>
      typeof q.true_false_answers![i] === 'boolean' ? q.true_false_answers![i] : null
    ) as [boolean | null, boolean | null, boolean | null, boolean | null];
  }
  const raw = (q.answer_text || '').trim();
  if (raw.startsWith('[')) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return [0, 1, 2, 3].map((i) => (typeof parsed[i] === 'boolean' ? parsed[i] : null)) as [
          boolean | null,
          boolean | null,
          boolean | null,
          boolean | null,
        ];
      }
    } catch {
      // fall through
    }
  }
  return [null, null, null, null];
}

export function isAttemptQuestionAnswered(q: {
  question_type?: QuestionType;
  selected_option_id?: number | null;
  selected_option_ids?: number[];
  answer_text?: string;
  true_false_answers?: (boolean | null)[];
}): boolean {
  const qt = normalizeQuestionTypeClient(q.question_type);
  if (qt === 'single_choice' || qt === 'true_false') {
    return q.selected_option_id !== null && q.selected_option_id !== undefined;
  }
  if (qt === 'multiple_choice') {
    return Array.isArray(q.selected_option_ids) && q.selected_option_ids.length > 0;
  }
  if (qt === 'true_false_group') {
    return parseTrueFalseAnswers(q).every((v) => typeof v === 'boolean');
  }
  if (qt === 'fill_blank') {
    return (q.answer_text || '')
      .split('|||')
      .some((part) => part.trim().length > 0);
  }
  return (q.answer_text || '').trim().length > 0;
}

export function isAttemptQuestionPartiallyAnswered(q: {
  question_type?: QuestionType;
  answer_text?: string;
  true_false_answers?: (boolean | null)[];
}): boolean {
  const qt = normalizeQuestionTypeClient(q.question_type);
  if (qt !== 'true_false_group') return false;
  const vals = parseTrueFalseAnswers(q);
  const chosenCount = vals.filter((v) => typeof v === 'boolean').length;
  return chosenCount > 0 && chosenCount < 4;
}

export function getQuestionTypeBadgeClasses(raw?: string | null): string {
  const qt = normalizeQuestionTypeClient(raw);
  switch (qt) {
    case 'single_choice':
      return 'bg-blue-50 text-blue-700 border-blue-200';
    case 'multiple_choice':
      return 'bg-indigo-50 text-indigo-700 border-indigo-200';
    case 'true_false':
      return 'bg-emerald-50 text-emerald-700 border-emerald-200';
    case 'true_false_group':
      return 'bg-teal-50 text-teal-700 border-teal-200';
    case 'fill_blank':
      return 'bg-amber-50 text-amber-800 border-amber-200';
    case 'short_answer':
      return 'bg-violet-50 text-violet-700 border-violet-200';
    case 'essay':
      return 'bg-slate-100 text-slate-700 border-slate-300';
  }
}
