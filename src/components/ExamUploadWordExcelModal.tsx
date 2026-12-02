import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  Edit3,
  Eye,
  EyeOff,
  FileSpreadsheet,
  FileText,
  Globe,
  HelpCircle,
  Lock,
  Plus,
  RefreshCw,
  ShieldAlert,
  Trash2,
  Upload,
  Users,
  X,
} from 'lucide-react';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { ParsedExamPartSummary } from '../../shared/parseExamText.ts';
import { stripLeakedSectionHeaderFromText } from '../../shared/questionParser.ts';
import type { AnalyzedWordExcelItem, ExcelMatchSummary } from '../../shared/wordExcelAnalyzer.ts';
import { useTranslation } from '../i18n/index.tsx';
import { apiFetch, downloadWithAuth, apiUpload } from '../lib/api.ts';
import { resolveAssetUrl } from '../lib/basePath.ts';
import { validateExamDateWindowCode } from '../lib/datetime.ts';
import { getItemValidationErrors } from '../lib/latexValidation.ts';
import {
  ALL_QUESTION_TYPES,
  getQuestionTypeBadgeClasses,
  isOptionBasedQuestionType,
  normalizeQuestionTypeClient,
} from '../lib/questionTypes.ts';
import type {
  ClassRoom,
  ExamScoreMode,
  Question,
  QuestionType,
  ReviewMode,
  Subject,
} from '../types.ts';
import { ConfirmDeleteDialog } from './ConfirmDeleteDialog.tsx';
import { DateTimePickerGmt7 } from './DateTimePickerGmt7.tsx';
import { MathText } from './MathText.tsx';
import { QuestionFormModal } from './QuestionFormModal.tsx';

interface ExamUploadWordExcelModalProps {
  isOpen: boolean;
  subjects: Subject[];
  classes: ClassRoom[];
  onClose: () => void;
  onSaved: (message: string) => void;
}

type UploadStep = 1 | 2 | 3;

interface PreviewQuestionEntry extends AnalyzedWordExcelItem {
  points: number;
  difficulty: 'easy' | 'medium' | 'hard';
}

const MAX_FILE_BYTES = 10 * 1024 * 1024;

function stripDocxExtension(filename: string): string {
  return filename.replace(/\.docx$/i, '').replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
}

function toRomanNumeral(num: number): string {
  if (num === 1) return 'I';
  if (num === 2) return 'II';
  if (num === 3) return 'III';
  if (num === 4) return 'IV';
  return String(num);
}

function formatFileSizeLabel(
  bytes: number,
  t: (key: string, params?: Record<string, string | number>) => string
): string {
  if (bytes >= 1024 * 1024) {
    return t('classes.classExams.uploadWizard.step1.fileSizeMb', {
      size: (bytes / (1024 * 1024)).toFixed(2),
    });
  }
  return t('classes.classExams.uploadWizard.step1.fileSizeKb', {
    size: Math.max(0.1, bytes / 1024).toFixed(1),
  });
}

function questionToPreviewEntry(q: Question, idxNum: number): PreviewQuestionEntry {
  const qt = normalizeQuestionTypeClient(q.question_type);
  const opts = (q.options || []).map((o, i) => ({
    key: String.fromCharCode(65 + i),
    text: stripLeakedSectionHeaderFromText(o.content || ''),
    isCorrect: Boolean(o.is_correct),
  }));
  const cleanedConfig = q.answer_config ? { ...q.answer_config } : {};
  if (Array.isArray(cleanedConfig.statements)) {
    cleanedConfig.statements = cleanedConfig.statements.map((st, i) => ({
      key: st.key || (['a', 'b', 'c', 'd'][i] as 'a' | 'b' | 'c' | 'd'),
      text: stripLeakedSectionHeaderFromText(st.text || ''),
      correct: Boolean(st.correct),
    }));
  }
  return {
    index: idxNum,
    questionNumber: idxNum,
    questionType: qt,
    content: q.content || '',
    imageUrl: q.image_url || '',
    topic: q.topic || 'Chung',
    explanation: q.explanation || '',
    sectionHeader: cleanedConfig.section_header || undefined,
    answerConfig: cleanedConfig,
    options: qt === 'true_false_group' ? [] : opts,
    hasConfirmedAnswer: true,
    hasBlockingError: false,
    matchSource: 'manual',
    points: Math.max(0.01, Math.min(100, Number(q.points ?? 1) || 1)),
    difficulty: q.difficulty || 'medium',
  };
}

function previewEntryToQuestion(entry: PreviewQuestionEntry, tempId: number): Question {
  const qt = normalizeQuestionTypeClient(entry.questionType);
  const cfg = { ...(entry.answerConfig || {}) };
  if (entry.sectionHeader && !cfg.section_header) {
    cfg.section_header = entry.sectionHeader;
  }
  return {
    id: tempId,
    topic: entry.topic || 'Chung',
    content: entry.content || '',
    image_url: entry.imageUrl || '',
    explanation: entry.explanation || '',
    difficulty: entry.difficulty || 'medium',
    question_type: qt,
    answer_config: cfg,
    points: entry.points || 1,
    options: (entry.options || []).map((o) => ({
      content: stripLeakedSectionHeaderFromText(o.text),
      is_correct: Boolean(o.isCorrect),
    })),
  };
}

