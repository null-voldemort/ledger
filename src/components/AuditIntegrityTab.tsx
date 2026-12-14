import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  Copy,
  Lock,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Unlock,
  X,
} from 'lucide-react';
import type {
  AuditChainEntry,
  ChainVerificationResult,
  LedgerTransaction,
  PeriodLock,
} from '../types';
import { dhakaMonth } from '../utils/ledger';
import { formatBDT, formatDeltaBDT } from '../utils/money';
import { formatStamp } from '../utils/activity';
import { lockPeriod, unlockPeriod } from '../utils/cloud';
import { roleLabel } from '../utils/roles';
import { isPlainLeftClick, modalHash } from '../utils/appRoutes';

import { MonthPicker } from './DatePicker';

import { Select } from './Select';
interface Props {
  audit: AuditChainEntry[];
  verification: ChainVerificationResult | null;
  locks: PeriodLock[];
  transactions: LedgerTransaction[];
  isAdmin: boolean;
  onVerifyNow: () => Promise<void>;
  onLocksChanged: () => void;
  onOpenTx: (tx: LedgerTransaction) => void;
  onOpenTxId: (id: string) => void;
  onToast: (msg: string) => void;
}

type AuditSection = 'chain' | 'edits' | 'locks';

const INK = 'text-ink';
const MUTED = 'text-slate-500 dark:text-slate-400';
const CARD = 'bg-surface rounded-xl border border-slate-200/90 dark:border-slate-700/80';
const FIELD =
  'h-8 px-2.5 text-xs text-ink bg-surface dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg focus:outline-none focus:border-accent placeholder:text-slate-400';
const PAGE = 200;

const EVENT_TONE: Record<string, string> = {
  tx_edited: 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300',
  tx_voided: 'bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300',
  tx_restored: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300',
};
const eventTone = (t: string) => EVENT_TONE[t] || 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300';
const eventLabel = (t: string) => t.replace(/^tx_/, '').replace(/_/g, ' ');

