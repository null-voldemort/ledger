import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDownLeft,
  Camera,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  HandCoins,
  Paperclip,
  Plus,
  Search,
  Trash2,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import type {
  DepartmentRecord,
  Employee,
  EmployeeLoan,
  FundSource,
  LedgerHead,
  LedgerTransaction,
} from '../types';
import { PAYMENT_METHODS, dhakaToday, formatShortDate } from '../utils/ledger';
import { formatBDT, sanitizePositiveAmountInput, toPaisa } from '../utils/money';
import { deleteLoan, deleteLoanRepayment, issueLoan, repayLoan } from '../utils/cloud';
import { isPlainLeftClick, modalHash } from '../utils/appRoutes';
import { CameraCaptureModal } from './CameraCaptureModal';
import { ComboInput } from './ComboInput';
import { ScrollLock } from './ScrollLock';

import { DatePicker } from './DatePicker';
import { Select } from './Select';
interface Props {
  employees: Employee[];
  loans: EmployeeLoan[];
  fundSources?: FundSource[];
  heads: LedgerHead[];
  departments: DepartmentRecord[];
  transactions: LedgerTransaction[];
  isAdmin: boolean;
  canEdit: boolean;
  onOpenEmployee: (emp: Employee) => void;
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

export const LoansTab: React.FC<Props> = ({
  employees,
  loans,
  fundSources = [],
  heads,
  departments,
  transactions,
  isAdmin,
  canEdit,
  onOpenEmployee,
  onOpenTx,
  onOpenTxId,
  onChanged,
  onToast,
  routeLayers,
  routeSyncId,
}) => {
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'settled'>('all');
  const [search, setSearch] = useState('');
  const [expandedLoanId, setExpandedLoanId] = useState<string | null>(null);
  const [confirmDeleteLoanId, setConfirmDeleteLoanId] = useState<string | null>(null);
  const [confirmDeleteRepayId, setConfirmDeleteRepayId] = useState<string | null>(null);
  const [deletingKey, setDeletingKey] = useState<string | null>(null);

  const [issueOpen, setIssueOpen] = useState(false);
  const [empId, setEmpId] = useState('');
  const [issuedDate, setIssuedDate] = useState(dhakaToday());
  const [amount, setAmount] = useState('');
  const [installment, setInstallment] = useState('');
  const [method, setMethod] = useState('');
  const [issueDepartment, setIssueDepartment] = useState('');
  const [head, setHead] = useState('');
  const [fundSourceId, setFundSourceId] = useState('');
  const [refNo, setRefNo] = useState('');
  const [purpose, setPurpose] = useState('');
  const [issueReceipt, setIssueReceipt] = useState<{ name: string; data: string } | undefined>(undefined);

  const [repayTarget, setRepayTarget] = useState<EmployeeLoan | null>(null);
  const [repayDate, setRepayDate] = useState(dhakaToday());
  const [repayAmount, setRepayAmount] = useState('');
  const [repayMethod, setRepayMethod] = useState('');
  const [repayDepartment, setRepayDepartment] = useState('');
  const [repayHead, setRepayHead] = useState('');
  const [repayFundSourceId, setRepayFundSourceId] = useState('');
  const [repayRef, setRepayRef] = useState('');
  const [repayNote, setRepayNote] = useState('');
  const [repayReceipt, setRepayReceipt] = useState<{ name: string; data: string } | undefined>(undefined);

  const [cameraTarget, setCameraTarget] = useState<'issue' | 'repay' | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const activeDepartments = useMemo(() => departments.filter((d) => d.active && d.division !== 'ict'), [departments]);
  const activeEmployees = useMemo(() => employees.filter((e) => e.active), [employees]);
  const expenseHeads = useMemo(() => heads.filter((h) => h.kind === 'expense' && h.active), [heads]);
  const incomeHeads = useMemo(() => heads.filter((h) => h.kind === 'income' && h.active), [heads]);
  const expenseHeadOptions = useMemo(() => {
    const set = new Set<string>(expenseHeads.map((h) => h.name));
    loans.forEach((l) => l.head && set.add(l.head));
    return Array.from(set);
  }, [expenseHeads, loans]);
  const incomeHeadOptions = useMemo(() => {
    const set = new Set<string>(incomeHeads.map((h) => h.name));
    return Array.from(set);
  }, [incomeHeads]);
  const methodOptions = useMemo(() => {
    const set = new Set<string>(PAYMENT_METHODS);
    loans.forEach((l) => {
      if (l.paymentMethod) set.add(l.paymentMethod);
      l.repayments.forEach((rp) => rp.paymentMethod && set.add(rp.paymentMethod));
    });
    return Array.from(set);
  }, [loans]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return loans.filter((l) => {
      if (statusFilter !== 'all' && l.status !== statusFilter) return false;
      if (!q) return true;
      return [l.loanNo, l.employeeName, l.purpose, l.head, l.referenceNo, l.linkedVoucherNo]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
        .includes(q);
    });
  }, [loans, statusFilter, search]);

