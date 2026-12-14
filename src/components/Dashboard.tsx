import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  Building2,
  TrendingDown,
  TrendingUp,
  Users,
  Wallet, Undo2 } from 'lucide-react';
import type { Employee, EmployeeSpendStat } from '../types';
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
  loadEmployeeSpendStats,
  loadPeriodSummary,
  type PeriodSummaryResponse,
} from '../utils/cloud';
import { DateRangeButton, dateRangeLabel } from './DateRangeButton';
import { isPlainLeftClick, modalHash, pageHashForView } from '../utils/appRoutes';

interface Props {
  refreshKey?: number;
  userName: string;
  onOpenEmployee: (emp: Employee) => void;
  onGoSheet: () => void;
  onGoEmployees: () => void;
}

const INK = 'text-ink';
const MUTED = 'text-slate-500 dark:text-slate-400';
const SURFACE =
  'bg-surface rounded-2xl border border-slate-200/90 dark:border-slate-700/80 shadow-xs';
const NUM = 'tabular-nums';

interface MetricCardProps {
  label: string;
  value: string;
  sub: string;
  icon: React.ElementType;
  tone: 'emerald' | 'slate' | 'rose' | 'forest';
  progress: number;
  href?: string;
  onClick?: () => void;
}

const TONE_MAP: Record<
  MetricCardProps['tone'],
  { iconWrap: string; value: string; bar: string }
> = {
  emerald: {
    iconWrap:
      'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 border border-emerald-200/70 dark:border-emerald-800/60',
    value: 'text-emerald-700 dark:text-emerald-400',
    bar: 'bg-emerald-500',
  },
  forest: {
    iconWrap:
      'bg-accent-soft dark:bg-brand-950/50 text-primary border border-accent-border dark:border-brand-800/70',
    value: 'text-ink',
    bar: 'bg-primary',
  },
  slate: {
    iconWrap:
      'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700',
    value: 'text-ink',
    bar: 'bg-slate-400 dark:bg-slate-500',
  },
  rose: {
    iconWrap:
      'bg-rose-50 dark:bg-rose-950/60 text-rose-600 dark:text-rose-400 border border-rose-200/80 dark:border-rose-800/60',
    value: 'text-rose-600 dark:text-rose-400',
    bar: 'bg-rose-500',
  },
};

const MetricCard: React.FC<MetricCardProps> = ({
  label,
  value,
  sub,
  icon: Icon,
  tone,
  progress,
  href,
  onClick,
}) => {
  const t = TONE_MAP[tone];
  const pct = Math.max(0, Math.min(100, progress));
  const cardCls = `text-left ${SURFACE} p-6 sm:p-7 flex flex-col justify-between min-h-[11.5rem] transition-colors ${
    onClick || href
      ? 'cursor-pointer hover:border-accent-border dark:hover:border-brand-700'
      : 'cursor-default'
  }`;

  const content = (
    <>
      <div className="flex items-center justify-between gap-3">
        <span className={`text-xs font-semibold tracking-wider uppercase ${MUTED}`}>{label}</span>
        <span className={`grid place-items-center w-10 h-10 rounded-xl shrink-0 ${t.iconWrap}`}>
          <Icon className="w-5 h-5" />
        </span>
      </div>

      <div className="mt-5">
        <div
          className={`text-2xl sm:text-3xl font-extrabold font-display tracking-tight ${NUM} ${t.value} truncate`}
          title={value}
        >
          {value}
        </div>
        <div className={`mt-1.5 text-xs ${MUTED} truncate`}>{sub}</div>
      </div>

      <div className="mt-5">
        <div className="h-1.5 rounded-full overflow-hidden bg-slate-100 dark:bg-slate-800">
          <div
            className={`h-full rounded-full transition-all duration-300 ${t.bar}`}
            style={{ width: `${pct}%` }}
          />
        </div>
      </div>
    </>
  );

  if (href) {
    return (
      <a
        href={href}
        onClick={(e) => {
          if (!isPlainLeftClick(e)) return;
          e.preventDefault();
          onClick?.();
        }}
        className={cardCls}
      >
        {content}
      </a>
    );
  }

  return (
    <button
      type="button"
      onClick={onClick}
      disabled={!onClick}
      className={cardCls}
    >
      {content}
    </button>
  );
};

