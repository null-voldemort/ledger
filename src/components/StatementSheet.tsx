import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  Download,
  Lock,
  Printer,
  ShieldCheck,
  Undo2,
} from 'lucide-react';
import type { LedgerHead, LedgerKind, LedgerTransaction, PeriodLock } from '../types';
import {
  addDays,
  dhakaMonth,
  dhakaToday,
  monthRangeOf,
  weekRangeOf,
  yearRangeOf,
} from '../utils/ledger';
import { formatBDT } from '../utils/money';
import {
  downloadStatementExcel,
  downloadTransactionCsv,
  lockPeriod,
  loadPeriodSummary,
  type PeriodSummaryResponse,
} from '../utils/cloud';
import { isPlainLeftClick, modalHash } from '../utils/appRoutes';
import { DateRangeButton, dateRangeLabel } from './DateRangeButton';
import { BucketRecordsModal } from './BucketRecordsModal';
import { StatementDownloadModal } from './StatementDownloadModal';

interface Props {
  refreshKey?: number;
  transactions: LedgerTransaction[];
  heads: LedgerHead[];
  locks: PeriodLock[];
  isAdmin: boolean;
  userName?: string;
  onOpenTx: (tx: LedgerTransaction) => void;
  onEditTx?: (tx: LedgerTransaction) => void;
  onDuplicateTx?: (tx: LedgerTransaction) => void;
  onLocksChanged: () => void;
  onToast: (msg: string) => void;
  routeLayers?: string[];
  routeSyncId?: number;
}

const INK = 'text-ink';
const MUTED = 'text-slate-500 dark:text-slate-400';
const SURFACE =
  'bg-surface rounded-2xl border border-slate-200/90 dark:border-slate-700/80 shadow-xs';
const COLS = 'grid grid-cols-[minmax(0,1fr)_4rem_8.5rem] items-center gap-3 px-4 sm:px-5';
const CTL =
  'h-9 w-full min-w-0 px-3 text-xs font-semibold text-ink bg-surface border border-slate-200 dark:border-slate-700/80 rounded-xl focus:outline-none focus:border-accent';