  const totals = useMemo(() => {
    const issued = loans.reduce((s, l) => s + l.principalPaisa, 0);
    const activeOutstanding = loans.reduce((s, l) => s + (l.status === 'active' ? l.remainingPaisa : 0), 0);
    const repaid = issued - activeOutstanding;
    const borrowers = new Set(loans.filter((l) => l.status === 'active').map((l) => l.employeeId)).size;
    return { issued, activeOutstanding, repaid, borrowers };
  }, [loans]);

  const activeLoanRemainingByEmp = useMemo(() => {
    const map = new Map<string, number>();
    for (const l of loans) {
      if (l.status === 'active') {
        map.set(l.employeeId, (map.get(l.employeeId) || 0) + l.remainingPaisa);
      }
    }
    return map;
  }, [loans]);

  const selectedIssueEmployee = useMemo(
    () => activeEmployees.find((e) => e.id === empId) || null,
    [activeEmployees, empId],
  );
  const selectedIssueActiveLoanPaisa = selectedIssueEmployee
    ? activeLoanRemainingByEmp.get(selectedIssueEmployee.id) || 0
    : 0;
  const selectedIssueAvailableLimitPaisa =
    selectedIssueEmployee && selectedIssueEmployee.loanLimitPaisa > 0
      ? Math.max(0, selectedIssueEmployee.loanLimitPaisa - selectedIssueActiveLoanPaisa)
      : null;

  const openIssueModal = () => {
    setEmpId('');
    setIssuedDate(dhakaToday());
    setAmount('');
    setInstallment('');
    setMethod('');
    setIssueDepartment('');
    setHead('');
    setFundSourceId('');
    setRefNo('');
    setPurpose('');
    setIssueReceipt(undefined);
    setError('');
    setIssueOpen(true);
  };

  const openRepayModal = (loan: EmployeeLoan) => {
    setRepayTarget(loan);
    setRepayDate(dhakaToday());
    setRepayAmount('');
    setRepayMethod('');
    setRepayDepartment('');
    setRepayHead('');
    setRepayFundSourceId('');
    setRepayRef('');
    setRepayNote('');
    setRepayReceipt(undefined);
    setError('');
  };

  const loansRef = useRef(loans);
  loansRef.current = loans;
  const openIssueRef = useRef(openIssueModal);
  openIssueRef.current = openIssueModal;
  const openRepayRef = useRef(openRepayModal);
  openRepayRef.current = openRepayModal;
  const hydratedSyncIdRef = useRef(0);

  useEffect(() => {
    if (!routeSyncId || hydratedSyncIdRef.current === routeSyncId) return;
    hydratedSyncIdRef.current = routeSyncId;

    if (!canEdit) {
      setRepayTarget(null);
    }
    if (!isAdmin) {
      setIssueOpen(false);
    }
    if (!canEdit) {
      return;
    }

    if (routeLayers?.includes('issue-loan')) openIssueRef.current();
    else setIssueOpen(false);

    const repayLayer = routeLayers?.find((l) => l.startsWith('repay-loan/'));
    if (repayLayer) {
      const loanId = repayLayer.slice('repay-loan/'.length);
      const match = loansRef.current.find((l) => l.id === loanId);
      if (match) openRepayRef.current(match);
      else setRepayTarget(null);
    } else {
      setRepayTarget(null);
    }
  }, [routeLayers, routeSyncId, isAdmin, canEdit]);

