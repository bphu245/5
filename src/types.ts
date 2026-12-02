export type UserRole = 'admin' | 'teacher' | 'student';
export type UserStatus = 'active' | 'pending' | 'rejected';
export type ResourceType = 'exam' | 'class' | 'material';
export type ResourcePermission = 'owner' | 'edit' | 'view';
export type ReviewMode = 'never' | 'after_submit' | 'after_close';
export type ExamScoreMode = 'highest' | 'latest' | 'average';

export interface ShareTeacherOption {
  id: number;
  username: string;
  full_name: string;
}

export interface ShareEntry {
  id?: number;
  resource_type: ResourceType;
  resource_id: number;
  target_user_id: number;
  username: string;
  full_name: string;
  permission: 'view' | 'edit';
  created_at?: string;
}

export interface ShareActivityLog {
  id: number;
  actor_name: string;
  action: 'left_share' | 'undid_leave';
  message: string;
  created_at: string;
}

export interface LeaveShareNotificationPayload {
  resourceType: ResourceType;
  resourceId: number;
  resourceLabel: string;
  undoToken: string;
}

export type AppLanguage = 'vi' | 'en' | 'es';
export type ThemeMode = 'light' | 'dark' | 'system';
export type FontScale = 'sm' | 'md' | 'lg';

export interface UserPreferences {
  themeMode: ThemeMode;
  fontSize: FontScale;
  reduceMotion: boolean;
  language?: AppLanguage;
  notifications: {
    newExam: boolean;
    examResult: boolean;
    examReminder: boolean;
  };
}

export interface SecurityLogEntry {
  id: number;
  action: string;
  detail: string;
  ip_masked: string;
  device_info: string;
  created_at: string;
}

export interface ProfileInsightsResponse {
  stats: Record<string, string | number>;
  securityLogs: SecurityLogEntry[];
}

export interface User {
  id: number;
  username: string;
  full_name: string;
  email?: string;
  phone?: string;
  avatar_url?: string;
  birth_date?: string;
  bio?: string;
  unit?: string;
  preferences_json?: string;
  role: UserRole;
  status?: UserStatus;
  created_at?: string;
}

export interface PasswordResetRequest {
  id: number;
  user_id: number;
  username: string;
  full_name: string;
  role: UserRole;
  status: 'pending' | 'issued' | 'completed' | 'rejected';
  expires_at: string;
  created_at: string;
}

export interface BootstrapStatus {
  hasAdmin: boolean;
  userCount: number;
  subjectCount: number;
  examCount: number;
}

export interface SubjectAssignedTeacher {
  id: number;
  username: string;
  full_name: string;
  avatar_url?: string;
}

export interface Subject {
  id: number;
  name: string;
  description: string;
  question_count?: number;
  exam_count?: number;
  assigned_teachers?: SubjectAssignedTeacher[];
}

export type QuestionType =
  | 'single_choice'
  | 'multiple_choice'
  | 'true_false'
  | 'true_false_group'
  | 'fill_blank'
  | 'short_answer'
  | 'essay';

export interface TrueFalseStatement {
  key: 'a' | 'b' | 'c' | 'd';
  text: string;
  correct?: boolean;
}

export interface QuestionAnswerConfig {
  accepted_answers?: string[];
  blanks?: Array<{ answers: string[] }>;
  case_sensitive?: boolean;
  sample_answer?: string;
  blank_count?: number;
  statements?: TrueFalseStatement[];
  partial_weights?: [number, number, number, number];
  section_header?: string;
}

export interface QuestionOption {
  id?: number;
  question_id?: number;
  content: string;
  is_correct?: number | boolean;
}

export interface Question {
  id: number;
  exam_id?: number;
  subject_id?: number;
  subject_name?: string;
  created_by?: number;
  author_name?: string;
  topic: string;
  content: string;
  image_url: string;
  explanation: string;
  difficulty: 'easy' | 'medium' | 'hard';
  question_type?: QuestionType;
  answer_config?: QuestionAnswerConfig;
  points?: number;
  order_index?: number;
  created_at?: string;
  is_owner?: boolean;
  permission?: ResourcePermission;
  shared_count?: number;
  options: QuestionOption[];
}