export const Dashboard: React.FC<Props> = ({
  refreshKey = 0,
  userName,
  onOpenEmployee,
  onGoSheet,
  onGoEmployees,
}) => {
  const [period, setPeriod] = useState<{ from: string; to: string }>(() => {
    const r = monthRangeOf(dhakaMonth());
    return { from: r.from, to: r.to };
  });

  const range = useMemo(() => {
    const y = period.from.slice(0, 4);
    const wholeYear = period.from === `${y}-01-01` && period.to === `${y}-12-31`;
    return {
      from: period.from,
      to: period.to,
      label: wholeYear ? `Year ${y}` : dateRangeLabel(period.from, period.to),
    };
  }, [period]);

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
      { id: 'today', label: 'Today', from: today, to: today, wideOnly: false },
      { id: 'yesterday', label: 'Yesterday', from: yesterday, to: yesterday, wideOnly: true },
      { id: 'week', label: 'This week', from: week.from, to: week.to, wideOnly: false },
      { id: 'month', label: 'This month', from: month.from, to: month.to, wideOnly: false },
      { id: 'last', label: 'Last month', from: prev.from, to: prev.to, wideOnly: false },
      { id: 'year', label: 'This year', from: year.from, to: year.to, wideOnly: true },
    ];
  }, []);

  const [summaryData, setSummaryData] = useState<PeriodSummaryResponse | null>(null);
  const [empStats, setEmpStats] = useState<EmployeeSpendStat[]>([]);

  useEffect(() => {
    let active = true;
    Promise.all([
      loadPeriodSummary(range.from, range.to, range.label),
      loadEmployeeSpendStats(range.from, range.to),
    ])
      .then(([summaryResult, statsResult]) => {
        if (!active) return;
        setSummaryData(summaryResult);
        setEmpStats(statsResult);
      })
      .catch(() => {});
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

  const spendRatio =
    summary.totalAvailablePaisa > 0
      ? Math.round((summary.periodExpensePaisa / summary.totalAvailablePaisa) * 100)
      : 0;
  const savingsRatio = Math.max(0, Math.min(100, 100 - spendRatio));

  const rankedEmployees = useMemo(() => {
    const active = empStats.filter((s) => s.employee.active || s.operationalTakenPaisa > 0);
    return [...active].sort((a, b) => b.operationalTakenPaisa - a.operationalTakenPaisa);
  }, [empStats]);

  const topEmployee = rankedEmployees[0] || null;
  const lowEmployee =
    rankedEmployees.length > 1
      ? rankedEmployees[rankedEmployees.length - 1]
      : null;
  const maxEmployeePaisa = topEmployee?.operationalTakenPaisa || 0;

  const rankedOffices = useMemo(
    () =>
      [...summary.expenseByHead]
        .filter((e) => e.totalPaisa > 0)
        .sort((a, b) => b.totalPaisa - a.totalPaisa),
    [summary.expenseByHead],
  );

  const topOffice = rankedOffices[0] || null;
  const lowOffice =
    rankedOffices.length > 1
      ? rankedOffices[rankedOffices.length - 1]
      : null;
  const maxOfficePaisa = topOffice?.totalPaisa || 0;

  const cash = summary.cashInHandPaisa ?? summary.closingBalancePaisa;
  const carried = cash - summary.closingBalancePaisa;

  return (
    <div className="space-y-6">
      {/* Header + Segmented Timeframe Strip */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div className="min-w-0">
          <h1 className={`font-display text-2xl sm:text-[26px] font-extrabold tracking-tight ${INK}`}>
            Welcome back, {userName}
          </h1>
          <p className={`text-sm mt-0.5 ${MUTED}`}>
            Financial overview for <span className={`font-semibold ${INK}`}>{range.label}</span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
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
                    p.wideOnly ? 'hidden xl:inline-flex items-center' : 'inline-flex items-center'
                  } ${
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
            className="h-10 w-full min-w-0 px-3 text-xs font-semibold text-ink bg-surface border border-slate-200 dark:border-slate-700/80 rounded-xl focus:outline-none"
            wrapperClassName="w-full sm:w-48 shrink-0"
          />
        </div>
      </div>

      {/* Income (excluding expense returns), Expense and Cash in Hand */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-5">
        <MetricCard
          label="Income"
          value={formatBDT(summary.periodIncomePaisa - (summary.expenseReturnPaisa ?? 0))}
          sub={`${Math.max(0, (summary.incomeCount ?? 0) - (summary.expenseReturnCount ?? 0))} income entries`}
          icon={ArrowDownLeft}
          tone="emerald"
          progress={summary.totalAvailablePaisa > 0 ? 100 : 0}
          href={pageHashForView('sheet')}
          onClick={onGoSheet}
        />
        <MetricCard
          label="Expense"
          value={formatBDT(summary.periodExpensePaisa)}
          sub={`${summary.periodExpenseCount ?? summary.expenseCount ?? 0} expense entries`}
          icon={ArrowUpRight}
          tone="slate"
          progress={Math.min(100, spendRatio)}
          href={pageHashForView('sheet')}
          onClick={onGoSheet}
        />
        <MetricCard
          label="Cash in Hand"
          value={formatBDT(cash)}
          sub={
            cash < 0
              ? 'Deficit — review outflows'
              : carried !== 0
                ? `Includes ${formatBDT(carried)} brought forward`
                : `${savingsRatio}% net retention`
          }
          icon={Wallet}
          tone={cash < 0 ? 'rose' : 'forest'}
          progress={cash < 0 ? 100 : savingsRatio}
          href={pageHashForView('sheet')}
          onClick={onGoSheet}
        />
      </div>

      {/* Thin Expense Return card: money that came back from an expense is shown here, not as income. */}
      <div className={`${SURFACE} px-4 py-2.5 flex items-center justify-between gap-3`}>
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="grid place-items-center w-7 h-7 rounded-lg shrink-0 bg-amber-50 dark:bg-amber-950/40 text-amber-600 dark:text-amber-400 border border-amber-200/70 dark:border-amber-800/60">
            <Undo2 className="w-3.5 h-3.5" />
          </span>
          <span className={`text-xs font-semibold tracking-wider uppercase ${MUTED}`}>Expense Return</span>
          <span className={`text-[11px] ${MUTED} truncate`}>{summary.expenseReturnCount ?? 0} {(summary.expenseReturnCount ?? 0) === 1 ? 'return' : 'returns'} · already counted in Cash in Hand</span>
        </div>
        <span className={`text-sm font-extrabold font-display tabular-nums shrink-0 ${NUM} text-amber-600 dark:text-amber-400`}>{formatBDT(summary.expenseReturnPaisa ?? 0)}</span>
      </div>

      {/* 4th Card: Employee & Office Spend Monitor */}
      <section className={`${SURFACE} overflow-hidden`}>
        <div className="px-5 sm:px-6 py-4 border-b border-slate-100 dark:border-slate-700/80 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className={`text-sm font-bold ${INK}`}>Spend Monitor</h2>
            <p className={`text-xs ${MUTED}`}>
              Employees and offices taking the most and least money in {range.label}
            </p>
          </div>
          <div className="flex items-center gap-4 text-xs font-semibold">
            <a
              href={pageHashForView('employees')}
              onClick={(e) => {
                if (!isPlainLeftClick(e)) return;
                e.preventDefault();
                onGoEmployees();
              }}
              className="text-primary hover:underline"
            >
              Employees →
            </a>
            <a
              href={pageHashForView('sheet')}
              onClick={(e) => {
                if (!isPlainLeftClick(e)) return;
                e.preventDefault();
                onGoSheet();
              }}
              className="text-primary hover:underline"
            >
              Offices →
            </a>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-slate-100 dark:divide-slate-700/80">
          {/* Employees Column */}
          <div className="p-5 sm:p-6 flex flex-col">
            <div className="flex items-center justify-between gap-2 mb-4">
              <div className="flex items-center gap-2">
                <span className="grid place-items-center w-8 h-8 rounded-xl bg-accent-soft dark:bg-brand-950/50 text-primary">
                  <Users className="w-4 h-4" />
                </span>
                <h3 className={`text-xs font-bold uppercase tracking-wider ${MUTED}`}>
                  By Employee
                </h3>
              </div>
              <span className={`text-[11px] font-semibold ${MUTED} ${NUM}`}>
                {rankedEmployees.length} staff
              </span>
            </div>

            {rankedEmployees.length === 0 ? (
              <div className={`py-10 text-center text-xs ${MUTED}`}>
                No employee spend recorded for {range.label}.
              </div>
            ) : (
              <>
                <div className="grid grid-cols-2 gap-3 mb-4">
                  <div className="rounded-xl bg-rose-50/70 dark:bg-rose-950/30 border border-rose-200/70 dark:border-rose-800/40 px-3.5 py-2.5 min-w-0">
                    <div className="flex items-center gap-1.5 text-[11px] font-semibold text-rose-700 dark:text-rose-400">
                      <TrendingUp className="w-3.5 h-3.5 shrink-0" />
                      <span>Most Taken</span>
                    </div>
                    <div className={`mt-1 text-xs font-bold truncate ${INK}`}>
                      {topEmployee ? topEmployee.employee.name : '—'}
                    </div>
                    <div className={`text-sm font-extrabold ${NUM} text-rose-600 dark:text-rose-400`}>
                      {topEmployee ? formatBDT(topEmployee.operationalTakenPaisa) : '—'}
                    </div>
                  </div>

                  <div className="rounded-xl bg-accent-soft/75 dark:bg-brand-950/35 border border-accent-border dark:border-brand-800/50 px-3.5 py-2.5 min-w-0">
                    <div className="flex items-center gap-1.5 text-[11px] font-semibold text-primary">
                      <TrendingDown className="w-3.5 h-3.5 shrink-0" />
                      <span>Least Taken</span>
                    </div>
                    <div className={`mt-1 text-xs font-bold truncate ${INK}`}>
                      {lowEmployee ? lowEmployee.employee.name : '—'}
                    </div>
                    <div className={`text-sm font-extrabold ${NUM} text-primary`}>
                      {lowEmployee ? formatBDT(lowEmployee.operationalTakenPaisa) : '—'}
                    </div>
                  </div>
                </div>

                <div className="space-y-3 max-h-64 overflow-y-auto pr-1">
                  {rankedEmployees.map((s) => {
                    const widthPct =
                      maxEmployeePaisa > 0
                        ? Math.max(4, Math.round((s.operationalTakenPaisa / maxEmployeePaisa) * 100))
                        : 0;
                    const levelText =
                      s.spendLevel === 'high'
                        ? 'High'
                        : s.spendLevel === 'low'
                          ? 'Low'
                          : 'Normal';
                    const levelCls =
                      s.spendLevel === 'high'
                        ? 'text-rose-600 dark:text-rose-400'
                        : s.spendLevel === 'low'
                          ? 'text-primary'
                          : MUTED;
                    const barCls =
                      s.spendLevel === 'high'
                        ? 'bg-rose-500'
                        : s.spendLevel === 'low'
                          ? 'bg-accent'
                          : 'bg-primary dark:bg-slate-400';

                    return (
                      <a
                        key={s.employee.id}
                        href={modalHash('home', 'employee', s.employee.id)}
                        onClick={(e) => {
                          if (!isPlainLeftClick(e)) return;
                          e.preventDefault();
                          onOpenEmployee(s.employee);
                        }}
                        className="block w-full text-left group"
                      >
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <div className="min-w-0 flex items-center gap-1.5">
                            <span className={`font-semibold truncate group-hover:underline ${INK}`}>
                              {s.employee.name}
                            </span>
                            {s.employee.branch && (
                              <span className={`text-[11px] truncate hidden sm:inline ${MUTED}`}>
                                · {s.employee.branch}
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <span className={`text-[11px] font-bold ${levelCls}`}>{levelText}</span>
                            <span className={`font-bold ${NUM} ${INK}`}>
                              {formatBDT(s.operationalTakenPaisa)}
                            </span>
                          </div>
                        </div>
                        <div className="mt-1.5 h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                          <div
                            className={`h-full rounded-full transition-all duration-300 ${barCls}`}
                            style={{ width: `${s.operationalTakenPaisa > 0 ? widthPct : 0}%` }}
                          />
                        </div>
                      </a>
                    );
                  })}
                </div>
              </>
            )}
          </div>

          {/* Offices Column */}
          <div className="p-5 sm:p-6 flex flex-col">
            <div className="flex items-center justify-between gap-2 mb-4">
              <div className="flex items-center gap-2">
                <span className="grid place-items-center w-8 h-8 rounded-xl bg-accent-soft dark:bg-brand-950/50 text-primary">
                  <Building2 className="w-4 h-4" />
                </span>
                <h3 className={`text-xs font-bold uppercase tracking-wider ${MUTED}`}>
                  By Office / Head
                </h3>
              </div>
              <span className={`text-[11px] font-semibold ${MUTED} ${NUM}`}>
                {rankedOffices.length} active
              </span>
            </div>

            {rankedOffices.length === 0 ? (
              <div className={`py-10 text-center text-xs ${MUTED}`}>
                No office expenses recorded for {range.label}.
              </div>
            ) : (
              <>
                <div className="grid grid-cols-2 gap-3 mb-4">
                  <div className="rounded-xl bg-rose-50/70 dark:bg-rose-950/30 border border-rose-200/70 dark:border-rose-800/40 px-3.5 py-2.5 min-w-0">
                    <div className="flex items-center gap-1.5 text-[11px] font-semibold text-rose-700 dark:text-rose-400">
                      <TrendingUp className="w-3.5 h-3.5 shrink-0" />
                      <span>Most Spent</span>
                    </div>
                    <div className={`mt-1 text-xs font-bold truncate ${INK}`}>
                      {topOffice ? topOffice.head : '—'}
                    </div>
                    <div className={`text-sm font-extrabold ${NUM} text-rose-600 dark:text-rose-400`}>
                      {topOffice ? formatBDT(topOffice.totalPaisa) : '—'}
                    </div>
                  </div>

                  <div className="rounded-xl bg-accent-soft/75 dark:bg-brand-950/35 border border-accent-border dark:border-brand-800/50 px-3.5 py-2.5 min-w-0">
                    <div className="flex items-center gap-1.5 text-[11px] font-semibold text-primary">
                      <TrendingDown className="w-3.5 h-3.5 shrink-0" />
                      <span>Least Spent</span>
                    </div>
                    <div className={`mt-1 text-xs font-bold truncate ${INK}`}>
                      {lowOffice ? lowOffice.head : '—'}
                    </div>
                    <div className={`text-sm font-extrabold ${NUM} text-primary`}>
                      {lowOffice ? formatBDT(lowOffice.totalPaisa) : '—'}
                    </div>
                  </div>
                </div>

                <div className="space-y-3 max-h-64 overflow-y-auto pr-1">
                  {rankedOffices.map((o, idx) => {
                    const sharePct =
                      summary.periodExpensePaisa > 0
                        ? Math.round((o.totalPaisa / summary.periodExpensePaisa) * 100)
                        : 0;
                    const barPct =
                      maxOfficePaisa > 0
                        ? Math.max(4, Math.round((o.totalPaisa / maxOfficePaisa) * 100))
                        : 0;
                    const isHighest = idx === 0 && rankedOffices.length > 1;
                    const isLowest = idx === rankedOffices.length - 1 && rankedOffices.length > 1;

                    return (
                      <a
                        key={o.head}
                        href={pageHashForView('sheet')}
                        onClick={(e) => {
                          if (!isPlainLeftClick(e)) return;
                          e.preventDefault();
                          onGoSheet();
                        }}
                        className="block w-full text-left group"
                      >
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className={`font-semibold truncate group-hover:underline ${INK}`}>
                            {o.head}
                          </span>
                          <div className="flex items-center gap-2 shrink-0">
                            <span
                              className={`text-[11px] font-bold ${NUM} ${
                                isHighest
                                  ? 'text-rose-600 dark:text-rose-400'
                                  : isLowest
                                    ? 'text-primary'
                                    : MUTED
                              }`}
                            >
                              {sharePct}%
                            </span>
                            <span className={`font-bold ${NUM} ${INK}`}>
                              {formatBDT(o.totalPaisa)}
                            </span>
                          </div>
                        </div>
                        <div className="mt-1.5 h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                          <div
                            className={`h-full rounded-full transition-all duration-300 ${
                              isHighest
                                ? 'bg-rose-500'
                                : isLowest
                                  ? 'bg-accent'
                                  : 'bg-primary'
                            }`}
                            style={{ width: `${barPct}%` }}
                          />
                        </div>
                      </a>
                    );
                  })}
                </div>
              </>
            )}
          </div>
        </div>
      </section>
    </div>
  );
};
