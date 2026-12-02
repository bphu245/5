import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { ApiError, setApiLanguage } from '../lib/api.ts';
import en from '../locales/en.json';
import es from '../locales/es.json';
import vi from '../locales/vi.json';
import type { AppLanguage } from '../types.ts';

type TranslationDict = Record<string, unknown>;

const DICTIONARIES: Record<AppLanguage, TranslationDict> = {
  vi: vi as TranslationDict,
  en: en as TranslationDict,
  es: es as TranslationDict,
};

export interface LanguageOption {
  code: AppLanguage;
  label: string;
  nativeName: string;
}

export const SUPPORTED_LANGUAGES: LanguageOption[] = [
  { code: 'vi', label: 'Tiếng Việt', nativeName: 'Tiếng Việt' },
  { code: 'en', label: 'English', nativeName: 'English' },
  { code: 'es', label: 'Español', nativeName: 'Español' },
];

export function isSupportedLanguage(val: unknown): val is AppLanguage {
  return val === 'vi' || val === 'en' || val === 'es';
}

const LANG_STORAGE_KEY = 'ntpexion_language';

function getInitialLanguage(): AppLanguage {
  try {
    const saved = localStorage.getItem(LANG_STORAGE_KEY);
    if (isSupportedLanguage(saved)) return saved;
  } catch {
    // ignore storage restriction
  }
  return 'vi';
}

function getNestedValue(dict: TranslationDict, key: string): unknown {
  const parts = key.split('.');
  let current: unknown = dict;
  for (const part of parts) {
    if (!current || typeof current !== 'object') return undefined;
    current = (current as Record<string, unknown>)[part];
  }
  return current;
}

type TranslationParams = Record<string, string | number | undefined | null>;

function interpolate(template: string, params?: TranslationParams): string {
  if (!params) return template;
  return template.replace(/\{\{(\w+)\}\}/g, (_match, name: string) => {
    const value = params[name];
    return value === undefined || value === null ? '' : String(value);
  });
}

function parseFlexibleDate(input: string | number | Date): Date | null {
  if (input instanceof Date) {
    return Number.isNaN(input.getTime()) ? null : input;
  }
  if (typeof input === 'number') {
    const d = new Date(input);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const raw = String(input || '').trim();
  if (!raw) return null;
  // SQLite datetime('now') -> 'YYYY-MM-DD HH:MM:SS' in UTC
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}(:\d{2})?$/.test(raw)) {
    const d = new Date(raw.replace(' ', 'T') + 'Z');
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const d = new Date(raw);
  return Number.isNaN(d.getTime()) ? null : d;
}

interface I18nContextValue {
  language: AppLanguage;
  setLanguage: (lang: AppLanguage) => void;
  t: (key: string, params?: TranslationParams) => string;
  formatDate: (input: string | number | Date, options?: Intl.DateTimeFormatOptions) => string;
  formatTime: (input: string | number | Date, options?: Intl.DateTimeFormatOptions) => string;
  formatDateTime: (input: string | number | Date, options?: Intl.DateTimeFormatOptions) => string;
  formatNumber: (value: number, options?: Intl.NumberFormatOptions) => string;
  translateError: (err: unknown, fallbackKey?: string) => string;
}

const I18nContext = createContext<I18nContextValue | null>(null);

const LOCALE_MAP: Record<AppLanguage, string> = {
  vi: 'vi-VN',
  en: 'en-US',
  es: 'es-ES',
};

export const I18nProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [language, setLanguageState] = useState<AppLanguage>(() => getInitialLanguage());

  useEffect(() => {
    setApiLanguage(language);
    document.documentElement.lang = language;
    try {
      localStorage.setItem(LANG_STORAGE_KEY, language);
    } catch {
      // ignore storage restriction
    }
  }, [language]);

  const setLanguage = useCallback((lang: AppLanguage) => {
    if (isSupportedLanguage(lang)) {
      setLanguageState(lang);
    }
  }, []);

  const t = useCallback(
    (key: string, params?: TranslationParams): string => {
      const dict = DICTIONARIES[language] || DICTIONARIES.vi;
      let val = getNestedValue(dict, key);

      if (typeof val !== 'string' && params && typeof params.count === 'number') {
        const pluralKey = params.count === 1 ? `${key}_one` : `${key}_other`;
        val = getNestedValue(dict, pluralKey);
      }

      if (typeof val !== 'string') {
        val = getNestedValue(DICTIONARIES.vi, key);
        if (typeof val !== 'string' && params && typeof params.count === 'number') {
          const pluralKey = params.count === 1 ? `${key}_one` : `${key}_other`;
          val = getNestedValue(DICTIONARIES.vi, pluralKey);
        }
      }

      if (typeof val !== 'string') {
        return key;
      }
      return interpolate(val, params);
    },
    [language]
  );

  const locale = LOCALE_MAP[language] || 'vi-VN';

  const formatDate = useCallback(
    (input: string | number | Date, options?: Intl.DateTimeFormatOptions): string => {
      const d = parseFlexibleDate(input);
      if (!d) return '';
      return new Intl.DateTimeFormat(
        locale,
        options ?? {
          day: '2-digit',
          month: '2-digit',
          year: 'numeric',
        }
      ).format(d);
    },
    [locale]
  );

  const formatTime = useCallback(
    (input: string | number | Date, options?: Intl.DateTimeFormatOptions): string => {
      const d = parseFlexibleDate(input);
      if (!d) return '';
      return new Intl.DateTimeFormat(
        locale,
        options ?? {
          hour: '2-digit',
          minute: '2-digit',
          hour12: false,
        }
      ).format(d);
    },
    [locale]
  );

  const formatDateTime = useCallback(
    (input: string | number | Date, options?: Intl.DateTimeFormatOptions): string => {
      const d = parseFlexibleDate(input);
      if (!d) return '';
      return new Intl.DateTimeFormat(
        locale,
        options ?? {
          day: '2-digit',
          month: '2-digit',
          year: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
          hour12: false,
        }
      ).format(d);
    },
    [locale]
  );

  const formatNumber = useCallback(
    (value: number, options?: Intl.NumberFormatOptions): string => {
      if (!Number.isFinite(value)) return '0';
      return new Intl.NumberFormat(locale, options).format(value);
    },
    [locale]
  );

  const translateError = useCallback(
    (err: unknown, fallbackKey = 'errors.GENERIC'): string => {
      if (err instanceof ApiError && err.code) {
        const translated = t(`errors.${err.code}`);
        if (translated !== `errors.${err.code}`) {
          return translated;
        }
      }
      if (err instanceof Error && err.message) {
        return err.message;
      }
      return t(fallbackKey);
    },
    [t]
  );

  const value = useMemo<I18nContextValue>(
    () => ({
      language,
      setLanguage,
      t,
      formatDate,
      formatTime,
      formatDateTime,
      formatNumber,
      translateError,
    }),
    [language, setLanguage, t, formatDate, formatTime, formatDateTime, formatNumber, translateError]
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
};

export function useTranslation(): I18nContextValue {
  const ctx = useContext(I18nContext);
  if (!ctx) {
    throw new Error('useTranslation must be used within an I18nProvider');
  }
  return ctx;
}
