import React from 'react';

export const DevelopedBy: React.FC<{ className?: string; tone?: 'light' | 'dark' }> = ({ className = '', tone }) => {
  const isDark = tone === 'dark';
  return (
    <footer
      className={`no-print flex items-center justify-center gap-2 py-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] text-xs ${
        tone
          ? (isDark ? 'text-slate-400' : 'text-slate-500')
          : 'text-slate-500 dark:text-slate-400'
      } ${className}`}
    >
      <span>Developed by</span>
      <span
        className={`font-display text-sm font-bold tracking-tight leading-none ${
          tone
            ? (isDark ? 'text-[#F8FAFC]' : 'text-primary')
            : 'text-primary'
        }`}
      >
        Pace IT
      </span>
    </footer>
  );
};
