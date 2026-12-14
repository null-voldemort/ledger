import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Building2,
  Camera,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Edit3,
  Paperclip,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import type {
  DepartmentRecord,
  FundSource,
  LedgerTransaction,
  RentCategory,
  RentItem,
  RentPayment,
} from '../types';
import {
  PAYMENT_METHODS,
  dhakaMonth,
  dhakaToday,
  formatMonthLabel,
  formatShortDate,
  shiftMonthKey,
} from '../utils/ledger';
import { formatBDT, fromPaisa, sanitizePositiveAmountInput, toPaisa } from '../utils/money';
import {
  createRentItem,
  deleteRentItem,
  recordRentPayment,
  updateRentItem,
} from '../utils/cloud';
import { isPlainLeftClick, modalHash } from '../utils/appRoutes';
import { CameraCaptureModal } from './CameraCaptureModal';
import { ComboInput } from './ComboInput';
import { ScrollLock } from './ScrollLock';

import { DatePicker, MonthPicker } from './DatePicker';
import { Select } from './Select';
interface Props {
  rentItems: RentItem[];
  rentPayments: RentPayment[];
  departments: DepartmentRecord[];
  fundSources?: FundSource[];
  transactions: LedgerTransaction[];
  isAdmin: boolean;
  canEdit: boolean;
  onOpenTx: (tx: LedgerTransaction) => void;
  onOpenTxId: (id: string) => void;
  onChanged: () => void;
  onToast: (msg: string) => void;
  routeLayers?: string[];
  routeSyncId?: number;
}

const INK = 'text-ink';
const MUTED = 'text-slate-500 dark:text-slate-400';
const SURFACE =
  'bg-surface rounded-2xl border border-slate-200/90 dark:border-slate-700/80 shadow-xs';
const fieldCls =
  'w-full h-10 px-3 text-sm text-ink bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl hover:bg-surface dark:hover:bg-slate-900 focus:outline-none focus:bg-surface dark:focus:bg-slate-900 focus:border-accent';
const labelCls = 'block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1';

