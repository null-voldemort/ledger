import React, { useEffect, useMemo, useState } from 'react';
import {
  Calendar,
  CalendarDays,
  CalendarRange,
  ChevronLeft,
  ChevronRight,
  Download,
  FileSpreadsheet,
  FileText,
  Lock,
  X,
} from 'lucide-react';
import type { PeriodLock } from '../types';
import {
  addDays,
  dhakaMonth,
  dhakaToday,
  formatShortDate,
  monthRangeOf,
  shiftMonthKey,
  weekRangeOf,
  yearRangeOf,
} from '../utils/ledger';
import { formatBDT } from '../utils/money';
import { exportStatementPdf } from '../utils/exportLedger';
import {
  downloadStatementExcel,
  downloadTransactionCsv,
  loadPeriodSummary,
  type PeriodSummaryResponse,
} from '../utils/cloud';
import { ScrollLock } from './ScrollLock';

import { DatePicker, MonthPicker } from './DatePicker';
export type StatementMode = 'month' | 'range' | 'year';
export type StatementFormat = 'pdf' | 'excel' | 'csv';

interface Props {
  isOpen: boolean;
  initialFrom: string;
  initialTo: string;
  locks: PeriodLock[];
  userName?: string;
  onClose: () => void;
  onToast: (msg: string) => void;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const INK = 'text-ink';
const MUTED = 'text-slate-500 dark:text-slate-400';

export const StatementDownloadModal: React.FC<Props> = ({
  isOpen,
  initialFrom,
  initialTo,
  locks,
  userName,
  onClose,
  onToast,
}) => {
  const today = dhakaToday();
  const thisMonth = dhakaMonth();
  const lastMonth = shiftMonthKey(thisMonth, -1);
  const currentYear = Number(today.slice(0, 4)) || 2026;

  const [mode, setMode] = useState<StatementMode>('month');
  const [selectedMonth, setSelectedMonth] = useState<string>(thisMonth);
  const [monthPickerYear, setMonthPickerYear] = useState<number>(currentYear);
  const [fromDate, setFromDate] = useState<string>(initialFrom);
  const [toDate, setToDate] = useState<string>(initialTo);
  const [selectedYear, setSelectedYear] = useState<number>(currentYear);
  const [format, setFormat] = useState<StatementFormat>('pdf');

  const [preview, setPreview] = useState<PeriodSummaryResponse | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [loadedCount, setLoadedCount] = useState<number | null>(null);
  const [error, setError] = useState('');

  // Sync defaults whenever the modal opens
  useEffect(() => {
    if (!isOpen) return;
    setError('');
    setLoadedCount(null);
    setFormat('pdf');

    const ym = initialFrom.slice(0, 7);
    const wholeMonth = /^\d{4}-\d{2}$/.test(ym) ? monthRangeOf(ym) : null;
    const yr = initialFrom.slice(0, 4);

    if (wholeMonth && wholeMonth.from === initialFrom && wholeMonth.to === initialTo) {
      setMode('month');
      setSelectedMonth(ym);
      setMonthPickerYear(Number(ym.slice(0, 4)) || currentYear);
    } else if (/^\d{4}$/.test(yr) && initialFrom === `${yr}-01-01` && initialTo === `${yr}-12-31`) {
      setMode('year');
      setSelectedYear(Number(yr) || currentYear);
    } else {
      setMode('range');
    }
    setFromDate(initialFrom);
    setToDate(initialTo);
  }, [isOpen, initialFrom, initialTo, currentYear]);

  // Escape key handler
  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !downloading) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, downloading, onClose]);

  const resolved = useMemo(() => {
    if (mode === 'month') {
      const safeMonth = /^\d{4}-\d{2}$/.test(selectedMonth) ? selectedMonth : thisMonth;
      const r = monthRangeOf(safeMonth);
      return { from: r.from, to: r.to, label: r.label, monthKey: safeMonth, valid: true };
    }
    if (mode === 'year') {
      const yStr = String(selectedYear || currentYear);
      const r = yearRangeOf(yStr);
      return { from: r.from, to: r.to, label: r.label, monthKey: '', valid: true };
    }
    const valid = Boolean(fromDate && toDate && fromDate <= toDate);
    if (!valid) {
      return { from: fromDate, to: toDate, label: 'Select valid date range', monthKey: '', valid: false };
    }
    const ym = fromDate.slice(0, 7);
    const wholeMonth = /^\d{4}-\d{2}$/.test(ym) ? monthRangeOf(ym) : null;
    const yr = fromDate.slice(0, 4);
    const label =
      wholeMonth && wholeMonth.from === fromDate && wholeMonth.to === toDate
        ? wholeMonth.label
        : fromDate === `${yr}-01-01` && toDate === `${yr}-12-31`
          ? yearRangeOf(yr).label
          : fromDate === toDate
            ? formatShortDate(fromDate)
            : `${formatShortDate(fromDate)} – ${formatShortDate(toDate)}`;
    const monthKey = wholeMonth && wholeMonth.from === fromDate && wholeMonth.to === toDate ? ym : '';
    return { from: fromDate, to: toDate, label, monthKey, valid: true };
  }, [mode, selectedMonth, selectedYear, fromDate, toDate, thisMonth, currentYear]);

  const matchingLock = useMemo(
    () => (resolved.monthKey ? locks.find((l) => l.periodKey === resolved.monthKey) : undefined),
    [locks, resolved.monthKey],
  );

  // Fetch period preview summary whenever the resolved range changes
  useEffect(() => {
    if (!isOpen || !resolved.valid) {
      setPreview(null);
      return;
    }
    let active = true;
    setLoadingPreview(true);
    setError('');
    const timer = window.setTimeout(() => {
      loadPeriodSummary(resolved.from, resolved.to, resolved.label)
        .then((res) => {
          if (active) setPreview(res);
        })
        .catch(() => {
          if (active) setPreview(null);
        })
        .finally(() => {
          if (active) setLoadingPreview(false);
        });
    }, 120);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [isOpen, resolved.valid, resolved.from, resolved.to, resolved.label]);

  if (!isOpen) return null;

  const applyRangeShortcut = (from: string, to: string) => {
    setMode('range');
    setFromDate(from);
    setToDate(to);
    setError('');
  };

  const handleDownload = async () => {
    if (!resolved.valid) {
      setError('Start date must be on or before end date.');
      return;
    }
    setError('');
    setDownloading(true);
    setLoadedCount(null);
    try {
      if (format === 'excel') {
        downloadStatementExcel(resolved.from, resolved.to, resolved.label);
        onToast(`Downloading Excel statement for ${resolved.label}`);
        onClose();
        return;
      }
      if (format === 'csv') {
        downloadTransactionCsv(
          { from: resolved.from, to: resolved.to },
          `Statement-${resolved.from}-to-${resolved.to}`,
        );
        onToast(`Downloading CSV ledger for ${resolved.label}`);
        onClose();
        return;
      }
      const summary =
        preview && preview.from === resolved.from && preview.to === resolved.to
          ? preview
          : await loadPeriodSummary(resolved.from, resolved.to, resolved.label);
      await exportStatementPdf(summary, {
        generatedBy: userName,
        lock: matchingLock,
        onProgress: (n) => setLoadedCount(n),
      });
      onToast(`Statement downloaded for ${resolved.label}`);
      onClose();
    } catch (e: any) {
      setError(e?.message || 'Could not generate statement download');
    } finally {
      setDownloading(false);
      setLoadedCount(null);
    }
  };

  const week = weekRangeOf(today);
  const yesterday = addDays(today, -1);
  const last7From = addDays(today, -6);
  const last30From = addDays(today, -29);

  const tabCls = (active: boolean) =>
    `flex-1 h-9 px-3 rounded-lg text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors ${
      active
        ? 'bg-primary text-on-primary shadow-xs'
        : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
    }`;

  const chipCls = (active: boolean) =>
    `h-7 px-2.5 rounded-lg text-[11px] font-semibold border transition-colors whitespace-nowrap ${
      active
        ? 'bg-accent-soft dark:bg-brand-950/50 border-primary/40 dark:border-accent/50 text-primary'
        : 'bg-slate-50 dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
    }`;

  return (
    <div
      className="no-print fixed inset-0 z-[80] flex items-center justify-center p-3 sm:p-6 bg-slate-950/60 backdrop-blur-sm"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !downloading) onClose();
      }}
    >
      <ScrollLock />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Download statement"
        data-pace-route={`download-statement/${initialFrom}/${initialTo}`}
        className="w-full max-w-lg max-h-[92vh] bg-surface rounded-2xl border border-slate-200/90 dark:border-slate-700/80 shadow-2xl overflow-hidden flex flex-col"
      >
        {/* Header */}
        <div className="shrink-0 px-5 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="grid place-items-center w-9 h-9 rounded-xl bg-accent-soft dark:bg-brand-950/50 text-primary shrink-0">
              <Download className="w-4 h-4" />
            </span>
            <div className="min-w-0">
              <h2 className={`font-display text-base font-extrabold tracking-tight ${INK}`}>Download Statement</h2>
              <p className={`text-xs ${MUTED}`}>Choose a month, custom date range, or year</p>
            </div>
          </div>
          <button
            type="button"
            disabled={downloading}
            onClick={onClose}
            aria-label="Close"
            className="grid place-items-center w-8 h-8 rounded-lg text-slate-400 hover:text-ink hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors disabled:opacity-40"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 min-h-0 overflow-y-auto p-5 space-y-4">
          {/* Period Mode Selector */}
          <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800">
            <button type="button" onClick={() => setMode('month')} className={tabCls(mode === 'month')}>
              <CalendarDays className="w-3.5 h-3.5" /> By Month
            </button>
            <button type="button" onClick={() => setMode('range')} className={tabCls(mode === 'range')}>
              <CalendarRange className="w-3.5 h-3.5" /> From – To
            </button>
            <button type="button" onClick={() => setMode('year')} className={tabCls(mode === 'year')}>
              <Calendar className="w-3.5 h-3.5" /> Full Year
            </button>
          </div>

          {mode === 'month' && (
            <div className="space-y-3">
              {/* Quick Month Shortcuts + Native Month Input */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedMonth(thisMonth);
                      setMonthPickerYear(Number(thisMonth.slice(0, 4)) || currentYear);
                    }}
                    className={chipCls(selectedMonth === thisMonth)}
                  >
                    This Month
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedMonth(lastMonth);
                      setMonthPickerYear(Number(lastMonth.slice(0, 4)) || currentYear);
                    }}
                    className={chipCls(selectedMonth === lastMonth)}
                  >
                    Last Month
                  </button>
                </div>
                <MonthPicker
                  value={selectedMonth}
                  onChange={(v) => {
                    if (!v) return;
                    setSelectedMonth(v);
                    setMonthPickerYear(Number(v.slice(0, 4)) || currentYear);
                  }}
                  ariaLabel="Pick month"
                  className="h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs font-semibold text-ink focus:outline-none focus:border-accent"
                />
              </div>

              {/* 12-Month Grid for Selected Year */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-700/80 bg-slate-50/70 dark:bg-slate-900/50 p-3 space-y-2.5">
                <div className="flex items-center justify-between">
                  <button
                    type="button"
                    onClick={() => setMonthPickerYear((y) => y - 1)}
                    aria-label="Previous year"
                    className="w-7 h-7 grid place-items-center rounded-lg text-slate-500 dark:text-slate-400 hover:bg-surface dark:hover:bg-slate-800 transition-colors"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <span className={`text-xs font-extrabold tabular-nums ${INK}`}>{monthPickerYear}</span>
                  <button
                    type="button"
                    onClick={() => setMonthPickerYear((y) => y + 1)}
                    aria-label="Next year"
                    className="w-7 h-7 grid place-items-center rounded-lg text-slate-500 dark:text-slate-400 hover:bg-surface dark:hover:bg-slate-800 transition-colors"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>

                <div className="grid grid-cols-4 gap-1.5">
                  {MONTHS.map((name, idx) => {
                    const ym = `${monthPickerYear}-${String(idx + 1).padStart(2, '0')}`;
                    const active = selectedMonth === ym;
                    const isLocked = locks.some((l) => l.periodKey === ym);
                    return (
                      <button
                        key={ym}
                        type="button"
                        onClick={() => setSelectedMonth(ym)}
                        className={`h-9 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1 transition-colors ${
                          active
                            ? 'bg-primary text-on-primary'
                            : `bg-surface border border-slate-200/80 dark:border-slate-700/80 text-[#1E293B] dark:text-slate-200 hover:border-accent/60 ${
                                ym === thisMonth ? 'ring-1 ring-inset ring-accent/50' : ''
                              }`
                        }`}
                      >
                        <span>{name}</span>
                        {isLocked && <Lock className="w-2.5 h-2.5 opacity-75" />}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {mode === 'range' && (
            <div className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block space-y-1">
                  <span className={`block text-[11px] font-bold uppercase tracking-wider ${MUTED}`}>From Date</span>
                  <DatePicker
                    value={fromDate}
                    ariaLabel="From date"
                    onChange={(nextFrom) => {
                      setFromDate(nextFrom);
                      if (nextFrom && toDate && nextFrom > toDate) setToDate(nextFrom);
                      setError('');
                    }}
                    className="h-10 w-full px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs font-semibold text-ink focus:outline-none focus:border-accent tabular-nums"
                  />
                </label>
                <label className="block space-y-1">
                  <span className={`block text-[11px] font-bold uppercase tracking-wider ${MUTED}`}>To Date</span>
                  <DatePicker
                    value={toDate}
                    min={fromDate || undefined}
                    ariaLabel="To date"
                    onChange={(v) => {
                      setToDate(v);
                      setError('');
                    }}
                    className="h-10 w-full px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs font-semibold text-ink focus:outline-none focus:border-accent tabular-nums"
                  />
                </label>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => applyRangeShortcut(today, today)}
                  className={chipCls(fromDate === today && toDate === today)}
                >
                  Today
                </button>
                <button
                  type="button"
                  onClick={() => applyRangeShortcut(yesterday, yesterday)}
                  className={chipCls(fromDate === yesterday && toDate === yesterday)}
                >
                  Yesterday
                </button>
                <button
                  type="button"
                  onClick={() => applyRangeShortcut(week.from, week.to)}
                  className={chipCls(fromDate === week.from && toDate === week.to)}
                >
                  This Week
                </button>
                <button
                  type="button"
                  onClick={() => applyRangeShortcut(last7From, today)}
                  className={chipCls(fromDate === last7From && toDate === today)}
                >
                  Last 7 Days
                </button>
                <button
                  type="button"
                  onClick={() => applyRangeShortcut(last30From, today)}
                  className={chipCls(fromDate === last30From && toDate === today)}
                >
                  Last 30 Days
                </button>
              </div>
            </div>
          )}

          {mode === 'year' && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-700/80 bg-slate-50/70 dark:bg-slate-900/50 p-3.5 space-y-3">
              <div className="flex items-center justify-between">
                <button
                  type="button"
                  onClick={() => setSelectedYear((y) => y - 1)}
                  aria-label="Previous year"
                  className="w-8 h-8 grid place-items-center rounded-lg bg-surface border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-accent transition-colors"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <div className="text-center">
                  <div className={`text-lg font-extrabold font-display tabular-nums ${INK}`}>{selectedYear}</div>
                  <div className={`text-[11px] ${MUTED}`}>01 Jan {selectedYear} – 31 Dec {selectedYear}</div>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedYear((y) => y + 1)}
                  aria-label="Next year"
                  className="w-8 h-8 grid place-items-center rounded-lg bg-surface border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-accent transition-colors"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
              <div className="grid grid-cols-4 gap-1.5">
                {[currentYear - 2, currentYear - 1, currentYear, currentYear + 1].map((yr) => (
                  <button
                    key={yr}
                    type="button"
                    onClick={() => setSelectedYear(yr)}
                    className={`h-8 rounded-lg text-xs font-bold tabular-nums transition-colors ${
                      selectedYear === yr
                        ? 'bg-primary text-on-primary'
                        : 'bg-surface border border-slate-200 dark:border-slate-700 text-[#1E293B] dark:text-slate-200 hover:border-accent/60'
                    }`}
                  >
                    {yr}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* File Format */}
          <div className="space-y-1.5">
            <span className={`block text-[11px] font-bold uppercase tracking-wider ${MUTED}`}>Format</span>
            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  { id: 'pdf', label: 'PDF Statement', Icon: FileText },
                  { id: 'excel', label: 'Excel (.xlsx)', Icon: FileSpreadsheet },
                  { id: 'csv', label: 'CSV Ledger', Icon: Download },
                ] as const
              ).map(({ id, label, Icon }) => {
                const on = format === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setFormat(id)}
                    className={`h-9 px-2.5 rounded-xl border text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors ${
                      on
                        ? 'bg-accent-soft dark:bg-brand-950/50 border-primary dark:border-accent text-primary'
                        : 'bg-surface dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">{label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Statement Preview Summary */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-700/80 bg-slate-50/80 dark:bg-slate-900/60 p-3.5 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <div className={`text-xs font-bold truncate ${INK}`}>{resolved.label}</div>
                {resolved.valid && (
                  <div className={`text-[11px] tabular-nums ${MUTED}`}>
                    {formatShortDate(resolved.from)} – {formatShortDate(resolved.to)}
                  </div>
                )}
              </div>
              {matchingLock && (
                <span className="inline-flex items-center gap-1 text-[11px] font-bold text-primary">
                  <Lock className="w-3 h-3" /> Locked
                </span>
              )}
            </div>

            {resolved.valid && (
              <div className="grid grid-cols-3 gap-2 pt-2 border-t border-slate-200/80 dark:border-slate-800">
                <div>
                  <div className={`text-[10px] font-semibold uppercase tracking-wide ${MUTED}`}>Income</div>
                  <div className="text-xs font-extrabold tabular-nums text-primary">
                    {loadingPreview && !preview ? '…' : formatBDT(preview?.periodIncomePaisa ?? 0)}
                  </div>
                </div>
                <div>
                  <div className={`text-[10px] font-semibold uppercase tracking-wide ${MUTED}`}>Expense</div>
                  <div className={`text-xs font-extrabold tabular-nums ${INK}`}>
                    {loadingPreview && !preview ? '…' : formatBDT(preview?.periodExpensePaisa ?? 0)}
                  </div>
                </div>
                <div>
                  <div className={`text-[10px] font-semibold uppercase tracking-wide ${MUTED}`}>Closing</div>
                  <div
                    className={`text-xs font-extrabold tabular-nums ${
                      (preview?.closingBalancePaisa ?? 0) < 0
                        ? 'text-rose-600 dark:text-rose-400'
                        : 'text-primary'
                    }`}
                  >
                    {loadingPreview && !preview ? '…' : formatBDT(preview?.closingBalancePaisa ?? 0)}
                  </div>
                </div>
              </div>
            )}
          </div>

          {error && (
            <div
              role="alert"
              className="rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/60 px-3.5 py-2.5 text-xs text-rose-700 dark:text-rose-300 font-medium"
            >
              {error}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="shrink-0 px-5 py-3.5 border-t border-slate-100 dark:border-slate-800 flex items-center justify-end gap-2 bg-slate-50/60 dark:bg-slate-900/40">
          <button
            type="button"
            disabled={downloading}
            onClick={onClose}
            className="h-9 px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-surface hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold text-[#1E293B] dark:text-slate-200 transition-colors disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={downloading || !resolved.valid}
            onClick={() => void handleDownload()}
            className="h-9 px-4 rounded-xl bg-primary hover:bg-primary-hover text-on-primary text-xs font-bold inline-flex items-center gap-1.5 transition-colors disabled:opacity-50"
          >
            <Download className="w-3.5 h-3.5" />
            {downloading
              ? loadedCount !== null
                ? `Preparing (${loadedCount})…`
                : 'Preparing…'
              : 'Download Statement'}
          </button>
        </div>
      </div>
    </div>
  );
};
