import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  Image as ImageIcon,
  Plus,
  Shuffle,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useTranslation } from '../i18n/index.tsx';
import { apiFetch, apiUpload } from '../lib/api.ts';
import { resolveAssetUrl } from '../lib/basePath.ts';
import {
  ALL_QUESTION_TYPES,
  countBlankMarkers,
  normalizeAnswerConfigForView,
  normalizeQuestionTypeClient,
} from '../lib/questionTypes.ts';
import type { Question, QuestionType, Subject } from '../types.ts';
import { MathText } from './MathText.tsx';

interface EditableOption {
  content: string;
  is_correct: boolean;
}

interface QuestionFormModalProps {
  open: boolean;
  question: Question | null;
  subjects?: Subject[];
  defaultSubjectId?: number;
  examId?: number;
  onSaveLocal?: (saved: Question, mode: 'create' | 'edit') => void;
  onClose: () => void;
  onSaved?: (saved: Question, mode: 'create' | 'edit') => void;
}

const MATH_SNIPPETS: Array<{ label: string; snippet: string }> = [
  { label: 'x²', snippet: '$x^2$' },
  { label: 'a/b', snippet: '$\\frac{a}{b}$' },
  { label: '√x', snippet: '$\\sqrt{x}$' },
  { label: '∫', snippet: '$\\int_{a}^{b} f(x)\\,dx$' },
  { label: '∑', snippet: '$\\sum_{i=1}^{n} a_i$' },
  { label: 'lim', snippet: '$\\lim_{x \\to 0}$' },
  { label: 'π / α', snippet: '$\\pi$' },
  { label: '≤ / ≠', snippet: '$\\le$' },
  { label: '$$...$$', snippet: '\n$$\n\n$$\n' },
];

function buildInitialOptions(q: Question | null, qt: QuestionType): EditableOption[] {
  if (q && q.options && q.options.length > 0 && (qt === 'single_choice' || qt === 'multiple_choice' || qt === 'true_false')) {
    return q.options.map((o) => ({
      content: o.content || '',
      is_correct: Boolean(o.is_correct),
    }));
  }
  if (qt === 'true_false') {
    return [
      { content: 'Đúng', is_correct: true },
      { content: 'Sai', is_correct: false },
    ];
  }
  return [
    { content: '', is_correct: true },
    { content: '', is_correct: false },
    { content: '', is_correct: false },
    { content: '', is_correct: false },
  ];
}

