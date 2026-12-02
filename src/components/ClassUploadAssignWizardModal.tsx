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
  HelpCircle,
  Lock,
  Plus,
  RefreshCw,
  Search,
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
import { apiFetch, apiUpload, downloadWithAuth } from '../lib/api.ts';
import { resolveAssetUrl } from '../lib/basePath.ts';
import { validateExamDateWindowCode } from '../lib/datetime.ts';
import { getItemValidationErrors } from '../lib/latexValidation.ts';
import {
  ALL_QUESTION_TYPES,
  getQuestionTypeBadgeClasses,
  isOptionBasedQuestionType,
  normalizeQuestionTypeClient,
} from '../lib/questionTypes.ts';
import type { ClassMember, ExamScoreMode, QuestionType, ReviewMode, Subject } from '../types.ts';
import { ConfirmDeleteDialog } from './ConfirmDeleteDialog.tsx';
import { DateTimePickerGmt7 } from './DateTimePickerGmt7.tsx';
import { MathText } from './MathText.tsx';

interface ClassUploadAssignWizardModalProps {
  isOpen: boolean;
  classId: number;
  defaultSubjectId?: number | null;
  students: ClassMember[];
  onClose: () => void;
  onAssigned: () => Promise<void> | void;
}

type WizardStep = 1 | 2 | 3;

interface ExamDraft {
  draftId: string;
  file: File;
  fileName: string;
  fileSize: number;
  examTitle: string;
  detectedExamCode: string;
  fileExamCode: string;
  selectedExamCode: string;
  availableExamCodes: string[];
  needsExamCodeSelection: boolean;
  excelCodeMissing: boolean;
  detectedLayoutInfo: { layout?: string; sheetName?: string } | null;
  items: AnalyzedWordExcelItem[];
  parts: ParsedExamPartSummary[];
  excelSummary: ExcelMatchSummary | null;
  analyzeErrors: string[];
  wordWarnings: string[];
  partTotalPoints: Record<number, string>;
  analyzing: boolean;
  step1Error: string;
  editingIndex: number | null;
  idempotencyKey: string;
  requestSeq: number;
}

const MAX_FILE_BYTES = 10 * 1024 * 1024; // 10 MB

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

function stripDocxExtension(filename: string): string {
  return filename.replace(/\.docx$/i, '').replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
}

function createUniqueId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

function toRomanNumeral(num: number): string {
  if (num === 1) return 'I';
  if (num === 2) return 'II';
  if (num === 3) return 'III';
  if (num === 4) return 'IV';
  return String(num);
}

function buildDefaultPartTotalPoints(items: AnalyzedWordExcelItem[]): Record<number, string> {
  const counts = new Map<number, number>();
  for (const item of items) {
    const p = Math.max(1, Math.round(Number(item.partNumber) || 1));
    counts.set(p, (counts.get(p) || 0) + 1);
  }
  const partCount = counts.size;
  const result: Record<number, string> = {};
  for (const [partNum, qCount] of counts.entries()) {
    if (partCount <= 1) {
      result[partNum] = String(qCount);
    } else if (partNum === 1) {
      const def = qCount >= 12 ? Math.round(qCount * 0.25 * 100) / 100 : qCount;
      result[partNum] = String(def);
    } else if (partNum === 2) {
      result[partNum] = String(qCount);
    } else {
      const def = Math.round(qCount * 0.5 * 100) / 100;
      result[partNum] = String(def >= 0.25 ? def : qCount);
    }
  }
  return result;
}

function buildPartSummaries(draft: ExamDraft) {
  const map = new Map<
    number,
    {
      partNumber: number;
      label: string;
      count: number;
      firstQuestionNumber: number | null;
      lastQuestionNumber: number | null;
      totalPoints: number;
      perQuestion: number;
    }
  >();
  draft.items.forEach((it, idx) => {
    const p = Math.max(1, Math.round(Number(it.partNumber) || 1));
    const qNum = it.questionNumber ?? idx + 1;
    if (!map.has(p)) {
      map.set(p, {
        partNumber: p,
        label: toRomanNumeral(p),
        count: 0,
        firstQuestionNumber: qNum,
        lastQuestionNumber: qNum,
        totalPoints: 0,
        perQuestion: 1,
      });
    }
    const entry = map.get(p)!;
    entry.count += 1;
    if (entry.firstQuestionNumber === null) entry.firstQuestionNumber = qNum;
    entry.lastQuestionNumber = qNum;
  });

  const summaries = Array.from(map.values()).sort((a, b) => a.partNumber - b.partNumber);
  for (const s of summaries) {
    const rawStr = draft.partTotalPoints[s.partNumber] ?? String(s.count);
    const parsed = Number(String(rawStr).replace(',', '.'));
    const validTotal = Number.isFinite(parsed) && parsed > 0 ? Math.min(1000, parsed) : s.count;
    s.totalPoints = Math.round(validTotal * 1000) / 1000;
    s.perQuestion = Math.max(0.01, Math.min(100, Math.round((validTotal / s.count) * 10000) / 10000));
  }
  return summaries;
}

