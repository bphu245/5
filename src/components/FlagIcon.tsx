import React from 'react';
import type { AppLanguage } from '../types.ts';

interface FlagIconProps {
  code: AppLanguage;
  className?: string;
}

export const FlagIcon: React.FC<FlagIconProps> = ({ code, className = '' }) => {
  return (
    <span
      aria-hidden="true"
      className={`inline-flex items-center justify-center w-[20px] h-[14px] rounded-[3.5px] overflow-hidden ring-1 ring-inset ring-black/15 dark:ring-white/20 shadow-[0_1px_2px_rgba(15,23,42,0.12)] shrink-0 ${className}`}
    >
      {code === 'vi' ? (
        <svg viewBox="0 0 30 21" className="w-full h-full block" xmlns="http://www.w3.org/2000/svg">
          <rect width="30" height="21" fill="#DA251D" />
          <polygon
            fill="#FFCD00"
            points="15,5.8 16.09,9.14 19.61,9.14 16.76,11.21 17.85,14.56 15,12.49 12.15,14.56 13.24,11.21 10.39,9.14 13.91,9.14"
          />
        </svg>
      ) : code === 'en' ? (
        <svg viewBox="0 0 30 21" className="w-full h-full block" xmlns="http://www.w3.org/2000/svg">
          <rect width="30" height="21" fill="#012169" />
          <path d="M0,0 L30,21 M30,0 L0,21" stroke="#FFFFFF" strokeWidth="4.2" />
          <path d="M0,0 L30,21 M30,0 L0,21" stroke="#C8102E" strokeWidth="1.8" />
          <path d="M15,0 V21 M0,10.5 H30" stroke="#FFFFFF" strokeWidth="6.4" />
          <path d="M15,0 V21 M0,10.5 H30" stroke="#C8102E" strokeWidth="3.8" />
        </svg>
      ) : (
        <svg viewBox="0 0 30 21" className="w-full h-full block" xmlns="http://www.w3.org/2000/svg">
          <rect width="30" height="21" fill="#AA151B" />
          <rect y="5.25" width="30" height="10.5" fill="#F1BF00" />
          {/* Simplified Coat of Arms */}
          <g transform="translate(6.2, 7.1)">
            <rect x="1.8" y="0" width="2.8" height="1.1" rx="0.4" fill="#B8860B" />
            <rect x="0.3" y="1.4" width="0.8" height="4.8" rx="0.2" fill="#9CA3AF" />
            <rect x="5.3" y="1.4" width="0.8" height="4.8" rx="0.2" fill="#9CA3AF" />
            <path
              d="M1.4,1.3 H5.0 V4.2 C5.0,5.4 3.2,6.4 3.2,6.4 C3.2,6.4 1.4,5.4 1.4,4.2 Z"
              fill="#AA151B"
              stroke="#7C2D12"
              strokeWidth="0.35"
            />
            <rect x="3.2" y="1.4" width="1.7" height="1.8" fill="#FDE68A" />
            <circle cx="3.2" cy="3.8" r="0.6" fill="#2563EB" />
          </g>
        </svg>
      )}
    </span>
  );
};
