import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  Camera,
  CheckCircle2,
  Paperclip,
  RotateCcw,
  X,
} from 'lucide-react';
import type { DepartmentRecord, Employee, LedgerHead, LedgerKind, LedgerTransaction } from '../types';
import { addDays, dhakaToday } from '../utils/ledger';
import { formatBDT, fromPaisa, sanitizePositiveAmountInput, toPaisa } from '../utils/money';
import { createTransaction, editTransaction } from '../utils/cloud';
import { CameraCaptureModal } from './CameraCaptureModal';
import { ComboInput } from './ComboInput';
import { ScrollLock } from './ScrollLock';

import { DatePicker } from './DatePicker';
import { Select } from './Select';
interface Props {
  isOpen: boolean;
  onClose: () => void;
  initialKind?: LedgerKind;
  initialHead?: string;
  editingTx?: LedgerTransaction | null;
  duplicatingTx?: LedgerTransaction | null;
  heads: LedgerHead[];
  departments: DepartmentRecord[];
  employees: Employee[];
  recentTransactions?: LedgerTransaction[];
  isAdmin: boolean;
  isFather?: boolean;
  onSaved: (tx: LedgerTransaction, isEdit: boolean) => void;
}

const EDIT_REASON_CHIPS = [
  'Typo / amount correction',
  'Updated receipt / ref #',
  'Corrected channel / office',
  'Assigned department',
];