export const AuditIntegrityTab: React.FC<Props> = ({
  audit,
  verification,
  locks,
  transactions,
  isAdmin,
  onVerifyNow,
  onLocksChanged,
  onOpenTx,
  onOpenTxId,
  onToast,
}) => {
  const [section, setSection] = useState<AuditSection>('chain');
  const [verifying, setVerifying] = useState(false);
  const [lockMonth, setLockMonth] = useState(dhakaMonth);
  const [lockNote, setLockNote] = useState('');
  const [unlockingKey, setUnlockingKey] = useState<string | null>(null);
  const [unlockReason, setUnlockReason] = useState('');
  const [unlockPassword, setUnlockPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState('all');
  const [limit, setLimit] = useState(PAGE);

  const numericEdits = useMemo(
    () =>
      audit
        .filter((a) => a.eventType === 'tx_edited' || a.eventType === 'tx_voided' || a.eventType === 'tx_restored')
        .sort((a, b) => b.seq - a.seq),
    [audit],
  );

  const eventTypes = useMemo(() => Array.from(new Set(audit.map((a) => a.eventType))).sort(), [audit]);

  const chainRows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return audit
      .filter((b) => typeFilter === 'all' || b.eventType === typeFilter)
      .filter(
        (b) =>
          !q ||
          `${b.voucherNo} ${b.actorName} ${b.reason} ${b.eventType} ${b.seq}`.toLowerCase().includes(q),
      )
      .sort((a, b) => b.seq - a.seq);
  }, [audit, query, typeFilter]);

  useEffect(() => { setLimit(PAGE); }, [query, typeFilter]);

  useEffect(() => {
    if (!unlockingKey) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      setUnlockingKey(null);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [unlockingKey]);

  const broken = verification?.ok === false;
  const issues = verification
    ? [
        ...verification.brokenLinks.map((b) => `Block #${b.seq} (${b.voucherNo}): ${b.issue}`),
        ...verification.stateMismatches.map((m) => `Voucher ${m.voucherNo}: ${m.issue}`),
      ]
    : [];

  const runVerify = async () => {
    setVerifying(true);
    try {
      await onVerifyNow();
      onToast('Audit chain checked');
    } finally {
      setVerifying(false);
    }
  };

  const handleLock = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await lockPeriod(lockMonth, lockNote.trim() || 'Signed off by Finance Admin');
      setLockNote('');
      onLocksChanged();
      onToast(`Month ${lockMonth} locked`);
    } catch (err: any) {
      setError(err?.message || 'Could not lock period.');
    } finally {
      setBusy(false);
    }
  };

  const handleUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!unlockingKey) return;
    setBusy(true);
    setError('');
    try {
      await unlockPeriod(unlockingKey, unlockReason.trim(), unlockPassword);
      onToast(`Month ${unlockingKey} unlocked`);
      setUnlockingKey(null);
      setUnlockReason('');
      setUnlockPassword('');
      onLocksChanged();
    } catch (err: any) {
      setError(err?.message || 'Could not unlock period.');
    } finally {
      setBusy(false);
    }
  };

  const openById = (txId: string) => {
    const found = transactions.find((t) => t.id === txId);
    if (found) onOpenTx(found);
    else onOpenTxId(txId);
  };

  const copyHash = async (hash: string) => {
    try {
      await navigator.clipboard.writeText(hash);
      onToast('Hash copied');
    } catch {
      onToast('Could not copy hash');
    }
  };

  const voucherLink = (ev: AuditChainEntry) =>
    ev.entryId && ev.voucherNo ? (
      <a
        href={modalHash('audit', 'transaction', ev.entryId)}
        onClick={(e) => {
          if (!isPlainLeftClick(e)) return;
          e.preventDefault();
          openById(ev.entryId);
        }}
        className="font-mono font-semibold text-primary hover:underline"
      >
        {ev.voucherNo}
      </a>
    ) : (
      <span className="font-mono text-slate-400">{ev.voucherNo || '—'}</span>
    );

  const tabs: { id: AuditSection; label: string; count: number }[] = [
    { id: 'chain', label: 'Audit chain', count: audit.length },
    { id: 'edits', label: 'Edits & voids', count: numericEdits.length },
    { id: 'locks', label: 'Period locks', count: locks.length },
  ];

  return (
    <div className="space-y-3">
      {/* Status strip */}
      <section
        className={`rounded-xl border px-3.5 py-2.5 flex flex-wrap items-center gap-x-3 gap-y-2 ${
          broken
            ? 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800 text-rose-950 dark:text-rose-100'
            : 'bg-accent-soft dark:bg-brand-950/35 border-accent-border dark:border-brand-800/70 text-ink'
        }`}
      >
        <span className={`grid place-items-center w-8 h-8 rounded-lg shrink-0 ${broken ? 'bg-rose-600 text-white' : 'bg-primary text-on-primary'}`}>
          {broken ? <ShieldAlert className="w-4 h-4" /> : <ShieldCheck className="w-4 h-4" />}
        </span>
        <div className="min-w-0 flex-1 basis-60">
          <div className="text-[13px] font-bold">
            {broken
              ? 'Tamper alert: hash chain or database mismatch'
              : verification?.ok
                ? 'Hash chain verified, no unrecorded edits'
                : 'Not verified yet'}
          </div>
          <div className="text-[11px] opacity-80">
            {verification
              ? `${verification.totalEntries} blocks checked · ${formatStamp(verification.checkedAt)}`
              : 'Run a check to inspect every block.'}
          </div>
        </div>
        <button
          type="button"
          disabled={verifying}
          onClick={runVerify}
          className="h-8 px-3 rounded-lg bg-primary hover:bg-primary-hover text-on-primary text-xs font-bold inline-flex items-center gap-1.5 shrink-0 transition-colors disabled:opacity-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${verifying ? 'animate-spin' : ''}`} />
          {verifying ? 'Checking…' : 'Verify chain'}
        </button>
        {issues.length > 0 && (
          <ul className="basis-full text-[11px] text-rose-700 dark:text-rose-300 font-mono space-y-0.5 max-h-24 overflow-auto">
            {issues.map((t, i) => <li key={i}>{t}</li>)}
          </ul>
        )}
      </section>

      {error && (
        <div role="alert" className="flex items-start gap-2 rounded-lg bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 px-3 py-2 text-xs text-rose-700 dark:text-rose-300 font-medium">
          <span className="flex-1">{error}</span>
          <button type="button" aria-label="Dismiss" onClick={() => setError('')}><X className="w-3.5 h-3.5" /></button>
        </div>
      )}

      {/* Section tabs */}
      <div role="tablist" aria-label="Audit sections" className="flex gap-1 border-b border-slate-200/80 dark:border-slate-700/80">
        {tabs.map((t) => {
          const active = section === t.id;
          return (
            <button
              key={t.id}
              role="tab"
              type="button"
              aria-selected={active}
              onClick={() => setSection(t.id)}
              className={`px-3 h-9 -mb-px text-xs font-semibold border-b-2 inline-flex items-center gap-1.5 transition-colors ${
                active
                  ? 'border-primary text-primary'
                  : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-ink'
              }`}
            >
              {t.label}
              <span className={`text-[10px] tabular-nums px-1.5 rounded-full ${active ? 'bg-primary/10' : 'bg-slate-100 dark:bg-slate-800'}`}>{t.count}</span>
            </button>
          );
        })}
      </div>

      {/* Audit chain */}
      {section === 'chain' && (
        <section className={`${CARD} overflow-hidden`}>
          <div className="px-3 py-2 border-b border-slate-100 dark:border-slate-800 flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[12rem]">
              <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search voucher, actor, reason…"
                aria-label="Search audit chain"
                className={`${FIELD} w-full pl-8`}
              />
            </div>
            <Select value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)} aria-label="Event type" className={FIELD}>
              <option value="all">All events</option>
              {eventTypes.map((t) => <option key={t} value={t}>{eventLabel(t)}</option>)}
            </Select>
            <span className={`text-[11px] tabular-nums ${MUTED}`}>{chainRows.length} of {audit.length}</span>
          </div>
          <div className="max-h-[62vh] overflow-auto">
            <table className="m-stack w-full text-xs">
              <thead className="sticky top-0 bg-slate-50 dark:bg-slate-900 border-b border-slate-200/80 dark:border-slate-700/80 text-left text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                <tr>
                  <th className="px-3 py-2">#</th>
                  <th className="px-3 py-2">When</th>
                  <th className="px-3 py-2">Event</th>
                  <th className="px-3 py-2">Voucher</th>
                  <th className="px-3 py-2">Actor</th>
                  <th className="px-3 py-2">Reason</th>
                  <th className="px-3 py-2">Hash</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {chainRows.slice(0, limit).map((b) => (
                  <tr key={b.seq} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/60">
                    <td className="px-3 py-1.5 font-mono font-bold text-slate-500 dark:text-slate-400 tabular-nums">{b.seq}</td>
                    <td className={`px-3 py-1.5 whitespace-nowrap ${MUTED}`}>{formatStamp(b.at)}</td>
                    <td className="px-3 py-1.5 whitespace-nowrap">
                      <span className={`px-1.5 py-0.5 rounded text-[10px] font-bold uppercase tracking-wide ${eventTone(b.eventType)}`}>{eventLabel(b.eventType)}</span>
                    </td>
                    <td className="px-3 py-1.5 whitespace-nowrap">{voucherLink(b)}</td>
                    <td className="px-3 py-1.5 whitespace-nowrap text-slate-700 dark:text-slate-200">{b.actorName}</td>
                    <td className={`px-3 py-1.5 max-w-xs truncate ${MUTED}`} title={b.reason}>{b.reason || '—'}</td>
                    <td className="px-3 py-1.5 whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => void copyHash(b.entryHash)}
                        title={`Copy full hash\n${b.entryHash}`}
                        className="inline-flex items-center gap-1 font-mono text-[11px] text-slate-400 dark:text-slate-500 hover:text-primary"
                      >
                        {b.entryHash.slice(0, 10)}… <Copy className="w-3 h-3" />
                      </button>
                    </td>
                  </tr>
                ))}
                {chainRows.length === 0 && (
                  <tr><td colSpan={7} className={`px-3 py-8 text-center ${MUTED}`}>No blocks match.</td></tr>
                )}
              </tbody>
            </table>
          </div>
          {chainRows.length > limit && (
            <div className="px-3 py-2 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-[11px]">
              <span className={MUTED}>Showing {limit} of {chainRows.length}</span>
              <button type="button" onClick={() => setLimit((n) => n + PAGE)} className="h-7 px-3 rounded-md border border-slate-200 dark:border-slate-700 font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800">
                Show more
              </button>
            </div>
          )}
        </section>
      )}

      {/* Edits & voids */}
      {section === 'edits' && (
        <section className={`${CARD} overflow-hidden`}>
          {numericEdits.length === 0 ? (
            <div className={`p-8 text-center text-xs ${MUTED}`}>No entries have been edited or voided yet.</div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-[68vh] overflow-y-auto">
              {numericEdits.map((ev) => (
                <div key={ev.seq} className="px-3 py-2.5 space-y-1 hover:bg-slate-50/70 dark:hover:bg-slate-800/50">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                    <span className={`px-1.5 py-0.5 rounded text-[10px] font-bold uppercase tracking-wide ${eventTone(ev.eventType)}`}>{eventLabel(ev.eventType)}</span>
                    {voucherLink(ev)}
                    <span className="text-slate-600 dark:text-slate-300">{ev.actorName} ({roleLabel(ev.actorRole)})</span>
                    {ev.amountDeltaPaisa ? (
                      <span className="font-mono font-bold text-amber-700 dark:text-amber-400">{formatDeltaBDT(ev.amountDeltaPaisa)}</span>
                    ) : null}
                    <span className="ml-auto text-[11px] text-slate-400 dark:text-slate-500">{formatStamp(ev.at)}</span>
                  </div>
                  <div className="text-xs text-slate-700 dark:text-slate-300"><b>Reason:</b> {ev.reason || '—'}</div>
                  {ev.diff.length > 0 && (
                    <div className="font-mono text-[11px] space-y-0.5">
                      {ev.diff.map((d, idx) => (
                        <div key={idx} className="flex flex-wrap items-baseline gap-1.5">
                          <span className={`font-semibold ${MUTED}`}>{d.field}:</span>
                          <span className="text-rose-600 dark:text-rose-400 line-through">{d.from || '(empty)'}</span>
                          <span className="text-slate-400">→</span>
                          <span className="text-primary font-semibold">{d.to || '(empty)'}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Period locks */}
      {section === 'locks' && (
        <section className={`${CARD} overflow-hidden`}>
          {isAdmin && (
            <form
              onSubmit={handleLock}
              className="px-3 py-2.5 border-b border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 flex flex-wrap items-center gap-2"
            >
              <span className={`text-xs font-bold ${INK} flex items-center gap-1.5`}><Lock className="w-3.5 h-3.5 text-primary" />Lock a month</span>
              <MonthPicker
                required
                value={lockMonth}
                onChange={setLockMonth}
                ariaLabel="Month to lock"
                className={`${FIELD} w-40`}
              />
              <input
                type="text"
                placeholder="Sign-off note (optional)"
                value={lockNote}
                onChange={(e) => setLockNote(e.target.value)}
                className={`${FIELD} flex-1 min-w-[10rem]`}
              />
              <button disabled={busy} className="h-8 px-3.5 rounded-lg bg-primary hover:bg-primary-hover text-on-primary text-xs font-bold disabled:opacity-50 transition-colors">
                Lock {lockMonth}
              </button>
            </form>
          )}
          {locks.length === 0 ? (
            <p className={`text-xs text-center py-8 ${MUTED}`}>No months locked yet. Locked months can't be edited or voided.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="m-stack w-full text-xs">
                <thead className="bg-slate-50 dark:bg-slate-900 border-b border-slate-200/80 dark:border-slate-700/80 text-left text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  <tr>
                    <th className="px-3 py-2">Month</th>
                    <th className="px-3 py-2 text-right">Income</th>
                    <th className="px-3 py-2 text-right">Returns</th>
                    <th className="px-3 py-2 text-right">Expense</th>
                    <th className="px-3 py-2 text-right">Closing</th>
                    <th className="px-3 py-2">Locked by</th>
                    {isAdmin && <th className="px-3 py-2" />}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {locks.map((l) => (
                    <tr key={l.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/60">
                      <td className={`px-3 py-1.5 whitespace-nowrap font-semibold ${INK}`}>
                        <Lock className="w-3 h-3 inline -mt-0.5 mr-1 text-accent" />{l.label} <span className={`font-normal ${MUTED}`}>({l.periodKey})</span>
                      </td>
                      <td className="px-3 py-1.5 text-right tabular-nums">{formatBDT(l.incomePaisa)}</td>
                      <td className="px-3 py-1.5 text-right tabular-nums text-teal-700 dark:text-teal-400">{formatBDT(l.expenseReturnPaisa || 0)}</td>
                      <td className="px-3 py-1.5 text-right tabular-nums">{formatBDT(l.expensePaisa)}</td>
                      <td className={`px-3 py-1.5 text-right tabular-nums font-bold ${INK}`}>{formatBDT(l.closingPaisa)}</td>
                      <td className={`px-3 py-1.5 ${MUTED}`}>{l.lockedByName} · {formatStamp(l.lockedAt)}</td>
                      {isAdmin && (
                        <td className="px-3 py-1.5 text-right">
                          <button
                            type="button"
                            onClick={() => { setError(''); setUnlockReason(''); setUnlockPassword(''); setUnlockingKey(l.periodKey); }}
                            className="inline-flex items-center gap-1 h-7 px-2 rounded-md border border-rose-200 dark:border-rose-800/60 text-[11px] font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                          >
                            <Unlock className="w-3 h-3" /> Unlock
                          </button>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {unlockingKey && createPortal(
        <div
          className="no-print fixed inset-0 z-[130] flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-sm"
          onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) setUnlockingKey(null); }}
        >
          <form
            role="alertdialog"
            aria-modal="true"
            data-pace-stealth="true"
            aria-label={`Unlock ${unlockingKey}`}
            onSubmit={handleUnlock}
            className="w-full max-w-sm rounded-2xl border border-rose-200 dark:border-rose-800/60 bg-surface shadow-xl p-4 space-y-2.5"
          >
            <div className="text-xs font-bold text-rose-900 dark:text-rose-200 flex items-center gap-1.5">
              <AlertTriangle className="w-4 h-4 text-rose-600" /> Unlock {unlockingKey}
            </div>
            {error && <div role="alert" className="text-xs font-medium text-rose-700 dark:text-rose-300">{error}</div>}
            <input
              type="text"
              required
              autoFocus
              placeholder="Mandatory unlock reason…"
              value={unlockReason}
              onChange={(e) => setUnlockReason(e.target.value)}
              className={`${FIELD} h-9 w-full border-rose-200 dark:border-rose-800`}
            />
            <input
              type="password"
              required
              autoComplete="current-password"
              placeholder="Confirm Admin password"
              value={unlockPassword}
              onChange={(e) => setUnlockPassword(e.target.value)}
              className={`${FIELD} h-9 w-full border-rose-200 dark:border-rose-800`}
            />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setUnlockingKey(null)} className="h-8 px-3 text-xs text-slate-600 dark:text-slate-300">Cancel</button>
              <button disabled={busy} className="h-8 px-3.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold disabled:opacity-50">
                {busy ? 'Unlocking…' : 'Confirm unlock'}
              </button>
            </div>
          </form>
        </div>,
        document.body,
      )}
    </div>
  );
};