export interface ClassMember {
  id: number;
  username?: string;
  full_name: string;
  avatar_url?: string;
  role?: UserRole;
  status?: UserStatus;
  joined_at?: string;
}

export interface PendingClassSummary {
  id: number;
  name: string;
  subject_id?: number | null;
  teacher_name?: string;
  subject_name?: string | null;
  joined_at: string;
}

export interface ClassDeleteSummary {
  exam_count: number;
  assignment_count: number;
  submission_count: number;
  attempt_count: number;
  post_count: number;
  material_count: number;
  member_count: number;
}

export interface ClassRoom {
  id: number;
  name: string;
  code?: string;
  subject_id?: number | null;
  subject_name?: string | null;
  description?: string;
  is_archived?: number;
  require_approval?: number;
  teacher_id: number;
  teacher_name?: string;
  member_count?: number;
  pending_count?: number;
  post_count?: number;
  exam_count?: number;
  assignment_count?: number;
  material_count?: number;
  submission_count?: number;
  attempt_count?: number;
  can_manage?: boolean;
  is_owner?: boolean;
  is_shared?: boolean;
  permission?: ResourcePermission;
  shared_count?: number;
  members?: ClassMember[];
  created_at?: string;
}

export interface ClassDetailResponse {
  classroom: ClassRoom;
  teachers: Array<{
    id: number;
    username?: string;
    full_name: string;
    avatar_url?: string;
    role: UserRole;
    status?: UserStatus;
    is_owner: boolean;
    joined_at?: string;
  }>;
  students: ClassMember[];
  pending_students?: ClassMember[];
  can_manage: boolean;
}

export interface ClassPostComment {
  id: number;
  post_id: number;
  user_id: number;
  username: string;
  full_name: string;
  role: UserRole;
  content: string;
  created_at: string;
}

export interface ClassPost {
  id: number;
  class_id: number;
  author_id: number;
  author_name: string;
  author_username: string;
  author_role: UserRole;
  post_type: 'announcement' | 'exam_notice' | 'assignment_notice';
  content: string;
  link_url: string;
  attachment_name: string;
  attachment_ext: string;
  attachment_size: number;
  is_pinned: number;
  ref_id: number | null;
  created_at: string;
  comments: ClassPostComment[];
}

export interface ClassExamItem {
  id: number;
  title: string;
  subject_id: number;
  subject_name: string;
  description: string;
  duration_min: number;
  question_count: number;
  total_points: number;
  is_published: number;
  shuffle_questions?: number;
  shuffle_options?: number;
  allow_review?: number;
  review_mode?: ReviewMode;
  pass_score?: number | null;
  has_password?: boolean;
  is_public?: number;
  show_score_after_submit?: number;
  require_fullscreen?: number;
  block_copy_context?: number;
  block_tab_key?: number;
  max_violations?: number;
  violation_action?: 'warn' | 'flag' | 'auto_submit';
  open_at: string;
  close_at: string;
  max_attempts: number;
  score_mode?: ExamScoreMode;
  target_user_ids?: number[];
  assigned_at: string;
  status_code: 'upcoming' | 'open' | 'closed';
  submitted_student_count: number;
  total_students: number;
  my_attempts?: AttemptSummary[];
}

export interface ClassExamResultRow {
  user_id: number;
  username: string;
  full_name: string;
  best_score_10: number | null;
  best_score_raw: number | null;
  max_score: number;
  attempt_count: number;
  latest_status: string | null;
  latest_submitted_at: string | null;
  latest_attempt_id: number | null;
}

export interface ClassExamResultsResponse {
  exam: {
    id: number;
    title: string;
    subject_name: string;
  };
  summary: {
    total_students: number;
    submitted_students: number;
    avg_score_10: number;
    max_score_10: number;
    min_score_10: number;
  };
  rows: ClassExamResultRow[];
}

