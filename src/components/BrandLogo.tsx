import React from 'react';
import { withBasePath } from '../lib/basePath.ts';

interface BrandLogoProps {
  size?: 'sm' | 'md';
  showSubtitle?: boolean;
  collapsed?: boolean;
  dark?: boolean;
}

export const BrandLogo: React.FC<BrandLogoProps> = ({
  size = 'md',
  showSubtitle = false,
  collapsed = false,
  dark = false,
}) => {
  const imgSize = size === 'sm' ? 'w-11 h-11' : 'w-11 h-11';
  const textSize = size === 'sm' ? 'text-lg sm:text-[19px]' : 'text-xl sm:text-[22px]';

  return (
    <span className="inline-flex items-center gap-2.5 select-none whitespace-nowrap shrink-0 min-w-0">
      <img
        src={withBasePath('/assets/logo-ntpexion.png')}
        alt="NTPEXION"
        className={`${imgSize} rounded-full object-contain shrink-0 bg-white/95 ring-1 ring-[#C9A961]/35 drop-shadow-[0_2px_6px_rgba(30,58,95,0.16)]`}
      />
      {!collapsed && (
        <span className="inline-flex flex-col min-w-0">
          <span
            className={`font-display ${textSize} font-extrabold tracking-[0.04em] leading-none ${
              dark ? 'text-white' : 'text-[#1E3A5F]'
            }`}
          >
            NTP<span className={dark ? 'text-[#93C5FD]' : 'text-[#2563EB]'}>EXION</span>
          </span>
          {showSubtitle && (
            <span
              className={`text-[10.5px] font-semibold tracking-[0.03em] leading-tight mt-1 truncate ${
                dark ? 'text-[#E7D4A3]' : 'text-[#1E3A5F]/75'
              }`}
            >
              Global Education Programs
            </span>
          )}
        </span>
      )}
    </span>
  );
};