  const handleIssue = async (e: React.FormEvent) => {
    e.preventDefault();
    const amtP = toPaisa(amount);
    if (!amtP || amtP <= 0) {
      setError('Enter a loan amount greater than ৳0.00.');
      return;
    }
    if (installment.trim()) {
      const instP = toPaisa(installment);
      if (instP === null || instP < 0) {
        setError('Monthly installment cannot be negative.');
        return;
      }
    }
    if (selectedIssueEmployee && selectedIssueEmployee.loanLimitPaisa > 0) {
      const nextTotal = selectedIssueActiveLoanPaisa + amtP;
      if (nextTotal > selectedIssueEmployee.loanLimitPaisa) {
        setError(
          `${selectedIssueEmployee.name}'s loan limit is ${formatBDT(selectedIssueEmployee.loanLimitPaisa)} (active loans: ${formatBDT(selectedIssueActiveLoanPaisa)}, available: ${formatBDT(selectedIssueAvailableLimitPaisa ?? 0)}).`,
        );
        return;
      }
    }
    if (!issueDepartment.trim()) {
      setError('Select the Department.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const res = await issueLoan({
        employeeId: empId,
        issuedDate,
        amount,
        monthlyInstallment: installment || '0',
        paymentMethod: method.trim(),
        referenceNo: refNo.trim(),
        department: issueDepartment.trim(),
        head: head.trim() || issueDepartment.trim(),
        fundSourceId,
        purpose: purpose.trim(),
        receipt: issueReceipt,
      });
      onToast(`${res.loan.loanNo} issued (standalone loan ledger)`);
      setIssueOpen(false);
      onChanged();
    } catch (err: any) {
      setError(err?.message || 'Could not issue loan.');
    } finally {
      setBusy(false);
    }
  };

  const handleRepay = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!repayTarget) return;
    const repayP = toPaisa(repayAmount);
    if (!repayP || repayP <= 0) {
      setError('Enter a repayment amount greater than ৳0.00.');
      return;
    }
    if (!repayDepartment.trim()) {
      setError('Select the Department.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const res = await repayLoan(repayTarget.id, {
        paidDate: repayDate,
        amount: repayAmount,
        paymentMethod: repayMethod.trim(),
        referenceNo: repayRef.trim(),
        department: repayDepartment.trim(),
        head: repayHead.trim() || repayDepartment.trim(),
        fundSourceId: repayFundSourceId,
        note: repayNote.trim(),
        receipt: repayReceipt,
      });
      onToast(`Repayment recorded on ${res.loan.loanNo}`);
      setRepayTarget(null);
      setExpandedLoanId(repayTarget.id);
      onChanged();
    } catch (err: any) {
      setError(err?.message || 'Could not record repayment.');
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteLoan = async (loan: EmployeeLoan) => {
    setDeletingKey(`loan:${loan.id}`);
    try {
      await deleteLoan(loan.id);
      setConfirmDeleteLoanId(null);
      if (expandedLoanId === loan.id) setExpandedLoanId(null);
      onToast(`Deleted loan ${loan.loanNo}`);
      onChanged();
    } catch (err: any) {
      onToast(err?.message || 'Could not delete loan.');
    } finally {
      setDeletingKey(null);
    }
  };

  const handleDeleteRepayment = async (loan: EmployeeLoan, repaymentId: string) => {
    setDeletingKey(`repay:${repaymentId}`);
    try {
      await deleteLoanRepayment(loan.id, repaymentId);
      setConfirmDeleteRepayId(null);
      onToast(`Deleted repayment and restored balance on ${loan.loanNo}`);
      onChanged();
    } catch (err: any) {
      onToast(err?.message || 'Could not delete repayment.');
    } finally {
      setDeletingKey(null);
    }
  };

  const handleFilePick = (target: 'issue' | 'repay') => (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        if (target === 'issue') setIssueReceipt({ name: file.name, data: reader.result });
        else setRepayReceipt({ name: file.name, data: reader.result });
      }
    };
    reader.readAsDataURL(file);
  };

  const fieldCls =
    'w-full h-10 px-3 text-sm text-ink bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl focus:outline-none focus:bg-surface dark:focus:bg-slate-900 focus:border-accent';
  const labelCls = 'block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1';

  return (
    <div className="space-y-3">
            {/* Symmetric 4-Card KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className={`${SURFACE} px-4 py-3`}>
          <div className={`flex items-center justify-between text-xs font-semibold uppercase tracking-wide ${MUTED}`}>
            <span>Total Issued</span>
            <HandCoins className="w-4 h-4 text-primary" />
          </div>
          <div className={`text-xl font-extrabold font-display tabular-nums mt-1 ${INK}`}>
            {formatBDT(totals.issued)}
          </div>
          <div className={`text-xs mt-0.5 ${MUTED}`}>{loans.length} standalone loan records</div>
        </div>

        <div className={`${SURFACE} px-4 py-3`}>
          <div className={`flex items-center justify-between text-xs font-semibold uppercase tracking-wide ${MUTED}`}>
            <span>Active Outstanding</span>
            <Wallet className="w-4 h-4 text-amber-600 dark:text-amber-400" />
          </div>
          <div className="text-xl font-extrabold font-display tabular-nums text-amber-600 dark:text-amber-400 mt-2">
            {formatBDT(totals.activeOutstanding)}
          </div>
          <div className={`text-xs mt-0.5 ${MUTED}`}>Recoverable balance</div>
        </div>

        <div className={`${SURFACE} px-4 py-3`}>
          <div className={`flex items-center justify-between text-xs font-semibold uppercase tracking-wide ${MUTED}`}>
            <span>Repaid So Far</span>
            <ArrowDownLeft className="w-4 h-4 text-accent" />
          </div>
          <div className="text-xl font-extrabold font-display tabular-nums text-primary mt-2">
            {formatBDT(totals.repaid)}
          </div>
          <div className={`text-xs mt-0.5 ${MUTED}`}>Total repayments recorded</div>
        </div>

        <div className={`${SURFACE} px-4 py-3`}>
          <div className={`flex items-center justify-between text-xs font-semibold uppercase tracking-wide ${MUTED}`}>
            <span>Active Borrowers</span>
            <Users className="w-4 h-4 text-slate-400" />
          </div>
          <div className={`text-xl font-extrabold font-display tabular-nums mt-1 ${INK}`}>
            {totals.borrowers}
          </div>
          <div className={`text-xs mt-0.5 ${MUTED}`}>Staff with open balances</div>
        </div>
      </div>

      {/* Loans Table */}
      <section className={`${SURFACE} overflow-hidden`}>
        <div className="p-4 border-b border-slate-100 dark:border-slate-800 flex flex-wrap items-center gap-2.5">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search loan #, employee, purpose..."
              className="w-full h-9 pl-9 pr-3 text-xs text-ink bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl focus:outline-none focus:bg-surface dark:focus:bg-slate-900 focus:border-accent"
            />
          </div>
          <Select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as any)}
            className="h-9 px-3 text-xs font-semibold text-ink bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl focus:outline-none focus:border-accent"
          >
            <option value="all">All Loans</option>
            <option value="active">Active Only</option>
            <option value="settled">Settled</option>
          </Select>
        <div className="ml-auto flex items-center gap-2 shrink-0">
{isAdmin && (
          activeEmployees.length > 0 ? (
            <a
              href={modalHash('loans', 'issue-loan')}
              onClick={(e) => {
                if (!isPlainLeftClick(e)) return;
                e.preventDefault();
                openIssueModal();
              }}
              className="h-9 px-4 rounded-xl bg-primary hover:bg-primary-hover text-on-primary text-xs font-bold inline-flex items-center gap-1.5 shrink-0 transition-colors"
            >
              <Plus className="w-4 h-4" /> Issue Loan / Advance
            </a>
          ) : (
            <span
              aria-disabled="true"
              className="h-9 px-4 rounded-xl bg-primary text-on-primary text-xs font-bold inline-flex items-center gap-1.5 shrink-0 opacity-50 pointer-events-none"
            >
              <Plus className="w-4 h-4" /> Issue Loan / Advance
            </span>
          )
        )}
