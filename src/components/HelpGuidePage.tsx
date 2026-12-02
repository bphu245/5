import {
  ArrowRight,
  BookOpen,
  ChevronDown,
  Clock,
  HelpCircle,
  Mail,
  MessageSquarePlus,
  Phone,
  Search,
  X,
} from 'lucide-react';
import React, { useMemo, useState } from 'react';
import { useTranslation } from '../i18n/index.tsx';

interface HelpGuidePageProps {
  onNavigateToSupport: () => void;
}

function normalizeSearchText(input: string): string {
  return input
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

export const HelpGuidePage: React.FC<HelpGuidePageProps> = ({ onNavigateToSupport }) => {
  const { t } = useTranslation();
  const [searchQuery, setSearchQuery] = useState('');
  const [openFaqId, setOpenFaqId] = useState<string | null>('q1');

  const quickGuideCards = [
    {
      id: 'step1',
      title: t('support.guides.step1Title'),
      desc: t('support.guides.step1Desc'),
    },
    {
      id: 'step2',
      title: t('support.guides.step2Title'),
      desc: t('support.guides.step2Desc'),
    },
    {
      id: 'step3',
      title: t('support.guides.step3Title'),
      desc: t('support.guides.step3Desc'),
    },
  ];

  const faqItems = useMemo(
    () => [
      { id: 'q1', q: t('support.faqs.q1'), a: t('support.faqs.a1') },
      { id: 'q2', q: t('support.faqs.q2'), a: t('support.faqs.a2') },
      { id: 'q3', q: t('support.faqs.q3'), a: t('support.faqs.a3') },
      { id: 'q4', q: t('support.faqs.q4'), a: t('support.faqs.a4') },
    ],
    [t]
  );

  const normalizedQuery = normalizeSearchText(searchQuery);

  const filteredFaqs = useMemo(() => {
    if (!normalizedQuery) return faqItems;
    return faqItems.filter((item) => {
      const haystack = `${normalizeSearchText(item.q)} ${normalizeSearchText(item.a)}`;
      return haystack.includes(normalizedQuery);
    });
  }, [faqItems, normalizedQuery]);

  return (
    <div className="space-y-6">
      {/* Page Header + FAQ Search */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-[#1E3A5F]">{t('helpGuide.title')}</h1>
          <p className="text-sm text-[#4B5563] mt-1">{t('helpGuide.subtitle')}</p>
        </div>

        <div className="relative w-full lg:w-80 shrink-0">
          <Search className="w-4 h-4 text-[#6B7280] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={t('helpGuide.searchPlaceholder')}
            aria-label={t('helpGuide.searchPlaceholder')}
            className="w-full pl-10 pr-9 py-2.5 text-sm bg-white border border-slate-200/80 rounded-xl text-[#1F2937] focus:outline-none focus:border-[#2563EB] focus:ring-2 focus:ring-[#2563EB]/15 shadow-2xs"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              aria-label={t('helpGuide.clearSearch')}
              title={t('helpGuide.clearSearch')}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[#6B7280] hover:text-[#1E3A5F] rounded-lg"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Quick Start Guide: 3 cards horizontally across page */}
      <section className="space-y-3">
        <div className="flex items-center gap-2 text-sm font-bold text-[#1E3A5F]">
          <BookOpen className="w-4 h-4 text-[#2563EB] shrink-0" />
          <h2>{t('support.quickGuideTitle')}</h2>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {quickGuideCards.map((card) => (
            <div
              key={card.id}
              className="bg-white border border-slate-200/80 rounded-2xl p-5 shadow-2xs flex flex-col justify-between"
            >
              <div>
                <h3 className="text-sm font-bold text-[#1E3A5F] mb-2">{card.title}</h3>
                <p className="text-sm text-[#4B5563] leading-relaxed">{card.desc}</p>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Expandable FAQ + Direct Contact Info */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* FAQ Accordion */}
        <section className="xl:col-span-8 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-bold text-[#1E3A5F]">
              <HelpCircle className="w-4 h-4 text-[#2563EB] shrink-0" />
              <h2>{t('support.faqTitle')}</h2>
            </div>
            {normalizedQuery && (
              <span className="text-xs font-mono tabular-nums text-[#6B7280]">
                {filteredFaqs.length}/{faqItems.length}
              </span>
            )}
          </div>

          {filteredFaqs.length === 0 ? (
            <div className="bg-white border border-dashed border-slate-200/80 rounded-2xl p-8 text-center">
              <Search className="w-8 h-8 text-slate-400 mx-auto mb-2.5" />
              <p className="text-sm font-bold text-[#1E3A5F]">{t('helpGuide.noFaqResultsTitle')}</p>
              <p className="text-xs sm:text-sm text-[#4B5563] mt-1">{t('helpGuide.noFaqResultsDesc')}</p>
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="mt-4 px-3.5 py-2 text-xs font-semibold border border-slate-200 rounded-xl text-[#1E3A5F] hover:bg-slate-100 whitespace-nowrap"
              >
                {t('helpGuide.clearSearch')}
              </button>
            </div>
          ) : (
            <div className="bg-white divide-y divide-slate-200/80 border border-slate-200/80 rounded-2xl overflow-hidden shadow-2xs">
              {filteredFaqs.map((item) => {
                const isExpanded = openFaqId === item.id;
                return (
                  <div key={item.id}>
                    <button
                      type="button"
                      aria-expanded={isExpanded}
                      onClick={() => setOpenFaqId(isExpanded ? null : item.id)}
                      className="w-full px-5 py-4 text-left flex items-center justify-between gap-3 hover:bg-[#F8FAFC] transition-colors"
                    >
                      <span className="text-sm font-semibold text-[#1E3A5F]">{item.q}</span>
                      <ChevronDown
                        className={`w-4 h-4 text-[#4B5563] shrink-0 transition-transform duration-150 ${
                          isExpanded ? 'rotate-180 text-[#2563EB]' : ''
                        }`}
                      />
                    </button>
                    {isExpanded && (
                      <div className="px-5 pb-4 pt-1 text-sm text-[#4B5563] leading-relaxed bg-[#F8FAFC]/60">
                        {item.a}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Direct Contact Card */}
        <aside className="xl:col-span-4 space-y-3">
          <div className="hidden xl:block text-sm font-bold text-[#1E3A5F]">&nbsp;</div>
          <section className="p-5 rounded-2xl bg-[#EFF6FF]/70 border border-blue-200 space-y-4 shadow-2xs">
            <div>
              <h2 className="text-sm font-bold text-[#1E3A5F]">{t('support.contactTitle')}</h2>
              <p className="text-xs text-[#4B5563] mt-1 inline-flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5 text-[#2563EB] shrink-0" />
                <span>{t('support.contactHours')}</span>
              </p>
            </div>

            <div className="space-y-2.5 pt-2 border-t border-blue-200/70 text-sm font-semibold text-[#1E3A5F]">
              <a
                href="mailto:bphu245@gmail.com"
                className="flex items-center gap-2.5 px-3 py-2.5 rounded-xl bg-white border border-slate-200/80 hover:border-[#2563EB]/40 hover:text-[#2563EB] transition-colors"
              >
                <Mail className="w-4 h-4 text-[#2563EB] shrink-0" />
                <span className="truncate">bphu245@gmail.com</span>
              </a>
              <div className="flex items-center gap-2.5 px-3 py-2.5 rounded-xl bg-white border border-slate-200/80">
                <Phone className="w-4 h-4 text-[#2563EB] shrink-0" />
                <span className="font-mono tabular-nums">1900 6868</span>
              </div>
            </div>
          </section>
        </aside>
      </div>

      {/* Bottom CTA to Page 2 (/support) */}
      <section className="bg-white border border-slate-200/80 rounded-2xl p-5 shadow-2xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="min-w-0">
          <p className="text-sm font-bold text-[#1E3A5F]">{t('helpGuide.ctaPrompt')}</p>
          <p className="text-xs sm:text-sm text-[#4B5563] mt-0.5">{t('helpGuide.ctaSubtext')}</p>
        </div>
        <button
          type="button"
          onClick={onNavigateToSupport}
          className="px-4 py-2.5 text-sm font-semibold bg-[#2563EB] hover:bg-[#1D4ED8] text-white rounded-xl inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 shadow-sm"
        >
          <MessageSquarePlus className="w-4 h-4 shrink-0" />
          <span>{t('helpGuide.ctaButton')}</span>
          <ArrowRight className="w-4 h-4 shrink-0" />
        </button>
      </section>
    </div>
  );
};