function extractTitleExamCodeMismatch(
  examTitle: string,
  detectedCode: string
): { hasMismatch: boolean; titleCode: string; fileCode: string } {
  const cleanCode = detectedCode.trim().toUpperCase();
  if (!cleanCode) return { hasMismatch: false, titleCode: '', fileCode: '' };
  const cleanTitle = examTitle.trim();
  if (!cleanTitle) return { hasMismatch: false, titleCode: '', fileCode: cleanCode };

  const explicitMatches = Array.from(
    cleanTitle.matchAll(/(?:mã\s*(?:đề)?|ma\s*(?:de)?)\s*[:#\-]?\s*([A-Z0-9]{2,8})/gi)
  ).map((m) => m[1].toUpperCase());

  if (explicitMatches.length > 0) {
    const differentExplicit = explicitMatches.find((c) => c !== cleanCode);
    if (differentExplicit) {
      return { hasMismatch: true, titleCode: differentExplicit, fileCode: cleanCode };
    }
    return { hasMismatch: false, titleCode: '', fileCode: cleanCode };
  }

  const numericTokens = Array.from(cleanTitle.matchAll(/\b(\d{3,5})\b/g))
    .map((m) => m[1].toUpperCase())
    .filter((tok) => {
      const n = Number(tok);
      // Ignore obvious calendar years unless matching/adjacent to exam code pattern
      return !(n >= 2020 && n <= 2035 && cleanCode !== tok);
    });

  if (numericTokens.length > 0 && !numericTokens.includes(cleanCode)) {
    return {
      hasMismatch: true,
      titleCode: numericTokens[numericTokens.length - 1],
      fileCode: cleanCode,
    };
  }

  return { hasMismatch: false, titleCode: '', fileCode: cleanCode };
}

function replaceTitleExamCode(examTitle: string, titleCode: string, targetCode: string): string {
  const cleanTitle = examTitle.trim();
  if (!cleanTitle) return targetCode;
  if (titleCode) {
    const escaped = titleCode.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const replaced = cleanTitle.replace(new RegExp(`\\b${escaped}\\b`, 'gi'), targetCode);
    if (replaced !== cleanTitle) return replaced;
  }
  return `${cleanTitle} (Mã đề ${targetCode})`;
}

function buildInitialTitleForFile(filename: string, resolvedCode: string): string {
  const base = stripDocxExtension(filename);
  if (!resolvedCode) return base;
  if (base.toLowerCase().includes(resolvedCode.toLowerCase())) return base;
  return `${base} (Mã đề ${resolvedCode})`;
}

export const ClassUploadAssignWizardModal: React.FC<ClassUploadAssignWizardModalProps> = ({
  isOpen,
  classId,
  defaultSubjectId,
  students,
  onClose,
  onAssigned,
}) => {
  const { t, translateError } = useTranslation();

  const [step, setStep] = useState<WizardStep>(1);
  const [subjects, setSubjects] = useState<Subject[]>([]);

  // Step 1: Independent Word drafts + shared Excel file
  const [drafts, setDrafts] = useState<ExamDraft[]>([]);
  const [activeDraftId, setActiveDraftId] = useState<string | null>(null);
  const [excelFile, setExcelFile] = useState<File | null>(null);
  const [dragTarget, setDragTarget] = useState<'word' | 'excel' | null>(null);
  const [showGuide, setShowGuide] = useState(false);
  const [globalStep1Error, setGlobalStep1Error] = useState('');

  const wordInputRef = useRef<HTMLInputElement | null>(null);
  const replaceWordInputRef = useRef<HTMLInputElement | null>(null);
  const replaceTargetDraftIdRef = useRef<string | null>(null);
  const excelInputRef = useRef<HTMLInputElement | null>(null);
  const abortControllersRef = useRef<Map<string, AbortController>>(new Map());
  const draftsRef = useRef<ExamDraft[]>([]);
  draftsRef.current = drafts;

  // Step 2 confirm dialog
  const [confirmRemoveTarget, setConfirmRemoveTarget] = useState<
    | { type: 'single'; idx: number; qNum: number; draftId: string }
    | { type: 'blocking'; count: number; draftId: string }
    | null
  >(null);

  // Step 3: Shared exam configuration & assignment
  const [subjectId, setSubjectId] = useState<number>(0);
  const [description, setDescription] = useState('');
  const [durationMin, setDurationMin] = useState(45);
  const [maxAttempts, setMaxAttempts] = useState(1);
  const [openAt, setOpenAt] = useState('');
  const [closeAt, setCloseAt] = useState('');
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
  const [targetMode, setTargetMode] = useState<'all' | 'selected'>('all');
  const [selectedStudentIds, setSelectedStudentIds] = useState<number[]>([]);
  const [studentSearch, setStudentSearch] = useState('');
  const [step3Error, setStep3Error] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [batchProgress, setBatchProgress] = useState<{ current: number; total: number } | null>(null);

  // Reset modal cleanly when opened & abort stale uploads when closed
  useEffect(() => {
    if (!isOpen) {
      for (const ctrl of abortControllersRef.current.values()) {
        ctrl.abort();
      }
      abortControllersRef.current.clear();
      return;
    }

    for (const ctrl of abortControllersRef.current.values()) {
      ctrl.abort();
    }
    abortControllersRef.current.clear();

    setStep(1);
    setDrafts([]);
    setActiveDraftId(null);
    setExcelFile(null);
    setDragTarget(null);
    setShowGuide(false);
    setGlobalStep1Error('');
    setConfirmRemoveTarget(null);
    setDescription('');
    setDurationMin(45);
    setMaxAttempts(1);
    setOpenAt('');
    setCloseAt('');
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
    setTargetMode('all');
    setSelectedStudentIds([]);
    setStudentSearch('');
    setStep3Error('');
    setSubmitting(false);
    setBatchProgress(null);

    let cancelled = false;
    apiFetch<{ subjects: Subject[] }>('/api/subjects')
      .then((res) => {
        if (cancelled) return;
        const list = res.subjects || [];
        setSubjects(list);
        const preferred =
          defaultSubjectId && list.some((s) => s.id === defaultSubjectId)
            ? defaultSubjectId
            : list[0]?.id || 0;
        setSubjectId(preferred);
      })
      .catch(() => {
        // Non-blocking
      });

    return () => {
      cancelled = true;
      for (const ctrl of abortControllersRef.current.values()) {
        ctrl.abort();
      }
      abortControllersRef.current.clear();
    };
  }, [isOpen, defaultSubjectId]);

  const activeDraft = useMemo(
    () => drafts.find((d) => d.draftId === activeDraftId) || drafts[0] || null,
    [drafts, activeDraftId]
  );

  const patchDraft = (draftId: string, updater: (prev: ExamDraft) => ExamDraft) => {
    setDrafts((prev) => prev.map((d) => (d.draftId === draftId ? updater(d) : d)));
  };

  const evaluateDraftItems = (draft: ExamDraft) => {
    return draft.items.map((item, idx) => {
      const qNum = item.questionNumber ?? idx + 1;
      const evaluation = getItemValidationErrors(item, qNum, t);
      return {
        item,
        idx,
        qNum,
        blockingErrors: evaluation.blockingErrors,
        warnings: evaluation.warnings,
        isBlocking: evaluation.blockingErrors.length > 0,
      };
    });
  };

  const activeEvaluatedItems = useMemo(() => {
    if (!activeDraft) return [];
    return evaluateDraftItems(activeDraft);
  }, [activeDraft, t]);

  const activeBlockingCount = useMemo(
    () => activeEvaluatedItems.filter((e) => e.isBlocking).length,
    [activeEvaluatedItems]
  );

  const activeWarningsCount = useMemo(
    () => activeEvaluatedItems.filter((e) => e.warnings.length > 0).length,
    [activeEvaluatedItems]
  );

  const activeValidCount = activeDraft ? activeDraft.items.length - activeBlockingCount : 0;

  const activePartSummaries = useMemo(
    () => (activeDraft ? buildPartSummaries(activeDraft) : []),
    [activeDraft]
  );

  const activeGrandTotalPoints = useMemo(() => {
    const sum = activePartSummaries.reduce((acc, s) => acc + s.totalPoints, 0);
    return Math.round(sum * 100) / 100;
  }, [activePartSummaries]);

  const activeTitleMismatch = useMemo(() => {
    if (!activeDraft) return { hasMismatch: false, titleCode: '', fileCode: '' };
    return extractTitleExamCodeMismatch(activeDraft.examTitle, activeDraft.detectedExamCode);
  }, [activeDraft]);

  const draftReadinessList = useMemo(() => {
    return drafts.map((d) => {
      const evals = evaluateDraftItems(d);
      const blk = evals.filter((e) => e.isBlocking).length;
      const wrn = evals.filter((e) => e.warnings.length > 0).length;
      return {
        draft: d,
        total: d.items.length,
        blockingCount: blk,
        warningsCount: wrn,
        isReady:
          !d.analyzing &&
          d.items.length > 0 &&
          blk === 0 &&
          !d.excelCodeMissing &&
          !(d.needsExamCodeSelection && !d.selectedExamCode),
      };
    });
  }, [drafts, t]);

  const readyDraftsCount = useMemo(
    () => draftReadinessList.filter((entry) => entry.isReady).length,
    [draftReadinessList]
  );

  const filteredStudents = useMemo(() => {
    const q = studentSearch.trim().toLowerCase();
    if (!q) return students;
    return students.filter(
      (s) => s.full_name.toLowerCase().includes(q) || (s.username || '').toLowerCase().includes(q)
    );
  }, [students, studentSearch]);

  if (!isOpen) return null;

  const runAnalyzeDraft = async (
    draftId: string,
    wordFile: File,
    nextExcel: File | null,
    examCodeOverride?: string,
    nextSeq?: number
  ) => {
    const existingController = abortControllersRef.current.get(draftId);
    if (existingController) {
      existingController.abort();
      abortControllersRef.current.delete(draftId);
    }

    if (!nextExcel) {
      patchDraft(draftId, (d) => ({
        ...d,
        analyzing: false,
        items: [],
        parts: [],
        excelSummary: null,
        availableExamCodes: [],
        selectedExamCode: '',
        detectedExamCode: '',
        fileExamCode: '',
        needsExamCodeSelection: false,
        excelCodeMissing: false,
        detectedLayoutInfo: null,
        analyzeErrors: [],
        wordWarnings: [],
        partTotalPoints: {},
        step1Error: '',
      }));
      return;
    }

    const controller = new AbortController();
    abortControllersRef.current.set(draftId, controller);

    const requestSeq = nextSeq ?? ((draftsRef.current.find((d) => d.draftId === draftId)?.requestSeq || 0) + 1);
    patchDraft(draftId, (d) => ({
      ...d,
      analyzing: true,
      step1Error: '',
      editingIndex: null,
      requestSeq,
    }));

    try {
      const fd = new FormData();
      fd.append('word_file', wordFile);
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
        excelMatchedCode?: string | null;
        excelCodeMissing?: boolean;
        needsExamCodeSelection?: boolean;
        detectedLayout?: string;
        detectedSheetName?: string;
        parts?: ParsedExamPartSummary[];
        excelSummary?: ExcelMatchSummary;
        wordWarnings?: string[];
        fatalError?: string;
      }>('/api/exams/analyze-word-excel', fd, 'POST', controller.signal);

      // Guard against stale async responses overwriting newer files/selections
      const latestDraft = draftsRef.current.find((d) => d.draftId === draftId);
      if (!latestDraft || latestDraft.requestSeq !== requestSeq || latestDraft.file !== wordFile) {
        return;
      }

      const parsedItems: AnalyzedWordExcelItem[] = (res.items || []).map((it) => {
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
        };
      });

      const resolvedCode = res.fileExamCode || res.selectedExamCode || res.detectedExamCode || '';
      const defaultTitle = buildInitialTitleForFile(wordFile.name, resolvedCode);
      const nextPartPoints = buildDefaultPartTotalPoints(parsedItems);

      let nextStep1Error = '';
      if (res.fatalError) {
        nextStep1Error = res.fatalError;
      } else if (parsedItems.length === 0 && res.errors?.length) {
        nextStep1Error = res.errors[0];
      } else if (parsedItems.length === 0) {
        nextStep1Error = t('classes.classExams.uploadWizard.errors.noValidQuestions');
      }

      patchDraft(draftId, (d) => {
        // Keep user's custom edited title if same code re-analyze (unless user never changed default)
        const prevDefaultWithoutCode = stripDocxExtension(wordFile.name);
        const shouldAutoTitle =
          !d.examTitle.trim() ||
          d.examTitle === prevDefaultWithoutCode ||
          d.examTitle === buildInitialTitleForFile(wordFile.name, d.detectedExamCode);

        return {
          ...d,
          analyzing: false,
          items: parsedItems,
          examTitle: shouldAutoTitle ? defaultTitle : d.examTitle,
          availableExamCodes: res.availableExamCodes || [],
          selectedExamCode: res.selectedExamCode || '',
          detectedExamCode: resolvedCode,
          fileExamCode: res.fileExamCode || resolvedCode,
          needsExamCodeSelection: Boolean(res.needsExamCodeSelection),
          excelCodeMissing: Boolean(res.excelCodeMissing),
          detectedLayoutInfo:
            res.detectedLayout || res.detectedSheetName
              ? { layout: res.detectedLayout, sheetName: res.detectedSheetName }
              : null,
          parts: res.parts || [],
          excelSummary: res.excelSummary || null,
          analyzeErrors: res.errors || [],
          wordWarnings: res.wordWarnings || [],
          partTotalPoints: nextPartPoints,
          step1Error: nextStep1Error,
          idempotencyKey: createUniqueId('idem'),
        };
      });
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') return;
      const latestDraft = draftsRef.current.find((d) => d.draftId === draftId);
      if (!latestDraft || latestDraft.requestSeq !== requestSeq) return;

      patchDraft(draftId, (d) => ({
        ...d,
        analyzing: false,
        items: [],
        parts: [],
        excelSummary: null,
        availableExamCodes: [],
        selectedExamCode: '',
        detectedExamCode: '',
        fileExamCode: '',
        needsExamCodeSelection: false,
        excelCodeMissing: false,
        detectedLayoutInfo: null,
        analyzeErrors: [],
        wordWarnings: [],
        step1Error: translateError(err, 'questionBank.uploadExamModal.errors.analyzeFailed'),
      }));
    } finally {
      if (abortControllersRef.current.get(draftId) === controller) {
        abortControllersRef.current.delete(draftId);
      }
    }
  };

  const handleAddWordFiles = (files: File[]) => {
    setGlobalStep1Error('');
    if (files.length === 0) return;

    const validFiles: File[] = [];
    for (const file of files) {
      if (!/\.docx$/i.test(file.name)) {
        setGlobalStep1Error(t('classes.classExams.uploadWizard.errors.invalidWordFormat'));
        continue;
      }
      if (file.size > MAX_FILE_BYTES) {
        setGlobalStep1Error(t('classes.classExams.uploadWizard.errors.fileTooLarge', { name: file.name }));
        continue;
      }
      validFiles.push(file);
    }

    if (validFiles.length === 0) return;

    const newDrafts: ExamDraft[] = validFiles.map((file) => ({
      draftId: createUniqueId('draft'),
      file,
      fileName: file.name,
      fileSize: file.size,
      examTitle: stripDocxExtension(file.name),
      detectedExamCode: '',
      fileExamCode: '',
      selectedExamCode: '',
      availableExamCodes: [],
      needsExamCodeSelection: false,
      excelCodeMissing: false,
      detectedLayoutInfo: null,
      items: [],
      parts: [],
      excelSummary: null,
      analyzeErrors: [],
      wordWarnings: [],
      partTotalPoints: {},
      analyzing: Boolean(excelFile),
      step1Error: '',
      editingIndex: null,
      idempotencyKey: createUniqueId('idem'),
      requestSeq: 1,
    }));

    setDrafts((prev) => [...prev, ...newDrafts]);
    setActiveDraftId(newDrafts[0].draftId);

    if (excelFile) {
      for (const draft of newDrafts) {
        void runAnalyzeDraft(draft.draftId, draft.file, excelFile, '', draft.requestSeq);
      }
    }
  };

  const handleReplaceWordDraft = (draftId: string, file: File | null) => {
    setGlobalStep1Error('');
    if (!file) return;
    if (!/\.docx$/i.test(file.name)) {
      setGlobalStep1Error(t('classes.classExams.uploadWizard.errors.invalidWordFormat'));
      return;
    }
    if (file.size > MAX_FILE_BYTES) {
      setGlobalStep1Error(t('classes.classExams.uploadWizard.errors.fileTooLarge', { name: file.name }));
      return;
    }

    const existingController = abortControllersRef.current.get(draftId);
    if (existingController) {
      existingController.abort();
      abortControllersRef.current.delete(draftId);
    }

    const current = draftsRef.current.find((d) => d.draftId === draftId);
    const nextSeq = (current?.requestSeq || 0) + 1;

    patchDraft(draftId, (d) => ({
      ...d,
      file,
      fileName: file.name,
      fileSize: file.size,
      examTitle: stripDocxExtension(file.name),
      detectedExamCode: '',
      fileExamCode: '',
      selectedExamCode: '',
      availableExamCodes: [],
      needsExamCodeSelection: false,
      excelCodeMissing: false,
      detectedLayoutInfo: null,
      items: [],
      parts: [],
      excelSummary: null,
      analyzeErrors: [],
      wordWarnings: [],
      partTotalPoints: {},
      analyzing: Boolean(excelFile),
      step1Error: '',
      editingIndex: null,
      idempotencyKey: createUniqueId('idem'),
      requestSeq: nextSeq,
    }));

    setActiveDraftId(draftId);
    if (excelFile) {
      void runAnalyzeDraft(draftId, file, excelFile, '', nextSeq);
    }
  };

  const handleRemoveDraft = (draftId: string) => {
    const existingController = abortControllersRef.current.get(draftId);
    if (existingController) {
      existingController.abort();
      abortControllersRef.current.delete(draftId);
    }

    setDrafts((prev) => {
      const next = prev.filter((d) => d.draftId !== draftId);
      if (activeDraftId === draftId) {
        setActiveDraftId(next[0]?.draftId || null);
      }
      return next;
    });
  };

  const handleSelectExcelFile = (file: File | null) => {
    setGlobalStep1Error('');
    if (!file) {
      setExcelFile(null);
      for (const d of draftsRef.current) {
        void runAnalyzeDraft(d.draftId, d.file, null);
      }
      return;
    }
    if (!/\.xlsx$/i.test(file.name)) {
      setGlobalStep1Error(t('classes.classExams.uploadWizard.errors.invalidExcelFormat'));
      return;
    }
    if (file.size > MAX_FILE_BYTES) {
      setGlobalStep1Error(t('classes.classExams.uploadWizard.errors.fileTooLarge', { name: file.name }));
      return;
    }

    setExcelFile(file);
    for (const d of draftsRef.current) {
      const nextSeq = d.requestSeq + 1;
      patchDraft(d.draftId, (prev) => ({
        ...prev,
        selectedExamCode: '',
        requestSeq: nextSeq,
      }));
      void runAnalyzeDraft(d.draftId, d.file, file, '', nextSeq);
    }
  };

  const updateItemAt = (
    draftId: string,
    targetIdx: number,
    updater: (prev: AnalyzedWordExcelItem) => AnalyzedWordExcelItem
  ) => {
    patchDraft(draftId, (d) => ({
      ...d,
      items: d.items.map((it, i) => (i === targetIdx ? updater(it) : it)),
      idempotencyKey: createUniqueId('idem'),
    }));
  };

  const removeItemAt = (draftId: string, targetIdx: number) => {
    patchDraft(draftId, (d) => {
      let nextEditing = d.editingIndex;
      if (nextEditing !== null) {
        if (nextEditing === targetIdx) nextEditing = null;
        else if (nextEditing > targetIdx) nextEditing -= 1;
      }
      const nextItems = d.items.filter((_, i) => i !== targetIdx);
      return {
        ...d,
        items: nextItems,
        editingIndex: nextEditing,
        idempotencyKey: createUniqueId('idem'),
      };
    });
  };

  const removeAllBlocking = (draftId: string) => {
    const targetDraft = draftsRef.current.find((d) => d.draftId === draftId);
    if (!targetDraft) return;
    const evals = evaluateDraftItems(targetDraft);
    const blockingSet = new Set(evals.filter((e) => e.isBlocking).map((e) => e.idx));
    patchDraft(draftId, (d) => ({
      ...d,
      items: d.items.filter((_, i) => !blockingSet.has(i)),
      editingIndex: null,
      idempotencyKey: createUniqueId('idem'),
    }));
  };

  const canAdvanceFromStep1 =
    Boolean(activeDraft && excelFile) &&
    !activeDraft!.analyzing &&
    activeDraft!.items.length > 0;

  const canAdvanceFromStep2 =
    Boolean(activeDraft) &&
    activeDraft!.items.length > 0 &&
    activeBlockingCount === 0 &&
    !activeDraft!.excelCodeMissing &&
    !(activeDraft!.needsExamCodeSelection && !activeDraft!.selectedExamCode);

  const handleGoToStep2 = () => {
    setGlobalStep1Error('');
    if (!activeDraft || !excelFile) {
      setGlobalStep1Error(t('classes.classExams.uploadWizard.errors.needBothFiles'));
      return;
    }
    if (activeDraft.items.length === 0) {
      patchDraft(activeDraft.draftId, (d) => ({
        ...d,
        step1Error: t('classes.classExams.uploadWizard.errors.noValidQuestions'),
      }));
      return;
    }
    setStep(2);
  };

  const handleGoToStep3 = () => {
    if (!activeDraft || !canAdvanceFromStep2) return;
    if (!activeDraft.examTitle.trim()) {
      patchDraft(activeDraft.draftId, (d) => ({
        ...d,
        examTitle: buildInitialTitleForFile(d.fileName, d.detectedExamCode),
      }));
    }
    setStep3Error('');
    setStep(3);
  };

  const submitSingleDraft = async (
    draft: ExamDraft,
    parsedPassScore: number | null
  ) => {
    const partSummaries = buildPartSummaries(draft);
    const perQByPart = new Map<number, number>();
    for (const ps of partSummaries) {
      perQByPart.set(ps.partNumber, ps.perQuestion);
    }

    await apiFetch(`/api/classes/${classId}/exams/upload-and-assign`, {
      method: 'POST',
      body: JSON.stringify({
        idempotency_key: draft.idempotencyKey,
        title: draft.examTitle.trim(),
        subject_id: subjectId,
        description: description.trim(),
        duration_min: Math.max(1, Math.min(300, Math.round(Number(durationMin) || 45))),
        points_per_question: 1,
        max_attempts: Math.max(1, Math.min(20, Math.round(Number(maxAttempts) || 1))),
        open_at: openAt || '',
        close_at: closeAt || '',
        pass_score: parsedPassScore,
        exam_password: examPassword.trim() ? examPassword : undefined,
        shuffle_questions: shuffleQuestions,
        shuffle_options: shuffleOptions,
        show_score_after_submit: showScoreAfterSubmit,
        review_mode: reviewMode,
        score_mode: scoreMode,
        allow_review: reviewMode !== 'never',
        require_fullscreen: requireFullscreen,
        block_copy_context: blockCopyContext,
        block_tab_key: blockTabKey,
        max_violations: Math.max(1, Math.min(50, Math.round(Number(maxViolations) || 3))),
        violation_action: violationAction,
        target_mode: targetMode,
        target_student_ids: targetMode === 'selected' ? selectedStudentIds : [],
        items: draft.items.map((it, idx) => {
          const qt = normalizeQuestionTypeClient(it.questionType);
          const partNum = Math.max(1, Math.round(Number(it.partNumber) || 1));
          const itemPoints = perQByPart.get(partNum) ?? 1;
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
            questionNumber: it.questionNumber ?? idx + 1,
            questionType: qt,
            points: itemPoints,
            content: it.content.trim(),
            imageUrl: it.imageUrl || '',
            topic: it.topic || 'Chung',
            explanation: (it.explanation || '').trim(),
            answerConfig: cfg,
            options:
              qt === 'true_false_group'
                ? []
                : it.options
                    .filter((o) => stripLeakedSectionHeaderFromText(o.text).trim().length > 0)
                    .map((o) => ({
                      text: stripLeakedSectionHeaderFromText(o.text).trim(),
                      isCorrect: Boolean(o.isCorrect),
                    })),
          };
        }),
      }),
    });
  };

  const validateSharedStep3Settings = (): { ok: true; parsedPassScore: number | null } | { ok: false } => {
    if (!subjectId) {
      setStep3Error(t('classes.classExams.uploadWizard.errors.needSubject'));
      return { ok: false };
    }
    const step3DateErrorCode = validateExamDateWindowCode(openAt, closeAt, durationMin);
    if (step3DateErrorCode === 'end_before_start') {
      setStep3Error(t('classes.classExams.uploadWizard.errors.invalidDates'));
      return { ok: false };
    }
    if (step3DateErrorCode === 'window_shorter_than_duration') {
      setStep3Error(
        t('examBuilder.validation.windowShorterThanDuration', {
          min: Math.max(1, Math.round(Number(durationMin) || 45)),
        })
      );
      return { ok: false };
    }
    const cleanPassScore = passScore.trim();
    let parsedPassScore: number | null = null;
    if (cleanPassScore !== '') {
      const n = Number(cleanPassScore.replace(',', '.'));
      if (!Number.isFinite(n) || n < 0 || n > 10) {
        setStep3Error(t('examBuilder.validation.invalidPassScore'));
        return { ok: false };
      }
      parsedPassScore = Math.round(n * 100) / 100;
    }
    if (targetMode === 'selected' && selectedStudentIds.length === 0) {
      setStep3Error(t('classes.classExams.uploadWizard.errors.needSelectedStudents'));
      return { ok: false };
    }
    return { ok: true, parsedPassScore };
  };

  const handleAssignExam = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting || !activeDraft) return;
    setStep3Error('');

    const cleanTitle = activeDraft.examTitle.trim();
    if (cleanTitle.length < 2) {
      setStep3Error(t('classes.classExams.uploadWizard.errors.needTitle'));
      return;
    }

    const validation = validateSharedStep3Settings();
    if (!validation.ok) return;

    if (
      activeDraft.items.length === 0 ||
      activeBlockingCount > 0 ||
      activeDraft.excelCodeMissing ||
      (activeDraft.needsExamCodeSelection && !activeDraft.selectedExamCode)
    ) {
      setStep(2);
      return;
    }

    setSubmitting(true);
    try {
      await submitSingleDraft(activeDraft, validation.parsedPassScore);
      await onAssigned();
      onClose();
    } catch (err) {
      setStep3Error(translateError(err, 'classes.classExams.uploadWizard.errors.assignFailed'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleAssignAllReadyDrafts = async () => {
    if (submitting) return;
    setStep3Error('');
    const readyList = draftReadinessList.filter((e) => e.isReady).map((e) => e.draft);
    if (readyList.length === 0) {
      setStep(2);
      return;
    }

    for (const d of readyList) {
      if (d.examTitle.trim().length < 2) {
        setActiveDraftId(d.draftId);
        setStep3Error(t('classes.classExams.uploadWizard.errors.needTitle'));
        return;
      }
    }

    const validation = validateSharedStep3Settings();
    if (!validation.ok) return;

    setSubmitting(true);
    setBatchProgress({ current: 0, total: readyList.length });
    try {
      for (let i = 0; i < readyList.length; i++) {
        setBatchProgress({ current: i + 1, total: readyList.length });
        await submitSingleDraft(readyList[i], validation.parsedPassScore);
      }
      await onAssigned();
      onClose();
    } catch (err) {
      setStep3Error(translateError(err, 'classes.classExams.uploadWizard.errors.assignFailed'));
    } finally {
      setSubmitting(false);
      setBatchProgress(null);
    }
  };

  const stepsMeta: Array<{ num: WizardStep; label: string }> = [
    { num: 1, label: t('classes.classExams.uploadWizard.steps.step1') },
    { num: 2, label: t('classes.classExams.uploadWizard.steps.step2') },
    { num: 3, label: t('classes.classExams.uploadWizard.steps.step3') },
  ];

  const renderDraftSwitcher = () => {
    if (drafts.length === 0) return null;
    return (
      <div className="px-6 py-2.5 bg-white border-b border-slate-200 shrink-0 flex flex-wrap items-center gap-2">
        <span className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider mr-1">
          {t('classes.classExams.uploadWizard.step1.draftsCountLabel', { count: drafts.length })}:
        </span>
        {draftReadinessList.map(({ draft, total, blockingCount, warningsCount }) => {
          const isCurrent = activeDraft?.draftId === draft.draftId;
          return (
            <button
              key={draft.draftId}
              type="button"
              onClick={() => {
                setActiveDraftId(draft.draftId);
                setStep3Error('');
              }}
              className={`px-2.5 py-1.5 rounded-lg border text-xs flex items-center gap-2 transition-colors ${
                isCurrent
                  ? 'bg-blue-50 border-blue-400 text-blue-900 font-semibold'
                  : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
              }`}
            >
              {draft.analyzing ? (
                <RefreshCw className="w-3 h-3 animate-spin text-blue-600 shrink-0" />
              ) : draft.excelCodeMissing || blockingCount > 0 ? (
                <AlertCircle className="w-3 h-3 text-red-600 shrink-0" />
              ) : warningsCount > 0 ? (
                <AlertTriangle className="w-3 h-3 text-amber-600 shrink-0" />
              ) : total > 0 ? (
                <CheckCircle2 className="w-3 h-3 text-emerald-600 shrink-0" />
              ) : (
                <FileText className="w-3 h-3 text-slate-400 shrink-0" />
              )}
              <span className="truncate max-w-[180px]">{draft.fileName}</span>
              {draft.detectedExamCode && (
                <span className="px-1.5 py-0.5 rounded bg-white border border-slate-300 text-[10px] font-mono font-bold text-slate-800">
                  {draft.detectedExamCode}
                </span>
              )}
            </button>
          );
        })}
      </div>
    );
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/55 flex items-center justify-center p-3 sm:p-5 overflow-y-auto">
      <div className="bg-white border border-slate-200 rounded-xl max-w-5xl w-full my-4 flex flex-col max-h-[92vh] shadow-xl">
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-200 flex items-start justify-between gap-4 shrink-0">
          <div>
            <h3 className="font-display text-lg font-bold text-slate-900">
              {t('classes.classExams.uploadWizard.title')}
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              {t('classes.classExams.uploadWizard.subtitle')}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('classes.classExams.uploadWizard.closeAria')}
            className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* 3-Step Progress Bar */}
        <div className="px-6 py-3 bg-slate-50 border-b border-slate-200 shrink-0">
          <div className="grid grid-cols-3 gap-2 sm:gap-3">
            {stepsMeta.map((s) => {
              const isCurrent = step === s.num;
              const isCompleted = step > s.num;
              const isClickable =
                s.num === 1 ||
                (s.num === 2 && canAdvanceFromStep1) ||
                (s.num === 3 && canAdvanceFromStep1 && canAdvanceFromStep2);

              return (
                <button
                  key={s.num}
                  type="button"
                  disabled={!isClickable}
                  onClick={() => {
                    if (isClickable) setStep(s.num);
                  }}
                  className={`flex items-center gap-2 px-3 py-2 rounded-lg border text-left transition-colors ${
                    isCurrent
                      ? 'bg-blue-50 border-blue-300 text-blue-800 font-semibold'
                      : isCompleted
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-800 font-medium hover:bg-emerald-100/70'
                        : 'bg-white border-slate-200 text-slate-500'
                  } ${!isClickable ? 'cursor-default opacity-80' : 'cursor-pointer'}`}
                >
                  <span
                    className={`w-5 h-5 rounded-full text-[11px] font-mono font-bold flex items-center justify-center shrink-0 ${
                      isCurrent
                        ? 'bg-blue-700 text-white'
                        : isCompleted
                          ? 'bg-emerald-600 text-white'
                          : 'bg-slate-200 text-slate-600'
                    }`}
                  >
                    {isCompleted ? <Check className="w-3 h-3" /> : s.num}
                  </span>
                  <span className="text-xs sm:text-sm truncate">{s.label.replace(/^\d+\.\s*/, '')}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Multi-draft switcher tabs (visible across steps whenever drafts exist) */}
        {renderDraftSwitcher()}

        {/* Hidden single-file replace input for individual draft */}
        <input
          ref={replaceWordInputRef}
          type="file"
          accept=".docx"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0] || null;
            const targetId = replaceTargetDraftIdRef.current;
            replaceTargetDraftIdRef.current = null;
            e.target.value = '';
            if (targetId && file) {
              handleReplaceWordDraft(targetId, file);
            }
          }}
        />

        {/* Step Body */}
        <div className="p-6 overflow-y-auto flex-1 space-y-5">
          {/* ---------------- STEP 1: UPLOAD FILES ---------------- */}
          {step === 1 && (
            <div className="space-y-4">
              {(globalStep1Error || activeDraft?.step1Error) && (
                <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-xs sm:text-sm text-red-800 flex items-start gap-2.5">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{globalStep1Error || activeDraft?.step1Error}</span>
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {/* Multi-file Word Dropzone */}
                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDragTarget('word');
                  }}
                  onDragLeave={() => setDragTarget((prev) => (prev === 'word' ? null : prev))}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDragTarget(null);
                    const droppedFiles = Array.from(e.dataTransfer.files || []);
                    if (droppedFiles.length > 0) handleAddWordFiles(droppedFiles);
                  }}
                  className={`rounded-xl border-2 border-dashed p-5 transition-colors flex flex-col justify-between gap-4 ${
                    dragTarget === 'word'
                      ? 'border-blue-500 bg-blue-50/70'
                      : drafts.length > 0
                        ? 'border-blue-300 bg-blue-50/30'
                        : 'border-slate-300 bg-slate-50/60 hover:border-slate-400'
                  }`}
                >
                  <div className="space-y-2">
                    <div className="flex items-center gap-2">
                      <div className="w-8 h-8 rounded-lg bg-blue-100 text-blue-700 flex items-center justify-center shrink-0">
                        <FileText className="w-4 h-4" />
                      </div>
                      <h4 className="font-display text-sm font-bold text-slate-900">
                        {t('classes.classExams.uploadWizard.step1.wordDropTitle')}
                      </h4>
                    </div>
                    <p className="text-xs text-slate-500 leading-relaxed">
                      {t('classes.classExams.uploadWizard.step1.wordDropHint')}
                    </p>
                  </div>

                  <input
                    ref={wordInputRef}
                    type="file"
                    accept=".docx"
                    multiple
                    className="hidden"
                    onChange={(e) => {
                      const pickedFiles = Array.from(e.target.files || []);
                      e.target.value = '';
                      if (pickedFiles.length > 0) handleAddWordFiles(pickedFiles);
                    }}
                  />

                  {drafts.length > 0 ? (
                    <div className="space-y-2">
                      <div className="max-h-40 overflow-y-auto space-y-1.5">
                        {drafts.map((d) => (
                          <div
                            key={d.draftId}
                            onClick={() => setActiveDraftId(d.draftId)}
                            className={`p-2.5 rounded-lg bg-white border flex items-center justify-between gap-2 cursor-pointer ${
                              activeDraft?.draftId === d.draftId
                                ? 'border-blue-400 ring-1 ring-blue-200'
                                : 'border-slate-200 hover:border-slate-300'
                            }`}
                          >
                            <div className="min-w-0">
                              <p className="text-xs font-semibold text-slate-900 truncate">{d.fileName}</p>
                              <div className="flex items-center gap-2 text-[11px] font-mono text-slate-500 tabular-nums">
                                <span>{formatFileSizeLabel(d.fileSize, t)}</span>
                                {d.detectedExamCode && (
                                  <span className="text-blue-700 font-semibold">
                                    · {t('questionBank.uploadExamModal.detectedExamCodeTag', { code: d.detectedExamCode })}
                                  </span>
                                )}
                              </div>
                            </div>
                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  replaceTargetDraftIdRef.current = d.draftId;
                                  replaceWordInputRef.current?.click();
                                }}
                                className="px-2 py-1 text-[11px] font-medium border border-slate-300 rounded text-slate-700 hover:bg-slate-50"
                              >
                                {t('classes.classExams.uploadWizard.step1.replaceFileBtn')}
                              </button>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleRemoveDraft(d.draftId);
                                }}
                                className="p-1 text-slate-400 hover:text-red-600 rounded"
                                title={t('classes.classExams.uploadWizard.step1.removeDraftBtn')}
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                      <button
                        type="button"
                        onClick={() => wordInputRef.current?.click()}
                        className="w-full py-2 px-3 rounded-lg border border-blue-300 bg-white hover:bg-blue-50 text-xs font-medium text-blue-700 inline-flex items-center justify-center gap-1.5"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>{t('classes.classExams.uploadWizard.step1.addMoreFilesBtn')}</span>
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => wordInputRef.current?.click()}
                      className="w-full py-2.5 px-3 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-800 inline-flex items-center justify-center gap-2"
                    >
                      <Upload className="w-3.5 h-3.5 text-blue-700" />
                      <span>{t('classes.classExams.uploadWizard.step1.pickFileBtn')}</span>
                    </button>
                  )}
                </div>

                {/* Excel Dropzone */}
                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDragTarget('excel');
                  }}
                  onDragLeave={() => setDragTarget((prev) => (prev === 'excel' ? null : prev))}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDragTarget(null);
                    const file = e.dataTransfer.files?.[0] || null;
                    if (file) handleSelectExcelFile(file);
                  }}
                  className={`rounded-xl border-2 border-dashed p-5 transition-colors flex flex-col justify-between gap-4 ${
                    dragTarget === 'excel'
                      ? 'border-emerald-500 bg-emerald-50/70'
                      : excelFile
                        ? 'border-emerald-300 bg-emerald-50/30'
                        : 'border-slate-300 bg-slate-50/60 hover:border-slate-400'
                  }`}
                >
                  <div className="space-y-2">
                    <div className="flex items-center gap-2">
                      <div className="w-8 h-8 rounded-lg bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
                        <FileSpreadsheet className="w-4 h-4" />
                      </div>
                      <h4 className="font-display text-sm font-bold text-slate-900">
                        {t('classes.classExams.uploadWizard.step1.excelDropTitle')}
                      </h4>
                    </div>
                    <p className="text-xs text-slate-500 leading-relaxed">
                      {t('classes.classExams.uploadWizard.step1.excelDropHint')}
                    </p>
                  </div>

                  <input
                    ref={excelInputRef}
                    type="file"
                    accept=".xlsx"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0] || null;
                      e.target.value = '';
                      if (file) handleSelectExcelFile(file);
                    }}
                  />

                  {excelFile ? (
                    <div className="p-3 rounded-lg bg-white border border-slate-200 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-slate-900 truncate">{excelFile.name}</p>
                        <p className="text-[11px] font-mono text-slate-500 tabular-nums">
                          {formatFileSizeLabel(excelFile.size, t)}
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => excelInputRef.current?.click()}
                          className="px-2.5 py-1 text-xs font-medium border border-slate-300 rounded-md text-slate-700 hover:bg-slate-50"
                        >
                          {t('classes.classExams.uploadWizard.step1.replaceFileBtn')}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleSelectExcelFile(null)}
                          className="p-1.5 text-slate-400 hover:text-red-600 rounded-md"
                          title={t('classes.classExams.uploadWizard.step1.removeFileBtn')}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => excelInputRef.current?.click()}
                      className="w-full py-2.5 px-3 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-800 inline-flex items-center justify-center gap-2"
                    >
                      <Upload className="w-3.5 h-3.5 text-emerald-700" />
                      <span>{t('classes.classExams.uploadWizard.step1.pickFileBtn')}</span>
                    </button>
                  )}
                </div>
              </div>

              {/* Sample Downloads & Formatting Guide Bar */}
              <div className="px-4 py-3 rounded-xl bg-slate-50 border border-slate-200 flex flex-wrap items-center justify-between gap-3 text-xs">
                <div className="flex flex-wrap items-center gap-3">
                  <span className="font-medium text-slate-600">
                    {t('classes.classExams.uploadWizard.step1.downloadTemplatesLabel')}
                  </span>
                  <button
                    type="button"
                    onClick={async () => {
                      setGlobalStep1Error('');
                      try {
                        await downloadWithAuth('/api/exams/template-docx', 'mau-de-thi-trac-nghiem.docx');
                      } catch (err) {
                        setGlobalStep1Error(translateError(err, 'classes.classExams.uploadWizard.errors.templateDownloadFailed'));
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
                      setGlobalStep1Error('');
                      try {
                        await downloadWithAuth('/api/exams/template-xlsx', 'mau-nhap-cau-tra-loi.xlsx');
                      } catch (err) {
                        setGlobalStep1Error(translateError(err, 'classes.classExams.uploadWizard.errors.templateDownloadFailed'));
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

              {/* Missing exam code banner for active draft */}
              {activeDraft && activeDraft.excelCodeMissing && activeDraft.fileExamCode && (
                <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-xs text-red-900 flex items-start gap-2.5">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-700" />
                  <span>
                    {t('classes.classExams.uploadWizard.step1.excelCodeMissingBanner', {
                      code: activeDraft.fileExamCode,
                      available: activeDraft.availableExamCodes.join(', ') || '—',
                    })}
                  </span>
                </div>
              )}

              {/* Exam code selector for active draft when multi-code workbook detected */}
              {activeDraft && activeDraft.availableExamCodes.length > 0 && (
                <div
                  className={`px-4 py-3 rounded-xl border text-xs space-y-2 ${
                    activeDraft.excelCodeMissing || (activeDraft.needsExamCodeSelection && !activeDraft.selectedExamCode)
                      ? 'bg-amber-50 border-amber-300 text-amber-950'
                      : 'bg-blue-50/60 border-blue-200 text-slate-800'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold">
                      {activeDraft.selectedExamCode
                        ? t('questionBank.uploadExamModal.matchedExamCodeBanner', {
                            code: activeDraft.selectedExamCode,
                          })
                        : t('questionBank.uploadExamModal.needExamCodeBanner', {
                            count: activeDraft.availableExamCodes.length,
                          })}
                    </span>
                    {activeDraft.detectedLayoutInfo?.sheetName && (
                      <span className="text-[11px] text-slate-500">
                        {t('questionBank.uploadExamModal.sheetLayoutTag', {
                          sheet: activeDraft.detectedLayoutInfo.sheetName,
                          layout:
                            activeDraft.detectedLayoutInfo.layout === 'horizontal'
                              ? t('questionBank.uploadExamModal.layoutHorizontal')
                              : activeDraft.detectedLayoutInfo.layout === 'vertical' ||
                                  activeDraft.detectedLayoutInfo.layout === 'transposed_vertical'
                                ? t('questionBank.uploadExamModal.layoutVertical')
                                : t('questionBank.uploadExamModal.layoutAuto'),
                        })}
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <label htmlFor="wizard-exam-code-select" className="text-xs font-medium text-slate-700">
                      {t('questionBank.uploadExamModal.selectExamCodeLabel')}
                    </label>
                    <select
                      id="wizard-exam-code-select"
                      value={activeDraft.selectedExamCode}
                      onChange={(e) => {
                        const code = e.target.value;
                        patchDraft(activeDraft.draftId, (d) => ({ ...d, selectedExamCode: code }));
                        if (code) {
                          void runAnalyzeDraft(activeDraft.draftId, activeDraft.file, excelFile, code);
                        }
                      }}
                      className="h-8 px-2.5 text-xs border border-slate-300 rounded-md bg-white font-mono font-semibold text-slate-900"
                    >
                      <option value="">{t('questionBank.uploadExamModal.selectExamCodeDefault')}</option>
                      {activeDraft.availableExamCodes.map((code) => (
                        <option key={code} value={code}>
                          {t('questionBank.uploadExamModal.examCodeOption', { code })}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              )}

              {/* Analyzing or Ready Banner for active draft */}
              {activeDraft?.analyzing && (
                <div className="p-3.5 rounded-xl bg-blue-50 border border-blue-200 text-xs sm:text-sm text-blue-800 flex items-center gap-2.5">
                  <RefreshCw className="w-4 h-4 animate-spin shrink-0" />
                  <span>
                    {t('classes.classExams.uploadWizard.step1.analyzingDraft', {
                      name: activeDraft.fileName,
                    })}
                  </span>
                </div>
              )}

              {activeDraft && !activeDraft.analyzing && activeDraft.items.length > 0 && (
                <div
                  className={`p-3.5 rounded-xl border text-xs sm:text-sm flex flex-wrap items-center justify-between gap-3 ${
                    activeDraft.excelCodeMissing || activeBlockingCount > 0
                      ? 'bg-amber-50 border-amber-200 text-amber-950'
                      : 'bg-emerald-50 border-emerald-200 text-emerald-900'
                  }`}
                >
                  <div className="flex flex-wrap items-center gap-2">
                    {activeDraft.excelCodeMissing || activeBlockingCount > 0 ? (
                      <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
                    ) : (
                      <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                    )}
                    <span>
                      {t('classes.classExams.uploadWizard.step1.readySummary', {
                        total: activeDraft.items.length,
                        matched: activeDraft.items.filter((i) => i.hasConfirmedAnswer).length,
                      })}
                    </span>
                    {activeDraft.detectedExamCode && (
                      <span className="px-2 py-0.5 rounded bg-white border border-slate-300 text-slate-800 text-xs font-mono font-semibold">
                        {t('questionBank.uploadExamModal.detectedExamCodeTag', {
                          code: activeDraft.detectedExamCode,
                        })}
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-3 text-xs font-semibold">
                    {activeBlockingCount > 0 && (
                      <span className="text-red-700">
                        {t('classes.classExams.uploadWizard.step2.blockingBadge', { count: activeBlockingCount })}
                      </span>
                    )}
                    {activeWarningsCount > 0 && (
                      <span className="text-amber-800">
                        {t('classes.classExams.uploadWizard.step2.warningsBadge', { count: activeWarningsCount })}
                      </span>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* ---------------- STEP 2: PREVIEW & VALIDATE ---------------- */}
          {step === 2 && activeDraft && (
            <div className="space-y-4">
              {/* Source File, Exam Code, Structure & Excel Match Metadata */}
              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-4">
                    <div className="flex items-center gap-1.5">
                      <FileText className="w-3.5 h-3.5 text-blue-700 shrink-0" />
                      <span className="text-slate-500">{t('classes.classExams.uploadWizard.step2.fileMetaLabel')}</span>
                      <span className="font-semibold text-slate-900">{activeDraft.fileName}</span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <span className="text-slate-500">
                        {t('classes.classExams.uploadWizard.step2.examCodeMetaLabel')}
                      </span>
                      <span className="px-2 py-0.5 rounded bg-white border border-slate-300 font-mono font-bold text-slate-900">
                        {activeDraft.detectedExamCode ||
                          t('classes.classExams.uploadWizard.step2.unknownExamCode')}
                      </span>
                    </div>
                  </div>
                  {activeDraft.selectedExamCode && !activeDraft.excelCodeMissing && (
                    <span className="px-2 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-emerald-800 font-mono font-semibold">
                      {t('classes.classExams.uploadWizard.step1.excelCodeMatchedBadge', {
                        code: activeDraft.selectedExamCode,
                      })}
                    </span>
                  )}
                </div>

                {activePartSummaries.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-slate-200/80">
                    <span className="text-slate-500 font-medium">
                      {t('classes.classExams.uploadWizard.step2.structureSummaryLabel')}
                    </span>
                    <span className="font-semibold text-slate-800">
                      {activePartSummaries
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

                {activeDraft.excelSummary?.matchStrategyNote && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                    <span className="text-slate-500 font-medium">
                      {t('classes.classExams.uploadWizard.step2.excelMatchLabel')}
                    </span>
                    <span className="text-slate-700">{activeDraft.excelSummary.matchStrategyNote}</span>
                  </div>
                )}
              </div>

              {/* Missing Excel Exam Code / Analyze Error Banner */}
              {(activeDraft.excelCodeMissing || activeDraft.analyzeErrors.length > 0) && (
                <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-xs text-red-900 space-y-1.5">
                  {activeDraft.excelCodeMissing && activeDraft.fileExamCode && (
                    <div className="flex items-start gap-2 font-semibold">
                      <AlertCircle className="w-4 h-4 text-red-700 shrink-0 mt-0.5" />
                      <span>
                        {t('classes.classExams.uploadWizard.step1.excelCodeMissingBanner', {
                          code: activeDraft.fileExamCode,
                          available: activeDraft.availableExamCodes.join(', ') || '—',
                        })}
                      </span>
                    </div>
                  )}
                  {activeDraft.analyzeErrors.slice(0, 6).map((errLine, eIdx) => (
                    <div key={eIdx} className="flex items-start gap-2">
                      <AlertCircle className="w-3.5 h-3.5 text-red-600 shrink-0 mt-0.5" />
                      <span>{errLine}</span>
                    </div>
                  ))}
                  {activeDraft.analyzeErrors.length > 6 && (
                    <p className="text-[11px] text-red-700 pl-5">
                      {t('questionBank.uploadExamModal.moreErrors', {
                        count: activeDraft.analyzeErrors.length - 6,
                      })}
                    </p>
                  )}
                </div>
              )}

              {/* Exam Title vs File Exam Code Mismatch Alert */}
              {activeTitleMismatch.hasMismatch && (
                <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-300 text-xs text-amber-950 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                    <span>
                      {t('classes.classExams.uploadWizard.step2.titleMismatchWarning', {
                        titleCode: activeTitleMismatch.titleCode,
                        fileCode: activeTitleMismatch.fileCode,
                      })}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      patchDraft(activeDraft.draftId, (d) => ({
                        ...d,
                        examTitle: replaceTitleExamCode(
                          d.examTitle,
                          activeTitleMismatch.titleCode,
                          activeTitleMismatch.fileCode
                        ),
                      }))
                    }
                    className="px-3 py-1.5 rounded-lg bg-white border border-amber-400 text-amber-900 font-semibold hover:bg-amber-100 shrink-0"
                  >
                    {t('classes.classExams.uploadWizard.step2.syncTitleCodeBtn', {
                      code: activeTitleMismatch.fileCode,
                    })}
                  </button>
                </div>
              )}

              {/* Document-level Word parser warnings */}
              {activeDraft.wordWarnings.length > 0 && (
                <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-300 text-xs text-amber-900 space-y-1">
                  {activeDraft.wordWarnings.map((wMsg, wIdx) => (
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
                  activeBlockingCount > 0 || activeDraft.excelCodeMissing
                    ? 'bg-red-50 border-red-200 text-red-900'
                    : activeWarningsCount > 0
                      ? 'bg-amber-50 border-amber-200 text-amber-950'
                      : 'bg-emerald-50 border-emerald-200 text-emerald-900'
                }`}
              >
                <div className="flex flex-wrap items-center gap-2.5">
                  {activeBlockingCount > 0 || activeDraft.excelCodeMissing ? (
                    <AlertCircle className="w-4 h-4 text-red-700 shrink-0" />
                  ) : activeWarningsCount > 0 ? (
                    <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
                  ) : (
                    <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                  )}
                  <span className="font-semibold font-mono tabular-nums">
                    {t('classes.classExams.uploadWizard.step2.summaryBanner', {
                      total: activeDraft.items.length,
                      valid: activeValidCount,
                    })}
                  </span>
                  <span className="text-xs">
                    ·{' '}
                    {activeBlockingCount > 0
                      ? t('classes.classExams.uploadWizard.step2.blockingBadge', {
                          count: activeBlockingCount,
                        })
                      : t('classes.classExams.uploadWizard.step2.readyBadge')}
                  </span>
                  {activeWarningsCount > 0 && (
                    <span className="text-xs font-semibold text-amber-800">
                      ·{' '}
                      {t('classes.classExams.uploadWizard.step2.warningsBadge', {
                        count: activeWarningsCount,
                      })}
                    </span>
                  )}
                </div>

                {activeBlockingCount > 0 && (
                  <button
                    type="button"
                    onClick={() =>
                      setConfirmRemoveTarget({
                        type: 'blocking',
                        count: activeBlockingCount,
                        draftId: activeDraft.draftId,
                      })
                    }
                    className="px-3 py-1.5 text-xs font-medium bg-white border border-red-300 text-red-700 hover:bg-red-100 rounded-lg"
                  >
                    {t('classes.classExams.uploadWizard.step2.removeAllErrorsBtn', {
                      count: activeBlockingCount,
                    })}
                  </button>
                )}
              </div>

              {/* Question List */}
              {activeEvaluatedItems.length === 0 ? (
                <div className="p-8 rounded-xl border border-slate-200 bg-slate-50 text-center text-sm text-slate-500">
                  {t('classes.classExams.uploadWizard.step2.emptyAfterRemoval')}
                </div>
              ) : (
                <div className="border border-slate-200 rounded-xl divide-y divide-slate-200">
                  {activeEvaluatedItems.map(({ item, idx, qNum, blockingErrors, warnings, isBlocking }) => {
                    const isEditing = activeDraft.editingIndex === idx;
                    const qt = normalizeQuestionTypeClient(item.questionType);
                    const isOptType = isOptionBasedQuestionType(qt);
                    const partNumber = Math.max(1, Math.round(Number(item.partNumber) || 1));
                    const sectionHeader = (item.sectionHeader || item.answerConfig?.section_header || '').trim();
                    const prevSectionHeader =
                      idx > 0
                        ? (
                            activeEvaluatedItems[idx - 1].item.sectionHeader ||
                            activeEvaluatedItems[idx - 1].item.answerConfig?.section_header ||
                            ''
                          ).trim()
                        : '';
                    const prevPartNumber =
                      idx > 0 ? Math.max(1, Math.round(Number(activeEvaluatedItems[idx - 1].item.partNumber) || 1)) : 0;
                    const showSectionBanner = Boolean(
                      (sectionHeader && sectionHeader !== prevSectionHeader) ||
                        (idx > 0 && partNumber !== prevPartNumber && sectionHeader)
                    );

                    return (
                      <React.Fragment key={`${activeDraft.draftId}_${idx}`}>
                        {showSectionBanner && (
                          <div className="px-4 py-2.5 bg-slate-100/90 text-xs font-semibold text-slate-800 leading-relaxed">
                            {sectionHeader}
                          </div>
                        )}
                        <div
                          className={`p-4 space-y-3 text-xs sm:text-sm ${
                            isBlocking
                              ? 'bg-red-50/40'
                              : warnings.length > 0
                                ? 'bg-amber-50/35'
                                : 'bg-white'
                          }`}
                        >
                          {/* Top row */}
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div className="flex-1 min-w-0">
                              <span className="font-mono font-bold text-blue-700 mr-2 tabular-nums">
                                {partNumber > 1
                                  ? t('classes.classExams.uploadWizard.step2.partQuestionLabel', {
                                      part: toRomanNumeral(partNumber),
                                      num: qNum,
                                    })
                                  : t('classes.classExams.uploadWizard.step2.questionNumber', { num: qNum })}
                              </span>
                              <span
                                className={`inline-block mr-2 px-1.5 py-0.5 text-[11px] font-medium rounded border align-middle ${getQuestionTypeBadgeClasses(
                                  qt
                                )}`}
                              >
                                {t(`questionBank.types.${qt}`)}
                              </span>
                              {!item.hasConfirmedAnswer && qt !== 'essay' && (
                                <span className="inline-block mr-2 px-1.5 py-0.5 text-[11px] font-semibold rounded border border-red-300 bg-red-100 text-red-800 align-middle">
                                  {t('classes.classExams.uploadWizard.step2.missingAnswerWarningTag')}
                                </span>
                              )}
                              {warnings.length > 0 && (
                                <span className="inline-block mr-2 px-1.5 py-0.5 text-[11px] font-semibold rounded border border-amber-300 bg-amber-100 text-amber-900 align-middle">
                                  {t('classes.classExams.uploadWizard.step2.warningTag')}
                                </span>
                              )}
                              {!isEditing && (
                                <span className="text-slate-900 font-medium leading-relaxed">
                                  {item.content.trim() ? (
                                    <MathText text={item.content} />
                                  ) : (
                                    <span className="text-red-700 italic">
                                      {t('classes.classExams.uploadWizard.step2.missingPrompt')}
                                    </span>
                                  )}
                                </span>
                              )}
                            </div>

                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                onClick={() =>
                                  patchDraft(activeDraft.draftId, (d) => ({
                                    ...d,
                                    editingIndex: isEditing ? null : idx,
                                  }))
                                }
                                className={`px-2.5 py-1 text-xs font-medium rounded-md border inline-flex items-center gap-1 ${
                                  isEditing
                                    ? 'bg-blue-700 border-blue-700 text-white'
                                    : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                                }`}
                              >
                                <Edit3 className="w-3 h-3" />
                                <span>
                                  {isEditing
                                    ? t('classes.classExams.uploadWizard.step2.doneEditBtn')
                                    : t('classes.classExams.uploadWizard.step2.quickEditBtn')}
                                </span>
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  setConfirmRemoveTarget({
                                    type: 'single',
                                    idx,
                                    qNum,
                                    draftId: activeDraft.draftId,
                                  })
                                }
                                className="px-2.5 py-1 text-xs font-medium rounded-md border border-red-200 text-red-700 hover:bg-red-50 inline-flex items-center gap-1"
                              >
                                <Trash2 className="w-3 h-3" />
                                <span>
                                  {isBlocking
                                    ? t('classes.classExams.uploadWizard.step2.skipBlockBtn')
                                    : t('classes.classExams.uploadWizard.step2.removeQuestionBtn')}
                                </span>
                              </button>
                            </div>
                          </div>

                          {/* Error / Warning boxes */}
                          {blockingErrors.map((errMsg, eIdx) => (
                            <div
                              key={`blk_${eIdx}`}
                              className="p-2.5 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800 flex items-start gap-2"
                            >
                              <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                              <span>{errMsg}</span>
                            </div>
                          ))}
                          {warnings.map((warnMsg, wIdx) => (
                            <div
                              key={`wrn_${wIdx}`}
                              className="p-2.5 rounded-lg bg-amber-50 border border-amber-300 text-xs text-amber-900 flex items-start gap-2"
                            >
                              <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-amber-700" />
                              <span>{warnMsg}</span>
                            </div>
                          ))}

                          {item.imageUrl && (
                            <img
                              src={resolveAssetUrl(item.imageUrl)}
                              alt={t('questionBank.imageAlt')}
                              referrerPolicy="no-referrer"
                              className="max-h-40 rounded-lg border border-slate-200 object-contain bg-slate-50"
                            />
                          )}

                          {isEditing ? (
                            /* Inline Quick Editor */
                            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
                              <div>
                                <label className="block text-xs font-medium text-slate-700 mb-1">
                                  {t('questionBank.formModal.questionType')}
                                </label>
                                <select
                                  value={qt}
                                  onChange={(e) => {
                                    const nextQt = e.target.value as QuestionType;
                                    updateItemAt(activeDraft.draftId, idx, (prev) => {
                                      if (nextQt === 'true_false_group') {
                                        const existingStatements = prev.answerConfig?.statements;
                                        const keys = ['a', 'b', 'c', 'd'] as const;
                                        const statements =
                                          existingStatements && existingStatements.length === 4
                                            ? existingStatements
                                            : keys.map((k, kIdx) => ({
                                                key: k,
                                                text: prev.options[kIdx]?.text || '',
                                                correct: prev.options[kIdx]?.isCorrect ?? false,
                                              }));
                                        return {
                                          ...prev,
                                          questionType: nextQt,
                                          hasBlockingError: false,
                                          hasConfirmedAnswer: statements.every(
                                            (s) => typeof s.correct === 'boolean'
                                          ),
                                          options: [],
                                          answerConfig: {
                                            ...prev.answerConfig,
                                            statements,
                                            partial_weights: prev.answerConfig?.partial_weights || [
                                              0.1, 0.25, 0.5, 1,
                                            ],
                                          },
                                        };
                                      }
                                      if (nextQt === 'true_false') {
                                        return {
                                          ...prev,
                                          questionType: nextQt,
                                          hasBlockingError: false,
                                          hasConfirmedAnswer: true,
                                          options:
                                            prev.options.length >= 2
                                              ? prev.options.slice(0, 2).map((o, j) => ({
                                                  ...o,
                                                  isCorrect: prev.options.some((x) => x.isCorrect)
                                                    ? o.isCorrect
                                                    : j === 0,
                                                }))
                                              : [
                                                  { key: 'A', text: 'Đúng', isCorrect: true },
                                                  { key: 'B', text: 'Sai', isCorrect: false },
                                                ],
                                        };
                                      }
                                      if (nextQt === 'single_choice' || nextQt === 'multiple_choice') {
                                        const fallbackFromStatements = (
                                          prev.answerConfig?.statements || []
                                        ).map((st, sIdx) => ({
                                          key: String.fromCharCode(65 + sIdx),
                                          text: st.text || '',
                                          isCorrect: sIdx === 0,
                                        }));
                                        return {
                                          ...prev,
                                          questionType: nextQt,
                                          hasBlockingError: false,
                                          options:
                                            prev.options.length >= 2
                                              ? prev.options
                                              : fallbackFromStatements.length >= 2
                                                ? fallbackFromStatements
                                                : [
                                                    { key: 'A', text: '', isCorrect: true },
                                                    { key: 'B', text: '', isCorrect: false },
                                                    { key: 'C', text: '', isCorrect: false },
                                                    { key: 'D', text: '', isCorrect: false },
                                                  ],
                                        };
                                      }
                                      if (nextQt === 'fill_blank') {
                                        return {
                                          ...prev,
                                          questionType: nextQt,
                                          hasBlockingError: false,
                                          hasConfirmedAnswer: Boolean(
                                            prev.answerConfig?.blanks?.some((b) =>
                                              b.answers?.some((a) => a.trim())
                                            )
                                          ),
                                          answerConfig: prev.answerConfig?.blanks?.length
                                            ? prev.answerConfig
                                            : { blanks: [{ answers: [''] }], case_sensitive: false },
                                        };
                                      }
                                      if (nextQt === 'short_answer') {
                                        return {
                                          ...prev,
                                          questionType: nextQt,
                                          hasBlockingError: false,
                                          hasConfirmedAnswer: Boolean(
                                            prev.answerConfig?.accepted_answers?.some((a) => a.trim())
                                          ),
                                          answerConfig: prev.answerConfig?.accepted_answers?.length
                                            ? prev.answerConfig
                                            : { accepted_answers: [], case_sensitive: false },
                                        };
                                      }
                                      return {
                                        ...prev,
                                        questionType: 'essay',
                                        hasBlockingError: false,
                                        hasConfirmedAnswer: true,
                                        answerConfig: prev.answerConfig || {},
                                      };
                                    });
                                  }}
                                  className="w-full sm:w-64 px-3 py-1.5 text-xs sm:text-sm bg-white border border-slate-300 rounded-lg"
                                >
                                  {ALL_QUESTION_TYPES.map((typeVal) => (
                                    <option key={typeVal} value={typeVal}>
                                      {t(`questionBank.types.${typeVal}`)}
                                    </option>
                                  ))}
                                </select>
                              </div>

                              <div>
                                <label className="block text-xs font-medium text-slate-700 mb-1">
                                  {t('classes.classExams.uploadWizard.step2.editPromptLabel')}
                                </label>
                                <textarea
                                  rows={3}
                                  value={item.content}
                                  onChange={(e) =>
                                    updateItemAt(activeDraft.draftId, idx, (prev) => ({
                                      ...prev,
                                      content: e.target.value,
                                      hasBlockingError: false,
                                    }))
                                  }
                                  className="w-full px-3 py-2 text-xs sm:text-sm bg-white border border-slate-300 rounded-lg font-mono"
                                />
                              </div>

                              {isOptType ? (
                                <div className="space-y-2">
                                  <div className="flex items-center justify-between">
                                    <label className="text-xs font-medium text-slate-700">
                                      {t('classes.classExams.uploadWizard.step2.editOptionsLabel')}
                                    </label>
                                    {qt !== 'true_false' && item.options.length < 6 && (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          updateItemAt(activeDraft.draftId, idx, (prev) => ({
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
                                        className="text-xs font-medium text-blue-700 hover:underline inline-flex items-center gap-1"
                                      >
                                        <Plus className="w-3 h-3" />
                                        <span>
                                          {t('classes.classExams.uploadWizard.step2.addOptionBtn').replace(
                                            /^\+\s*/,
                                            ''
                                          )}
                                        </span>
                                      </button>
                                    )}
                                  </div>

                                  {item.options.map((opt, optIdx) => (
                                    <div key={optIdx} className="flex items-center gap-2">
                                      <input
                                        type={qt === 'multiple_choice' ? 'checkbox' : 'radio'}
                                        name={`edit_correct_${activeDraft.draftId}_${idx}`}
                                        checked={opt.isCorrect}
                                        onChange={() =>
                                          updateItemAt(activeDraft.draftId, idx, (prev) => {
                                            const nextOpts = prev.options.map((o, j) => {
                                              if (qt === 'multiple_choice') {
                                                return j === optIdx ? { ...o, isCorrect: !o.isCorrect } : o;
                                              }
                                              return { ...o, isCorrect: j === optIdx };
                                            });
                                            return {
                                              ...prev,
                                              hasConfirmedAnswer: nextOpts.some((o) => o.isCorrect),
                                              hasBlockingError: false,
                                              options: nextOpts,
                                            };
                                          })
                                        }
                                        className="h-4 w-4 accent-emerald-700 shrink-0"
                                      />
                                      <span className="font-mono text-xs font-semibold text-slate-700 w-5 shrink-0">
                                        {String.fromCharCode(65 + optIdx)}.
                                      </span>
                                      <input
                                        type="text"
                                        value={opt.text}
                                        onChange={(e) => {
                                          const val = e.target.value;
                                          updateItemAt(activeDraft.draftId, idx, (prev) => ({
                                            ...prev,
                                            hasBlockingError: false,
                                            options: prev.options.map((o, j) =>
                                              j === optIdx ? { ...o, text: val } : o
                                            ),
                                          }));
                                        }}
                                        className="flex-1 px-2.5 py-1.5 text-xs sm:text-sm bg-white border border-slate-300 rounded-lg"
                                      />
                                      {qt !== 'true_false' && item.options.length > 2 && (
                                        <button
                                          type="button"
                                          aria-label={t(
                                            'classes.classExams.uploadWizard.step2.removeOptionAria'
                                          )}
                                          onClick={() =>
                                            updateItemAt(activeDraft.draftId, idx, (prev) => {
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
                                          className="p-1.5 text-slate-400 hover:text-red-600 rounded-md"
                                        >
                                          <Trash2 className="w-3.5 h-3.5" />
                                        </button>
                                      )}
                                    </div>
                                  ))}
                                </div>
                              ) : qt === 'true_false_group' ? (
                                <div className="space-y-2">
                                  <label className="block text-xs font-medium text-slate-700">
                                    {t('questionBank.formModal.tfGroupTitle')}
                                  </label>
                                  {(item.answerConfig?.statements && item.answerConfig.statements.length === 4
                                    ? item.answerConfig.statements
                                    : (['a', 'b', 'c', 'd'] as const).map((k) => ({
                                        key: k,
                                        text: '',
                                        correct: undefined as unknown as boolean,
                                      }))
                                  ).map((st, sIdx) => (
                                    <div key={st.key} className="flex flex-wrap sm:flex-nowrap items-center gap-2">
                                      <span className="font-mono text-xs font-bold text-slate-700 w-5 shrink-0">
                                        {st.key})
                                      </span>
                                      <input
                                        type="text"
                                        value={st.text}
                                        onChange={(e) => {
                                          const val = e.target.value;
                                          updateItemAt(activeDraft.draftId, idx, (prev) => {
                                            const base =
                                              prev.answerConfig?.statements?.length === 4
                                                ? prev.answerConfig.statements
                                                : (['a', 'b', 'c', 'd'] as const).map((k) => ({
                                                    key: k,
                                                    text: '',
                                                    correct: undefined as unknown as boolean,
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
                                        placeholder={t('questionBank.formModal.tfStatementPlaceholder', {
                                          key: st.key,
                                        })}
                                        className="flex-1 min-w-[180px] px-2.5 py-1.5 text-xs sm:text-sm bg-white border border-slate-300 rounded-lg"
                                      />
                                      <div className="flex items-center gap-1 shrink-0">
                                        <button
                                          type="button"
                                          onClick={() =>
                                            updateItemAt(activeDraft.draftId, idx, (prev) => {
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
                                          className={`px-2.5 py-1 text-xs font-semibold rounded border ${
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
                                            updateItemAt(activeDraft.draftId, idx, (prev) => {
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
                                          className={`px-2.5 py-1 text-xs font-semibold rounded border ${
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
                                      const weights = item.answerConfig?.partial_weights || [
                                        0.1, 0.25, 0.5, 1,
                                      ];
                                      const pctVal = Math.round((weights[wIdx] ?? 0) * 100);
                                      return (
                                        <label
                                          key={wIdx}
                                          className="inline-flex items-center gap-1 bg-white border border-slate-200 rounded px-1.5 py-0.5"
                                        >
                                          <span className="font-mono text-slate-500">{wIdx + 1}/4:</span>
                                          <input
                                            type="number"
                                            min={0}
                                            max={100}
                                            step={5}
                                            value={pctVal}
                                            onChange={(e) => {
                                              const nextPct = Math.max(
                                                0,
                                                Math.min(100, Number(e.target.value) || 0)
                                              );
                                              updateItemAt(activeDraft.draftId, idx, (prev) => {
                                                const cur = [
                                                  ...(prev.answerConfig?.partial_weights || [
                                                    0.1, 0.25, 0.5, 1,
                                                  ]),
                                                ] as [number, number, number, number];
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
                                <div className="space-y-2">
                                  <div className="flex items-center justify-between">
                                    <label className="text-xs font-medium text-slate-700">
                                      {t('questionBank.formModal.fillBlankTitle')}
                                    </label>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        updateItemAt(activeDraft.draftId, idx, (prev) => ({
                                          ...prev,
                                          hasBlockingError: false,
                                          answerConfig: {
                                            ...prev.answerConfig,
                                            blanks: [
                                              ...(prev.answerConfig?.blanks || []),
                                              { answers: [''] },
                                            ],
                                          },
                                        }))
                                      }
                                      className="text-xs font-medium text-blue-700 hover:underline"
                                    >
                                      {t('questionBank.formModal.addBlankBtn')}
                                    </button>
                                  </div>
                                  {(item.answerConfig?.blanks || [{ answers: [''] }]).map((blank, bIdx) => (
                                    <div key={bIdx} className="flex items-center gap-2">
                                      <span className="text-xs font-medium text-slate-600 w-20 shrink-0">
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
                                          updateItemAt(activeDraft.draftId, idx, (prev) => {
                                            const curBlanks = [
                                              ...(prev.answerConfig?.blanks || [{ answers: [] }]),
                                            ];
                                            curBlanks[bIdx] = { answers: nextAnswers };
                                            return {
                                              ...prev,
                                              hasConfirmedAnswer: curBlanks.every((b) =>
                                                b.answers.some((a) => a.trim())
                                              ),
                                              hasBlockingError: false,
                                              answerConfig: {
                                                ...prev.answerConfig,
                                                blanks: curBlanks,
                                              },
                                            };
                                          });
                                        }}
                                        placeholder={t('questionBank.formModal.blankInputPlaceholder')}
                                        className="flex-1 px-2.5 py-1.5 text-xs sm:text-sm bg-white border border-slate-300 rounded-lg"
                                      />
                                    </div>
                                  ))}
                                </div>
                              ) : qt === 'short_answer' ? (
                                <div className="space-y-1.5">
                                  <label className="block text-xs font-medium text-slate-700">
                                    {t('questionBank.uploadExamModal.editShortAnswerHint')}
                                  </label>
                                  <input
                                    type="text"
                                    value={(item.answerConfig?.accepted_answers || []).join(' | ')}
                                    onChange={(e) => {
                                      const nextAccepted = e.target.value
                                        .split('|')
                                        .map((s) => s.trim())
                                        .filter(Boolean);
                                      updateItemAt(activeDraft.draftId, idx, (prev) => ({
                                        ...prev,
                                        hasConfirmedAnswer: nextAccepted.length > 0,
                                        hasBlockingError: false,
                                        answerConfig: {
                                          ...prev.answerConfig,
                                          accepted_answers: nextAccepted,
                                        },
                                      }));
                                    }}
                                    className="w-full px-3 py-1.5 text-xs sm:text-sm bg-white border border-slate-300 rounded-lg"
                                  />
                                </div>
                              ) : (
                                <div className="space-y-1.5">
                                  <label className="block text-xs font-medium text-slate-700">
                                    {t('questionBank.uploadExamModal.editEssaySampleHint')}
                                  </label>
                                  <textarea
                                    rows={2}
                                    value={item.answerConfig?.sample_answer || ''}
                                    onChange={(e) =>
                                      updateItemAt(activeDraft.draftId, idx, (prev) => ({
                                        ...prev,
                                        hasConfirmedAnswer: true,
                                        hasBlockingError: false,
                                        answerConfig: {
                                          ...prev.answerConfig,
                                          sample_answer: e.target.value,
                                        },
                                      }))
                                    }
                                    className="w-full px-3 py-1.5 text-xs sm:text-sm bg-white border border-slate-300 rounded-lg"
                                  />
                                </div>
                              )}

                              <div>
                                <label className="block text-xs font-medium text-slate-700 mb-1">
                                  {t('classes.classExams.uploadWizard.step2.editExplanationLabel')}
                                </label>
                                <input
                                  type="text"
                                  value={item.explanation || ''}
                                  onChange={(e) =>
                                    updateItemAt(activeDraft.draftId, idx, (prev) => ({
                                      ...prev,
                                      explanation: e.target.value,
                                    }))
                                  }
                                  className="w-full px-3 py-1.5 text-xs sm:text-sm bg-white border border-slate-300 rounded-lg"
                                />
                              </div>
                            </div>
                          ) : (
                            /* Read-only Preview */
                            <>
                              {isOptType ? (
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                  {item.options.map((opt, optIdx) => (
                                    <label
                                      key={optIdx}
                                      className={`px-3 py-2 rounded-lg border flex items-start gap-2 cursor-pointer transition-colors text-xs ${
                                        opt.isCorrect
                                          ? 'bg-emerald-50 border-emerald-300 text-emerald-950 font-medium'
                                          : 'bg-slate-50/70 border-slate-200 text-slate-700 hover:bg-slate-100'
                                      }`}
                                    >
                                      <input
                                        type={qt === 'multiple_choice' ? 'checkbox' : 'radio'}
                                        name={`preview_correct_${activeDraft.draftId}_${idx}`}
                                        checked={opt.isCorrect}
                                        onChange={() =>
                                          updateItemAt(activeDraft.draftId, idx, (prev) => {
                                            const nextOpts = prev.options.map((o, j) => {
                                              if (qt === 'multiple_choice') {
                                                return j === optIdx ? { ...o, isCorrect: !o.isCorrect } : o;
                                              }
                                              return { ...o, isCorrect: j === optIdx };
                                            });
                                            return {
                                              ...prev,
                                              hasConfirmedAnswer: nextOpts.some((o) => o.isCorrect),
                                              hasBlockingError: false,
                                              options: nextOpts,
                                            };
                                          })
                                        }
                                        className="h-3.5 w-3.5 mt-0.5 accent-emerald-700 shrink-0"
                                      />
                                      <span className="font-mono text-[11px] font-bold mt-0.5 shrink-0">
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
                                      className="px-3 py-2 rounded-lg border border-slate-200 bg-slate-50/70 flex flex-wrap sm:flex-nowrap items-center justify-between gap-2 text-xs"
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
                                            updateItemAt(activeDraft.draftId, idx, (prev) => {
                                              const nextStatements = (
                                                prev.answerConfig?.statements || []
                                              ).map((s, j) => (j === sIdx ? { ...s, correct: true } : s));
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
                                            updateItemAt(activeDraft.draftId, idx, (prev) => {
                                              const nextStatements = (
                                                prev.answerConfig?.statements || []
                                              ).map((s, j) => (j === sIdx ? { ...s, correct: false } : s));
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
                                <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 space-y-1 text-xs">
                                  {(item.answerConfig?.blanks || []).map((blank, bIdx) => (
                                    <div key={bIdx} className="flex flex-wrap items-center gap-1.5">
                                      <span className="font-semibold text-slate-700">
                                        {t('questionBank.fillBlankSlot', { num: bIdx + 1 })}
                                      </span>
                                      <span className="text-emerald-800 font-medium">
                                        {(blank.answers || []).join(' / ')}
                                      </span>
                                    </div>
                                  ))}
                                </div>
                              ) : qt === 'short_answer' ? (
                                <div
                                  className={`p-2.5 rounded-lg border text-xs ${
                                    item.hasConfirmedAnswer &&
                                    (item.answerConfig?.accepted_answers || []).length > 0
                                      ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                                      : 'bg-red-50 border-red-200 text-red-800'
                                  }`}
                                >
                                  <span className="font-semibold mr-1.5">
                                    {t('questionBank.shortAnswerAccepted')}
                                  </span>
                                  <span>
                                    {(item.answerConfig?.accepted_answers || []).join(' / ') || '—'}
                                  </span>
                                </div>
                              ) : (
                                <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-700">
                                  {item.answerConfig?.sample_answer ? (
                                    <div>
                                      <span className="font-semibold mr-1.5">
                                        {t('questionBank.essaySampleLabel')}
                                      </span>
                                      <MathText text={item.answerConfig.sample_answer} />
                                    </div>
                                  ) : (
                                    <span>{t('questionBank.essayNoSample')}</span>
                                  )}
                                </div>
                              )}

                              {item.explanation && (
                                <p className="text-xs text-slate-600 leading-relaxed">
                                  <span className="font-medium">
                                    {t('classes.classExams.uploadWizard.step2.explanationLabel')}
                                  </span>{' '}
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

          {/* ---------------- STEP 3: SETTINGS & ASSIGN ---------------- */}
          {step === 3 && activeDraft && (
            <form id="upload-assign-step3-form" onSubmit={handleAssignExam} className="space-y-5">
              {step3Error && (
                <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-xs sm:text-sm text-red-800 flex items-start gap-2.5">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{step3Error}</span>
                </div>
              )}

              {drafts.length > 1 && (
                <div className="p-3.5 rounded-xl bg-blue-50/70 border border-blue-200 text-xs text-blue-950 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2 font-semibold">
                    <span>
                      {t('classes.classExams.uploadWizard.step3.draftListHeading', { count: drafts.length })}
                    </span>
                    <span className="text-[11px] font-normal text-blue-800">
                      {t('classes.classExams.uploadWizard.step3.applySharedSettingsHint')}
                    </span>
                  </div>
                </div>
              )}

              {/* Title + Subject + Description */}
              <div className="bg-slate-50/70 border border-slate-200 rounded-xl p-4 space-y-3.5">
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <div className="md:col-span-2">
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      {t('classes.classExams.uploadWizard.step3.examTitleLabel')}
                    </label>
                    <input
                      type="text"
                      required
                      value={activeDraft.examTitle}
                      onChange={(e) => {
                        const val = e.target.value;
                        patchDraft(activeDraft.draftId, (d) => ({ ...d, examTitle: val }));
                      }}
                      placeholder={t('classes.classExams.uploadWizard.step3.examTitlePlaceholder')}
                      className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      {t('classes.classExams.uploadWizard.step3.subjectLabel')}
                    </label>
                    <select
                      required
                      value={subjectId}
                      onChange={(e) => setSubjectId(Number(e.target.value))}
                      className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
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
                    {t('classes.classExams.uploadWizard.step3.descriptionLabel')}
                  </label>
                  <input
                    type="text"
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder={t('classes.classExams.uploadWizard.step3.descriptionPlaceholder')}
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      {t('classes.classExams.uploadWizard.step3.durationLabel')}
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={300}
                      value={durationMin}
                      onChange={(e) => setDurationMin(Math.max(1, Math.min(300, Number(e.target.value) || 1)))}
                      className="w-full px-3 py-2 text-sm font-mono bg-white border border-slate-300 rounded-lg tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      {t('classes.classExams.uploadWizard.step3.maxAttemptsLabel')}
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={20}
                      value={maxAttempts}
                      onChange={(e) => setMaxAttempts(Math.max(1, Math.min(20, Number(e.target.value) || 1)))}
                      className="w-full px-3 py-2 text-sm font-mono bg-white border border-slate-300 rounded-lg tabular-nums"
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
                      className="w-full px-3 py-2 text-sm font-mono bg-white border border-slate-300 rounded-lg tabular-nums"
                    />
                  </div>
                </div>

                {/* Per-Part Total Score Configuration */}
                <div className="p-3.5 rounded-xl bg-white border border-slate-200 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className="font-display text-xs sm:text-sm font-bold text-slate-900">
                      {t('classes.classExams.uploadWizard.step3.partScoringHeading')}
                    </h4>
                    <span className="text-xs font-mono font-bold text-blue-700 tabular-nums">
                      {t('classes.classExams.uploadWizard.step3.partScoringGrandTotal', {
                        total: activeGrandTotalPoints,
                      })}
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    {activePartSummaries.map((ps) => (
                      <div
                        key={ps.partNumber}
                        className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 space-y-1.5 text-xs"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-slate-900">
                            {t('classes.classExams.uploadWizard.step3.partScoringPartLabel', {
                              part: ps.label,
                            })}
                          </span>
                          <span className="font-mono text-slate-500 tabular-nums">
                            {t('classes.classExams.uploadWizard.step3.partScoringCountLabel', {
                              count: ps.count,
                            })}
                          </span>
                        </div>
                        <div className="flex items-center gap-2">
                          <label className="text-[11px] text-slate-600 shrink-0">
                            {t('classes.classExams.uploadWizard.step3.partScoringTotalInput')}
                          </label>
                          <input
                            type="number"
                            min={0.1}
                            max={1000}
                            step={0.25}
                            value={activeDraft.partTotalPoints[ps.partNumber] ?? String(ps.totalPoints)}
                            onChange={(e) => {
                              const val = e.target.value;
                              patchDraft(activeDraft.draftId, (d) => ({
                                ...d,
                                partTotalPoints: {
                                  ...d.partTotalPoints,
                                  [ps.partNumber]: val,
                                },
                              }));
                            }}
                            className="w-20 ml-auto px-2 py-1 text-xs font-mono text-right bg-white border border-slate-300 rounded tabular-nums"
                          />
                        </div>
                        <p className="text-[11px] font-mono text-slate-500 tabular-nums">
                          {t('classes.classExams.uploadWizard.step3.partScoringPerQHint', {
                            pts: ps.perQuestion,
                          })}
                        </p>
                      </div>
                    ))}
                  </div>

                  {activeDraft.items.some((i) => normalizeQuestionTypeClient(i.questionType) === 'true_false_group') && (
                    <p className="text-[11px] text-slate-500">
                      {t('classes.classExams.uploadWizard.step3.partScoringTfScaleHint')}
                    </p>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <DateTimePickerGmt7
                    id="wizard-open-at"
                    label={t('classes.classExams.uploadWizard.step3.openAtLabel')}
                    value={openAt}
                    onChange={setOpenAt}
                  />
                  <DateTimePickerGmt7
                    id="wizard-close-at"
                    label={t('classes.classExams.uploadWizard.step3.closeAtLabel')}
                    value={closeAt}
                    onChange={setCloseAt}
                    error={(() => {
                      const code = validateExamDateWindowCode(openAt, closeAt, durationMin);
                      if (code === 'end_before_start') return t('classes.classExams.uploadWizard.errors.invalidDates');
                      if (code === 'window_shorter_than_duration') {
                        return t('examBuilder.validation.windowShorterThanDuration', {
                          min: Math.max(1, Math.round(Number(durationMin) || 45)),
                        });
                      }
                      return null;
                    })()}
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label
                      htmlFor="wizard-exam-password"
                      className="text-xs font-medium text-slate-700 mb-1 flex items-center gap-1.5"
                    >
                      <Lock className="w-3.5 h-3.5 text-slate-500" />
                      <span>{t('examBuilder.examPasswordLabel')}</span>
                    </label>
                    <div className="relative">
                      <input
                        id="wizard-exam-password"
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
                    <label htmlFor="wizard-review-mode" className="block text-xs font-medium text-slate-700 mb-1">
                      {t('examBuilder.reviewModeLabel')}
                    </label>
                    <select
                      id="wizard-review-mode"
                      value={reviewMode}
                      onChange={(e) => setReviewMode(e.target.value as ReviewMode)}
                      className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
                    >
                      <option value="never">{t('examBuilder.reviewModes.never')}</option>
                      <option value="after_submit">{t('examBuilder.reviewModes.after_submit')}</option>
                      <option value="after_close">{t('examBuilder.reviewModes.after_close')}</option>
                    </select>
                  </div>

                  <div>
                    <label htmlFor="wizard-score-mode" className="block text-xs font-medium text-slate-700 mb-1">
                      {t('examBuilder.scoreModeLabel')}
                    </label>
                    <select
                      id="wizard-score-mode"
                      value={scoreMode}
                      onChange={(e) => setScoreMode(e.target.value as ExamScoreMode)}
                      className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
                    >
                      <option value="highest">{t('examBuilder.scoreModes.highest')}</option>
                      <option value="latest">{t('examBuilder.scoreModes.latest')}</option>
                      <option value="average">{t('examBuilder.scoreModes.average')}</option>
                    </select>
                  </div>
                </div>
              </div>

              {/* Display & Grading Options */}
              <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
                <h4 className="font-display text-sm font-bold text-slate-900 flex items-center gap-2">
                  <BookOpen className="w-4 h-4 text-blue-700" />
                  <span>{t('classes.classExams.uploadWizard.step3.optionsHeading')}</span>
                </h4>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <label className="flex items-center gap-2.5 p-2.5 bg-slate-50/70 border border-slate-200 rounded-lg cursor-pointer text-xs text-slate-700">
                    <input
                      type="checkbox"
                      checked={shuffleQuestions}
                      onChange={(e) => setShuffleQuestions(e.target.checked)}
                      className="h-4 w-4 rounded border-slate-300 text-blue-700 shrink-0"
                    />
                    <span>{t('classes.classExams.uploadWizard.step3.shuffleQuestions')}</span>
                  </label>
                  <label className="flex items-center gap-2.5 p-2.5 bg-slate-50/70 border border-slate-200 rounded-lg cursor-pointer text-xs text-slate-700">
                    <input
                      type="checkbox"
                      checked={shuffleOptions}
                      onChange={(e) => setShuffleOptions(e.target.checked)}
                      className="h-4 w-4 rounded border-slate-300 text-blue-700 shrink-0"
                    />
                    <span>{t('classes.classExams.uploadWizard.step3.shuffleOptions')}</span>
                  </label>
                  <label className="flex items-center gap-2.5 p-2.5 bg-slate-50/70 border border-slate-200 rounded-lg cursor-pointer text-xs text-slate-700">
                    <input
                      type="checkbox"
                      checked={showScoreAfterSubmit}
                      onChange={(e) => setShowScoreAfterSubmit(e.target.checked)}
                      className="h-4 w-4 rounded border-slate-300 text-blue-700 shrink-0"
                    />
                    <span>{t('classes.classExams.uploadWizard.step3.showScore')}</span>
                  </label>
                </div>
              </div>

              {/* Proctoring Settings */}
              <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
                <h4 className="font-display text-sm font-bold text-slate-900 flex items-center gap-2">
                  <ShieldAlert className="w-4 h-4 text-blue-700" />
                  <span>{t('classes.classExams.uploadWizard.step3.proctoringHeading')}</span>
                </h4>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <label className="flex items-center gap-2.5 p-2.5 bg-slate-50/70 border border-slate-200 rounded-lg cursor-pointer text-xs text-slate-700">
                    <input
                      type="checkbox"
                      checked={requireFullscreen}
                      onChange={(e) => setRequireFullscreen(e.target.checked)}
                      className="h-4 w-4 rounded border-slate-300 text-blue-700 shrink-0"
                    />
                    <span>{t('classes.classExams.uploadWizard.step3.requireFullscreen')}</span>
                  </label>
                  <label className="flex items-center gap-2.5 p-2.5 bg-slate-50/70 border border-slate-200 rounded-lg cursor-pointer text-xs text-slate-700">
                    <input
                      type="checkbox"
                      checked={blockCopyContext}
                      onChange={(e) => setBlockCopyContext(e.target.checked)}
                      className="h-4 w-4 rounded border-slate-300 text-blue-700 shrink-0"
                    />
                    <span>{t('classes.classExams.uploadWizard.step3.blockCopyContext')}</span>
                  </label>
                  <label className="flex items-center gap-2.5 p-2.5 bg-slate-50/70 border border-slate-200 rounded-lg cursor-pointer text-xs text-slate-700">
                    <input
                      type="checkbox"
                      checked={blockTabKey}
                      onChange={(e) => setBlockTabKey(e.target.checked)}
                      className="h-4 w-4 rounded border-slate-300 text-blue-700 shrink-0"
                    />
                    <span>{t('classes.classExams.uploadWizard.step3.blockTabKey')}</span>
                  </label>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      {t('classes.classExams.uploadWizard.step3.maxViolations')}
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={50}
                      value={maxViolations}
                      onChange={(e) => setMaxViolations(Math.max(1, Math.min(50, Number(e.target.value) || 3)))}
                      className="w-full px-3 py-2 text-sm font-mono bg-white border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      {t('classes.classExams.uploadWizard.step3.violationAction')}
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

              {/* Target Audience Selector */}
              <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
                <h4 className="font-display text-sm font-bold text-slate-900 flex items-center gap-2">
                  <Users className="w-4 h-4 text-blue-700" />
                  <span>{t('classes.classExams.uploadWizard.step3.targetHeading')}</span>
                </h4>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <label
                    className={`p-3 rounded-lg border cursor-pointer flex items-center gap-2.5 text-xs sm:text-sm ${
                      targetMode === 'all'
                        ? 'bg-blue-50 border-blue-300 text-blue-900 font-semibold'
                        : 'bg-slate-50/70 border-slate-200 text-slate-700'
                    }`}
                  >
                    <input
                      type="radio"
                      name="wizard_target_mode"
                      checked={targetMode === 'all'}
                      onChange={() => setTargetMode('all')}
                      className="h-4 w-4 accent-blue-700 shrink-0"
                    />
                    <span>{t('classes.classExams.uploadWizard.step3.targetAll', { count: students.length })}</span>
                  </label>
                  <label
                    className={`p-3 rounded-lg border cursor-pointer flex items-center gap-2.5 text-xs sm:text-sm ${
                      targetMode === 'selected'
                        ? 'bg-blue-50 border-blue-300 text-blue-900 font-semibold'
                        : 'bg-slate-50/70 border-slate-200 text-slate-700'
                    }`}
                  >
                    <input
                      type="radio"
                      name="wizard_target_mode"
                      checked={targetMode === 'selected'}
                      onChange={() => setTargetMode('selected')}
                      className="h-4 w-4 accent-blue-700 shrink-0"
                    />
                    <span>{t('classes.classExams.uploadWizard.step3.targetSelected')}</span>
                  </label>
                </div>

                {targetMode === 'selected' && (
                  <div className="border border-slate-200 rounded-xl p-3 bg-slate-50/60 space-y-2.5">
                    {students.length === 0 ? (
                      <p className="text-xs text-slate-500">
                        {t('classes.classExams.uploadWizard.step3.noStudentsAvailable')}
                      </p>
                    ) : (
                      <>
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="relative flex-1 min-w-[180px]">
                            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                            <input
                              type="text"
                              value={studentSearch}
                              onChange={(e) => setStudentSearch(e.target.value)}
                              placeholder={t('classes.classExams.uploadWizard.step3.searchStudentsPlaceholder')}
                              className="w-full pl-8 pr-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
                            />
                          </div>
                          <div className="flex items-center gap-2 text-xs">
                            <span className="font-mono text-slate-600 tabular-nums">
                              {t('classes.classExams.uploadWizard.step3.selectedStudentsSummary', {
                                count: selectedStudentIds.length,
                                total: students.length,
                              })}
                            </span>
                            <button
                              type="button"
                              onClick={() => setSelectedStudentIds(students.map((s) => s.id))}
                              className="text-blue-700 hover:underline font-medium"
                            >
                              {t('classes.classExams.uploadWizard.step3.selectAllStudents')}
                            </button>
                            <button
                              type="button"
                              onClick={() => setSelectedStudentIds([])}
                              className="text-slate-500 hover:underline"
                            >
                              {t('classes.classExams.uploadWizard.step3.clearStudents')}
                            </button>
                          </div>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-44 overflow-y-auto">
                          {filteredStudents.map((st) => {
                            const checked = selectedStudentIds.includes(st.id);
                            return (
                              <label
                                key={st.id}
                                className={`px-2.5 py-2 rounded-lg border flex items-center gap-2 cursor-pointer text-xs ${
                                  checked
                                    ? 'bg-blue-50 border-blue-300 text-blue-950 font-medium'
                                    : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                                }`}
                              >
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={(e) =>
                                    setSelectedStudentIds((prev) =>
                                      e.target.checked
                                        ? Array.from(new Set([...prev, st.id]))
                                        : prev.filter((id) => id !== st.id)
                                    )
                                  }
                                  className="h-3.5 w-3.5 rounded border-slate-300 text-blue-700 shrink-0"
                                />
                                <span className="truncate flex-1">{st.full_name}</span>
                                <span className="font-mono text-[11px] text-slate-500 shrink-0">
                                  @{st.username}
                                </span>
                              </label>
                            );
                          })}
                        </div>
                      </>
                    )}
                  </div>
                )}
              </div>
            </form>
          )}
        </div>

        {/* Sticky Wizard Footer */}
        <div className="px-6 py-3.5 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-3 shrink-0 rounded-b-xl">
          <div className="text-xs text-slate-600">
            {step === 3 &&
              activeDraft &&
              t('classes.classExams.uploadWizard.step3.summaryStrip', {
                questions: activeDraft.items.length,
                minutes: durationMin,
                target:
                  targetMode === 'all'
                    ? t('classes.classExams.uploadWizard.step3.targetSummaryAll')
                    : t('classes.classExams.uploadWizard.step3.targetSummarySelected', {
                        count: selectedStudentIds.length,
                      }),
              })}
          </div>

          <div className="flex flex-wrap items-center gap-2 ml-auto">
            {step === 1 && (
              <>
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 text-sm font-medium border border-slate-300 rounded-lg text-slate-700 bg-white hover:bg-slate-50"
                >
                  {t('common.cancel')}
                </button>
                <button
                  type="button"
                  disabled={!canAdvanceFromStep1}
                  onClick={handleGoToStep2}
                  className="px-4 py-2 text-sm font-medium bg-blue-700 hover:bg-blue-800 text-white rounded-lg inline-flex items-center gap-2 disabled:opacity-50"
                >
                  <span>{t('classes.classExams.uploadWizard.step1.nextStepBtn')}</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </>
            )}

            {step === 2 && activeDraft && (
              <>
                <button
                  type="button"
                  onClick={() => setStep(1)}
                  className="px-4 py-2 text-sm font-medium border border-slate-300 rounded-lg text-slate-700 bg-white hover:bg-slate-50 inline-flex items-center gap-1.5"
                >
                  <ArrowLeft className="w-4 h-4" />
                  <span>{t('classes.classExams.uploadWizard.step2.backBtn')}</span>
                </button>
                <button
                  type="button"
                  disabled={!canAdvanceFromStep2}
                  onClick={handleGoToStep3}
                  className="px-4 py-2 text-sm font-medium bg-blue-700 hover:bg-blue-800 text-white rounded-lg inline-flex items-center gap-2 disabled:opacity-50"
                >
                  <span>
                    {activeBlockingCount > 0
                      ? t('classes.classExams.uploadWizard.step2.fixErrorsFirstBtn', {
                          count: activeBlockingCount,
                        })
                      : t('classes.classExams.uploadWizard.step2.nextStepBtn')}
                  </span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </>
            )}

            {step === 3 && activeDraft && (
              <>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => setStep(2)}
                  className="px-4 py-2 text-sm font-medium border border-slate-300 rounded-lg text-slate-700 bg-white hover:bg-slate-50 inline-flex items-center gap-1.5"
                >
                  <ArrowLeft className="w-4 h-4" />
                  <span>{t('classes.classExams.uploadWizard.step3.backBtn')}</span>
                </button>
                {readyDraftsCount > 1 && (
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={handleAssignAllReadyDrafts}
                    className="px-4 py-2 text-sm font-medium border border-emerald-600 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg inline-flex items-center gap-2 disabled:opacity-60"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    <span>
                      {submitting && batchProgress
                        ? t('classes.classExams.uploadWizard.step3.assigningAllBtn', {
                            current: batchProgress.current,
                            total: batchProgress.total,
                          })
                        : t('classes.classExams.uploadWizard.step3.assignAllBtn', {
                            count: readyDraftsCount,
                          })}
                    </span>
                  </button>
                )}
                <button
                  type="submit"
                  form="upload-assign-step3-form"
                  disabled={submitting || !canAdvanceFromStep2}
                  className="px-4 py-2 text-sm font-medium bg-blue-700 hover:bg-blue-800 text-white rounded-lg inline-flex items-center gap-2 disabled:opacity-60"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>
                    {submitting && !batchProgress
                      ? t('classes.classExams.uploadWizard.step3.assigningBtn')
                      : t('classes.classExams.uploadWizard.step3.assignBtn')}
                  </span>
                </button>
              </>
            )}
          </div>
        </div>
      </div>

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
            removeAllBlocking(confirmRemoveTarget.draftId);
          } else {
            removeItemAt(confirmRemoveTarget.draftId, confirmRemoveTarget.idx);
          }
          setConfirmRemoveTarget(null);
        }}
      />
    </div>
  );
};