export interface ClassAssignment {
  id: number;
  class_id: number;
  title: string;
  description: string;
  attachment_name: string;
  attachment_ext: string;
  attachment_size: number;
  due_at: string;
  max_score: number;
  created_by: number;
  creator_name: string;
  created_at: string;
  submitted_count?: number;
  graded_count?: number;
  total_students?: number;
  my_submission?: {
    id: number;
    text_content: string;
    file_name: string;
    file_ext: string;
    file_size: number;
    submitted_at: string;
    is_late: number;
    score: number | null;
    feedback: string;
    graded_at: string | null;
  } | null;
}

export interface AssignmentSubmissionRow {
  user_id: number;
  username: string;
  full_name: string;
  is_current_member: boolean;
  submission_id: number | null;
  status: 'missing' | 'submitted' | 'late';
  text_content: string;
  file_name: string;
  file_ext: string;
  file_size: number;
  submitted_at: string | null;
  score: number | null;
  feedback: string;
  graded_at: string | null;
}

export type ViolationEventType =
  | 'fullscreen_exit'
  | 'tab_switch'
  | 'window_blur'
  | 'copy_attempt'
  | 'paste_attempt'
  | 'context_menu';

export type ViolationWeights = Record<ViolationEventType, number>;

export interface ProctoringPenaltyConfig {
  freeWarnings: number;
  penaltyPerViolation: number;
  violationWeights?: ViolationWeights;
  autoSubmitEnabled?: boolean;
  autoSubmitThreshold?: number;
  updatedAt?: string | null;
}

export interface BackupFileInfo {
  filename: string;
  sizeBytes: number;
  createdAt: string;
  kind: 'auto' | 'manual' | 'pre_restore';
}

export interface AutoBackupConfig {
  enabled: boolean;
  intervalHours: number;
  keepCount: number;
  lastRunAt: string | null;
  nextRunAt: string | null;
  updatedAt?: string | null;
}

export interface BackupManagementResponse {
  config: AutoBackupConfig;
  files: BackupFileInfo[];
}

export interface RestoreSqliteResponse {
  ok: boolean;
  preRestoreFilename: string;
  stats: {
    users: number;
    subjects: number;
    questions: number;
    exams: number;
    attempts: number;
  };
  files?: BackupFileInfo[];
}

export interface AdminActivityLog {
  id: number;
  actor_id: number | null;
  actor_username: string;
  actor_name: string;
  actor_role: string;
  category: string;
  action: string;
  target_type: string;
  target_id: number | null;
  target_label: string;
  details: string;
  ip_address: string;
  created_at: string;
}

export interface AdminActivityLogsResponse {
  logs: AdminActivityLog[];
  total: number;
  page: number;
  pageSize: number;
  stats: {
    total: number;
    today: number;
    adminActions: number;
    securityAndBackup: number;
  };
}

export interface AttemptAuditLog {
  id: number;
  attempt_id: number;
  exam_id: number;
  student_id: number;
  admin_id: number;
  admin_name?: string;
  admin_username?: string;
  action: 'adjust_score' | 'waive_penalty' | 'restore_penalty' | 'regrade' | 'delete_attempt';
  old_score_10: number | null;
  new_score_10: number | null;
  old_raw_score: number | null;
  new_raw_score: number | null;
  reason: string;
  created_at: string;
}

export interface AttemptSummary {
  id: number;
  exam_id: number;
  exam_title?: string;
  subject_name?: string;
  status: 'in_progress' | 'submitted' | 'expired';
  score: number | null;
  raw_score?: number | null;
  original_score_10?: number | null;
  final_score_10?: number | null;
  penalty_points?: number | null;
  penalty_waived?: boolean;
  admin_adjusted?: boolean;
  violation_count?: number;
  max_score: number;
  started_at: string;
  deadline_at: string;
  submitted_at: string | null;
  allow_review?: number | boolean;
  review_mode?: ReviewMode;
  show_score_after_submit?: number | boolean;
  require_fullscreen?: number | boolean;
  score_hidden?: boolean;
  exam_score_mode?: ExamScoreMode;
  is_official_attempt?: boolean;
  included_in_official_avg?: boolean;
  official_score_10?: number | null;
  exam_completed_count?: number;
}

