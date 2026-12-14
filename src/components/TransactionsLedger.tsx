import React, { memo, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpDown,
  ArrowUpRight,
  Copy,
  Download,
  Edit3,
  FilterX,
  Paperclip,
  Search,
  X,
  Zap,
} from 'lucide-react';
import type { DepartmentRecord, Employee, LedgerHead, LedgerKind, LedgerTransaction, RentItem } from '../types';
import { PAYMENT_METHODS, formatShortDate } from '../utils/ledger';
import { formatBDT } from '../utils/money';
import {
  downloadTransactionExcel,
  loadTransactionFacets,
  loadTransactions,
  type TransactionListQuery,
  type TransactionPage,
  type TransactionSort,
} from '../utils/cloud';
import { DateRangeButton, dateRangeLabel } from './DateRangeButton';
import { FilterSelect, type FilterOption } from './FilterSelect';
import { isPlainLeftClick, modalHash } from '../utils/appRoutes';

interface Props {
  transactions: LedgerTransaction[];
  refreshKey?: number;
  heads: LedgerHead[];
  departments: DepartmentRecord[];
  employees: Employee[];
  rentItems: RentItem[];
  onOpenTx: (tx: LedgerTransaction) => void;
  onEditTx?: (tx: LedgerTransaction) => void;
  onDuplicateTx?: (tx: LedgerTransaction) => void;
  onOpenEmployee?: (emp: Employee) => void;
  canEdit?: boolean;
  onToast: (msg: string) => void;
}

const INK = 'text-ink';
const MUTED = 'text-slate-500 dark:text-slate-400';
const SURFACE = 'bg-surface rounded-2xl border border-slate-200/90 dark:border-slate-700/80 shadow-xs';
const PAGE_SIZE = 50;

const AUDIT_OPTIONS: FilterOption[] = [
  { value: 'all', label: 'All Audit States' },
  { value: 'unclassified_dept', label: 'Needs Department Review' },
  { value: 'edited', label: 'Edited Entries' },
  { value: 'amount_changed', label: 'Amount Altered' },
  { value: 'flagged', label: 'Flagged for Review' },
  { value: 'receipt', label: 'Has Voucher Photo' },
];

const SORT_OPTIONS: FilterOption[] = [
  { value: 'newest', label: 'Newest first' },
  { value: 'oldest', label: 'Oldest first' },
  { value: 'amount_desc', label: 'Amount: high → low' },
  { value: 'amount_asc', label: 'Amount: low → high' },
  { value: 'party_asc', label: 'Party: A → Z' },
  { value: 'party_desc', label: 'Party: Z → A' },
  { value: 'department_asc', label: 'Department: A → Z' },
  { value: 'voucher_desc', label: 'Voucher #: high → low' },
  { value: 'voucher_asc', label: 'Voucher #: low → high' },
];

const KIND_OPTIONS_BASE: FilterOption[] = [
  { value: 'all', label: 'All Types' },
  { value: 'income', label: 'Income Only' },
  { value: 'expense', label: 'Expense Only' },
];

interface RowProps {
  tx: LedgerTransaction;
  linkedEmp?: Employee;
  onOpen: (tx: LedgerTransaction) => void;
  onEdit?: (tx: LedgerTransaction) => void;
  onDuplicate?: (tx: LedgerTransaction) => void;
  onOpenEmployee?: (emp: Employee) => void;
}