export const RentTab: React.FC<Props> = ({
  rentItems,
  rentPayments,
  departments,
  fundSources = [],
  transactions,
  isAdmin,
  canEdit,
  onOpenTx,
  onOpenTxId,
  onChanged,
  onToast,
  routeLayers,
  routeSyncId,
}) => {
  const [monthKey, setMonthKey] = useState(dhakaMonth);
  const [categoryFilter, setCategoryFilter] = useState<'all' | RentCategory>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'paid' | 'unpaid'>('all');
  const [search, setSearch] = useState('');

  const [payingItem, setPayingItem] = useState<RentItem | null>(null);
  const [payDate, setPayDate] = useState(dhakaToday);
  const [payAmount, setPayAmount] = useState('');
  const [payDepartment, setPayDepartment] = useState('');
  const [payFundSourceId, setPayFundSourceId] = useState('');
  const [payMethod, setPayMethod] = useState('');
  const [payRef, setPayRef] = useState('');
  const [payNotes, setPayNotes] = useState('');
  const [payReceipt, setPayReceipt] = useState<{ name: string; data: string } | undefined>(undefined);
  const [payCameraOpen, setPayCameraOpen] = useState(false);
  const [payBusy, setPayBusy] = useState(false);
  const [payError, setPayError] = useState('');

  const [itemModalOpen, setItemModalOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<RentItem | null>(null);
  const [itemSl, setItemSl] = useState('');
  const [itemName, setItemName] = useState('');
  const [itemCategory, setItemCategory] = useState<RentCategory>('regular');
  const [itemMonthlyAmount, setItemMonthlyAmount] = useState('');
  const [itemUrgentAmount, setItemUrgentAmount] = useState('');
  const [itemDepartment, setItemDepartment] = useState('');
  const [itemNotes, setItemNotes] = useState('');
  const [itemActive, setItemActive] = useState(true);
  const [itemBusy, setItemBusy] = useState(false);
  const [itemError, setItemError] = useState('');
  const [confirmDeleteItem, setConfirmDeleteItem] = useState(false);

  const activeDepartments = useMemo(() => departments.filter((d) => d.active && d.division !== 'ict'), [departments]);
  const activeSources = useMemo(() => fundSources.filter((f) => f.active), [fundSources]);

  const monthPayments = useMemo(
    () => rentPayments.filter((p) => p.monthKey === monthKey),
    [rentPayments, monthKey],
  );

  const paymentsByItem = useMemo(() => {
    const map = new Map<string, RentPayment[]>();
    for (const p of monthPayments) {
      const list = map.get(p.rentItemId) || [];
      list.push(p);
      map.set(p.rentItemId, list);
    }
    return map;
  }, [monthPayments]);

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rentItems
      .filter((item) => item.active || (paymentsByItem.get(item.id)?.length || 0) > 0)
      .filter((item) => {
        if (categoryFilter !== 'all' && item.category !== categoryFilter) return false;
        const paidList = paymentsByItem.get(item.id) || [];
        const paidPaisa = paidList.reduce((s, p) => s + p.amountPaisa, 0);
        const scheduled = item.monthlyAmountPaisa + item.urgentAmountPaisa;
        const isPaid = paidPaisa > 0 && (scheduled === 0 || paidPaisa >= scheduled);
        if (statusFilter === 'paid' && !isPaid) return false;
        if (statusFilter === 'unpaid' && isPaid) return false;
        if (!q) return true;
        return [item.name, item.department, item.notes, String(item.sl)]
          .filter(Boolean)
          .join(' ')
          .toLowerCase()
          .includes(q);
      });
  }, [rentItems, paymentsByItem, categoryFilter, statusFilter, search]);

  const metrics = useMemo(() => {
    let regularPaisa = 0;
    let urgentPaisa = 0;
    let paidPaisa = 0;
    let pendingPaisa = 0;
    for (const item of rentItems) {
      if (!item.active) continue;
      regularPaisa += item.monthlyAmountPaisa;
      urgentPaisa += item.urgentAmountPaisa;
      const paidList = paymentsByItem.get(item.id) || [];
      const paid = paidList.reduce((s, p) => s + p.amountPaisa, 0);
      const due = item.monthlyAmountPaisa + item.urgentAmountPaisa;
      pendingPaisa += Math.max(0, due - paid);
    }
    for (const p of monthPayments) {
      paidPaisa += p.amountPaisa;
    }
    return { regularPaisa, urgentPaisa, paidPaisa, pendingPaisa };
  }, [rentItems, paymentsByItem, monthPayments]);

  const openPayModal = (item: RentItem) => {
    const paid = (paymentsByItem.get(item.id) || []).reduce((s, p) => s + p.amountPaisa, 0);
    const remaining = Math.max(0, item.monthlyAmountPaisa + item.urgentAmountPaisa - paid);
    setPayingItem(item);
    setPayDate(dhakaToday());
    setPayAmount(remaining > 0 ? fromPaisa(remaining) : '');
    setPayDepartment('');
    setPayFundSourceId('');
    setPayMethod('');
    setPayRef('');
    setPayNotes('');
    setPayReceipt(undefined);
    setPayError('');
  };

  const openItemModal = (item: RentItem | null) => {
    setEditingItem(item);
    setItemSl(item ? String(item.sl) : '');
    setItemName(item?.name || '');
    setItemCategory(item?.category || 'regular');
    setItemMonthlyAmount(item && item.monthlyAmountPaisa > 0 ? fromPaisa(item.monthlyAmountPaisa) : '');
    setItemUrgentAmount(item && item.urgentAmountPaisa > 0 ? fromPaisa(item.urgentAmountPaisa) : '');
    setItemDepartment(item?.department || '');
    setItemNotes(item?.notes || '');
    setItemActive(item ? item.active : true);
    setItemError('');
    setConfirmDeleteItem(false);
    setItemModalOpen(true);
  };

  const rentItemsRef = useRef(rentItems);
  rentItemsRef.current = rentItems;
  const openPayRef = useRef(openPayModal);
  openPayRef.current = openPayModal;
  const openItemRef = useRef(openItemModal);
  openItemRef.current = openItemModal;
  const hydratedSyncIdRef = useRef(0);

  useEffect(() => {
    if (!routeSyncId || hydratedSyncIdRef.current === routeSyncId) return;
    hydratedSyncIdRef.current = routeSyncId;

    const payLayer = canEdit ? routeLayers?.find((l) => l.startsWith('pay-rent/')) : undefined;
    if (payLayer) {
      const [, itemId = '', mk = ''] = payLayer.split('/');
      if (/^\d{4}-\d{2}$/.test(mk)) setMonthKey(mk);
      const match = rentItemsRef.current.find((i) => i.id === itemId);
      if (match) openPayRef.current(match);
      else setPayingItem(null);
    } else {
      setPayingItem(null);
    }

    if (!isAdmin) {
      setItemModalOpen(false);
      return;
    }

    const editLayer = routeLayers?.find((l) => l.startsWith('edit-rent-item/'));
    if (editLayer) {
      const itemId = editLayer.slice('edit-rent-item/'.length);
      const match = rentItemsRef.current.find((i) => i.id === itemId);
      if (match) openItemRef.current(match);
      else setItemModalOpen(false);
    } else if (routeLayers?.includes('add-rent-item')) {
      openItemRef.current(null);
    } else {
      setItemModalOpen(false);
    }
  }, [routeLayers, routeSyncId, canEdit, isAdmin]);

  const handlePayFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 10 * 1024 * 1024) {
      setPayError('Receipt file must be under 10 MB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') setPayReceipt({ name: file.name, data: reader.result });
    };
    reader.readAsDataURL(file);
  };

  const handlePaySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payingItem) return;
    setPayError('');
    const paisa = toPaisa(payAmount);
    if (!paisa || paisa <= 0) {
      setPayError('Enter a valid amount greater than ৳0.00.');
      return;
    }
    if (!payDepartment.trim()) {
      setPayError('Select the Department for this payment.');
      return;
    }
    if (!payFundSourceId) {
      setPayError('Select the Funding Source.');
      return;
    }
    if (!payMethod.trim()) {
      setPayError('Select or type a payment method.');
      return;
    }
    setPayBusy(true);
    try {
      const payment = await recordRentPayment({
        rentItemId: payingItem.id,
        monthKey,
        paidDate: payDate,
        amount: payAmount,
        department: payDepartment.trim(),
        fundSourceId: payFundSourceId,
        paymentMethod: payMethod.trim(),
        referenceNo: payRef.trim(),
        notes: payNotes.trim(),
        receipt: payReceipt,
      });
      setPayingItem(null);
      onChanged();
      onToast(
        `Recorded ${formatBDT(payment.amountPaisa)} for ${payment.rentItemName} (${payment.linkedVoucherNo || payment.monthKey})`,
      );
    } catch (err: any) {
      setPayError(err?.message || 'Could not record rent payment.');
    } finally {
      setPayBusy(false);
    }
  };

  const handleSaveItem = async (e: React.FormEvent) => {
    e.preventDefault();
    setItemError('');
    if (!itemName.trim()) {
      setItemError('Enter the premises / utility name.');
      return;
    }
    if (!itemDepartment.trim()) {
      setItemError('Select the Department for this rent obligation.');
      return;
    }
    const monthlyPaisa = toPaisa(itemMonthlyAmount || '0');
    const urgentPaisa = toPaisa(itemUrgentAmount || '0');
    if (monthlyPaisa === null || urgentPaisa === null || (monthlyPaisa <= 0 && urgentPaisa <= 0)) {
      setItemError('Enter a monthly or urgent scheduled amount greater than ৳0.00.');
      return;
    }
    const parsedSl = Number.parseInt(itemSl, 10);
    if (itemSl.trim() && (!Number.isFinite(parsedSl) || parsedSl < 0)) {
      setItemError('Serial number cannot be negative.');
      return;
    }
    setItemBusy(true);
    try {
      if (editingItem) {
        await updateRentItem(editingItem.id, {
          ...(Number.isFinite(parsedSl) && parsedSl > 0 ? { sl: parsedSl } : {}),
          name: itemName.trim(),
          category: itemCategory,
          monthlyAmount: itemMonthlyAmount || '0',
          urgentAmount: itemUrgentAmount || '0',
          department: itemDepartment.trim(),
          notes: itemNotes.trim(),
          active: itemActive,
        });
        onToast('Updated rent item');
      } else {
        await createRentItem({
          ...(Number.isFinite(parsedSl) && parsedSl > 0 ? { sl: parsedSl } : {}),
          name: itemName.trim(),
          category: itemCategory,
          monthlyAmount: itemMonthlyAmount || '0',
          urgentAmount: itemUrgentAmount || '0',
          department: itemDepartment.trim(),
          notes: itemNotes.trim(),
          active: itemActive,
        });
        onToast('Added rent obligation');
      }
      setItemModalOpen(false);
      onChanged();
    } catch (err: any) {
      setItemError(err?.message || 'Could not save rent item.');
    } finally {
      setItemBusy(false);
    }
  };

  const handleDeleteItem = async () => {
    if (!editingItem) return;
    setItemBusy(true);
    try {
      await deleteRentItem(editingItem.id);
      setItemModalOpen(false);
      onChanged();
      onToast('Removed rent item');
    } catch (err: any) {
      setItemError(err?.message || 'Could not remove rent item.');
    } finally {
      setItemBusy(false);
    }
  };

  return (
    <div className="space-y-3">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-end gap-3">
        

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <div className="flex items-center gap-1 bg-surface border border-slate-200 dark:border-slate-700 rounded-xl px-1.5 h-9">
            <button
              type="button"
              onClick={() => setMonthKey((m) => shiftMonthKey(m, -1))}
              className="w-7 h-7 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 grid place-items-center text-slate-600 dark:text-slate-300"
              aria-label="Previous month"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <MonthPicker
              value={monthKey}
              onChange={(v) => v && setMonthKey(v)}
              ariaLabel="Rent month"
              className="h-7 px-2 text-xs font-bold text-ink bg-transparent focus:outline-none border border-transparent rounded-lg"
            />
            <button
              type="button"
              onClick={() => setMonthKey((m) => shiftMonthKey(m, 1))}
              className="w-7 h-7 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 grid place-items-center text-slate-600 dark:text-slate-300"
              aria-label="Next month"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
          {isAdmin && (
            <a
              href={modalHash('rent', 'add-rent-item')}
              onClick={(e) => {
                if (!isPlainLeftClick(e)) return;
                e.preventDefault();
                openItemModal(null);
              }}
              className="h-9 px-4 rounded-xl bg-primary hover:bg-primary-hover text-on-primary text-xs font-bold inline-flex items-center gap-1.5 transition-colors"
            >
              <Plus className="w-3.5 h-3.5" /> Add Rent Item
            </a>
          )}
        </div>
      </div>

      {/* Symmetric 4-Card KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className={`${SURFACE} px-4 py-3`}>
          <div className={`text-[11px] font-semibold uppercase tracking-wide ${MUTED}`}>Regular Monthly Rent</div>
          <div className={`text-xl font-extrabold font-display tabular-nums mt-1.5 ${INK}`}>
            {formatBDT(metrics.regularPaisa)}
          </div>
          <div className={`text-xs mt-1 ${MUTED}`}>
            {rentItems.filter((i) => i.active && i.category === 'regular').length} recurring obligations
          </div>
        </div>
        <div className={`${SURFACE} px-4 py-3`}>
          <div className={`text-[11px] font-semibold uppercase tracking-wide ${MUTED}`}>Urgent / Ad-hoc Rent</div>
          <div className="text-xl font-extrabold font-display tabular-nums mt-1.5 text-amber-600 dark:text-amber-400">
            {formatBDT(metrics.urgentPaisa)}
          </div>
          <div className={`text-xs mt-1 ${MUTED}`}>
            {rentItems.filter((i) => i.active && i.category === 'urgent').length} urgent items
          </div>
        </div>
        <div className={`${SURFACE} px-4 py-3`}>
          <div className={`text-[11px] font-semibold uppercase tracking-wide ${MUTED}`}>
            Paid ({formatMonthLabel(monthKey)})
          </div>
          <div className="text-xl font-extrabold font-display tabular-nums mt-1.5 text-primary">
            {formatBDT(metrics.paidPaisa)}
          </div>
          <div className={`text-xs mt-1 ${MUTED}`}>{monthPayments.length} payment vouchers</div>
        </div>
        <div className={`${SURFACE} px-4 py-3`}>
          <div className={`text-[11px] font-semibold uppercase tracking-wide ${MUTED}`}>Remaining Pending</div>
          <div
            className={`text-xl font-extrabold font-display tabular-nums mt-1.5 ${
              metrics.pendingPaisa > 0 ? 'text-rose-600 dark:text-rose-400' : 'text-primary'
            }`}
          >
            {formatBDT(metrics.pendingPaisa)}
          </div>
          <div className={`text-xs mt-1 ${MUTED}`}>Scheduled minus paid this month</div>
        </div>
      </div>

      {/* Filter Bar */}
      <div className={`${SURFACE} p-3 flex flex-wrap items-center gap-2.5`}>
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search office, POP, utility, department..."
            className="w-full h-9 pl-9 pr-3 text-xs text-ink bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl focus:outline-none focus:bg-surface dark:focus:bg-slate-900 focus:border-accent"
          />
        </div>
        <Select
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value as 'all' | RentCategory)}
          className="h-9 px-3 text-xs font-semibold text-ink bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl focus:outline-none focus:border-accent"
        >
          <option value="all">All Categories</option>
          <option value="regular">Regular Rent Only</option>
          <option value="urgent">Urgent Rent Only</option>
        </Select>
        <Select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as 'all' | 'paid' | 'unpaid')}
          className="h-9 px-3 text-xs font-semibold text-ink bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl focus:outline-none focus:border-accent"
        >
          <option value="all">All Statuses</option>
          <option value="unpaid">Unpaid / Partial</option>
          <option value="paid">Paid</option>
        </Select>
      </div>

      {/* Table */}
      <section className={`${SURFACE} overflow-hidden`}>
        {rows.length === 0 ? (
          <div className={`px-6 py-12 text-center text-sm ${MUTED}`}>No rent items match the selected filter.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="m-stack w-full text-xs">
              <thead className="bg-slate-50 dark:bg-slate-900/70 border-b border-slate-200/80 dark:border-slate-700/80 text-left text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                <tr>
                  <th className="px-4 py-3 w-14">SL</th>
                  <th className="px-4 py-3">Premises / Obligation</th>
                  <th className="px-4 py-3">Category</th>
                  <th className="px-4 py-3">Department</th>
                  <th className="px-4 py-3 text-right">Scheduled</th>
                  <th className="px-4 py-3">Paid ({formatMonthLabel(monthKey)})</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {rows.map((item) => {
                  const paidList = paymentsByItem.get(item.id) || [];
                  const paidTotal = paidList.reduce((s, p) => s + p.amountPaisa, 0);
                  const scheduledTotal = item.monthlyAmountPaisa + item.urgentAmountPaisa;
                  const remaining = Math.max(0, scheduledTotal - paidTotal);
                  return (
                    <tr key={item.id} className="hover:bg-slate-50/80 dark:hover:bg-slate-800/60 transition-colors">
                      <td className="m-stack-hide px-4 py-3 font-mono font-bold text-slate-400 dark:text-slate-500 tabular-nums">
                        {item.sl}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2">
                          <Building2 className="w-3.5 h-3.5 text-primary shrink-0" />
                          <span className={`font-bold ${INK}`}>{item.name}</span>
                          {!item.active && <span className="text-[10px] font-semibold text-slate-400">(Inactive)</span>}
                        </div>
                        {item.notes && <div className={`text-[11px] mt-0.5 pl-5 ${MUTED}`}>{item.notes}</div>}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <span
                          className={`font-semibold ${
                            item.category === 'urgent'
                              ? 'text-amber-700 dark:text-amber-400'
                              : 'text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          {item.category === 'urgent' ? 'Urgent' : 'Regular'}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-slate-600 dark:text-slate-300">{item.department || '—'}</td>
                      <td className="px-4 py-3 text-right font-mono font-bold tabular-nums">
                        <div className={INK}>{formatBDT(scheduledTotal)}</div>
                        {item.monthlyAmountPaisa > 0 && item.urgentAmountPaisa > 0 && (
                          <div className="text-[10px] text-slate-400 dark:text-slate-500 font-sans">
                            Reg {formatBDT(item.monthlyAmountPaisa)} + Urg {formatBDT(item.urgentAmountPaisa)}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        {paidList.length === 0 ? (
                          <span className="text-slate-400 dark:text-slate-500">
                            Unpaid · {formatBDT(scheduledTotal)} due
                          </span>
                        ) : (
                          <div className="space-y-1">
                            <div className="flex items-center gap-1.5 font-bold text-primary tabular-nums">
                              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                              {formatBDT(paidTotal)}
                              {remaining > 0 && (
                                <span className="text-amber-600 dark:text-amber-400 font-semibold text-[11px]">
                                  (Due {formatBDT(remaining)})
                                </span>
                              )}
                            </div>
                            <div className="flex flex-wrap gap-2">
                              {paidList.map((p) => {
                                const linkedTx = transactions.find((t) => t.id === p.linkedTxId);
                                return (
                                  <span key={p.id} className={`inline-flex items-center gap-1 text-[11px] ${MUTED}`}>
                                    {p.linkedTxId ? (
                                      <a
                                        href={modalHash('rent', 'transaction', p.linkedTxId)}
                                        onClick={(e) => {
                                          if (!isPlainLeftClick(e)) return;
                                          e.preventDefault();
                                          linkedTx ? onOpenTx(linkedTx) : onOpenTxId(p.linkedTxId!);
                                        }}
                                        className="font-mono font-semibold text-primary hover:underline"
                                        title={`${formatShortDate(p.paidDate)} · ${p.department}`}
                                      >
                                        {p.linkedVoucherNo || p.referenceNo || 'Voucher'}
                                      </a>
                                    ) : (
                                      <span
                                        className="font-mono font-semibold text-primary"
                                        title={`${formatShortDate(p.paidDate)} · ${p.department}`}
                                      >
                                        {p.linkedVoucherNo || p.referenceNo || 'Voucher'}
                                      </span>
                                    )}
                                    <span>({formatBDT(p.amountPaisa)})</span>
                                  </span>
                                );
                              })}
                            </div>
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          {canEdit && (
                            <a
                              href={modalHash('rent', 'pay-rent', item.id, monthKey)}
                              onClick={(e) => {
                                if (!isPlainLeftClick(e)) return;
                                e.preventDefault();
                                openPayModal(item);
                              }}
                              className="h-8 px-3 rounded-xl bg-primary hover:bg-primary-hover text-on-primary text-[11px] font-bold inline-flex items-center transition-colors"
                            >
                              {paidList.length > 0 ? 'Add Payment' : 'Pay Rent'}
                            </a>
                          )}
                          {isAdmin && (
                            <a
                              href={modalHash('rent', 'edit-rent-item', item.id)}
                              onClick={(e) => {
                                if (!isPlainLeftClick(e)) return;
                                e.preventDefault();
                                openItemModal(item);
                              }}
                              title="Edit rent item"
                              aria-label={`Edit ${item.name}`}
                              className="w-8 h-8 rounded-xl border border-slate-200 dark:border-slate-700 bg-surface dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 inline-grid place-items-center"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </a>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {payingItem && (
        <div className="no-print fixed inset-0 z-[80] flex items-center justify-center p-3 sm:p-6 bg-slate-950/60 backdrop-blur-sm">
          <ScrollLock />
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Record rent payment"
            data-pace-route={`pay-rent/${payingItem.id}/${monthKey}`}
            className="bg-surface w-full max-w-2xl max-h-[90vh] rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-700 overflow-hidden flex flex-col"
          >
            <div className="shrink-0 px-6 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <h2 className={`text-base font-bold truncate ${INK}`}>Pay Rent · {payingItem.name}</h2>
                <p className={`text-xs ${MUTED}`}>Month: {formatMonthLabel(monthKey)} · Creates a Daily Ledger expense</p>
              </div>
              <button
                type="button"
                onClick={() => setPayingItem(null)}
                aria-label="Close"
                className="w-8 h-8 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 grid place-items-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handlePaySubmit} className="flex-1 min-h-0 overflow-y-auto p-6 space-y-4">
              {payError && (
                <div
                  role="alert"
                  className="rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 px-3.5 py-2.5 text-xs text-rose-700 dark:text-rose-300 font-medium"
                >
                  {payError}
                </div>
              )}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className={labelCls}>Amount Paid (BDT ৳) *</label>
                  <input
                    type="text"
                    inputMode="decimal"
                    required
                    value={payAmount}
                    onChange={(e) => setPayAmount(sanitizePositiveAmountInput(e.target.value))}
                    placeholder="0.00"
                    className={`${fieldCls} font-mono font-bold`}
                  />
                </div>
                <div>
                  <label className={labelCls}>Paid Date *</label>
                  <DatePicker required value={payDate} onChange={setPayDate} className={fieldCls} ariaLabel="Payment date" />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className={labelCls}>Department *</label>
                  <Select required value={payDepartment} onChange={(e) => setPayDepartment(e.target.value)} className={fieldCls}>
                    <option value="">Select department</option>
                    {activeDepartments.map((d) => (
                      <option key={d.id} value={d.name}>
                        {d.name}
                      </option>
                    ))}
                  </Select>
                </div>
                <div>
                  <label className={labelCls}>Funding Source *</label>
                  <Select required value={payFundSourceId} onChange={(e) => setPayFundSourceId(e.target.value)} className={fieldCls}>
                    <option value="">Select fund source</option>
                    {activeSources.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name} ({formatBDT(s.balancePaisa)})
                      </option>
                    ))}
                  </Select>
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className={labelCls}>Payment Method *</label>
                  <ComboInput
                    value={payMethod}
                    onChange={setPayMethod}
                    options={[...PAYMENT_METHODS]}
                    required
                    ariaLabel="Payment Method"
                    placeholder="Select or type method"
                    className={fieldCls}
                  />
                </div>
                <div>
                  <label className={labelCls}>Reference / Slip #</label>
                  <input
                    type="text"
                    value={payRef}
                    onChange={(e) => setPayRef(e.target.value)}
                    placeholder="Optional reference"
                    className={`${fieldCls} font-mono`}
                  />
                </div>
              </div>
              <div>
                <label className={labelCls}>Notes (Optional)</label>
                <input
                  type="text"
                  value={payNotes}
                  onChange={(e) => setPayNotes(e.target.value)}
                  placeholder="Meter reading, landlord remark..."
                  className={fieldCls}
                />
              </div>
              <div>
                <label className={labelCls}>Receipt / Voucher Photo (Optional)</label>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setPayCameraOpen(true)}
                    className="h-10 px-3 rounded-xl border border-accent-border dark:border-brand-800/70 bg-accent-soft dark:bg-primary/15 text-xs font-semibold text-primary hover:bg-brand-100 dark:hover:bg-primary/25 inline-flex items-center gap-1.5 shrink-0 transition-colors"
                  >
                    <Camera className="w-4 h-4" /> Camera
                  </button>
                  <label className="flex-1 h-10 px-3 flex items-center gap-2 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 hover:bg-surface dark:hover:bg-slate-800 cursor-pointer text-xs text-slate-600 dark:text-slate-300 min-w-0">
                    <Paperclip className="w-4 h-4 text-primary shrink-0" />
                    <span className="truncate">{payReceipt ? payReceipt.name : 'Attach JPG/PNG/PDF'}</span>
                    <input
                      type="file"
                      accept="image/jpeg,image/png,application/pdf"
                      onChange={handlePayFile}
                      className="hidden"
                    />
                  </label>
                </div>
              </div>
              <div className="pt-3 flex items-center justify-end gap-2 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setPayingItem(null)}
                  className="h-10 px-4 rounded-xl text-sm font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={payBusy}
                  className="h-10 px-5 rounded-xl bg-primary hover:bg-primary-hover text-on-primary text-sm font-bold disabled:opacity-60"
                >
                  {payBusy ? 'Saving...' : 'Confirm Payment'}
                </button>
              </div>
            </form>
          </div>
          <CameraCaptureModal
            isOpen={payCameraOpen}
            onClose={() => setPayCameraOpen(false)}
            onCapture={(file) => setPayReceipt(file)}
          />
        </div>
      )}

      {itemModalOpen && isAdmin && (
        <div className="no-print fixed inset-0 z-[80] flex items-center justify-center p-3 sm:p-6 bg-slate-950/60 backdrop-blur-sm">
          <ScrollLock />
          <div
            role="dialog"
            aria-modal="true"
            aria-label={editingItem ? 'Edit rent item' : 'Add rent item'}
            data-pace-route={editingItem ? `edit-rent-item/${editingItem.id}` : 'add-rent-item'}
            className="bg-surface w-full max-w-2xl max-h-[90vh] rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-700 overflow-hidden flex flex-col"
          >
            <div className="shrink-0 px-6 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-3">
              <h2 className={`text-base font-bold ${INK}`}>
                {editingItem ? 'Edit Rent Obligation' : 'New Rent Obligation'}
              </h2>
              <button
                type="button"
                onClick={() => setItemModalOpen(false)}
                aria-label="Close"
                className="w-8 h-8 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 grid place-items-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSaveItem} className="flex-1 min-h-0 overflow-y-auto p-6 space-y-4">
              {itemError && (
                <div
                  role="alert"
                  className="rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 px-3.5 py-2.5 text-xs text-rose-700 dark:text-rose-300 font-medium"
                >
                  {itemError}
                </div>
              )}
              <div className="grid grid-cols-1 sm:grid-cols-[5.5rem_1fr] gap-3">
                <div>
                  <label className={labelCls}>SL #</label>
                  <input
                    type="number"
                    min={1}
                    value={itemSl}
                    onChange={(e) => setItemSl(e.target.value.replace(/[^\d]/g, ''))}
                    placeholder="Auto"
                    className={fieldCls}
                  />
                </div>
                <div>
                  <label className={labelCls}>Premises / Utility Name *</label>
                  <input
                    type="text"
                    required
                    value={itemName}
                    onChange={(e) => setItemName(e.target.value)}
                    placeholder="e.g. Uttara Main Office Rent"
                    className={fieldCls}
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className={labelCls}>Category *</label>
                  <Select
                    value={itemCategory}
                    onChange={(e) => setItemCategory(e.target.value as RentCategory)}
                    className={fieldCls}
                  >
                    <option value="regular">Regular Monthly Rent</option>
                    <option value="urgent">Urgent / Ad-hoc Rent</option>
                  </Select>
                </div>
                <div>
                  <label className={labelCls}>Department *</label>
                  <Select
                    required
                    value={itemDepartment}
                    onChange={(e) => setItemDepartment(e.target.value)}
                    className={fieldCls}
                  >
                    <option value="">Select department</option>
                    {activeDepartments.map((d) => (
                      <option key={d.id} value={d.name}>
                        {d.name}
                      </option>
                    ))}
                  </Select>
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className={labelCls}>Regular Monthly Amount (BDT)</label>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={itemMonthlyAmount}
                    onChange={(e) => setItemMonthlyAmount(sanitizePositiveAmountInput(e.target.value))}
                    placeholder="0.00"
                    className={`${fieldCls} font-mono font-bold`}
                  />
                </div>
                <div>
                  <label className={labelCls}>Urgent Amount (BDT)</label>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={itemUrgentAmount}
                    onChange={(e) => setItemUrgentAmount(sanitizePositiveAmountInput(e.target.value))}
                    placeholder="0.00"
                    className={`${fieldCls} font-mono font-bold`}
                  />
                </div>
              </div>
              <div>
                <label className={labelCls}>Notes (Optional)</label>
                <input
                  type="text"
                  value={itemNotes}
                  onChange={(e) => setItemNotes(e.target.value)}
                  placeholder="Landlord, meter ID, building floor..."
                  className={fieldCls}
                />
              </div>
              {editingItem && (
                <label className="flex items-center gap-2 text-xs font-semibold text-slate-600 dark:text-slate-300">
                  <input
                    type="checkbox"
                    checked={itemActive}
                    onChange={(e) => setItemActive(e.target.checked)}
                    className="w-4 h-4 accent-primary"
                  />
                  Active obligation
                </label>
              )}
              <div className="pt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 dark:border-slate-800">
                <div>
                  {editingItem &&
                    (confirmDeleteItem ? (
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          disabled={itemBusy}
                          onClick={() => void handleDeleteItem()}
                          className="h-9 px-3 rounded-xl bg-rose-600 text-white text-xs font-semibold"
                        >
                          Confirm Delete
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteItem(false)}
                          className={`h-9 px-3 rounded-xl text-xs font-semibold ${MUTED}`}
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteItem(true)}
                        className="h-9 px-3 rounded-xl text-xs font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 inline-flex items-center gap-1"
                      >
                        <Trash2 className="w-3.5 h-3.5" /> Remove Item
                      </button>
                    ))}
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setItemModalOpen(false)}
                    className="h-10 px-4 rounded-xl text-sm font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={itemBusy}
                    className="h-10 px-5 rounded-xl bg-primary hover:bg-primary-hover text-on-primary text-sm font-bold disabled:opacity-60"
                  >
                    {itemBusy ? 'Saving...' : editingItem ? 'Save Changes' : 'Add Rent Item'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
