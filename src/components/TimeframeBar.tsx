import React from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { addDays, dhakaMonth, dhakaToday, weekRangeOf, type TimeframeMode } from '../utils/ledger';

import { DatePicker, MonthPicker } from './DatePicker';
interface Props {
  mode: TimeframeMode;
  onModeChange: (m: TimeframeMode) => void;
  anchorDate: string;
  onAnchorDateChange: (d: string) => void;
  anchorMonth: string;
  onAnchorMonthChange: (ym: string) => void;
  anchorYear: string;
  onAnchorYearChange: (y: string) => void;
  customFrom: string;
  customTo: string;
  onCustomChange: (from: string, to: string) => void;
  rangeLabel: string;
  allDates?: { active: boolean; onSelect: () => void };
}

function stepMonth(ym: string, delta: number): string {
  const [y, m] = ym.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}`;
}

const chipBase = 'px-3 py-1.5 rounded-lg border text-xs font-semibold transition-colors whitespace-nowrap';
const chipOn =
  'bg-accent-soft dark:bg-brand-950/50 border-accent-border dark:border-brand-700 text-primary';
const chipOff =
  'bg-surface border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white';

export const TimeframeBar: React.FC<Props> = ({
  mode,
  onModeChange,
  anchorDate,
  onAnchorDateChange,
  anchorMonth,
  onAnchorMonthChange,
  anchorYear,
  onAnchorYearChange,
  customFrom,
  customTo,
  onCustomChange,
  rangeLabel,
  allDates,
}) => {
  const all = Boolean(allDates?.active);
  const today = dhakaToday();
  const yesterday = addDays(today, -1);
  const thisMonth = dhakaMonth();
  const lastMonth = stepMonth(thisMonth, -1);
  const thisYear = today.slice(0, 4);
  const sameWeek = weekRangeOf(anchorDate).from === weekRangeOf(today).from;

  const chips: { id: string; label: string; active: boolean; apply: () => void }[] = [
    {
      id: 'today',
      label: 'Today',
      active: mode === 'daily' && anchorDate === today,
      apply: () => {
        onModeChange('daily');
        onAnchorDateChange(today);
      },
    },
    {
      id: 'yesterday',
      label: 'Yesterday',
      active: mode === 'daily' && anchorDate === yesterday,
      apply: () => {
        onModeChange('daily');
        onAnchorDateChange(yesterday);
      },
    },
    {
      id: 'week',
      label: 'This week',
      active: mode === 'weekly' && sameWeek,
      apply: () => {
        onModeChange('weekly');
        onAnchorDateChange(today);
      },
    },
    {
      id: 'month',
      label: 'This month',
      active: mode === 'monthly' && anchorMonth === thisMonth,
      apply: () => {
        onModeChange('monthly');
        onAnchorMonthChange(thisMonth);
      },
    },
    {
      id: 'lastMonth',
      label: 'Last month',
      active: mode === 'monthly' && anchorMonth === lastMonth,
      apply: () => {
        onModeChange('monthly');
        onAnchorMonthChange(lastMonth);
      },
    },
    {
      id: 'year',
      label: 'This year',
      active: mode === 'yearly' && anchorYear === thisYear,
      apply: () => {
        onModeChange('yearly');
        onAnchorYearChange(thisYear);
      },
    },
    {
      id: 'custom',
      label: 'Choose dates',
      active: mode === 'custom',
      apply: () => onModeChange('custom'),
    },
  ];

  const step = (dir: -1 | 1) => {
    if (mode === 'daily') onAnchorDateChange(addDays(anchorDate, dir));
    else if (mode === 'weekly') onAnchorDateChange(addDays(anchorDate, dir * 7));
    else if (mode === 'monthly') onAnchorMonthChange(stepMonth(anchorMonth, dir));
    else if (mode === 'yearly') onAnchorYearChange(String((Number(anchorYear) || 2026) + dir));
  };

  const arrowCls =
    'w-7 h-7 grid place-items-center rounded-lg text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white transition-colors';
  const inputCls = 'text-xs font-semibold text-ink bg-transparent focus:outline-none tabular-nums';

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-1.5">
        {allDates && (
          <button
            type="button"
            onClick={allDates.onSelect}
            aria-pressed={all}
            className={`${chipBase} ${all ? chipOn : chipOff}`}
          >
            All dates
          </button>
        )}
        {chips.map((c) => (
          <button
            key={c.id}
            type="button"
            onClick={c.apply}
            aria-pressed={!all && c.active}
            className={`${chipBase} ${!all && c.active ? chipOn : chipOff}`}
          >
            {c.label}
          </button>
        ))}
      </div>

      {all ? (
        <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Showing entries from every date.</p>
      ) : mode === 'custom' ? (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <label className="inline-flex items-center gap-1.5 bg-surface border border-slate-200 dark:border-slate-700 rounded-xl px-2.5 py-1.5">
            <span className="text-slate-500 dark:text-slate-400 font-medium">From</span>
            <DatePicker value={customFrom} onChange={(v) => onCustomChange(v, customTo)} ariaLabel="From date" className={`${inputCls} !w-auto`} />
          </label>
          <label className="inline-flex items-center gap-1.5 bg-surface border border-slate-200 dark:border-slate-700 rounded-xl px-2.5 py-1.5">
            <span className="text-slate-500 dark:text-slate-400 font-medium">To</span>
            <DatePicker value={customTo} onChange={(v) => onCustomChange(customFrom, v)} ariaLabel="To date" className={`${inputCls} !w-auto`} />
          </label>
          <span className="font-medium text-slate-500 dark:text-slate-400">{rangeLabel}</span>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center gap-1.5 bg-surface border border-slate-200 dark:border-slate-700 rounded-xl px-2 py-1">
            <button type="button" onClick={() => step(-1)} aria-label="Previous period" className={arrowCls}>
              <ChevronLeft className="w-4 h-4" />
            </button>

            {mode === 'monthly' ? (
              <MonthPicker
                value={anchorMonth}
                onChange={(v) => v && onAnchorMonthChange(v)}
                ariaLabel="Select month"
                className={`${inputCls} px-1`}
              />
            ) : mode === 'yearly' ? (
              <input
                type="number"
                min={2020}
                max={2099}
                value={anchorYear}
                onChange={(e) => onAnchorYearChange(e.target.value)}
                aria-label="Select year"
                className={`w-20 text-center ${inputCls}`}
              />
            ) : mode === 'daily' ? (
              <DatePicker
                value={anchorDate}
                onChange={(v) => v && onAnchorDateChange(v)}
                ariaLabel="Select date"
                className={`${inputCls} px-1`}
              />
            ) : (
              <span className="px-2 text-xs font-semibold text-ink tabular-nums">{rangeLabel}</span>
            )}

            <button type="button" onClick={() => step(1)} aria-label="Next period" className={arrowCls}>
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
          {mode !== 'weekly' && <span className="text-xs font-medium text-slate-500 dark:text-slate-400">{rangeLabel}</span>}
        </div>
      )}
    </div>
  );
};
