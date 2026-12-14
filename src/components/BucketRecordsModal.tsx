import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, ArrowDownLeft, ArrowUpRight, Copy, Edit3, Search, X } from 'lucide-react';
import type { LedgerKind, LedgerTransaction } from '../types';
import { formatShortDate } from '../utils/ledger';
import { formatBDT } from '../utils/money';
import { loadTransactions, type TransactionPage, type TransactionSort } from '../utils/cloud';
import { appendModalHash, isPlainLeftClick, modalHash } from '../utils/appRoutes';
import { ScrollLock } from './ScrollLock';

import { Select } from './Select';
interface Props {
  /** The channel (income) or office (expense) whose records are shown; null keeps the modal closed. */
  bucket: { kind: LedgerKind; head: string; count: number; totalPaisa: number } | null;
  from: string;
  to: string;
  periodLabel: string;
  /** Changes whenever data was saved elsewhere, so the list reloads. */
  refreshKey?: number;
  onClose: () => void;
  onOpenTx: (tx: LedgerTransaction) => void;
  onEditTx?: (tx: LedgerTransaction) => void;
  onDuplicateTx?: (tx: LedgerTransaction) => void;
}

const INK = 'text-ink';
const PAGE = 100;

const SORTS: { value: TransactionSort; label: string }[] = [
  { value: 'newest', label: 'Newest first' },
  { value: 'oldest', label: 'Oldest first' },
  { value: 'amount_desc', label: 'Amount: high → low' },
  { value: 'amount_asc', label: 'Amount: low → high' },
  { value: 'party_asc', label: 'Party: A → Z' },
];

