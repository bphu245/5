import {
  ArrowDown,
  ArrowUp,
  Check,
  Copy,
  Edit3,
  Eye,
  EyeOff,
  Globe,
  Link2,
  Lock,
  Plus,
  ShieldAlert,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import React, { useEffect, useMemo, useState } from 'react';
import { useTranslation } from '../i18n/index.tsx';
import { apiFetch } from '../lib/api.ts';
import { buildOriginUrl } from '../lib/basePath.ts';
import { validateExamDateWindowCode } from '../lib/datetime.ts';
import {
  getQuestionTypeBadgeClasses,
  normalizeQuestionTypeClient,
} from '../lib/questionTypes.ts';
import type {
  ClassRoom,
  ExamDetailResponse,
  ExamScoreMode,
  Question,
  ReviewMode,
  Subject,
} from '../types.ts';
import { ConfirmDeleteDialog } from './ConfirmDeleteDialog.tsx';
import { DateTimePickerGmt7 } from './DateTimePickerGmt7.tsx';
import { MathText } from './MathText.tsx';
import { QuestionFormModal } from './QuestionFormModal.tsx';

interface ExamBuilderModalProps {
  isOpen: boolean;
  editingExamId: number | null;
  subjects: Subject[];
  classes: ClassRoom[];
  onClose: () => void;
  onSaved: (message: string) => void;
}

interface SelectedExamQuestionItem {
  question: Question;
  points: number;
}

function normalizePositivePoints(raw: number): number | null {
  if (!Number.isFinite(raw) || raw <= 0) return null;
  const clamped = Math.min(100, raw);
  const rounded = Math.round(clamped * 10000) / 10000;
  return rounded > 0 ? rounded : null;
}

interface PointNumberInputProps {
  id?: string;
  value: number;
  onChange: (nextVal: number) => void;
  onEnter?: (committedVal: number) => void;
  disabled?: boolean;
  title?: string;
  ariaLabel?: string;
  className?: string;
}

const PointNumberInput: React.FC<PointNumberInputProps> = ({
  id,
  value,
  onChange,
  onEnter,
  disabled,
  title,
  ariaLabel,
  className,
}) => {
  const [draft, setDraft] = useState<string>(() => String(value));
  const [isFocused, setIsFocused] = useState(false);

  useEffect(() => {
    if (!isFocused) {
      setDraft(String(value));
    }
  }, [value, isFocused]);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.value.replace(/,/g, '.').trim();
    if (raw === '') {
      setDraft('');
      return;
    }
    if (!/^\d*\.?\d*$/.test(raw)) {
      return;
    }
    setDraft(raw);

    if (raw !== '.' && !raw.endsWith('.')) {
      const parsed = normalizePositivePoints(Number(raw));
      if (parsed !== null) {
        onChange(parsed);
      }
    }
  };

  const commitOrRevert = (): number => {
    const parsed = normalizePositivePoints(Number(draft));
    if (parsed !== null) {
      setDraft(String(parsed));
      if (parsed !== value) {
        onChange(parsed);
      }
      return parsed;
    }
    setDraft(String(value));
    return value;
  };

  return (
    <input
      id={id}
      type="text"
      inputMode="decimal"
      disabled={disabled}
      value={draft}
      title={title}
      aria-label={ariaLabel || title}
      onFocus={(e) => {
        setIsFocused(true);
        e.currentTarget.select();
      }}
      onBlur={() => {
        setIsFocused(false);
        commitOrRevert();
      }}
      onKeyDown={(e) => {
        if (e.key === '-' || e.key === '+' || e.key === 'e' || e.key === 'E') {
          e.preventDefault();
          return;
        }
        if (e.key === 'Enter') {
          e.preventDefault();
          const committed = commitOrRevert();
          onEnter?.(committed);
        }
      }}
      onChange={handleChange}
      className={className}
    />
  );
};

