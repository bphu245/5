import React from 'react';
import { useTranslation } from '../i18n/index.tsx';

export const HeroIllustration: React.FC = () => {
  const { t } = useTranslation();

  return (
    <div className="w-full flex items-center justify-center">
      <svg
        viewBox="0 0 560 400"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className="w-full max-w-[520px] h-auto select-none"
        role="img"
        aria-label={t('auth.hero.illustrationAlt')}
      >
        {/* Soft pastel backdrop shapes */}
        <circle cx="280" cy="205" r="165" fill="#EFF6FF" />
        <ellipse cx="145" cy="145" rx="68" ry="62" fill="#FEF3C7" fillOpacity="0.65" />
        <ellipse cx="425" cy="160" rx="64" ry="58" fill="#DCFCE7" fillOpacity="0.7" />
        <ellipse cx="395" cy="285" rx="76" ry="52" fill="#FFEDD5" fillOpacity="0.75" />

        {/* Soft pastel clouds */}
        <path
          d="M74 102C74 91.5066 82.5066 83 93 83C97.8 83 102.18 84.78 105.52 87.72C108.92 81.9 115.23 78 122.45 78C133.24 78 142 86.75 142 97.55C142 98.18 141.97 98.81 141.91 99.43C147.02 101.24 150.7 106.11 150.7 111.84C150.7 119.1 144.81 125 137.55 125H86C79.3726 125 74 119.627 74 113V102Z"
          fill="#FFFFFF"
        />
        <path
          d="M412 88C412 80.268 418.268 74 426 74C429.7 74 433.07 75.43 435.58 77.77C438.28 73.11 443.32 70 449.1 70C457.72 70 464.7 76.98 464.7 85.6C464.7 86.11 464.68 86.61 464.63 87.11C468.71 88.55 471.65 92.44 471.65 97.02C471.65 102.81 466.95 107.5 461.15 107.5H421.5C416.253 107.5 412 103.247 412 98V88Z"
          fill="#FFFFFF"
        />

        {/* Floating Idea Lightbulb (top-left) */}
        <g transform="translate(86, 124)">
          <rect x="0" y="0" width="66" height="66" rx="20" fill="#FFFFFF" stroke="#FDE68A" strokeWidth="2.5" />
          <path d="M33 15V11M18.5 21L15.7 18.2M47.5 21L50.3 18.2" stroke="#F59E0B" strokeWidth="2.5" strokeLinecap="round" />
          <path
            d="M33 19C26.9249 19 22 23.9249 22 30C22 33.86 24.02 37.26 27.06 39.21C27.64 39.58 28 40.22 28 40.91V43C28 44.6569 29.3431 46 31 46H35C36.6569 46 38 44.6569 38 43V40.91C38 40.22 38.36 39.58 38.94 39.21C41.98 37.26 44 33.86 44 30C44 23.9249 39.0751 19 33 19Z"
            fill="#FDE047"
            stroke="#D97706"
            strokeWidth="2.2"
          />
          <path d="M29.5 50H36.5" stroke="#D97706" strokeWidth="2.4" strokeLinecap="round" />
        </g>

        {/* Floating Study Clock (top-right) */}
        <g transform="translate(402, 114)">
          <rect x="0" y="0" width="72" height="72" rx="22" fill="#FFFFFF" stroke="#A7F3D0" strokeWidth="2.5" />
          <circle cx="36" cy="37" r="19" fill="#ECFDF5" stroke="#10B981" strokeWidth="2.4" />
          <path d="M36 27V37L43 41" stroke="#059669" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M28 16H44" stroke="#10B981" strokeWidth="2.6" strokeLinecap="round" />
        </g>

        {/* Floating Pastel Stars */}
          <path
            d="M168 72L171.6 80.3L180.5 81.2L173.8 87.2L175.8 96L168 91.4L160.2 96L162.2 87.2L155.5 81.2L164.4 80.3L168 72Z"
            fill="#C9A961"
          />
          <path
            d="M366 66L368.7 72.2L375.4 72.9L370.4 77.4L371.9 84L366 80.5L360.1 84L361.6 77.4L356.6 72.9L363.3 72.2L366 66Z"
            fill="#FB923C"
          />
          <path
            d="M466 236L468.5 241.8L474.7 242.4L470 246.6L471.4 252.8L466 249.6L460.6 252.8L462 246.6L457.3 242.4L463.5 241.8L466 236Z"
            fill="#2563EB"
          />

        {/* Student Character behind the desk */}
        <g>
          {/* Chair back */}
          <rect x="220" y="182" width="120" height="106" rx="28" fill="#BFDBFE" />
          {/* Torso / Sweater */}
          <path
            d="M198 292C198 250 232 224 280 224C328 224 362 250 362 292V304H198V292Z"
            fill="#1E3A5F"
          />
          {/* Collar */}
          <path d="M260 225C268 237 292 237 300 225" stroke="#FFFFFF" strokeWidth="4" strokeLinecap="round" />

          {/* Neck & Head */}
          <rect x="268" y="196" width="24" height="28" rx="12" fill="#FCD5B5" />
          <circle cx="280" cy="162" r="44" fill="#FCD5B5" />
          {/* Hair */}
          <path
            d="M236 156C236 128 256 112 280 112C306 112 324 128 324 156C315 142 301 136 286 138C268 140 250 144 236 156Z"
            fill="#1F2937"
          />
          <circle cx="236" cy="164" r="7" fill="#FCD5B5" />
          <circle cx="324" cy="164" r="7" fill="#FCD5B5" />
          {/* Happy Eyes & Smile */}
          <circle cx="264" cy="162" r="4" fill="#1F2937" />
          <circle cx="296" cy="162" r="4" fill="#1F2937" />
          <circle cx="253" cy="172" r="6" fill="#FCA5A5" fillOpacity="0.65" />
          <circle cx="307" cy="172" r="6" fill="#FCA5A5" fillOpacity="0.65" />
          <path d="M269 178C275 186 285 186 291 178" stroke="#1F2937" strokeWidth="3.2" strokeLinecap="round" />
        </g>

        {/* Study Desk */}
        <rect x="86" y="302" width="388" height="18" rx="9" fill="#E2E8F0" />
        <rect x="74" y="294" width="412" height="14" rx="7" fill="#FFFFFF" stroke="#CBD5E1" strokeWidth="2" />

        {/* Stacked Books on Left Side of Desk */}
        <g transform="translate(106, 250)">
          <rect x="0" y="26" width="76" height="18" rx="6" fill="#FB923C" />
          <rect x="8" y="31" width="44" height="4" rx="2" fill="#FFEDD5" />
          <rect x="6" y="8" width="68" height="18" rx="6" fill="#34D399" />
          <rect x="14" y="13" width="40" height="4" rx="2" fill="#ECFDF5" />
        </g>

        {/* Laptop / Tablet Quiz Screen in Center */}
        <g transform="translate(198, 206)">
          <rect x="0" y="0" width="164" height="92" rx="16" fill="#FFFFFF" stroke="#93C5FD" strokeWidth="3" />
          {/* Quiz lines on tablet */}
          <rect x="16" y="16" width="84" height="8" rx="4" fill="#CBD5E1" />
          <rect x="16" y="32" width="132" height="14" rx="6" fill="#EFF6FF" />
          <circle cx="26" cy="39" r="3.5" fill="#93C5FD" />
          <rect x="16" y="52" width="132" height="14" rx="6" fill="#ECFDF5" stroke="#34D399" strokeWidth="1.5" />
          <path d="M23 59L25.5 61.5L30.5 56.5" stroke="#059669" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          <rect x="35" y="57" width="64" height="4" rx="2" fill="#6EE7B7" />
          <rect x="16" y="72" width="132" height="12" rx="6" fill="#F8FAFC" />
          {/* Laptop base */}
          <path d="M-12 92H176L168 98H-4L-12 92Z" fill="#93C5FD" />
        </g>

        {/* Open Notebook & Pencil on Right Side of Desk */}
        <g transform="translate(382, 260)">
          <path
            d="M0 10C0 4.47715 4.47715 0 10 0H32C35.3137 0 38 2.68629 38 6V34H8C3.58172 34 0 30.4183 0 26V10Z"
            fill="#FBF6EA"
            stroke="#C9A961"
            strokeWidth="2"
          />
          <path
            d="M76 10C76 4.47715 71.5228 0 66 0H44C40.6863 0 38 2.68629 38 6V34H68C72.4183 34 76 30.4183 76 26V10Z"
            fill="#FFFDF7"
            stroke="#C9A961"
            strokeWidth="2"
          />
          {/* Pencil */}
          <g transform="translate(46, -12) rotate(26)">
            <rect x="0" y="0" width="8" height="34" rx="3" fill="#F97316" />
            <polygon points="0,34 8,34 4,42" fill="#FDE68A" />
            <circle cx="4" cy="40" r="1.2" fill="#1F2937" />
          </g>
        </g>

        {/* Cheerful Ribbon Badge (bottom-right) */}
        <g transform="translate(418, 314)">
          <rect x="0" y="0" width="94" height="36" rx="18" fill="#FFFFFF" stroke="#FED7AA" strokeWidth="2" />
          <circle cx="20" cy="18" r="10" fill="#FFEDD5" />
          <path d="M16.5 18.2L19 20.7L24 15.5" stroke="#EA580C" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
          <rect x="36" y="13" width="44" height="5" rx="2.5" fill="#FDBA74" />
          <rect x="36" y="21" width="30" height="4" rx="2" fill="#E2E8F0" />
        </g>
      </svg>
    </div>
  );
};