/** Big dialog with every record of one channel/office for the chosen period. Opened by double-clicking a Sheet row. */
export const BucketRecordsModal: React.FC<Props> = ({
  bucket, from, to, periodLabel, refreshKey = 0, onClose, onOpenTx, onEditTx, onDuplicateTx,
}) => {
  const [page, setPage] = useState<TransactionPage | null>(null);
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState<TransactionSort>('newest');
  const [loading, setLoading] = useState(false);
  const [loadedKey, setLoadedKey] = useState('');
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState('');
  const openKey = bucket ? `${bucket.kind}|${bucket.head}|${from}|${to}` : '';
  const bucketIdentity = bucket ? `${bucket.kind}|${bucket.head}` : '';
  const lastBucketIdentity = useRef('');

  useEffect(() => {
    if (bucketIdentity !== lastBucketIdentity.current) {
      lastBucketIdentity.current = bucketIdentity;
      setSearch('');
      setSort('newest');
      setPage(null);
      setLoadedKey('');
    }
  }, [bucketIdentity]);

  useEffect(() => {
    if (!bucket) return;
    let active = true;
    setLoading(true);
    setError('');
    const runFetch = () => {
      loadTransactions({ from, to, limit: PAGE, kind: bucket.kind, head: bucket.head, search: search.trim(), sort })
        .then((p) => {
          if (active) {
            setPage(p);
            setLoadedKey(openKey);
          }
        })
        .catch((e: any) => {
          if (active) {
            setError(e?.message || 'Could not load the records.');
            setLoadedKey(openKey);
          }
        })
        .finally(() => {
          if (active) setLoading(false);
        });
    };
    const trimmedSearch = search.trim();
    if (!trimmedSearch) {
      runFetch();
      return () => { active = false; };
    }
    const t = window.setTimeout(runFetch, 220);
    return () => { active = false; window.clearTimeout(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openKey, search, sort, refreshKey]);

  useEffect(() => {
    if (!bucket) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !document.querySelector('[role="dialog"][aria-label]:not([data-bucket-modal])')) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [bucket, onClose]);

  if (!bucket) return null;
  const income = bucket.kind === 'income';
  const items = loadedKey === openKey || page !== null ? (page?.items || []) : [];
  const isInitialLoading = loadedKey !== openKey && (loading || page === null);

  const loadMore = async () => {
    if (!page?.nextCursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const next = await loadTransactions({ from, to, limit: PAGE, kind: bucket.kind, head: bucket.head, search: search.trim(), sort, cursor: page.nextCursor });
      setPage((cur) => (cur ? { ...next, items: [...cur.items, ...next.items] } : next));
    } catch (e: any) {
      setError(e?.message || 'Could not load more records.');
    } finally {
      setLoadingMore(false);
    }
  };

  const showEdit = Boolean(onEditTx);
  const showDup = Boolean(onDuplicateTx);
  const routeSegment = `records/${bucket.kind}/${from}/${to}/${encodeURIComponent(bucket.head)}`;
  const bucketBaseHash = modalHash('sheet', routeSegment);

  return (
    <div
      className="no-print log-modal-overlay fixed inset-0 z-[70] flex items-center justify-center p-3 sm:p-6 bg-slate-950/60"
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <ScrollLock />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`${bucket.head} records`}
        data-bucket-modal=""
        data-pace-route={routeSegment}
        className="log-modal-panel bg-surface w-full max-w-6xl h-[min(46rem,88vh)] rounded-2xl shadow-xl border border-slate-200/80 dark:border-slate-700/80 overflow-hidden flex flex-col"
      >
        <div className="shrink-0 px-5 sm:px-6 py-4 border-b border-slate-100 dark:border-slate-800 flex flex-wrap items-center gap-3">
          <span className={`grid place-items-center w-10 h-10 rounded-xl shrink-0 ${
            income
              ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-600 dark:text-emerald-400'
              : 'bg-rose-50 dark:bg-rose-950/50 text-rose-600 dark:text-rose-400'
          }`}>
            {income ? <ArrowDownLeft className="w-5 h-5" /> : <ArrowUpRight className="w-5 h-5" />}
          </span>
          <div className="min-w-0">
            <h2 className={`text-base font-bold truncate ${INK}`}>{bucket.head}</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {income ? 'Income' : 'Expense'} · {periodLabel} · {bucket.count} {bucket.count === 1 ? 'record' : 'records'} · <b className={INK}>{formatBDT(bucket.totalPaisa)}</b>
            </p>
          </div>

          <div className="ml-auto flex flex-wrap items-center gap-2">
            <div className="relative w-52 sm:w-56">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search voucher, payee, ref..."
                aria-label="Search records"
                className="h-9 w-full pl-8 pr-2.5 text-xs font-medium text-ink bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl focus:outline-none focus:bg-surface dark:focus:bg-slate-900 focus:border-accent placeholder:text-slate-400 dark:placeholder:text-slate-500"
              />
            </div>
            <Select
              value={sort}
              onChange={(e) => setSort(e.target.value as TransactionSort)}
              aria-label="Sort records"
              className="h-9 px-2.5 text-xs font-semibold text-ink bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl focus:outline-none focus:border-accent"
            >
              {SORTS.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
            </Select>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="grid place-items-center w-9 h-9 rounded-lg text-slate-400 hover:text-ink hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 min-h-0 overflow-auto">
          {error && <div role="alert" className="m-4 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/60 px-3.5 py-2.5 text-xs text-rose-700 dark:text-rose-300 font-medium">{error}</div>}
          {!isInitialLoading && !loading && items.length === 0 && !error ? (
            <div className="h-full flex items-center justify-center px-6 py-16 text-center text-sm text-slate-400">
              {search ? 'No records match your search.' : `No records in ${bucket.head} for ${periodLabel}.`}
            </div>
          ) : (
            <table className={`m-stack w-full text-xs transition-opacity duration-150 ${loading && items.length > 0 ? 'opacity-60' : 'opacity-100'}`}>
              <thead className="sticky top-0 z-10 bg-slate-50 dark:bg-slate-900 border-b border-slate-200/70 dark:border-slate-700/70 text-left text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                <tr>
                  <th className="px-4 py-2.5">Voucher / Date</th>
                  <th className="px-4 py-2.5">Category</th>
                  <th className="px-4 py-2.5">Method &amp; Ref</th>
                  <th className="px-4 py-2.5">{income ? 'From / Remarks' : 'Paid to / Remarks'}</th>
                  <th className="px-4 py-2.5">Audit</th>
                  <th className="px-4 py-2.5 text-right">Amount</th>
                  {(showEdit || showDup) && <th className="px-3 py-2.5 text-right">Quick</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {isInitialLoading && items.length === 0 && (
                  Array.from({ length: 6 }).map((_, idx) => (
                    <tr key={`sk-${idx}`} className="animate-pulse">
                      <td className="px-4 py-3.5"><div className="h-3.5 w-20 rounded bg-slate-200/80 dark:bg-slate-700/60" /><div className="h-2.5 w-14 rounded bg-slate-100 dark:bg-slate-800 mt-1.5" /></td>
                      <td className="px-4 py-3.5"><div className="h-3.5 w-24 rounded bg-slate-200/80 dark:bg-slate-700/60" /></td>
                      <td className="px-4 py-3.5"><div className="h-3.5 w-20 rounded bg-slate-200/80 dark:bg-slate-700/60" /></td>
                      <td className="px-4 py-3.5"><div className="h-3.5 w-44 rounded bg-slate-200/80 dark:bg-slate-700/60" /></td>
                      <td className="px-4 py-3.5"><div className="h-3.5 w-14 rounded bg-slate-200/80 dark:bg-slate-700/60" /></td>
                      <td className="px-4 py-3.5 text-right"><div className="h-3.5 w-20 rounded bg-slate-200/80 dark:bg-slate-700/60 ml-auto" /></td>
                      {(showEdit || showDup) && <td className="px-3 py-3.5" />}
                    </tr>
                  ))
                )}
                {items.map((tx) => {
                  const txHref = appendModalHash(bucketBaseHash, 'transaction', tx.id);
                  const editHref = appendModalHash(bucketBaseHash, 'edit-entry', tx.id);
                  const dupHref = appendModalHash(bucketBaseHash, 'duplicate-entry', tx.id);
                  const handleTxClick = (e: React.MouseEvent<HTMLAnchorElement>) => {
                    if (!isPlainLeftClick(e)) return;
                    e.preventDefault();
                    onOpenTx(tx);
                  };
                  return (
                    <tr key={tx.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/60 transition-colors">
                      <td className="px-4 py-3 whitespace-nowrap">
                        <a href={txHref} onClick={handleTxClick} className="block min-w-0">
                          <div className={`font-mono font-bold ${INK}`}>{tx.voucherNo}</div>
                          <div className="text-[11px] text-slate-400 tabular-nums">{formatShortDate(tx.txDate)}</div>
                        </a>
                      </td>
                      <td className="px-4 py-3" data-label="Category">
                        <a href={txHref} onClick={handleTxClick} className="block min-w-0">
                          <div className={`font-semibold ${INK}`}>{tx.subCategory}</div>
                          {tx.department ? <div className="text-[11px] text-slate-400">{tx.department}</div> : null}
                        </a>
                      </td>
                      <td className="px-4 py-3" data-label="Method & Ref">
                        <a href={txHref} onClick={handleTxClick} className="block min-w-0">
                          <div className="font-medium text-slate-700 dark:text-slate-300">{tx.paymentMethod}</div>
                          <div className="text-[11px] text-slate-400 font-mono">{tx.referenceNo || 'No ref'}</div>
                        </a>
                      </td>
                      <td className="px-4 py-3 max-w-md" data-label={income ? 'From / Remarks' : 'Paid to / Remarks'}>
                        <a href={txHref} onClick={handleTxClick} className="block min-w-0">
                          <div className={`font-semibold truncate ${INK}`}>{tx.counterparty}</div>
                          {tx.purpose ? <div className="text-[11px] text-slate-500 dark:text-slate-400 line-clamp-2">{tx.purpose}</div> : null}
                        </a>
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap" data-label="Audit">
                        <a href={txHref} onClick={handleTxClick} className="block min-w-0">
                          {tx.status === 'flagged' ? (
                            <span className="font-bold text-rose-600 dark:text-rose-400 inline-flex items-center gap-1"><AlertTriangle className="w-3.5 h-3.5" /> Flagged</span>
                          ) : tx.editCount > 0 ? (
                            <span className="font-semibold text-amber-700 dark:text-amber-300">{tx.editCount} edit{tx.editCount === 1 ? '' : 's'}{tx.amountChanged ? ' (amount)' : ''}</span>
                          ) : (
                            <span className="text-slate-400">Original</span>
                          )}
                        </a>
                      </td>
                      <td data-role="amount" className={`px-4 py-3 text-right font-bold tabular-nums whitespace-nowrap ${income ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
                        <a href={txHref} onClick={handleTxClick} className="block">
                          {income ? '+' : '-'}{formatBDT(tx.amountPaisa)}
                        </a>
                      </td>
                      {(showEdit || showDup) && (
                        <td data-role="actions" className="px-3 py-3 text-right whitespace-nowrap">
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
                                className="w-7 h-7 rounded-lg border border-slate-200 dark:border-slate-700 bg-surface dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 hover:text-ink inline-grid place-items-center transition-colors"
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
                                title="Repeat entry"
                                aria-label={`Repeat ${tx.voucherNo}`}
                                className="w-7 h-7 rounded-lg border border-slate-200 dark:border-slate-700 bg-surface dark:bg-slate-800 hover:bg-accent/10 text-slate-600 dark:text-slate-300 hover:text-primary inline-grid place-items-center transition-colors"
                              >
                                <Copy className="w-3.5 h-3.5" />
                              </a>
                            )}
                          </div>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>

        <div className="shrink-0 px-5 sm:px-6 py-3 border-t border-slate-100 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/40 flex items-center gap-3 text-xs">
          <span className="text-slate-500 dark:text-slate-400">Showing {items.length} of {page?.totalCount ?? bucket.count}</span>
          {page?.hasMore && (
            <button type="button" disabled={loadingMore} onClick={() => void loadMore()} className="h-8 rounded-xl border border-slate-200 dark:border-slate-700 bg-surface dark:bg-slate-800 px-3 font-semibold text-ink disabled:opacity-50">
              {loadingMore ? 'Loading…' : 'Load more'}
            </button>
          )}
          <span className="ml-auto text-slate-400 hidden sm:inline">Click a voucher for its full history</span>
        </div>
      </div>
    </div>
  );
};