const LedgerRow = memo(function LedgerRow({
  tx,
  linkedEmp,
  onOpen,
  onEdit: onEditTx,
  onDuplicate: onDuplicateTx,
  onOpenEmployee,
}: RowProps) {
  const needsDept = tx.departmentReview || (tx.kind === 'expense' && !tx.department?.trim());
  const txHref = modalHash('ledger', 'transaction', tx.id);
  const empHref = linkedEmp ? modalHash('ledger', 'employee', linkedEmp.id) : undefined;
  const editHref = modalHash('ledger', 'edit-entry', tx.id);
  const dupHref = modalHash('ledger', 'duplicate-entry', tx.id);
  const handleTxClick = (e: React.MouseEvent<HTMLAnchorElement>) => {
    if (!isPlainLeftClick(e)) return;
    e.preventDefault();
    onOpen(tx);
  };
  return (
    <tr
      className="cursor-pointer hover:bg-slate-50/90 dark:hover:bg-slate-800/60 transition-colors"
      onClick={(e) => {
        // The whole row opens the entry, not just the words inside it. Real links and buttons keep their own action.
        if (e.defaultPrevented || e.button !== 0) return;
        if ((e.target as HTMLElement).closest('a, button, input, select, textarea, [role="button"]')) return;
        if (window.getSelection()?.toString()) return;
        onOpen(tx);
      }}
    >
      <td className="px-4 py-3 whitespace-nowrap">
        <a href={txHref} onClick={handleTxClick} className="block min-w-0">
          <div className="flex items-center gap-2">
            {tx.kind === 'income' ? (
              <ArrowDownLeft className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
            ) : (
              <ArrowUpRight className="w-3.5 h-3.5 text-rose-500 dark:text-rose-400 shrink-0" />
            )}
            <span className={`font-mono font-bold ${INK}`}>{tx.voucherNo}</span>
          </div>
          <div className="text-[11px] text-slate-400 dark:text-slate-500 tabular-nums pl-5">
            {formatShortDate(tx.txDate)}
          </div>
        </a>
      </td>
      <td className="px-4 py-3">
        <a href={txHref} onClick={handleTxClick} className="block min-w-0">
          <div className={`font-semibold ${INK}`}>{tx.head}</div>
          <div className={`text-[11px] ${MUTED}`}>
            {tx.subCategory}
            {needsDept ? (
              <span className="ml-1.5 text-amber-700 dark:text-amber-400 font-semibold">· Dept pending</span>
            ) : tx.department ? (
              <span className="ml-1.5 text-slate-400 dark:text-slate-500">· {tx.department}</span>
            ) : null}
          </div>
        </a>
      </td>
      <td className="px-4 py-3">
        <a href={txHref} onClick={handleTxClick} className="block min-w-0">
          <div className="font-medium text-slate-700 dark:text-slate-200">{tx.paymentMethod}</div>
          <div className="text-[11px] text-slate-400 dark:text-slate-500 font-mono">
            {tx.referenceNo || '—'}
            {tx.receiptSha && (
              <span className="ml-2 text-primary inline-flex items-center gap-0.5 font-sans">
                <Paperclip className="w-3 h-3" /> Photo
              </span>
            )}
          </div>
        </a>
      </td>
      <td className="px-4 py-3 max-w-md">
        <div className="flex items-center gap-1.5">
          <a href={txHref} onClick={handleTxClick} className={`font-semibold truncate hover:underline ${INK}`}>
            {tx.counterparty}
          </a>
          {linkedEmp && onOpenEmployee && empHref && (
            <a
              href={empHref}
              onClick={(e) => {
                if (!isPlainLeftClick(e)) return;
                e.preventDefault();
                onOpenEmployee(linkedEmp);
              }}
              className="text-[11px] font-semibold text-primary hover:underline shrink-0"
            >
              · {linkedEmp.code}
            </a>
          )}
        </div>
        <a href={txHref} onClick={handleTxClick} className={`block text-[11px] line-clamp-2 ${MUTED}`}>
          {tx.purpose}
        </a>
      </td>
      <td className="px-4 py-3 whitespace-nowrap">
        <a href={txHref} onClick={handleTxClick} className="block min-w-0">
          <div className="text-slate-600 dark:text-slate-300">{tx.createdByName || '—'}</div>
          {tx.status === 'flagged' ? (
            <div className="text-[11px] font-bold text-rose-600 dark:text-rose-400 inline-flex items-center gap-1">
              <AlertTriangle className="w-3 h-3" /> Flagged
            </div>
          ) : tx.editCount > 0 ? (
            <div className="text-[11px] font-semibold text-amber-700 dark:text-amber-400">
              {tx.editCount} edit{tx.editCount === 1 ? '' : 's'}
              {tx.amountChanged ? ' · amount changed' : ''}
            </div>
          ) : (
            <div className="text-[11px] text-slate-400 dark:text-slate-500">Original</div>
          )}
        </a>
      </td>
      <td
        data-role="amount"
        className={`px-4 py-3 text-right font-extrabold tabular-nums whitespace-nowrap ${
          tx.kind === 'income'
            ? 'text-emerald-700 dark:text-emerald-400'
            : 'text-rose-600 dark:text-rose-400'
        }`}
      >
        <a href={txHref} onClick={handleTxClick} className="block">
          {tx.kind === 'income' ? '+' : '-'}
          {formatBDT(tx.amountPaisa)}
        </a>
      </td>
      {(onEditTx || onDuplicateTx) && (
        <td data-role="actions" className="px-3 py-3 text-right whitespace-nowrap no-print">
          <div className="inline-flex items-center gap-1">
            {onEditTx && (
              <a
                href={editHref}
                onClick={(e) => {
                  if (!isPlainLeftClick(e)) return;
                  e.preventDefault();
                  onEditTx(tx);
                }}
                title="Edit voucher"
                aria-label={`Edit ${tx.voucherNo}`}
                className="w-7 h-7 rounded-lg border border-slate-200 dark:border-slate-700 bg-surface dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 hover:text-ink inline-grid place-items-center transition-colors"
              >
                <Edit3 className="w-3.5 h-3.5" />
              </a>
            )}
            {onDuplicateTx && (
              <a
                href={dupHref}
                onClick={(e) => {
                  if (!isPlainLeftClick(e)) return;
                  e.preventDefault();
                  onDuplicateTx(tx);
                }}
                title="Repeat / clone entry"
                aria-label={`Repeat ${tx.voucherNo}`}
                className="w-7 h-7 rounded-lg border border-slate-200 dark:border-slate-700 bg-surface dark:bg-slate-800 hover:bg-accent-soft dark:hover:bg-brand-950/50 text-slate-600 dark:text-slate-300 hover:text-primary inline-grid place-items-center transition-colors"
              >
                <Copy className="w-3.5 h-3.5" />
              </a>
            )}
          </div>
        </td>
      )}
    </tr>
  );
});

