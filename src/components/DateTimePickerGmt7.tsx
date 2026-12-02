import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Calendar, ChevronLeft, ChevronRight, Clock, X } from 'lucide-react';
import { useTranslation } from '../i18n';
import {
  formatGmt7InputString,
  getDaysInMonth,
  getGmt7NowParts,
  gmt7PartsToIso,
  isoToGmt7Parts,
  pad2,
  parseGmt7InputString,
  type Gmt7Parts,
} from '../lib/datetime';

interface DateTimePickerGmt7Props {
  id?: string;
  label?: string;
  value: string; // ISO string or ''
  onChange: (nextIso: string) => void;
  placeholder?: string;
  error?: string | null;
  disabled?: boolean;
  hint?: string;
  className?: string;
}

export function DateTimePickerGmt7({
  id,
  label,
  value,
  onChange,
  placeholder = 'dd/mm/yyyy HH:mm',
  error,
  disabled = false,
  hint,
  className = '',
}: DateTimePickerGmt7Props) {
  const { t, language } = useTranslation();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [open, setOpen] = useState(false);
  const [textValue, setTextValue] = useState(() => formatGmt7InputString(value));
  const [isEditingText, setIsEditingText] = useState(false);
  const [formatError, setFormatError] = useState<string | null>(null);

  const selectedParts = useMemo(() => isoToGmt7Parts(value), [value]);
  const initialNow = useMemo(() => getGmt7NowParts(), []);
  const [viewYear, setViewYear] = useState(selectedParts?.year ?? initialNow.year);
  const [viewMonth, setViewMonth] = useState(selectedParts?.month ?? initialNow.month);

  useEffect(() => {
    if (!isEditingText) {
      setTextValue(formatGmt7InputString(value));
      setFormatError(null);
    }
  }, [value, isEditingText]);

  useEffect(() => {
    if (open) {
      const base = isoToGmt7Parts(value) ?? getGmt7NowParts();
      setViewYear(base.year);
      setViewMonth(base.month);
    }
  }, [open, value]);

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  const weekdays = useMemo(() => {
    if (language === 'en') return ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
    if (language === 'es') return ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];
    return ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'];
  }, [language]);

  const monthTitle = useMemo(() => {
    if (language === 'vi') return `Tháng ${viewMonth}, ${viewYear}`;
    if (language === 'es') {
      const months = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
      return `${months[viewMonth - 1]} ${viewYear}`;
    }
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    return `${months[viewMonth - 1]} ${viewYear}`;
  }, [language, viewMonth, viewYear]);

  const calendarCells = useMemo(() => {
    const daysInMonth = getDaysInMonth(viewYear, viewMonth);
    const firstWeekdayUtc = new Date(Date.UTC(viewYear, viewMonth - 1, 1)).getUTCDay();
    const mondayStartOffset = (firstWeekdayUtc + 6) % 7; // Mon=0..Sun=6
    const cells: Array<{ day: number | null }> = [];
    for (let i = 0; i < mondayStartOffset; i++) {
      cells.push({ day: null });
    }
    for (let d = 1; d <= daysInMonth; d++) {
      cells.push({ day: d });
    }
    while (cells.length % 7 !== 0) {
      cells.push({ day: null });
    }
    return cells;
  }, [viewYear, viewMonth]);

  const activeParts: Gmt7Parts = useMemo(() => {
    return selectedParts ?? getGmt7NowParts();
  }, [selectedParts]);

  const commitParts = (parts: Gmt7Parts) => {
    const iso = gmt7PartsToIso(parts);
    if (iso) {
      setFormatError(null);
      setTextValue(formatGmt7InputString(iso));
      onChange(iso);
    }
  };

  const handleSelectDay = (day: number) => {
    const base = selectedParts ?? { ...getGmt7NowParts(), hour: 8, minute: 0 };
    commitParts({
      year: viewYear,
      month: viewMonth,
      day,
      hour: base.hour,
      minute: base.minute,
    });
  };

  const handleHourChange = (hour: number) => {
    const base = selectedParts ?? getGmt7NowParts();
    commitParts({ ...base, hour });
  };

  const handleMinuteChange = (minute: number) => {
    const base = selectedParts ?? getGmt7NowParts();
    commitParts({ ...base, minute });
  };

  const handlePrevMonth = () => {
    if (viewMonth === 1) {
      setViewMonth(12);
      setViewYear((y) => y - 1);
    } else {
      setViewMonth((m) => m - 1);
    }
  };

  const handleNextMonth = () => {
    if (viewMonth === 12) {
      setViewMonth(1);
      setViewYear((y) => y + 1);
    } else {
      setViewMonth((m) => m + 1);
    }
  };

  const handleTextChange = (raw: string) => {
    setTextValue(raw);
    if (!raw.trim()) {
      setFormatError(null);
      onChange('');
      return;
    }
    const parsed = parseGmt7InputString(raw);
    if (parsed) {
      setFormatError(null);
      onChange(parsed);
    }
  };

  const handleTextBlur = () => {
    setIsEditingText(false);
    const trimmed = textValue.trim();
    if (!trimmed) {
      setFormatError(null);
      onChange('');
      return;
    }
    const parsed = parseGmt7InputString(trimmed);
    if (parsed) {
      setFormatError(null);
      setTextValue(formatGmt7InputString(parsed));
      onChange(parsed);
    } else {
      setFormatError(t('dateTimePicker.invalidFormat'));
    }
  };

  const handleClear = () => {
    setFormatError(null);
    setTextValue('');
    onChange('');
  };

  const handleSetNow = () => {
    const now = getGmt7NowParts();
    setViewYear(now.year);
    setViewMonth(now.month);
    commitParts(now);
  };

  const nowParts = getGmt7NowParts();
  const displayError = error || formatError;

  return (
    <div ref={containerRef} className={`relative ${className}`}>
      {label && (
        <label htmlFor={id} className="block text-sm font-medium text-slate-700 mb-1.5">
          {label}
        </label>
      )}
      <div
        className={`flex items-center rounded-xl border bg-white transition-all ${
          displayError
            ? 'border-red-400 focus-within:ring-2 focus-within:ring-red-200 focus-within:border-red-500'
            : 'border-slate-200 focus-within:ring-2 focus-within:ring-indigo-500/20 focus-within:border-indigo-500'
        } ${disabled ? 'bg-slate-50 opacity-70 cursor-not-allowed' : ''}`}
      >
        <button
          type="button"
          disabled={disabled}
          onClick={() => setOpen((o) => !o)}
          aria-label={t('dateTimePicker.openCalendar')}
          className="pl-3 pr-2 py-2.5 text-slate-400 hover:text-indigo-600 transition-colors cursor-pointer disabled:cursor-not-allowed"
        >
          <Calendar size={16} />
        </button>
        <input
          id={id}
          type="text"
          disabled={disabled}
          value={textValue}
          onFocus={() => setIsEditingText(true)}
          onChange={(e) => handleTextChange(e.target.value)}
          onBlur={handleTextBlur}
          placeholder={placeholder}
          inputMode="numeric"
          className="w-full min-w-0 py-2.5 text-sm text-slate-800 placeholder:text-slate-400 bg-transparent outline-none font-mono"
        />
        <span className="shrink-0 text-[11px] font-semibold px-1.5 py-0.5 rounded bg-slate-100 text-slate-500 mr-1.5 select-none">
          GMT+7
        </span>
        {value && !disabled && (
          <button
            type="button"
            onClick={handleClear}
            title={t('dateTimePicker.clear')}
            aria-label={t('dateTimePicker.clear')}
            className="pr-2.5 py-2 text-slate-400 hover:text-red-500 transition-colors cursor-pointer"
          >
            <X size={15} />
          </button>
        )}
      </div>

      {hint && !displayError && <p className="text-[11px] text-slate-400 mt-1">{hint}</p>}
      {displayError && (
        <p className="text-xs text-red-600 font-medium mt-1" role="alert">
          {displayError}
        </p>
      )}

      {open && !disabled && (
        <div className="absolute left-0 top-full mt-1.5 z-50 w-72 rounded-2xl border border-slate-200 bg-white shadow-xl p-3.5">
          <div className="flex items-center justify-between mb-3">
            <button
              type="button"
              onClick={handlePrevMonth}
              className="p-1.5 rounded-lg text-slate-600 hover:bg-slate-100 cursor-pointer"
              aria-label={t('dateTimePicker.prevMonth')}
            >
              <ChevronLeft size={16} />
            </button>
            <span className="text-sm font-semibold text-slate-800">{monthTitle}</span>
            <button
              type="button"
              onClick={handleNextMonth}
              className="p-1.5 rounded-lg text-slate-600 hover:bg-slate-100 cursor-pointer"
              aria-label={t('dateTimePicker.nextMonth')}
            >
              <ChevronRight size={16} />
            </button>
          </div>

          <div className="grid grid-cols-7 gap-1 text-center mb-1">
            {weekdays.map((wd) => (
              <div key={wd} className="text-[11px] font-semibold text-slate-400 py-1">
                {wd}
              </div>
            ))}
          </div>

          <div className="grid grid-cols-7 gap-1 text-center">
            {calendarCells.map((cell, idx) => {
              if (!cell.day) {
                return <div key={`empty-${idx}`} className="h-8" />;
              }
              const isSelected =
                selectedParts !== null &&
                selectedParts.year === viewYear &&
                selectedParts.month === viewMonth &&
                selectedParts.day === cell.day;
              const isToday =
                nowParts.year === viewYear &&
                nowParts.month === viewMonth &&
                nowParts.day === cell.day;

              return (
                <button
                  key={cell.day}
                  type="button"
                  onClick={() => handleSelectDay(cell.day!)}
                  className={`h-8 w-full rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                    isSelected
                      ? 'bg-indigo-600 text-white font-semibold shadow-sm'
                      : isToday
                        ? 'bg-indigo-50 text-indigo-700 font-semibold border border-indigo-200'
                        : 'text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  {cell.day}
                </button>
              );
            })}
          </div>

          <div className="mt-3 pt-3 border-t border-slate-100 flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs text-slate-600 font-medium">
              <Clock size={14} className="text-indigo-500" />
              <span>{t('dateTimePicker.time24h')}</span>
            </div>
            <div className="flex items-center gap-1">
              <select
                value={activeParts.hour}
                onChange={(e) => handleHourChange(Number(e.target.value))}
                aria-label={t('dateTimePicker.hour')}
                className="px-2 py-1 rounded-lg border border-slate-200 bg-slate-50 text-xs font-mono font-semibold text-slate-800 outline-none focus:border-indigo-500"
              >
                {Array.from({ length: 24 }, (_, h) => (
                  <option key={h} value={h}>
                    {pad2(h)}
                  </option>
                ))}
              </select>
              <span className="text-slate-400 font-bold">:</span>
              <select
                value={activeParts.minute}
                onChange={(e) => handleMinuteChange(Number(e.target.value))}
                aria-label={t('dateTimePicker.minute')}
                className="px-2 py-1 rounded-lg border border-slate-200 bg-slate-50 text-xs font-mono font-semibold text-slate-800 outline-none focus:border-indigo-500"
              >
                {Array.from({ length: 60 }, (_, m) => (
                  <option key={m} value={m}>
                    {pad2(m)}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="mt-3 pt-2.5 border-t border-slate-100 flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={handleSetNow}
              className="text-xs font-medium text-indigo-600 hover:text-indigo-700 px-2 py-1 rounded-lg hover:bg-indigo-50 cursor-pointer"
            >
              {t('dateTimePicker.now')}
            </button>
            <div className="flex items-center gap-1.5">
              {value && (
                <button
                  type="button"
                  onClick={handleClear}
                  className="text-xs font-medium text-slate-500 hover:text-red-600 px-2 py-1 rounded-lg hover:bg-slate-100 cursor-pointer"
                >
                  {t('dateTimePicker.clear')}
                </button>
              )}
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="text-xs font-semibold bg-indigo-600 text-white px-3 py-1 rounded-lg hover:bg-indigo-700 cursor-pointer"
              >
                {t('dateTimePicker.done')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