export const QuestionFormModal: React.FC<QuestionFormModalProps> = ({
  open,
  question,
  subjects = [],
  defaultSubjectId,
  examId,
  onSaveLocal,
  onClose,
  onSaved,
}) => {
  const { t, translateError } = useTranslation();
  const contentTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);

  const isEdit = Boolean(question);
  const isExamMode = Boolean(examId || onSaveLocal);
  const [subjectId, setSubjectId] = useState<string>('');
  const [points, setPoints] = useState<string>('1');
  const [topic, setTopic] = useState<string>('');
  const [difficulty, setDifficulty] = useState<'easy' | 'medium' | 'hard'>('medium');
  const [questionType, setQuestionType] = useState<QuestionType>('single_choice');
  const [content, setContent] = useState<string>('');
  const [imageUrl, setImageUrl] = useState<string>('');
  const [explanation, setExplanation] = useState<string>('');

  // Choice options (single_choice, multiple_choice, true_false)
  const [options, setOptions] = useState<EditableOption[]>([
    { content: '', is_correct: true },
    { content: '', is_correct: false },
    { content: '', is_correct: false },
    { content: '', is_correct: false },
  ]);

  // Fill blank
  const [blanksText, setBlanksText] = useState<string[]>(['']);
  const [caseSensitive, setCaseSensitive] = useState<boolean>(false);

  // Short answer
  const [shortAnswerText, setShortAnswerText] = useState<string>('');

  // Essay
  const [essaySampleAnswer, setEssaySampleAnswer] = useState<string>('');

  // True/False group (4 sub-statements a, b, c, d + 10/25/50/100% partial weights)
  const [tfStatements, setTfStatements] = useState<
    Array<{ key: 'a' | 'b' | 'c' | 'd'; text: string; correct: boolean }>
  >([
    { key: 'a', text: '', correct: true },
    { key: 'b', text: '', correct: false },
    { key: 'c', text: '', correct: true },
    { key: 'd', text: '', correct: false },
  ]);
  const [tfWeightsPct, setTfWeightsPct] = useState<[string, string, string, string]>(['10', '25', '50', '100']);
  const [sectionHeader, setSectionHeader] = useState<string>('');

  const [uploadingImage, setUploadingImage] = useState<boolean>(false);
  const [saving, setSaving] = useState<boolean>(false);
  const [error, setError] = useState<string>('');

  useEffect(() => {
    if (!open) return;
    setError('');
    if (question) {
      const qt = normalizeQuestionTypeClient(question.question_type);
      const cfg = normalizeAnswerConfigForView(question.answer_config);
      setSubjectId(question.subject_id ? String(question.subject_id) : '');
      setPoints(String(question.points ?? 1));
      setTopic(question.topic || '');
      setDifficulty(question.difficulty || 'medium');
      setQuestionType(qt);
      setContent(question.content || '');
      setImageUrl(question.image_url || '');
      setExplanation(question.explanation || '');
      setOptions(buildInitialOptions(question, qt));
      setBlanksText(
        cfg.blanks && cfg.blanks.length > 0
          ? cfg.blanks.map((b) => (b.answers || []).join(' | '))
          : ['']
      );
      setCaseSensitive(Boolean(cfg.case_sensitive));
      setShortAnswerText(
        cfg.accepted_answers && cfg.accepted_answers.length > 0
          ? cfg.accepted_answers.join('\n')
          : ''
      );
      setEssaySampleAnswer(cfg.sample_answer || '');
      const keys: Array<'a' | 'b' | 'c' | 'd'> = ['a', 'b', 'c', 'd'];
      const existingSt = cfg.statements || [];
      setTfStatements(
        keys.map((k, idx) => ({
          key: k,
          text: existingSt[idx]?.text || '',
          correct: typeof existingSt[idx]?.correct === 'boolean' ? Boolean(existingSt[idx].correct) : idx % 2 === 0,
        }))
      );
      const pw = cfg.partial_weights && cfg.partial_weights.length === 4 ? cfg.partial_weights : [0.1, 0.25, 0.5, 1];
      setTfWeightsPct([
        String(Math.round(pw[0] * 10000) / 100),
        String(Math.round(pw[1] * 10000) / 100),
        String(Math.round(pw[2] * 10000) / 100),
        String(Math.round(pw[3] * 10000) / 100),
      ]);
      setSectionHeader(cfg.section_header || '');
    } else {
      const initialSub =
        defaultSubjectId || (subjects.length > 0 ? subjects[0].id : 0);
      setSubjectId(initialSub ? String(initialSub) : '');
      setPoints('1');
      setTopic('');
      setDifficulty('medium');
      setQuestionType('single_choice');
      setContent('');
      setImageUrl('');
      setExplanation('');
      setOptions(buildInitialOptions(null, 'single_choice'));
      setBlanksText(['']);
      setCaseSensitive(false);
      setShortAnswerText('');
      setEssaySampleAnswer('');
      setTfStatements([
        { key: 'a', text: '', correct: true },
        { key: 'b', text: '', correct: false },
        { key: 'c', text: '', correct: true },
        { key: 'd', text: '', correct: false },
      ]);
      setTfWeightsPct(['10', '25', '50', '100']);
      setSectionHeader('');
    }
  }, [open, question, defaultSubjectId, subjects]);

  if (!open) return null;

  const handleTypeChange = (nextType: QuestionType) => {
    setError('');
    setQuestionType(nextType);

    if (nextType === 'true_false') {
      const hasTrueFalse =
        options.length === 2 &&
        options.some((o) => o.content.trim().length > 0);
      if (hasTrueFalse) {
        const firstCorrectIdx = options.findIndex((o) => o.is_correct);
        const safeIdx = firstCorrectIdx >= 0 ? firstCorrectIdx : 0;
        setOptions(
          options.slice(0, 2).map((o, i) => ({
            content: o.content || (i === 0 ? t('questionBank.types.true_false').split('/')[0].trim() : 'Sai'),
            is_correct: i === safeIdx,
          }))
        );
      } else {
        setOptions([
          { content: 'Đúng', is_correct: true },
          { content: 'Sai', is_correct: false },
        ]);
      }
      return;
    }

    if (nextType === 'single_choice') {
      setOptions((prev) => {
        const base =
          prev.length >= 2
            ? prev
            : [
                { content: '', is_correct: true },
                { content: '', is_correct: false },
                { content: '', is_correct: false },
                { content: '', is_correct: false },
              ];
        const firstCorrectIdx = base.findIndex((o) => o.is_correct);
        const safeIdx = firstCorrectIdx >= 0 ? firstCorrectIdx : 0;
        return base.map((o, i) => ({ ...o, is_correct: i === safeIdx }));
      });
      return;
    }

    if (nextType === 'multiple_choice') {
      setOptions((prev) =>
        prev.length >= 2
          ? prev
          : [
              { content: '', is_correct: true },
              { content: '', is_correct: false },
              { content: '', is_correct: false },
              { content: '', is_correct: false },
            ]
      );
      return;
    }

    if (nextType === 'true_false_group') {
      if (tfStatements.every((s) => !s.text.trim()) && options.some((o) => o.content.trim())) {
        const keys: Array<'a' | 'b' | 'c' | 'd'> = ['a', 'b', 'c', 'd'];
        setTfStatements(
          keys.map((k, idx) => ({
            key: k,
            text: options[idx]?.content || '',
            correct: Boolean(options[idx]?.is_correct),
          }))
        );
      }
      return;
    }

    if (nextType === 'fill_blank') {
      const markers = countBlankMarkers(content);
      if (markers > 0) {
        setBlanksText((prev) => {
          const next: string[] = [];
          for (let i = 0; i < markers; i++) {
            next.push(prev[i] ?? '');
          }
          return next;
        });
      } else if (blanksText.length === 0) {
        setBlanksText(['']);
      }
    }
  };

  const insertAtCursor = (snippet: string) => {
    const el = contentTextareaRef.current;
    if (!el) {
      setContent((prev) => (prev ? `${prev} ${snippet}` : snippet));
      return;
    }
    const start = el.selectionStart ?? content.length;
    const end = el.selectionEnd ?? content.length;
    const nextValue = content.slice(0, start) + snippet + content.slice(end);
    setContent(nextValue);

    if (questionType === 'fill_blank' && snippet.includes('[___]')) {
      const newCount = countBlankMarkers(nextValue);
      if (newCount > blanksText.length) {
        setBlanksText((prev) => {
          const next = [...prev];
          while (next.length < newCount) next.push('');
          return next;
        });
      }
    }

    requestAnimationFrame(() => {
      el.focus();
      const cursorPos = start + snippet.length;
      el.setSelectionRange(cursorPos, cursorPos);
    });
  };

  const handleUploadImageFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploadingImage(true);
    setError('');
    try {
      const fd = new FormData();
      fd.append('image', file);
      const res = await apiUpload<{ ok: boolean; image_url: string }>(
        '/api/exams/upload-image',
        fd
      );
      if (res?.image_url) {
        setImageUrl(res.image_url);
      }
    } catch (err) {
      setError(translateError(err, 'questionBank.errors.uploadImageFailed'));
    } finally {
      setUploadingImage(false);
    }
  };

  const handleToggleOptionCorrect = (idx: number) => {
    if (questionType === 'multiple_choice') {
      setOptions((prev) =>
        prev.map((o, i) => (i === idx ? { ...o, is_correct: !o.is_correct } : o))
      );
    } else {
      setOptions((prev) =>
        prev.map((o, i) => ({ ...o, is_correct: i === idx }))
      );
    }
  };

  const handleShuffleDraftOptions = () => {
    setOptions((prev) => {
      const copy = [...prev];
      for (let i = copy.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [copy[i], copy[j]] = [copy[j], copy[i]];
      }
      return copy;
    });
  };

  const handleSyncBlanksWithMarkers = () => {
    const markers = Math.max(1, countBlankMarkers(content));
    setBlanksText((prev) => {
      const next: string[] = [];
      for (let i = 0; i < markers; i++) {
        next.push(prev[i] ?? '');
      }
      return next;
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    const parsedSubjectId = Number(subjectId);
    if (!isExamMode && (!Number.isInteger(parsedSubjectId) || parsedSubjectId <= 0)) {
      setError(t('questionBank.formModal.validation.needSubject'));
      return;
    }

    const rawPoints = Number(String(points).replace(',', '.'));
    const parsedPoints = Number.isFinite(rawPoints) ? Math.round(rawPoints * 10000) / 10000 : 1;
    if (isExamMode && (!Number.isFinite(rawPoints) || parsedPoints < 0.01 || parsedPoints > 100)) {
      setError(t('questionBank.formModal.validation.needValidPoints'));
      return;
    }

    const trimmedContent = content.trim();
    if (!trimmedContent) {
      setError(t('questionBank.formModal.validation.needContent'));
      return;
    }

    let payloadOptions: EditableOption[] = [];
    let payloadAnswerConfig: Record<string, unknown> = {};

    if (
      questionType === 'single_choice' ||
      questionType === 'multiple_choice' ||
      questionType === 'true_false'
    ) {
      const validOpts = options
        .map((o) => ({ content: o.content.trim(), is_correct: Boolean(o.is_correct) }))
        .filter((o) => o.content.length > 0);
      if (validOpts.length < 2) {
        setError(t('questionBank.formModal.validation.needValidOptions'));
        return;
      }
      const correctCount = validOpts.filter((o) => o.is_correct).length;
      if (questionType === 'multiple_choice') {
        if (correctCount < 1) {
          setError(t('questionBank.formModal.validation.needMinOneCorrect'));
          return;
        }
      } else if (correctCount !== 1) {
        setError(t('questionBank.formModal.validation.needOneCorrect'));
        return;
      }
      payloadOptions = validOpts;
    } else if (questionType === 'true_false_group') {
      const cleanStatements = tfStatements.map((s) => ({
        key: s.key,
        text: s.text.trim(),
        correct: Boolean(s.correct),
      }));
      if (cleanStatements.some((s) => !s.text)) {
        setError(t('questionBank.formModal.validation.needAllTrueFalseStatements'));
        return;
      }
      const parsedWeights = tfWeightsPct.map((w) => {
        const n = Number(String(w).replace(',', '.'));
        if (!Number.isFinite(n)) return 0;
        return Math.round(Math.max(0, Math.min(100, n)) * 100) / 10000;
      }) as [number, number, number, number];
      payloadAnswerConfig = {
        statements: cleanStatements,
        partial_weights: parsedWeights,
      };
    } else if (questionType === 'fill_blank') {
      const blanks = blanksText
        .map((line) =>
          line
            .split('|')
            .map((v) => v.trim())
            .filter(Boolean)
        )
        .map((answers) => ({ answers }));

      if (blanks.length === 0 || blanks.some((b) => b.answers.length === 0)) {
        setError(t('questionBank.formModal.validation.needBlankAnswers'));
        return;
      }
      const markerCount = countBlankMarkers(trimmedContent);
      if (markerCount > 0 && markerCount !== blanks.length) {
        setError(
          `Nội dung có ${markerCount} vị trí [___] nhưng cấu hình lại có ${blanks.length} ô trống đáp án.`
        );
        return;
      }
      payloadAnswerConfig = {
        blanks,
        case_sensitive: caseSensitive,
      };
    } else if (questionType === 'short_answer') {
      const accepted = shortAnswerText
        .split(/\r?\n|\|/)
        .map((s) => s.trim())
        .filter(Boolean);
      const uniqueAccepted = Array.from(new Set(accepted));
      if (uniqueAccepted.length === 0) {
        setError(t('questionBank.formModal.validation.needShortAnswer'));
        return;
      }
      payloadAnswerConfig = {
        accepted_answers: uniqueAccepted,
        case_sensitive: caseSensitive,
      };
    } else if (questionType === 'essay') {
      const trimmedSample = essaySampleAnswer.trim();
      payloadAnswerConfig = trimmedSample ? { sample_answer: trimmedSample } : {};
    }

    if (sectionHeader.trim()) {
      payloadAnswerConfig.section_header = sectionHeader.trim();
    }

    if (onSaveLocal) {
      const tempId =
        isEdit && question
          ? question.id
          : -(Date.now() + Math.floor(Math.random() * 10000));
      const draft: Question = {
        id: tempId,
        exam_id: examId,
        subject_id: parsedSubjectId > 0 ? parsedSubjectId : question?.subject_id,
        subject_name: question?.subject_name,
        topic: topic.trim() || 'Chung',
        content: trimmedContent,
        image_url: imageUrl.trim(),
        explanation: explanation.trim(),
        difficulty,
        question_type: questionType,
        answer_config: payloadAnswerConfig as Question['answer_config'],
        points: parsedPoints,
        options: payloadOptions.map((o) => ({
          content: o.content,
          is_correct: o.is_correct,
        })),
      };
      onSaveLocal(draft, isEdit ? 'edit' : 'create');
      onSaved?.(draft, isEdit ? 'edit' : 'create');
      return;
    }

    if (!examId) {
      setError(t('questionBank.errors.saveFailed'));
      return;
    }

    setSaving(true);
    try {
      const body = {
        topic: topic.trim() || 'Chung',
        content: trimmedContent,
        image_url: imageUrl.trim(),
        explanation: explanation.trim(),
        difficulty,
        question_type: questionType,
        options: payloadOptions,
        answer_config: payloadAnswerConfig,
        points: parsedPoints,
      };

      const res = await apiFetch<{ question: Question }>(
        isEdit && question
          ? `/api/exams/${examId}/questions/${question.id}`
          : `/api/exams/${examId}/questions`,
        {
          method: isEdit ? 'PUT' : 'POST',
          body: JSON.stringify(body),
        }
      );

      onSaved?.(res.question, isEdit ? 'edit' : 'create');
    } catch (err) {
      setError(translateError(err, 'questionBank.errors.saveFailed'));
    } finally {
      setSaving(false);
    }
  };

  const blankMarkerCount = countBlankMarkers(content);
  const isOptionType =
    questionType === 'single_choice' ||
    questionType === 'multiple_choice' ||
    questionType === 'true_false';

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget && !saving) onClose();
      }}
    >
      <div className="bg-white border border-slate-200 rounded-2xl w-full max-w-3xl max-h-[92vh] overflow-y-auto shadow-xl">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between sticky top-0 bg-white z-10">
          <div>
            <h3 className="font-display text-lg font-bold text-slate-900">
              {isEdit && question
                ? t('questionBank.formModal.editTitle', { id: question.id })
                : t('questionBank.formModal.createTitle')}
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              {isEdit
                ? t('questionBank.formModal.editSubtitle')
                : t('questionBank.formModal.createSubtitle')}
            </p>
          </div>
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            className="p-1.5 text-slate-500 hover:bg-slate-100 rounded-lg disabled:opacity-50"
            aria-label={t('questionBank.formModal.closeAria')}
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-5">
          {error && (
            <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
              {error}
            </div>
          )}

          {/* Metadata row: Points/Subject, Topic, Difficulty, Type */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
            {isExamMode ? (
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  {t('questionBank.formModal.points')}
                </label>
                <input
                  type="number"
                  min={0.01}
                  max={100}
                  step={0.25}
                  value={points}
                  onChange={(e) => setPoints(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg bg-white"
                />
              </div>
            ) : (
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  {t('questionBank.formModal.subject')}
                </label>
                <select
                  value={subjectId}
                  onChange={(e) => setSubjectId(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  <option value="">{t('questionBank.allSubjects')}</option>
                  {subjects.map((s) => (
                    <option key={s.id} value={String(s.id)}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>
            )}
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                {t('questionBank.formModal.topic')}
              </label>
              <input
                type="text"
                value={topic}
                onChange={(e) => setTopic(e.target.value)}
                placeholder={t('questionBank.formModal.topicPlaceholder')}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                {t('questionBank.formModal.difficulty')}
              </label>
              <select
                value={difficulty}
                onChange={(e) => setDifficulty(e.target.value as 'easy' | 'medium' | 'hard')}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                <option value="easy">{t('common.difficulty.easy')}</option>
                <option value="medium">{t('common.difficulty.medium')}</option>
                <option value="hard">{t('common.difficulty.hard')}</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                {t('questionBank.formModal.questionType')}
              </label>
              <select
                value={questionType}
                onChange={(e) => handleTypeChange(e.target.value as QuestionType)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white font-medium text-slate-900"
              >
                {ALL_QUESTION_TYPES.map((qt) => (
                  <option key={qt} value={qt}>
                    {t(`questionBank.types.${qt}`)}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Prompt + KaTeX toolbar + Blank marker helper */}
          <div>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
              <label className="text-xs font-medium text-slate-700">
                {t('questionBank.formModal.contentLabel')}
              </label>
              {questionType === 'fill_blank' && (
                <button
                  type="button"
                  onClick={() => insertAtCursor(' [___] ')}
                  className="px-2.5 py-1 text-xs font-medium bg-amber-50 text-amber-800 border border-amber-200 rounded-md hover:bg-amber-100"
                >
                  {t('questionBank.formModal.insertBlankBtn')}
                </button>
              )}
            </div>

            {/* KaTeX quick-insert bar */}
            <div className="mb-2 flex flex-wrap items-center gap-1.5 p-2 rounded-lg bg-slate-50 border border-slate-200">
              <span className="text-[11px] font-medium text-slate-500 mr-1">
                {t('questionBank.formModal.mathToolbarLabel')}
              </span>
              {MATH_SNIPPETS.map((item) => (
                <button
                  key={item.label}
                  type="button"
                  onClick={() => insertAtCursor(item.snippet)}
                  className="px-2 py-0.5 text-xs font-mono bg-white border border-slate-300 rounded hover:border-blue-400 hover:text-blue-700 text-slate-700"
                >
                  {item.label}
                </button>
              ))}
            </div>

            <textarea
              ref={contentTextareaRef}
              rows={4}
              value={content}
              onChange={(e) => setContent(e.target.value)}
              placeholder={t('questionBank.formModal.contentPlaceholder')}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
            />
            {questionType === 'fill_blank' && (
              <p className="mt-1 text-xs text-amber-700">
                {t('questionBank.formModal.blankMarkerHint', { count: blankMarkerCount })}
              </p>
            )}

            {content.trim() && (
              <div className="mt-2 p-3 rounded-lg bg-slate-50 border border-slate-200 text-sm text-slate-900">
                <p className="text-[11px] font-semibold text-slate-400 mb-1">
                  {t('questionBank.formModal.previewPrompt')}
                </p>
                <MathText text={content} />
              </div>
            )}
          </div>

          {/* Image Upload & URL */}
          <div className="p-3.5 rounded-xl bg-slate-50/70 border border-slate-200 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="text-xs font-medium text-slate-700 inline-flex items-center gap-1.5">
                <ImageIcon className="w-3.5 h-3.5 text-slate-500" />
                <span>{t('questionBank.formModal.imageLabel')}</span>
              </label>
              <div className="flex items-center gap-2">
                <input
                  ref={imageInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/gif,image/webp,image/bmp"
                  onChange={handleUploadImageFile}
                  className="hidden"
                />
                <button
                  type="button"
                  disabled={uploadingImage}
                  onClick={() => imageInputRef.current?.click()}
                  className="px-2.5 py-1 text-xs font-medium bg-white border border-slate-300 text-slate-700 hover:bg-slate-50 rounded-md inline-flex items-center gap-1.5 disabled:opacity-60"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>
                    {uploadingImage
                      ? t('questionBank.formModal.uploadingImage')
                      : t('questionBank.formModal.uploadImageBtn')}
                  </span>
                </button>
                {imageUrl.trim() && (
                  <button
                    type="button"
                    onClick={() => setImageUrl('')}
                    className="px-2 py-1 text-xs font-medium text-red-600 hover:bg-red-50 rounded-md"
                  >
                    {t('questionBank.formModal.removeImage')}
                  </button>
                )}
              </div>
            </div>
            <input
              type="text"
              value={imageUrl}
              onChange={(e) => setImageUrl(e.target.value)}
              placeholder={t('questionBank.formModal.imageUrlPlaceholder')}
              className="w-full px-3 py-1.5 text-sm border border-slate-300 rounded-lg bg-white"
            />
            <p className="text-[11px] text-slate-500">{t('questionBank.formModal.imageHint')}</p>
            {imageUrl.trim() && (
              <div className="pt-1">
                <img
                  src={resolveAssetUrl(imageUrl.trim())}
                  alt={t('questionBank.imageAlt')}
                  referrerPolicy="no-referrer"
                  className="max-h-40 rounded-lg border border-slate-200 object-contain bg-white"
                />
              </div>
            )}
          </div>

          {/* Type-specific Answer Configuration */}
          {isOptionType && (
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="text-xs font-medium text-slate-700">
                  {questionType === 'multiple_choice'
                    ? t('questionBank.formModal.optionsTitleMultiple')
                    : questionType === 'true_false'
                      ? t('questionBank.formModal.optionsTitleTrueFalse')
                      : t('questionBank.formModal.optionsTitleSingle')}
                </label>
                <div className="flex items-center gap-2.5">
                  {questionType !== 'true_false' && (
                    <button
                      type="button"
                      onClick={handleShuffleDraftOptions}
                      className="text-xs font-medium text-emerald-700 hover:underline inline-flex items-center gap-1"
                      title={t('questionBank.formModal.shuffleOptionsTooltip')}
                    >
                      <Shuffle className="w-3.5 h-3.5" />
                      <span>{t('questionBank.formModal.shuffleOptionsShort')}</span>
                    </button>
                  )}
                  {questionType !== 'true_false' && options.length < 6 && (
                    <button
                      type="button"
                      onClick={() =>
                        setOptions((prev) => [...prev, { content: '', is_correct: false }])
                      }
                      className="text-xs font-medium text-blue-700 hover:underline"
                    >
                      {t('questionBank.formModal.addOption')}
                    </button>
                  )}
                </div>
              </div>

              <div className="space-y-2">
                {options.map((opt, idx) => (
                  <div key={idx} className="flex items-center gap-2">
                    <input
                      type={questionType === 'multiple_choice' ? 'checkbox' : 'radio'}
                      name="question-form-correct-opt"
                      checked={Boolean(opt.is_correct)}
                      onChange={() => handleToggleOptionCorrect(idx)}
                      aria-label={t('questionBank.formModal.optionCorrectAria', {
                        letter: String.fromCharCode(65 + idx),
                      })}
                      className={`h-4 w-4 shrink-0 cursor-pointer ${
                        questionType === 'multiple_choice'
                          ? 'rounded border-slate-300 text-blue-700'
                          : 'border-slate-300 text-blue-700'
                      }`}
                    />
                    <span className="font-mono text-xs text-slate-500 w-5 shrink-0">
                      {String.fromCharCode(65 + idx)}.
                    </span>
                    <input
                      type="text"
                      value={opt.content}
                      onChange={(e) => {
                        const val = e.target.value;
                        setOptions((prev) =>
                          prev.map((o, i) => (i === idx ? { ...o, content: val } : o))
                        );
                      }}
                      placeholder={t('questionBank.formModal.optionPlaceholder', {
                        letter: String.fromCharCode(65 + idx),
                      })}
                      className={`flex-1 px-3 py-1.5 text-sm border rounded-lg ${
                        opt.is_correct
                          ? 'border-emerald-300 bg-emerald-50/40'
                          : 'border-slate-300 bg-white'
                      }`}
                    />
                    {opt.is_correct && (
                      <span className="text-[11px] font-semibold text-emerald-700 inline-flex items-center gap-0.5 whitespace-nowrap shrink-0">
                        <Check className="w-3.5 h-3.5" />
                        <span className="hidden sm:inline">{t('questionBank.formModal.correctTag')}</span>
                      </span>
                    )}
                    {questionType !== 'true_false' && options.length > 2 && (
                      <button
                        type="button"
                        onClick={() =>
                          setOptions((prev) => {
                            const remaining = prev.filter((_, i) => i !== idx);
                            if (
                              questionType !== 'multiple_choice' &&
                              !remaining.some((r) => r.is_correct) &&
                              remaining.length > 0
                            ) {
                              remaining[0] = { ...remaining[0], is_correct: true };
                            }
                            return remaining;
                          })
                        }
                        className="p-1.5 text-slate-400 hover:text-red-600 rounded-md"
                        title={t('questionBank.formModal.removeOptionTooltip')}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                ))}
              </div>

              {options.some((o) => o.content.includes('$') || o.content.includes('\\(')) && (
                <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-1">
                  <p className="text-[11px] font-semibold text-slate-400">
                    {t('questionBank.formModal.previewOptionsFormula')}
                  </p>
                  {options.map((opt, idx) =>
                    opt.content.trim() ? (
                      <div key={idx} className="text-xs text-slate-800 flex items-center gap-1.5">
                        <span className="font-mono text-slate-500">{String.fromCharCode(65 + idx)}.</span>
                        <MathText text={opt.content} />
                      </div>
                    ) : null
                  )}
                </div>
              )}
            </div>
          )}

          {questionType === 'true_false_group' && (
            <div className="p-4 rounded-xl bg-teal-50/40 border border-teal-200 space-y-3">
              <div>
                <p className="text-xs font-semibold text-slate-800">
                  {t('questionBank.formModal.tfGroupTitle')}
                </p>
                <p className="text-[11px] text-slate-600 mt-0.5">
                  {t('questionBank.formModal.tfGroupDesc')}
                </p>
              </div>

              <div className="space-y-2">
                {tfStatements.map((st, idx) => (
                  <div key={st.key} className="flex flex-col sm:flex-row sm:items-center gap-2 bg-white p-2.5 rounded-lg border border-teal-200/80">
                    <div className="flex items-center gap-2 flex-1 min-w-0">
                      <span className="font-mono text-xs font-bold text-teal-800 w-5 shrink-0">
                        {st.key})
                      </span>
                      <input
                        type="text"
                        value={st.text}
                        onChange={(e) => {
                          const val = e.target.value;
                          setTfStatements((prev) =>
                            prev.map((item, i) => (i === idx ? { ...item, text: val } : item))
                          );
                        }}
                        placeholder={t('questionBank.formModal.tfStatementPlaceholder', { key: st.key })}
                        className="flex-1 px-2.5 py-1.5 text-sm border border-slate-300 rounded-md bg-white"
                      />
                    </div>
                    <div className="inline-flex rounded-lg border border-slate-300 overflow-hidden shrink-0 self-end sm:self-center">
                      <button
                        type="button"
                        onClick={() =>
                          setTfStatements((prev) =>
                            prev.map((item, i) => (i === idx ? { ...item, correct: true } : item))
                          )
                        }
                        className={`px-3 py-1 text-xs font-semibold transition-colors ${
                          st.correct
                            ? 'bg-emerald-600 text-white'
                            : 'bg-white text-slate-600 hover:bg-slate-50'
                        }`}
                      >
                        {t('examWorkspace.trueBtn')}
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setTfStatements((prev) =>
                            prev.map((item, i) => (i === idx ? { ...item, correct: false } : item))
                          )
                        }
                        className={`px-3 py-1 text-xs font-semibold border-l border-slate-300 transition-colors ${
                          !st.correct
                            ? 'bg-rose-600 text-white'
                            : 'bg-white text-slate-600 hover:bg-slate-50'
                        }`}
                      >
                        {t('examWorkspace.falseBtn')}
                      </button>
                    </div>
                  </div>
                ))}
              </div>

              {tfStatements.some((s) => s.text.includes('$') || s.text.includes('\\(')) && (
                <div className="p-2.5 rounded-lg bg-white border border-teal-200 space-y-1">
                  <p className="text-[11px] font-semibold text-slate-400">
                    {t('questionBank.formModal.previewOptionsFormula')}
                  </p>
                  {tfStatements.map((st) =>
                    st.text.trim() ? (
                      <div key={st.key} className="text-xs text-slate-800 flex items-center gap-1.5">
                        <span className="font-mono text-teal-700 font-semibold">{st.key})</span>
                        <MathText text={st.text} />
                      </div>
                    ) : null
                  )}
                </div>
              )}

              <div className="pt-1 border-t border-teal-200/70">
                <p className="text-[11px] font-semibold text-slate-700 mb-1.5">
                  {t('questionBank.formModal.tfWeightsLabel')}
                </p>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {[0, 1, 2, 3].map((wIdx) => (
                    <label key={wIdx} className="flex items-center justify-between gap-1.5 bg-white px-2.5 py-1.5 rounded-md border border-teal-200 text-xs">
                      <span className="text-slate-600">{wIdx + 1}/4:</span>
                      <span className="inline-flex items-center gap-0.5">
                        <input
                          type="number"
                          min={0}
                          max={100}
                          step={5}
                          value={tfWeightsPct[wIdx]}
                          onChange={(e) => {
                            const val = e.target.value;
                            setTfWeightsPct((prev) => {
                              const next: [string, string, string, string] = [...prev];
                              next[wIdx] = val;
                              return next;
                            });
                          }}
                          className="w-12 text-right font-mono font-semibold text-slate-900 border-b border-slate-300 focus:outline-none focus:border-teal-600"
                        />
                        <span className="text-slate-400 font-mono">%</span>
                      </span>
                    </label>
                  ))}
                </div>
              </div>
            </div>
          )}

          {questionType === 'fill_blank' && (
            <div className="p-4 rounded-xl bg-amber-50/50 border border-amber-200 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-xs font-semibold text-slate-800">
                    {t('questionBank.formModal.fillBlankTitle')}
                  </p>
                  <p className="text-[11px] text-slate-600 mt-0.5">
                    {t('questionBank.formModal.fillBlankDesc')}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  {blankMarkerCount > 0 && blankMarkerCount !== blanksText.length && (
                    <button
                      type="button"
                      onClick={handleSyncBlanksWithMarkers}
                      className="px-2.5 py-1 text-xs font-medium bg-amber-100 text-amber-900 rounded-md hover:bg-amber-200"
                    >
                      {t('questionBank.formModal.syncBlanksBtn')}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setBlanksText((prev) => [...prev, ''])}
                    className="px-2.5 py-1 text-xs font-medium bg-white border border-amber-300 text-amber-900 rounded-md hover:bg-amber-50 inline-flex items-center gap-1"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>{t('questionBank.formModal.addBlankBtn')}</span>
                  </button>
                </div>
              </div>

              <div className="space-y-2">
                {blanksText.map((val, idx) => (
                  <div key={idx} className="flex items-center gap-2">
                    <span className="text-xs font-semibold text-amber-900 w-20 shrink-0">
                      {t('questionBank.formModal.blankInputLabel', { num: idx + 1 })}
                    </span>
                    <input
                      type="text"
                      value={val}
                      onChange={(e) => {
                        const nextVal = e.target.value;
                        setBlanksText((prev) => prev.map((v, i) => (i === idx ? nextVal : v)));
                      }}
                      placeholder={t('questionBank.formModal.blankInputPlaceholder')}
                      className="flex-1 px-3 py-1.5 text-sm border border-amber-200 rounded-lg bg-white"
                    />
                    {blanksText.length > 1 && (
                      <button
                        type="button"
                        onClick={() =>
                          setBlanksText((prev) => prev.filter((_, i) => i !== idx))
                        }
                        className="p-1.5 text-slate-400 hover:text-red-600 rounded-md"
                        title={t('questionBank.formModal.removeBlankTooltip')}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                ))}
              </div>

              <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer pt-1">
                <input
                  type="checkbox"
                  checked={caseSensitive}
                  onChange={(e) => setCaseSensitive(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-blue-700"
                />
                <span>{t('questionBank.formModal.caseSensitiveLabel')}</span>
              </label>
            </div>
          )}

          {questionType === 'short_answer' && (
            <div className="p-4 rounded-xl bg-violet-50/50 border border-violet-200 space-y-2.5">
              <div>
                <p className="text-xs font-semibold text-slate-800">
                  {t('questionBank.formModal.shortAnswerTitle')}
                </p>
                <p className="text-[11px] text-slate-600 mt-0.5">
                  {t('questionBank.formModal.shortAnswerDesc')}
                </p>
              </div>
              <textarea
                rows={3}
                value={shortAnswerText}
                onChange={(e) => setShortAnswerText(e.target.value)}
                placeholder={t('questionBank.formModal.shortAnswerPlaceholder')}
                className="w-full px-3 py-2 text-sm border border-violet-200 rounded-lg bg-white"
              />
              <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={caseSensitive}
                  onChange={(e) => setCaseSensitive(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-blue-700"
                />
                <span>{t('questionBank.formModal.caseSensitiveLabel')}</span>
              </label>
            </div>
          )}

          {questionType === 'essay' && (
            <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5">
              <div>
                <p className="text-xs font-semibold text-slate-800">
                  {t('questionBank.formModal.essayTitle')}
                </p>
                <p className="text-[11px] text-slate-600 mt-0.5">
                  {t('questionBank.formModal.essayDesc')}
                </p>
              </div>
              <label className="block text-xs font-medium text-slate-700">
                {t('questionBank.formModal.essaySampleLabel')}
              </label>
              <textarea
                rows={3}
                value={essaySampleAnswer}
                onChange={(e) => setEssaySampleAnswer(e.target.value)}
                placeholder={t('questionBank.formModal.essaySamplePlaceholder')}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              />
            </div>
          )}

          {/* Explanation */}
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              {t('questionBank.formModal.explanation')}
            </label>
            <textarea
              rows={2}
              value={explanation}
              onChange={(e) => setExplanation(e.target.value)}
              placeholder={t('questionBank.formModal.explanationPlaceholder')}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
            {explanation.trim() && (
              <div className="mt-2 p-2.5 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-700">
                <span className="font-semibold text-slate-500 mr-1">
                  {t('questionBank.formModal.previewExplanation')}
                </span>
                <MathText text={explanation} />
              </div>
            )}
          </div>

          <div className="pt-2 flex items-center justify-end gap-3 border-t border-slate-100">
            <button
              type="button"
              disabled={saving}
              onClick={onClose}
              className="px-4 py-2 text-sm font-medium border border-slate-300 text-slate-700 rounded-lg hover:bg-slate-50 disabled:opacity-60"
            >
              {t('common.cancel')}
            </button>
            <button
              type="submit"
              disabled={saving || uploadingImage}
              className="px-5 py-2 text-sm font-medium bg-blue-700 hover:bg-blue-800 text-white rounded-lg disabled:opacity-60"
            >
              {saving
                ? t('questionBank.formModal.savingBtn')
                : isEdit
                  ? t('questionBank.formModal.editSubmitBtn')
                  : t('questionBank.formModal.createSubmitBtn')}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
