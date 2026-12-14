import React, { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import {
  THEME_OPTIONS,
  getThemeMeta,
  useTheme,
  type Theme,
  type ThemeOrigin,
} from '../utils/theme';

interface ThemePickerProps {
  onSelectTheme: (theme: Theme, origin?: ThemeOrigin) => void;
  variant?: 'default' | 'panel';
  align?: 'left' | 'right';
}

export const ThemePicker: React.FC<ThemePickerProps> = ({
  onSelectTheme,
  variant = 'default',
  align = 'right',
}) => {
  const current = useTheme();
  const activeMeta = getThemeMeta(current);
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent | TouchEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('touchstart', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('touchstart', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const choose = (next: Theme, e: React.MouseEvent<HTMLButtonElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const origin: ThemeOrigin = {
      x: rect.left + rect.width / 2,
      y: rect.top + rect.height / 2,
    };
    setOpen(false);
    onSelectTheme(next, origin);
  };

  const triggerCls =
    variant === 'panel'
      ? 'h-10 px-2.5 rounded-xl border border-white/20 bg-white/10 text-white hover:bg-white/20 inline-flex items-center gap-2 whitespace-nowrap shrink-0 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-white/60'
      : 'h-9 px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-canvas text-ink hover:border-accent inline-flex items-center gap-2 whitespace-nowrap shrink-0 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-accent';

  return (
    <div ref={wrapRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Color theme: ${activeMeta.label}`}
        title={`Theme: ${activeMeta.label}`}
        className={triggerCls}
      >
        <span
          className="w-4 h-4 rounded-md overflow-hidden border border-black/15 dark:border-white/25 grid grid-cols-2 shrink-0"
          aria-hidden="true"
        >
          <span style={{ backgroundColor: activeMeta.canvasSwatch }} />
          <span style={{ backgroundColor: activeMeta.accentSwatch }} />
        </span>
        <span className="hidden md:inline text-xs font-semibold">{activeMeta.label}</span>
        <ChevronDown
          className={`w-3.5 h-3.5 opacity-70 transition-transform ${open ? 'rotate-180' : ''}`}
        />
      </button>

      {open && (
        <div
          role="menu"
          aria-label="Color theme"
          className={`absolute top-full mt-2 w-64 rounded-2xl border border-slate-200 dark:border-slate-700 bg-surface p-1.5 shadow-xl z-50 ${
            align === 'right' ? 'right-0' : 'left-0'
          }`}
        >
          <div className="px-2.5 pt-1.5 pb-1 text-[10px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
            Color Theme
          </div>
          <div className="space-y-0.5">
            {THEME_OPTIONS.map((opt) => {
              const selected = opt.id === current;
              return (
                <button
                  key={opt.id}
                  type="button"
                  role="menuitemradio"
                  aria-checked={selected}
                  onClick={(e) => choose(opt.id, e)}
                  className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-left transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                    selected
                      ? 'bg-accent-soft text-primary'
                      : 'text-ink hover:bg-slate-100 dark:hover:bg-slate-800/80'
                  }`}
                >
                  <span
                    className="w-7 h-7 rounded-lg overflow-hidden border border-black/10 dark:border-white/15 shrink-0 flex flex-col"
                    aria-hidden="true"
                  >
                    <span className="flex-1 w-full" style={{ backgroundColor: opt.canvasSwatch }} />
                    <span className="h-2.5 w-full" style={{ backgroundColor: opt.accentSwatch }} />
                  </span>
                  <span className="flex-1 min-w-0">
                    <span className="block text-xs font-bold whitespace-nowrap truncate">
                      {opt.label}
                    </span>
                    <span className="block text-[11px] text-slate-500 dark:text-slate-400 truncate">
                      {opt.subtitle}
                    </span>
                  </span>
                  {selected && <Check className="w-4 h-4 text-primary shrink-0" />}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