export interface Exam {
  id: number;
  title: string;
  subject_id: number;
  subject_name?: string;
  created_by?: number;
  creator_name?: string;
  description: string;
  duration_min: number;
  start_at: string;
  end_at: string;
  shuffle_questions: number;
  shuffle_options: number;
  max_attempts: number;
  score_mode?: ExamScoreMode;
  allow_review: number;
  review_mode?: ReviewMode;
  pass_score?: number | null;
  has_password?: boolean;
  is_public?: number;
  show_score_after_submit: number;
  require_fullscreen?: number;
  block_copy_context?: number;
  block_tab_key?: number;
  max_violations?: number;
  violation_action?: 'warn' | 'flag' | 'auto_submit';
  is_published: number;
  question_count?: number;
  total_points?: number;
  total_attempts?: number;
  is_owner?: boolean;
  permission?: ResourcePermission;
  shared_count?: number;
  pending_feedback_count?: number;
  assigned_classes?: Array<{ id: number; name: string; code?: string }>;
  my_attempts?: AttemptSummary[];
}

export interface ExamDetailQuestion extends Question {
  points: number;
  order_index: number;
}

export interface ExamDetailResponse {
  exam: Exam;
  questions: ExamDetailQuestion[];
}

export interface AttemptQuestion {
  id: number;
  topic: string;
  content: string;
  image_url: string;
  difficulty: string;
  question_type?: QuestionType;
  answer_config?: QuestionAnswerConfig;
  points: number;
  explanation?: string;
  selected_option_id: number | null;
  selected_option_ids?: number[];
  answer_text?: string;
  true_false_answers?: (boolean | null)[];
  earned_points?: number;
  manual_score?: number | null;
  time_spent_sec?: number;
  is_correct?: boolean | null;
  options: Array<{
    id: number;
    content: string;
    is_correct?: number;
  }>;
}

export type QuestionIssueType = 'wrong_answer' | 'unclear_content' | 'typo' | 'missing_image' | 'other';
export type QuestionIssueStatus = 'pending' | 'reviewing' | 'resolved' | 'dismissed';
export type RegradeRequestStatus = 'pending' | 'reviewing' | 'approved' | 'rejected';

export interface QuestionIssueReportItem {
  id: number;
  attempt_id: number;
  exam_id: number;
  question_id: number;
  student_id?: number;
  student_name?: string;
  student_username?: string;
  question_content?: string;
  question_topic?: string;
  issue_type: QuestionIssueType;
  note: string;
  status: QuestionIssueStatus;
  teacher_note: string;
  resolved_by?: number | null;
  resolved_by_name?: string;
  resolved_at: string | null;
  created_at: string;
}

export interface RegradeRequestItem {
  id: number;
  attempt_id: number;
  exam_id: number;
  student_id?: number;
  student_name?: string;
  student_username?: string;
  attempt_score_10?: number | null;
  attempt_score?: number | null;
  attempt_max_score?: number | null;
  attempt_status?: string;
  note: string;
  status: RegradeRequestStatus;
  teacher_note: string;
  resolved_by?: number | null;
  resolved_by_name?: string;
  resolved_at: string | null;
  created_at: string;
}

export interface AttemptComparison {
  cohort_type: 'class' | 'exam';
  cohort_name: string | null;
  sample_size: number;
  class_avg_10: number;
  student_score_10: number;
  delta_from_avg: number;
  higher_than_pct: number;
  top_pct: number;
  student_bucket_label: string;
  distribution: Array<{
    label: string;
    count: number;
    pct: number;
    is_current_student: boolean;
  }>;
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
}

