import {
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  Database,
  Download,
  FileSpreadsheet,
  KeyRound,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  SlidersHorizontal,
  Trash2,
  Upload,
  UserCheck,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from '../i18n/index.tsx';
import { apiFetch, apiUpload, downloadWithAuth } from '../lib/api.ts';
import type {
  AutoBackupConfig,
  BackupFileInfo,
  BackupManagementResponse,
  PasswordResetRequest,
  ProctoringPenaltyConfig,
  RestoreSqliteResponse,
  Subject,
  User,
  UserRole,
  UserStatus,
  ViolationEventType,
  ViolationWeights,
} from '../types.ts';
import { ConfirmDeleteDialog } from './ConfirmDeleteDialog.tsx';

interface AdminPortalProps {
  activeTab: 'users' | 'subjects' | 'backup' | 'settings';
  currentUserId: number;
  onUsersChanged?: () => void;
}

const VIOLATION_WEIGHT_KEYS: ViolationEventType[] = [
  'fullscreen_exit',
  'tab_switch',
  'window_blur',
  'copy_attempt',
  'paste_attempt',
  'context_menu',
];

const DEFAULT_WEIGHTS_INPUT: Record<ViolationEventType, string> = {
  fullscreen_exit: '1',
  tab_switch: '1',
  window_blur: '1',
  copy_attempt: '1',
  paste_attempt: '1',
  context_menu: '1',
};

function formatByteSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 1024) return `${Math.max(0, Math.round(bytes || 0))} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export const AdminPortal: React.FC<AdminPortalProps> = ({ activeTab, currentUserId, onUsersChanged }) => {
  const { t, formatDate, formatDateTime, translateError } = useTranslation();

  const ROLE_LABELS: Record<UserRole, string> = {
    admin: t('common.roles.admin'),
    teacher: t('common.roles.teacher'),
    student: t('common.roles.student'),
  };

  const STATUS_LABELS: Record<UserStatus, string> = {
    active: t('admin.users.statusActive'),
    pending: t('admin.users.statusPending'),
    rejected: t('admin.users.statusRejected'),
  };

  const [users, setUsers] = useState<User[]>([]);
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [resetRequests, setResetRequests] = useState<PasswordResetRequest[]>([]);
  const [issuedResetInfo, setIssuedResetInfo] = useState<{
    username: string;
    full_name: string;
    code: string;
    expiresInMinutes: number;
  } | null>(null);
  const [copiedResetCode, setCopiedResetCode] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // Create user form
  const [newUsername, setNewUsername] = useState('');
  const [newFullName, setNewFullName] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newRole, setNewRole] = useState<UserRole>('teacher');

  // Bulk CSV user import modal
  const [showBulkCsv, setShowBulkCsv] = useState(false);
  const [bulkCsvText, setBulkCsvText] = useState(
    'username,full_name,password,role\n' +
      'gv.huong,Nguyễn Thị Hương,MatKhau123,teacher\n' +
      'hs.minh01,Trần Văn Minh,MatKhau123,student'
  );

  // User search, filters & pagination
  const [userSearch, setUserSearch] = useState('');
  const [userRoleFilter, setUserRoleFilter] = useState<'all' | UserRole>('all');
  const [userStatusFilter, setUserStatusFilter] = useState<'all' | UserStatus>('all');
  const [userPage, setUserPage] = useState(1);
  const [userPageSize, setUserPageSize] = useState(10);

  // Edit user modal
  const [editingUser, setEditingUser] = useState<User | null>(null);
  const [editFullName, setEditFullName] = useState('');
  const [editEmail, setEditEmail] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [editUnit, setEditUnit] = useState('');
  const [editRole, setEditRole] = useState<UserRole>('student');
  const [editStatus, setEditStatus] = useState<UserStatus>('active');
  const [editNewPassword, setEditNewPassword] = useState('');
  const [savingUserEdit, setSavingUserEdit] = useState(false);

  // Delete user confirmation modal
  const [deleteUserTarget, setDeleteUserTarget] = useState<User | null>(null);
  const [dismissResetTarget, setDismissResetTarget] = useState<PasswordResetRequest | null>(null);
  const [rejectOrLockUserTarget, setRejectOrLockUserTarget] = useState<{
    user: User;
    mode: 'reject' | 'lock';
  } | null>(null);

  // Create subject form
  const [subjName, setSubjName] = useState('');
  const [subjDesc, setSubjDesc] = useState('');

  // Edit subject modal
  const [editingSubject, setEditingSubject] = useState<Subject | null>(null);
  const [editSubjName, setEditSubjName] = useState('');
  const [editSubjDesc, setEditSubjDesc] = useState('');
  const [savingSubject, setSavingSubject] = useState(false);

  // Assign teachers to subject modal
  const [assignSubject, setAssignSubject] = useState<Subject | null>(null);
  const [selectedTeacherIds, setSelectedTeacherIds] = useState<number[]>([]);
  const [teacherSearch, setTeacherSearch] = useState('');
  const [savingTeachers, setSavingTeachers] = useState(false);

  // Delete subject confirmation modal
  const [deleteSubjectTarget, setDeleteSubjectTarget] = useState<Subject | null>(null);

  // Backup & restore state
  const [backupConfig, setBackupConfig] = useState<AutoBackupConfig>({
    enabled: false,
    intervalHours: 24,
    keepCount: 7,
    lastRunAt: null,
    nextRunAt: null,
  });
  const [backupFiles, setBackupFiles] = useState<BackupFileInfo[]>([]);
  const [autoEnabled, setAutoEnabled] = useState(false);
  const [autoIntervalHours, setAutoIntervalHours] = useState('24');
  const [autoKeepCount, setAutoKeepCount] = useState('7');
  const [savingAutoBackup, setSavingAutoBackup] = useState(false);
  const [runningBackupNow, setRunningBackupNow] = useState(false);
  const [downloadingSqlite, setDownloadingSqlite] = useState(false);
  const [selectedSqliteFile, setSelectedSqliteFile] = useState<File | null>(null);
  const sqliteFileInputRef = useRef<HTMLInputElement | null>(null);
  const [sqliteRestoreModal, setSqliteRestoreModal] = useState<
    | { mode: 'upload'; file: File }
    | { mode: 'saved'; filename: string }
    | null
  >(null);
  const [deleteBackupTarget, setDeleteBackupTarget] = useState<string | null>(null);

  // System proctoring penalty settings
  const [freeWarningsInput, setFreeWarningsInput] = useState('3');
  const [penaltyPerViolationInput, setPenaltyPerViolationInput] = useState('1');
  const [violationWeightsInput, setViolationWeightsInput] = useState<Record<ViolationEventType, string>>({
    ...DEFAULT_WEIGHTS_INPUT,
  });
  const [autoSubmitEnabled, setAutoSubmitEnabled] = useState(false);
  const [autoSubmitThresholdInput, setAutoSubmitThresholdInput] = useState('5');
  const [savingSettings, setSavingSettings] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [uRes, sRes, rRes, cfgRes, bRes] = await Promise.all([
        apiFetch<{ users: User[] }>('/api/admin/users'),
        apiFetch<{ subjects: Subject[] }>('/api/subjects'),
        apiFetch<{ requests: PasswordResetRequest[] }>('/api/admin/password-reset-requests'),
        apiFetch<ProctoringPenaltyConfig>('/api/admin/settings'),
        apiFetch<BackupManagementResponse>('/api/admin/backups').catch(() => null),
      ]);
      setUsers(uRes.users);
      setSubjects(sRes.subjects);
      setResetRequests(rRes.requests || []);
      if (typeof cfgRes?.freeWarnings === 'number') {
        setFreeWarningsInput(String(cfgRes.freeWarnings));
      }
      if (typeof cfgRes?.penaltyPerViolation === 'number') {
        setPenaltyPerViolationInput(String(cfgRes.penaltyPerViolation));
      }
      if (cfgRes?.violationWeights) {
        const nextWeights: Record<ViolationEventType, string> = { ...DEFAULT_WEIGHTS_INPUT };
        for (const k of VIOLATION_WEIGHT_KEYS) {
          const val = cfgRes.violationWeights[k];
          if (typeof val === 'number' && Number.isFinite(val)) {
            nextWeights[k] = String(val);
          }
        }
        setViolationWeightsInput(nextWeights);
      }
      setAutoSubmitEnabled(Boolean(cfgRes?.autoSubmitEnabled));
      if (typeof cfgRes?.autoSubmitThreshold === 'number') {
        setAutoSubmitThresholdInput(String(cfgRes.autoSubmitThreshold));
      }
      if (bRes) {
        setBackupConfig(bRes.config);
        setBackupFiles(bRes.files || []);
        setAutoEnabled(Boolean(bRes.config.enabled));
        setAutoIntervalHours(String(bRes.config.intervalHours ?? 24));
        setAutoKeepCount(String(bRes.config.keepCount ?? 7));
      }
    } catch (err) {
      setError(translateError(err, 'admin.loadError'));
    } finally {
      setLoading(false);
    }
  }, [translateError]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  // Reset user pagination when filters/search change
  useEffect(() => {
    setUserPage(1);
  }, [userSearch, userRoleFilter, userStatusFilter, userPageSize]);

  const filteredUsers = useMemo(() => {
    const q = userSearch.trim().toLowerCase();
    return users.filter((u) => {
      const st: UserStatus = u.status || 'active';
      if (userRoleFilter !== 'all' && u.role !== userRoleFilter) return false;
      if (userStatusFilter !== 'all' && st !== userStatusFilter) return false;
      if (q) {
        const haystack = [
          String(u.id),
          u.username || '',
          u.full_name || '',
          u.email || '',
          u.phone || '',
          u.unit || '',
        ]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }, [users, userSearch, userRoleFilter, userStatusFilter]);

  const userTotalPages = Math.max(1, Math.ceil(filteredUsers.length / userPageSize));
  const safeUserPage = Math.min(userPage, userTotalPages);
  const paginatedUsers = useMemo(() => {
    const start = (safeUserPage - 1) * userPageSize;
    return filteredUsers.slice(start, start + userPageSize);
  }, [filteredUsers, safeUserPage, userPageSize]);

  const teacherUsers = useMemo(
    () => users.filter((u) => u.role === 'teacher' && (u.status || 'active') === 'active'),
    [users]
  );

  const filteredTeachersForAssign = useMemo(() => {
    const q = teacherSearch.trim().toLowerCase();
    if (!q) return teacherUsers;
    return teacherUsers.filter(
      (u) =>
        u.full_name.toLowerCase().includes(q) ||
        u.username.toLowerCase().includes(q) ||
        (u.unit || '').toLowerCase().includes(q)
    );
  }, [teacherUsers, teacherSearch]);

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    try {
      await apiFetch('/api/admin/users', {
        method: 'POST',
        body: JSON.stringify({
          username: newUsername,
          full_name: newFullName,
          password: newPassword,
          role: newRole,
        }),
      });
      setNewUsername('');
      setNewFullName('');
      setNewPassword('');
      setNotice(t('admin.users.notices.created', { role: ROLE_LABELS[newRole] }));
      loadData();
      onUsersChanged?.();
    } catch (err) {
      setError(translateError(err, 'admin.users.errors.createFailed'));
    }
  };

  const handleBulkCsvUsers = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    try {
      const res = await apiFetch<{ createdCount: number; errors: string[] }>('/api/admin/users/bulk-csv', {
        method: 'POST',
        body: JSON.stringify({ csv: bulkCsvText }),
      });
      setShowBulkCsv(false);
      setNotice(
        res.errors.length > 0
          ? t('admin.users.notices.bulkCreatedWithSkipped', {
              count: res.createdCount,
              skipped: res.errors.length,
            })
          : t('admin.users.notices.bulkCreated', { count: res.createdCount })
      );
      loadData();
      onUsersChanged?.();
    } catch (err) {
      setError(translateError(err, 'admin.users.errors.bulkFailed'));
    }
  };

  const handleChangeRole = async (userId: number, role: UserRole) => {
    setError('');
    try {
      await apiFetch(`/api/admin/users/${userId}`, {
        method: 'PATCH',
        body: JSON.stringify({ role }),
      });
      loadData();
      onUsersChanged?.();
    } catch (err) {
      setError(translateError(err, 'admin.users.errors.roleUpdateFailed'));
    }
  };

  const handleUpdateStatus = async (userId: number, status: UserStatus, rethrow = false) => {
    setError('');
    setNotice('');
    try {
      await apiFetch(`/api/admin/users/${userId}`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      setNotice(
        status === 'active'
          ? t('admin.users.notices.activated')
          : status === 'rejected'
            ? t('admin.users.notices.locked')
            : t('admin.users.notices.pending')
      );
      loadData();
      onUsersChanged?.();
    } catch (err) {
      const msg = translateError(err, 'admin.users.errors.statusUpdateFailed');
      setError(msg);
      if (rethrow) throw new Error(msg);
    }
  };

  const openEditUserModal = (u: User) => {
    setEditingUser(u);
    setEditFullName(u.full_name || '');
    setEditEmail(u.email || '');
    setEditPhone(u.phone || '');
    setEditUnit(u.unit || '');
    setEditRole(u.role);
    setEditStatus(u.status || 'active');
    setEditNewPassword('');
    setError('');
  };

  const handleSaveEditUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingUser) return;
    setSavingUserEdit(true);
    setError('');
    setNotice('');
    try {
      const payload: Record<string, string> = {
        full_name: editFullName.trim(),
        email: editEmail.trim(),
        phone: editPhone.trim(),
        unit: editUnit.trim(),
      };
      if (editingUser.id !== currentUserId) {
        payload.role = editRole;
        payload.status = editStatus;
      }
      if (editNewPassword.trim()) {
        payload.password = editNewPassword.trim();
      }
      await apiFetch(`/api/admin/users/${editingUser.id}`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });
      const updatedName = editFullName.trim() || editingUser.full_name;
      setEditingUser(null);
      setNotice(t('admin.users.notices.updated', { name: updatedName }));
      loadData();
      onUsersChanged?.();
    } catch (err) {
      setError(translateError(err, 'admin.users.errors.updateFailed'));
    } finally {
      setSavingUserEdit(false);
    }
  };

  const handleConfirmDeleteUser = async () => {
    if (!deleteUserTarget) return;
    setError('');
    setNotice('');
    try {
      await apiFetch(`/api/admin/users/${deleteUserTarget.id}`, { method: 'DELETE' });
      const deletedName = deleteUserTarget.full_name;
      setDeleteUserTarget(null);
      setNotice(t('admin.users.notices.deleted', { name: deletedName }));
      loadData();
      onUsersChanged?.();
    } catch (err) {
      const msg = translateError(err, 'admin.users.errors.deleteFailed');
      setError(msg);
      throw new Error(msg);
    }
  };

  const handleIssueResetCode = async (userId: number) => {
    setError('');
    setNotice('');
    try {
      const res = await apiFetch<{
        code: string;
        username: string;
        full_name: string;
        expiresInMinutes: number;
      }>(`/api/admin/users/${userId}/issue-reset-code`, { method: 'POST' });
      setIssuedResetInfo(res);
      setCopiedResetCode(false);
      loadData();
    } catch (err) {
      setError(translateError(err, 'admin.users.errors.issueResetFailed'));
    }
  };

  const handleDismissResetRequest = async (reqId: number) => {
    setError('');
    try {
      await apiFetch(`/api/admin/password-reset-requests/${reqId}`, { method: 'DELETE' });
      setDismissResetTarget(null);
      loadData();
    } catch (err) {
      const msg = translateError(err, 'admin.users.errors.dismissFailed');
      setError(msg);
      throw new Error(msg);
    }
  };

  const handleCreateSubject = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    try {
      await apiFetch('/api/subjects', {
        method: 'POST',
        body: JSON.stringify({ name: subjName, description: subjDesc }),
      });
      setSubjName('');
      setSubjDesc('');
      setNotice(t('admin.subjects.notices.created'));
      loadData();
    } catch (err) {
      setError(translateError(err, 'admin.subjects.errors.createFailed'));
    }
  };

  const openEditSubjectModal = (s: Subject) => {
    setEditingSubject(s);
    setEditSubjName(s.name);
    setEditSubjDesc(s.description || '');
    setError('');
  };

  const handleSaveEditSubject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingSubject) return;
    setSavingSubject(true);
    setError('');
    setNotice('');
    try {
      await apiFetch(`/api/subjects/${editingSubject.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          name: editSubjName.trim(),
          description: editSubjDesc.trim(),
        }),
      });
      const updatedName = editSubjName.trim() || editingSubject.name;
      setEditingSubject(null);
      setNotice(t('admin.subjects.notices.updated', { name: updatedName }));
      loadData();
    } catch (err) {
      setError(translateError(err, 'admin.subjects.errors.updateFailed'));
    } finally {
      setSavingSubject(false);
    }
  };

  const openAssignTeachersModal = (s: Subject) => {
    setAssignSubject(s);
    setSelectedTeacherIds((s.assigned_teachers || []).map((tc) => tc.id));
    setTeacherSearch('');
    setError('');
  };

  const toggleTeacherAssignment = (teacherId: number) => {
    setSelectedTeacherIds((prev) =>
      prev.includes(teacherId) ? prev.filter((id) => id !== teacherId) : [...prev, teacherId]
    );
  };

  const handleSaveAssignedTeachers = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!assignSubject) return;
    setSavingTeachers(true);
    setError('');
    setNotice('');
    try {
      await apiFetch(`/api/subjects/${assignSubject.id}/teachers`, {
        method: 'PUT',
        body: JSON.stringify({ teacherIds: selectedTeacherIds }),
      });
      const subjLabel = assignSubject.name;
      setAssignSubject(null);
      setNotice(t('admin.subjects.notices.teachersAssigned', { name: subjLabel }));
      loadData();
    } catch (err) {
      setError(translateError(err, 'admin.subjects.errors.assignTeachersFailed'));
    } finally {
      setSavingTeachers(false);
    }
  };

  const handleConfirmDeleteSubject = async () => {
    if (!deleteSubjectTarget) return;
    setError('');
    setNotice('');
    try {
      await apiFetch(`/api/subjects/${deleteSubjectTarget.id}`, { method: 'DELETE' });
      const deletedName = deleteSubjectTarget.name;
      setDeleteSubjectTarget(null);
      setNotice(t('admin.subjects.notices.deleted', { name: deletedName }));
      loadData();
    } catch (err) {
      const msg = translateError(err, 'admin.subjects.errors.deleteFailed');
      setError(msg);
      throw new Error(msg);
    }
  };

  const handleDownloadSqlite = async () => {
    setDownloadingSqlite(true);
    setError('');
    try {
      const dateStr = new Date().toISOString().slice(0, 10);
      await downloadWithAuth('/api/admin/backup/sqlite', `ntpexion-backup-${dateStr}.db`);
    } catch (err) {
      setError(translateError(err, 'admin.loadError'));
    } finally {
      setDownloadingSqlite(false);
    }
  };

  const handleSqliteFilePicked = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] || null;
    if (!file) {
      setSelectedSqliteFile(null);
      return;
    }
    const lower = file.name.toLowerCase();
    if (!lower.endsWith('.db') && !lower.endsWith('.sqlite') && !lower.endsWith('.sqlite3')) {
      setError(t('admin.backup.invalidSqliteFile'));
      setSelectedSqliteFile(null);
      if (sqliteFileInputRef.current) sqliteFileInputRef.current.value = '';
      return;
    }
    setError('');
    setSelectedSqliteFile(file);
  };

  const handleConfirmSqliteRestore = async () => {
    if (!sqliteRestoreModal) return;
    setError('');
    setNotice('');
    try {
      let res: RestoreSqliteResponse;
      if (sqliteRestoreModal.mode === 'upload') {
        const formData = new FormData();
        formData.append('file', sqliteRestoreModal.file);
        res = await apiUpload<RestoreSqliteResponse>('/api/admin/backup/restore-sqlite', formData);
        setSelectedSqliteFile(null);
        if (sqliteFileInputRef.current) sqliteFileInputRef.current.value = '';
      } else {
        res = await apiFetch<RestoreSqliteResponse>(
          `/api/admin/backup/restore-file/${encodeURIComponent(sqliteRestoreModal.filename)}`,
          { method: 'POST' }
        );
      }
      setSqliteRestoreModal(null);
      setNotice(
        t('admin.backup.restoreSuccessNotice', {
          users: res.stats.users,
          questions: res.stats.questions,
          exams: res.stats.exams,
          preRestore: res.preRestoreFilename,
        })
      );
      await loadData();
      onUsersChanged?.();
    } catch (err) {
      const msg = translateError(err, 'admin.loadError');
      setError(msg);
      throw new Error(msg);
    }
  };

  const handleSaveAutoBackup = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingAutoBackup(true);
    setError('');
    setNotice('');
    try {
      const intervalHours = Math.max(1, Math.min(168, Math.floor(Number(autoIntervalHours) || 24)));
      const keepCount = Math.max(1, Math.min(50, Math.floor(Number(autoKeepCount) || 7)));
      const res = await apiFetch<BackupManagementResponse & { ok: boolean }>('/api/admin/backups/config', {
        method: 'PUT',
        body: JSON.stringify({
          enabled: autoEnabled,
          intervalHours,
          keepCount,
        }),
      });
      setBackupConfig(res.config);
      setBackupFiles(res.files || []);
      setAutoEnabled(Boolean(res.config.enabled));
      setAutoIntervalHours(String(res.config.intervalHours));
      setAutoKeepCount(String(res.config.keepCount));
      setNotice(t('admin.backup.autoBackupSavedNotice'));
    } catch (err) {
      setError(translateError(err, 'admin.loadError'));
    } finally {
      setSavingAutoBackup(false);
    }
  };

  const handleRunBackupNow = async () => {
    setRunningBackupNow(true);
    setError('');
    setNotice('');
    try {
      const res = await apiFetch<{
        ok: boolean;
        file: BackupFileInfo;
        files: BackupFileInfo[];
        config: AutoBackupConfig;
      }>('/api/admin/backups/run-now', { method: 'POST' });
      setBackupFiles(res.files || []);
      setBackupConfig(res.config);
      setNotice(t('admin.backup.runNowNotice', { filename: res.file.filename }));
    } catch (err) {
      setError(translateError(err, 'admin.loadError'));
    } finally {
      setRunningBackupNow(false);
    }
  };

  const handleConfirmDeleteBackupFile = async () => {
    if (!deleteBackupTarget) return;
    setError('');
    setNotice('');
    try {
      const res = await apiFetch<{ ok: boolean; files: BackupFileInfo[] }>(
        `/api/admin/backups/files/${encodeURIComponent(deleteBackupTarget)}`,
        { method: 'DELETE' }
      );
      const removedName = deleteBackupTarget;
      setBackupFiles(res.files || []);
      setDeleteBackupTarget(null);
      setNotice(t('admin.backup.snapshotDeletedNotice', { filename: removedName }));
    } catch (err) {
      const msg = translateError(err, 'admin.loadError');
      setError(msg);
      throw new Error(msg);
    }
  };

  const handleSeedSample = async () => {
    setError('');
    setNotice('');
    try {
      const res = await apiFetch<{ subjectsCreated: number; questionsCreated: number; examsCreated: number }>(
        '/api/admin/seed-sample',
        { method: 'POST' }
      );
      if (res.subjectsCreated === 0) {
        setNotice(t('admin.backup.seedSkippedNotice'));
      } else {
        setNotice(
          t('admin.backup.seedSuccessNotice', {
            subjects: res.subjectsCreated,
            questions: res.questionsCreated,
            exams: res.examsCreated,
          })
        );
      }
      loadData();
    } catch (err) {
      setError(translateError(err, 'admin.backup.seedFailed'));
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingSettings(true);
    setError('');
    setNotice('');
    try {
      const parsedFree = Math.max(0, Math.min(50, Math.floor(Number(freeWarningsInput) || 0)));
      const parsedPenalty = Math.max(0, Math.min(10, Number(penaltyPerViolationInput) || 0));
      const parsedThreshold = Math.max(1, Math.min(100, Number(autoSubmitThresholdInput) || 5));

      const parsedWeights = {} as ViolationWeights;
      for (const key of VIOLATION_WEIGHT_KEYS) {
        const raw = Number(violationWeightsInput[key]);
        const clamped = Number.isFinite(raw) ? Math.max(0, Math.min(10, Math.round(raw * 100) / 100)) : 1;
        parsedWeights[key] = clamped;
      }

      const res = await apiFetch<ProctoringPenaltyConfig>('/api/admin/settings', {
        method: 'PUT',
        body: JSON.stringify({
          freeWarnings: parsedFree,
          penaltyPerViolation: parsedPenalty,
          violationWeights: parsedWeights,
          autoSubmitEnabled,
          autoSubmitThreshold: parsedThreshold,
        }),
      });
      setFreeWarningsInput(String(res.freeWarnings));
      setPenaltyPerViolationInput(String(res.penaltyPerViolation));
      if (res.violationWeights) {
        const updatedWeights: Record<ViolationEventType, string> = { ...DEFAULT_WEIGHTS_INPUT };
        for (const k of VIOLATION_WEIGHT_KEYS) {
          updatedWeights[k] = String(res.violationWeights[k] ?? 1);
        }
        setViolationWeightsInput(updatedWeights);
      }
      setAutoSubmitEnabled(Boolean(res.autoSubmitEnabled));
      if (typeof res.autoSubmitThreshold === 'number') {
        setAutoSubmitThresholdInput(String(res.autoSubmitThreshold));
      }
      setNotice(t('admin.settings.savedNotice'));
    } catch (err) {
      setError(translateError(err, 'admin.settings.saveError'));
    } finally {
      setSavingSettings(false);
    }
  };

  if (loading) {
    return (
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 text-sm text-slate-600 dark:text-slate-300">
        {t('admin.loading')}
      </div>
    );
  }

  const pendingUsers = users.filter((u) => u.status === 'pending');
  const hasUserFilters = Boolean(userSearch.trim()) || userRoleFilter !== 'all' || userStatusFilter !== 'all';

  return (
    <div className="space-y-6">
      {error && (
        <div className="p-3.5 rounded-xl bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-800 text-sm text-red-800 dark:text-red-300">
          {error}
        </div>
      )}
      {notice && (
        <div className="p-3.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 text-sm text-emerald-800 dark:text-emerald-300">
          {notice}
        </div>
      )}

      {activeTab === 'users' && (
        <div className="space-y-6">
          {/* Issued 1-time reset code banner */}
          {issuedResetInfo && (
            <div className="bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <p className="font-display text-base font-bold text-slate-900 dark:text-white">
                  {t('admin.users.issuedBannerTitle', {
                    fullName: issuedResetInfo.full_name,
                    username: issuedResetInfo.username,
                  })}
                </p>
                <p className="text-xs text-slate-600 dark:text-slate-300 mt-1">
                  {t('admin.users.issuedBannerPrefix')}{' '}
                  <strong>{t('admin.users.forgotPasswordLabel')}</strong>{' '}
                  {t('admin.users.issuedBannerExpiry', { minutes: issuedResetInfo.expiresInMinutes })}
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <span className="px-3.5 py-2 bg-white dark:bg-slate-900 border border-blue-200 dark:border-blue-700 rounded-lg font-mono text-base font-bold tracking-wider text-blue-700 dark:text-blue-300">
                  {issuedResetInfo.code}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard?.writeText(issuedResetInfo.code).catch(() => {});
                    setCopiedResetCode(true);
                  }}
                  className="px-3 py-2 text-xs font-semibold bg-blue-700 hover:bg-blue-800 text-white rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  {copiedResetCode ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedResetCode ? t('admin.users.copied') : t('admin.users.copyCode')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setIssuedResetInfo(null)}
                  className="p-2 text-slate-500 hover:text-slate-800 dark:hover:text-white rounded-lg"
                  aria-label={t('common.close')}
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}

          {/* Password Reset Requests Queue */}
          {resetRequests.length > 0 && (
            <div className="bg-blue-50/60 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-800 rounded-xl overflow-hidden">
              <div className="px-6 py-4 border-b border-blue-200 dark:border-blue-800 flex items-center gap-2">
                <KeyRound className="w-5 h-5 text-blue-700 dark:text-blue-400" />
                <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
                  {t('admin.users.resetRequestsTitle', { count: resetRequests.length })}
                </h2>
              </div>
              <div className="divide-y divide-blue-200/70 dark:divide-blue-900">
                {resetRequests.map((r) => (
                  <div key={r.id} className="px-6 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <p className="text-sm font-semibold text-slate-900 dark:text-white">
                        {r.full_name} <span className="font-mono text-xs text-slate-600 dark:text-slate-400">({r.username})</span>
                      </p>
                      <p className="text-xs text-slate-600 dark:text-slate-400">
                        {r.status === 'issued'
                          ? t('admin.users.roleAndStatusIssued', { role: ROLE_LABELS[r.role] })
                          : t('admin.users.roleAndStatusPending', { role: ROLE_LABELS[r.role] })}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleIssueResetCode(r.user_id)}
                        className="px-3 py-1.5 text-xs font-medium bg-blue-700 hover:bg-blue-800 text-white rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap"
                      >
                        <KeyRound className="w-3.5 h-3.5" />
                        <span>
                          {r.status === 'issued' ? t('admin.users.reissueResetCode') : t('admin.users.issueResetCode')}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setDismissResetTarget(r)}
                        className="px-2.5 py-1.5 text-xs font-medium bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:text-red-700 rounded-lg"
                      >
                        {t('admin.users.dismiss')}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Pending Teacher Approval Queue */}
          {pendingUsers.length > 0 && (
            <div className="bg-amber-50/70 dark:bg-amber-950/30 border border-amber-300 dark:border-amber-800 rounded-xl overflow-hidden">
              <div className="px-6 py-4 border-b border-amber-200 dark:border-amber-800 flex items-center justify-between gap-4">
                <div className="flex items-center gap-2">
                  <UserCheck className="w-5 h-5 text-amber-800 dark:text-amber-400" />
                  <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
                    {t('admin.users.pendingTeachersTitle', { count: pendingUsers.length })}
                  </h2>
                </div>
              </div>
              <div className="divide-y divide-amber-200 dark:divide-amber-900">
                {pendingUsers.map((u) => (
                  <div key={u.id} className="px-6 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <p className="text-sm font-semibold text-slate-900 dark:text-white">{u.full_name}</p>
                      <p className="text-xs text-slate-600 dark:text-slate-400">
                        {t('admin.users.usernamePrefix')}{' '}
                        <span className="font-mono text-slate-900 dark:text-slate-200">{u.username}</span> ·{' '}
                        {t('admin.users.registeredRolePrefix', { role: ROLE_LABELS[u.role] })}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleUpdateStatus(u.id, 'active')}
                        className="px-3 py-1.5 text-xs font-medium bg-emerald-700 hover:bg-emerald-800 text-white rounded-lg flex items-center gap-1.5 whitespace-nowrap"
                      >
                        <Check className="w-3.5 h-3.5" />
                        <span>{t('admin.users.approve')}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setRejectOrLockUserTarget({ user: u, mode: 'reject' })}
                        className="px-3 py-1.5 text-xs font-medium bg-white dark:bg-slate-900 border border-red-300 dark:border-red-800 text-red-700 dark:text-red-400 hover:bg-red-50 rounded-lg flex items-center gap-1.5 whitespace-nowrap"
                      >
                        <X className="w-3.5 h-3.5" />
                        <span>{t('admin.users.reject')}</span>
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Create Single User or Bulk CSV */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
              <div>
                <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white mb-1">
                  {t('admin.users.createSectionTitle')}
                </h2>
                <p className="text-sm text-slate-600 dark:text-slate-400">
                  {t('admin.users.createSectionSubtitle')}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowBulkCsv((v) => !v)}
                className="px-3.5 py-2 text-xs sm:text-sm font-medium border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200 rounded-lg flex items-center gap-2 whitespace-nowrap shrink-0"
              >
                <FileSpreadsheet className="w-4 h-4" />
                <span>{showBulkCsv ? t('admin.users.closeBulkCsv') : t('admin.users.openBulkCsv')}</span>
              </button>
            </div>

            <form onSubmit={handleCreateUser} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
              <input
                type="text"
                required
                value={newUsername}
                onChange={(e) => setNewUsername(e.target.value)}
                placeholder={t('admin.users.usernamePlaceholder')}
                className="px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:border-blue-600"
              />
              <input
                type="text"
                required
                value={newFullName}
                onChange={(e) => setNewFullName(e.target.value)}
                placeholder={t('admin.users.fullNamePlaceholder')}
                className="px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:border-blue-600"
              />
              <input
                type="password"
                required
                minLength={6}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder={t('admin.users.passwordPlaceholder')}
                className="px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:border-blue-600"
              />
              <select
                value={newRole}
                onChange={(e) => setNewRole(e.target.value as UserRole)}
                className="px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:border-blue-600"
              >
                <option value="teacher">{t('common.roles.teacher')}</option>
                <option value="student">{t('common.roles.studentFull')}</option>
                <option value="admin">{t('common.roles.admin')}</option>
              </select>
              <button
                type="submit"
                className="px-4 py-2 text-sm font-medium bg-blue-700 hover:bg-blue-800 text-white rounded-lg flex items-center justify-center gap-2 whitespace-nowrap"
              >
                <UserPlus className="w-4 h-4" />
                <span>{t('admin.users.createBtn')}</span>
              </button>
            </form>

            {showBulkCsv && (
              <form onSubmit={handleBulkCsvUsers} className="mt-5 pt-5 border-t border-slate-200 dark:border-slate-800 space-y-3">
                <p className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  {t('admin.users.bulkCsvPrefix')}{' '}
                  <code className="font-mono">username,full_name,password,role</code>{' '}
                  {t('admin.users.bulkCsvRoleNote')}{' '}
                  <code className="font-mono">teacher</code> {t('admin.users.bulkCsvOr')}{' '}
                  <code className="font-mono">student</code>):
                </p>
                <textarea
                  rows={5}
                  value={bulkCsvText}
                  onChange={(e) => setBulkCsvText(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
                />
                <div className="flex justify-end">
                  <button
                    type="submit"
                    className="px-4 py-2 text-sm font-medium bg-slate-900 hover:bg-slate-800 text-white rounded-lg whitespace-nowrap"
                  >
                    {t('admin.users.bulkCsvSubmit')}
                  </button>
                </div>
              </form>
            )}
          </div>

          {/* Users Directory with Search, Role/Status Filters & Pagination */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
                {t('admin.users.listTitle', { count: users.length })}
              </h3>
              <span className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                {t('admin.users.showingCount', { shown: filteredUsers.length, total: users.length })}
              </span>
            </div>

            {/* Filter & Search Toolbar */}
            <div className="px-6 py-3.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 flex flex-col md:flex-row md:items-center gap-3">
              <div className="relative flex-1 min-w-0">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={userSearch}
                  onChange={(e) => setUserSearch(e.target.value)}
                  placeholder={t('admin.users.searchPlaceholder')}
                  className="w-full pl-9 pr-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:border-blue-600"
                />
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={userRoleFilter}
                  onChange={(e) => setUserRoleFilter(e.target.value as 'all' | UserRole)}
                  className="px-3 py-2 text-xs sm:text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:border-blue-600"
                >
                  <option value="all">{t('admin.users.roleFilterAll')}</option>
                  <option value="admin">{t('common.roles.admin')}</option>
                  <option value="teacher">{t('common.roles.teacher')}</option>
                  <option value="student">{t('common.roles.student')}</option>
                </select>

                <select
                  value={userStatusFilter}
                  onChange={(e) => setUserStatusFilter(e.target.value as 'all' | UserStatus)}
                  className="px-3 py-2 text-xs sm:text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:border-blue-600"
                >
                  <option value="all">{t('admin.users.statusFilterAll')}</option>
                  <option value="active">{t('admin.users.statusActive')}</option>
                  <option value="pending">{t('admin.users.statusPending')}</option>
                  <option value="rejected">{t('admin.users.statusRejected')}</option>
                </select>

                {hasUserFilters && (
                  <button
                    type="button"
                    onClick={() => {
                      setUserSearch('');
                      setUserRoleFilter('all');
                      setUserStatusFilter('all');
                    }}
                    className="px-3 py-2 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg inline-flex items-center gap-1 whitespace-nowrap"
                  >
                    <X className="w-3.5 h-3.5" />
                    <span>{t('admin.users.clearFilters')}</span>
                  </button>
                )}
              </div>
            </div>

            {filteredUsers.length === 0 ? (
              <div className="p-10 text-center text-sm text-slate-500 dark:text-slate-400">
                {t('admin.users.noMatches')}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 text-xs font-semibold text-slate-600 dark:text-slate-300">
                      <th className="py-3 px-4">{t('admin.users.columns.id')}</th>
                      <th className="py-3 px-4">{t('admin.users.columns.username')}</th>
                      <th className="py-3 px-4">{t('admin.users.columns.fullName')}</th>
                      <th className="py-3 px-4">{t('admin.users.columns.contact')}</th>
                      <th className="py-3 px-4">{t('admin.users.columns.role')}</th>
                      <th className="py-3 px-4">{t('admin.users.columns.status')}</th>
                      <th className="py-3 px-4">{t('admin.users.columns.createdAt')}</th>
                      <th className="py-3 px-4 text-right">{t('admin.users.columns.actions')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                    {paginatedUsers.map((u) => {
                      const st: UserStatus = u.status || 'active';
                      return (
                        <tr key={u.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                          <td className="py-2.5 px-4 font-mono tabular-nums text-slate-500 dark:text-slate-400">
                            {u.id}
                          </td>
                          <td className="py-2.5 px-4 font-mono text-slate-900 dark:text-slate-100">{u.username}</td>
                          <td className="py-2.5 px-4 font-medium text-slate-900 dark:text-slate-100">{u.full_name}</td>
                          <td className="py-2.5 px-4 text-xs text-slate-600 dark:text-slate-400">
                            {u.email && <p className="truncate max-w-[180px]">{u.email}</p>}
                            {u.unit && <p className="text-[11px] text-slate-500 truncate max-w-[180px]">{u.unit}</p>}
                            {!u.email && !u.unit && (
                              <span className="text-slate-400">{t('common.notAvailableDash')}</span>
                            )}
                          </td>
                          <td className="py-2.5 px-4">
                            <select
                              disabled={u.id === currentUserId}
                              value={u.role}
                              onChange={(e) => handleChangeRole(u.id, e.target.value as UserRole)}
                              className="px-2.5 py-1 text-xs border border-slate-200 dark:border-slate-700 rounded-md bg-white dark:bg-slate-950 disabled:bg-slate-100 dark:disabled:bg-slate-800"
                            >
                              <option value="admin">{t('common.roles.admin')}</option>
                              <option value="teacher">{t('common.roles.teacher')}</option>
                              <option value="student">{t('common.roles.student')}</option>
                            </select>
                          </td>
                          <td className="py-2.5 px-4 text-xs font-medium whitespace-nowrap">
                            <span
                              className={
                                st === 'active'
                                  ? 'text-emerald-700 dark:text-emerald-400'
                                  : st === 'pending'
                                    ? 'text-amber-700 dark:text-amber-400'
                                    : 'text-red-700 dark:text-red-400'
                              }
                            >
                              {STATUS_LABELS[st]}
                            </span>
                          </td>
                          <td className="py-2.5 px-4 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums whitespace-nowrap">
                            {u.created_at ? formatDate(u.created_at) : t('common.notAvailableDash')}
                          </td>
                          <td className="py-2.5 px-4 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              {u.id !== currentUserId &&
                                (st !== 'active' ? (
                                  <button
                                    type="button"
                                    onClick={() => handleUpdateStatus(u.id, 'active')}
                                    className="text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:underline whitespace-nowrap mr-1"
                                  >
                                    {t('admin.users.activate')}
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => setRejectOrLockUserTarget({ user: u, mode: 'lock' })}
                                    className="text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-amber-800 hover:underline whitespace-nowrap mr-1"
                                  >
                                    {t('admin.users.lock')}
                                  </button>
                                ))}

                              <button
                                type="button"
                                onClick={() => openEditUserModal(u)}
                                className="p-1.5 text-slate-500 hover:text-blue-700 dark:hover:text-blue-400 rounded-md"
                                title={t('admin.users.editTooltip')}
                              >
                                <Pencil className="w-4 h-4" />
                              </button>

                              {u.id !== currentUserId ? (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => handleIssueResetCode(u.id)}
                                    className="p-1.5 text-slate-500 hover:text-blue-700 dark:hover:text-blue-400 rounded-md"
                                    title={t('admin.users.issueResetTooltip')}
                                  >
                                    <KeyRound className="w-4 h-4" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setDeleteUserTarget(u)}
                                    className="p-1.5 text-slate-500 hover:text-red-700 dark:hover:text-red-400 rounded-md"
                                    title={t('admin.users.deleteTooltip')}
                                  >
                                    <Trash2 className="w-4 h-4" />
                                  </button>
                                </>
                              ) : (
                                <span className="text-xs text-slate-400 pl-1">{t('admin.users.currentSession')}</span>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {/* Pagination Footer */}
            {filteredUsers.length > 0 && (
              <div className="px-6 py-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/50 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-slate-600 dark:text-slate-400">
                <div className="flex items-center gap-3">
                  <span className="font-mono tabular-nums">
                    {t('admin.users.pagination.showing', {
                      page: safeUserPage,
                      totalPages: userTotalPages,
                      total: filteredUsers.length,
                    })}
                  </span>
                  <select
                    value={userPageSize}
                    onChange={(e) => setUserPageSize(Number(e.target.value))}
                    className="px-2 py-1 bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md text-xs"
                  >
                    {[10, 20, 50].map((sz) => (
                      <option key={sz} value={sz}>
                        {t('admin.users.pagination.perPage', { count: sz })}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={safeUserPage <= 1}
                    onClick={() => setUserPage((p) => Math.max(1, p - 1))}
                    className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-200 hover:bg-slate-50 disabled:opacity-45 inline-flex items-center gap-1"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                    <span>{t('admin.users.pagination.prev')}</span>
                  </button>
                  <button
                    type="button"
                    disabled={safeUserPage >= userTotalPages}
                    onClick={() => setUserPage((p) => Math.min(userTotalPages, p + 1))}
                    className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-200 hover:bg-slate-50 disabled:opacity-45 inline-flex items-center gap-1"
                  >
                    <span>{t('admin.users.pagination.next')}</span>
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {activeTab === 'subjects' && (
        <div className="space-y-6">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6">
            <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white mb-4">
              {t('admin.subjects.addTitle')}
            </h2>
            <form onSubmit={handleCreateSubject} className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <input
                type="text"
                required
                value={subjName}
                onChange={(e) => setSubjName(e.target.value)}
                placeholder={t('admin.subjects.namePlaceholder')}
                className="px-3.5 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:border-blue-600"
              />
              <input
                type="text"
                value={subjDesc}
                onChange={(e) => setSubjDesc(e.target.value)}
                placeholder={t('admin.subjects.descPlaceholder')}
                className="px-3.5 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:border-blue-600"
              />
              <button
                type="submit"
                className="px-4 py-2 text-sm font-medium bg-blue-700 hover:bg-blue-800 text-white rounded-lg flex items-center justify-center gap-2 whitespace-nowrap"
              >
                <Plus className="w-4 h-4" />
                <span>{t('admin.subjects.addBtn')}</span>
              </button>
            </form>
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800">
              <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
                {t('admin.subjects.listTitle')}
              </h3>
            </div>
            <div className="divide-y divide-slate-200 dark:divide-slate-800">
              {subjects.map((s) => {
                const qCount = s.question_count || 0;
                const eCount = s.exam_count || 0;
                const deleteBlocked = qCount > 0 || eCount > 0;
                const assignedTeachers = s.assigned_teachers || [];
                return (
                  <div
                    key={s.id}
                    className="px-6 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                  >
                    <div className="min-w-0 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="text-sm font-semibold text-slate-900 dark:text-white">{s.name}</p>
                        {deleteBlocked && (
                          <span className="px-2 py-0.5 text-[11px] font-medium rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                            {t('admin.subjects.deleteBlockedHint')}
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        {s.description || t('admin.subjects.noDescription')} ·{' '}
                        <span className="font-mono tabular-nums">
                          {t('admin.subjects.questionCount', { count: qCount })}
                        </span>{' '}
                        ·{' '}
                        <span className="font-mono tabular-nums">
                          {t('admin.subjects.examCount', { count: eCount })}
                        </span>
                      </p>
                      <div className="flex flex-wrap items-center gap-1.5 pt-0.5 text-xs">
                        <span className="text-slate-500 dark:text-slate-400">
                          {t('admin.subjects.assignedTeachersLabel')}
                        </span>
                        {assignedTeachers.length === 0 ? (
                          <span className="text-slate-400 italic">{t('admin.subjects.noAssignedTeachers')}</span>
                        ) : (
                          assignedTeachers.map((tc) => (
                            <span
                              key={tc.id}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-blue-50 dark:bg-blue-950/60 border border-blue-200 dark:border-blue-800 text-blue-800 dark:text-blue-300 font-medium text-[11px]"
                            >
                              {tc.full_name}
                            </span>
                          ))
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => openAssignTeachersModal(s)}
                        className="px-3 py-1.5 text-xs font-medium border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap"
                        title={t('admin.subjects.assignTeachersTooltip')}
                      >
                        <Users className="w-3.5 h-3.5" />
                        <span>{t('admin.subjects.assignTeachersBtn')}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => openEditSubjectModal(s)}
                        className="p-2 text-slate-500 hover:text-blue-700 dark:hover:text-blue-400 rounded-lg"
                        title={t('admin.subjects.editTooltip')}
                      >
                        <Pencil className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        disabled={deleteBlocked}
                        onClick={() => setDeleteSubjectTarget(s)}
                        className="p-2 text-slate-500 hover:text-red-700 dark:hover:text-red-400 rounded-lg disabled:opacity-35 disabled:cursor-not-allowed disabled:hover:text-slate-500"
                        title={
                          deleteBlocked
                            ? t('admin.subjects.deleteBlockedTooltip', { questions: qCount, exams: eCount })
                            : t('admin.subjects.deleteTooltip')
                        }
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {activeTab === 'backup' && (
        <div className="space-y-6">
          {/* Section 1: Live SQLite (.db) Download & Upload Restore */}
          <div className="space-y-3">
            <h2 className="font-display text-base font-bold text-[#1E3A5F] dark:text-white">
              {t('admin.backup.sqliteSectionTitle')}
            </h2>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 flex flex-col justify-between">
                <div>
                  <Database className="w-6 h-6 text-blue-700 dark:text-blue-400 mb-3" />
                  <h3 className="font-display text-base font-bold text-slate-900 dark:text-white mb-2">
                    {t('admin.backup.sqliteDownloadTitle')}
                  </h3>
                  <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed mb-5">
                    {t('admin.backup.sqliteDownloadDesc')}
                  </p>
                </div>
                <div>
                  <button
                    type="button"
                    disabled={downloadingSqlite}
                    onClick={handleDownloadSqlite}
                    className="px-4 py-2 text-sm font-medium bg-blue-700 hover:bg-blue-800 text-white rounded-lg inline-flex items-center gap-2 whitespace-nowrap disabled:opacity-60"
                  >
                    <Download className="w-4 h-4" />
                    <span>
                      {downloadingSqlite ? t('admin.backup.downloadingSqlite') : t('admin.backup.sqliteDownloadButton')}
                    </span>
                  </button>
                </div>
              </div>

              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 flex flex-col justify-between">
                <div>
                  <Upload className="w-6 h-6 text-amber-700 dark:text-amber-400 mb-3" />
                  <h3 className="font-display text-base font-bold text-slate-900 dark:text-white mb-2">
                    {t('admin.backup.sqliteRestoreTitle')}
                  </h3>
                  <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed mb-4">
                    {t('admin.backup.sqliteRestoreDesc')}
                  </p>
                </div>

                <div className="space-y-3">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <input
                      ref={sqliteFileInputRef}
                      type="file"
                      accept=".db,.sqlite,.sqlite3"
                      onChange={handleSqliteFilePicked}
                      className="hidden"
                      id="admin-sqlite-restore-input"
                    />
                    <label
                      htmlFor="admin-sqlite-restore-input"
                      className="px-3.5 py-2 text-xs sm:text-sm font-medium border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200 rounded-lg cursor-pointer inline-flex items-center gap-2 whitespace-nowrap"
                    >
                      <Upload className="w-4 h-4" />
                      <span>{t('admin.backup.sqliteRestorePick')}</span>
                    </label>

                    <button
                      type="button"
                      disabled={!selectedSqliteFile}
                      onClick={() => {
                        if (selectedSqliteFile) {
                          setSqliteRestoreModal({ mode: 'upload', file: selectedSqliteFile });
                        }
                      }}
                      className="px-4 py-2 text-xs sm:text-sm font-medium bg-amber-600 hover:bg-amber-700 text-white rounded-lg inline-flex items-center gap-2 whitespace-nowrap disabled:opacity-45"
                    >
                      <RotateCcw className="w-4 h-4" />
                      <span>{t('admin.backup.sqliteRestoreButton')}</span>
                    </button>
                  </div>

                  {selectedSqliteFile && (
                    <p className="text-xs font-mono text-slate-600 dark:text-slate-300">
                      {t('admin.backup.sqliteRestoreSelected', {
                        name: selectedSqliteFile.name,
                        size: formatByteSize(selectedSqliteFile.size),
                      })}
                    </p>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* Section 2: Scheduled Auto-Backup + Server Snapshots */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="p-6 border-b border-slate-200 dark:border-slate-800 space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-start gap-3">
                  <div className="w-10 h-10 rounded-xl bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-400 flex items-center justify-center shrink-0">
                    <Clock className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
                      {t('admin.backup.autoBackupTitle')}
                    </h3>
                    <p className="text-sm text-slate-600 dark:text-slate-400 mt-0.5">
                      {t('admin.backup.autoBackupDesc')}
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  disabled={runningBackupNow}
                  onClick={handleRunBackupNow}
                  className="px-4 py-2 text-xs sm:text-sm font-medium border border-blue-300 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/50 hover:bg-blue-100 text-blue-800 dark:text-blue-300 rounded-lg inline-flex items-center gap-2 whitespace-nowrap shrink-0 disabled:opacity-60"
                >
                  <RefreshCw className={`w-4 h-4 ${runningBackupNow ? 'animate-spin' : ''}`} />
                  <span>{runningBackupNow ? t('admin.backup.runningNow') : t('admin.backup.runNowBtn')}</span>
                </button>
              </div>

              <form onSubmit={handleSaveAutoBackup} className="grid grid-cols-1 md:grid-cols-4 gap-4 items-end">
                <label className="flex items-center gap-2.5 p-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 cursor-pointer md:col-span-2">
                  <input
                    type="checkbox"
                    checked={autoEnabled}
                    onChange={(e) => setAutoEnabled(e.target.checked)}
                    className="w-4 h-4 rounded border-slate-300 text-blue-700 focus:ring-blue-600"
                  />
                  <span className="text-sm font-medium text-slate-800 dark:text-slate-200">
                    {t('admin.backup.autoBackupEnabledLabel')}
                  </span>
                </label>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    {t('admin.backup.autoBackupIntervalLabel')}
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={168}
                    step={1}
                    required
                    value={autoIntervalHours}
                    onChange={(e) => setAutoIntervalHours(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:border-blue-600"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    {t('admin.backup.autoBackupKeepCountLabel')}
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={50}
                    step={1}
                    required
                    value={autoKeepCount}
                    onChange={(e) => setAutoKeepCount(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:border-blue-600"
                  />
                </div>

                <div className="md:col-span-3 flex flex-wrap items-center gap-x-5 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
                  <span>
                    {t('admin.backup.autoBackupLastRun', {
                      time: backupConfig.lastRunAt ? formatDateTime(backupConfig.lastRunAt) : t('admin.backup.autoBackupNever'),
                    })}
                  </span>
                  <span>
                    {t('admin.backup.autoBackupNextRun', {
                      time:
                        autoEnabled && backupConfig.nextRunAt
                          ? formatDateTime(backupConfig.nextRunAt)
                          : t('common.notAvailableDash'),
                    })}
                  </span>
                </div>

                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={savingAutoBackup}
                    className="w-full md:w-auto px-4 py-2 text-sm font-medium bg-blue-700 hover:bg-blue-800 text-white rounded-lg disabled:opacity-60 whitespace-nowrap"
                  >
                    {savingAutoBackup ? t('admin.backup.savingAutoBackup') : t('admin.backup.saveAutoBackupBtn')}
                  </button>
                </div>
              </form>
            </div>

            <div className="px-6 py-3.5 bg-slate-50/70 dark:bg-slate-900/50 border-b border-slate-200 dark:border-slate-800">
              <h4 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                {t('admin.backup.snapshotsTitle', { count: backupFiles.length })}
              </h4>
            </div>

            {backupFiles.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
                {t('admin.backup.snapshotsEmpty')}
              </div>
            ) : (
              <div className="divide-y divide-slate-200 dark:divide-slate-800">
                {backupFiles.map((bf) => (
                  <div
                    key={bf.filename}
                    className="px-6 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs sm:text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                          {bf.filename}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded text-[11px] font-medium border ${
                            bf.kind === 'auto'
                              ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800'
                              : bf.kind === 'pre_restore'
                                ? 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-800'
                                : 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/50 dark:text-blue-300 dark:border-blue-800'
                          }`}
                        >
                          {bf.kind === 'auto'
                            ? t('admin.backup.snapshotKindAuto')
                            : bf.kind === 'pre_restore'
                              ? t('admin.backup.snapshotKindPreRestore')
                              : t('admin.backup.snapshotKindManual')}
                        </span>
                      </div>
                      <p className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums mt-0.5">
                        {formatByteSize(bf.sizeBytes)} · {formatDateTime(bf.createdAt)}
                      </p>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          downloadWithAuth(
                            `/api/admin/backups/files/${encodeURIComponent(bf.filename)}`,
                            bf.filename
                          )
                        }
                        className="px-3 py-1.5 text-xs font-medium border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 rounded-lg inline-flex items-center gap-1.5"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>{t('admin.backup.snapshotDownload')}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setSqliteRestoreModal({ mode: 'saved', filename: bf.filename })}
                        className="px-3 py-1.5 text-xs font-medium bg-amber-50 dark:bg-amber-950/50 border border-amber-300 dark:border-amber-800 text-amber-800 dark:text-amber-300 hover:bg-amber-100 rounded-lg inline-flex items-center gap-1.5"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>{t('admin.backup.snapshotRestore')}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeleteBackupTarget(bf.filename)}
                        className="p-1.5 text-slate-500 hover:text-red-700 dark:hover:text-red-400 rounded-lg"
                        title={t('admin.backup.snapshotDelete')}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Section 3: JSON Export & Sample Academic Data */}
          <div className="space-y-3">
            <h2 className="font-display text-base font-bold text-[#1E3A5F] dark:text-white">
              {t('admin.backup.jsonSeedSectionTitle')}
            </h2>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6">
                <Database className="w-6 h-6 text-slate-600 dark:text-slate-400 mb-3" />
                <h3 className="font-display text-base font-bold text-slate-900 dark:text-white mb-2">
                  {t('admin.backup.downloadTitle')}
                </h3>
                <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed mb-5">
                  {t('admin.backup.downloadDesc')}
                </p>
                <button
                  type="button"
                  onClick={() => downloadWithAuth('/api/admin/backup', 'ntpexion-backup.json')}
                  className="px-4 py-2 text-sm font-medium border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-900 dark:text-slate-100 rounded-lg inline-flex items-center gap-2 whitespace-nowrap"
                >
                  <Download className="w-4 h-4" />
                  <span>{t('admin.backup.downloadButton')}</span>
                </button>
              </div>

              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6">
                <h3 className="font-display text-base font-bold text-slate-900 dark:text-white mb-2">
                  {t('admin.backup.seedTitle')}
                </h3>
                <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed mb-5">
                  {t('admin.backup.seedDesc')}
                </p>
                <button
                  type="button"
                  onClick={handleSeedSample}
                  className="px-4 py-2 text-sm font-medium border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-900 dark:text-slate-100 rounded-lg whitespace-nowrap"
                >
                  {t('admin.backup.seedButton')}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {activeTab === 'settings' && (() => {
        const previewFree = Math.max(0, Math.min(50, Math.floor(Number(freeWarningsInput) || 0)));
        const previewPenalty = Math.max(0, Math.min(10, Number(penaltyPerViolationInput) || 0));
        const previewThreshold = Math.max(1, Math.min(100, Number(autoSubmitThresholdInput) || 5));
        return (
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 max-w-4xl space-y-6">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-400 flex items-center justify-center shrink-0">
                <SlidersHorizontal className="w-5 h-5" />
              </div>
              <div>
                <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                  {t('admin.settings.title')}
                </h2>
                <p className="text-sm text-slate-600 dark:text-slate-400 mt-0.5 leading-relaxed">
                  {t('admin.settings.subtitle')}
                </p>
              </div>
            </div>

            <form onSubmit={handleSaveSettings} className="space-y-6">
              {/* Base Penalty Thresholds */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label
                    htmlFor="admin-free-warnings"
                    className="block text-sm font-medium text-slate-800 dark:text-slate-200 mb-1.5"
                  >
                    {t('admin.settings.freeWarningsLabel')}
                  </label>
                  <input
                    id="admin-free-warnings"
                    type="number"
                    min={0}
                    max={50}
                    step={1}
                    required
                    value={freeWarningsInput}
                    onChange={(e) => setFreeWarningsInput(e.target.value)}
                    className="w-full px-3.5 py-2 text-sm font-mono bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                  />
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1.5 leading-relaxed">
                    {t('admin.settings.freeWarningsHelp')}
                  </p>
                </div>

                <div>
                  <label
                    htmlFor="admin-penalty-per-violation"
                    className="block text-sm font-medium text-slate-800 dark:text-slate-200 mb-1.5"
                  >
                    {t('admin.settings.penaltyPerViolationLabel')}
                  </label>
                  <input
                    id="admin-penalty-per-violation"
                    type="number"
                    min={0}
                    max={10}
                    step={0.25}
                    required
                    value={penaltyPerViolationInput}
                    onChange={(e) => setPenaltyPerViolationInput(e.target.value)}
                    className="w-full px-3.5 py-2 text-sm font-mono bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                  />
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1.5 leading-relaxed">
                    {t('admin.settings.penaltyPerViolationHelp')}
                  </p>
                </div>
              </div>

              {/* Per-Violation Weights */}
              <div className="pt-5 border-t border-slate-200 dark:border-slate-800 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                      {t('admin.settings.weightsTitle')}
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      {t('admin.settings.weightsDesc')}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setViolationWeightsInput({ ...DEFAULT_WEIGHTS_INPUT })}
                    className="px-3 py-1.5 text-xs font-medium border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 hover:bg-slate-50 text-slate-700 dark:text-slate-200 rounded-lg whitespace-nowrap self-start"
                  >
                    {t('admin.settings.resetWeightsBtn')}
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  {VIOLATION_WEIGHT_KEYS.map((key) => (
                    <div
                      key={key}
                      className="p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-950/60 flex items-center justify-between gap-3"
                    >
                      <label
                        htmlFor={`weight-${key}`}
                        className="text-xs font-medium text-slate-800 dark:text-slate-200"
                      >
                        {t(`admin.settings.weightLabels.${key}`)}
                      </label>
                      <input
                        id={`weight-${key}`}
                        type="number"
                        min={0}
                        max={10}
                        step={0.25}
                        required
                        value={violationWeightsInput[key]}
                        onChange={(e) =>
                          setViolationWeightsInput((prev) => ({
                            ...prev,
                            [key]: e.target.value,
                          }))
                        }
                        className="w-20 px-2.5 py-1.5 text-sm font-mono text-right bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:border-blue-600"
                      />
                    </div>
                  ))}
                </div>
              </div>

              {/* System-wide Auto Submit on Violation Threshold */}
              <div className="pt-5 border-t border-slate-200 dark:border-slate-800 space-y-3">
                <div className="flex items-center gap-2">
                  <ShieldAlert className="w-4 h-4 text-rose-600" />
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                    {t('admin.settings.autoSubmitTitle')}
                  </h3>
                </div>

                <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/60 dark:bg-slate-950/50 space-y-4">
                  <label className="flex items-start gap-3 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={autoSubmitEnabled}
                      onChange={(e) => setAutoSubmitEnabled(e.target.checked)}
                      className="mt-0.5 w-4 h-4 rounded border-slate-300 text-blue-700 focus:ring-blue-600"
                    />
                    <div>
                      <span className="block text-sm font-medium text-slate-900 dark:text-white">
                        {t('admin.settings.autoSubmitEnabledLabel')}
                      </span>
                      <span className="block text-xs text-slate-500 dark:text-slate-400 mt-0.5 leading-relaxed">
                        {t('admin.settings.autoSubmitEnabledHelp')}
                      </span>
                    </div>
                  </label>

                  <div className="max-w-xs">
                    <label
                      htmlFor="admin-auto-submit-threshold"
                      className="block text-xs font-medium text-slate-800 dark:text-slate-200 mb-1"
                    >
                      {t('admin.settings.autoSubmitThresholdLabel')}
                    </label>
                    <input
                      id="admin-auto-submit-threshold"
                      type="number"
                      min={1}
                      max={100}
                      step={0.5}
                      disabled={!autoSubmitEnabled}
                      value={autoSubmitThresholdInput}
                      onChange={(e) => setAutoSubmitThresholdInput(e.target.value)}
                      className="w-full px-3 py-2 text-sm font-mono bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg disabled:opacity-50 focus:outline-none focus:border-blue-600"
                    />
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                      {t('admin.settings.autoSubmitThresholdHelp')}
                    </p>
                  </div>
                </div>
              </div>

              {/* Formula & Auto-submit Preview */}
              <div className="bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 rounded-xl p-4 space-y-2">
                <p className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                  {t('admin.settings.formulaPreviewTitle')}
                </p>
                <p className="text-xs font-mono text-slate-800 dark:text-slate-200 leading-relaxed">
                  {t('admin.settings.formulaLine', { free: previewFree, penalty: previewPenalty })}
                </p>
                <p className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  {t('admin.settings.autoSubmitPreviewLine', {
                    status: autoSubmitEnabled
                      ? t('admin.settings.autoSubmitOnPreview', { threshold: previewThreshold })
                      : t('admin.settings.autoSubmitOffPreview'),
                  })}
                </p>
                <ul className="text-xs text-slate-600 dark:text-slate-400 space-y-1 pt-1 list-disc list-inside">
                  <li>{t('admin.settings.exampleRow1', { count: previewFree })}</li>
                  <li>
                    {t('admin.settings.exampleRow2', {
                      count: previewFree + 1,
                      penalty: Number(previewPenalty.toFixed(2)),
                    })}
                  </li>
                  <li>
                    {t('admin.settings.exampleRow3', {
                      count: previewFree + 3,
                      penalty: Number((3 * previewPenalty).toFixed(2)),
                    })}
                  </li>
                </ul>
              </div>

              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={savingSettings}
                  className="px-4 py-2 text-sm font-medium bg-blue-700 hover:bg-blue-800 text-white rounded-lg disabled:opacity-60 whitespace-nowrap"
                >
                  {savingSettings ? t('admin.settings.savingBtn') : t('admin.settings.saveBtn')}
                </button>
              </div>
            </form>
          </div>
        );
      })()}

      {/* MODAL: Edit User */}
      {editingUser && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-lg w-full p-6 shadow-xl">
            <div className="flex items-center justify-between gap-3 pb-4 border-b border-slate-200 dark:border-slate-800">
              <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
                {t('admin.users.editModal.title')}
              </h3>
              <button
                type="button"
                onClick={() => setEditingUser(null)}
                className="p-1.5 text-slate-500 hover:text-slate-800 dark:hover:text-white rounded-lg"
                aria-label={t('common.close')}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveEditUser} className="space-y-4 mt-4">
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  {t('admin.users.editModal.usernameLabel')}
                </label>
                <input
                  type="text"
                  disabled
                  value={editingUser.username}
                  className="w-full px-3 py-2 text-sm font-mono bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-600 dark:text-slate-300"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    {t('admin.users.editModal.fullNameLabel')}
                  </label>
                  <input
                    type="text"
                    required
                    value={editFullName}
                    onChange={(e) => setEditFullName(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:border-blue-600"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    {t('admin.users.editModal.emailLabel')}
                  </label>
                  <input
                    type="email"
                    value={editEmail}
                    onChange={(e) => setEditEmail(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:border-blue-600"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    {t('admin.users.editModal.phoneLabel')}
                  </label>
                  <input
                    type="text"
                    value={editPhone}
                    onChange={(e) => setEditPhone(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:border-blue-600"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    {t('admin.users.editModal.unitLabel')}
                  </label>
                  <input
                    type="text"
                    value={editUnit}
                    onChange={(e) => setEditUnit(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:border-blue-600"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    {t('admin.users.editModal.roleLabel')}
                  </label>
                  <select
                    disabled={editingUser.id === currentUserId}
                    value={editRole}
                    onChange={(e) => setEditRole(e.target.value as UserRole)}
                    className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg disabled:bg-slate-100"
                  >
                    <option value="admin">{t('common.roles.admin')}</option>
                    <option value="teacher">{t('common.roles.teacher')}</option>
                    <option value="student">{t('common.roles.student')}</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    {t('admin.users.editModal.statusLabel')}
                  </label>
                  <select
                    disabled={editingUser.id === currentUserId}
                    value={editStatus}
                    onChange={(e) => setEditStatus(e.target.value as UserStatus)}
                    className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg disabled:bg-slate-100"
                  >
                    <option value="active">{t('admin.users.statusActive')}</option>
                    <option value="pending">{t('admin.users.statusPending')}</option>
                    <option value="rejected">{t('admin.users.statusRejected')}</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  {t('admin.users.editModal.newPasswordLabel')}
                </label>
                <input
                  type="password"
                  minLength={6}
                  value={editNewPassword}
                  onChange={(e) => setEditNewPassword(e.target.value)}
                  placeholder={t('admin.users.editModal.newPasswordPlaceholder')}
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:border-blue-600"
                />
                <p className="text-[11px] text-slate-500 mt-1">{t('admin.users.editModal.passwordHint')}</p>
              </div>

              <div className="flex justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setEditingUser(null)}
                  className="px-4 py-2 text-sm font-medium border border-slate-300 dark:border-slate-700 rounded-lg text-slate-700 dark:text-slate-200 hover:bg-slate-50"
                >
                  {t('admin.users.deleteModal.cancelBtn')}
                </button>
                <button
                  type="submit"
                  disabled={savingUserEdit}
                  className="px-4 py-2 text-sm font-medium bg-blue-700 hover:bg-blue-800 text-white rounded-lg disabled:opacity-60"
                >
                  {savingUserEdit ? t('admin.users.editModal.savingBtn') : t('admin.users.editModal.saveBtn')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: Delete User Confirm */}
      <ConfirmDeleteDialog
        isOpen={Boolean(deleteUserTarget)}
        title={t('admin.users.deleteModal.title')}
        question={
          deleteUserTarget
            ? t('admin.users.deleteModal.body', {
                name: deleteUserTarget.full_name,
                username: deleteUserTarget.username,
              })
            : undefined
        }
        warningText={t('admin.users.deleteModal.warning')}
        cancelLabel={t('admin.users.deleteModal.cancelBtn')}
        executingLabel={t('admin.users.deleteModal.deletingBtn')}
        onCancel={() => setDeleteUserTarget(null)}
        onConfirm={handleConfirmDeleteUser}
      />

      {/* MODAL: Dismiss Password Reset Request Confirm */}
      <ConfirmDeleteDialog
        isOpen={Boolean(dismissResetTarget)}
        title={t('confirmDelete.items.dismissResetTitle')}
        itemName={
          dismissResetTarget
            ? t('confirmDelete.items.dismissResetName', { name: dismissResetTarget.full_name })
            : undefined
        }
        onCancel={() => setDismissResetTarget(null)}
        onConfirm={async () => {
          if (!dismissResetTarget) return;
          await handleDismissResetRequest(dismissResetTarget.id);
        }}
      />

      {/* MODAL: Reject Pending / Lock Active User Confirm */}
      <ConfirmDeleteDialog
        isOpen={Boolean(rejectOrLockUserTarget)}
        tone="warning"
        title={
          rejectOrLockUserTarget?.mode === 'lock'
            ? t('confirmDelete.items.lockUserTitle')
            : t('confirmDelete.items.rejectUserTitle')
        }
        question={
          rejectOrLockUserTarget
            ? t(
                rejectOrLockUserTarget.mode === 'lock'
                  ? 'confirmDelete.items.lockUserQuestion'
                  : 'confirmDelete.items.rejectUserQuestion',
                { name: rejectOrLockUserTarget.user.full_name }
              )
            : undefined
        }
        confirmLabel={
          rejectOrLockUserTarget?.mode === 'lock'
            ? t('confirmDelete.items.lockUserBtn')
            : t('confirmDelete.items.rejectUserBtn')
        }
        executingLabel={
          rejectOrLockUserTarget?.mode === 'lock'
            ? t('confirmDelete.items.lockUserExecuting')
            : t('confirmDelete.items.rejectUserExecuting')
        }
        onCancel={() => setRejectOrLockUserTarget(null)}
        onConfirm={async () => {
          if (!rejectOrLockUserTarget) return;
          await handleUpdateStatus(rejectOrLockUserTarget.user.id, 'rejected', true);
          setRejectOrLockUserTarget(null);
        }}
      />

      {/* MODAL: Edit Subject */}
      {editingSubject && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-md w-full p-6 shadow-xl">
            <div className="flex items-center justify-between pb-4 border-b border-slate-200 dark:border-slate-800">
              <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
                {t('admin.subjects.editModal.title')}
              </h3>
              <button
                type="button"
                onClick={() => setEditingSubject(null)}
                className="p-1.5 text-slate-500 hover:text-slate-800 rounded-lg"
                aria-label={t('common.close')}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveEditSubject} className="space-y-4 mt-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  {t('admin.subjects.editModal.nameLabel')}
                </label>
                <input
                  type="text"
                  required
                  value={editSubjName}
                  onChange={(e) => setEditSubjName(e.target.value)}
                  className="w-full px-3.5 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:border-blue-600"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  {t('admin.subjects.editModal.descLabel')}
                </label>
                <textarea
                  rows={3}
                  value={editSubjDesc}
                  onChange={(e) => setEditSubjDesc(e.target.value)}
                  className="w-full px-3.5 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:border-blue-600"
                />
              </div>

              <div className="flex justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setEditingSubject(null)}
                  className="px-4 py-2 text-sm font-medium border border-slate-300 dark:border-slate-700 rounded-lg text-slate-700 dark:text-slate-200 hover:bg-slate-50"
                >
                  {t('admin.subjects.deleteModal.cancelBtn')}
                </button>
                <button
                  type="submit"
                  disabled={savingSubject}
                  className="px-4 py-2 text-sm font-medium bg-blue-700 hover:bg-blue-800 text-white rounded-lg disabled:opacity-60"
                >
                  {savingSubject ? t('admin.subjects.editModal.savingBtn') : t('admin.subjects.editModal.saveBtn')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: Assign Teachers to Subject */}
      {assignSubject && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-lg w-full p-6 shadow-xl">
            <div className="flex items-start justify-between gap-3 pb-4 border-b border-slate-200 dark:border-slate-800">
              <div>
                <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
                  {t('admin.subjects.assignModal.title', { name: assignSubject.name })}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {t('admin.subjects.assignModal.subtitle')}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAssignSubject(null)}
                className="p-1.5 text-slate-500 hover:text-slate-800 rounded-lg"
                aria-label={t('common.close')}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveAssignedTeachers} className="space-y-4 mt-4">
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={teacherSearch}
                  onChange={(e) => setTeacherSearch(e.target.value)}
                  placeholder={t('admin.subjects.assignModal.searchPlaceholder')}
                  className="w-full pl-9 pr-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:border-blue-600"
                />
              </div>

              <div className="max-h-64 overflow-y-auto border border-slate-200 dark:border-slate-800 rounded-xl divide-y divide-slate-200 dark:divide-slate-800">
                {filteredTeachersForAssign.length === 0 ? (
                  <p className="p-6 text-center text-xs text-slate-500 dark:text-slate-400">
                    {t('admin.subjects.assignModal.noTeachers')}
                  </p>
                ) : (
                  filteredTeachersForAssign.map((tc) => {
                    const checked = selectedTeacherIds.includes(tc.id);
                    return (
                      <label
                        key={tc.id}
                        className="flex items-center justify-between gap-3 px-4 py-2.5 hover:bg-slate-50 dark:hover:bg-slate-800/50 cursor-pointer"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleTeacherAssignment(tc.id)}
                            className="w-4 h-4 rounded border-slate-300 text-blue-700 focus:ring-blue-600"
                          />
                          <div className="min-w-0">
                            <p className="text-sm font-medium text-slate-900 dark:text-white truncate">
                              {tc.full_name}
                            </p>
                            <p className="text-xs font-mono text-slate-500 dark:text-slate-400 truncate">
                              {tc.username}
                              {tc.unit ? ` · ${tc.unit}` : ''}
                            </p>
                          </div>
                        </div>
                      </label>
                    );
                  })
                )}
              </div>

              <div className="flex items-center justify-between text-xs text-slate-600 dark:text-slate-400">
                <span>{t('admin.subjects.assignModal.selectedCount', { count: selectedTeacherIds.length })}</span>
                {selectedTeacherIds.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setSelectedTeacherIds([])}
                    className="text-blue-700 dark:text-blue-400 hover:underline font-medium"
                  >
                    {t('admin.subjects.assignModal.clearBtn')}
                  </button>
                )}
              </div>

              <div className="flex justify-end gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={() => setAssignSubject(null)}
                  className="px-4 py-2 text-sm font-medium border border-slate-300 dark:border-slate-700 rounded-lg text-slate-700 dark:text-slate-200 hover:bg-slate-50"
                >
                  {t('admin.subjects.deleteModal.cancelBtn')}
                </button>
                <button
                  type="submit"
                  disabled={savingTeachers}
                  className="px-4 py-2 text-sm font-medium bg-blue-700 hover:bg-blue-800 text-white rounded-lg disabled:opacity-60"
                >
                  {savingTeachers ? t('admin.subjects.assignModal.savingBtn') : t('admin.subjects.assignModal.saveBtn')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: Delete Subject Confirm */}
      <ConfirmDeleteDialog
        isOpen={Boolean(deleteSubjectTarget)}
        title={t('admin.subjects.deleteModal.title')}
        question={
          deleteSubjectTarget
            ? t('admin.subjects.deleteModal.body', { name: deleteSubjectTarget.name })
            : undefined
        }
        cancelLabel={t('admin.subjects.deleteModal.cancelBtn')}
        executingLabel={t('admin.subjects.deleteModal.deletingBtn')}
        onCancel={() => setDeleteSubjectTarget(null)}
        onConfirm={handleConfirmDeleteSubject}
      />

      {/* MODAL: Confirm SQLite Restore */}
      <ConfirmDeleteDialog
        isOpen={Boolean(sqliteRestoreModal)}
        tone="warning"
        title={
          sqliteRestoreModal
            ? sqliteRestoreModal.mode === 'upload'
              ? t('admin.backup.restoreConfirmModal.titleUpload')
              : t('admin.backup.restoreConfirmModal.titleSaved', { filename: sqliteRestoreModal.filename })
            : undefined
        }
        question={
          sqliteRestoreModal
            ? sqliteRestoreModal.mode === 'upload'
              ? t('admin.backup.restoreConfirmModal.bodyUpload', { filename: sqliteRestoreModal.file.name })
              : t('admin.backup.restoreConfirmModal.bodySaved', { filename: sqliteRestoreModal.filename })
            : undefined
        }
        warningText={t('admin.backup.restoreConfirmModal.safetyNote')}
        confirmLabel={t('admin.backup.restoreConfirmModal.confirmBtn')}
        cancelLabel={t('admin.backup.restoreConfirmModal.cancelBtn')}
        executingLabel={t('confirmDelete.items.restoreDbExecuting')}
        onCancel={() => setSqliteRestoreModal(null)}
        onConfirm={handleConfirmSqliteRestore}
      />

      {/* MODAL: Delete Snapshot Confirm */}
      <ConfirmDeleteDialog
        isOpen={Boolean(deleteBackupTarget)}
        title={t('admin.backup.deleteSnapshotModal.title')}
        question={
          deleteBackupTarget
            ? t('admin.backup.deleteSnapshotModal.body', { filename: deleteBackupTarget })
            : undefined
        }
        cancelLabel={t('admin.users.deleteModal.cancelBtn')}
        onCancel={() => setDeleteBackupTarget(null)}
        onConfirm={handleConfirmDeleteBackupFile}
      />
    </div>
  );
};
