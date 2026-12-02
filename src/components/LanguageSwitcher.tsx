import { Check } from 'lucide-react';
import React, { useEffect, useRef, useState } from 'react';
import { SUPPORTED_LANGUAGES, useTranslation } from '../i18n/index.tsx';
import type { AppLanguage } from '../types.ts';
import { FlagIcon } from './FlagIcon.tsx';

interface LanguageSwitcherProps {
  onLanguageChange?: (lang: AppLanguage) => void;
  align?: 'left' | 'right';
  compact?: boolean;
}

export const LanguageSwitcher: React.FC<LanguageSwitcherProps> = ({
  onLanguageChange,
  align = 'right',
  compact = false,
}) => {
  const { language, setLanguage, t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(() =>
    Math.max(
      0,
      SUPPORTED_LANGUAGES.findIndex((item) => item.code === language)
    )
  );
  const rootRef = useRef<HTMLDivElement | null>(null);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const currentLang = SUPPORTED_LANGUAGES.find((item) => item.code === language) || SUPPORTED_LANGUAGES[0];

  useEffect(() => {
    if (!open) return;
    const idx = Math.max(
      0,
      SUPPORTED_LANGUAGES.findIndex((item) => item.code === language)
    );
    setActiveIndex(idx);
    const timer = window.setTimeout(() => {
      optionRefs.current[idx]?.focus();
    }, 10);

    const onPointerDown = (e: MouseEvent | TouchEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setOpen(false);
        buttonRef.current?.focus();
      }
    };

    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('touchstart', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('touchstart', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open, language]);

  const handleSelect = (code: AppLanguage) => {
    setLanguage(code);
    onLanguageChange?.(code);
    setOpen(false);
    buttonRef.current?.focus();
  };

  const handleTriggerKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      setOpen(true);
    }
  };

  const handleListKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const count = SUPPORTED_LANGUAGES.length;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      const next = (activeIndex + 1) % count;
      setActiveIndex(next);
      optionRefs.current[next]?.focus();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      const prev = (activeIndex - 1 + count) % count;
      setActiveIndex(prev);
      optionRefs.current[prev]?.focus();
    } else if (e.key === 'Home') {
      e.preventDefault();
      setActiveIndex(0);
      optionRefs.current[0]?.focus();
    } else if (e.key === 'End') {
      e.preventDefault();
      setActiveIndex(count - 1);
      optionRefs.current[count - 1]?.focus();
    } else if (e.key === 'Tab') {
      setOpen(false);
    }
  };

  return (
    <div ref={rootRef} className="relative inline-block shrink-0">
      <button
        ref={buttonRef}
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        onKeyDown={handleTriggerKeyDown}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={t('language.label')}
        title={currentLang.nativeName}
        className={`inline-flex items-center justify-center rounded-full border bg-[#F8FAFC] hover:bg-[#EFF6FF] border-slate-200/80 hover:border-[#2563EB]/35 text-[#1E3A5F] transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB]/40 ${
          compact ? 'w-8 h-8' : 'w-8 h-8 sm:w-9 sm:h-9'
        } ${open ? 'ring-2 ring-[#2563EB]/30 border-[#2563EB]/60 bg-[#EFF6FF]' : ''}`}
      >
        <FlagIcon code={currentLang.code} />
      </button>

      {open && (
        <div
          role="menu"
          aria-label={t('language.menuAria')}
          onKeyDown={handleListKeyDown}
          className={`absolute ${
            align === 'left' ? 'left-0' : 'right-0'
          } mt-2 w-44 max-w-[calc(100vw-1.5rem)] bg-white rounded-2xl border border-slate-200/90 shadow-lg p-1.5 z-50 animate-fade-up`}
        >
          {SUPPORTED_LANGUAGES.map((item, idx) => {
            const selected = item.code === language;
            return (
              <button
                key={item.code}
                ref={(el) => {
                  optionRefs.current[idx] = el;
                }}
                type="button"
                role="menuitemradio"
                aria-checked={selected}
                onClick={() => handleSelect(item.code)}
                className={`w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl text-xs sm:text-sm transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB]/30 ${
                  selected
                    ? 'bg-[#EFF6FF] text-[#2563EB] font-bold'
                    : 'text-[#374151] font-medium hover:bg-slate-100 hover:text-[#1E3A5F]'
                }`}
              >
                <span className="inline-flex items-center gap-2.5 min-w-0">
                  <FlagIcon code={item.code} />
                  <span className="truncate">{item.nativeName}</span>
                </span>
                {selected && <Check className="w-4 h-4 text-[#2563EB] shrink-0" strokeWidth={2.25} />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
};