export interface AttemptDetailResponse {
  attempt: {
    id: number;
    exam_id: number;
    exam_title: string;
    subject_name: string;
    student_name: string;
    student_username: string;
    duration_min: number;
    started_at: string;
    deadline_at: string;
    submitted_at: string | null;
    score: number | null;
    raw_score?: number | null;
    original_score_10?: number | null;
    penalty_points?: number | null;
    final_score_10?: number | null;
    penalty_waived?: boolean;
    admin_adjusted?: boolean;
    penalty_rule_applied?: boolean;
    free_warnings?: number;
    penalty_per_violation?: number;
    violation_weights?: ViolationWeights;
    auto_submit_enabled?: boolean;
    auto_submit_threshold?: number;
    weighted_violations?: number;
    max_score: number;
    status: 'in_progress' | 'submitted' | 'expired';
    allow_review: boolean;
    review_mode?: ReviewMode;
    review_available_at?: string | null;
    pass_score?: number | null;
    show_score_after_submit: boolean;
    score_hidden?: boolean;
    can_submit_feedback?: boolean;
    require_fullscreen?: boolean;
    block_copy_context?: boolean;
    block_tab_key?: boolean;
    max_violations?: number;
    violation_action?: 'warn' | 'flag' | 'auto_submit';
    violation_count?: number;
    is_flagged?: boolean;
    violation_breakdown?: {
      fullscreen_exit: number;
      tab_switch: number;
      window_blur: number;
      copy_attempt: number;
      paste_attempt?: number;
      context_menu?: number;
      offline: number;
    };
    audit_logs?: AttemptAuditLog[];
    can_grade_essays?: boolean;
    correct_count?: number;
    wrong_count?: number;
    unanswered_count?: number;
    pending_grading_count?: number;
    total_questions?: number;
    duration_used_sec?: number | null;
  };
  server_now: string;
  questions: AttemptQuestion[];
  comparison?: AttemptComparison | null;
  my_question_reports?: QuestionIssueReportItem[];
  my_regrade_requests?: RegradeRequestItem[];
}

export interface ExamAttemptResultRow {
  id: number;
  user_id: number;
  username: string;
  full_name: string;
  exam_id?: number;
  exam_title?: string;
  subject_name?: string;
  class_names?: string;
  started_at: string;
  deadline_at?: string;
  submitted_at: string | null;
  score: number | null;
  raw_score?: number | null;
  original_score_10?: number | null;
  penalty_points?: number;
  final_score_10?: number | null;
  penalty_waived?: number;
  admin_adjusted?: number;
  penalty_rule_applied?: number;
  max_score: number;
  status: 'in_progress' | 'submitted' | 'expired';
  violation_count?: number;
  is_flagged?: number;
  focus_warnings?: number;
  fullscreen_exit_count?: number;
  tab_switch_count?: number;
  window_blur_count?: number;
  copy_attempt_count?: number;
  paste_attempt_count?: number;
  context_menu_count?: number;
  offline_events?: number;
}

export interface ExamResultsResponse {
  exam: Exam;
  classes?: Array<{ id: number; name: string; code: string }>;
  selected_class_id?: number | null;
  proctoringConfig?: ProctoringPenaltyConfig;
  summary: {
    total_attempts: number;
    completed_count: number;
    in_progress_count: number;
    avg_score_10: number;
    max_score_10: number;
    min_score_10: number;
    pass_rate: number;
    pass_threshold?: number;
  };
  distribution: Array<{ label: string; count: number }>;
  attempts: ExamAttemptResultRow[];
  itemAnalysis: Array<{
    question_id: number;
    content: string;
    topic: string;
    question_type?: QuestionType;
    points: number;
    total_completed_attempts: number;
    graded_attempts?: number;
    correct_count: number;
  }>;
  behaviorLogs: Array<{
    id: number;
    attempt_id: number;
    user_id: number;
    username: string;
    full_name: string;
    event_type: string;
    details: string;
    duration_sec?: number;
    created_at: string;
  }>;
  auditLogs?: AttemptAuditLog[];
  questionReports?: QuestionIssueReportItem[];
  regradeRequests?: RegradeRequestItem[];
}

export interface AdminAttemptsResponse {
  attempts: ExamAttemptResultRow[];
  behaviorLogs: Array<{
    id: number;
    attempt_id: number;
    user_id: number;
    username: string;
    full_name: string;
    event_type: string;
    details: string;
    duration_sec?: number;
    created_at: string;
  }>;
  auditLogs: AttemptAuditLog[];
  proctoringConfig: ProctoringPenaltyConfig;
}

export interface Material {
  id: number;
  title: string;
  description: string;
  folder?: string;
  link_url?: string;
  subject_id: number | null;
  subject_name?: string | null;
  class_id: number | null;
  class_name?: string | null;
  class_code?: string | null;
  original_name: string;
  file_ext: string;
  file_size: number;
  uploaded_by?: number;
  uploader_name: string;
  is_owner?: boolean;
  permission?: ResourcePermission;
  shared_count?: number;
  created_at: string;
}

