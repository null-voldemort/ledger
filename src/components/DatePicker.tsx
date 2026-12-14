import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react';
import { dhakaToday, formatShortDate, monthRangeOf } from '../utils/ledger';

/**
 * Themed single-date and month pickers. They share the look of DateRangeButton and replace the
 * browser's native <input type="date"> / <input type="month"> everywhere in the app. The popover is
 * rendered in a portal with fixed positioning so modals and scroll areas never clip it.
 */

const WEEKDAYS = ['Sa', 'Su', 'Mo', 'Tu', 'We', 'Th', 'Fr'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const pad = (n: number) => String(n).padStart(2, '0');

function shiftMonth(ym: string, delta: number): string {
  const [y, m] = ym.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}`;
}

function monthCells(ym: string): (string | null)[] {
  const [y, m] = ym.split('-').map(Number);
  const lead = (new Date(Date.UTC(y, m - 1, 1)).getUTCDay() + 1) % 7;
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const cells: (string | null)[] = Array(lead).fill(null);
  for (let d = 1; d <= days; d++) cells.push(`${y}-${pad(m)}-${pad(d)}`);
  while (cells.length < 42) cells.push(null);
  return cells;
}

const navBtn =
  'w-7 h-7 grid place-items-center rounded-lg text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white transition-colors';
const linkBtn =
  'px-2 py-1 rounded-md text-[11px] font-semibold text-primary hover:bg-accent-soft dark:hover:bg-primary/20 transition-colors';
const titleBtn =
  'px-2 py-1 rounded-lg text-xs font-bold text-ink hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors';

/** Shared trigger + portal popover shell. */
const PickerShell: React.FC<{
  className?: string;
  ariaLabel?: string;
  label: string;
  empty: boolean;
  required?: boolean;
  hasValue: boolean;
  title: string;
  disabled?: boolean;
  renderPanel: (close: () => void) => React.ReactNode;
}> = ({ className = '', ariaLabel, label, empty, required, hasValue, title, disabled, renderPanel }) => {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top?: number; bottom?: number; left: number } | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const popRef = useRef<HTMLDivElement>(null);
  const btnRef = useRef<HTMLButtonElement>(null);

  const place = useCallback(() => {
    const r = btnRef.current?.getBoundingClientRect();
    if (!r) return;
    const width = 288;
    const left = Math.max(8, Math.min(r.left, window.innerWidth - width - 8));
    const below = window.innerHeight - r.bottom;
    // Flip above the trigger when there is not enough room below (popover is ~330px tall).
    if (below < 340 && r.top > below) setPos({ bottom: window.innerHeight - r.top + 6, left });
    else setPos({ top: r.bottom + 6, left });
  }, []);

  useLayoutEffect(() => {
    if (open) place();
  }, [open, place]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (wrapRef.current?.contains(t) || popRef.current?.contains(t)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        e.preventDefault();
        setOpen(false);
        btnRef.current?.focus();
      }
    };
    const onMove = () => place();
    document.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('resize', onMove);
    window.addEventListener('scroll', onMove, true);
    return () => {
      document.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('resize', onMove);
      window.removeEventListener('scroll', onMove, true);
    };
  }, [open, place]);

  return (
    <div ref={wrapRef} className={`relative min-w-0 ${/\bw-full\b/.test(className) ? 'w-full' : ''}`}>
      <button
        ref={btnRef}
        type="button"
        disabled={disabled}
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={ariaLabel}
        title={title}
        className={`${className} flex items-center gap-1.5 text-left transition-colors hover:bg-surface dark:hover:bg-slate-800 ${open ? '!border-accent' : ''}`}
      >
        <CalendarDays className="w-3.5 h-3.5 shrink-0 text-primary" />
        <span className={`flex-1 min-w-0 truncate tabular-nums ${empty ? 'text-slate-400 dark:text-slate-500 font-normal' : ''}`}>{label}</span>
      </button>
      {required && (
        // Keeps native "required" form validation working with the custom picker.
        <input
          tabIndex={-1}
          aria-hidden
          required
          value={hasValue ? '1' : ''}
          onChange={() => undefined}
          className="absolute left-0 bottom-0 w-full h-px opacity-0 pointer-events-none"
        />
      )}
      {open && pos &&
        createPortal(
          <div
            ref={popRef}
            role="dialog"
            aria-label={title}
            style={{ position: 'fixed', top: pos.top, bottom: pos.bottom, left: pos.left }}
            className="z-[1000] w-72 rounded-2xl border border-slate-200 dark:border-slate-700 bg-surface p-3 shadow-xl"
          >
            {renderPanel(() => setOpen(false))}
          </div>,
          document.body,
        )}
    </div>
  );
};

interface DatePickerProps {
  value: string;
  onChange: (value: string) => void;
  className?: string;
  ariaLabel?: string;
  required?: boolean;
  min?: string;
  max?: string;
  placeholder?: string;
  disabled?: boolean;
}

export const DatePicker: React.FC<DatePickerProps> = ({
  value,
  onChange,
  className,
  ariaLabel,
  required,
  min,
  max,
  placeholder = 'Select date',
  disabled,
}) => {
  const today = dhakaToday();
  const [view, setView] = useState<'days' | 'months'>('days');
  const [viewMonth, setViewMonth] = useState((value || today).slice(0, 7));
  const thisMonth = today.slice(0, 7);
  useEffect(() => {
    setViewMonth((value || today).slice(0, 7));
    setView('days');
  }, [value, today]);

  return (
    <PickerShell
      className={className}
      ariaLabel={ariaLabel}
      label={value ? formatShortDate(value) : placeholder}
      empty={!value}
      required={required}
      hasValue={Boolean(value)}
      title="Choose a date"
      disabled={disabled}
      renderPanel={(close) => {
        const viewYear = Number(viewMonth.slice(0, 4));
        const pick = (d: string) => {
          onChange(d);
          close();
        };
        const body = view === 'days' ? (
          <>
            <div className="flex items-center justify-between mb-1.5">
              <button type="button" onClick={() => setViewMonth(shiftMonth(viewMonth, -1))} aria-label="Previous month" className={navBtn}>
                <ChevronLeft className="w-4 h-4" />
              </button>
              <button type="button" onClick={() => setView('months')} title="Pick a month or year" className={titleBtn}>
                {monthRangeOf(viewMonth).label}
              </button>
              <button type="button" onClick={() => setViewMonth(shiftMonth(viewMonth, 1))} aria-label="Next month" className={navBtn}>
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-7 text-center text-[10px] font-bold uppercase tracking-wide text-slate-400 dark:text-slate-500 mb-0.5">
              {WEEKDAYS.map((w) => (
                <span key={w} className="py-1">{w}</span>
              ))}
            </div>
            <div className="grid grid-cols-7 gap-y-0.5">
              {monthCells(viewMonth).map((d, i) => {
                if (!d) return <span key={`e${i}`} className="h-8" />;
                const blocked = Boolean((min && d < min) || (max && d > max));
                return (
                  <button
                    key={d}
                    type="button"
                    disabled={blocked}
                    onClick={() => pick(d)}
                    className={`h-8 text-[11px] font-semibold tabular-nums rounded-lg transition-colors ${
                      d === value
                        ? 'bg-primary text-on-primary'
                        : blocked
                          ? 'text-slate-300 dark:text-slate-600 cursor-not-allowed'
                          : `text-ink hover:bg-slate-100 dark:hover:bg-slate-800 ${d === today ? 'ring-1 ring-inset ring-accent/60' : ''}`
                    }`}
                  >
                    {Number(d.slice(8))}
                  </button>
                );
              })}
            </div>
          </>
        ) : (
          <>
            <div className="flex items-center justify-between mb-2">
              <button type="button" onClick={() => setViewMonth(shiftMonth(viewMonth, -12))} aria-label="Previous year" className={navBtn}>
                <ChevronLeft className="w-4 h-4" />
              </button>
              <button type="button" onClick={() => setView('days')} title="Back to days" className={titleBtn}>
                {viewYear}
              </button>
              <button type="button" onClick={() => setViewMonth(shiftMonth(viewMonth, 12))} aria-label="Next year" className={navBtn}>
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              {MONTHS.map((name, i) => {
                const ym = `${viewYear}-${pad(i + 1)}`;
                return (
                  <button
                    key={ym}
                    type="button"
                    onClick={() => {
                      setViewMonth(ym);
                      setView('days');
                    }}
                    className={`h-9 rounded-lg text-xs font-semibold transition-colors ${
                      ym === viewMonth
                        ? 'bg-primary text-on-primary'
                        : `text-ink hover:bg-slate-100 dark:hover:bg-slate-800 ${ym === thisMonth ? 'ring-1 ring-inset ring-accent/60' : ''}`
                    }`}
                  >
                    {name}
                  </button>
                );
              })}
            </div>
          </>
        );
        return (
          <>
            {body}
            <div className="mt-2 pt-2 border-t border-slate-100 dark:border-slate-700/80 flex items-center justify-between">
              <button type="button" onClick={() => pick(today)} className={linkBtn}>
                Today
              </button>
              {!required && value && (
                <button
                  type="button"
                  onClick={() => {
                    onChange('');
                    close();
                  }}
                  className={linkBtn}
                >
                  Clear
                </button>
              )}
            </div>
          </>
        );
      }}
    />
  );
};

interface MonthPickerProps {
  /** YYYY-MM */
  value: string;
  onChange: (value: string) => void;
  className?: string;
  ariaLabel?: string;
  required?: boolean;
  placeholder?: string;
  disabled?: boolean;
}

export const MonthPicker: React.FC<MonthPickerProps> = ({
  value,
  onChange,
  className,
  ariaLabel,
  required,
  placeholder = 'Select month',
  disabled,
}) => {
  const today = dhakaToday();
  const thisMonth = today.slice(0, 7);
  const [year, setYear] = useState(Number((value || thisMonth).slice(0, 4)));
  useEffect(() => {
    setYear(Number((value || thisMonth).slice(0, 4)));
  }, [value, thisMonth]);

  return (
    <PickerShell
      className={className}
      ariaLabel={ariaLabel}
      label={value ? monthRangeOf(value).label : placeholder}
      empty={!value}
      required={required}
      hasValue={Boolean(value)}
      title="Choose a month"
      disabled={disabled}
      renderPanel={(close) => (
        <>
          <div className="flex items-center justify-between mb-2">
            <button type="button" onClick={() => setYear((y) => y - 1)} aria-label="Previous year" className={navBtn}>
              <ChevronLeft className="w-4 h-4" />
            </button>
            <span className="px-2 py-1 text-xs font-bold text-ink tabular-nums">{year}</span>
            <button type="button" onClick={() => setYear((y) => y + 1)} aria-label="Next year" className={navBtn}>
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
          <div className="grid grid-cols-3 gap-1.5">
            {MONTHS.map((name, i) => {
              const ym = `${year}-${pad(i + 1)}`;
              return (
                <button
                  key={ym}
                  type="button"
                  onClick={() => {
                    onChange(ym);
                    close();
                  }}
                  className={`h-9 rounded-lg text-xs font-semibold transition-colors ${
                    ym === value
                      ? 'bg-primary text-on-primary'
                      : `text-ink hover:bg-slate-100 dark:hover:bg-slate-800 ${ym === thisMonth ? 'ring-1 ring-inset ring-accent/60' : ''}`
                  }`}
                >
                  {name}
                </button>
              );
            })}
          </div>
          <div className="mt-2 pt-2 border-t border-slate-100 dark:border-slate-700/80 flex items-center justify-center">
            <button
              type="button"
              onClick={() => {
                onChange(thisMonth);
                close();
              }}
              className={linkBtn}
            >
              This month
            </button>
          </div>
        </>
      )}
    />
  );
};
