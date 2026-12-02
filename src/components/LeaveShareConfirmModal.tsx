import { LogOut } from 'lucide-react';
import React from 'react';
import { useTranslation } from '../i18n/index.tsx';
import type { ResourceType } from '../types.ts';
import { ConfirmDeleteDialog } from './ConfirmDeleteDialog.tsx';

interface LeaveShareConfirmModalProps {
  isOpen: boolean;
  resourceType: ResourceType;
  resourceLabel: string;
  ownerName?: string;
  loading?: boolean;
  onCancel: () => void;
  onConfirm: () => void | Promise<void>;
}

export const LeaveShareConfirmModal: React.FC<LeaveShareConfirmModalProps> = ({
  isOpen,
  resourceType,
  resourceLabel,
  ownerName,
  onCancel,
  onConfirm,
}) => {
  const { t } = useTranslation();

  const sharer = ownerName?.trim() || t('sharing.leaveConfirm.defaultOwner');

  const title =
    resourceType === 'class'
      ? t('sharing.leaveConfirm.titleClass')
      : resourceType === 'exam'
        ? t('sharing.leaveConfirm.titleExam')
        : t('sharing.leaveConfirm.titleMaterial');

  const bodyText =
    resourceType === 'class'
      ? t('sharing.leaveConfirm.bodyClass', { label: resourceLabel, owner: sharer })
      : resourceType === 'exam'
        ? t('sharing.leaveConfirm.bodyExam', { label: resourceLabel, owner: sharer })
        : t('sharing.leaveConfirm.bodyMaterial', { label: resourceLabel, owner: sharer });

  return (
    <ConfirmDeleteDialog
      isOpen={isOpen}
      title={title}
      question={bodyText}
      confirmLabel={t('sharing.leaveConfirm.confirmBtn')}
      icon={<LogOut className="w-5 h-5" />}
      onCancel={onCancel}
      onConfirm={onConfirm}
    />
  );
};