export const TransactionModal: React.FC<Props> = ({
  isOpen,
  onClose,
  initialKind = 'expense',
  initialHead = '',
  editingTx,
  duplicatingTx,
  heads,
  departments,
  employees,
  recentTransactions = [],
  isAdmin,
  isFather = false,
  onSaved,
}) => {
  const isEdit = Boolean(editingTx);
  const [kind, setKind] = useState<LedgerKind>(initialKind);
  const [txDate, setTxDate] = useState(dhakaToday());
  const [amount, setAmount] = useState('');
  const [department, setDepartment] = useState('');
  const [head, setHead] = useState('');
  const [employeeId, setEmployeeId] = useState('');
  const [subCategory, setSubCategory] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<string>('');
  const [fundSourceId, setFundSourceId] = useState('');
  const [referenceNo, setReferenceNo] = useState('');
  const [counterparty, setCounterparty] = useState('');
  const [counterpartyPhone, setCounterpartyPhone] = useState('');
  const [purpose, setPurpose] = useState('');
  const [notes, setNotes] = useState('');
  const [reason, setReason] = useState('');
  const [receipt, setReceipt] = useState<{ name: string; data: string } | undefined>(undefined);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [flashSaved, setFlashSaved] = useState('');

  const activeHeads = useMemo(
    () => heads.filter((h) => h.kind === kind && h.active),
    [heads, kind],
  );
  const departmentOptions = useMemo(() => {
    const set = new Set<string>(departments.filter((d) => d.active && d.division !== 'ict').map((d) => d.name));
    if (editingTx?.department) set.add(editingTx.department);
    if (duplicatingTx?.department) set.add(duplicatingTx.department);
    return Array.from(set);
  }, [departments, editingTx, duplicatingTx]);

  const headOptions = useMemo(() => {
    const set = new Set<string>(activeHeads.map((h) => h.name));
    if (editingTx?.head) set.add(editingTx.head);
    if (duplicatingTx?.head) set.add(duplicatingTx.head);
    return Array.from(set);
  }, [activeHeads, editingTx, duplicatingTx]);
  const methodOptions = useMemo(() => {
    const listKinds = kind === 'income' ? ['income_method'] : ['expense_method', 'mobile_banking'];
    const set = new Set<string>(heads.filter((head) => head.active && listKinds.includes(head.kind)).map((head) => head.name));
    // Preserve the method already on the record while requiring new edits to use this direction's list.
    if (editingTx?.paymentMethod) set.add(editingTx.paymentMethod);
    if (duplicatingTx?.paymentMethod) set.add(duplicatingTx.paymentMethod);
    return Array.from(set);
  }, [heads, kind, editingTx, duplicatingTx]);
  const subCategoryOptions = useMemo(() => {
    const listKind = kind === 'income' ? 'income_category' : 'category';
    const reserved = new Set(['salary', 'salary advance', 'loan', 'rent']);
    // Income types are fixed (General Income / Loan Repayment); only expense categories come from the admin list.
    const set = new Set<string>(kind === 'income' ? ['General Income'] : heads
      .filter((head) => head.active && head.kind === listKind)
      .filter((head) => !reserved.has(head.name.trim().toLowerCase()))
      .map((head) => head.name));
    recentTransactions.forEach((transaction) => {
      if (transaction.kind !== kind || !transaction.subCategory) return;
      if (kind === 'expense' && reserved.has(transaction.subCategory.trim().toLowerCase())) return;
      if (kind === 'income' && transaction.categoryGroup === 'loan_repayment') return;
      set.add(transaction.subCategory);
    });
    if (editingTx?.subCategory) set.add(editingTx.subCategory);
    if (duplicatingTx?.subCategory && !(kind === 'expense' && reserved.has(duplicatingTx.subCategory.trim().toLowerCase())) && !(kind === 'income' && duplicatingTx.categoryGroup === 'loan_repayment')) set.add(duplicatingTx.subCategory);
    return Array.from(set);
  }, [heads, recentTransactions, kind, editingTx, duplicatingTx]);
  const activeEmployees = useMemo(() => employees.filter((e) => e.active), [employees]);

  const payeeOptions = useMemo(
    () => [
      ...employees.map((e) => e.name),
      ...heads.filter((h) => h.active && (h.kind === 'payee' || h.kind === 'source' || h.kind === 'bank' || h.kind === 'income')).map((h) => h.name),
    ],
    [employees, heads],
  );

  const recentTemplates = useMemo(() => {
    const out: LedgerTransaction[] = [];
    const seen = new Set<string>();
    for (const t of recentTransactions) {
      if (t.deletedAt || t.kind !== kind) continue;
      if (head && t.head !== head) continue;
      const key = `${t.head}|${t.counterparty}|${t.purpose}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(t);
      if (out.length >= 3) break;
    }
    return out;
  }, [recentTransactions, kind, head]);

  useEffect(() => {
    if (!isOpen) return;
    setError('');
    setFlashSaved('');
    setReceipt(undefined);
    setReason('');

    const source = editingTx || duplicatingTx;
    if (source) {
      setKind(source.kind);
      setTxDate(editingTx ? source.txDate : dhakaToday());
      setAmount(fromPaisa(source.amountPaisa));
      setDepartment(source.department || '');
      setHead(source.head);
      setEmployeeId(source.employeeId || '');
      setSubCategory(source.subCategory);
      setPaymentMethod(source.paymentMethod);
      setFundSourceId(source.fundSourceId);
      setReferenceNo(editingTx ? source.referenceNo : '');
      setCounterparty(source.counterparty);
      setCounterpartyPhone(source.counterpartyPhone || '');
      setPurpose(source.purpose);
      setNotes(source.notes || '');
    } else {
      setKind(initialKind);
      setTxDate(dhakaToday());
      setAmount('');
      setDepartment('');
      setHead(initialHead || '');
      setEmployeeId('');
      setSubCategory('');
      setPaymentMethod('');
      setFundSourceId('');
      setReferenceNo('');
      setCounterparty('');
      setCounterpartyPhone('');
      setPurpose('');
      setNotes('');
    }
  }, [isOpen, editingTx, duplicatingTx, initialKind, initialHead, heads]);

  const handleKindSwitch = (nextKind: LedgerKind) => {
    if (isEdit) return;
    setKind(nextKind);
    setDepartment('');
    setHead('');
    setSubCategory('');
    setPaymentMethod('');
    setFundSourceId('');
    if (!employeeId) setCounterparty('');
  };

  const handleHeadChange = (nextHead: string) => setHead(nextHead);

  const handleEmployeeChange = (nextEmpId: string) => {
    setEmployeeId(nextEmpId);
    const emp = employees.find((e) => e.id === nextEmpId);
    if (emp) {
      setCounterparty(emp.name);
      if (emp.phone) setCounterpartyPhone(emp.phone);
    }
  };

  const applyTemplate = (tpl: LedgerTransaction) => {
    setSubCategory(tpl.subCategory);
    setPaymentMethod(tpl.paymentMethod);
    setEmployeeId(tpl.employeeId || '');
    setCounterparty(tpl.counterparty);
    setCounterpartyPhone(tpl.counterpartyPhone || '');
    setPurpose(tpl.purpose);
    if (!amount) setAmount(fromPaisa(tpl.amountPaisa));
  };

  if (!isOpen) return null;

  const handleReceipt = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 10 * 1024 * 1024) {
      setError('Receipt file must be under 10 MB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setReceipt({ name: file.name, data: reader.result });
      }
    };
    reader.readAsDataURL(file);
  };

  const saveEntry = async (addAnother: boolean) => {
    const paisa = toPaisa(amount);
    if (!paisa || paisa <= 0) {
      setError('Enter a valid amount greater than ৳0.00.');
      return;
    }
    if (kind === 'expense' && !department.trim()) {
      setError('Select the Department / Office.');
      return;
    }
    if (!fundSourceId) {
      setError('This entry has no fund source on record. Please contact an administrator.');
      return;
    }
    if (!head.trim() || !subCategory.trim() || !paymentMethod.trim() || !counterparty.trim() ) {
      setError('Complete all required transaction fields.');
      return;
    }
    const selectedEmp = employees.find((e) => e.id === employeeId);
    const resolvedCounterparty = counterparty.trim();
    const resolvedPurpose = purpose.trim();

    if (isEdit && !isFather && reason.trim().length < 3) {
      setError('Select or type a short edit reason (at least 3 characters).');
      return;
    }

    setBusy(true);
    setError('');
    setFlashSaved('');
    try {
      const payload = {
        kind,
        txDate,
        amount,
        department: department.trim(),
        head: head.trim(),
        subCategory: subCategory.trim(),
        paymentMethod: paymentMethod.trim(),
        referenceNo: referenceNo.trim(),
        counterparty: resolvedCounterparty,
        counterpartyPhone: counterpartyPhone.trim(),
        purpose: resolvedPurpose,
        notes: notes.trim(),
        employeeId: employeeId || undefined,
        employeeName: selectedEmp?.name,
        categoryGroup: editingTx?.categoryGroup || 'general',
        fundSourceId,
        reason: isEdit && !isFather ? reason.trim() : undefined,
        receipt,
      };
      const saved = isEdit && editingTx
        ? await editTransaction(editingTx.id, payload)
        : await createTransaction(payload);
      onSaved(saved, isEdit);
      if (addAnother && !isEdit) {
        setAmount('');
        setDepartment('');
        setReferenceNo('');
        setReceipt(undefined);
        setFlashSaved(`Saved ${saved.voucherNo} (${formatBDT(saved.amountPaisa)}). Ready for next entry.`);
      } else {
        onClose();
      }
    } catch (err: any) {
      setError(err?.message || 'Could not save transaction.');
    } finally {
      setBusy(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await saveEntry(false);
  };

  const fieldCls =
    'w-full h-10 px-3 text-sm text-ink bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl hover:bg-surface dark:hover:bg-slate-900/90 focus:outline-none focus:bg-surface dark:focus:bg-slate-900 focus:border-accent focus:ring-2 focus:ring-accent/20 transition-colors placeholder:text-slate-400 dark:placeholder:text-slate-500';
  const labelCls = 'block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1';
  const amountChangedNow = isEdit && editingTx && toPaisa(amount) !== editingTx.amountPaisa;
  const today = dhakaToday();

  return (
    <div className="no-print fixed inset-0 z-[75] flex items-center justify-center p-3 sm:p-6 bg-slate-950/60 backdrop-blur-sm">
      <ScrollLock />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={isEdit ? 'Edit entry' : 'Quick ledger entry'}
        data-pace-route={
          editingTx
            ? `edit-entry/${editingTx.id}`
            : duplicatingTx
              ? `duplicate-entry/${duplicatingTx.id}`
              : 'new-entry'
        }
        className="bg-surface w-full max-w-2xl rounded-2xl shadow-xl border border-slate-200/80 dark:border-slate-700/80 overflow-hidden max-h-[90vh] flex flex-col"
      >
        <div className="shrink-0 px-5 sm:px-6 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center gap-3">
          <span
            className={`grid place-items-center w-10 h-10 rounded-xl shrink-0 ${
              kind === 'income'
                ? 'bg-primary/10 dark:bg-primary/15 text-primary'
                : 'bg-rose-50 dark:bg-rose-950/50 text-rose-600 dark:text-rose-400'
            }`}
          >
            {kind === 'income' ? <ArrowDownLeft className="w-5 h-5" /> : <ArrowUpRight className="w-5 h-5" />}
          </span>
          <div className="min-w-0">
            <h2 className="text-base font-bold text-ink">
              {isEdit
                ? `Edit Voucher · ${editingTx?.voucherNo}`
                : duplicatingTx
                  ? `Repeat Entry (${duplicatingTx.head})`
                  : kind === 'income'
                    ? 'Record Income (Money In)'
                    : 'Record Expense (Money Out)'}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {isEdit
                ? isFather
                  ? 'Updates directly without leaving edit history or audit log.'
                  : 'Changes are automatically logged to the edit history.'
                : 'Enter amount, department, channel/office, linked staff, and attach a voucher photo.'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="ml-auto grid place-items-center w-9 h-9 rounded-lg text-slate-400 hover:text-ink hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 min-h-0 overflow-y-auto p-5 sm:p-6 space-y-4">
          {!isEdit && (
            <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200/60 dark:border-slate-800">
              <button
                type="button"
                onClick={() => handleKindSwitch('income')}
                className={`h-9 rounded-lg text-xs font-bold flex items-center justify-center gap-2 transition-colors ${
                  kind === 'income'
                    ? 'bg-surface text-primary shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-ink'
                }`}
              >
                <ArrowDownLeft className="w-4 h-4 text-accent" />
                Income (In)
              </button>
              <button
                type="button"
                onClick={() => handleKindSwitch('expense')}
                className={`h-9 rounded-lg text-xs font-bold flex items-center justify-center gap-2 transition-colors ${
                  kind === 'expense'
                    ? 'bg-surface text-rose-600 dark:text-rose-400 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-ink'
                }`}
              >
                <ArrowUpRight className="w-4 h-4 text-rose-500 dark:text-rose-400" />
                Expense (Out)
              </button>
            </div>
          )}

          {flashSaved && (
            <div className="rounded-xl bg-accent-soft dark:bg-primary/15 border border-accent-border dark:border-brand-800/70 px-3.5 py-2 text-xs text-primary font-semibold flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-accent shrink-0" />
              {flashSaved}
            </div>
          )}

          {error && (
            <div role="alert" className="rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/60 px-3.5 py-2.5 text-xs text-rose-700 dark:text-rose-300 font-medium">
              {error}
            </div>
          )}

          {isEdit && editingTx?.departmentReview && (
            <div className="rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60 px-3.5 py-2.5 text-xs text-amber-900 dark:text-amber-200 font-medium flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
              This imported entry is pending department assignment. Select the verified department below.
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className={labelCls}>Amount (BDT ৳) *</label>
              <input
                type="text"
                inputMode="decimal"
                autoFocus
                required
                placeholder="0.00"
                value={amount}
                onChange={(e) => setAmount(sanitizePositiveAmountInput(e.target.value))}
                className={`${fieldCls} font-mono font-extrabold text-base tabular-nums`}
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-xs font-semibold text-slate-600 dark:text-slate-300">Date *</label>
                <span className="flex items-center gap-2 text-[11px] font-semibold">
                  <button type="button" onClick={() => setTxDate(today)} className="text-primary hover:underline">Today</button>
                  <button type="button" onClick={() => setTxDate(addDays(today, -1))} className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200">Yest.</button>
                </span>
              </div>
              <DatePicker
                required
                value={txDate}
                onChange={setTxDate}
                ariaLabel="Transaction date"
                className={`${fieldCls} tabular-nums`}
              />
            </div>

            <div>
              <label className={labelCls}>{kind === 'income' ? 'Income Channel *' : 'Office / Head *'}</label>
              <ComboInput
                strict
                value={head}
                onChange={handleHeadChange}
                options={headOptions}
                required
                ariaLabel={kind === 'income' ? 'Income Channel' : 'Office / Head'}
                placeholder={kind === 'income' ? 'Select channel' : 'Select office/field'}
                className={fieldCls}
              />
            </div>
          </div>

          {kind === 'expense' && (
            <div>
              <label className={labelCls}>Department *</label>
              <Select required value={department} onChange={(e) => setDepartment(e.target.value)} className={fieldCls}>
                <option value="">Select department</option>
                {departmentOptions.map((dept) => <option key={dept} value={dept}>{dept}</option>)}
              </Select>
            </div>
          )}

          {!isEdit && recentTemplates.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
              <span className="inline-flex items-center gap-1 text-slate-400 font-semibold mr-1">
                <RotateCcw className="w-3 h-3 text-primary" /> Repeat recent:
              </span>
              {recentTemplates.map((tpl) => (
                <button
                  key={tpl.id}
                  type="button"
                  onClick={() => applyTemplate(tpl)}
                  className="px-2.5 py-1 rounded-lg bg-slate-50 dark:bg-slate-900 hover:bg-accent/10 border border-slate-200 dark:border-slate-700 hover:border-accent/50 text-slate-700 dark:text-slate-200 font-medium transition-colors truncate max-w-[210px]"
                  title={`${tpl.counterparty} — ${tpl.purpose}`}
                >
                  {tpl.counterparty} ({formatBDT(tpl.amountPaisa)})
                </button>
              ))}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className={labelCls}>Link Employee (Optional)</label>
              <Select value={employeeId} onChange={(e) => handleEmployeeChange(e.target.value)} className={fieldCls}>
                <option value="">None / External Party</option>
                {activeEmployees.map((emp) => (
                  <option key={emp.id} value={emp.id}>
                    {emp.name} ({emp.code} · {emp.branch})
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <label className={labelCls}>{kind === 'income' ? 'Received From *' : 'Paid To / Where Spent *'}</label>
              <ComboInput
                strict={kind === 'expense'}
                required
                value={counterparty}
                onChange={setCounterparty}
                options={payeeOptions}
                ariaLabel={kind === 'income' ? 'Received From' : 'Paid To'}
                placeholder={kind === 'income' ? "Type or select who sent the money" : "Select a payee or vendor"}
                className={fieldCls}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className={labelCls}>{kind === 'income' ? 'How Received *' : 'How Paid *'}</label>
              <ComboInput
                strict
                value={paymentMethod}
                onChange={setPaymentMethod}
                options={methodOptions}
                required
                ariaLabel={kind === 'income' ? 'How Received' : 'How Paid'}
                placeholder="Select method"
                className={fieldCls}
              />
            </div>

            <div>
              <label className={labelCls}>Slip / Cheque / Ref #</label>
              <input
                type="text"
                placeholder="ATM / Cheque / Memo #"
                value={referenceNo}
                onChange={(e) => setReferenceNo(e.target.value)}
                className={`${fieldCls} font-mono`}
              />
            </div>

            <div>
              <label className={labelCls}>Phone (Optional)</label>
              <input
                type="text"
                placeholder="01XXXXXXXXX"
                value={counterpartyPhone}
                onChange={(e) => setCounterpartyPhone(e.target.value)}
                className={fieldCls}
              />
            </div>
          </div>

          <div>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
              <label className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                Remarks (optional)
              </label>
              <div className="w-full sm:w-64">
                <ComboInput
                  strict
                  value={subCategory}
                  onChange={setSubCategory}
                  options={subCategoryOptions}
                  required
                  ariaLabel="Field Category"
                  placeholder="Field / Category name"
                  className="w-full h-8 px-2.5 text-xs font-semibold text-ink bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg focus:outline-none focus:bg-surface dark:focus:bg-slate-900 focus:border-accent"
                />
              </div>
            </div>

            <textarea
              rows={2}
              placeholder={kind === 'income' ? 'Purpose or allocation of funds...' : 'Item, month covered, site/branch, quantity...'}
              value={purpose}
              onChange={(e) => setPurpose(e.target.value)}
              className="w-full px-3.5 py-2 text-sm text-ink bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl hover:bg-surface dark:hover:bg-slate-900/90 focus:outline-none focus:bg-surface dark:focus:bg-slate-900 focus:border-accent focus:ring-2 focus:ring-accent/20 transition-colors placeholder:text-slate-400 dark:placeholder:text-slate-500"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
            <div>
              <label className={labelCls}>Notes (Optional)</label>
              <input
                type="text"
                placeholder="Extra remark"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                className={fieldCls}
              />
            </div>
            <div>
              <label className={labelCls}>Voucher Photo / Slip (Stored in Database)</label>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setCameraOpen(true)}
                  className="h-10 px-3 rounded-xl border border-accent-border dark:border-brand-800/70 bg-accent-soft dark:bg-primary/15 hover:bg-brand-100 dark:hover:bg-accent/25 text-xs font-semibold text-primary inline-flex items-center gap-1.5 shrink-0 transition-colors"
                >
                  <Camera className="w-4 h-4" /> Camera
                </button>
                <label className="flex-1 h-10 px-3 flex items-center gap-2 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 hover:bg-surface dark:hover:bg-slate-800 cursor-pointer text-xs text-slate-600 dark:text-slate-300 transition-colors min-w-0">
                  <Paperclip className="w-4 h-4 text-primary shrink-0" />
                  <span className="truncate">{receipt ? receipt.name : editingTx?.receiptName ? `Replace (${editingTx.receiptName})` : 'Attach JPG/PNG/PDF'}</span>
                  <input type="file" accept="image/jpeg,image/png,application/pdf" onChange={handleReceipt} className="hidden" />
                </label>
              </div>
            </div>
          </div>

          {isEdit && !isFather && (
            <div className="rounded-xl border border-amber-200 dark:border-amber-800/60 bg-amber-50/70 dark:bg-amber-950/30 p-4 space-y-2.5">
              <div className="flex items-start gap-2 text-xs text-amber-900 dark:text-amber-200">
                <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                <div>
                  <div className="font-bold">Audit Reason (Recorded Automatically)</div>
                  <div className="text-amber-800/90 dark:text-amber-300/90 mt-0.5">
                    {amountChangedNow && !isAdmin
                      ? 'Amount changes are automatically flagged for verification review with exact Taka delta.'
                      : 'Old vs. new values, timestamp, and your name are appended to the edit history.'}
                  </div>
                </div>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {EDIT_REASON_CHIPS.map((chip) => (
                  <button
                    key={chip}
                    type="button"
                    onClick={() => setReason(chip)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors ${
                      reason === chip
                        ? 'bg-amber-600 border-amber-600 text-white'
                        : 'bg-surface dark:bg-slate-900 border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-200 hover:bg-amber-100 dark:hover:bg-amber-900/40'
                    }`}
                  >
                    {chip}
                  </button>
                ))}
              </div>
              <input
                type="text"
                required
                placeholder="Pick a quick reason above or type custom reason..."
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                className="w-full h-10 px-3.5 text-sm text-ink bg-surface dark:bg-slate-900 border border-amber-300 dark:border-amber-700 rounded-xl focus:outline-none focus:border-amber-500"
              />
            </div>
          )}

          <div className="pt-3 flex flex-wrap items-center justify-end gap-2.5 border-t border-slate-100 dark:border-slate-800">
            <button
              type="button"
              onClick={onClose}
              className="h-10 px-4 rounded-xl text-sm font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            >
              Cancel
            </button>
            {!isEdit && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void saveEntry(true)}
                className="h-10 px-4 rounded-xl text-xs font-semibold text-primary bg-accent-soft dark:bg-primary/15 hover:bg-brand-100 dark:hover:bg-accent/25 border border-accent-border dark:border-brand-800/70 inline-flex items-center gap-1.5 disabled:opacity-60 transition-colors"
              >
                <RotateCcw className="w-3.5 h-3.5" /> Save &amp; Add Another
              </button>
            )}
            <button
              type="submit"
              disabled={busy}
              className="h-10 px-5 rounded-xl text-sm font-semibold bg-primary hover:bg-primary-hover text-on-primary disabled:opacity-60 transition-colors"
            >
              {busy ? 'Saving...' : isEdit ? 'Save Edit' : 'Save Entry'}
            </button>
          </div>
        </form>
      </div>

      <CameraCaptureModal
        isOpen={cameraOpen}
        onClose={() => setCameraOpen(false)}
        onCapture={(file) => setReceipt(file)}
      />
    </div>
  );
};