export const ExamBuilderModal: React.FC<ExamBuilderModalProps> = ({
  isOpen,
  editingExamId,
  subjects,
  classes,
  onClose,
  onSaved,
}) => {
  const { t, translateError } = useTranslation();
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');

  const DIFF_LABELS: Record<string, string> = {
    easy: t('common.difficulty.easy'),
    medium: t('common.difficulty.medium'),
    hard: t('common.difficulty.hard'),
  };

  // General info
  const [title, setTitle] = useState('');
  const [subjectId, setSubjectId] = useState<number>(0);
  const [description, setDescription] = useState('');
  const [durationMin, setDurationMin] = useState(45);
  const [maxAttempts, setMaxAttempts] = useState(1);
  const [startAt, setStartAt] = useState('');
  const [endAt, setEndAt] = useState('');
  const [passScore, setPassScore] = useState('');
  const [examPassword, setExamPassword] = useState('');
  const [showExamPassword, setShowExamPassword] = useState(false);
  const [existingHasPassword, setExistingHasPassword] = useState(false);
  const [clearExamPassword, setClearExamPassword] = useState(false);
  const [isPublic, setIsPublic] = useState(false);
  const [selectedClassIds, setSelectedClassIds] = useState<number[]>([]);
  const [copiedPublicLink, setCopiedPublicLink] = useState(false);

  // Settings
  const [shuffleQuestions, setShuffleQuestions] = useState(true);
  const [shuffleOptions, setShuffleOptions] = useState(true);
  const [showScoreAfterSubmit, setShowScoreAfterSubmit] = useState(true);
  const [reviewMode, setReviewMode] = useState<ReviewMode>('after_submit');
  const [scoreMode, setScoreMode] = useState<ExamScoreMode>('highest');

  // Proctoring & lockdown settings
  const [requireFullscreen, setRequireFullscreen] = useState(true);
  const [blockCopyContext, setBlockCopyContext] = useState(true);
  const [blockTabKey, setBlockTabKey] = useState(true);
  const [maxViolations, setMaxViolations] = useState(3);
  const [violationAction, setViolationAction] = useState<'warn' | 'flag' | 'auto_submit'>('flag');

  // Self-contained exam questions
  const [selectedItems, setSelectedItems] = useState<SelectedExamQuestionItem[]>([]);
  const [bulkPoints, setBulkPoints] = useState<number>(1);
  const [showQuestionForm, setShowQuestionForm] = useState(false);
  const [editingQuestion, setEditingQuestion] = useState<Question | null>(null);
  const [confirmClearAll, setConfirmClearAll] = useState(false);
  const [confirmRemoveQuestion, setConfirmRemoveQuestion] = useState<{
    id: number;
    content: string;
  } | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setFormError('');
    setCopiedPublicLink(false);
    setShowQuestionForm(false);
    setEditingQuestion(null);
    setConfirmClearAll(false);
    setConfirmRemoveQuestion(null);

    if (editingExamId === null) {
      setTitle('');
      setSubjectId(subjects[0]?.id || 0);
      setDescription('');
      setDurationMin(45);
      setMaxAttempts(1);
      setStartAt('');
      setEndAt('');
      setPassScore('');
      setExamPassword('');
      setShowExamPassword(false);
      setExistingHasPassword(false);
      setClearExamPassword(false);
      setIsPublic(classes.length === 0);
      setSelectedClassIds([]);
      setShuffleQuestions(true);
      setShuffleOptions(true);
      setShowScoreAfterSubmit(true);
      setReviewMode('after_submit');
      setScoreMode('highest');
      setRequireFullscreen(true);
      setBlockCopyContext(true);
      setBlockTabKey(true);
      setMaxViolations(3);
      setViolationAction('flag');
      setSelectedItems([]);
      return;
    }

    let active = true;
    setLoadingDetail(true);
    apiFetch<ExamDetailResponse>(`/api/exams/${editingExamId}`)
      .then((res) => {
        if (!active) return;
        const ex = res.exam;
        setTitle(ex.title);
        setSubjectId(ex.subject_id);
        setDescription(ex.description || '');
        setDurationMin(ex.duration_min);
        setMaxAttempts(ex.max_attempts);
        setStartAt(ex.start_at || '');
        setEndAt(ex.end_at || '');
        setPassScore(ex.pass_score !== null && ex.pass_score !== undefined ? String(ex.pass_score) : '');
        setExamPassword('');
        setShowExamPassword(false);
        setExistingHasPassword(Boolean(ex.has_password));
        setClearExamPassword(false);
        const assignedIds = (ex.assigned_classes || []).map((c) => c.id);
        setSelectedClassIds(assignedIds);
        setIsPublic(Boolean(ex.is_public) || assignedIds.length === 0);
        setShuffleQuestions(ex.shuffle_questions === 1);
        setShuffleOptions(ex.shuffle_options === 1);
        setShowScoreAfterSubmit(Number(ex.show_score_after_submit ?? 1) === 1);
        const rm = ex.review_mode;
        setReviewMode(
          rm === 'never' || rm === 'after_submit' || rm === 'after_close'
            ? rm
            : ex.allow_review === 1
              ? 'after_submit'
              : 'never'
        );
        const sm = ex.score_mode;
        setScoreMode(sm === 'latest' || sm === 'average' ? sm : 'highest');
        setRequireFullscreen(Number(ex.require_fullscreen ?? 1) === 1);
        setBlockCopyContext(Number(ex.block_copy_context ?? 1) === 1);
        setBlockTabKey(Number(ex.block_tab_key ?? 1) === 1);
        setMaxViolations(Math.max(1, Math.min(50, Number(ex.max_violations ?? 3))));
        const act = ex.violation_action;
        setViolationAction(act === 'warn' || act === 'auto_submit' ? act : 'flag');
        setSelectedItems(
          res.questions.map((q) => ({
            question: q,
            points: q.points || 1,
          }))
        );
      })
      .catch((err) => {
        if (active) {
          setFormError(translateError(err, 'examBuilder.loadError'));
        }
      })
      .finally(() => {
        if (active) setLoadingDetail(false);
      });

    return () => {
      active = false;
    };
  }, [isOpen, editingExamId, subjects, classes.length, translateError]);

  const dateWindowErrorCode = useMemo(
    () => validateExamDateWindowCode(startAt, endAt, durationMin),
    [startAt, endAt, durationMin]
  );

  const dateWindowErrorMsg = useMemo(() => {
    if (dateWindowErrorCode === 'end_before_start') {
      return t('examBuilder.validation.invalidEndDate');
    }
    if (dateWindowErrorCode === 'window_shorter_than_duration') {
      return t('examBuilder.validation.windowShorterThanDuration', {
        min: Math.max(1, Number(durationMin) || 30),
      });
    }
    return null;
  }, [dateWindowErrorCode, durationMin, t]);

  const totalPoints = useMemo(
    () => Math.round(selectedItems.reduce((sum, it) => sum + (Number(it.points) || 0), 0) * 100) / 100,
    [selectedItems]
  );

  if (!isOpen) return null;

  const handleQuestionSavedLocal = (saved: Question, mode: 'create' | 'edit') => {
    setFormError('');
    const pts = normalizePositivePoints(Number(saved.points ?? 1)) ?? 1;
    setSelectedItems((prev) => {
      if (mode === 'edit') {
        return prev.map((it) =>
          it.question.id === saved.id ? { question: saved, points: pts } : it
        );
      }
      return [...prev, { question: saved, points: pts }];
    });
    setShowQuestionForm(false);
    setEditingQuestion(null);
  };

  const moveItem = (index: number, delta: -1 | 1) => {
    setSelectedItems((prev) => {
      const target = index + delta;
      if (target < 0 || target >= prev.length) return prev;
      const copy = [...prev];
      [copy[index], copy[target]] = [copy[target], copy[index]];
      return copy;
    });
  };

  const updateItemPoints = (questionId: number, pointsVal: number) => {
    const valid = normalizePositivePoints(pointsVal);
    if (valid === null) return;
    setSelectedItems((prev) =>
      prev.map((it) => (it.question.id === questionId ? { ...it, points: valid } : it))
    );
  };

  const handleApplyBulkPoints = (overridePoints?: number) => {
    if (selectedItems.length === 0) return;
    const valid = normalizePositivePoints(overridePoints ?? bulkPoints);
    if (valid === null) return;
    setBulkPoints(valid);
    setSelectedItems((prev) => prev.map((it) => ({ ...it, points: valid })));
  };

  const handleDistribute10Points = () => {
    if (selectedItems.length === 0) return;
    const perQuestion = Math.round((10 / selectedItems.length) * 10000) / 10000;
    const safePerQuestion = perQuestion > 0 ? perQuestion : 0.01;
    setBulkPoints(safePerQuestion);
    setSelectedItems((prev) => prev.map((it) => ({ ...it, points: safePerQuestion })));
  };

  const removeItem = (questionId: number) => {
    setSelectedItems((prev) => prev.filter((it) => it.question.id !== questionId));
  };

  const handleSubmit = async (publishNow: boolean) => {
    setFormError('');
    const cleanTitle = title.trim();
    if (!cleanTitle) {
      setFormError(t('examBuilder.validation.needTitle'));
      return;
    }
    if (!subjectId) {
      setFormError(t('examBuilder.validation.needSubject'));
      return;
    }
    if (dateWindowErrorMsg) {
      setFormError(dateWindowErrorMsg);
      return;
    }
    const cleanPassScore = passScore.trim();
    let parsedPassScore: number | null = null;
    if (cleanPassScore !== '') {
      const n = Number(cleanPassScore.replace(',', '.'));
      if (!Number.isFinite(n) || n < 0 || n > 10) {
        setFormError(t('examBuilder.validation.invalidPassScore'));
        return;
      }
      parsedPassScore = Math.round(n * 100) / 100;
    }
    if (!isPublic && selectedClassIds.length === 0) {
      setFormError(t('examBuilder.validation.needClassOrPublic'));
      return;
    }
    if (selectedItems.length === 0) {
      setFormError(t('examBuilder.validation.needQuestions'));
      return;
    }

    setSaving(true);
    try {
      const payload = {
        title: cleanTitle,
        subject_id: subjectId,
        description: description.trim(),
        duration_min: Math.max(1, Math.min(300, Number(durationMin) || 30)),
        start_at: startAt || '',
        end_at: endAt || '',
        pass_score: parsedPassScore,
        exam_password: examPassword.trim() ? examPassword : undefined,
        clear_exam_password: clearExamPassword,
        shuffle_questions: shuffleQuestions,
        shuffle_options: shuffleOptions,
        review_mode: reviewMode,
        allow_review: reviewMode !== 'never',
        show_score_after_submit: showScoreAfterSubmit,
        max_attempts: Math.max(1, Math.min(20, Number(maxAttempts) || 1)),
        score_mode: scoreMode,
        require_fullscreen: requireFullscreen,
        block_copy_context: blockCopyContext,
        block_tab_key: blockTabKey,
        max_violations: Math.max(1, Math.min(50, Math.round(Number(maxViolations) || 3))),
        violation_action: violationAction,
        is_published: publishNow,
        is_public: isPublic,
        class_ids: isPublic ? [] : selectedClassIds,
        questions: selectedItems.map((it) => ({
          ...(it.question.id > 0 ? { id: it.question.id } : {}),
          topic: it.question.topic || 'Chung',
          content: it.question.content,
          image_url: it.question.image_url || '',
          explanation: it.question.explanation || '',
          difficulty: it.question.difficulty || 'medium',
          question_type: normalizeQuestionTypeClient(it.question.question_type),
          answer_config: it.question.answer_config || {},
          options: (it.question.options || []).map((o) => ({
            content: o.content,
            is_correct: Boolean(o.is_correct),
          })),
          points: Math.max(0.01, Math.min(100, Number(it.points) || 1)),
        })),
      };

      if (editingExamId === null) {
        await apiFetch('/api/exams', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        onSaved(publishNow ? t('examBuilder.notices.createdPublished') : t('examBuilder.notices.createdDraft'));
      } else {
        await apiFetch(`/api/exams/${editingExamId}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        onSaved(publishNow ? t('examBuilder.notices.updatedPublished') : t('examBuilder.notices.updatedDraft'));
      }
      onClose();
    } catch (err) {
      setFormError(translateError(err, 'examBuilder.saveFailed'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-3 sm:p-5 overflow-y-auto">
      <div className="bg-white border border-slate-200 rounded-xl max-w-6xl w-full my-4 flex flex-col max-h-[92vh]">
        {/* Modal Header */}
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4 shrink-0">
          <div>
            <h3 className="font-display text-lg font-bold text-slate-900">
              {editingExamId === null ? t('examBuilder.createTitle') : t('examBuilder.editTitle')}
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              {t('examBuilder.subtitle')}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg"
            aria-label={t('examBuilder.closeAria')}
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="p-6 overflow-y-auto space-y-6 flex-1">
          {formError && (
            <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-sm text-red-800">{formError}</div>
          )}

          {loadingDetail ? (
            <div className="py-12 text-center text-sm text-slate-600">{t('examBuilder.loading')}</div>
          ) : (
            <>
              {/* Section 1: General Info */}
              <div className="bg-slate-50/70 border border-slate-200 rounded-xl p-5 space-y-4">
                <h4 className="font-display text-sm font-bold text-slate-900">{t('examBuilder.basicInfo')}</h4>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <div className="md:col-span-2">
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      {t('examBuilder.examTitle')}
                    </label>
                    <input
                      type="text"
                      value={title}
                      onChange={(e) => setTitle(e.target.value)}
                      placeholder={t('examBuilder.examTitlePlaceholder')}
                      className="w-full px-3.5 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      {t('examBuilder.subject')}
                    </label>
                    <select
                      value={subjectId}
                      onChange={(e) => setSubjectId(Number(e.target.value))}
                      className="w-full px-3.5 py-2 text-sm bg-white border border-slate-300 rounded-lg"
                    >
                      {subjects.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    {t('examBuilder.description')}
                  </label>
                  <input
                    type="text"
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder={t('examBuilder.descriptionPlaceholder')}
                    className="w-full px-3.5 py-2 text-sm bg-white border border-slate-300 rounded-lg"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      {t('examBuilder.duration')}
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={300}
                      value={durationMin}
                      onChange={(e) => setDurationMin(Number(e.target.value))}
                      className="w-full px-3 py-2 text-sm font-mono bg-white border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      {t('examBuilder.maxAttempts')}
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={20}
                      value={maxAttempts}
                      onChange={(e) => setMaxAttempts(Number(e.target.value))}
                      className="w-full px-3 py-2 text-sm font-mono bg-white border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      {t('examBuilder.passScoreLabel')}
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={10}
                      step={0.25}
                      value={passScore}
                      onChange={(e) => setPassScore(e.target.value)}
                      placeholder={t('examBuilder.passScorePlaceholder')}
                      className="w-full px-3 py-2 text-sm font-mono bg-white border border-slate-300 rounded-lg"
                    />
                  </div>
                </div>

                {/* Open / Close Date Pickers (GMT+7 dd/mm/yyyy HH:mm) */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <DateTimePickerGmt7
                    id="exam-builder-start-at"
                    label={t('examBuilder.startAt')}
                    value={startAt}
                    onChange={setStartAt}
                  />
                  <DateTimePickerGmt7
                    id="exam-builder-end-at"
                    label={t('examBuilder.endAt')}
                    value={endAt}
                    onChange={setEndAt}
                    error={dateWindowErrorMsg}
                  />
                </div>

                {/* Exam Room Password, Review Mode & Official Score Mode */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label htmlFor="exam-builder-password" className="text-xs font-medium text-slate-700 flex items-center gap-1.5">
                        <Lock className="w-3.5 h-3.5 text-slate-500" />
                        <span>{t('examBuilder.examPasswordLabel')}</span>
                      </label>
                      {existingHasPassword && (
                        <span className="text-[11px] font-medium text-emerald-700 bg-emerald-50 border border-emerald-200 px-1.5 py-0.5 rounded">
                          {t('examBuilder.passwordConfiguredBadge')}
                        </span>
                      )}
                    </div>
                    <div className="relative">
                      <input
                        id="exam-builder-password"
                        type={showExamPassword ? 'text' : 'password'}
                        disabled={clearExamPassword}
                        value={examPassword}
                        onChange={(e) => setExamPassword(e.target.value)}
                        placeholder={
                          existingHasPassword
                            ? t('examBuilder.examPasswordKeepPlaceholder')
                            : t('examBuilder.examPasswordPlaceholder')
                        }
                        autoComplete="new-password"
                        className="w-full pl-3.5 pr-10 py-2 text-sm bg-white border border-slate-300 rounded-lg disabled:bg-slate-100 disabled:text-slate-400"
                      />
                      <button
                        type="button"
                        disabled={clearExamPassword}
                        onClick={() => setShowExamPassword((v) => !v)}
                        aria-label={showExamPassword ? t('examBuilder.hidePassword') : t('examBuilder.showPassword')}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700"
                      >
                        {showExamPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                    {existingHasPassword && (
                      <label className="mt-1.5 inline-flex items-center gap-2 text-xs text-slate-600 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={clearExamPassword}
                          onChange={(e) => {
                            setClearExamPassword(e.target.checked);
                            if (e.target.checked) setExamPassword('');
                          }}
                          className="h-3.5 w-3.5 rounded border-slate-300 text-red-600"
                        />
                        <span>{t('examBuilder.clearPasswordLabel')}</span>
                      </label>
                    )}
                  </div>

                  <div>
                    <label htmlFor="exam-builder-review-mode" className="block text-xs font-medium text-slate-700 mb-1">
                      {t('examBuilder.reviewModeLabel')}
                    </label>
                    <select
                      id="exam-builder-review-mode"
                      value={reviewMode}
                      onChange={(e) => setReviewMode(e.target.value as ReviewMode)}
                      className="w-full px-3.5 py-2 text-sm bg-white border border-slate-300 rounded-lg"
                    >
                      <option value="never">{t('examBuilder.reviewModes.never')}</option>
                      <option value="after_submit">{t('examBuilder.reviewModes.after_submit')}</option>
                      <option value="after_close">{t('examBuilder.reviewModes.after_close')}</option>
                    </select>
                    {reviewMode === 'after_close' && !endAt && (
                      <p className="text-[11px] text-amber-700 mt-1">
                        {t('examBuilder.reviewAfterCloseNoEndHint')}
                      </p>
                    )}
                  </div>

                  <div>
                    <label htmlFor="exam-builder-score-mode" className="block text-xs font-medium text-slate-700 mb-1">
                      {t('examBuilder.scoreModeLabel')}
                    </label>
                    <select
                      id="exam-builder-score-mode"
                      value={scoreMode}
                      onChange={(e) => setScoreMode(e.target.value as ExamScoreMode)}
                      className="w-full px-3.5 py-2 text-sm bg-white border border-slate-300 rounded-lg"
                    >
                      <option value="highest">{t('examBuilder.scoreModes.highest')}</option>
                      <option value="latest">{t('examBuilder.scoreModes.latest')}</option>
                      <option value="average">{t('examBuilder.scoreModes.average')}</option>
                    </select>
                  </div>
                </div>

                {/* Settings Toggles */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
                  <label className="flex items-center gap-2.5 p-2.5 bg-white border border-slate-200 rounded-lg cursor-pointer text-xs sm:text-sm text-slate-700">
                    <input
                      type="checkbox"
                      checked={shuffleQuestions}
                      onChange={(e) => setShuffleQuestions(e.target.checked)}
                      className="h-4 w-4 rounded border-slate-300 text-blue-700"
                    />
                    <span>{t('examBuilder.shuffleQuestions')}</span>
                  </label>
                  <label className="flex items-center gap-2.5 p-2.5 bg-white border border-slate-200 rounded-lg cursor-pointer text-xs sm:text-sm text-slate-700">
                    <input
                      type="checkbox"
                      checked={shuffleOptions}
                      onChange={(e) => setShuffleOptions(e.target.checked)}
                      className="h-4 w-4 rounded border-slate-300 text-blue-700"
                    />
                    <span>{t('examBuilder.shuffleOptions')}</span>
                  </label>
                  <label className="flex items-center gap-2.5 p-2.5 bg-white border border-slate-200 rounded-lg cursor-pointer text-xs sm:text-sm text-slate-700">
                    <input
                      type="checkbox"
                      checked={showScoreAfterSubmit}
                      onChange={(e) => setShowScoreAfterSubmit(e.target.checked)}
                      className="h-4 w-4 rounded border-slate-300 text-blue-700"
                    />
                    <span>{t('examBuilder.showScore')}</span>
                  </label>
                </div>

                {/* Proctoring & Exam Room Lockdown */}
                <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
                  <div className="flex items-start gap-2.5">
                    <ShieldAlert className="w-4 h-4 text-blue-700 shrink-0 mt-0.5" />
                    <div>
                      <h5 className="text-xs sm:text-sm font-bold text-slate-900">
                        {t('examBuilder.proctoring.title')}
                      </h5>
                      <p className="text-xs text-slate-500 mt-0.5">
                        {t('examBuilder.proctoring.subtitle')}
                      </p>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    <label className="flex items-start gap-2.5 p-2.5 bg-slate-50/70 border border-slate-200 rounded-lg cursor-pointer text-xs text-slate-700">
                      <input
                        type="checkbox"
                        checked={requireFullscreen}
                        onChange={(e) => setRequireFullscreen(e.target.checked)}
                        className="h-4 w-4 rounded border-slate-300 text-blue-700 mt-0.5 shrink-0"
                      />
                      <span className="font-medium text-slate-800">{t('examBuilder.proctoring.requireFullscreen')}</span>
                    </label>

                    <label className="flex items-start gap-2.5 p-2.5 bg-slate-50/70 border border-slate-200 rounded-lg cursor-pointer text-xs text-slate-700">
                      <input
                        type="checkbox"
                        checked={blockCopyContext}
                        onChange={(e) => setBlockCopyContext(e.target.checked)}
                        className="h-4 w-4 rounded border-slate-300 text-blue-700 mt-0.5 shrink-0"
                      />
                      <span className="font-medium text-slate-800">{t('examBuilder.proctoring.blockCopyContext')}</span>
                    </label>

                    <label className="flex items-start gap-2.5 p-2.5 bg-slate-50/70 border border-slate-200 rounded-lg cursor-pointer text-xs text-slate-700">
                      <input
                        type="checkbox"
                        checked={blockTabKey}
                        onChange={(e) => setBlockTabKey(e.target.checked)}
                        className="h-4 w-4 rounded border-slate-300 text-blue-700 mt-0.5 shrink-0"
                      />
                      <div>
                        <span className="font-medium text-slate-800 block">{t('examBuilder.proctoring.blockTabKey')}</span>
                        <span className="text-[11px] text-slate-500">{t('examBuilder.proctoring.blockTabHint')}</span>
                      </div>
                    </label>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        {t('examBuilder.proctoring.maxViolations')}
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={50}
                        value={maxViolations}
                        onChange={(e) => setMaxViolations(Math.max(1, Math.min(50, Number(e.target.value) || 1)))}
                        className="w-full px-3 py-2 text-sm font-mono bg-white border border-slate-300 rounded-lg"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        {t('examBuilder.proctoring.violationAction')}
                      </label>
                      <select
                        value={violationAction}
                        onChange={(e) => setViolationAction(e.target.value as 'warn' | 'flag' | 'auto_submit')}
                        className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
                      >
                        <option value="warn">{t('examBuilder.proctoring.actions.warn')}</option>
                        <option value="flag">{t('examBuilder.proctoring.actions.flag')}</option>
                        <option value="auto_submit">{t('examBuilder.proctoring.actions.auto_submit')}</option>
                      </select>
                    </div>
                  </div>
                </div>

                {/* Target Audience: Specific Classes OR Public Link */}
                <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <label className="text-xs sm:text-sm font-bold text-slate-900">
                      {t('examBuilder.targetAudience.title')}
                    </label>
                    {!isPublic && (
                      <span className="text-[11px] font-mono text-slate-500">
                        {t('examBuilder.targetAudience.selectedCount', { count: selectedClassIds.length })}
                      </span>
                    )}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <button
                      type="button"
                      onClick={() => setIsPublic(false)}
                      className={`p-3 rounded-xl border text-left transition-colors flex items-start gap-2.5 ${
                        !isPublic
                          ? 'bg-blue-50/70 border-blue-500 text-blue-950'
                          : 'bg-slate-50/50 border-slate-200 text-slate-700 hover:bg-slate-100/60'
                      }`}
                    >
                      <Users className={`w-4 h-4 shrink-0 mt-0.5 ${!isPublic ? 'text-blue-700' : 'text-slate-400'}`} />
                      <div>
                        <p className="text-xs font-semibold">{t('examBuilder.targetAudience.classesMode')}</p>
                        <p className="text-[11px] text-slate-500 mt-0.5">{t('examBuilder.targetAudience.classesHint')}</p>
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => setIsPublic(true)}
                      className={`p-3 rounded-xl border text-left transition-colors flex items-start gap-2.5 ${
                        isPublic
                          ? 'bg-blue-50/70 border-blue-500 text-blue-950'
                          : 'bg-slate-50/50 border-slate-200 text-slate-700 hover:bg-slate-100/60'
                      }`}
                    >
                      <Globe className={`w-4 h-4 shrink-0 mt-0.5 ${isPublic ? 'text-blue-700' : 'text-slate-400'}`} />
                      <div>
                        <p className="text-xs font-semibold">{t('examBuilder.targetAudience.publicMode')}</p>
                        <p className="text-[11px] text-slate-500 mt-0.5">{t('examBuilder.targetAudience.publicHint')}</p>
                      </div>
                    </button>
                  </div>

                  {!isPublic ? (
                    classes.length === 0 ? (
                      <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                        {t('examBuilder.noClasses')}
                      </p>
                    ) : (
                      <div className="flex flex-wrap gap-2 pt-1">
                        {classes.map((c) => {
                          const checked = selectedClassIds.includes(c.id);
                          return (
                            <button
                              key={c.id}
                              type="button"
                              onClick={() =>
                                setSelectedClassIds((prev) =>
                                  checked ? prev.filter((id) => id !== c.id) : [...prev, c.id]
                                )
                              }
                              className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors ${
                                checked
                                  ? 'bg-blue-700 border-blue-700 text-white'
                                  : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-100'
                              }`}
                            >
                              {c.name} ({c.code})
                            </button>
                          );
                        })}
                      </div>
                    )
                  ) : (
                    <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-600 space-y-2">
                      <div className="flex items-center gap-2 text-slate-700 font-medium">
                        <Link2 className="w-3.5 h-3.5 text-blue-700 shrink-0" />
                        <span>{t('examBuilder.targetAudience.publicShareDescription')}</span>
                      </div>
                      {editingExamId !== null ? (
                        <div className="flex flex-wrap items-center gap-2">
                          <code className="px-2.5 py-1 rounded bg-white border border-slate-200 text-[11px] font-mono text-slate-800 break-all">
                            {buildOriginUrl(`/?examId=${editingExamId}`)}
                          </code>
                          <button
                            type="button"
                            onClick={() => {
                              const url = buildOriginUrl(`/?examId=${editingExamId}`);
                              navigator.clipboard?.writeText(url).catch(() => {});
                              setCopiedPublicLink(true);
                              window.setTimeout(() => setCopiedPublicLink(false), 2000);
                            }}
                            className="px-2.5 py-1 rounded-md bg-white border border-slate-300 hover:bg-slate-100 text-slate-700 font-medium inline-flex items-center gap-1"
                          >
                            {copiedPublicLink ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                            <span>{copiedPublicLink ? t('examBuilder.targetAudience.copied') : t('examBuilder.targetAudience.copyLink')}</span>
                          </button>
                        </div>
                      ) : (
                        <p className="text-[11px] text-slate-500">{t('examBuilder.targetAudience.linkAfterSaveHint')}</p>
                      )}
                    </div>
                  )}
                </div>
              </div>

              {/* Section 2: Self-contained Exam Questions */}
              <div className="border border-slate-200 rounded-xl overflow-hidden flex flex-col bg-white">
                <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h4 className="font-display text-sm font-bold text-slate-900">
                      {t('examBuilder.selectedListTitle', { count: selectedItems.length })}
                    </h4>
                    <p className="text-[11px] text-slate-500 font-mono tabular-nums mt-0.5">
                      {t('examBuilder.rawPointsSummary', { total: totalPoints })}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setEditingQuestion(null);
                        setShowQuestionForm(true);
                      }}
                      className="px-3.5 py-1.5 text-xs font-medium bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg inline-flex items-center gap-1.5"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>{t('examBuilder.addQuestionBtn')}</span>
                    </button>
                    {selectedItems.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setConfirmClearAll(true)}
                        className="px-2.5 py-1.5 text-xs text-red-700 hover:bg-red-50 rounded-lg inline-flex items-center gap-1"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>{t('examBuilder.clearAll')}</span>
                      </button>
                    )}
                  </div>
                </div>

                {/* Quick points bar */}
                <div className="px-4 py-2.5 bg-blue-50/40 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <label htmlFor="bulk-question-points" className="text-xs font-medium text-slate-700">
                      {t('examBuilder.bulkPointsLabel')}
                    </label>
                    <PointNumberInput
                      id="bulk-question-points"
                      value={bulkPoints}
                      onChange={setBulkPoints}
                      onEnter={(committed) => handleApplyBulkPoints(committed)}
                      title={t('examBuilder.bulkPointsLabel')}
                      className="w-16 px-2 py-1 text-xs font-mono text-right bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                    />
                    <button
                      type="button"
                      disabled={selectedItems.length === 0}
                      onClick={() => handleApplyBulkPoints()}
                      className="px-2.5 py-1 text-xs font-medium bg-blue-700 hover:bg-blue-800 text-white rounded-md transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      {t('common.apply')}
                    </button>
                  </div>

                  <div className="flex items-center gap-2 flex-wrap">
                    <button
                      type="button"
                      disabled={selectedItems.length === 0}
                      onClick={handleDistribute10Points}
                      className="px-2.5 py-1 text-[11px] font-medium text-blue-700 bg-white hover:bg-blue-50 border border-blue-200 rounded-md transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      {t('examBuilder.split10Btn')}
                    </button>
                    {selectedItems.length > 0 && (
                      <span className="text-[11px] text-slate-500 font-mono tabular-nums">
                        {t('examBuilder.split10Formula', {
                          count: selectedItems.length,
                          value: Math.round((10 / selectedItems.length) * 10000) / 10000,
                        })}
                      </span>
                    )}
                  </div>
                </div>

                <div className="divide-y divide-slate-100 max-h-[430px] overflow-y-auto">
                  {selectedItems.length === 0 ? (
                    <div className="p-8 text-center space-y-3">
                      <p className="text-xs text-slate-500 leading-relaxed">
                        {t('examBuilder.emptySelected')}
                      </p>
                      <button
                        type="button"
                        onClick={() => {
                          setEditingQuestion(null);
                          setShowQuestionForm(true);
                        }}
                        className="px-4 py-2 text-xs font-medium bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg inline-flex items-center gap-1.5"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>{t('examBuilder.addQuestionBtn')}</span>
                      </button>
                    </div>
                  ) : (
                    selectedItems.map((item, idx) => {
                      const curHeader = item.question.answer_config?.section_header?.trim() || '';
                      const prevHeader = idx > 0 ? selectedItems[idx - 1].question.answer_config?.section_header?.trim() || '' : '';
                      const showSectionBanner = curHeader && curHeader !== prevHeader;
                      return (
                        <React.Fragment key={item.question.id}>
                          {showSectionBanner && (
                            <div className="px-3.5 py-2 bg-slate-100/90 border-b border-slate-200 text-xs font-semibold text-slate-700">
                              {curHeader}
                            </div>
                          )}
                          <div className="p-3.5 flex items-start gap-3 hover:bg-slate-50/70">
                            <span className="font-mono text-xs font-semibold text-slate-500 w-6 pt-0.5 shrink-0 tabular-nums">
                              {idx + 1}.
                            </span>
                            <div className="min-w-0 flex-1">
                              <div className="text-xs sm:text-sm text-slate-900 line-clamp-2">
                                <MathText text={item.question.content} />
                              </div>
                              <div className="flex flex-wrap items-center gap-2 mt-1 text-[11px] text-slate-500">
                                <span
                                  className={`px-1.5 py-0.5 text-[10px] font-medium rounded border ${getQuestionTypeBadgeClasses(
                                    item.question.question_type
                                  )}`}
                                >
                                  {t(`questionBank.types.${normalizeQuestionTypeClient(item.question.question_type)}`)}
                                </span>
                                <span>{DIFF_LABELS[item.question.difficulty] || item.question.difficulty}</span>
                                <span>·</span>
                                <span>{item.question.topic}</span>
                              </div>
                            </div>
                            <div className="flex items-center gap-1 shrink-0">
                              <PointNumberInput
                                value={item.points}
                                onChange={(val) => updateItemPoints(item.question.id, val)}
                                title={t('examBuilder.questionPointTitle', { num: idx + 1 })}
                                ariaLabel={t('examBuilder.questionPointTitle', { num: idx + 1 })}
                                className="w-16 px-1.5 py-1 text-xs font-mono text-right bg-white border border-slate-300 rounded focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                              />
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingQuestion({ ...item.question, points: item.points });
                                  setShowQuestionForm(true);
                                }}
                                title={t('common.edit')}
                                className="p-1 text-slate-400 hover:text-blue-700"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                disabled={idx === 0}
                                onClick={() => moveItem(idx, -1)}
                                title={t('examBuilder.moveUp')}
                                className="p-1 text-slate-400 hover:text-slate-700 disabled:opacity-30"
                              >
                                <ArrowUp className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                disabled={idx === selectedItems.length - 1}
                                onClick={() => moveItem(idx, 1)}
                                title={t('examBuilder.moveDown')}
                                className="p-1 text-slate-400 hover:text-slate-700 disabled:opacity-30"
                              >
                                <ArrowDown className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  setConfirmRemoveQuestion({
                                    id: item.question.id,
                                    content: item.question.content,
                                  })
                                }
                                title={t('examBuilder.removeQuestion')}
                                className="p-1 text-slate-400 hover:text-red-700"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        </React.Fragment>
                      );
                    })
                  )}
                </div>
              </div>
            </>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-4 border-t border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-3 shrink-0 rounded-b-xl">
          <div className="text-xs text-slate-600">
            {t('examBuilder.footerTotalPrefix')}{' '}
            <strong className="font-mono text-slate-900">{selectedItems.length}</strong>{' '}
            {t('examBuilder.footerQuestionsSuffix')}{' '}
            <strong className="font-mono text-slate-900">{totalPoints}</strong>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              disabled={saving}
              onClick={onClose}
              className="px-4 py-2 text-sm font-medium border border-slate-300 bg-white rounded-lg text-slate-700 hover:bg-slate-50"
            >
              {t('common.cancel')}
            </button>
            <button
              type="button"
              disabled={saving || loadingDetail}
              onClick={() => handleSubmit(false)}
              className="px-4 py-2 text-sm font-medium border border-slate-300 bg-white rounded-lg text-slate-900 hover:bg-slate-100 disabled:opacity-60"
            >
              {saving ? t('common.saving') : t('examBuilder.saveDraftBtn')}
            </button>
            <button
              type="button"
              disabled={saving || loadingDetail}
              onClick={() => handleSubmit(true)}
              className="px-4 py-2 text-sm font-medium bg-blue-700 text-white rounded-lg hover:bg-blue-800 disabled:opacity-60"
            >
              {saving ? t('common.saving') : t('examBuilder.savePublishBtn')}
            </button>
          </div>
        </div>
      </div>

      <QuestionFormModal
        open={showQuestionForm}
        question={editingQuestion}
        examId={editingExamId ?? undefined}
        onSaveLocal={handleQuestionSavedLocal}
        onClose={() => {
          setShowQuestionForm(false);
          setEditingQuestion(null);
        }}
      />

      <ConfirmDeleteDialog
        isOpen={confirmClearAll}
        title={t('confirmDelete.items.clearAllQuestionsTitle')}
        itemName={t('confirmDelete.items.clearAllQuestionsName', { count: selectedItems.length })}
        warningText={t('confirmDelete.cannotUndoWarning')}
        onCancel={() => setConfirmClearAll(false)}
        onConfirm={() => {
          setSelectedItems([]);
          setConfirmClearAll(false);
        }}
      />

      <ConfirmDeleteDialog
        isOpen={Boolean(confirmRemoveQuestion)}
        title={t('confirmDelete.items.examQuestionTitle')}
        itemName={
          confirmRemoveQuestion
            ? t('confirmDelete.items.examQuestionName', {
                name: `${confirmRemoveQuestion.content.slice(0, 70)}${confirmRemoveQuestion.content.length > 70 ? '...' : ''}`,
              })
            : undefined
        }
        onCancel={() => setConfirmRemoveQuestion(null)}
        onConfirm={() => {
          if (!confirmRemoveQuestion) return;
          removeItem(confirmRemoveQuestion.id);
          setConfirmRemoveQuestion(null);
        }}
      />
    </div>
  );
};