export const ExamUploadWordExcelModal: React.FC<ExamUploadWordExcelModalProps> = ({
  isOpen,
  subjects,
  classes,
  onClose,
  onSaved,
}) => {
  const { t, translateError } = useTranslation();

  const [step, setStep] = useState<UploadStep>(1);

  // Step 1
  const [wordFile, setWordFile] = useState<File | null>(null);
  const [excelFile, setExcelFile] = useState<File | null>(null);
  const [dragTarget, setDragTarget] = useState<'word' | 'excel' | null>(null);
  const [showGuide, setShowGuide] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [step1Error, setStep1Error] = useState('');
  const [availableExamCodes, setAvailableExamCodes] = useState<string[]>([]);
  const [selectedExamCode, setSelectedExamCode] = useState('');
  const [detectedExamCode, setDetectedExamCode] = useState('');
  const [needsExamCodeSelection, setNeedsExamCodeSelection] = useState(false);
  const [detectedLayoutInfo, setDetectedLayoutInfo] = useState<{
    layout?: string;
    sheetName?: string;
  } | null>(null);
  const [excelCodeMissing, setExcelCodeMissing] = useState(false);
  const [fileExamCode, setFileExamCode] = useState('');
  const [analyzeErrors, setAnalyzeErrors] = useState<string[]>([]);
  const [wordWarnings, setWordWarnings] = useState<string[]>([]);
  const [excelSummary, setExcelSummary] = useState<ExcelMatchSummary | null>(null);
  const [parts, setParts] = useState<ParsedExamPartSummary[]>([]);

  const wordInputRef = useRef<HTMLInputElement | null>(null);
  const excelInputRef = useRef<HTMLInputElement | null>(null);
  const analyzeSeqRef = useRef(0);
  const analyzeAbortRef = useRef<AbortController | null>(null);

  // Step 2
  const [items, setItems] = useState<PreviewQuestionEntry[]>([]);
  const [editingIndex, setEditingIndex] = useState<number | null>(null);
  const [bulkPointsInput, setBulkPointsInput] = useState<string>('1');
  const [showQuestionFormModal, setShowQuestionFormModal] = useState(false);
  const [formEditingIndex, setFormEditingIndex] = useState<number | null>(null);
  const [confirmRemoveTarget, setConfirmRemoveTarget] = useState<
    | { type: 'single'; idx: number; qNum: number }
    | { type: 'blocking'; count: number }
    | null
  >(null);

  // Step 3
  const [examTitle, setExamTitle] = useState('');
  const [subjectId, setSubjectId] = useState<number>(0);
  const [description, setDescription] = useState('');
  const [durationMin, setDurationMin] = useState(45);
  const [maxAttempts, setMaxAttempts] = useState(1);
  const [startAt, setStartAt] = useState('');
  const [endAt, setEndAt] = useState('');
  const [passScore, setPassScore] = useState('');
  const [examPassword, setExamPassword] = useState('');
  const [showExamPassword, setShowExamPassword] = useState(false);
  const [shuffleQuestions, setShuffleQuestions] = useState(true);
  const [shuffleOptions, setShuffleOptions] = useState(true);
  const [showScoreAfterSubmit, setShowScoreAfterSubmit] = useState(true);
  const [reviewMode, setReviewMode] = useState<ReviewMode>('after_submit');
  const [scoreMode, setScoreMode] = useState<ExamScoreMode>('highest');
  const [requireFullscreen, setRequireFullscreen] = useState(true);
  const [blockCopyContext, setBlockCopyContext] = useState(true);
  const [blockTabKey, setBlockTabKey] = useState(true);
  const [maxViolations, setMaxViolations] = useState(3);
  const [violationAction, setViolationAction] = useState<'warn' | 'flag' | 'auto_submit'>('flag');
  const [isPublic, setIsPublic] = useState(false);
  const [selectedClassIds, setSelectedClassIds] = useState<number[]>([]);
  const [step3Error, setStep3Error] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!isOpen) {
      analyzeAbortRef.current?.abort();
      analyzeAbortRef.current = null;
      return;
    }
    analyzeAbortRef.current?.abort();
    analyzeAbortRef.current = null;
    analyzeSeqRef.current += 1;
    setStep(1);
    setWordFile(null);
    setExcelFile(null);
    setDragTarget(null);
    setShowGuide(false);
    setAnalyzing(false);
    setStep1Error('');
    setAvailableExamCodes([]);
    setSelectedExamCode('');
    setDetectedExamCode('');
    setFileExamCode('');
    setExcelCodeMissing(false);
    setAnalyzeErrors([]);
    setWordWarnings([]);
    setExcelSummary(null);
    setParts([]);
    setNeedsExamCodeSelection(false);
    setDetectedLayoutInfo(null);
    setItems([]);
    setEditingIndex(null);
    setBulkPointsInput('1');
    setShowQuestionFormModal(false);
    setFormEditingIndex(null);
    setExamTitle('');
    setSubjectId(subjects[0]?.id || 0);
    setDescription('');
    setDurationMin(45);
    setMaxAttempts(1);
    setStartAt('');
    setEndAt('');
    setPassScore('');
    setExamPassword('');
    setShowExamPassword(false);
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
    setIsPublic(classes.length === 0);
    setSelectedClassIds([]);
    setStep3Error('');
    setSubmitting(false);
  }, [isOpen, subjects, classes.length]);

  const evaluatedItems = useMemo(() => {
    return items.map((item, idx) => {
      const qNum = item.questionNumber ?? idx + 1;
      const { blockingErrors, warnings } = getItemValidationErrors(item, qNum, t);
      return {
        item,
        idx,
        qNum,
        blockingErrors,
        warnings,
        isBlocking: blockingErrors.length > 0,
      };
    });
  }, [items, t]);

  const blockingCount = useMemo(
    () => evaluatedItems.filter((entry) => entry.isBlocking).length,
    [evaluatedItems]
  );

  const validCount = items.length - blockingCount;

  const partStructureSummaries = useMemo(() => {
    const map = new Map<
      number,
      {
        partNumber: number;
        label: string;
        count: number;
        firstQuestionNumber: number | null;
        lastQuestionNumber: number | null;
      }
    >();
    items.forEach((it, idx) => {
      const p = Math.max(1, Math.round(Number(it.partNumber) || 1));
      const qNum = it.questionNumber ?? idx + 1;
      if (!map.has(p)) {
        map.set(p, {
          partNumber: p,
          label: toRomanNumeral(p),
          count: 0,
          firstQuestionNumber: qNum,
          lastQuestionNumber: qNum,
        });
      }
      const entry = map.get(p)!;
      entry.count += 1;
      if (entry.firstQuestionNumber === null) entry.firstQuestionNumber = qNum;
      entry.lastQuestionNumber = qNum;
    });
    if (map.size === 0 && parts.length > 0) {
      return parts.map((ps) => ({
        partNumber: ps.part,
        label: toRomanNumeral(ps.part),
        count: ps.questionCount,
        firstQuestionNumber: ps.firstQuestionNumber,
        lastQuestionNumber: ps.lastQuestionNumber,
      }));
    }
    return Array.from(map.values()).sort((a, b) => a.partNumber - b.partNumber);
  }, [items, parts]);

  const totalPoints = useMemo(
    () => Math.round(items.reduce((sum, it) => sum + (Number(it.points) || 0), 0) * 100) / 100,
    [items]
  );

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

  if (!isOpen) return null;

  const runAnalyze = async (
    nextWord: File | null,
    nextExcel: File | null,
    examCodeOverride?: string
  ) => {
    analyzeAbortRef.current?.abort();
    analyzeAbortRef.current = null;
    const seq = ++analyzeSeqRef.current;

    if (!nextWord || !nextExcel) {
      setAnalyzing(false);
      setItems([]);
      setAvailableExamCodes([]);
      setSelectedExamCode('');
      setDetectedExamCode('');
      setFileExamCode('');
      setExcelCodeMissing(false);
      setAnalyzeErrors([]);
      setWordWarnings([]);
      setExcelSummary(null);
      setParts([]);
      setNeedsExamCodeSelection(false);
      setDetectedLayoutInfo(null);
      return;
    }

    const controller = new AbortController();
    analyzeAbortRef.current = controller;
    setAnalyzing(true);
    setStep1Error('');
    setEditingIndex(null);
    try {
      const fd = new FormData();
      fd.append('word_file', nextWord);
      fd.append('excel_file', nextExcel);
      if (examCodeOverride && examCodeOverride.trim()) {
        fd.append('exam_code', examCodeOverride.trim());
      }
      const res = await apiUpload<{
        items: AnalyzedWordExcelItem[];
        errors: string[];
        availableExamCodes?: string[];
        selectedExamCode?: string | null;
        detectedExamCode?: string | null;
        fileExamCode?: string | null;
        excelCodeMissing?: boolean;
        needsExamCodeSelection?: boolean;
        detectedLayout?: string;
        detectedSheetName?: string;
        parts?: ParsedExamPartSummary[];
        excelSummary?: ExcelMatchSummary;
        wordWarnings?: string[];
        fatalError?: string;
      }>('/api/exams/analyze-word-excel', fd, 'POST', controller.signal);

      if (seq !== analyzeSeqRef.current) return;

      const parsedItems: PreviewQuestionEntry[] = (res.items || []).map((it) => {
        const cleanedOptions = (it.options || []).map((o) => ({
          ...o,
          text: stripLeakedSectionHeaderFromText(o.text || ''),
        }));
        const cfg = { ...(it.answerConfig || {}) };
        if (Array.isArray(cfg.statements)) {
          cfg.statements = cfg.statements.map((st) => ({
            ...st,
            text: stripLeakedSectionHeaderFromText(st.text || ''),
          }));
        }
        const sectionHeader = (it.sectionHeader || cfg.section_header || '').trim() || undefined;
        if (sectionHeader) cfg.section_header = sectionHeader;
        return {
          ...it,
          sectionHeader,
          answerConfig: cfg,
          options: cleanedOptions,
          points: 1,
          difficulty: 'medium',
        };
      });
      const resolvedCode = res.fileExamCode || res.selectedExamCode || res.detectedExamCode || '';
      setItems(parsedItems);
      setAvailableExamCodes(res.availableExamCodes || []);
      setSelectedExamCode(res.selectedExamCode || '');
      setDetectedExamCode(resolvedCode);
      setFileExamCode(res.fileExamCode || resolvedCode);
      setExcelCodeMissing(Boolean(res.excelCodeMissing));
      setAnalyzeErrors(res.errors || []);
      setWordWarnings(res.wordWarnings || []);
      setExcelSummary(res.excelSummary || null);
      setParts(res.parts || []);
      setNeedsExamCodeSelection(Boolean(res.needsExamCodeSelection));
      setDetectedLayoutInfo(
        res.detectedLayout || res.detectedSheetName
          ? { layout: res.detectedLayout, sheetName: res.detectedSheetName }
          : null
      );

      if (nextWord) {
        const baseTitle = stripDocxExtension(nextWord.name);
        setExamTitle(
          resolvedCode && !baseTitle.toLowerCase().includes(resolvedCode.toLowerCase())
            ? `${baseTitle} (Mã đề ${resolvedCode})`
            : baseTitle
        );
      }

      if (res.fatalError) {
        setStep1Error(res.fatalError);
      } else if (parsedItems.length === 0 && res.errors?.length) {
        setStep1Error(res.errors[0]);
      } else if (parsedItems.length === 0) {
        setStep1Error(t('classes.classExams.uploadWizard.errors.noValidQuestions'));
      }
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError' || seq !== analyzeSeqRef.current) return;
      setItems([]);
      setAvailableExamCodes([]);
      setSelectedExamCode('');
      setDetectedExamCode('');
      setFileExamCode('');
      setExcelCodeMissing(false);
      setAnalyzeErrors([]);
      setWordWarnings([]);
      setExcelSummary(null);
      setParts([]);
      setNeedsExamCodeSelection(false);
      setDetectedLayoutInfo(null);
      setStep1Error(translateError(err, 'questionBank.uploadExamModal.errors.analyzeFailed'));
    } finally {
      if (seq === analyzeSeqRef.current) {
        setAnalyzing(false);
      }
      if (analyzeAbortRef.current === controller) {
        analyzeAbortRef.current = null;
      }
    }
  };

  const handleSelectWordFile = (file: File | null) => {
    if (!file) return;
    if (!/\.docx$/i.test(file.name)) {
      setStep1Error(t('classes.classExams.uploadWizard.errors.invalidWordFormat'));
      return;
    }
    if (file.size > MAX_FILE_BYTES) {
      setStep1Error(t('classes.classExams.uploadWizard.errors.fileTooLarge', { name: file.name }));
      return;
    }
    setStep1Error('');
    setWordFile(file);
    setSelectedExamCode('');
    setExamTitle(stripDocxExtension(file.name));
    runAnalyze(file, excelFile, '');
  };

  const handleSelectExcelFile = (file: File | null) => {
    if (!file) return;
    if (!/\.(xlsx|xls)$/i.test(file.name)) {
      setStep1Error(t('classes.classExams.uploadWizard.errors.invalidExcelFormat'));
      return;
    }
    if (file.size > MAX_FILE_BYTES) {
      setStep1Error(t('classes.classExams.uploadWizard.errors.fileTooLarge', { name: file.name }));
      return;
    }
    setStep1Error('');
    setExcelFile(file);
    setSelectedExamCode('');
    runAnalyze(wordFile, file, '');
  };

  const updateItemAt = (
    idx: number,
    updater: (prev: PreviewQuestionEntry) => PreviewQuestionEntry
  ) => {
    setItems((prev) => prev.map((it, i) => (i === idx ? updater(it) : it)));
  };

  const toggleCorrectOptionAt = (itemIdx: number, optIdx: number) => {
    updateItemAt(itemIdx, (prev) => {
      const qt = normalizeQuestionTypeClient(prev.questionType);
      const nextOpts = prev.options.map((o, j) =>
        qt === 'multiple_choice'
          ? j === optIdx
            ? { ...o, isCorrect: !o.isCorrect }
            : o
          : { ...o, isCorrect: j === optIdx }
      );
      return {
        ...prev,
        options: nextOpts,
        hasConfirmedAnswer: nextOpts.some((o) => o.isCorrect),
        hasBlockingError: false,
      };
    });
  };

  const removeItemAt = (targetIdx: number) => {
    setItems((prev) => prev.filter((_, i) => i !== targetIdx));
    setEditingIndex((prev) => {
      if (prev === null) return null;
      if (prev === targetIdx) return null;
      return prev > targetIdx ? prev - 1 : prev;
    });
  };

  const removeAllBlocking = () => {
    const blockingSet = new Set(evaluatedItems.filter((e) => e.isBlocking).map((e) => e.idx));
    if (blockingSet.size === 0) return;
    setItems((prev) => prev.filter((_, i) => !blockingSet.has(i)));
    setEditingIndex(null);
  };

  const handleApplyBulkPoints = () => {
    const val = Number(String(bulkPointsInput).replace(',', '.'));
    if (!Number.isFinite(val) || val < 0.01 || val > 100 || items.length === 0) return;
    const rounded = Math.round(val * 10000) / 10000;
    setItems((prev) => prev.map((it) => ({ ...it, points: rounded })));
  };

  const handleDistribute10Points = () => {
    if (items.length === 0) return;
    const per = Math.max(0.01, Math.round((10 / items.length) * 10000) / 10000);
    setBulkPointsInput(String(per));
    setItems((prev) => prev.map((it) => ({ ...it, points: per })));
  };

  const handleProceedToStep2 = () => {
    if (!wordFile) {
      setStep1Error(t('questionBank.uploadExamModal.errors.needWord'));
      return;
    }
    if (!excelFile) {
      setStep1Error(t('questionBank.uploadExamModal.errors.needExcel'));
      return;
    }
    if (needsExamCodeSelection && !selectedExamCode) {
      setStep1Error(t('questionBank.uploadExamModal.errors.needExamCode'));
      return;
    }
    if (items.length === 0) {
      setStep1Error(t('classes.classExams.uploadWizard.errors.noValidQuestions'));
      return;
    }
    setStep1Error('');
    setStep(2);
  };

  const handleSaveExam = async (publishNow: boolean) => {
    setStep3Error('');
    const cleanTitle = examTitle.trim();
    if (!cleanTitle) {
      setStep3Error(t('examBuilder.validation.needTitle'));
      return;
    }
    if (!subjectId) {
      setStep3Error(t('examBuilder.validation.needSubject'));
      return;
    }
    if (dateWindowErrorMsg) {
      setStep3Error(dateWindowErrorMsg);
      return;
    }
    const cleanPassScore = passScore.trim();
    let parsedPassScore: number | null = null;
    if (cleanPassScore !== '') {
      const n = Number(cleanPassScore.replace(',', '.'));
      if (!Number.isFinite(n) || n < 0 || n > 10) {
        setStep3Error(t('examBuilder.validation.invalidPassScore'));
        return;
      }
      parsedPassScore = Math.round(n * 100) / 100;
    }
    if (!isPublic && selectedClassIds.length === 0) {
      setStep3Error(t('examBuilder.validation.needClassOrPublic'));
      return;
    }
    if (items.length === 0 || blockingCount > 0) {
      setStep3Error(t('examBuilder.validation.needQuestions'));
      return;
    }

    setSubmitting(true);
    try {
      const payload = {
        title: cleanTitle,
        subject_id: subjectId,
        description: description.trim(),
        duration_min: Math.max(1, Math.min(300, Number(durationMin) || 45)),
        start_at: startAt || '',
        end_at: endAt || '',
        pass_score: parsedPassScore,
        exam_password: examPassword.trim() ? examPassword : undefined,
        shuffle_questions: shuffleQuestions,
        shuffle_options: shuffleOptions,
        review_mode: reviewMode,
        allow_review: reviewMode !== 'never',
        show_score_after_submit: showScoreAfterSubmit,
        max_attempts: Math.max(1, Math.min(20, Math.round(Number(maxAttempts) || 1))),
        score_mode: scoreMode,
        require_fullscreen: requireFullscreen,
        block_copy_context: blockCopyContext,
        block_tab_key: blockTabKey,
        max_violations: Math.max(1, Math.min(50, Math.round(Number(maxViolations) || 3))),
        violation_action: violationAction,
        is_published: publishNow,
        is_public: isPublic,
        class_ids: isPublic ? [] : selectedClassIds,
        questions: items.map((it) => {
          const qt = normalizeQuestionTypeClient(it.questionType);
          const cfg = { ...(it.answerConfig || {}) };
          if (it.sectionHeader && !cfg.section_header) {
            cfg.section_header = it.sectionHeader;
          }
          if (Array.isArray(cfg.statements)) {
            cfg.statements = cfg.statements.map((st, sIdx) => ({
              key: st.key || (['a', 'b', 'c', 'd'][sIdx] as 'a' | 'b' | 'c' | 'd'),
              text: stripLeakedSectionHeaderFromText(st.text || '').trim(),
              correct: Boolean(st.correct),
            }));
          }
          return {
            topic: it.topic || 'Chung',
            content: it.content.trim(),
            image_url: it.imageUrl || '',
            explanation: (it.explanation || '').trim(),
            difficulty: it.difficulty || 'medium',
            question_type: qt,
            answer_config: cfg,
            options:
              qt === 'true_false_group'
                ? []
                : (it.options || [])
                    .filter((o) => stripLeakedSectionHeaderFromText(o.text).trim().length > 0)
                    .map((o) => ({
                      content: stripLeakedSectionHeaderFromText(o.text).trim(),
                      is_correct: Boolean(o.isCorrect),
                    })),
            points: Math.max(0.01, Math.min(100, Number(it.points) || 1)),
          };
        }),
      };

      await apiFetch('/api/exams', {
        method: 'POST',
        body: JSON.stringify(payload),
      });

      onSaved(
        publishNow
          ? t('examBuilder.notices.createdPublished')
          : t('examBuilder.notices.createdDraft')
      );
      onClose();
    } catch (err) {
      setStep3Error(translateError(err, 'examBuilder.saveFailed'));
    } finally {
      setSubmitting(false);
    }
  };

  const stepLabels = [
    t('classes.classExams.uploadWizard.steps.step1'),
    t('classes.classExams.uploadWizard.steps.step2'),
    t('classes.classExams.uploadWizard.steps.step3'),
  ];

  const editingFormQuestion =
    formEditingIndex !== null && items[formEditingIndex]
      ? previewEntryToQuestion(items[formEditingIndex], -(formEditingIndex + 1))
      : null;

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-3 sm:p-5 overflow-y-auto">
      <div className="bg-white border border-slate-200 rounded-2xl max-w-5xl w-full my-4 flex flex-col max-h-[92vh] shadow-xl">
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4 shrink-0">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <FileSpreadsheet className="w-5 h-5 text-blue-700 shrink-0" />
              <h3 className="font-display text-lg font-bold text-slate-900 truncate">
                {t('exams.uploadExamModal.title')}
              </h3>
            </div>
            <p className="text-xs text-slate-500 mt-0.5 truncate">
              {t('exams.uploadExamModal.subtitle')}
            </p>
          </div>
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            aria-label={t('common.close')}
            className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg disabled:opacity-50"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Stepper */}
        <div className="px-6 py-3 bg-slate-50/80 border-b border-slate-200 shrink-0">
          <ol className="flex items-center gap-2 sm:gap-4 text-xs">
            {stepLabels.map((label, idx) => {
              const sNum = (idx + 1) as UploadStep;
              const active = step === sNum;
              const done = step > sNum;
              return (
                <li key={sNum} className="flex items-center gap-2 min-w-0">
                  <span
                    className={`w-6 h-6 rounded-full flex items-center justify-center font-mono font-bold text-xs shrink-0 ${
                      done
                        ? 'bg-emerald-600 text-white'
                        : active
                          ? 'bg-blue-700 text-white'
                          : 'bg-slate-200 text-slate-600'
                    }`}
                  >
                    {done ? <Check className="w-3.5 h-3.5" /> : sNum}
                  </span>
                  <span
                    className={`truncate ${
                      active
                        ? 'font-semibold text-slate-900'
                        : done
                          ? 'font-medium text-emerald-800'
                          : 'text-slate-500'
                    }`}
                  >
                    {label}
                  </span>
                  {sNum < 3 && <span className="text-slate-300 hidden sm:inline">/</span>}
                </li>
              );
            })}
          </ol>
        </div>

        {/* Body */}
        <div className="p-6 overflow-y-auto flex-1 space-y-5">
          {/* ---------------- STEP 1: UPLOAD WORD & EXCEL ---------------- */}
          {step === 1 && (
            <div className="space-y-4">
              {step1Error && (
                <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-xs sm:text-sm text-red-800 flex items-start gap-2.5">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{step1Error}</span>
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {/* Word Dropzone */}
                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDragTarget('word');
                  }}
                  onDragLeave={() => setDragTarget((d) => (d === 'word' ? null : d))}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDragTarget(null);
                    const f = e.dataTransfer.files?.[0] || null;
                    handleSelectWordFile(f);
                  }}
                  onClick={() => wordInputRef.current?.click()}
                  className={`p-5 rounded-xl border-2 border-dashed cursor-pointer transition-colors space-y-3 ${
                    dragTarget === 'word'
                      ? 'border-blue-600 bg-blue-50/70'
                      : wordFile
                        ? 'border-emerald-400 bg-emerald-50/40'
                        : 'border-slate-300 bg-slate-50/60 hover:border-blue-400 hover:bg-blue-50/30'
                  }`}
                >
                  <input
                    ref={wordInputRef}
                    type="file"
                    accept=".docx"
                    className="hidden"
                    onChange={(e) => {
                      handleSelectWordFile(e.target.files?.[0] || null);
                      e.target.value = '';
                    }}
                  />
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <span className="w-9 h-9 rounded-lg bg-blue-100 text-blue-700 flex items-center justify-center shrink-0">
                        <FileText className="w-5 h-5" />
                      </span>
                      <div>
                        <p className="text-sm font-semibold text-slate-900">
                          {t('classes.classExams.uploadWizard.step1.wordDropTitle')}
                        </p>
                        <p className="text-xs text-slate-500">
                          .docx
                        </p>
                      </div>
                    </div>
                  </div>
                  {wordFile ? (
                    <div className="p-2.5 rounded-lg bg-white border border-emerald-200 flex items-center justify-between gap-2 text-xs">
                      <div className="min-w-0">
                        <p className="font-semibold text-slate-900 truncate">{wordFile.name}</p>
                        <p className="text-slate-500">{formatFileSizeLabel(wordFile.size, t)}</p>
                      </div>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setWordFile(null);
                          setItems([]);
                        }}
                        className="px-2 py-1 text-slate-600 hover:text-red-700 font-medium"
                      >
                        {t('classes.classExams.uploadWizard.step1.replaceFileBtn')}
                      </button>
                    </div>
                  ) : (
                    <div className="py-2 text-xs text-slate-500 flex items-center gap-2">
                      <Upload className="w-4 h-4 text-slate-400 shrink-0" />
                      <span>{t('classes.classExams.uploadWizard.step1.wordDropHint')}</span>
                    </div>
                  )}
                </div>

                {/* Excel Dropzone */}
                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDragTarget('excel');
                  }}
                  onDragLeave={() => setDragTarget((d) => (d === 'excel' ? null : d))}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDragTarget(null);
                    const f = e.dataTransfer.files?.[0] || null;
                    handleSelectExcelFile(f);
                  }}
                  onClick={() => excelInputRef.current?.click()}
                  className={`p-5 rounded-xl border-2 border-dashed cursor-pointer transition-colors space-y-3 ${
                    dragTarget === 'excel'
                      ? 'border-emerald-600 bg-emerald-50/70'
                      : excelFile
                        ? 'border-emerald-400 bg-emerald-50/40'
                        : 'border-slate-300 bg-slate-50/60 hover:border-emerald-400 hover:bg-emerald-50/30'
                  }`}
                >
                  <input
                    ref={excelInputRef}
                    type="file"
                    accept=".xlsx,.xls"
                    className="hidden"
                    onChange={(e) => {
                      handleSelectExcelFile(e.target.files?.[0] || null);
                      e.target.value = '';
                    }}
                  />
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <span className="w-9 h-9 rounded-lg bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
                        <FileSpreadsheet className="w-5 h-5" />
                      </span>
                      <div>
                        <p className="text-sm font-semibold text-slate-900">
                          {t('classes.classExams.uploadWizard.step1.excelDropTitle')}
                        </p>
                        <p className="text-xs text-slate-500">
                          .xlsx / .xls
                        </p>
                      </div>
                    </div>
                  </div>
                  {excelFile ? (
                    <div className="p-2.5 rounded-lg bg-white border border-emerald-200 flex items-center justify-between gap-2 text-xs">
                      <div className="min-w-0">
                        <p className="font-semibold text-slate-900 truncate">{excelFile.name}</p>
                        <p className="text-slate-500">{formatFileSizeLabel(excelFile.size, t)}</p>
                      </div>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setExcelFile(null);
                          setItems([]);
                        }}
                        className="px-2 py-1 text-slate-600 hover:text-red-700 font-medium"
                      >
                        {t('classes.classExams.uploadWizard.step1.replaceFileBtn')}
                      </button>
                    </div>
                  ) : (
                    <div className="py-2 text-xs text-slate-500 flex items-center gap-2">
                      <Upload className="w-4 h-4 text-slate-400 shrink-0" />
                      <span>{t('classes.classExams.uploadWizard.step1.excelDropHint')}</span>
                    </div>
                  )}
                </div>
              </div>

              {/* Sample Downloads & Guide */}
              <div className="px-4 py-3 rounded-xl bg-slate-50 border border-slate-200 flex flex-wrap items-center justify-between gap-3 text-xs">
                <div className="flex flex-wrap items-center gap-3">
                  <span className="font-medium text-slate-600">
                    {t('classes.classExams.uploadWizard.step1.downloadTemplatesLabel')}
                  </span>
                  <button
                    type="button"
                    onClick={async () => {
                      setStep1Error('');
                      try {
                        await downloadWithAuth('/api/exams/template-docx', 'mau-de-thi-trac-nghiem.docx');
                      } catch (err) {
                        setStep1Error(translateError(err, 'classes.classExams.uploadWizard.errors.templateDownloadFailed'));
                      }
                    }}
                    className="inline-flex items-center gap-1 font-medium text-blue-700 hover:underline"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>{t('classes.classExams.uploadWizard.step1.downloadSampleWord')}</span>
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      setStep1Error('');
                      try {
                        await downloadWithAuth('/api/exams/template-xlsx', 'mau-nhap-cau-tra-loi.xlsx');
                      } catch (err) {
                        setStep1Error(translateError(err, 'classes.classExams.uploadWizard.errors.templateDownloadFailed'));
                      }
                    }}
                    className="inline-flex items-center gap-1 font-medium text-emerald-700 hover:underline"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>{t('classes.classExams.uploadWizard.step1.downloadSampleExcel')}</span>
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => setShowGuide((v) => !v)}
                  className="inline-flex items-center gap-1.5 font-medium text-slate-700 hover:text-blue-700"
                >
                  <HelpCircle className="w-3.5 h-3.5" />
                  <span>
                    {showGuide
                      ? t('classes.classExams.uploadWizard.step1.hideGuideBtn')
                      : t('classes.classExams.uploadWizard.step1.toggleGuideBtn')}
                  </span>
                  {showGuide ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                </button>
              </div>

              {showGuide && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 p-4 rounded-xl bg-slate-50/80 border border-slate-200 text-xs text-slate-600">
                  <div className="space-y-1.5">
                    <h5 className="font-semibold text-slate-900">
                      {t('classes.classExams.uploadWizard.step1.guide.wordTitle')}
                    </h5>
                    <p>• {t('classes.classExams.uploadWizard.step1.guide.wordLine1')}</p>
                    <p>• {t('classes.classExams.uploadWizard.step1.guide.wordLine2')}</p>
                    <p>• {t('classes.classExams.uploadWizard.step1.guide.wordLine3')}</p>
                  </div>
                  <div className="space-y-1.5">
                    <h5 className="font-semibold text-slate-900">
                      {t('classes.classExams.uploadWizard.step1.guide.excelTitle')}
                    </h5>
                    <p>• {t('classes.classExams.uploadWizard.step1.guide.excelLine1')}</p>
                    <p>• {t('classes.classExams.uploadWizard.step1.guide.excelLine2')}</p>
                  </div>
                </div>
              )}

              {/* Exam Code Selector */}
              {availableExamCodes.length > 0 && (
                <div
                  className={`px-4 py-3 rounded-xl border text-xs space-y-2 ${
                    needsExamCodeSelection && !selectedExamCode
                      ? 'bg-amber-50 border-amber-300 text-amber-950'
                      : 'bg-blue-50/60 border-blue-200 text-slate-800'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold">
                      {needsExamCodeSelection && !selectedExamCode
                        ? t('questionBank.uploadExamModal.needExamCodeBanner', {
                            count: availableExamCodes.length,
                          })
                        : t('questionBank.uploadExamModal.matchedExamCodeBanner', {
                            code: selectedExamCode,
                          })}
                    </span>
                    {detectedLayoutInfo?.sheetName && (
                      <span className="text-[11px] text-slate-500">
                        {t('questionBank.uploadExamModal.sheetLayoutTag', {
                          sheet: detectedLayoutInfo.sheetName,
                          layout:
                            detectedLayoutInfo.layout === 'horizontal'
                              ? t('questionBank.uploadExamModal.layoutHorizontal')
                              : detectedLayoutInfo.layout === 'vertical' ||
                                  detectedLayoutInfo.layout === 'transposed_vertical'
                                ? t('questionBank.uploadExamModal.layoutVertical')
                                : t('questionBank.uploadExamModal.layoutAuto'),
                        })}
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <label htmlFor="upload-exam-code-select" className="text-xs font-medium text-slate-700">
                      {t('questionBank.uploadExamModal.selectExamCodeLabel')}
                    </label>
                    <select
                      id="upload-exam-code-select"
                      value={selectedExamCode}
                      onChange={(e) => {
                        const code = e.target.value;
                        setSelectedExamCode(code);
                        if (code) {
                          runAnalyze(wordFile, excelFile, code);
                        }
                      }}
                      className="h-8 px-2.5 text-xs border border-slate-300 rounded-md bg-white font-mono font-semibold text-slate-900"
                    >
                      <option value="">{t('questionBank.uploadExamModal.selectExamCodeDefault')}</option>
                      {availableExamCodes.map((code) => (
                        <option key={code} value={code}>
                          {t('questionBank.uploadExamModal.examCodeOption', { code })}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              )}

              {analyzing && (
                <div className="p-3.5 rounded-xl bg-blue-50 border border-blue-200 text-xs sm:text-sm text-blue-800 flex items-center gap-2.5">
                  <RefreshCw className="w-4 h-4 animate-spin shrink-0" />
                  <span>{t('classes.classExams.uploadWizard.step1.analyzing')}</span>
                </div>
              )}

              {!analyzing && items.length > 0 && (
                <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs sm:text-sm text-emerald-900 space-y-1">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                      <span>
                        {t('classes.classExams.uploadWizard.step1.readySummary', {
                          total: items.length,
                          matched: items.filter((i) => i.hasConfirmedAnswer).length,
                        })}
                      </span>
                      {detectedExamCode && (
                        <span className="px-2 py-0.5 rounded bg-white border border-emerald-300 text-emerald-800 text-xs font-mono font-semibold">
                          {t('questionBank.uploadExamModal.detectedExamCodeTag', { code: detectedExamCode })}
                        </span>
                      )}
                    </div>
                    {blockingCount > 0 && (
                      <span className="text-xs font-semibold text-amber-800">
                        {t('classes.classExams.uploadWizard.step2.blockingBadge', { count: blockingCount })}
                      </span>
                    )}
                  </div>
                  {excelSummary?.matchStrategyNote && (
                    <div className="text-xs text-emerald-800/90 pl-6">
                      {excelSummary.matchStrategyNote}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* ---------------- STEP 2: PREVIEW & QUICK EDIT ---------------- */}
          {step === 2 && (
            <div className="space-y-4">
              {wordFile && (
                <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-3">
                      <span className="text-slate-500">{t('classes.classExams.uploadWizard.step2.fileMetaLabel')}</span>
                      <span className="font-semibold text-slate-900">{wordFile.name}</span>
                      <span className="text-slate-400">·</span>
                      <span className="text-slate-500">{t('classes.classExams.uploadWizard.step2.examCodeMetaLabel')}</span>
                      <span className="px-2 py-0.5 rounded bg-white border border-slate-300 font-mono font-bold text-slate-900">
                        {detectedExamCode || t('classes.classExams.uploadWizard.step2.unknownExamCode')}
                      </span>
                    </div>
                  </div>

                  {partStructureSummaries.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-slate-200/80">
                      <span className="text-slate-500 font-medium">
                        {t('classes.classExams.uploadWizard.step2.structureSummaryLabel')}
                      </span>
                      <span className="font-semibold text-slate-800">
                        {partStructureSummaries
                          .map((ps) => {
                            const partLabel = t('classes.classExams.uploadWizard.step2.partStructureItem', {
                              part: ps.label,
                              count: ps.count,
                            });
                            if (ps.firstQuestionNumber !== null && ps.lastQuestionNumber !== null) {
                              const rangeLabel =
                                ps.firstQuestionNumber === ps.lastQuestionNumber
                                  ? t('classes.classExams.uploadWizard.step2.partRangeSame', {
                                      num: ps.firstQuestionNumber,
                                    })
                                  : t('classes.classExams.uploadWizard.step2.partRangeSpan', {
                                      first: ps.firstQuestionNumber,
                                      last: ps.lastQuestionNumber,
                                    });
                              return `${partLabel} (${rangeLabel})`;
                            }
                            return partLabel;
                          })
                          .join(' · ')}
                      </span>
                    </div>
                  )}

                  {excelSummary?.matchStrategyNote && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                      <span className="text-slate-500 font-medium">
                        {t('classes.classExams.uploadWizard.step2.excelMatchLabel')}
                      </span>
                      <span className="text-slate-700">{excelSummary.matchStrategyNote}</span>
                    </div>
                  )}
                </div>
              )}

              {(excelCodeMissing || analyzeErrors.length > 0) && (
                <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-xs text-red-900 space-y-1">
                  {excelCodeMissing && fileExamCode && (
                    <div className="flex items-start gap-2 font-semibold">
                      <AlertCircle className="w-4 h-4 text-red-700 shrink-0 mt-0.5" />
                      <span>
                        {t('classes.classExams.uploadWizard.step1.excelCodeMissingBanner', {
                          code: fileExamCode,
                          available: availableExamCodes.join(', ') || '—',
                        })}
                      </span>
                    </div>
                  )}
                  {analyzeErrors.slice(0, 5).map((errLine, eIdx) => (
                    <div key={eIdx} className="flex items-start gap-2">
                      <AlertCircle className="w-3.5 h-3.5 text-red-600 shrink-0 mt-0.5" />
                      <span>{errLine}</span>
                    </div>
                  ))}
                </div>
              )}

              {wordWarnings.length > 0 && (
                <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-300 text-xs text-amber-900 space-y-1">
                  {wordWarnings.map((wMsg, wIdx) => (
                    <div key={wIdx} className="flex items-start gap-2">
                      <AlertTriangle className="w-3.5 h-3.5 text-amber-700 shrink-0 mt-0.5" />
                      <span>{wMsg}</span>
                    </div>
                  ))}
                </div>
              )}

              {/* Summary Bar */}
              <div
                className={`p-3.5 rounded-xl border flex flex-wrap items-center justify-between gap-3 text-xs sm:text-sm ${
                  blockingCount > 0 || excelCodeMissing
                    ? 'bg-red-50 border-red-200 text-red-900'
                    : 'bg-emerald-50 border-emerald-200 text-emerald-900'
                }`}
              >
                <div className="flex flex-wrap items-center gap-2.5">
                  {blockingCount > 0 ? (
                    <AlertTriangle className="w-4 h-4 text-red-700 shrink-0" />
                  ) : (
                    <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                  )}
                  <span className="font-semibold font-mono tabular-nums">
                    {t('classes.classExams.uploadWizard.step2.summaryBanner', {
                      total: items.length,
                      valid: validCount,
                    })}
                  </span>
                  <span className="text-xs">
                    ·{' '}
                    {blockingCount > 0
                      ? t('classes.classExams.uploadWizard.step2.blockingBadge', { count: blockingCount })
                      : t('classes.classExams.uploadWizard.step2.readyBadge')}
                  </span>
                  {detectedExamCode && (
                    <span className="px-2 py-0.5 rounded bg-white border border-slate-300 text-slate-800 text-xs font-mono font-semibold">
                      {t('questionBank.uploadExamModal.detectedExamCodeTag', { code: detectedExamCode })}
                    </span>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setFormEditingIndex(null);
                      setShowQuestionFormModal(true);
                    }}
                    className="px-3 py-1.5 text-xs font-medium bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg inline-flex items-center gap-1"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>{t('examBuilder.addQuestionBtn')}</span>
                  </button>
                  {blockingCount > 0 && (
                    <button
                      type="button"
                      onClick={() => setConfirmRemoveTarget({ type: 'blocking', count: blockingCount })}
                      className="px-3 py-1.5 text-xs font-medium bg-white border border-red-300 text-red-700 hover:bg-red-100 rounded-lg"
                    >
                      {t('classes.classExams.uploadWizard.step2.removeAllErrorsBtn', { count: blockingCount })}
                    </button>
                  )}
                </div>
              </div>

              {/* Points Toolbar */}
              <div className="px-4 py-2.5 rounded-xl bg-slate-50 border border-slate-200 flex flex-wrap items-center justify-between gap-3 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium text-slate-700">{t('examBuilder.bulkPointsLabel')}:</span>
                  <input
                    type="number"
                    min={0.01}
                    max={100}
                    step={0.25}
                    value={bulkPointsInput}
                    onChange={(e) => setBulkPointsInput(e.target.value)}
                    className="w-20 h-8 px-2 text-xs font-mono text-right bg-white border border-slate-300 rounded-md"
                  />
                  <button
                    type="button"
                    disabled={items.length === 0}
                    onClick={handleApplyBulkPoints}
                    className="h-8 px-3 text-xs font-medium bg-blue-700 hover:bg-blue-800 text-white rounded-md disabled:opacity-50"
                  >
                    {t('common.apply')}
                  </button>
                  <button
                    type="button"
                    disabled={items.length === 0}
                    onClick={handleDistribute10Points}
                    className="h-8 px-3 text-xs font-medium bg-white border border-blue-200 text-blue-700 hover:bg-blue-50 rounded-md disabled:opacity-50"
                  >
                    {t('examBuilder.split10Btn')}
                  </button>
                </div>
                <span className="font-mono text-slate-600 tabular-nums">
                  {t('examBuilder.rawPointsSummary', { total: totalPoints })}
                </span>
              </div>

              {/* Question List */}
              {evaluatedItems.length === 0 ? (
                <div className="p-8 rounded-xl border border-slate-200 bg-slate-50 text-center space-y-3 text-sm text-slate-500">
                  <p>{t('classes.classExams.uploadWizard.step2.emptyAfterRemoval')}</p>
                  <button
                    type="button"
                    onClick={() => {
                      setFormEditingIndex(null);
                      setShowQuestionFormModal(true);
                    }}
                    className="px-4 py-2 text-xs font-medium bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg inline-flex items-center gap-1.5"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>{t('examBuilder.addQuestionBtn')}</span>
                  </button>
                </div>
              ) : (
                <div className="border border-slate-200 rounded-xl divide-y divide-slate-200">
                  {evaluatedItems.map(({ item, idx, qNum, blockingErrors, warnings, isBlocking }) => {
                    const isEditing = editingIndex === idx;
                    const qt = normalizeQuestionTypeClient(item.questionType);
                    const isOptType = isOptionBasedQuestionType(qt);
                    const sectionHeader = (item.sectionHeader || item.answerConfig?.section_header || '').trim();
                    const prevSectionHeader =
                      idx > 0
                        ? (
                            evaluatedItems[idx - 1].item.sectionHeader ||
                            evaluatedItems[idx - 1].item.answerConfig?.section_header ||
                            ''
                          ).trim()
                        : '';
                    const showSectionBanner = Boolean(sectionHeader && sectionHeader !== prevSectionHeader);
                    return (
                      <React.Fragment key={idx}>
                        {showSectionBanner && (
                          <div className="px-4 py-2.5 bg-slate-100/80 text-xs font-semibold text-slate-800 leading-relaxed">
                            {sectionHeader}
                          </div>
                        )}
                      <div
                        className={`p-4 space-y-3 text-xs sm:text-sm ${
                          isBlocking ? 'bg-red-50/40' : 'bg-white'
                        }`}
                      >
                        {/* Top row */}
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2 min-w-0">
                            <span className="font-semibold text-slate-900 font-mono tabular-nums">
                              {(item.partNumber ?? 1) > 1
                                ? t('classes.classExams.uploadWizard.step2.partQuestionLabel', {
                                    part: item.partNumber === 2 ? 'II' : item.partNumber === 3 ? 'III' : item.partNumber,
                                    num: qNum,
                                  })
                                : t('questionBank.uploadExamModal.questionLabel', { num: qNum })}
                            </span>
                            <span
                              className={`px-1.5 py-0.5 text-[10px] font-medium rounded border ${getQuestionTypeBadgeClasses(qt)}`}
                            >
                              {t(`questionBank.types.${qt}`)}
                            </span>
                            <span className="text-[11px] text-slate-500">
                              · {item.topic || 'Chung'}
                            </span>
                            {isBlocking && (
                              <span className="px-2 py-0.5 rounded bg-red-100 text-red-800 text-[11px] font-semibold">
                                {t('classes.classExams.uploadWizard.step2.blockingTag')}
                              </span>
                            )}
                            {warnings.length > 0 && (
                              <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-900 text-[11px] font-semibold">
                                {t('classes.classExams.uploadWizard.step2.warningTag')}
                              </span>
                            )}
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                            <div className="flex items-center gap-1 mr-1">
                              <input
                                type="number"
                                min={0.01}
                                max={100}
                                step={0.25}
                                value={item.points}
                                onChange={(e) => {
                                  const nextPts = Number(e.target.value);
                                  if (!Number.isFinite(nextPts) || nextPts <= 0) return;
                                  updateItemAt(idx, (prev) => ({
                                    ...prev,
                                    points: Math.min(100, nextPts),
                                  }));
                                }}
                                aria-label={t('examBuilder.questionPointTitle', { num: qNum })}
                                className="w-16 h-7 px-1.5 text-xs font-mono text-right border border-slate-300 rounded bg-white"
                              />
                              <span className="text-[11px] text-slate-500">{t('exams.uploadExamModal.pointsUnit')}</span>
                            </div>

                            <button
                              type="button"
                              onClick={() => setEditingIndex(isEditing ? null : idx)}
                              className={`px-2.5 py-1 text-xs font-medium rounded-md border inline-flex items-center gap-1 ${
                                isEditing
                                  ? 'bg-blue-700 text-white border-blue-700'
                                  : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                              }`}
                            >
                              <Edit3 className="w-3 h-3" />
                              <span>
                                {isEditing
                                  ? t('questionBank.uploadExamModal.doneEditBtn')
                                  : t('questionBank.uploadExamModal.editQuestionBtn')}
                              </span>
                            </button>

                            <button
                              type="button"
                              onClick={() => {
                                setFormEditingIndex(idx);
                                setShowQuestionFormModal(true);
                              }}
                              className="px-2.5 py-1 text-xs font-medium rounded-md border border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
                            >
                              {t('exams.uploadExamModal.fullEditBtn')}
                            </button>

                            <button
                              type="button"
                              onClick={() => setConfirmRemoveTarget({ type: 'single', idx, qNum })}
                              aria-label={t('examBuilder.removeQuestion')}
                              className="p-1.5 text-slate-400 hover:text-red-600 rounded-md"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>

                        {/* Errors & warnings */}
                        {(blockingErrors.length > 0 || warnings.length > 0) && (
                          <div className="space-y-1">
                            {blockingErrors.map((errMsg, eIdx) => (
                              <p
                                key={`blk_${eIdx}`}
                                className="text-xs font-medium text-red-700 flex items-center gap-1.5"
                              >
                                <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                                <span>{errMsg}</span>
                              </p>
                            ))}
                            {warnings.map((wMsg, wIdx) => (
                              <p
                                key={`wrn_${wIdx}`}
                                className="text-xs font-medium text-amber-700 flex items-center gap-1.5"
                              >
                                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                                <span>{wMsg}</span>
                              </p>
                            ))}
                          </div>
                        )}

                        {isEditing ? (
                          <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 space-y-3">
                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                              <div>
                                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                                  {t('questionBank.formModal.questionType')}
                                </label>
                                <select
                                  value={qt}
                                  onChange={(e) => {
                                    const nextQt = e.target.value as QuestionType;
                                    updateItemAt(idx, (prev) => {
                                      if (nextQt === 'true_false_group') {
                                        const existingStatements = prev.answerConfig?.statements;
                                        const keys = ['a', 'b', 'c', 'd'] as const;
                                        const statements =
                                          existingStatements && existingStatements.length === 4
                                            ? existingStatements
                                            : keys.map((k, kIdx) => ({
                                                key: k,
                                                text: prev.options[kIdx]?.text || '',
                                                correct: Boolean(prev.options[kIdx]?.isCorrect),
                                              }));
                                        return {
                                          ...prev,
                                          questionType: nextQt,
                                          options: [],
                                          answerConfig: {
                                            ...prev.answerConfig,
                                            statements,
                                            partial_weights: prev.answerConfig?.partial_weights || [0.1, 0.25, 0.5, 1],
                                          },
                                          hasConfirmedAnswer: true,
                                          hasBlockingError: false,
                                        };
                                      }
                                      if (nextQt === 'true_false') {
                                        return {
                                          ...prev,
                                          questionType: nextQt,
                                          options: [
                                            { key: 'A', text: 'Đúng', isCorrect: true },
                                            { key: 'B', text: 'Sai', isCorrect: false },
                                          ],
                                          hasConfirmedAnswer: true,
                                          hasBlockingError: false,
                                        };
                                      }
                                      if (nextQt === 'single_choice' || nextQt === 'multiple_choice') {
                                        const fallbackFromStatements = (prev.answerConfig?.statements || []).map(
                                          (st, sIdx) => ({
                                            key: String.fromCharCode(65 + sIdx),
                                            text: st.text || '',
                                            isCorrect: sIdx === 0,
                                          })
                                        );
                                        const opts =
                                          prev.options.length >= 2
                                            ? prev.options
                                            : fallbackFromStatements.length >= 2
                                              ? fallbackFromStatements
                                              : [
                                                  { key: 'A', text: '', isCorrect: true },
                                                  { key: 'B', text: '', isCorrect: false },
                                                  { key: 'C', text: '', isCorrect: false },
                                                  { key: 'D', text: '', isCorrect: false },
                                                ];
                                        return {
                                          ...prev,
                                          questionType: nextQt,
                                          options: opts,
                                        };
                                      }
                                      return { ...prev, questionType: nextQt };
                                    });
                                  }}
                                  className="w-full h-8 px-2 text-xs border border-slate-300 rounded-md bg-white"
                                >
                                  {ALL_QUESTION_TYPES.map((typeVal) => (
                                    <option key={typeVal} value={typeVal}>
                                      {t(`questionBank.types.${typeVal}`)}
                                    </option>
                                  ))}
                                </select>
                              </div>
                              <div>
                                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                                  {t('questionBank.uploadExamModal.editTopicLabel')}
                                </label>
                                <input
                                  type="text"
                                  value={item.topic || ''}
                                  onChange={(e) =>
                                    updateItemAt(idx, (prev) => ({ ...prev, topic: e.target.value }))
                                  }
                                  className="w-full h-8 px-2.5 text-xs border border-slate-300 rounded-md bg-white"
                                />
                              </div>
                              <div>
                                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                                  {t('questionBank.uploadExamModal.difficultyLabel')}
                                </label>
                                <select
                                  value={item.difficulty}
                                  onChange={(e) =>
                                    updateItemAt(idx, (prev) => ({
                                      ...prev,
                                      difficulty: e.target.value as 'easy' | 'medium' | 'hard',
                                    }))
                                  }
                                  className="w-full h-8 px-2 text-xs border border-slate-300 rounded-md bg-white"
                                >
                                  <option value="easy">{t('common.difficulty.easy')}</option>
                                  <option value="medium">{t('common.difficulty.medium')}</option>
                                  <option value="hard">{t('common.difficulty.hard')}</option>
                                </select>
                              </div>
                            </div>

                            <div>
                              <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                                {t('questionBank.uploadExamModal.editPromptLabel')} (KaTeX: $...$ / $$...$$)
                              </label>
                              <textarea
                                rows={3}
                                value={item.content}
                                onChange={(e) =>
                                  updateItemAt(idx, (prev) => ({
                                    ...prev,
                                    content: e.target.value,
                                    hasBlockingError: false,
                                  }))
                                }
                                className="w-full p-2 text-xs border border-slate-300 rounded-md bg-white font-mono"
                              />
                              {item.content.trim() && (
                                <div className="mt-1.5 p-2 rounded bg-white border border-slate-200 text-xs text-slate-900">
                                  <MathText text={item.content} />
                                </div>
                              )}
                            </div>

                            {isOptType ? (
                              <div className="space-y-1.5">
                                <div className="flex items-center justify-between">
                                  <span className="text-[11px] font-semibold text-slate-700">
                                    {t('questionBank.uploadExamModal.editOptionsLabel')}
                                  </span>
                                  {qt !== 'true_false' && item.options.length < 6 && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        updateItemAt(idx, (prev) => ({
                                          ...prev,
                                          options: [
                                            ...prev.options,
                                            {
                                              key: String.fromCharCode(65 + prev.options.length),
                                              text: '',
                                              isCorrect: false,
                                            },
                                          ],
                                        }))
                                      }
                                      className="text-[11px] font-medium text-blue-700 hover:underline inline-flex items-center gap-0.5"
                                    >
                                      <Plus className="w-3 h-3" />
                                      <span>{t('questionBank.uploadExamModal.addOptionBtn')}</span>
                                    </button>
                                  )}
                                </div>
                                {item.options.map((opt, optIdx) => (
                                  <div key={optIdx} className="space-y-1">
                                    <div className="flex items-center gap-2">
                                      <input
                                        type={qt === 'multiple_choice' ? 'checkbox' : 'radio'}
                                        name={`upload_edit_opt_${idx}`}
                                        checked={opt.isCorrect}
                                        onChange={() => toggleCorrectOptionAt(idx, optIdx)}
                                        className="h-3.5 w-3.5 accent-emerald-700 shrink-0"
                                      />
                                      <span className="font-mono text-[11px] font-semibold w-4 text-slate-700">
                                        {String.fromCharCode(65 + optIdx)}.
                                      </span>
                                      <input
                                        type="text"
                                        value={opt.text}
                                        onChange={(e) => {
                                          const val = e.target.value;
                                          updateItemAt(idx, (prev) => ({
                                            ...prev,
                                            options: prev.options.map((o, j) =>
                                              j === optIdx ? { ...o, text: val } : o
                                            ),
                                          }));
                                        }}
                                        className="flex-1 h-8 px-2.5 text-xs border border-slate-300 rounded-md bg-white"
                                      />
                                      {qt !== 'true_false' && item.options.length > 2 && (
                                        <button
                                          type="button"
                                          onClick={() =>
                                            updateItemAt(idx, (prev) => {
                                              const filtered = prev.options.filter((_, j) => j !== optIdx);
                                              return {
                                                ...prev,
                                                options: filtered.map((o, j) => ({
                                                  ...o,
                                                  key: String.fromCharCode(65 + j),
                                                })),
                                                hasConfirmedAnswer: filtered.some((o) => o.isCorrect),
                                              };
                                            })
                                          }
                                          aria-label={t('questionBank.uploadExamModal.removeOptionAria')}
                                          className="p-1 text-slate-400 hover:text-red-600"
                                        >
                                          <Trash2 className="w-3.5 h-3.5" />
                                        </button>
                                      )}
                                    </div>
                                    {opt.text.includes('$') && (
                                      <div className="ml-11 text-[11px] text-slate-600">
                                        <MathText text={opt.text} />
                                      </div>
                                    )}
                                  </div>
                                ))}
                              </div>
                            ) : qt === 'true_false_group' ? (
                              <div className="space-y-2">
                                <span className="block text-[11px] font-semibold text-slate-700">
                                  {t('questionBank.formModal.tfGroupTitle')}
                                </span>
                                {(item.answerConfig?.statements && item.answerConfig.statements.length === 4
                                  ? item.answerConfig.statements
                                  : (['a', 'b', 'c', 'd'] as const).map((k) => ({ key: k, text: '', correct: false }))
                                ).map((st, sIdx) => (
                                  <div key={st.key} className="flex flex-wrap sm:flex-nowrap items-center gap-2">
                                    <span className="font-mono text-[11px] font-bold w-5 text-slate-700 shrink-0">
                                      {st.key})
                                    </span>
                                    <input
                                      type="text"
                                      value={st.text}
                                      onChange={(e) => {
                                        const val = e.target.value;
                                        updateItemAt(idx, (prev) => {
                                          const base =
                                            prev.answerConfig?.statements?.length === 4
                                              ? prev.answerConfig.statements
                                              : (['a', 'b', 'c', 'd'] as const).map((k) => ({
                                                  key: k,
                                                  text: '',
                                                  correct: false,
                                                }));
                                          const nextStatements = base.map((s, j) =>
                                            j === sIdx ? { ...s, text: val } : s
                                          );
                                          return {
                                            ...prev,
                                            hasBlockingError: false,
                                            answerConfig: {
                                              ...prev.answerConfig,
                                              statements: nextStatements,
                                            },
                                          };
                                        });
                                      }}
                                      placeholder={t('questionBank.formModal.tfStatementPlaceholder', { key: st.key })}
                                      className="flex-1 min-w-[180px] h-8 px-2.5 text-xs border border-slate-300 rounded-md bg-white"
                                    />
                                    <div className="flex items-center gap-1 shrink-0">
                                        <button
                                          type="button"
                                          onClick={() =>
                                            updateItemAt(idx, (prev) => {
                                              const base =
                                                prev.answerConfig?.statements?.length === 4
                                                  ? prev.answerConfig.statements
                                                  : (['a', 'b', 'c', 'd'] as const).map((k) => ({
                                                      key: k,
                                                      text: '',
                                                      correct: undefined as unknown as boolean,
                                                    }));
                                              const nextStatements = base.map((s, j) =>
                                                j === sIdx ? { ...s, correct: true } : s
                                              );
                                              return {
                                                ...prev,
                                                hasConfirmedAnswer: nextStatements.every(
                                                  (s) => typeof s.correct === 'boolean'
                                                ),
                                                hasBlockingError: false,
                                                answerConfig: {
                                                  ...prev.answerConfig,
                                                  statements: nextStatements,
                                                },
                                              };
                                            })
                                          }
                                          className={`px-2.5 py-1 text-[11px] font-semibold rounded border ${
                                            st.correct === true
                                              ? 'bg-emerald-600 text-white border-emerald-600'
                                              : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-50'
                                          }`}
                                        >
                                          {t('examWorkspace.trueBtn')}
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() =>
                                            updateItemAt(idx, (prev) => {
                                              const base =
                                                prev.answerConfig?.statements?.length === 4
                                                  ? prev.answerConfig.statements
                                                  : (['a', 'b', 'c', 'd'] as const).map((k) => ({
                                                      key: k,
                                                      text: '',
                                                      correct: undefined as unknown as boolean,
                                                    }));
                                              const nextStatements = base.map((s, j) =>
                                                j === sIdx ? { ...s, correct: false } : s
                                              );
                                              return {
                                                ...prev,
                                                hasConfirmedAnswer: nextStatements.every(
                                                  (s) => typeof s.correct === 'boolean'
                                                ),
                                                hasBlockingError: false,
                                                answerConfig: {
                                                  ...prev.answerConfig,
                                                  statements: nextStatements,
                                                },
                                              };
                                            })
                                          }
                                          className={`px-2.5 py-1 text-[11px] font-semibold rounded border ${
                                            st.correct === false
                                              ? 'bg-red-600 text-white border-red-600'
                                              : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-50'
                                          }`}
                                        >
                                          {t('examWorkspace.falseBtn')}
                                        </button>
                                    </div>
                                  </div>
                                ))}
                                <div className="pt-1 flex flex-wrap items-center gap-2 text-[11px]">
                                  <span className="font-medium text-slate-600">
                                    {t('questionBank.formModal.tfWeightsLabel')}
                                  </span>
                                  {([0, 1, 2, 3] as const).map((wIdx) => {
                                    const weights = item.answerConfig?.partial_weights || [0.1, 0.25, 0.5, 1];
                                    const pctVal = Math.round((weights[wIdx] ?? 0) * 100);
                                    return (
                                      <label key={wIdx} className="inline-flex items-center gap-1 bg-white border border-slate-200 rounded px-1.5 py-0.5">
                                        <span className="font-mono text-slate-500">{wIdx + 1}/4:</span>
                                        <input
                                          type="number"
                                          min={0}
                                          max={100}
                                          step={5}
                                          value={pctVal}
                                          onChange={(e) => {
                                            const nextPct = Math.max(0, Math.min(100, Number(e.target.value) || 0));
                                            updateItemAt(idx, (prev) => {
                                              const cur = [...(prev.answerConfig?.partial_weights || [0.1, 0.25, 0.5, 1])] as [
                                                number,
                                                number,
                                                number,
                                                number,
                                              ];
                                              cur[wIdx] = Math.round((nextPct / 100) * 10000) / 10000;
                                              return {
                                                ...prev,
                                                answerConfig: {
                                                  ...prev.answerConfig,
                                                  partial_weights: cur,
                                                },
                                              };
                                            });
                                          }}
                                          className="w-11 text-right font-mono text-[11px] border border-slate-300 rounded px-1 py-0.5"
                                        />
                                        <span>%</span>
                                      </label>
                                    );
                                  })}
                                </div>
                              </div>
                            ) : qt === 'fill_blank' ? (
                              <div className="space-y-1.5">
                                <div className="flex items-center justify-between">
                                  <span className="text-[11px] font-semibold text-slate-700">
                                    {t('questionBank.formModal.fillBlankTitle')}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      updateItemAt(idx, (prev) => ({
                                        ...prev,
                                        hasBlockingError: false,
                                        answerConfig: {
                                          ...prev.answerConfig,
                                          blanks: [...(prev.answerConfig?.blanks || []), { answers: [''] }],
                                        },
                                      }))
                                    }
                                    className="text-[11px] font-medium text-blue-700 hover:underline"
                                  >
                                    {t('questionBank.formModal.addBlankBtn')}
                                  </button>
                                </div>
                                {(item.answerConfig?.blanks || [{ answers: [''] }]).map((blank, bIdx) => (
                                  <div key={bIdx} className="flex items-center gap-2">
                                    <span className="text-[11px] font-medium text-slate-600 w-16 shrink-0">
                                      {t('questionBank.fillBlankSlot', { num: bIdx + 1 })}
                                    </span>
                                    <input
                                      type="text"
                                      value={(blank.answers || []).join(' | ')}
                                      onChange={(e) => {
                                        const nextAnswers = e.target.value
                                          .split('|')
                                          .map((s) => s.trim())
                                          .filter(Boolean);
                                        updateItemAt(idx, (prev) => {
                                          const curBlanks = [
                                            ...(prev.answerConfig?.blanks || [{ answers: [] }]),
                                          ];
                                          curBlanks[bIdx] = { answers: nextAnswers };
                                          return {
                                            ...prev,
                                            hasConfirmedAnswer: true,
                                            hasBlockingError: false,
                                            answerConfig: {
                                              ...prev.answerConfig,
                                              blanks: curBlanks,
                                            },
                                          };
                                        });
                                      }}
                                      placeholder={t('questionBank.formModal.blankInputPlaceholder')}
                                      className="flex-1 h-8 px-2.5 text-xs border border-slate-300 rounded-md bg-white"
                                    />
                                  </div>
                                ))}
                              </div>
                            ) : qt === 'short_answer' ? (
                              <div>
                                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                                  {t('questionBank.uploadExamModal.editShortAnswerHint')}
                                </label>
                                <input
                                  type="text"
                                  value={(item.answerConfig?.accepted_answers || []).join(' | ')}
                                  onChange={(e) => {
                                    const vals = e.target.value
                                      .split('|')
                                      .map((s) => s.trim())
                                      .filter(Boolean);
                                    updateItemAt(idx, (prev) => ({
                                      ...prev,
                                      hasConfirmedAnswer: vals.length > 0,
                                      hasBlockingError: false,
                                      answerConfig: {
                                        ...prev.answerConfig,
                                        accepted_answers: vals,
                                      },
                                    }));
                                  }}
                                  className="w-full h-8 px-2.5 text-xs border border-slate-300 rounded-md bg-white"
                                />
                              </div>
                            ) : (
                              <div>
                                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                                  {t('questionBank.uploadExamModal.editEssaySampleHint')}
                                </label>
                                <textarea
                                  rows={2}
                                  value={item.answerConfig?.sample_answer || ''}
                                  onChange={(e) =>
                                    updateItemAt(idx, (prev) => ({
                                      ...prev,
                                      hasConfirmedAnswer: true,
                                      hasBlockingError: false,
                                      answerConfig: {
                                        ...prev.answerConfig,
                                        sample_answer: e.target.value,
                                      },
                                    }))
                                  }
                                  className="w-full p-2 text-xs border border-slate-300 rounded-md bg-white"
                                />
                              </div>
                            )}

                            <div>
                              <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                                {t('questionBank.uploadExamModal.editExplanationLabel')}
                              </label>
                              <input
                                type="text"
                                value={item.explanation || ''}
                                onChange={(e) =>
                                  updateItemAt(idx, (prev) => ({
                                    ...prev,
                                    explanation: e.target.value,
                                  }))
                                }
                                className="w-full h-8 px-2.5 text-xs border border-slate-300 rounded-md bg-white"
                              />
                            </div>
                          </div>
                        ) : (
                          <>
                            <div className="text-slate-900 leading-relaxed">
                              {item.content.trim() ? (
                                <MathText text={item.content} />
                              ) : (
                                <span className="italic text-red-600">
                                  {t('questionBank.uploadExamModal.missingPromptInline')}
                                </span>
                              )}
                            </div>

                            {item.imageUrl && (
                              <img
                                src={resolveAssetUrl(item.imageUrl)}
                                alt={t('questionBank.uploadExamModal.imageAlt', { num: qNum })}
                                referrerPolicy="no-referrer"
                                className="max-h-40 rounded-lg border border-slate-200 object-contain bg-slate-50"
                              />
                            )}

                            {isOptType ? (
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                                {item.options.map((opt, optIdx) => (
                                  <label
                                    key={optIdx}
                                    className={`px-2.5 py-2 rounded-md border flex items-start gap-2 cursor-pointer transition-colors ${
                                      opt.isCorrect
                                        ? 'bg-emerald-50 border-emerald-300 text-emerald-950 font-medium'
                                        : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                                    }`}
                                  >
                                    <input
                                      type={qt === 'multiple_choice' ? 'checkbox' : 'radio'}
                                      name={`upload_preview_opt_${idx}`}
                                      checked={opt.isCorrect}
                                      onChange={() => toggleCorrectOptionAt(idx, optIdx)}
                                      className="h-3.5 w-3.5 mt-0.5 accent-emerald-700 shrink-0"
                                    />
                                    <span className="font-mono text-[11px] mt-0.5 shrink-0">
                                      {String.fromCharCode(65 + optIdx)}.
                                    </span>
                                    <span className="flex-1 min-w-0 break-words leading-relaxed">
                                      <MathText text={opt.text} />
                                    </span>
                                  </label>
                                ))}
                              </div>
                            ) : qt === 'true_false_group' ? (
                              <div className="space-y-1.5">
                                {(item.answerConfig?.statements || []).map((st, sIdx) => (
                                  <div
                                    key={st.key}
                                    className="px-2.5 py-2 rounded-md border border-slate-200 bg-slate-50/70 flex flex-wrap sm:flex-nowrap items-center justify-between gap-2 text-xs"
                                  >
                                    <div className="flex items-start gap-2 flex-1 min-w-0">
                                      <span className="font-mono font-bold text-slate-700 shrink-0 mt-0.5">
                                        {st.key})
                                      </span>
                                      <span className="text-slate-800 break-words leading-relaxed flex-1">
                                        <MathText text={st.text} />
                                      </span>
                                    </div>
                                    <div className="flex items-center gap-1 shrink-0">
                                      <button
                                        type="button"
                                        onClick={() =>
                                          updateItemAt(idx, (prev) => {
                                            const nextStatements = (prev.answerConfig?.statements || []).map((s, j) =>
                                              j === sIdx ? { ...s, correct: true } : s
                                            );
                                            return {
                                              ...prev,
                                              hasConfirmedAnswer:
                                                nextStatements.length === 4 &&
                                                nextStatements.every((s) => typeof s.correct === 'boolean'),
                                              hasBlockingError: false,
                                              answerConfig: {
                                                ...prev.answerConfig,
                                                statements: nextStatements,
                                              },
                                            };
                                          })
                                        }
                                        className={`px-2 py-0.5 text-[11px] font-semibold rounded border ${
                                          st.correct === true
                                            ? 'bg-emerald-600 text-white border-emerald-600'
                                            : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-100'
                                        }`}
                                      >
                                        {t('examWorkspace.trueBtn')}
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() =>
                                          updateItemAt(idx, (prev) => {
                                            const nextStatements = (prev.answerConfig?.statements || []).map((s, j) =>
                                              j === sIdx ? { ...s, correct: false } : s
                                            );
                                            return {
                                              ...prev,
                                              hasConfirmedAnswer:
                                                nextStatements.length === 4 &&
                                                nextStatements.every((s) => typeof s.correct === 'boolean'),
                                              hasBlockingError: false,
                                              answerConfig: {
                                                ...prev.answerConfig,
                                                statements: nextStatements,
                                              },
                                            };
                                          })
                                        }
                                        className={`px-2 py-0.5 text-[11px] font-semibold rounded border ${
                                          st.correct === false
                                            ? 'bg-red-600 text-white border-red-600'
                                            : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-100'
                                        }`}
                                      >
                                        {t('examWorkspace.falseBtn')}
                                      </button>
                                    </div>
                                  </div>
                                ))}
                              </div>
                            ) : qt === 'fill_blank' ? (
                              <div className="p-2.5 rounded-md bg-amber-50 border border-amber-200 space-y-1 text-xs">
                                {(item.answerConfig?.blanks || []).map((b, bIdx) => (
                                  <div key={bIdx}>
                                    <span className="font-semibold text-amber-900 mr-1">
                                      {t('questionBank.fillBlankSlot', { num: bIdx + 1 })}
                                    </span>
                                    <span>{(b.answers || []).join(' | ')}</span>
                                  </div>
                                ))}
                              </div>
                            ) : qt === 'short_answer' ? (
                              <div className="p-2.5 rounded-md bg-violet-50 border border-violet-200 text-xs">
                                <span className="font-semibold text-violet-900 mr-1">
                                  {t('questionBank.shortAnswerAccepted')}
                                </span>
                                <span>{(item.answerConfig?.accepted_answers || []).join(' | ')}</span>
                              </div>
                            ) : (
                              <div className="p-2.5 rounded-md bg-slate-50 border border-slate-200 text-xs text-slate-700">
                                {item.answerConfig?.sample_answer ? (
                                  <>
                                    <span className="font-semibold mr-1">
                                      {t('questionBank.essaySampleLabel')}
                                    </span>
                                    <MathText text={item.answerConfig.sample_answer} />
                                  </>
                                ) : (
                                  <span className="italic text-slate-500">
                                    {t('questionBank.essayNoSample')}
                                  </span>
                                )}
                              </div>
                            )}

                            {item.explanation && (
                              <p className="text-xs text-slate-600 leading-relaxed">
                                <span className="font-semibold text-slate-700">
                                  {t('questionBank.uploadExamModal.explanationPrefix')}{' '}
                                </span>
                                <MathText text={item.explanation} />
                              </p>
                            )}
                          </>
                        )}
                      </div>
                      </React.Fragment>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* ---------------- STEP 3: CONFIGURE EXAM & SAVE ---------------- */}
          {step === 3 && (
            <div className="space-y-5">
              {step3Error && (
                <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-xs sm:text-sm text-red-800 flex items-start gap-2.5">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{step3Error}</span>
                </div>
              )}

              <div className="p-4 rounded-xl bg-blue-50/60 border border-blue-200 flex flex-wrap items-center justify-between gap-2 text-xs text-blue-950">
                <div className="flex items-center gap-2 font-semibold">
                  <BookOpen className="w-4 h-4 text-blue-700 shrink-0" />
                  <span>
                    {t('exams.uploadExamModal.readyBanner', {
                      count: items.length,
                      points: totalPoints,
                    })}
                  </span>
                </div>
              </div>

              <div className="bg-slate-50/70 border border-slate-200 rounded-xl p-5 space-y-4">
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <div className="md:col-span-2">
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      {t('examBuilder.examTitle')}
                    </label>
                    <input
                      type="text"
                      value={examTitle}
                      onChange={(e) => setExamTitle(e.target.value)}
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

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <DateTimePickerGmt7
                    id="upload-exam-start-at"
                    label={t('examBuilder.startAt')}
                    value={startAt}
                    onChange={setStartAt}
                  />
                  <DateTimePickerGmt7
                    id="upload-exam-end-at"
                    label={t('examBuilder.endAt')}
                    value={endAt}
                    onChange={setEndAt}
                    error={dateWindowErrorMsg}
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label htmlFor="upload-exam-password" className="text-xs font-medium text-slate-700 flex items-center gap-1.5 mb-1">
                      <Lock className="w-3.5 h-3.5 text-slate-500" />
                      <span>{t('examBuilder.examPasswordLabel')}</span>
                    </label>
                    <div className="relative">
                      <input
                        id="upload-exam-password"
                        type={showExamPassword ? 'text' : 'password'}
                        value={examPassword}
                        onChange={(e) => setExamPassword(e.target.value)}
                        placeholder={t('examBuilder.examPasswordPlaceholder')}
                        autoComplete="new-password"
                        className="w-full pl-3.5 pr-10 py-2 text-sm bg-white border border-slate-300 rounded-lg"
                      />
                      <button
                        type="button"
                        onClick={() => setShowExamPassword((v) => !v)}
                        aria-label={showExamPassword ? t('examBuilder.hidePassword') : t('examBuilder.showPassword')}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700"
                      >
                        {showExamPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>

                  <div>
                    <label htmlFor="upload-exam-review-mode" className="block text-xs font-medium text-slate-700 mb-1">
                      {t('examBuilder.reviewModeLabel')}
                    </label>
                    <select
                      id="upload-exam-review-mode"
                      value={reviewMode}
                      onChange={(e) => setReviewMode(e.target.value as ReviewMode)}
                      className="w-full px-3.5 py-2 text-sm bg-white border border-slate-300 rounded-lg"
                    >
                      <option value="never">{t('examBuilder.reviewModes.never')}</option>
                      <option value="after_submit">{t('examBuilder.reviewModes.after_submit')}</option>
                      <option value="after_close">{t('examBuilder.reviewModes.after_close')}</option>
                    </select>
                  </div>

                  <div>
                    <label htmlFor="upload-exam-score-mode" className="block text-xs font-medium text-slate-700 mb-1">
                      {t('examBuilder.scoreModeLabel')}
                    </label>
                    <select
                      id="upload-exam-score-mode"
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

                {/* Proctoring */}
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
                      <span className="font-medium text-slate-800">{t('examBuilder.proctoring.blockTabKey')}</span>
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

                {/* Target Audience */}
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

                  {!isPublic && (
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
                  )}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-4 border-t border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-3 shrink-0 rounded-b-2xl">
          <div>
            {step > 1 ? (
              <button
                type="button"
                disabled={submitting}
                onClick={() => setStep((s) => (s === 3 ? 2 : 1))}
                className="px-4 py-2 text-sm font-medium border border-slate-300 bg-white rounded-lg text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1.5 disabled:opacity-60"
              >
                <ArrowLeft className="w-4 h-4" />
                <span>{t('common.back')}</span>
              </button>
            ) : (
              <button
                type="button"
                disabled={submitting}
                onClick={onClose}
                className="px-4 py-2 text-sm font-medium border border-slate-300 bg-white rounded-lg text-slate-700 hover:bg-slate-50"
              >
                {t('common.cancel')}
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {step === 1 && (
              <button
                type="button"
                disabled={analyzing || items.length === 0 || (needsExamCodeSelection && !selectedExamCode)}
                onClick={handleProceedToStep2}
                className="px-4 py-2 text-sm font-medium bg-blue-700 hover:bg-blue-800 text-white rounded-lg inline-flex items-center gap-1.5 disabled:opacity-60"
              >
                <span>{t('classes.classExams.uploadWizard.step1.nextStepBtn')}</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            )}

            {step === 2 && (
              <button
                type="button"
                disabled={items.length === 0 || blockingCount > 0}
                onClick={() => {
                  setStep3Error('');
                  setStep(3);
                }}
                className="px-4 py-2 text-sm font-medium bg-blue-700 hover:bg-blue-800 text-white rounded-lg inline-flex items-center gap-1.5 disabled:opacity-60"
              >
                <span>
                  {blockingCount > 0
                    ? t('questionBank.uploadExamModal.blockingSubmitBtn', { count: blockingCount })
                    : t('classes.classExams.uploadWizard.step2.nextStepBtn')}
                </span>
                <ArrowRight className="w-4 h-4" />
              </button>
            )}

            {step === 3 && (
              <>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => handleSaveExam(false)}
                  className="px-4 py-2 text-sm font-medium border border-slate-300 bg-white rounded-lg text-slate-900 hover:bg-slate-100 disabled:opacity-60"
                >
                  {submitting ? t('common.saving') : t('examBuilder.saveDraftBtn')}
                </button>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => handleSaveExam(true)}
                  className="px-4 py-2 text-sm font-medium bg-blue-700 hover:bg-blue-800 text-white rounded-lg disabled:opacity-60"
                >
                  {submitting ? t('common.saving') : t('examBuilder.savePublishBtn')}
                </button>
              </>
            )}
          </div>
        </div>
      </div>

      <QuestionFormModal
        open={showQuestionFormModal}
        question={editingFormQuestion}
        onSaveLocal={(saved, mode) => {
          if (mode === 'edit' && formEditingIndex !== null) {
            updateItemAt(formEditingIndex, (prev) => ({
              ...questionToPreviewEntry(saved, prev.questionNumber ?? formEditingIndex + 1),
            }));
          } else {
            setItems((prev) => [...prev, questionToPreviewEntry(saved, prev.length + 1)]);
          }
          setShowQuestionFormModal(false);
          setFormEditingIndex(null);
        }}
        onClose={() => {
          setShowQuestionFormModal(false);
          setFormEditingIndex(null);
        }}
      />

      <ConfirmDeleteDialog
        isOpen={Boolean(confirmRemoveTarget)}
        title={
          confirmRemoveTarget?.type === 'blocking'
            ? t('confirmDelete.items.removeBlockingQuestionsTitle')
            : t('confirmDelete.items.removeDraftQuestionTitle')
        }
        itemName={
          confirmRemoveTarget?.type === 'blocking'
            ? t('confirmDelete.items.removeBlockingQuestionsName', { count: confirmRemoveTarget.count })
            : confirmRemoveTarget?.type === 'single'
              ? t('confirmDelete.items.removeDraftQuestionName', { num: confirmRemoveTarget.qNum })
              : undefined
        }
        onCancel={() => setConfirmRemoveTarget(null)}
        onConfirm={() => {
          if (!confirmRemoveTarget) return;
          if (confirmRemoveTarget.type === 'blocking') {
            removeAllBlocking();
          } else {
            removeItemAt(confirmRemoveTarget.idx);
          }
          setConfirmRemoveTarget(null);
        }}
      />
    </div>
  );
};