</div>
</div>

        {filtered.length === 0 ? (
          <div className={`px-6 py-12 text-center text-sm ${MUTED}`}>No loans match your filter.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="m-stack w-full text-xs">
              <thead className="bg-slate-50 dark:bg-slate-900/70 border-b border-slate-200/80 dark:border-slate-700/80 text-left text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                <tr>
                  <th className="px-4 py-3">Loan &amp; Date</th>
                  <th className="px-4 py-3">Employee</th>
                  <th className="px-4 py-3">Purpose &amp; Details</th>
                  <th className="px-4 py-3 text-right">Principal</th>
                  <th className="px-4 py-3 text-right">Remaining</th>
                  <th className="px-4 py-3">Repayments</th>
                  <th className="px-4 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {filtered.map((loan) => {
                  const emp = employees.find((e) => e.id === loan.employeeId);
                  const tx = loan.linkedTxId ? transactions.find((t) => t.id === loan.linkedTxId) : undefined;
                  const expanded = expandedLoanId === loan.id;
                  return (
                    <React.Fragment key={loan.id}>
                      <tr className="hover:bg-slate-50/70 dark:hover:bg-slate-800/60">
                        <td className="px-4 py-3 whitespace-nowrap">
                          <div className={`font-mono font-bold ${INK}`}>{loan.loanNo}</div>
                          <div className="text-[11px] text-slate-400 dark:text-slate-500 tabular-nums">
                            {formatShortDate(loan.issuedDate)}
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          {emp ? (
                            <a
                              href={modalHash('loans', 'employee', emp.id)}
                              onClick={(e) => {
                                if (!isPlainLeftClick(e)) return;
                                e.preventDefault();
                                onOpenEmployee(emp);
                              }}
                              className={`text-left hover:underline font-bold ${INK}`}
                            >
                              {loan.employeeName}
                            </a>
                          ) : (
                            <span className={`font-bold ${INK}`}>{loan.employeeName}</span>
                          )}
                          <div className={`text-[11px] ${MUTED}`}>{loan.head} · Fund source linked</div>
                        </td>
                        <td className="px-4 py-3 max-w-sm">
                          <div className={`truncate ${INK}`}>{loan.purpose}</div>
                          <div className="text-[11px] text-slate-400 dark:text-slate-500 font-mono flex flex-wrap items-center gap-2">
                            <span>{loan.paymentMethod}</span>
                            {loan.referenceNo && <span>· {loan.referenceNo}</span>}
                            {loan.linkedTxId && (
                              <a
                                href={modalHash('loans', 'transaction', loan.linkedTxId)}
                                onClick={(e) => {
                                  if (!isPlainLeftClick(e)) return;
                                  e.preventDefault();
                                  tx ? onOpenTx(tx) : onOpenTxId(loan.linkedTxId!);
                                }}
                                className="text-primary hover:underline"
                              >
                                · {tx?.voucherNo || loan.linkedVoucherNo || 'Open entry'}
                              </a>
                            )}
                            {loan.receiptSha && (
                              <a
                                href={`/api/receipts/${loan.receiptSha}`}
                                target="_blank"
                                rel="noreferrer"
                                className="font-sans text-primary hover:underline inline-flex items-center gap-0.5"
                              >
                                <Paperclip className="w-3 h-3" /> Receipt
                              </a>
                            )}
                            {loan.monthlyInstallmentPaisa > 0 && (
                              <span className="font-sans">· {formatBDT(loan.monthlyInstallmentPaisa)}/mo</span>
                            )}
                          </div>
                        </td>
                        <td className={`px-4 py-3 text-right font-bold tabular-nums ${INK}`}>
                          {formatBDT(loan.principalPaisa)}
                        </td>
                        <td
                          className={`px-4 py-3 text-right font-extrabold tabular-nums ${
                            loan.remainingPaisa > 0
                              ? 'text-amber-600 dark:text-amber-400'
                              : 'text-primary'
                          }`}
                        >
                          {formatBDT(loan.remainingPaisa)}
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => setExpandedLoanId(expanded ? null : loan.id)}
                            className="inline-flex items-center gap-1 font-bold hover:underline text-left"
                          >
                            {expanded ? (
                              <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
                            ) : (
                              <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
                            )}
                            {loan.status === 'active' ? (
                              <span className="text-amber-600 dark:text-amber-400">
                                Active ({loan.repayments.length} paid)
                              </span>
                            ) : (
                              <span className="text-primary inline-flex items-center gap-1">
                                <CheckCircle2 className="w-3.5 h-3.5" /> Settled ({loan.repayments.length})
                              </span>
                            )}
                          </button>
                        </td>
                        <td className="px-4 py-3 text-right whitespace-nowrap">
                          <div className="inline-flex items-center justify-end gap-1.5">
                            {loan.status === 'active' ? (
                              canEdit ? (
                                <a
                                  href={modalHash('loans', 'repay-loan', loan.id)}
                                  onClick={(e) => {
                                    if (!isPlainLeftClick(e)) return;
                                    e.preventDefault();
                                    openRepayModal(loan);
                                  }}
                                  className="h-8 px-3 rounded-xl border border-accent-border dark:border-brand-800/70 bg-accent-soft dark:bg-primary/15 text-primary hover:bg-brand-100 dark:hover:bg-primary/25 text-xs font-semibold inline-flex items-center transition-colors"
                                >
                                  Repay
                                </a>
                              ) : (
                                <span className={`text-[11px] mr-1 ${MUTED}`}>Active</span>
                              )
                            ) : (
                              <span className={`text-[11px] mr-1 ${MUTED}`}>Closed</span>
                            )}
                            {isAdmin &&
                              (confirmDeleteLoanId === loan.id ? (
                                <div className="inline-flex items-center gap-1">
                                  <button
                                    type="button"
                                    disabled={deletingKey === `loan:${loan.id}`}
                                    onClick={() => void handleDeleteLoan(loan)}
                                    className="h-7 px-2.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-semibold disabled:opacity-50"
                                  >
                                    {deletingKey === `loan:${loan.id}` ? 'Deleting...' : 'Confirm'}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteLoanId(null)}
                                    className={`h-7 px-2 text-[11px] font-semibold ${MUTED}`}
                                  >
                                    Cancel
                                  </button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteLoanId(loan.id)}
                                  title={`Delete ${loan.loanNo}`}
                                  aria-label={`Delete ${loan.loanNo}`}
                                  className="h-8 px-2.5 rounded-xl border border-rose-200 dark:border-rose-800 bg-surface dark:bg-slate-800 hover:bg-rose-50 dark:hover:bg-rose-950/50 text-rose-600 dark:text-rose-400 text-xs font-semibold inline-flex items-center gap-1"
                                >
                                  <Trash2 className="w-3.5 h-3.5" /> Delete
                                </button>
                              ))}
                          </div>
                        </td>
                      </tr>

                      {expanded && (
                        <tr className="bg-slate-50/70 dark:bg-slate-900/40">
                          <td colSpan={7} className="px-6 py-3">
                            <div className={`text-[11px] font-bold uppercase tracking-wider mb-2 ${MUTED}`}>
                              Repayment History for {loan.loanNo} ({loan.repayments.length})
                            </div>
                            {loan.repayments.length === 0 ? (
                              <div className={`text-xs py-1 ${MUTED}`}>No repayments recorded yet.</div>
                            ) : (
                              <div className="divide-y divide-slate-200/70 dark:divide-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 bg-surface">
                                {loan.repayments.map((rp) => (
                                  <div
                                    key={rp.id}
                                    className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs"
                                  >
                                    <div className="flex flex-wrap items-center gap-2 min-w-0">
                                      <span className={`font-semibold tabular-nums ${INK}`}>
                                        {formatShortDate(rp.paidDate)}
                                      </span>
                                      <span className="text-slate-300 dark:text-slate-600">·</span>
                                      <span className="font-medium text-slate-700 dark:text-slate-200">
                                        {rp.source === 'historical'
                                          ? 'Historical adjustment'
                                          : rp.source === 'salary_deduction'
                                            ? 'Salary deduction'
                                            : 'Cash return'}
                                      </span>
                                      <span className="text-slate-300 dark:text-slate-600">·</span>
                                      <span className={MUTED}>{rp.paymentMethod}</span>
                                      {rp.referenceNo && (
                                        <span className="font-mono text-slate-400 dark:text-slate-500">
                                          ({rp.referenceNo})
                                        </span>
                                      )}
                                      {rp.note && <span className={`truncate ${MUTED}`}>— {rp.note}</span>}
                                      {rp.receiptSha && (
                                        <a
                                          href={`/api/receipts/${rp.receiptSha}`}
                                          target="_blank"
                                          rel="noreferrer"
                                          className="text-primary hover:underline inline-flex items-center gap-0.5"
                                        >
                                          <Paperclip className="w-3 h-3" /> Receipt
                                        </a>
                                      )}
                                    </div>
                                    <div className="flex items-center gap-3 shrink-0">
                                      <span className="font-extrabold text-primary tabular-nums">
                                        -{formatBDT(rp.amountPaisa)}
                                      </span>
                                      {isAdmin &&
                                        rp.source !== 'salary_deduction' &&
                                        (confirmDeleteRepayId === rp.id ? (
                                          <div className="inline-flex items-center gap-1">
                                            <button
                                              type="button"
                                              disabled={deletingKey === `repay:${rp.id}`}
                                              onClick={() => void handleDeleteRepayment(loan, rp.id)}
                                              className="h-6 px-2 rounded-md bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-semibold disabled:opacity-50"
                                            >
                                              {deletingKey === `repay:${rp.id}` ? '...' : 'Confirm'}
                                            </button>
                                            <button
                                              type="button"
                                              onClick={() => setConfirmDeleteRepayId(null)}
                                              className={`h-6 px-1.5 text-[11px] ${MUTED}`}
                                            >
                                              Cancel
                                            </button>
                                          </div>
                                        ) : (
                                          <button
                                            type="button"
                                            onClick={() => setConfirmDeleteRepayId(rp.id)}
                                            className="h-6 px-2 rounded-md border border-rose-200 dark:border-rose-800 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/50 text-[11px] font-semibold inline-flex items-center gap-1"
                                          >
                                            <Trash2 className="w-3 h-3" /> Delete
                                          </button>
                                        ))}
                                    </div>
                                  </div>
                                ))}
                              </div>
                            )}
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {issueOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Issue employee loan or advance"
          data-pace-route="issue-loan"
          className="no-print fixed inset-0 z-[75] flex items-center justify-center p-3 sm:p-6 bg-slate-950/60 backdrop-blur-sm"
        >
          <ScrollLock />
          <div className="bg-surface w-full max-w-2xl max-h-[90vh] rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-700 overflow-hidden flex flex-col">
            <div className="px-6 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
              <div>
                <h2 className={`text-base font-bold ${INK}`}>Issue Employee Loan / Advance</h2>
                <p className={`text-xs ${MUTED}`}>
                  Linked to the Daily Ledger and its selected funding source.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIssueOpen(false)}
                className="w-8 h-8 rounded-lg grid place-items-center text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleIssue} className="p-6 space-y-4 overflow-y-auto">
              {error && (
                <div className="rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 px-3.5 py-2 text-xs text-rose-700 dark:text-rose-300 font-medium">
                  {error}
                </div>
              )}
              {selectedIssueEmployee && selectedIssueEmployee.loanLimitPaisa > 0 && (
                <div
                  className={`rounded-xl border px-3.5 py-2.5 text-xs flex flex-wrap items-center justify-between gap-2 ${
                    (selectedIssueAvailableLimitPaisa ?? 0) <= 0
                      ? 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800/60 text-rose-700 dark:text-rose-300'
                      : 'bg-accent-soft dark:bg-primary/10 border-accent-border dark:border-brand-800/70 text-primary'
                  }`}
                >
                  <span className="font-semibold">
                    Loan Limit: <span className="font-mono font-bold tabular-nums">{formatBDT(selectedIssueEmployee.loanLimitPaisa)}</span>
                  </span>
                  <span className="font-mono tabular-nums">
                    Active: <strong>{formatBDT(selectedIssueActiveLoanPaisa)}</strong> · Available:{' '}
                    <strong>{formatBDT(selectedIssueAvailableLimitPaisa ?? 0)}</strong>
                  </span>
                </div>
              )}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className={labelCls}>Employee *</label>
                  <Select value={empId} onChange={(e) => setEmpId(e.target.value)} required className={fieldCls}>
                    <option value="">Select employee</option>
                    {activeEmployees.map((e) => (
                      <option key={e.id} value={e.id}>
                        {e.name} ({e.code})
                      </option>
                    ))}
                  </Select>
                </div>
                <div>
                  <label className={labelCls}>Issue Date *</label>
                  <DatePicker required value={issuedDate} onChange={setIssuedDate} className={fieldCls} ariaLabel="Issued date" />
                </div>
                <div>
                  <label className={labelCls}>Loan Amount (৳) *</label>
                  <input
                    type="text"
                    inputMode="decimal"
                    required
                    value={amount}
                    onChange={(e) => setAmount(sanitizePositiveAmountInput(e.target.value))}
                    placeholder="0.00"
                    className={`${fieldCls} font-mono tabular-nums`}
                  />
                </div>
                <div>
                  <label className={labelCls}>
                    Suggested Monthly Repayment (৳) <span className="font-normal opacity-70">(optional)</span>
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={installment}
                    onChange={(e) => setInstallment(sanitizePositiveAmountInput(e.target.value))}
                    placeholder="Optional"
                    className={`${fieldCls} font-mono tabular-nums`}
                  />
                </div>
                <div>
                  <label className={labelCls}>Department *</label>
                  <Select required value={issueDepartment} onChange={(e) => setIssueDepartment(e.target.value)} className={fieldCls}>
                    <option value="">Select department</option>
                    {activeDepartments.map((d) => (
                      <option key={d.id} value={d.name}>
                        {d.name}
                      </option>
                    ))}
                  </Select>
                </div>
                <div>
                  <label className={labelCls}>Office / Field (Optional)</label>
                  <ComboInput
                    value={head}
                    onChange={setHead}
                    options={expenseHeadOptions}
                    ariaLabel="Office or Field"
                    placeholder="Defaults to department"
                    className={fieldCls}
                  />
                </div>
                <div>
                  <label className={labelCls}>Funding Source *</label>
                  <Select required value={fundSourceId} onChange={(e) => setFundSourceId(e.target.value)} className={fieldCls}>
                    <option value="">Select fund source</option>
                    {fundSources
                      .filter((source) => source.active)
                      .map((source) => (
                        <option key={source.id} value={source.id}>
                          {source.name}
                        </option>
                      ))}
                  </Select>
                </div>
                <div>
                  <label className={labelCls}>Payment Method *</label>
                  <ComboInput
                    value={method}
                    onChange={setMethod}
                    options={methodOptions}
                    required
                    ariaLabel="Payment Method"
                    placeholder="Cash, bKash, Bank..."
                    className={fieldCls}
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className={labelCls}>Slip / Ref #</label>
                  <input
                    type="text"
                    value={refNo}
                    onChange={(e) => setRefNo(e.target.value)}
                    placeholder="Optional"
                    className={`${fieldCls} font-mono`}
                  />
                </div>
                <div>
                  <label className={labelCls}>Voucher Photo (Optional)</label>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setCameraTarget('issue')}
                      className="h-10 px-3 rounded-xl border border-accent-border dark:border-brand-800/70 bg-accent-soft dark:bg-primary/15 text-xs font-semibold text-primary hover:bg-brand-100 dark:hover:bg-primary/25 inline-flex items-center gap-1 transition-colors"
                    >
                      <Camera className="w-3.5 h-3.5" />
                    </button>
                    <label className="flex-1 h-10 px-3 flex items-center gap-2 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 cursor-pointer text-xs text-slate-600 dark:text-slate-300">
                      <Paperclip className="w-3.5 h-3.5 text-primary shrink-0" />
                      <span className="truncate">{issueReceipt ? issueReceipt.name : 'Attach slip'}</span>
                      <input type="file" accept="image/jpeg,image/png,application/pdf" onChange={handleFilePick('issue')} className="hidden" />
                    </label>
                  </div>
                </div>
              </div>
              <div>
                <label className={labelCls}>Purpose *</label>
                <input
                  type="text"
                  required
                  value={purpose}
                  onChange={(e) => setPurpose(e.target.value)}
                  placeholder="Reason for loan or advance..."
                  className={fieldCls}
                />
              </div>
              <div className="pt-3 flex justify-end gap-2 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setIssueOpen(false)}
                  className="h-10 px-4 rounded-xl text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="h-10 px-5 rounded-xl bg-primary hover:bg-primary-hover text-on-primary text-xs font-bold disabled:opacity-60"
                >
                  {busy ? 'Issuing...' : 'Issue Loan'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {repayTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Loan repayment"
          data-pace-route={`repay-loan/${repayTarget.id}`}
          className="no-print fixed inset-0 z-[75] flex items-center justify-center p-3 sm:p-6 bg-slate-950/60 backdrop-blur-sm"
        >
          <ScrollLock />
          <div className="bg-surface w-full max-w-2xl max-h-[90vh] rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-700 overflow-hidden flex flex-col">
            <div className="px-6 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
              <div>
                <h2 className={`text-base font-bold ${INK}`}>Loan Repayment · {repayTarget.loanNo}</h2>
                <p className={`text-xs ${MUTED}`}>
                  {repayTarget.employeeName} · Remaining {formatBDT(repayTarget.remainingPaisa)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setRepayTarget(null)}
                className="w-8 h-8 rounded-lg grid place-items-center text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleRepay} className="p-6 space-y-4 overflow-y-auto">
              {error && (
                <div className="rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 px-3.5 py-2 text-xs text-rose-700 dark:text-rose-300 font-medium">
                  {error}
                </div>
              )}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className={labelCls}>Return Amount (৳) *</label>
                  <input
                    type="text"
                    inputMode="decimal"
                    required
                    value={repayAmount}
                    onChange={(e) => setRepayAmount(sanitizePositiveAmountInput(e.target.value))}
                    className={`${fieldCls} font-mono tabular-nums`}
                  />
                </div>
                <div>
                  <label className={labelCls}>Date *</label>
                  <DatePicker required value={repayDate} onChange={setRepayDate} className={fieldCls} ariaLabel="Repayment date" />
                </div>
                <div>
                  <label className={labelCls}>Department *</label>
                  <Select required value={repayDepartment} onChange={(e) => setRepayDepartment(e.target.value)} className={fieldCls}>
                    <option value="">Select department</option>
                    {activeDepartments.map((d) => (
                      <option key={d.id} value={d.name}>
                        {d.name}
                      </option>
                    ))}
                  </Select>
                </div>
                <div>
                  <label className={labelCls}>Receiving Channel / Field *</label>
                  <ComboInput
                    value={repayHead}
                    onChange={setRepayHead}
                    options={incomeHeadOptions}
                    required
                    ariaLabel="Receiving Channel"
                    placeholder="Select or type channel"
                    className={fieldCls}
                  />
                </div>
                <div>
                  <label className={labelCls}>Receiving Fund Source *</label>
                  <Select required value={repayFundSourceId} onChange={(e) => setRepayFundSourceId(e.target.value)} className={fieldCls}>
                    <option value="">Select fund source</option>
                    {fundSources
                      .filter((source) => source.active)
                      .map((source) => (
                        <option key={source.id} value={source.id}>
                          {source.name}
                        </option>
                      ))}
                  </Select>
                </div>
                <div>
                  <label className={labelCls}>Method *</label>
                  <ComboInput
                    value={repayMethod}
                    onChange={setRepayMethod}
                    options={methodOptions}
                    required
                    ariaLabel="Repayment Method"
                    placeholder="Cash, bKash, Bank..."
                    className={fieldCls}
                  />
                </div>
                <div>
                  <label className={labelCls}>Ref / Slip #</label>
                  <input type="text" value={repayRef} onChange={(e) => setRepayRef(e.target.value)} className={`${fieldCls} font-mono`} />
                </div>
                <div>
                  <label className={labelCls}>Voucher Photo (Optional)</label>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setCameraTarget('repay')}
                      className="h-10 px-3 rounded-xl border border-accent-border dark:border-brand-800/70 bg-accent-soft dark:bg-primary/15 text-xs font-semibold text-primary hover:bg-brand-100 dark:hover:bg-primary/25 inline-flex items-center gap-1 transition-colors"
                    >
                      <Camera className="w-3.5 h-3.5" />
                    </button>
                    <label className="flex-1 h-10 px-3 flex items-center gap-2 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 cursor-pointer text-xs text-slate-600 dark:text-slate-300">
                      <Paperclip className="w-3.5 h-3.5 text-primary shrink-0" />
                      <span className="truncate">{repayReceipt ? repayReceipt.name : 'Attach receipt'}</span>
                      <input type="file" accept="image/jpeg,image/png,application/pdf" onChange={handleFilePick('repay')} className="hidden" />
                    </label>
                  </div>
                </div>
              </div>
              <div>
                <label className={labelCls}>Note</label>
                <input type="text" value={repayNote} onChange={(e) => setRepayNote(e.target.value)} className={fieldCls} />
              </div>
              <div className="pt-3 flex justify-end gap-2 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setRepayTarget(null)}
                  className="h-10 px-4 rounded-xl text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="h-10 px-5 rounded-xl bg-primary hover:bg-primary-hover text-on-primary text-xs font-bold disabled:opacity-60"
                >
                  {busy ? 'Saving...' : 'Confirm Repayment'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <CameraCaptureModal
        isOpen={cameraTarget !== null}
        onClose={() => setCameraTarget(null)}
        onCapture={(file) => {
          if (cameraTarget === 'issue') setIssueReceipt(file);
          else if (cameraTarget === 'repay') setRepayReceipt(file);
        }}
      />
    </div>
  );
};
