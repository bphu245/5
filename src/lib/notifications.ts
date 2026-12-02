import type { AppNotification } from '../types.ts';

export const NOTIFICATIONS_UPDATED_EVENT = 'ntpexion:notifications-updated';
export const NOTIFICATIONS_REFRESH_EVENT = 'ntpexion:notifications-refresh';

export function triggerNotificationsRefresh(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(NOTIFICATIONS_REFRESH_EVENT));
  }
}

export function formatNotificationDisplay(
  item: AppNotification,
  t: (key: string, params?: Record<string, string | number>) => string,
  formatDateTime: (iso: string) => string
): {
  title: string;
  body: string;
  className: string;
  scheduleLabel: string;
  examId: number | null;
} {
  const meta = item.metadata || {};
  const examId = item.exam_id ?? meta.examId ?? null;
  const className =
    (Array.isArray(meta.classNames) && meta.classNames.length > 0
      ? meta.classNames.join(', ')
      : meta.className) || '';

  const openAt = meta.openAt ? String(meta.openAt) : '';
  const closeAt = meta.closeAt ? String(meta.closeAt) : '';

  let scheduleLabel = '';
  if (item.type === 'exam_assigned' || item.type === 'exam_schedule') {
    if (openAt && closeAt) {
      scheduleLabel = t('notifications.schedule.range', {
        open: formatDateTime(openAt),
        close: formatDateTime(closeAt),
      });
    } else if (openAt) {
      scheduleLabel = t('notifications.schedule.openFrom', {
        open: formatDateTime(openAt),
      });
    } else if (closeAt) {
      scheduleLabel = t('notifications.schedule.closeUntil', {
        close: formatDateTime(closeAt),
      });
    } else if (meta.examTitle) {
      scheduleLabel = t('notifications.schedule.openNow');
    }
  }

  if (item.type === 'exam_assigned' && meta.examTitle) {
    const title = t('notifications.examAssigned.title', { title: meta.examTitle });
    const parts: string[] = [];
    if (className) {
      parts.push(t('notifications.examAssigned.classLabel', { className }));
    }
    if (meta.durationMin && Number(meta.durationMin) > 0) {
      parts.push(t('common.units.minutes', { count: Number(meta.durationMin) }));
    }
    if (scheduleLabel) {
      parts.push(scheduleLabel);
    }
    return {
      title,
      body: parts.join(' · ') || item.body,
      className,
      scheduleLabel,
      examId,
    };
  }

  if (item.type === 'exam_schedule' && meta.examTitle) {
    const title = t('notifications.examSchedule.title', { title: meta.examTitle });
    const parts: string[] = [];
    if (className) {
      parts.push(t('notifications.examAssigned.classLabel', { className }));
    }
    if (scheduleLabel) {
      parts.push(scheduleLabel);
    }
    return {
      title,
      body: parts.join(' · ') || item.body,
      className,
      scheduleLabel,
      examId,
    };
  }

  return {
    title: item.title,
    body: item.body,
    className,
    scheduleLabel,
    examId,
  };
}

export function resolveNotificationTargetLink(item: AppNotification): string {
  const meta = item.metadata || {};
  const examId = item.exam_id ?? meta.examId ?? null;
  if ((item.type === 'exam_assigned' || item.type === 'exam_schedule') && examId && Number(examId) > 0) {
    return `/de-thi/${Number(examId)}`;
  }
  return item.link || '';
}

