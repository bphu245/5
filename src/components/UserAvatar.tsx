import {
  Atom,
  Award,
  BookOpen,
  Brain,
  Code2,
  Compass,
  Globe,
  GraduationCap,
  Lightbulb,
  Microscope,
  Music,
  Palette,
  Pencil,
  Rocket,
  Sprout,
  Star,
} from 'lucide-react';
import React, { useState } from 'react';

export const AVATAR_INITIAL_COLORS: Array<{ id: string; hex: string; labelKey: string }> = [
  { id: 'navy', hex: '#1E3A5F', labelKey: 'profile.avatar.colors.navy' },
  { id: 'blue', hex: '#2563EB', labelKey: 'profile.avatar.colors.blue' },
  { id: 'teal', hex: '#0D9488', labelKey: 'profile.avatar.colors.teal' },
  { id: 'purple', hex: '#7C3AED', labelKey: 'profile.avatar.colors.purple' },
  { id: 'pink', hex: '#DB2777', labelKey: 'profile.avatar.colors.pink' },
  { id: 'amber', hex: '#D97706', labelKey: 'profile.avatar.colors.amber' },
  { id: 'green', hex: '#16A34A', labelKey: 'profile.avatar.colors.green' },
  { id: 'red', hex: '#DC2626', labelKey: 'profile.avatar.colors.red' },
];

export interface AvatarPresetDef {
  id: string;
  labelKey: string;
  bg: string;
  fg: string;
  Icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
}

export const AVATAR_PRESETS: AvatarPresetDef[] = [
  { id: 'graduation', labelKey: 'profile.avatar.presets.graduation', bg: '#EFF6FF', fg: '#1E3A5F', Icon: GraduationCap },
  { id: 'book', labelKey: 'profile.avatar.presets.book', bg: '#ECFDF5', fg: '#047857', Icon: BookOpen },
  { id: 'sprout', labelKey: 'profile.avatar.presets.sprout', bg: '#F0FDF4', fg: '#15803D', Icon: Sprout },
  { id: 'bulb', labelKey: 'profile.avatar.presets.bulb', bg: '#FFFBEB', fg: '#B45309', Icon: Lightbulb },
  { id: 'star', labelKey: 'profile.avatar.presets.star', bg: '#FEF3C7', fg: '#D97706', Icon: Star },
  { id: 'microscope', labelKey: 'profile.avatar.presets.microscope', bg: '#F0F9FF', fg: '#0369A1', Icon: Microscope },
  { id: 'rocket', labelKey: 'profile.avatar.presets.rocket', bg: '#EEF2FF', fg: '#4338CA', Icon: Rocket },
  { id: 'pencil', labelKey: 'profile.avatar.presets.pencil', bg: '#FFF7ED', fg: '#C2410C', Icon: Pencil },
  { id: 'award', labelKey: 'profile.avatar.presets.award', bg: '#FEF2F2', fg: '#B91C1C', Icon: Award },
  { id: 'compass', labelKey: 'profile.avatar.presets.compass', bg: '#ECFEFF', fg: '#0E7490', Icon: Compass },
  { id: 'atom', labelKey: 'profile.avatar.presets.atom', bg: '#F5F3FF', fg: '#6D28D9', Icon: Atom },
  { id: 'globe', labelKey: 'profile.avatar.presets.globe', bg: '#EFF6FF', fg: '#1D4ED8', Icon: Globe },
  { id: 'brain', labelKey: 'profile.avatar.presets.brain', bg: '#FDF2F8', fg: '#BE185D', Icon: Brain },
  { id: 'code', labelKey: 'profile.avatar.presets.code', bg: '#F1F5F9', fg: '#0F172A', Icon: Code2 },
  { id: 'music', labelKey: 'profile.avatar.presets.music', bg: '#FAF5FF', fg: '#7E22CE', Icon: Music },
  { id: 'palette', labelKey: 'profile.avatar.presets.palette', bg: '#FFF1F2', fg: '#BE123C', Icon: Palette },
];

const FALLBACK_COLORS = ['#1E3A5F', '#2563EB', '#0D9488', '#7C3AED', '#D97706', '#16A34A'];

function getInitials(fullName: string, username?: string): string {
  const cleaned = (fullName || '').trim();
  if (cleaned) {
    const parts = cleaned.split(/\s+/).filter(Boolean);
    if (parts.length >= 2) {
      return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
    }
    return cleaned.slice(0, 2).toUpperCase();
  }
  const u = (username || 'U').trim();
  return u.slice(0, 2).toUpperCase();
}

function getDeterministicColor(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) | 0;
  }
  return FALLBACK_COLORS[Math.abs(hash) % FALLBACK_COLORS.length];
}

interface UserAvatarProps {
  fullName: string;
  username?: string;
  avatarUrl?: string;
  className?: string;
  textClassName?: string;
}

export const UserAvatar: React.FC<UserAvatarProps> = ({
  fullName,
  username,
  avatarUrl,
  className = 'w-9 h-9',
  textClassName = 'text-xs',
}) => {
  const [imgFailed, setImgFailed] = useState(false);
  const raw = (avatarUrl || '').trim();
  const initials = getInitials(fullName, username);

  if (raw.startsWith('preset:')) {
    const presetId = raw.slice('preset:'.length);
    const preset = AVATAR_PRESETS.find((p) => p.id === presetId);
    if (preset) {
      const Icon = preset.Icon;
      return (
        <span
          className={`inline-flex items-center justify-center rounded-full shrink-0 border border-slate-200/80 select-none ${className}`}
          style={{ backgroundColor: preset.bg, color: preset.fg }}
          aria-label={fullName || username || 'Avatar'}
        >
          <Icon className="w-[54%] h-[54%]" strokeWidth={2} />
        </span>
      );
    }
  }

  if (raw && !raw.startsWith('initial:') && !imgFailed) {
    return (
      <img
        src={raw}
        alt={fullName || username || 'Avatar'}
        onError={() => setImgFailed(true)}
        className={`rounded-full object-cover shrink-0 border border-slate-200/80 bg-slate-100 ${className}`}
      />
    );
  }

  const bgColor = raw.startsWith('initial:#')
    ? raw.slice('initial:'.length)
    : getDeterministicColor(username || fullName || 'U');

  return (
    <span
      className={`inline-flex items-center justify-center rounded-full shrink-0 font-bold text-white select-none ${className} ${textClassName}`}
      style={{ backgroundColor: bgColor }}
      aria-label={fullName || username || 'Avatar'}
    >
      {initials}
    </span>
  );
};