export type SupportTicketStatus = 'open' | 'answered' | 'closed';
export type SupportTicketPriority = 'low' | 'normal' | 'high';
export type SupportMessageSenderRole = 'user' | 'admin';

export interface SupportTicket {
  id: number;
  user_id: number;
  subject: string;
  status: SupportTicketStatus;
  priority: SupportTicketPriority;
  created_at: string;
  updated_at: string;
  last_message_at: string;
  unread_for_admin: number;
  unread_for_user: number;
  message_count?: number;
  last_message_preview?: string | null;
  last_sender_role?: SupportMessageSenderRole | null;
  user_username?: string;
  user_full_name?: string;
  user_role?: UserRole;
  user_avatar_url?: string;
  user_email?: string;
  user_unit?: string;
}

export interface SupportMessage {
  id: number;
  ticket_id: number;
  sender_id: number;
  sender_role: SupportMessageSenderRole;
  content: string;
  created_at: string;
  sender_name?: string;
  sender_username?: string;
  sender_avatar_url?: string;
}

export interface SupportCannedReply {
  id: number;
  title: string;
  content: string;
  created_by?: number | null;
  created_at?: string;
}

export interface AdminSupportStats {
  total: number;
  unread: number;
  open: number;
  closedToday: number;
}

export interface ScheduleExamItem {
  id: number;
  title: string;
  subject_id: number;
  subject_name?: string;
  creator_name?: string;
  description: string;
  duration_min: number;
  start_at: string;
  end_at: string;
  max_attempts: number;
  score_mode?: ExamScoreMode;
  allow_review: number;
  review_mode?: ReviewMode;
  pass_score?: number | null;
  has_password?: boolean;
  is_public?: number;
  show_score_after_submit?: number;
  require_fullscreen?: number;
  block_copy_context?: number;
  block_tab_key?: number;
  max_violations?: number;
  violation_action?: 'warn' | 'flag' | 'auto_submit';
  is_published: number;
  question_count: number;
  total_points?: number;
  total_attempts?: number;
  assigned_classes?: Array<{ id: number; name: string; code?: string }>;
  my_attempts?: AttemptSummary[];
  status_code: 'upcoming' | 'open' | 'closed';
  permission?: ResourcePermission;
  is_owner?: boolean;
}

export interface NotificationMetadata {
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

export interface AppNotification {
  id: number;
  user_id: number;
  type: string;
  title: string;
  body: string;
  link: string;
  exam_id?: number | null;
  class_id?: number | null;
  metadata?: NotificationMetadata;
  is_read: number;
  created_at: string;
}

export interface NotificationsResponse {
  notifications: AppNotification[];
  unreadCount: number;
}

export interface StudentOverviewExam extends Exam {
  status_code: 'upcoming' | 'open' | 'closed';
}

export interface StudentOverviewLatestAttempt {
  id: number;
  exam_id: number;
  exam_title: string;
  subject_name: string;
  status: 'in_progress' | 'submitted' | 'expired';
  score: number | null;
  max_score: number;
  final_score_10: number | null;
  started_at: string;
  submitted_at: string | null;
  score_hidden?: boolean;
  exam_score_mode?: ExamScoreMode;
  is_official_attempt?: boolean;
  included_in_official_avg?: boolean;
  official_score_10?: number | null;
  exam_completed_count?: number;
}

export interface StudentOverviewAnnouncement extends ClassPost {
  class_name?: string;
  class_code?: string;
  author_avatar_url?: string;
}

export interface StudentOverviewResponse {
  stats: {
    dueSoonCount: number;
    unattemptedCount: number;
    openExamsCount: number;
    completedAttemptsCount: number;
  };
  dueSoonExams: StudentOverviewExam[];
  unattemptedExams: StudentOverviewExam[];
  latestCompletedAttempt: StudentOverviewLatestAttempt | null;
  recentAnnouncements: StudentOverviewAnnouncement[];
  examNotifications: AppNotification[];
  unreadNotificationCount: number;
  server_now: string;
}


