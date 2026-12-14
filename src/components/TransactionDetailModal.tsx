import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  CheckCircle2,
  Copy,
  Edit3,
  FileText,
  History,
  Paperclip,
  ShieldAlert,
  Trash2,
  X,
} from 'lucide-react';
import type { LedgerTransaction } from '../types';
import { formatBDT, formatDeltaBDT } from '../utils/money';
import { formatShortDate } from '../utils/ledger';
import { formatStamp } from '../utils/activity';
import { verifyOrFlagTransaction, voidTransaction } from '../utils/cloud';
import { ScrollLock } from './ScrollLock';
import { roleLabel } from '../utils/roles';
import { isPlainLeftClick, modalHash } from '../utils/appRoutes';
import type { LedgerView } from './Sidebar';

interface Props {
  tx: LedgerTransaction | null;
  currentView?: LedgerView;
  isAdmin: boolean;
  isFather?: boolean;
  /** Admin or accountant: may edit and void. Verify/flag stay admin-only. */
  canEdit: boolean;
  onClose: () => void;
  onEdit: (tx: LedgerTransaction) => void;
  onDuplicate?: (tx: LedgerTransaction) => void;
  onChanged: () => void;
  onToast: (msg: string) => void;
}

export const TransactionDetailModal: React.FC<Props> = ({
  tx,
  currentView = 'ledger',
  isAdmin,
  isFather = false,
  canEdit,
  onClose,
  onEdit,
  onDuplicate,
  onChanged,
  onToast,
}) => {
  const [voiding, setVoiding] = useState(false);
  const [voidReason, setVoidReason] = useState('');
  const [flagging, setFlagging] = useState(false);
  const [flagNote, setFlagNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!voiding && !flagging) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      setVoiding(false);
      setFlagging(false);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [voiding, flagging]);

  if (!tx) return null;

  const categoryGroup = tx.categoryGroup || 'general';
  const fixedExpenseDetails = ['edc_project', 'office_pantry', 'electricity', 'product_purchase'].includes(categoryGroup);
  const canEditEntry = canEdit && tx.categoryGroup !== 'expense_return' && !fixedExpenseDetails;
  const canVoid = canEdit && (categoryGroup === 'general' || categoryGroup === 'expense_return' || ['edc_project', 'office_pantry', 'electricity'].includes(categoryGroup) || (categoryGroup === 'product_purchase' && isAdmin));

  const handleVoid = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isFather && voidReason.trim().length < 4) {
      setError('Please enter a reason (at least 4 characters) to void this entry.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await voidTransaction(tx.id, isFather ? '' : voidReason.trim());
      onToast(isFather ? `${tx.voucherNo} deleted` : `${tx.voucherNo} moved to Voided Bin`);
      onChanged();
      onClose();
    } catch (err: any) {
      setError(err?.message || (isFather ? 'Could not delete transaction.' : 'Could not void transaction.'));
    } finally {
      setBusy(false);
    }
  };

  const handleStatus = async (status: 'verified' | 'flagged', note = '') => {
    setBusy(true);
    setError('');
    try {
      await verifyOrFlagTransaction(tx.id, status, note);
      onToast(status === 'verified' ? `${tx.voucherNo} marked verified` : `${tx.voucherNo} flagged for review`);
      setFlagging(false);
      setFlagNote('');
      onChanged();
    } catch (err: any) {
      setError(err?.message || 'Could not update verification status.');
    } finally {
      setBusy(false);
    }
  };

  const detailRow = (label: string, value: React.ReactNode) => (
    <div className="py-2.5 border-b border-slate-100 dark:border-slate-800 last:border-b-0 flex flex-col sm:flex-row sm:items-baseline gap-1 sm:gap-4">
      <span className="sm:w-40 shrink-0 text-xs font-semibold text-slate-500 dark:text-slate-400">{label}</span>
      <span className="text-sm text-ink font-medium break-words">{value || '—'}</span>
    </div>
  );

  return (
    <div className="no-print fixed inset-0 z-[72] flex items-center justify-center p-3 sm:p-6 bg-slate-950/60 backdrop-blur-sm">
      <ScrollLock />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`Transaction ${tx.voucherNo}`}
        data-pace-route={`transaction/${tx.id}`}
        className="bg-surface w-full max-w-3xl rounded-2xl shadow-xl border border-slate-200/80 dark:border-slate-700/80 overflow-hidden max-h-[90vh] flex flex-col"
      >
        <div className="shrink-0 px-4 sm:px-6 py-4 border-b border-slate-100 dark:border-slate-800 flex flex-wrap sm:flex-nowrap items-center gap-x-3 gap-y-2">
          <span
            className={`grid place-items-center w-10 h-10 shrink-0 rounded-xl ${
              tx.kind === 'income'
                ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-600 dark:text-emerald-400'
                : 'bg-rose-50 dark:bg-rose-950/50 text-rose-600 dark:text-rose-400'
            }`}
          >
            {tx.kind === 'income' ? <ArrowDownLeft className="w-5 h-5" /> : <ArrowUpRight className="w-5 h-5" />}
          </span>
          <div className="min-w-0 flex-1 basis-40">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base font-bold text-ink font-mono break-all">{tx.voucherNo}</h2>
              <span className="text-xs text-slate-300 dark:text-slate-600">·</span>
              <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">{tx.head}</span>
              {tx.status === 'flagged' && (
                <span className="text-xs font-bold text-rose-600 dark:text-rose-400 flex items-center gap-1">
                  · <AlertTriangle className="w-3.5 h-3.5" /> Flagged for Verification
                </span>
              )}
              {tx.amountChanged && (
                <span className="text-xs font-bold text-amber-600 dark:text-amber-400">· Amount Edited</span>
              )}
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {tx.createdByName
                ? `Recorded by ${tx.createdByName} on ${formatStamp(tx.createdAt)}`
                : `Recorded on ${formatStamp(tx.createdAt)}`}
            </p>
          </div>
          <div className={`order-last sm:order-none w-full sm:w-auto text-left sm:text-right font-display font-extrabold text-xl tabular-nums ${tx.kind === 'income' ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
            {tx.kind === 'income' ? '+' : '-'}{formatBDT(tx.amountPaisa)}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="sm:ml-2 shrink-0 grid place-items-center w-9 h-9 rounded-lg text-slate-400 hover:text-ink hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto p-5 sm:p-6 space-y-5">
          {error && (
            <div role="alert" className="rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/60 px-3.5 py-2.5 text-xs text-rose-700 dark:text-rose-300 font-medium">
              {error}
            </div>
          )}

          {tx.status === 'flagged' && tx.flagNote && (
            <div className="rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/60 p-3.5 flex items-start gap-2.5 text-xs text-rose-900 dark:text-rose-200">
              <ShieldAlert className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
              <div>
                <div className="font-bold">Flagged Notice</div>
                <div className="mt-0.5">{tx.flagNote}</div>
              </div>
            </div>
          )}

          <div className="rounded-xl border border-slate-200/70 dark:border-slate-700/70 bg-slate-50/60 dark:bg-slate-900/50 px-5 py-2">
            {detailRow('Transaction Date', formatShortDate(tx.txDate))}
            {detailRow('Department', tx.department || (tx.departmentReview ? 'Pending Department Classification' : '—'))}
            {detailRow(tx.kind === 'income' ? 'Income Source' : 'Office / Cost Center', tx.head)}
            {detailRow('Category / Type', tx.subCategory)}
            {tx.employeeName ? detailRow('Linked Employee', tx.employeeName) : null}
            {detailRow(tx.kind === 'income' ? 'How Received' : 'How Spent', tx.paymentMethod)}
            {tx.referenceNo ? detailRow(tx.categoryGroup === 'expense_return' ? 'Original Expense Voucher' : 'Reference', tx.referenceNo) : null}
            {detailRow(tx.kind === 'income' ? 'Received From' : 'Paid To / Where Spent', `${tx.counterparty}${tx.counterpartyPhone ? ` (${tx.counterpartyPhone})` : ''}`)}
            {detailRow('Why / Purpose', tx.purpose)}
            {tx.notes ? detailRow('Notes', tx.notes) : null}
            {tx.expenseDetails?.division ? detailRow('EDC Division', tx.expenseDetails.division === 'ict_division' ? 'ICT Division' : 'Reseller') : null}
            {tx.expenseDetails?.areaName ? detailRow('Reseller Area', tx.expenseDetails.areaName) : null}
            {tx.expenseDetails?.resellerName ? detailRow('Reseller', tx.expenseDetails.resellerName) : null}
            {tx.expenseDetails?.ictPersonName ? detailRow('ICT Division Person', tx.expenseDetails.ictPersonName) : null}
            {tx.expenseDetails?.billMonthKey ? detailRow('Bill Month', tx.expenseDetails.billMonthKey) : null}
            {tx.expenseDetails?.rentType ? detailRow('Rent Type', tx.expenseDetails.rentType === 'urgent' ? 'Urgent' : 'Regular') : null}
            {tx.expenseDetails?.companyName ? detailRow('Supplier', tx.expenseDetails.companyName) : null}
            {tx.expenseDetails?.invoiceNo ? detailRow('Supplier Invoice', `${tx.expenseDetails.invoiceNo} · ${tx.expenseDetails.invoiceDate || ''}`) : null}
            {tx.expenseDetails?.productItems?.length ? detailRow('Purchased Products', <div className="space-y-1">{tx.expenseDetails.productItems.map((item, index) => <div key={`${item.productId}-${index}`}>{item.productName} · {item.quantity} {item.unit} × {formatBDT(item.unitPricePaisa)} = <strong>{formatBDT(item.totalPaisa)}</strong></div>)}</div>) : null}
            {tx.expenseDetails?.customFields?.some((field) => field.value) ? detailRow('Additional Category Details', <div className="space-y-1">{tx.expenseDetails.customFields.filter((field) => field.value).map((field) => <div key={field.key}><span className="text-slate-500">{field.label}:</span> <strong>{field.displayValue || field.value}</strong></div>)}</div>) : null}
            {tx.verifiedByName ? detailRow('Verification', `Verified by ${tx.verifiedByName} (${formatStamp(tx.verifiedAt)})`) : null}
          </div>

          {tx.receiptSha && (
            <div className="rounded-xl border border-slate-200/70 dark:border-slate-700/70 p-4">
              <div className="flex items-center justify-between gap-2 mb-3">
                <span className="text-xs font-bold text-ink flex items-center gap-1.5">
                  <Paperclip className="w-3.5 h-3.5 text-primary" />
                  Attached Proof: {tx.receiptName}
                </span>
                <a
                  href={`/api/receipts/${tx.receiptSha}`}
                  target="_blank"
                  rel="noreferrer"
                  className="text-xs font-semibold text-primary hover:underline inline-flex items-center gap-1"
                >
                  <FileText className="w-3.5 h-3.5" /> Open Full File
                </a>
              </div>
              {tx.receiptType?.startsWith('image/') && (
                <img
                  src={`/api/receipts/${tx.receiptSha}`}
                  alt={tx.receiptName || 'Receipt'}
                  className="max-h-72 rounded-xl border border-slate-200 dark:border-slate-700 object-contain bg-slate-50 dark:bg-slate-900"
                />
              )}
            </div>
          )}

          <section className="rounded-xl border border-slate-200/70 dark:border-slate-700/70 p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-ink flex items-center gap-2">
                <History className="w-4 h-4 text-primary" />
                Edit History &amp; Number Trail
              </h3>
              <span className="text-xs text-slate-400 tabular-nums">
                {tx.editCount === 0 ? 'Never edited (original)' : `${tx.editCount} edit${tx.editCount === 1 ? '' : 's'}`}
              </span>
            </div>

            {tx.editHistory.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400">Original figures intact since creation on {formatStamp(tx.createdAt)}.</p>
            ) : (
              <ol className="space-y-2.5">
                {tx.editHistory.map((h, idx) => (
                  <li key={idx} className="rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200/60 dark:border-slate-700/60 p-3 text-xs space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-bold text-ink">
                        {h.byName} ({roleLabel(h.byRole)})
                      </span>
                      <span className="text-slate-400">{formatStamp(h.at)}</span>
                    </div>
                    <div className="text-slate-600 dark:text-slate-300">
                      <span className="font-semibold">Reason:</span> {h.reason}
                    </div>
                    {h.amountDeltaPaisa ? (
                      <div className="font-mono font-bold text-amber-700 dark:text-amber-300">
                        Amount delta: {formatDeltaBDT(h.amountDeltaPaisa)}
                      </div>
                    ) : null}
                    <div className="space-y-1 pt-1 border-t border-slate-200/70 dark:border-slate-700/70">
                      {h.changes.map((c, ci) => (
                        <div key={ci} className="flex flex-wrap items-baseline gap-1.5 font-mono text-[11px]">
                          <span className="font-semibold text-slate-500 dark:text-slate-400">{c.field}:</span>
                          <span className="text-rose-600 dark:text-rose-400 line-through">{c.from || '(empty)'}</span>
                          <span className="text-slate-400">→</span>
                          <span className="text-primary font-semibold">{c.to || '(empty)'}</span>
                        </div>
                      ))}
                    </div>
                  </li>
                ))}
              </ol>
            )}
          </section>
        </div>

        {((canVoid && voiding) || flagging) && createPortal(
          <div
            className="no-print fixed inset-0 z-[130] flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-sm"
            onMouseDown={(e) => {
              if (e.target === e.currentTarget && !busy) { setVoiding(false); setFlagging(false); }
            }}
          >
            {canVoid && voiding ? (
              <form
                role="alertdialog"
                aria-modal="true"
                data-pace-stealth="true"
                aria-label={isFather ? 'Delete entry' : 'Void entry'}
                onSubmit={handleVoid}
                className="w-full max-w-sm rounded-2xl border border-rose-200 dark:border-rose-800/60 bg-surface shadow-xl p-4 space-y-2.5"
              >
                <div className="text-xs font-bold text-rose-900 dark:text-rose-200">
                  {isFather
                    ? 'Stealth Delete (Permanently removed with no audit or bin record)'
                    : 'Void Entry to Admin Bin (Remains in Audit Log)'}
                </div>
                {error && <div role="alert" className="text-xs font-medium text-rose-700 dark:text-rose-300">{error}</div>}
                {!isFather && (
                  <input
                    type="text"
                    required
                    autoFocus
                    placeholder="Mandatory reason for voiding this transaction..."
                    value={voidReason}
                    onChange={(e) => setVoidReason(e.target.value)}
                    className="w-full h-10 px-3.5 text-sm bg-surface dark:bg-slate-900 text-ink border border-rose-300 dark:border-rose-700 rounded-xl focus:outline-none focus:border-rose-500"
                  />
                )}
                <div className="flex justify-end gap-2">
                  <button type="button" onClick={() => setVoiding(false)} className="h-8 px-3 text-xs text-slate-600 dark:text-slate-300">Cancel</button>
                  <button disabled={busy} className="h-8 px-3.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold">
                    {isFather ? 'Delete Permanently' : 'Confirm Void'}
                  </button>
                </div>
              </form>
            ) : (
              <div
                role="alertdialog"
                aria-modal="true"
                data-pace-stealth="true"
                aria-label="Flag entry"
                className="w-full max-w-sm rounded-2xl border border-amber-200 dark:border-amber-800/60 bg-surface shadow-xl p-4 space-y-2.5"
              >
                <div className="text-xs font-bold text-amber-900 dark:text-amber-200">Flag Entry for Investigation</div>
                {error && <div role="alert" className="text-xs font-medium text-rose-700 dark:text-rose-300">{error}</div>}
                <input
                  type="text"
                  autoFocus
                  placeholder="What looks wrong or needs clarification?"
                  value={flagNote}
                  onChange={(e) => setFlagNote(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter' && !busy) void handleStatus('flagged', flagNote); }}
                  className="w-full h-10 px-3.5 text-sm bg-surface dark:bg-slate-900 text-ink border border-amber-300 dark:border-amber-700 rounded-xl focus:outline-none focus:border-amber-500"
                />
                <div className="flex justify-end gap-2">
                  <button type="button" onClick={() => setFlagging(false)} className="h-8 px-3 text-xs text-slate-600 dark:text-slate-300">Cancel</button>
                  <button disabled={busy} onClick={() => handleStatus('flagged', flagNote)} className="h-8 px-3.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold">Flag Entry</button>
                </div>
              </div>
            )}
          </div>,
          document.body,
        )}

        <div className="shrink-0 px-5 sm:px-6 py-3.5 border-t border-slate-100 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/50 flex flex-wrap items-center gap-2">
          {canEditEntry && (
            <a
              href={modalHash(currentView, 'edit-entry', tx.id)}
              onClick={(e) => {
                if (!isPlainLeftClick(e)) return;
                e.preventDefault();
                onClose();
                onEdit(tx);
              }}
              className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-xl bg-surface dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-semibold text-ink hover:bg-slate-50 dark:hover:bg-slate-700/60 transition-colors"
            >
              <Edit3 className="w-3.5 h-3.5 text-primary" /> Edit
            </a>
          )}

          {canEditEntry && onDuplicate && (
            <a
              href={modalHash(currentView, 'duplicate-entry', tx.id)}
              onClick={(e) => {
                if (!isPlainLeftClick(e)) return;
                e.preventDefault();
                onClose();
                onDuplicate(tx);
              }}
              className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-xl bg-surface dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-semibold text-ink hover:bg-slate-50 dark:hover:bg-slate-700/60 transition-colors"
            >
              <Copy className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" /> Repeat / Clone
            </a>
          )}

          {isAdmin && tx.status !== 'verified' && (
            <button
              type="button"
              disabled={busy}
              onClick={() => handleStatus('verified', 'Approved & verified by Finance Admin')}
              className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-xl bg-primary hover:bg-primary-hover text-on-primary text-xs font-semibold transition-colors"
            >
              <CheckCircle2 className="w-3.5 h-3.5" /> Verify
            </button>
          )}

          {isAdmin && tx.status !== 'flagged' && (
            <button
              type="button"
              disabled={busy}
              onClick={() => setFlagging((v) => !v)}
              className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-xl bg-surface dark:bg-slate-800 border border-amber-200 dark:border-amber-800/60 text-amber-700 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-950/40 text-xs font-semibold transition-colors"
            >
              <AlertTriangle className="w-3.5 h-3.5" /> Flag
            </button>
          )}

          {canVoid && (
            <button
              type="button"
              disabled={busy}
              onClick={() => setVoiding((v) => !v)}
              className="ml-auto inline-flex items-center gap-1.5 h-9 px-3.5 rounded-xl bg-surface dark:bg-slate-800 border border-rose-200 dark:border-rose-800/60 text-rose-700 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 text-xs font-semibold transition-colors"
            >
              <Trash2 className="w-3.5 h-3.5" /> {isFather ? 'Delete' : 'Void'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