export const StatementSheet: React.FC<Props> = ({
  refreshKey = 0,
  locks,
  isAdmin,
  userName,
  onOpenTx,
  onEditTx,
  onDuplicateTx,
  onLocksChanged,
  onToast,
  routeLayers,
  routeSyncId,
}) => {
  const [period, setPeriod] = useState<{ from: string; to: string }>(() => {
    const r = monthRangeOf(dhakaMonth());
    return { from: r.from, to: r.to };
  });
  const [openBucket, setOpenBucket] = useState<{
    kind: LedgerKind;
    head: string;
    count: number;
    totalPaisa: number;
  } | null>(null);
  const [downloadModalOpen, setDownloadModalOpen] = useState(false);
  const [locking, setLocking] = useState(false);
  const hydratedSyncIdRef = useRef(0);

  useEffect(() => {
    if (!routeSyncId || hydratedSyncIdRef.current === routeSyncId) return;
    hydratedSyncIdRef.current = routeSyncId;

    const recordsLayer = routeLayers?.find((l) => l.startsWith('records/'));
    if (recordsLayer) {
      const [, kindPart = '', fromPart = '', toPart = '', ...headParts] = recordsLayer.split('/');
      let head = headParts.join('/');
      try {
        head = decodeURIComponent(head);
      } catch {
        // Keep raw head segment if malformed encoding.
      }
      const kind: LedgerKind = kindPart === 'income' ? 'income' : 'expense';
      if (fromPart && toPart && head) {
        setPeriod({ from: fromPart, to: toPart });
        setOpenBucket({ kind, head, count: 0, totalPaisa: 0 });
      }
    } else {
      setOpenBucket(null);
    }

    const dlLayer = routeLayers?.find((l) => l === 'download-statement' || l.startsWith('download-statement/'));
    if (dlLayer) {
      const [, dlFrom = '', dlTo = ''] = dlLayer.split('/');
      if (dlFrom && dlTo) setPeriod({ from: dlFrom, to: dlTo });
      setDownloadModalOpen(true);
    } else {
      setDownloadModalOpen(false);
    }
  }, [routeLayers, routeSyncId]);

  const monthKey = useMemo(() => {
    const ym = period.from.slice(0, 7);
    const r = monthRangeOf(ym);
    return r.from === period.from && r.to === period.to ? ym : '';
  }, [period]);

  const range = useMemo(() => {
    const y = period.from.slice(0, 4);
    const label = monthKey
      ? monthRangeOf(monthKey).label
      : period.from === `${y}-01-01` && period.to === `${y}-12-31`
        ? yearRangeOf(y).label
        : dateRangeLabel(period.from, period.to);
    return { from: period.from, to: period.to, label };
  }, [period, monthKey]);

  const presets = useMemo(() => {
    const today = dhakaToday();
    const thisMonth = today.slice(0, 7);
    const [y, m] = thisMonth.split('-').map(Number);
    const lastMonth = new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 7);
    const yesterday = addDays(today, -1);
    const week = weekRangeOf(today);
    const month = monthRangeOf(thisMonth);
    const prev = monthRangeOf(lastMonth);
    const year = yearRangeOf(String(y));
    return [
      { id: 'today', label: 'Today', from: today, to: today },
      { id: 'yesterday', label: 'Yesterday', from: yesterday, to: yesterday },
      { id: 'week', label: 'This week', from: week.from, to: week.to },
      { id: 'month', label: 'This month', from: month.from, to: month.to },
      { id: 'last', label: 'Last month', from: prev.from, to: prev.to },
      { id: 'year', label: 'This year', from: year.from, to: year.to },
    ];
  }, []);

  const [summaryData, setSummaryData] = useState<PeriodSummaryResponse | null>(null);

  useEffect(() => {
    let active = true;
    loadPeriodSummary(range.from, range.to, range.label)
      .then((summaryResult) => {
        if (active) setSummaryData(summaryResult);
      })
      .catch(() => {
        if (active) setSummaryData(null);
      });
    return () => {
      active = false;
    };
  }, [range.from, range.to, range.label, refreshKey]);

  const summary = useMemo<PeriodSummaryResponse>(
    () =>
      summaryData || {
        from: range.from,
        to: range.to,
        label: range.label,
        openingBalancePaisa: 0,
        periodIncomePaisa: 0,
        totalAvailablePaisa: 0,
        periodExpensePaisa: 0,
        closingBalancePaisa: 0,
        incomeByHead: [],
        expenseByHead: [],
        periodTransactions: [],
        periodTransactionCount: 0,
        periodExpenseCount: 0,
        incomeCount: 0,
        expenseCount: 0,
        expenseReturnPaisa: 0,
        expenseReturnCount: 0,
        expenseReturnByHead: [],
      },
    [summaryData, range],
  );

  const resolvedBucket = useMemo(() => {
    if (!openBucket) return null;
    if (openBucket.count > 0 || openBucket.totalPaisa > 0) return openBucket;
    const rows = openBucket.kind === 'income' ? summary.incomeByHead : summary.expenseByHead;
    const match = rows.find((r) => r.head === openBucket.head);
    return match ? { ...openBucket, count: match.count, totalPaisa: match.totalPaisa } : openBucket;
  }, [openBucket, summary.incomeByHead, summary.expenseByHead]);

  const activeLock = useMemo(
    () => (monthKey ? locks.find((l) => l.periodKey === monthKey) : undefined),
    [locks, monthKey],
  );

  const exportExcelSummary = () => {
    try {
      downloadStatementExcel(range.from, range.to, range.label);
    } catch (error: any) {
      onToast(error?.message || 'Could not prepare the statement export');
    }
  };

  const exportItemizedCsv = () => {
    try {
      downloadTransactionCsv({ from: range.from, to: range.to }, `Statement-${range.from}-to-${range.to}`);
    } catch (error: any) {
      onToast(error?.message || 'Could not start the itemized export');
    }
  };

  const handleLockMonth = async () => {
    if (!monthKey) return;
    setLocking(true);
    try {
      await lockPeriod(monthKey, `Signed off monthly statement for ${summary.label}`);
      onLocksChanged();
      onToast(`${summary.label} signed off & locked`);
    } catch (e: any) {
      onToast(e?.message || 'Could not lock period');
    } finally {
      setLocking(false);
    }
  };

  // Expense returns are tracked in their own card/row, not as income.
  const returnPaisa = summary.expenseReturnPaisa ?? 0;
  const returnCount = summary.expenseReturnCount ?? 0;
  const returnByHead = new Map((summary.expenseReturnByHead ?? []).map((r) => [r.head, r]));
  const incomeRows = summary.incomeByHead.map((row) => {
    const ret = returnByHead.get(row.head);
    return ret
      ? {
          ...row,
          totalPaisa: row.totalPaisa - ret.totalPaisa,
          count: Math.max(0, row.count - ret.count),
          editedCount: Math.max(0, row.editedCount - ret.editedCount),
        }
      : row;
  });

  const kpis: {
    label: string;
    value: number;
    Icon: React.ElementType;
    valueCls: string;
    iconWrap: string;
  }[] = [
    {
      label: 'Period Income',
      value: summary.periodIncomePaisa - returnPaisa,
      Icon: ArrowDownLeft,
      valueCls: 'text-emerald-700 dark:text-emerald-400',
      iconWrap: 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400',
    },
    {
      label: 'Total Expense',
      value: summary.periodExpensePaisa,
      Icon: ArrowUpRight,
      valueCls: INK,
      iconWrap: 'bg-amber-50 dark:bg-amber-950/60 text-amber-600 dark:text-amber-400',
    },
    {
      label: 'Closing Balance',
      value: summary.closingBalancePaisa,
      Icon: ShieldCheck,
      valueCls:
        summary.closingBalancePaisa < 0
          ? 'text-rose-600 dark:text-rose-400'
          : 'text-primary',
      iconWrap:
        summary.closingBalancePaisa < 0
          ? 'bg-rose-50 dark:bg-rose-950/60 text-rose-600 dark:text-rose-400'
          : 'bg-accent-soft dark:bg-brand-950/50 text-primary',
    },
  ];

  const actionBtn =
    'h-9 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-surface hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold text-ink inline-flex items-center gap-1.5 transition-colors';

  const StatementPanel = ({ side }: { side: 'income' | 'expense' }) => {
    const income = side === 'income';
    const rows = income ? incomeRows : summary.expenseByHead;
    const subtotal = income
      ? summary.periodIncomePaisa
      : summary.periodExpensePaisa + summary.closingBalancePaisa;
    const count = income ? Math.max(0, summary.incomeCount - returnCount) : summary.expenseCount;
    return (
      <section className={`${SURFACE} overflow-hidden flex flex-col`}>
        <div className="flex items-center justify-between gap-2.5 px-5 py-3.5 border-b border-slate-100 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <span
              className={`grid place-items-center w-8 h-8 rounded-xl shrink-0 ${
                income
                  ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400'
                  : 'bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-400'
              }`}
            >
              {income ? <ArrowDownLeft className="w-4 h-4" /> : <ArrowUpRight className="w-4 h-4" />}
            </span>
            <h2 className={`text-sm font-bold ${INK}`}>{income ? 'Income Channels' : 'Expense Heads'}</h2>
          </div>
          <span className={`text-xs font-semibold tabular-nums ${MUTED}`}>{count} entries</span>
        </div>

        <div
          className={`${COLS} py-2 bg-slate-50 dark:bg-slate-900/70 border-b border-slate-200/80 dark:border-slate-700/80 text-[11px] font-bold uppercase tracking-wider ${MUTED}`}
        >
          <span>{income ? 'Channel / Details' : 'Office / Details'}</span>
          <span className="text-center">Entries</span>
          <span className="text-right">Amount</span>
        </div>

        <div className="flex-1 divide-y divide-slate-100 dark:divide-slate-800">
          {rows.map((row) => {
            const open = () =>
              setOpenBucket({ kind: side, head: row.head, count: row.count, totalPaisa: row.totalPaisa });
            const rowHref = modalHash('sheet', 'records', side, range.from, range.to, encodeURIComponent(row.head));
            return (
              <a
                key={row.head}
                href={rowHref}
                onClick={(e) => {
                  if (isPlainLeftClick(e)) e.preventDefault();
                }}
                onMouseDown={(e) => {
                  if (e.detail >= 2) e.preventDefault();
                }}
                onDoubleClick={open}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    open();
                  }
                }}
                title="Double-click to see all records"
                className={`${COLS} w-full min-h-[2.75rem] text-left transition-colors hover:bg-slate-50/80 dark:hover:bg-slate-800/60 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent select-none touch-manipulation`}
              >
                <span className="min-w-0 flex items-center gap-2">
                  <span className={`text-sm font-semibold truncate ${INK}`}>{row.head}</span>
                  {row.editedCount > 0 && (
                    <span className="text-[11px] font-semibold text-amber-600 dark:text-amber-400 shrink-0">
                      · {row.editedCount} edited
                    </span>
                  )}
                </span>
                <span className={`text-center text-xs tabular-nums ${MUTED}`}>{row.count}</span>
                <span
                  className={`text-right text-sm font-bold tabular-nums ${
                    row.totalPaisa > 0
                      ? income
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : INK
                      : 'text-slate-400 dark:text-slate-600'
                  }`}
                >
                  {formatBDT(row.totalPaisa)}
                </span>
              </a>
            );
          })}
          {income && (
            <div className={`${COLS} min-h-[2.75rem] bg-slate-50/60 dark:bg-slate-900/40`}>
              <span className={`text-sm font-semibold ${INK}`}>Expense Return</span>
              <span className={`text-center text-xs tabular-nums ${MUTED}`}>{returnCount}</span>
              <span className={`text-right text-sm font-bold tabular-nums ${returnPaisa > 0 ? 'text-amber-600 dark:text-amber-400' : 'text-slate-400 dark:text-slate-600'}`}>
                {formatBDT(returnPaisa)}
              </span>
            </div>
          )}
          {!income && (
            <div className={`${COLS} min-h-[2.75rem] bg-slate-50/60 dark:bg-slate-900/40`}>
              <span className={`text-sm font-semibold ${INK}`}>Closing Balance</span>
              <span className={`text-center text-[11px] ${MUTED}`}>Net</span>
              <span
                className={`text-right text-sm font-bold tabular-nums ${
                  summary.closingBalancePaisa < 0 ? 'text-rose-600 dark:text-rose-400' : INK
                }`}
              >
                {formatBDT(summary.closingBalancePaisa)}
              </span>
            </div>
          )}
        </div>

        <div
          className={`${COLS} py-3 border-t-2 ${
            income
              ? 'bg-emerald-50/70 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800/70'
              : 'bg-slate-100/80 dark:bg-slate-900/80 border-slate-200 dark:border-slate-700'
          }`}
        >
          <span
            className={`text-xs sm:text-sm font-extrabold ${
              income ? 'text-emerald-800 dark:text-emerald-200' : INK
            }`}
          >
            {income ? 'TOTAL INCOME + RETURN' : 'TOTAL EXPENSE + CLOSING'}
          </span>
          <span
            className={`text-center text-xs font-bold tabular-nums ${
              income ? 'text-emerald-700 dark:text-emerald-300' : MUTED
            }`}
          >
            {income ? summary.incomeCount : count}
          </span>
          <span
            className={`text-right text-sm font-extrabold tabular-nums ${
              income ? 'text-emerald-700 dark:text-emerald-400' : INK
            }`}
          >
            {formatBDT(subtotal)}
          </span>
        </div>
      </section>
    );
  };

  return (
    <div className="space-y-3">
      {/* Printed copies keep a title; on screen the tab name is enough */}
      <div className="hidden print:block">
        <h1 className="text-2xl font-extrabold">Statement Sheet</h1>
        <p className="text-sm">Income &amp; expense statement for {summary.label}</p>
      </div>

            {/* Period Filter Strip */}
      <div className="flex flex-wrap items-center gap-2 no-print">
        <div className="inline-flex flex-wrap items-center gap-1 p-1 rounded-xl bg-surface border border-slate-200 dark:border-slate-700/80">
          {presets.map((p) => {
            const on = period.from === p.from && period.to === p.to;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => setPeriod({ from: p.from, to: p.to })}
                aria-pressed={on}
                className={`h-8 px-2.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors ${
                  on
                    ? 'bg-primary text-on-primary'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                {p.label}
              </button>
            );
          })}
        </div>

        <DateRangeButton
          from={period.from}
          to={period.to}
          hideAllDates
          onChange={(f, t) => {
            if (f && t) setPeriod({ from: f, to: t });
          }}
          className={CTL}
          wrapperClassName="w-full sm:w-52 shrink-0"
        />
      <div className="min-w-0">
          {activeLock && (
    <span className="inline-flex items-center gap-1 text-xs font-bold text-primary">
      <Lock className="w-3.5 h-3.5" /> Locked by {activeLock.lockedByName}
    </span>
  )}
        </div>
<div className="flex flex-wrap items-center gap-2 shrink-0 no-print ml-auto">
          {isAdmin && monthKey && !activeLock && (
            <button
              type="button"
              disabled={locking}
              onClick={handleLockMonth}
              className="h-9 px-3 rounded-xl border border-accent-border dark:border-brand-800/70 bg-accent-soft dark:bg-primary/15 text-primary hover:bg-brand-100 dark:hover:bg-primary/25 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors disabled:opacity-50"
            >
              <Lock className="w-3.5 h-3.5" /> Sign Off &amp; Lock
            </button>
          )}
          <button type="button" onClick={exportExcelSummary} className={actionBtn}>
            <Download className="w-3.5 h-3.5 text-primary" /> Excel
          </button>
          <button type="button" onClick={exportItemizedCsv} className={actionBtn}>
            <Download className="w-3.5 h-3.5 text-primary" /> CSV
          </button>
          <a
            href={modalHash('sheet', 'download-statement', range.from, range.to)}
            onClick={(e) => {
              if (!isPlainLeftClick(e)) return;
              e.preventDefault();
              setDownloadModalOpen(true);
            }}
            className="h-9 px-3.5 rounded-xl border border-primary/30 dark:border-accent/40 bg-accent-soft dark:bg-primary/15 hover:bg-brand-100 dark:hover:bg-primary/25 text-primary text-xs font-bold inline-flex items-center gap-1.5 transition-colors"
          >
            <Download className="w-3.5 h-3.5" />
            Download Statement
          </a>
          <button
            type="button"
            onClick={() => window.print()}
            className="h-9 px-3.5 rounded-xl bg-primary hover:bg-primary-hover text-on-primary text-xs font-bold inline-flex items-center gap-1.5 transition-colors"
          >
            <Printer className="w-3.5 h-3.5" /> Print
          </button>
        </div>
</div>

      {/* Symmetric 3-Card KPI Bar */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4">
        {kpis.map((k) => (
          <div key={k.label} className={`${SURFACE} px-4 py-2.5 min-w-0`}>
            <div className="flex items-center justify-between gap-2">
              <span className={`text-xs font-semibold uppercase tracking-wide ${MUTED}`}>{k.label}</span>
              <span className={`grid place-items-center w-8 h-8 rounded-xl shrink-0 ${k.iconWrap}`}>
                <k.Icon className="w-4 h-4" />
              </span>
            </div>
            <div className={`mt-1 text-lg font-extrabold font-display tabular-nums whitespace-nowrap ${k.valueCls}`}>
              {formatBDT(k.value)}
            </div>
          </div>
        ))}
      </div>

      {/* Expense Return card: money returned against an earlier expense (already already counted in Closing Balance) */}
      <div className={`${SURFACE} px-4 py-2.5 flex items-center justify-between gap-3`}>
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="grid place-items-center w-8 h-8 rounded-xl shrink-0 bg-amber-50 dark:bg-amber-950/60 text-amber-600 dark:text-amber-400">
            <Undo2 className="w-4 h-4" />
          </span>
          <span className={`text-xs font-semibold uppercase tracking-wide ${MUTED}`}>Expense Return</span>
          <span className={`text-[11px] ${MUTED} truncate`}>
            {summary.expenseReturnCount ?? 0} {(summary.expenseReturnCount ?? 0) === 1 ? 'return' : 'returns'} · included in Period Income
          </span>
        </div>
        <span className="text-lg font-extrabold font-display tabular-nums shrink-0 text-amber-600 dark:text-amber-400">
          {formatBDT(summary.expenseReturnPaisa ?? 0)}
        </span>
      </div>

      {/* Balanced Side-by-Side Statement Panels */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-stretch">
        {StatementPanel({ side: 'income' })}
        {StatementPanel({ side: 'expense' })}
      </div>

      <BucketRecordsModal
        bucket={resolvedBucket}
        from={range.from}
        to={range.to}
        periodLabel={summary.label}
        refreshKey={refreshKey}
        onClose={() => setOpenBucket(null)}
        onOpenTx={onOpenTx}
        onEditTx={onEditTx}
        onDuplicateTx={onDuplicateTx}
      />

      <StatementDownloadModal
        isOpen={downloadModalOpen}
        initialFrom={range.from}
        initialTo={range.to}
        locks={locks}
        userName={userName}
        onClose={() => setDownloadModalOpen(false)}
        onToast={onToast}
      />
    </div>
  );
};