export const TransactionsLedger: React.FC<Props> = ({
  transactions,
  refreshKey = 0,
  heads,
  departments,
  employees,
  rentItems,
  onOpenTx,
  onEditTx,
  onDuplicateTx,
  onOpenEmployee,
  canEdit = false,
  onToast,
}) => {
  const [dates, setDates] = useState<{ from?: string; to?: string }>({});

  const [kindFilter, setKindFilter] = useState<'all' | LedgerKind>('all');
  const [headFilter, setHeadFilter] = useState('all');
  const [departmentFilter, setDepartmentFilter] = useState('all');
  const [methodFilter, setMethodFilter] = useState('all');
  const [auditFilter, setAuditFilter] = useState<
    'all' | 'edited' | 'amount_changed' | 'flagged' | 'receipt' | 'unclassified_dept'
  >('all');
  const [search, setSearch] = useState('');
  const [sortKey, setSortKey] = useState<TransactionSort>('newest');

  const [pageData, setPageData] = useState<TransactionPage | null>(null);
  const [loadingRows, setLoadingRows] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [unclassifiedDept, setUnclassifiedDept] = useState({ count: 0, totalPaisa: 0 });
  const [transactionFacets, setTransactionFacets] = useState({
    departments: [] as string[],
    paymentMethods: [] as string[],
  });
  const deferredSearch = useDeferredValue(search);

  const cb = useRef({ onOpenTx, onEditTx, onDuplicateTx, onOpenEmployee });
  cb.current = { onOpenTx, onEditTx, onDuplicateTx, onOpenEmployee };
  const stableOpen = useCallback((tx: LedgerTransaction) => cb.current.onOpenTx(tx), []);
  const stableEdit = useCallback((tx: LedgerTransaction) => cb.current.onEditTx?.(tx), []);
  const stableDup = useCallback((tx: LedgerTransaction) => cb.current.onDuplicateTx?.(tx), []);
  const stableEmp = useCallback((emp: Employee) => cb.current.onOpenEmployee?.(emp), []);

  const employeeById = useMemo(() => new Map(employees.map((e) => [e.id, e])), [employees]);

  const pageQuery = useMemo<TransactionListQuery>(
    () => ({
      limit: PAGE_SIZE,
      from: dates.from,
      to: dates.to,
      kind: kindFilter,
      head: headFilter === 'all' ? undefined : headFilter,
      department: departmentFilter === 'all' ? undefined : departmentFilter,
      paymentMethod: methodFilter === 'all' ? undefined : methodFilter,
      auditFilter,
      search: deferredSearch.trim(),
      sort: sortKey,
    }),
    [dates.from, dates.to, kindFilter, headFilter, departmentFilter, methodFilter, auditFilter, deferredSearch, sortKey],
  );

  useEffect(() => {
    let active = true;
    setLoadingRows(true);
    loadTransactions(pageQuery)
      .then((page) => {
        if (active) setPageData(page);
      })
      .catch((error: any) => {
        if (!active) return;
        setPageData(null);
        onToast(error?.message || 'Could not load transactions');
      })
      .finally(() => {
        if (active) setLoadingRows(false);
      });
    return () => {
      active = false;
    };
  }, [pageQuery, onToast, refreshKey]);

  useEffect(() => {
    let active = true;
    loadTransactionFacets()
      .then((facets) => {
        if (active) setTransactionFacets(facets);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [transactions]);

  useEffect(() => {
    let active = true;
    loadTransactions({ limit: 1, auditFilter: 'unclassified_dept' })
      .then((page) => {
        if (active) setUnclassifiedDept({ count: page.totalCount, totalPaisa: page.incomePaisa + page.expensePaisa });
      })
      .catch(() => {
        if (active) setUnclassifiedDept({ count: 0, totalPaisa: 0 });
      });
    return () => {
      active = false;
    };
  }, [transactions]);

  const filtered = pageData?.items || [];
  const totals = {
    inc: (pageData?.incomePaisa || 0) - (pageData?.expenseReturnPaisa || 0),
    ret: pageData?.expenseReturnPaisa || 0,
    exp: pageData?.expensePaisa || 0,
    net: pageData?.netPaisa || 0,
  };

  const loadMore = async () => {
    if (!pageData?.nextCursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const next = await loadTransactions({ ...pageQuery, cursor: pageData.nextCursor });
      setPageData((current) => (current ? { ...next, items: [...current.items, ...next.items] } : next));
    } catch (error: any) {
      onToast(error?.message || 'Could not load more transactions');
    } finally {
      setLoadingMore(false);
    }
  };

  const exportAllFiltered = () => {
    try {
      downloadTransactionExcel(
        pageQuery,
        dates.from && dates.to ? dateRangeLabel(dates.from, dates.to) : 'Daily-Ledger',
      );
    } catch (error: any) {
      onToast(error?.message || 'Could not start the transaction export');
    }
  };

  const uniqueHeadNames = useMemo(() => Array.from(new Set(heads.filter((head) => head.kind === 'income' || head.kind === 'expense').map((head) => head.name))), [heads]);

  const uniqueDepartmentNames = useMemo(() => {
    const set = new Set<string>([...departments.map((d) => d.name), ...transactionFacets.departments]);
    return Array.from(set);
  }, [departments, transactionFacets.departments]);

  const uniqueMethodNames = useMemo(() => {
    const set = new Set<string>([...PAYMENT_METHODS, ...transactionFacets.paymentMethods]);
    return Array.from(set);
  }, [transactionFacets.paymentMethods]);

  const departmentOptions = useMemo<FilterOption[]>(
    () => [
      { value: 'all', label: 'All Departments' },
      { value: '__none__', label: 'Unclassified Department' },
      ...uniqueDepartmentNames.map((d) => ({ value: d, label: d })),
    ],
    [uniqueDepartmentNames],
  );
  const headOptions = useMemo<FilterOption[]>(
    () => [{ value: 'all', label: 'All Channels & Offices' }, ...uniqueHeadNames.map((n) => ({ value: n, label: n }))],
    [uniqueHeadNames],
  );
  const methodOptions = useMemo<FilterOption[]>(
    () => [{ value: 'all', label: 'All Methods' }, ...uniqueMethodNames.map((m) => ({ value: m, label: m }))],
    [uniqueMethodNames],
  );

  const filtersActive =
    kindFilter !== 'all' ||
    headFilter !== 'all' ||
    departmentFilter !== 'all' ||
    methodFilter !== 'all' ||
    auditFilter !== 'all' ||
    search.trim() !== '' ||
    Boolean(dates.from);

  const clearFilters = () => {
    setKindFilter('all');
    setHeadFilter('all');
    setDepartmentFilter('all');
    setMethodFilter('all');
    setAuditFilter('all');
    setSearch('');
    setDates({});
  };

  const ctl =
    'h-9 w-full min-w-0 px-2.5 text-xs font-semibold text-ink bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl focus:outline-none focus:bg-surface dark:focus:bg-slate-900 focus:border-accent';

  return (
    <div className="space-y-2.5">
      {/* Department Reconciliation Notice */}
      {unclassifiedDept.count > 0 && (
        <div className="rounded-2xl border border-amber-200 dark:border-amber-800/70 bg-amber-50/80 dark:bg-amber-950/30 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 min-w-0">
            <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
            <div className="text-xs text-amber-900 dark:text-amber-200">
              <span className="font-bold">Department Reconciliation Needed:</span>{' '}
              {unclassifiedDept.count} entries totaling{' '}
              <b className="tabular-nums">{formatBDT(unclassifiedDept.totalPaisa)}</b> do not have a department assigned yet.
            </div>
          </div>
          <button
            type="button"
            onClick={() => setAuditFilter((cur) => (cur === 'unclassified_dept' ? 'all' : 'unclassified_dept'))}
            className={`h-8 px-3 rounded-xl text-xs font-bold border transition-colors shrink-0 ${
              auditFilter === 'unclassified_dept'
                ? 'bg-amber-600 border-amber-600 text-white'
                : 'bg-surface border-amber-300 dark:border-amber-700 text-amber-900 dark:text-amber-200 hover:bg-amber-100 dark:hover:bg-amber-950/60'
            }`}
          >
            {auditFilter === 'unclassified_dept' ? 'Show All Entries' : `Review ${unclassifiedDept.count} Unclassified`}
          </button>
        </div>
      )}

      {/* Slim summary strip */}
      <div className={`${SURFACE} px-4 py-2 grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-5 gap-x-4 gap-y-1`}>
        {[
          { label: 'Vouchers', cls: INK, value: <>{filtered.length} <span className={`text-[11px] font-semibold ${MUTED}`}>/ {pageData?.totalCount ?? 0}</span></> },
          { label: 'Income', cls: 'text-primary', value: formatBDT(totals.inc) },
          { label: 'Expense', cls: 'text-rose-600 dark:text-rose-400', value: formatBDT(totals.exp) },
          { label: 'Expense return', cls: 'text-amber-600 dark:text-amber-400', value: formatBDT(totals.ret) },
          { label: 'Net flow', cls: totals.net < 0 ? 'text-rose-600 dark:text-rose-400' : 'text-primary', value: formatBDT(totals.net) },
        ].map((m) => (
          <div key={m.label} className="flex items-baseline justify-between gap-2 min-w-0">
            <span className={`text-[11px] font-semibold uppercase tracking-wide ${MUTED}`}>{m.label}</span>
            <span className={`text-sm font-extrabold font-display tabular-nums truncate ${m.cls}`}>{m.value}</span>
          </div>
        ))}
      </div>

      {/* Compact search & filter panel: row 1 = search + dates + sort + actions, row 2 = five equal filters */}
      <div className={`${SURFACE} p-2 space-y-1.5`}>
        <div className="flex flex-wrap gap-1.5">
          <div className="relative flex-1 basis-full sm:basis-0 sm:min-w-[240px]">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search e.g. anhar loan, jakir advance 13 november, 5000..."
              aria-label="Search transactions"
              className={`${ctl} !pl-9 !pr-9 font-medium`}
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                aria-label="Clear search"
                className="absolute right-1.5 top-1/2 -translate-y-1/2 h-6 w-6 inline-flex items-center justify-center rounded-md text-slate-400 hover:text-ink hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
          <DateRangeButton
            from={dates.from}
            to={dates.to}
            onChange={(from, to) => setDates({ from, to })}
            className={ctl}
            wrapperClassName="flex-1 basis-[calc(50%-0.1875rem)] sm:flex-none sm:basis-40"
          />
          <FilterSelect
            ariaLabel="Sort by"
            value={sortKey}
            onChange={(v) => setSortKey(v as TransactionSort)}
            options={SORT_OPTIONS}
            defaultValue="newest"
            highlight={false}
            icon={<ArrowUpDown className="w-3.5 h-3.5 shrink-0 text-slate-400" />}
            className={ctl}
            wrapperClassName="flex-1 basis-[calc(50%-0.1875rem)] sm:flex-none sm:basis-44"
          />
          <button
            type="button"
            onClick={clearFilters}
            disabled={!filtersActive}
            title="Clear all filters"
            aria-label="Clear all filters"
            className={`h-9 flex-1 basis-[calc(50%-0.1875rem)] sm:flex-none sm:basis-auto inline-flex items-center justify-center gap-1.5 px-3 rounded-xl border text-xs font-semibold transition-colors ${
              filtersActive
                ? 'border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/50 text-rose-600 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-950/80'
                : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-400 dark:text-slate-500 cursor-default'
            }`}
          >
            <FilterX className="w-3.5 h-3.5 shrink-0" />
            <span className="whitespace-nowrap">Clear</span>
          </button>
          <button
            type="button"
            onClick={() => void exportAllFiltered()}
            title="Export filtered vouchers to Excel"
            className="h-9 flex-1 basis-[calc(50%-0.1875rem)] sm:flex-none sm:basis-auto px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-surface hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold text-ink inline-flex items-center justify-center gap-1.5 transition-colors"
          >
            <Download className="w-3.5 h-3.5 shrink-0 text-primary" />
            <span className="whitespace-nowrap">Export ({pageData?.totalCount ?? 0})</span>
          </button>
        </div>

        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-1.5">
          <FilterSelect ariaLabel="Type" value={kindFilter} onChange={(v) => setKindFilter(v as any)} options={KIND_OPTIONS_BASE} className={ctl} wrapperClassName="w-full" />
          <FilterSelect ariaLabel="Department" value={departmentFilter} onChange={setDepartmentFilter} options={departmentOptions} className={ctl} wrapperClassName="w-full" />
          <FilterSelect ariaLabel="Channel or office" value={headFilter} onChange={setHeadFilter} options={headOptions} className={ctl} wrapperClassName="w-full" />
          <FilterSelect ariaLabel="Payment method" value={methodFilter} onChange={setMethodFilter} options={methodOptions} className={ctl} wrapperClassName="w-full" />
          <FilterSelect ariaLabel="Audit state" value={auditFilter} onChange={(v) => setAuditFilter(v as any)} options={AUDIT_OPTIONS} className={`${ctl}`} wrapperClassName="w-full col-span-2 md:col-span-1" />
        </div>
      </div>

      {/* Ledger Table */}
      <section className={`${SURFACE} overflow-hidden`}>
        {filtered.length === 0 ? (
          <div className={`px-6 py-14 text-center text-sm ${MUTED}`}>
            {loadingRows ? 'Loading transactions…' : 'No transactions match your current filters.'}
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="m-stack w-full text-xs">
                <thead className="bg-slate-50 dark:bg-slate-900/70 border-b border-slate-200/80 dark:border-slate-700/80 text-left text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  <tr>
                    <th className="px-4 py-3">Voucher &amp; Date</th>
                    <th className="px-4 py-3">Dept / Head</th>
                    <th className="px-4 py-3">Method &amp; Ref #</th>
                    <th className="px-4 py-3">Party / Staff &amp; Why</th>
                    <th className="px-4 py-3">Entered By / Trail</th>
                    <th className="px-4 py-3 text-right">Amount</th>
                    {(onEditTx || onDuplicateTx) && <th className="px-3 py-3 text-right no-print">Quick</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {filtered.map((tx) => (
                    <LedgerRow
                      key={tx.id}
                      tx={tx}
                      linkedEmp={tx.employeeId ? employeeById.get(tx.employeeId) : undefined}
                      onOpen={stableOpen}
                      onEdit={onEditTx ? stableEdit : undefined}
                      onDuplicate={onDuplicateTx ? stableDup : undefined}
                      onOpenEmployee={onOpenEmployee ? stableEmp : undefined}
                    />
                  ))}
                </tbody>
              </table>
            </div>
            {pageData?.hasMore && (
              <div className="no-print flex flex-wrap items-center justify-center gap-3 px-4 py-3 border-t border-slate-100 dark:border-slate-800 text-xs">
                <span className={MUTED}>
                  Showing <b className={INK}>{filtered.length}</b> of <b className={INK}>{pageData.totalCount}</b>
                </span>
                <button
                  type="button"
                  disabled={loadingMore}
                  onClick={() => void loadMore()}
                  className="h-8 px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-surface dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 font-semibold text-ink disabled:opacity-50"
                >
                  {loadingMore ? 'Loading…' : `Show ${Math.min(PAGE_SIZE, pageData.totalCount - filtered.length)} more`}
                </button>
              </div>
            )}
          </>
        )}
      </section>
    </div>
  );
};
