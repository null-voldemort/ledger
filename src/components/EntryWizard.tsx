import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDownLeft, ArrowLeft, ArrowRight, ArrowUpRight, Camera, Check, Paperclip, Pencil, X } from 'lucide-react';
import type { DepartmentRecord, Employee, EmployeeLoan, ExpenseReturnCandidate, LedgerHead, LedgerKind, LedgerTransaction, RentItem } from '../types';
import {
  categoryGroupOf,
  dhakaToday,
  isBankChannel,
  isMobileChannel,
  INCOME_TYPES,
} from '../utils/ledger';
import { formatBDT, fromPaisa, sanitizePositiveAmountInput, toPaisa } from '../utils/money';
import { createEntry, loadExpenseReturnCandidates, loadFundSources, loadLoans } from '../utils/cloud';
import type { FundSource } from '../types';
import { CameraCaptureModal } from './CameraCaptureModal';
import { ComboInput } from './ComboInput';
import { ScrollLock } from './ScrollLock';

import { DatePicker, MonthPicker } from './DatePicker';
import { ExpenseEntryFlow } from './ExpenseEntryFlow';
import { ensureRemarksBeforeAmount } from '../utils/entryStepOrder';
type StepId = 'kind' | 'channel' | 'incomeCategory' | 'payer' | 'loan' | 'originalExpense' | 'bank' | 'branch' | 'source' | 'method' | 'dept' | 'category' | 'person' | 'month' | 'payvia' | 'mobile' | 'fund' | 'remarks' | 'amount' | 'review';

interface WizardProps {
  heads: LedgerHead[];
  departments: DepartmentRecord[];
  employees: Employee[];
  rentItems: RentItem[];
  transactions: LedgerTransaction[];
  /** Pre-select the type (and channel / department) and skip those steps. */
  initialKind?: LedgerKind;
  initialHead?: string;
  onSaved: (tx: LedgerTransaction) => void;
  onToast: (msg: string) => void;
  /** Called after a successful save (the modal closes itself here). */
  onDone?: () => void;
  onCancel?: () => void;
  fullViewport?: boolean;
}

const SURFACE = 'bg-surface rounded-2xl border border-slate-200/80 dark:border-slate-700/80 shadow-sm';
const fieldCls =
  'w-full h-10 px-3.5 text-sm text-ink bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl hover:bg-surface dark:hover:bg-slate-900/90 focus:outline-none focus:bg-surface dark:focus:bg-slate-900 focus:border-accent focus:ring-2 focus:ring-accent/20 transition-colors placeholder:text-slate-400 dark:placeholder:text-slate-500';
const primaryBtn =
  'h-10 px-5 rounded-xl bg-primary hover:bg-primary-hover text-on-primary text-xs font-semibold inline-flex items-center gap-1.5 transition-colors disabled:opacity-60';
const secondaryBtn =
  'h-10 px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-surface dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700/60 text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 transition-colors';

const norm = (s: string) => s.trim().toLowerCase();

export const EntryWizard: React.FC<WizardProps> = ({
  heads, departments, employees, rentItems, initialKind, initialHead, onSaved, onToast, onDone, onCancel, fullViewport = false,
}) => {
  const [kind, setKind] = useState<LedgerKind | ''>(initialKind || '');
  const [channel, setChannel] = useState(initialKind === 'income' ? initialHead || '' : '');
  const [incomeCategory, setIncomeCategory] = useState<'' | (typeof INCOME_TYPES)[number]>('');
  const [bankName, setBankName] = useState('');
  const [bankBranch, setBankBranch] = useState('');
  const [method, setMethod] = useState('');
  const [source, setSource] = useState('');
  const [department, setDepartment] = useState(initialKind === 'expense' ? initialHead || '' : '');
  const [category, setCategory] = useState('');
  const [person, setPerson] = useState('');
  const [monthKeyInput, setMonthKeyInput] = useState('');
  const [payVia, setPayVia] = useState<'' | 'cash' | 'bank' | 'mobile'>('');
  const [mobileProvider, setMobileProvider] = useState('');
  const [loans, setLoans] = useState<EmployeeLoan[]>([]);
  const [selectedLoanId, setSelectedLoanId] = useState('');
  const [originalExpense, setOriginalExpense] = useState<ExpenseReturnCandidate | null>(null);
  const [expenseSearch, setExpenseSearch] = useState('');
  const [expenseCandidates, setExpenseCandidates] = useState<ExpenseReturnCandidate[]>([]);
  const [expenseCandidatesLoading, setExpenseCandidatesLoading] = useState(false);
  const [remarks, setRemarks] = useState('');
  const [amount, setAmount] = useState('');
  const [txDate, setTxDate] = useState(dhakaToday);
  const [receipt, setReceipt] = useState<{ name: string; data: string } | undefined>(undefined);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [stepIndex, setStepIndex] = useState(0);
  const [leaving, setLeaving] = useState(false);
  const bodyRef = useRef<HTMLDivElement>(null);

  // Available balance (all income minus all expenses). The server enforces the rule; this only warns early.
  const [availablePaisa, setAvailablePaisa] = useState<number | null>(null);
  const [fundSources, setFundSources] = useState<FundSource[]>([]);
  const [fundSourcesLoaded, setFundSourcesLoaded] = useState(false);
  const [fundSourceId, setFundSourceId] = useState('');
  useEffect(() => {
    void loadFundSources()
      .then((sources) => {
        setFundSources(sources);
        setAvailablePaisa(sources.reduce((sum, src) => sum + (src.balancePaisa || 0), 0));
      })
      .catch(() => setAvailablePaisa(null))
      .finally(() => setFundSourcesLoaded(true));
  }, []);
  useEffect(() => {
    let active = true;
    void loadLoans().then((items) => { if (active) setLoans(items); }).catch(() => {});
    return () => { active = false; };
  }, []);
  useEffect(() => {
    if (incomeCategory !== 'Expense Return') return;
    let active = true;
    const timer = window.setTimeout(() => {
      setExpenseCandidatesLoading(true);
      void loadExpenseReturnCandidates(expenseSearch)
        .then((items) => { if (active) setExpenseCandidates(items); })
        .catch(() => { if (active) setExpenseCandidates([]); })
        .finally(() => { if (active) setExpenseCandidatesLoading(false); });
    }, expenseSearch.trim() ? 220 : 0);
    return () => { active = false; window.clearTimeout(timer); };
  }, [incomeCategory, expenseSearch]);
  const activeFundSources = useMemo(() => fundSources.filter((f) => f.active), [fundSources]);
  const selectedFund = activeFundSources.find((f) => f.id === fundSourceId);
  const activeRentItems = useMemo(() => rentItems.filter((r) => r.active), [rentItems]);

  const group = kind === 'expense' ? categoryGroupOf(category) : 'general';

  // Start at the first step that is not already answered (relevant when the type/channel came pre-selected).
  useEffect(() => {
    if (!initialKind) return;
    if (initialKind === 'income') setStepIndex(1);
    else setStepIndex(initialHead ? 2 : 1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---- suggestions -------------------------------------------------------------------------------------------
  const headNames = (headKind: LedgerHead['kind']) => heads
    .filter((h) => h.kind === headKind && h.active)
    .map((h) => h.name);

  const channelOptions = useMemo(() => headNames('income'), [heads]);
  const incomeMethodOptions = useMemo(() => headNames('income_method'), [heads]);
  const expenseMethodOptions = useMemo(() => headNames('expense_method'), [heads]);
  const bankOptions = useMemo(() => headNames('bank'), [heads]);
  const branchOptions = useMemo(() => headNames('branch'), [heads]);
  const payeeOptions = useMemo(() => headNames('payee'), [heads]);
  const sourceOptions = useMemo(() => headNames('source'), [heads]);
  const mobileOptions = useMemo(() => headNames('mobile_banking'), [heads]);

  const departmentOptions = useMemo(() => departments.filter((d) => d.active && d.division !== 'ict').map((d) => d.name), [departments]);
  const categoryOptions = useMemo(() => {
    // Nothing is built in: every category (including Salary / Loan / Rent) is added by an admin.
    return headNames('category');
  }, [heads]);
  const monthKey = monthKeyInput || txDate.slice(0, 7);

  const employeeLabels = useMemo(() => {
    const selectableEmployees = employees.filter((employee) => employee.active);
    const count = new Map<string, number>();
    selectableEmployees.forEach((employee) => count.set(norm(employee.name), (count.get(norm(employee.name)) || 0) + 1));
    return selectableEmployees.map((employee) => ({
      emp: employee,
      label: (count.get(norm(employee.name)) || 0) > 1 ? `${employee.name} (${employee.code})` : employee.name,
    }));
  }, [employees]);

  const matchedEmployee = useMemo(
    () => employeeLabels.find((item) => norm(item.label) === norm(person) || norm(item.emp.name) === norm(person))?.emp,
    [employeeLabels, person],
  );
  const employeeLoans = useMemo(
    () => matchedEmployee
      ? loans.filter((loan) => loan.employeeId === matchedEmployee.id && loan.status === 'active' && loan.remainingPaisa > 0)
        .sort((a, b) => a.issuedDate.localeCompare(b.issuedDate) || a.createdAt.localeCompare(b.createdAt))
      : [],
    [loans, matchedEmployee],
  );
  const matchedLoan = useMemo(
    () => employeeLoans.find((loan) => loan.id === selectedLoanId),
    [employeeLoans, selectedLoanId],
  );
  const matchedRentItem = useMemo(
    () => activeRentItems.find((item) => norm(item.name) === norm(person)),
    [activeRentItems, person],
  );
  const listed = (options: string[], value: string) => options.find((option) => norm(option) === norm(value));
  const personOptions = useMemo(() => [...employeeLabels.map((item) => item.label), ...payeeOptions], [employeeLabels, payeeOptions]);
  const fromList = (options: string[], value: string, name: string) =>
    listed(options, value) ? '' : options.length ? `Pick a ${name} from the configured list.` : `No ${name} is configured yet. Ask an admin to add one.`;
  const activeMethodOptions = kind === 'income' ? incomeMethodOptions : expenseMethodOptions;
  const loanNeedsFundSelection = Boolean(matchedLoan && fundSourcesLoaded && !activeFundSources.some((f) => f.id === matchedLoan.fundSourceId));

  const steps: StepId[] = useMemo(() => {
    if (kind === 'income') {
      if (incomeCategory === 'Loan Repayment') {
        return ensureRemarksBeforeAmount(['kind', 'incomeCategory', 'payer', 'loan', ...(loanNeedsFundSelection ? ['fund' as StepId] : []), 'amount', 'remarks', 'review'] as StepId[]);
      }
      if (incomeCategory === 'Expense Return') {
        return ensureRemarksBeforeAmount([
          'kind', 'incomeCategory', 'originalExpense', 'amount', 'channel',
          ...(isBankChannel(channel) ? ['bank' as StepId, 'branch' as StepId, 'method' as StepId] : isMobileChannel(channel) ? ['mobile' as StepId] : []),
          'source', 'fund', 'remarks', 'review',
        ] as StepId[]);
      }
      return ensureRemarksBeforeAmount([
        'kind', 'incomeCategory', 'channel',
        ...(isBankChannel(channel) ? ['bank' as StepId, 'branch' as StepId, 'method' as StepId] : isMobileChannel(channel) ? ['mobile' as StepId] : []),
        'source', 'fund', 'amount', 'remarks', 'review',
      ] as StepId[]);
    }
    if (kind === 'expense') return ['kind', 'dept', 'category', 'person', ...(group === 'salary' || group === 'salary_advance' || group === 'rent' ? ['month' as StepId] : []), 'payvia', ...(payVia === 'bank' ? ['bank' as StepId, 'method' as StepId] : payVia === 'mobile' ? ['mobile' as StepId] : []), 'fund', 'remarks', 'amount', 'review'];
    return ['kind'];
  }, [kind, channel, incomeCategory, group, payVia, loanNeedsFundSelection]);

  const step: StepId = steps[Math.min(stepIndex, steps.length - 1)];

  useEffect(() => {
    setError('');
    const el = bodyRef.current?.querySelector<HTMLElement>('input:not([type=hidden]):not([type=file]), textarea');
    const t = window.setTimeout(() => el?.focus({ preventScroll: true }), 30);
    return () => window.clearTimeout(t);
  }, [step]);


  // ---- navigation --------------------------------------------------------------------------------------------
  const resetAll = () => {
    setKind(initialKind || '');
    setChannel(initialKind === 'income' ? initialHead || '' : '');
    setBankName(''); setBankBranch(''); setSource(''); setMethod(''); setIncomeCategory('');
    setSelectedLoanId(''); setOriginalExpense(null); setExpenseSearch(''); setExpenseCandidates([]);
    setDepartment(initialKind === 'expense' ? initialHead || '' : '');
    setCategory(''); setPerson(''); setMonthKeyInput(''); setPayVia(''); setMobileProvider(''); setFundSourceId(''); setRemarks(''); setAmount('');
    setTxDate(dhakaToday()); setReceipt(undefined); setError('');
    setStepIndex(initialKind === 'income' ? 1 : initialKind === 'expense' ? (initialHead ? 2 : 1) : 0);
  };

  const validateStep = (id: StepId): string => {
    switch (id) {
      case 'kind': return kind ? '' : 'Choose Income or Expense.';
      case 'channel': return fromList(channelOptions, channel, 'channel');
      case 'bank': return fromList(bankOptions, bankName, 'bank');
      case 'branch': return fromList(branchOptions, bankBranch, 'branch');
      case 'source': return source.trim() ? '' : kind === 'income' && incomeCategory === 'Expense Return' ? 'Enter who returned the money.' : 'Enter who sent or provided the money.';
      case 'method': return fromList(activeMethodOptions, method, kind === 'income' ? 'income method' : 'expense method');
      case 'incomeCategory': return incomeCategory ? '' : 'Choose an income type.';
      case 'payer':
        if (!matchedEmployee) return 'Pick the employee who is repaying the loan.';
        return employeeLoans.length ? '' : 'This employee has no outstanding loan to repay.';
      case 'loan': return matchedLoan ? '' : 'Select one of this employee’s outstanding loans.';
      case 'originalExpense': return originalExpense ? '' : 'Find and select the original expense being returned.';
      case 'dept': return fromList(departmentOptions, department, 'department');
      case 'category': return fromList(categoryOptions, category, 'category');
      case 'person':
        if (group === 'rent') return matchedRentItem ? '' : 'Pick a rent item from the list.';
        if (group !== 'general') return matchedEmployee ? '' : `Pick an employee from the list. ${category} updates payroll/loan records, so it must be an employee.`;
        return fromList(personOptions, person, 'name');
      case 'payvia': return payVia ? '' : 'Choose Cash, Bank or Mobile Banking.';
      case 'mobile': return fromList(mobileOptions, mobileProvider, 'mobile banking service');
      case 'month': return /^\d{4}-(0[1-9]|1[0-2])$/.test(monthKey) ? '' : 'Choose the month this payment is for.';
      case 'fund':
        if (!activeFundSources.length) return 'No fund source exists yet. Ask an admin to add one under Admin → Channels & Offices → Fund Sources.';
        return selectedFund ? '' : kind === 'income' ? 'Choose the fund source that received this money.' : 'Choose the fund source this was paid from.';
      case 'remarks': return '';
      case 'amount': {
        const p = toPaisa(amount);
        if (!p || p <= 0) return 'Enter an amount greater than ৳0.00. Negative amounts are not allowed.';
        if (kind === 'income' && incomeCategory === 'Expense Return' && originalExpense && p > originalExpense.remainingPaisa) {
          return `The remaining amount available to return is ${formatBDT(originalExpense.remainingPaisa)}.`;
        }
        if (kind === 'income' && incomeCategory === 'Loan Repayment' && matchedLoan && p > matchedLoan.remainingPaisa) {
          return `The selected loan has only ${formatBDT(matchedLoan.remainingPaisa)} remaining.`;
        }
        if (kind === 'expense' && availablePaisa !== null && p > Math.max(0, availablePaisa)) {
          return `Not enough income. Available balance is ${formatBDT(Math.max(0, availablePaisa))}. Record the income first.`;
        }
        return '';
      }
      default: return '';
    }
  };

  const goNext = () => {
    const problem = validateStep(step);
    if (problem) { setError(problem); return; }
    setError('');
    setStepIndex((i) => Math.min(i + 1, steps.length - 1));
  };

  const goBack = () => { setError(''); setStepIndex((i) => Math.max(0, i - 1)); };
  const jumpTo = (id: StepId) => { const i = steps.indexOf(id); if (i >= 0) { setError(''); setStepIndex(i); } };

  const pickKind = (next: LedgerKind) => {
    if (next !== kind) {
      setKind(next);
      setChannel(''); setBankName(''); setBankBranch(''); setSource(''); setMethod(''); setIncomeCategory('');
      setDepartment(''); setCategory(''); setPerson(''); setPayVia(''); setMobileProvider('');
      setSelectedLoanId(''); setOriginalExpense(null); setExpenseSearch('');
    }
    setError('');
    setStepIndex(1);
  };

  const handleFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 10 * 1024 * 1024) { setError('Receipt file must be under 10 MB.'); return; }
    const reader = new FileReader();
    reader.onload = () => { if (typeof reader.result === 'string') setReceipt({ name: file.name, data: reader.result }); };
    reader.readAsDataURL(file);
  };

  const save = async () => {
    for (const id of steps) {
      if (id === 'review') continue;
      const problem = validateStep(id);
      if (problem) { setError(problem); jumpTo(id); return; }
    }
    if (!kind) return;
    setBusy(true);
    setError('');
    try {
      const saved = await createEntry({
        kind,
        txDate,
        amount,
        remarks: remarks.trim(),
        fundSourceId: selectedFund?.id || matchedLoan?.fundSourceId || '',
        ...(kind === 'income'
          ? incomeCategory === 'Loan Repayment'
            ? {
                channel: '',
                incomeCategory,
                method: 'Cash',
                categoryGroup: 'loan_repayment' as const,
                loanId: matchedLoan?.id,
                employeeId: matchedEmployee?.id,
                personName: matchedEmployee?.name || '',
              }
            : incomeCategory === 'Expense Return'
              ? {
                  channel: listed(channelOptions, channel) || '',
                  incomeCategory,
                  bankName: isBankChannel(channel) ? listed(bankOptions, bankName) || '' : '',
                  bankBranch: isBankChannel(channel) ? listed(branchOptions, bankBranch) || '' : '',
                  mobileBanking: isMobileChannel(channel) ? listed(mobileOptions, mobileProvider) || '' : '',
                  method: isBankChannel(channel) ? listed(incomeMethodOptions, method) || '' : isMobileChannel(channel) ? listed(mobileOptions, mobileProvider) || '' : 'Cash',
                  categoryGroup: 'expense_return' as const,
                  originalExpenseId: originalExpense?.transaction.id,
                  personName: source.trim(),
                }
              : {
                  channel: listed(channelOptions, channel) || '',
                  incomeCategory: incomeCategory || 'General Income',
                  bankName: isBankChannel(channel) ? listed(bankOptions, bankName) || '' : '',
                  bankBranch: isBankChannel(channel) ? listed(branchOptions, bankBranch) || '' : '',
                  mobileBanking: isMobileChannel(channel) ? listed(mobileOptions, mobileProvider) || '' : '',
                  method: isBankChannel(channel) ? listed(incomeMethodOptions, method) || '' : isMobileChannel(channel) ? listed(mobileOptions, mobileProvider) || '' : 'Cash',
                  categoryGroup: 'general' as const,
                  personName: source.trim(),
                }
          : {
              department: listed(departmentOptions, department) || '',
              category: listed(categoryOptions, category) || '',
              payVia: payVia || undefined,
              bankName: payVia === 'bank' ? listed(bankOptions, bankName) || '' : '',
              mobileBanking: payVia === 'mobile' ? listed(mobileOptions, mobileProvider) || '' : '',
              method: payVia === 'cash' ? 'Cash' : payVia === 'mobile' ? listed(mobileOptions, mobileProvider) || '' : listed(expenseMethodOptions, method) || '',
              employeeId: matchedEmployee?.id,
              personName: matchedEmployee?.name || matchedRentItem?.name || listed(payeeOptions, person) || '',
              rentItemId: matchedRentItem?.id,
              monthKey: group === 'salary' || group === 'salary_advance' || group === 'rent' ? monthKey : undefined,
            }),
        receipt,
      });
      onToast(`${saved.voucherNo} saved`);
      onSaved(saved);
      setLeaving(true);
      resetAll();
      onDone?.();
    } catch (err: any) {
      setError(err?.message || 'Could not save the entry.');
    } finally {
      setBusy(false);
      setLeaving(false);
    }
  };

  // ---- rendering ---------------------------------------------------------------------------------------------
  const rows: { id: StepId; label: string; value: string }[] = [];
  if (kind) rows.push({ id: 'kind', label: 'Type', value: kind === 'income' ? 'Income (Money In)' : 'Expense (Money Out)' });
  if (kind === 'income') {
    rows.push({ id: 'incomeCategory', label: 'Income type', value: incomeCategory });
    if (incomeCategory === 'Loan Repayment') {
      rows.push({ id: 'payer', label: 'Repaid by', value: matchedEmployee?.name || person });
      rows.push({ id: 'loan', label: 'Loan', value: matchedLoan ? `${matchedLoan.loanNo} · ${formatBDT(matchedLoan.remainingPaisa)} remaining` : '' });
      if (steps.includes('fund')) rows.push({ id: 'fund', label: 'Into fund', value: selectedFund?.name || '' });
      rows.push({ id: 'remarks', label: 'Remarks', value: remarks.trim() || '—' });
      rows.push({ id: 'amount', label: 'Amount', value: toPaisa(amount) ? formatBDT(toPaisa(amount) as number) : amount });
    } else if (incomeCategory === 'Expense Return') {
      rows.push({ id: 'originalExpense', label: 'Original expense', value: originalExpense ? `${originalExpense.transaction.voucherNo} · ${originalExpense.transaction.counterparty}` : '' });
      rows.push({ id: 'remarks', label: 'Remarks', value: remarks.trim() || '—' });
      rows.push({ id: 'amount', label: 'Returned amount', value: toPaisa(amount) ? formatBDT(toPaisa(amount) as number) : amount });
      rows.push({ id: 'channel', label: 'Receiving channel', value: channel });
      if (isBankChannel(channel)) {
        rows.push({ id: 'bank', label: 'Bank', value: bankName });
        rows.push({ id: 'branch', label: 'Branch', value: bankBranch });
        rows.push({ id: 'method', label: 'Method', value: method });
      } else if (isMobileChannel(channel)) rows.push({ id: 'mobile', label: 'Service', value: mobileProvider });
      rows.push({ id: 'source', label: 'Returned by', value: source });
      rows.push({ id: 'fund', label: 'Into fund', value: selectedFund?.name || '' });
    } else {
      rows.push({ id: 'channel', label: 'Channel', value: channel });
      if (isBankChannel(channel)) {
        rows.push({ id: 'bank', label: 'Bank', value: bankName });
        rows.push({ id: 'branch', label: 'Branch', value: bankBranch });
        rows.push({ id: 'method', label: 'Method', value: method });
      } else if (isMobileChannel(channel)) rows.push({ id: 'mobile', label: 'Service', value: mobileProvider });
      rows.push({ id: 'source', label: 'Received from', value: source });
      rows.push({ id: 'fund', label: 'Into fund', value: selectedFund?.name || '' });
      rows.push({ id: 'remarks', label: 'Remarks', value: remarks.trim() || '—' });
      rows.push({ id: 'amount', label: 'Amount', value: toPaisa(amount) ? formatBDT(toPaisa(amount) as number) : amount });
    }
  } else if (kind === 'expense') {
    rows.push({ id: 'dept', label: 'Department', value: department });
    rows.push({ id: 'category', label: 'Category', value: category });
    rows.push({ id: 'person', label: group === 'rent' ? 'Rent item' : 'Paid to', value: matchedEmployee?.name || matchedRentItem?.name || person });
    if (group === 'salary' || group === 'salary_advance' || group === 'rent') rows.push({ id: 'month', label: 'For month', value: monthKey });
    rows.push({ id: 'payvia', label: 'Paid via', value: payVia === 'cash' ? 'Cash' : payVia === 'bank' ? 'Bank' : payVia === 'mobile' ? 'Mobile Banking' : '' });
    if (payVia === 'bank') { rows.push({ id: 'bank', label: 'Bank', value: bankName }); rows.push({ id: 'method', label: 'Method', value: method }); }
    if (payVia === 'mobile') rows.push({ id: 'mobile', label: 'Service', value: mobileProvider });
  }
  if (kind === 'expense') {
    rows.push({ id: 'fund', label: 'From fund', value: selectedFund?.name || '' });
    rows.push({ id: 'remarks', label: 'Remarks', value: remarks.trim() || '—' });
    rows.push({ id: 'amount', label: 'Amount', value: toPaisa(amount) ? formatBDT(toPaisa(amount) as number) : amount });
  }
  const stepNumber = steps.indexOf(step) + 1;
  const answered = rows.filter((r) => { const i = steps.indexOf(r.id); return i >= 0 && i < steps.indexOf(step) && r.value; });

  const title: Record<StepId, string> = {
    kind: 'What are you recording?',
    channel: 'Which channel did the money come through?',
    incomeCategory: 'What type of income is this?',
    payer: 'Which employee is repaying?',
    loan: 'Which loan is being repaid?',
    originalExpense: 'Find the original expense',
    bank: 'Which bank?',
    branch: 'Which branch?',
    source: kind === 'income' && incomeCategory === 'Expense Return' ? 'Who returned this money?' : 'Who sent or provided this money?',
    method: kind === 'income' ? 'How was the money received?' : 'Which method (cheque, ATM, bank transfer...)?',
    dept: 'Which office or project is this for?',
    category: 'What was the expense for?',
    person: group === 'rent' ? 'Which rent item?' : 'Who was it paid to?',
    payvia: 'How was it paid?',
    mobile: 'Which mobile banking service?',
    fund: kind === 'income' ? 'Which fund source received this money?' : 'Which fund source paid for this?',
    month: group === 'rent' ? 'Which month is this rent for?' : 'Which month is this for?',
    remarks: 'Remarks (optional)',
    amount: 'How much?',
    review: 'Please check that everything is correct',
  };

  const hint: Partial<Record<StepId, string>> = {
    channel: 'Choose where the returned or received money was deposited: Bank, Cash, or Mobile Banking.',
    incomeCategory: 'General Income records new funds. Loan Repayment records money returned against an employee loan. Expense Return records unused money returned against an earlier expense.',
    payer: 'Choose the employee who is returning the loan amount. Their outstanding loans will be listed next.',
    loan: 'Choose the exact outstanding loan being repaid. The payment is applied only to that loan.',
    originalExpense: 'Search for the earlier expense. You can record one or more partial returns, up to the original expense amount.',
    source: incomeCategory === 'Expense Return' ? 'Enter the person or organization who brought the unused money back.' : 'Select a saved sender or type the person, customer, or organization that provided the money.',
    method: 'Only the payment methods configured for this type of entry are shown.',
    dept: 'Choose the office, project, or cost center that should own this expense.',
    category: 'Categories are added by an admin. A category named Salary, Salary Advance, Loan or Rent also updates payroll, loan and rent records.',
    payvia: 'Cash, from a bank, or through mobile banking such as bKash, Nagad or Rocket.',
    month: 'The month the salary, advance or rent belongs to. Defaults to the month of the entry date.',
    person: group === 'rent'
      ? 'This is recorded against the rent item and shown on the Rent tab.'
      : 'Select the actual payee, supplier, or vendor.',
    fund: 'Fund sources are the pots of money you track, such as an owner, a company account or a project fund. An admin adds them.',
    remarks: 'Optional. Leave it empty and press Next to skip.',
  };

  const form = (children: React.ReactNode, nextLabel = 'Next') => (
    <form
      onSubmit={(e) => { e.preventDefault(); goNext(); }}
      className="space-y-3"
    >
      {children}
      <div className="flex items-center gap-2 pt-1">
        {stepNumber > 1 && (
          <button type="button" onClick={goBack} className={secondaryBtn}>
            <ArrowLeft className="w-3.5 h-3.5" /> Back
          </button>
        )}
        <button type="submit" className={primaryBtn}>
          {nextLabel} <ArrowRight className="w-3.5 h-3.5" />
        </button>
      </div>
    </form>
  );

  const choiceBtn = (selected: boolean) =>
    `h-13 rounded-xl border text-sm font-bold transition-colors ${
      selected
        ? 'border-accent bg-accent/10 dark:bg-primary/15 text-primary ring-2 ring-accent/20'
        : 'border-slate-200 dark:border-slate-700 bg-slate-50/50 dark:bg-slate-900/60 text-ink hover:border-accent/50 hover:bg-surface dark:hover:bg-slate-800'
    }`;

  const stepBody = (() => {
    switch (step) {
      case 'kind':
        return (
          <div className="grid grid-cols-2 gap-3">
            <button type="button" onClick={() => pickKind('income')} className={`${choiceBtn(kind === 'income')} inline-flex items-center justify-center gap-2`}>
              <ArrowDownLeft className="w-4 h-4 text-accent" /> Income (In)
            </button>
            <button type="button" onClick={() => pickKind('expense')} className={`${choiceBtn(kind === 'expense')} inline-flex items-center justify-center gap-2`}>
              <ArrowUpRight className="w-4 h-4 text-rose-500 dark:text-rose-400" /> Expense (Out)
            </button>
          </div>
        );
      case 'channel':
        return form(<ComboInput strict value={channel} onChange={(value) => { setChannel(value); setBankName(''); setBankBranch(''); setMethod(''); setMobileProvider(''); }} options={channelOptions} ariaLabel="Channel" placeholder="Select a channel" className={fieldCls} />);
      case 'incomeCategory':
        return (
          <div className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {INCOME_TYPES.map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => {
                    if (t !== incomeCategory) {
                      setIncomeCategory(t); setPerson(''); setSource(''); setChannel(''); setBankName(''); setBankBranch('');
                      setMethod(''); setMobileProvider(''); setSelectedLoanId(''); setOriginalExpense(null);
                      setExpenseSearch(''); setAmount(''); setFundSourceId(''); setRemarks('');
                    }
                    setError('');
                    setStepIndex((i) => i + 1);
                  }}
                  className={choiceBtn(incomeCategory === t)}
                >
                  {t}
                </button>
              ))}
            </div>
            <button type="button" onClick={goBack} className={secondaryBtn}>
              <ArrowLeft className="w-3.5 h-3.5" /> Back
            </button>
          </div>
        );
      case 'payer':
        return form(<ComboInput strict value={person} onChange={(value) => { setPerson(value); setSelectedLoanId(''); setFundSourceId(''); }} options={employeeLabels.map((item) => item.label)} ariaLabel="Employee" placeholder="Select an employee" className={fieldCls} />);
      case 'loan':
        return (
          <div className="space-y-3">
            {employeeLoans.length === 0 ? (
              <p className="rounded-xl border border-amber-200 dark:border-amber-800/70 bg-amber-50 dark:bg-amber-950/30 px-3.5 py-3 text-xs text-amber-800 dark:text-amber-200">
                This employee has no outstanding loan. Choose another employee or record a different income type.
              </p>
            ) : (
              <div className="space-y-2">
                {employeeLoans.map((loan) => (
                  <button key={loan.id} type="button" onClick={() => {
                    setSelectedLoanId(loan.id);
                    setFundSourceId(activeFundSources.some((f) => f.id === loan.fundSourceId) ? loan.fundSourceId : '');
                    setError('');
                    setStepIndex((i) => i + 1);
                  }} className={`${choiceBtn(selectedLoanId === loan.id)} w-full h-auto min-h-14 px-3.5 py-2.5 text-left flex items-center justify-between gap-3`}>
                    <span className="min-w-0">
                      <span className="block text-sm font-bold">{loan.loanNo}</span>
                      <span className="block text-[11px] font-medium text-slate-500 dark:text-slate-400">Issued {loan.issuedDate}</span>
                    </span>
                    <span className="shrink-0 text-right">
                      <span className="block text-sm font-extrabold tabular-nums">{formatBDT(loan.remainingPaisa)}</span>
                      <span className="block text-[10px] text-slate-500 dark:text-slate-400">Remaining</span>
                    </span>
                  </button>
                ))}
              </div>
            )}
            <button type="button" onClick={goBack} className={secondaryBtn}><ArrowLeft className="w-3.5 h-3.5" /> Back</button>
          </div>
        );
      case 'originalExpense':
        return (
          <div className="space-y-3">
            <input type="search" value={expenseSearch} onChange={(e) => { setExpenseSearch(e.target.value); setOriginalExpense(null); }} placeholder="Search voucher, payee, category or amount..." aria-label="Search original expense" className={fieldCls} />
            {expenseCandidatesLoading ? (
              <p className="text-xs text-slate-500 dark:text-slate-400">Searching expenses...</p>
            ) : expenseCandidates.length === 0 ? (
              <p className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/50 px-3.5 py-3 text-xs text-slate-500 dark:text-slate-400">No expenses with an unreturned balance were found.</p>
            ) : (
              <div className="max-h-72 overflow-y-auto space-y-2 pr-1">
                {expenseCandidates.map((candidate) => (
                  <button key={candidate.transaction.id} type="button" onClick={() => {
                    setOriginalExpense(candidate);
                    setSource(candidate.transaction.counterparty || '');
                    setFundSourceId(activeFundSources.some((f) => f.id === candidate.transaction.fundSourceId) ? candidate.transaction.fundSourceId : '');
                    setError('');
                    setStepIndex((i) => i + 1);
                  }} className={`${choiceBtn(originalExpense?.transaction.id === candidate.transaction.id)} w-full h-auto min-h-16 px-3.5 py-2.5 text-left`}>
                    <span className="flex items-start justify-between gap-3">
                      <span className="min-w-0">
                        <span className="block text-sm font-bold">{candidate.transaction.voucherNo} · {candidate.transaction.counterparty}</span>
                        <span className="block text-[11px] font-medium text-slate-500 dark:text-slate-400">{candidate.transaction.txDate} · {candidate.transaction.head}</span>
                      </span>
                      <span className="shrink-0 text-right">
                        <span className="block text-sm font-extrabold tabular-nums">{formatBDT(candidate.remainingPaisa)}</span>
                        <span className="block text-[10px] text-slate-500 dark:text-slate-400">Available to return</span>
                      </span>
                    </span>
                    <span className="mt-1 block text-[10px] text-slate-500 dark:text-slate-400">Original {formatBDT(candidate.transaction.amountPaisa)} · Returned {formatBDT(candidate.returnedPaisa)}</span>
                  </button>
                ))}
              </div>
            )}
            <button type="button" onClick={goBack} className={secondaryBtn}><ArrowLeft className="w-3.5 h-3.5" /> Back</button>
          </div>
        );
      case 'bank':
        return form(<ComboInput strict value={bankName} onChange={setBankName} options={bankOptions} ariaLabel="Bank name" placeholder="Select a bank" className={fieldCls} />);
      case 'branch':
        return form(<ComboInput strict value={bankBranch} onChange={setBankBranch} options={branchOptions} ariaLabel="Branch" placeholder="Select a branch" className={fieldCls} />);
      case 'source':
        return form(<ComboInput value={source} onChange={setSource} options={sourceOptions} ariaLabel={incomeCategory === 'Expense Return' ? 'Returned by' : 'Received from'} placeholder={incomeCategory === 'Expense Return' ? 'Who brought the unused money back?' : 'Type or select who sent the money'} className={fieldCls} />);
      case 'method':
        return (
          <div className="space-y-3">
            {activeMethodOptions.length === 0 ? (
              <p className="rounded-xl border border-amber-200 dark:border-amber-800/70 bg-amber-50 dark:bg-amber-950/30 px-3.5 py-3 text-xs text-amber-800 dark:text-amber-200">
                No {kind === 'income' ? 'income' : 'expense'} methods are configured. An admin must add them under Admin → Channels &amp; Offices → {kind === 'income' ? 'Income → Income Method' : 'Expense → Bank Method'}.
              </p>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                {activeMethodOptions.map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => { setMethod(m); setError(''); setStepIndex((i) => i + 1); }}
                    className={choiceBtn(method === m)}
                  >
                    {m}
                  </button>
                ))}
              </div>
            )}
            <button type="button" onClick={goBack} className={secondaryBtn}>
              <ArrowLeft className="w-3.5 h-3.5" /> Back
            </button>
          </div>
        );
      case 'dept':
        return form(<ComboInput strict value={department} onChange={setDepartment} options={departmentOptions} ariaLabel="Department" placeholder="Select a department" className={fieldCls} />);
      case 'category':
        return form(<ComboInput strict value={category} onChange={setCategory} options={categoryOptions} ariaLabel="Category" placeholder="Select a category" className={fieldCls} />);
      case 'person':
        return form(
          group === 'rent' ? (
            <ComboInput strict value={person} onChange={setPerson} options={activeRentItems.map((r) => r.name)} ariaLabel="Rent item" placeholder="Select a rent item" className={fieldCls} />
          ) : (
            <ComboInput strict value={person} onChange={setPerson} options={group === 'general' ? personOptions : employeeLabels.map((item) => item.label)} ariaLabel={group === 'general' ? 'Payee or vendor' : 'Employee'} placeholder={group === 'general' ? 'Select an employee, payee, or vendor' : 'Select an employee'} className={fieldCls} />
          ),
        );
      case 'payvia':
        return (
          <div className="space-y-3">
            <div className="grid grid-cols-3 gap-3">
              {([['cash', 'Cash'], ['bank', 'Bank'], ['mobile', 'Mobile Banking']] as const).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => {
                    if (id !== payVia) { setPayVia(id); setBankName(''); setMethod(''); setMobileProvider(''); }
                    setError('');
                    setStepIndex((i) => i + 1);
                  }}
                  className={choiceBtn(payVia === id)}
                >
                  {label}
                </button>
              ))}
            </div>
            <button type="button" onClick={goBack} className={secondaryBtn}>
              <ArrowLeft className="w-3.5 h-3.5" /> Back
            </button>
          </div>
        );
      case 'mobile':
        return form(<ComboInput strict value={mobileProvider} onChange={setMobileProvider} options={mobileOptions} ariaLabel="Mobile banking service" placeholder="Select bKash, Nagad, Rocket..." className={fieldCls} />);
      case 'fund':
        return (
          <div className="space-y-3">
            {!fundSourcesLoaded ? (
              <p className="text-xs text-slate-500 dark:text-slate-400">Loading fund sources...</p>
            ) : activeFundSources.length === 0 ? (
              <p className="rounded-xl border border-amber-200 dark:border-amber-800/70 bg-amber-50 dark:bg-amber-950/30 px-3.5 py-3 text-xs text-amber-800 dark:text-amber-200">
                No fund sources are configured. An admin must add one under Admin → Channels &amp; Offices → Fund Sources.
              </p>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                {activeFundSources.map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => { setFundSourceId(f.id); setError(''); setStepIndex((i) => i + 1); }}
                    className={choiceBtn(fundSourceId === f.id)}
                  >
                    {f.name}
                  </button>
                ))}
              </div>
            )}
            <button type="button" onClick={goBack} className={secondaryBtn}>
              <ArrowLeft className="w-3.5 h-3.5" /> Back
            </button>
          </div>
        );
      case 'month':
        return form(<MonthPicker value={monthKey} onChange={setMonthKeyInput} ariaLabel="Month" className={fieldCls} />);
      case 'remarks':
        return form(
          <input type="text" value={remarks} onChange={(e) => setRemarks(e.target.value)} maxLength={400} placeholder="Remarks (optional)" aria-label="Remarks" className={fieldCls} />,
        );
      case 'amount':
        return form(
          <div className="space-y-2.5">
            {kind === 'income' && incomeCategory === 'Expense Return' && originalExpense && (
              <div className="rounded-lg border border-teal-200 bg-teal-50 px-3 py-2 text-xs text-teal-800 dark:border-teal-900/70 dark:bg-teal-950/30 dark:text-teal-200">
                <div className="font-bold">Available to return: {formatBDT(originalExpense.remainingPaisa)}</div>
                <div className="mt-0.5 opacity-80">Original expense {formatBDT(originalExpense.transaction.amountPaisa)} · Already returned {formatBDT(originalExpense.returnedPaisa)}</div>
              </div>
            )}
            {kind === 'income' && incomeCategory === 'Loan Repayment' && matchedLoan && (
              <div className="rounded-lg border border-teal-200 bg-teal-50 px-3 py-2 text-xs text-teal-800 dark:border-teal-900/70 dark:bg-teal-950/30 dark:text-teal-200">
                <div className="font-bold">{matchedLoan.loanNo} · Outstanding {formatBDT(matchedLoan.remainingPaisa)}</div>
                <div className="mt-0.5 opacity-80">Enter the amount received. Part payments are fine; it cannot exceed the outstanding balance.</div>
                <div className="mt-2 flex flex-wrap gap-2">
                  <button type="button" onClick={() => setAmount(fromPaisa(matchedLoan.remainingPaisa))} className="rounded-md border border-teal-300 dark:border-teal-800 bg-white/70 dark:bg-slate-900/40 px-2.5 py-1 font-bold">
                    Pay full balance
                  </button>
                  {matchedLoan.monthlyInstallmentPaisa > 0 && (
                    <button type="button" onClick={() => setAmount(fromPaisa(Math.min(matchedLoan.monthlyInstallmentPaisa, matchedLoan.remainingPaisa)))} className="rounded-md border border-teal-300 dark:border-teal-800 bg-white/70 dark:bg-slate-900/40 px-2.5 py-1 font-bold">
                      Monthly installment {formatBDT(Math.min(matchedLoan.monthlyInstallmentPaisa, matchedLoan.remainingPaisa))}
                    </button>
                  )}
                </div>
              </div>
            )}
            <input
              type="text" inputMode="decimal" value={amount} onChange={(e) => setAmount(sanitizePositiveAmountInput(e.target.value))}
              placeholder="0.00" aria-label="Amount in taka"
              className={`${fieldCls} font-mono font-extrabold text-lg tabular-nums`}
            />
          </div>,
          'Review',
        );
      case 'review':
        return (
          <div className="space-y-3">
            <div className="rounded-xl border border-slate-200/80 dark:border-slate-700/80 divide-y divide-slate-100 dark:divide-slate-800 overflow-hidden bg-slate-50/40 dark:bg-slate-900/40">
              {rows.map((r) => (
                <div key={r.id} className="flex items-center gap-3 px-3.5 py-2.5 text-sm">
                  <span className="w-28 shrink-0 text-xs font-semibold text-slate-500 dark:text-slate-400">{r.label}</span>
                  <span className={`flex-1 min-w-0 break-words ${r.id === 'amount' ? 'font-mono font-extrabold tabular-nums' : 'font-semibold'} text-ink`}>{r.value}</span>
                  <button type="button" onClick={() => jumpTo(r.id)} className="shrink-0 text-slate-400 hover:text-primary" aria-label={`Change ${r.label}`}>
                    <Pencil className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
              <div className="flex items-center gap-3 px-3.5 py-2.5 text-sm">
                <span className="w-28 shrink-0 text-xs font-semibold text-slate-500 dark:text-slate-400">Date</span>
                <DatePicker value={txDate} onChange={setTxDate} required className="h-9 px-2.5 text-sm font-semibold tabular-nums text-ink bg-surface dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg focus:outline-none focus:border-accent" ariaLabel="Entry date" />
              </div>
              <div className="flex flex-wrap items-center gap-2 px-3.5 py-2.5 text-sm">
                <span className="w-28 shrink-0 text-xs font-semibold text-slate-500 dark:text-slate-400">Voucher</span>
                <span className="flex-1 min-w-0 truncate text-xs text-slate-500 dark:text-slate-400">{receipt ? receipt.name : 'Optional'}</span>
                <button type="button" onClick={() => setCameraOpen(true)} className="h-8 px-2.5 rounded-lg border border-accent-border dark:border-brand-800/70 bg-accent-soft dark:bg-primary/15 hover:bg-brand-100 dark:hover:bg-accent/25 text-xs font-semibold text-primary inline-flex items-center gap-1.5 transition-colors">
                  <Camera className="w-3.5 h-3.5" /> Photo
                </button>
                <label className="h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-surface dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-xs font-semibold text-ink inline-flex items-center gap-1.5 cursor-pointer">
                  <Paperclip className="w-3.5 h-3.5 text-primary" /> {receipt ? 'Replace' : 'Attach'}
                  <input type="file" accept="image/jpeg,image/png,application/pdf" onChange={handleFile} className="hidden" />
                </label>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button type="button" onClick={goBack} className={secondaryBtn}>
                <ArrowLeft className="w-3.5 h-3.5" /> Back
              </button>
              <button type="button" onClick={save} disabled={busy || leaving} className={primaryBtn}>
                <Check className="w-3.5 h-3.5" /> {busy ? 'Saving...' : 'Yes, save entry'}
              </button>
            </div>
          </div>
        );
    }
  })();

  if (kind === 'expense') {
    return (
      <ExpenseEntryFlow
        heads={heads}
        departments={departments}
        employees={employees}
        rentItems={rentItems}
        initialDepartment={initialHead || ''}
        onSaved={onSaved}
        onToast={onToast}
        onDone={onDone}
        onCancel={onCancel}
        onBackToType={() => { setKind(''); setStepIndex(0); }}
        fullViewport={fullViewport}
      />
    );
  }

  if (fullViewport) {
    return (
      <>
        <div className="flex flex-col h-full w-full bg-canvas">
          <header className="shrink-0 bg-surface border-b border-slate-200 dark:border-slate-800 px-5 sm:px-8 h-16 flex items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <span className="text-sm font-extrabold tracking-tight text-ink">New Entry</span>
              {kind && (
                <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  Step {stepNumber} of {steps.length}
                </span>
              )}
            </div>
            {onCancel && (
              <button
                type="button"
                onClick={onCancel}
                aria-label="Close"
                className="h-9 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-surface dark:hover:bg-slate-700 text-xs font-semibold text-slate-600 dark:text-slate-200 inline-flex items-center gap-1.5 transition-colors"
              >
                <X className="w-4 h-4" />
                <span>Close</span>
              </button>
            )}
          </header>

          {kind && (
            <div className="shrink-0 h-1 bg-slate-200/70 dark:bg-slate-800 overflow-hidden" aria-hidden="true">
              <div className="h-full bg-accent transition-all duration-300" style={{ width: `${(stepNumber / steps.length) * 100}%` }} />
            </div>
          )}

          <div className="flex-1 min-h-0 overflow-y-auto px-4 sm:px-8 py-6 sm:py-12 flex items-start justify-center">
            <div className={`${SURFACE} w-full max-w-2xl p-6 sm:p-8 space-y-5`}>
              {answered.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {answered.map((r) => (
                    <button
                      key={r.id}
                      type="button"
                      onClick={() => jumpTo(r.id)}
                      className="px-2.5 py-1 rounded-lg bg-slate-50 dark:bg-slate-900/60 hover:bg-accent/10 border border-slate-200 dark:border-slate-700 hover:border-accent/50 text-[11px] text-slate-600 dark:text-slate-300 max-w-[220px] truncate transition-colors"
                      title={`Change ${r.label}`}
                    >
                      <span className="text-slate-400 dark:text-slate-500">{r.label}:</span>{' '}
                      <span className="font-semibold text-ink">{r.value}</span>
                    </button>
                  ))}
                </div>
              )}

              <div ref={bodyRef} className="space-y-4">
                <h3 className="text-lg sm:text-xl font-bold text-ink">{title[step]}</h3>
                {hint[step] && <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 -mt-2">{hint[step]}</p>}
                {error && (
                  <div role="alert" className="rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/60 px-3.5 py-2.5 text-xs text-rose-700 dark:text-rose-300 font-medium">
                    {error}
                  </div>
                )}
                {stepBody}
              </div>
            </div>
          </div>
        </div>

        <CameraCaptureModal isOpen={cameraOpen} onClose={() => setCameraOpen(false)} onCapture={(file) => setReceipt(file)} />
      </>
    );
  }

  return (
    <>
      <div className={`${SURFACE} p-6 sm:p-9 space-y-5`}>
        <div className="flex items-center gap-2">
          <span className="text-sm font-bold text-ink">New Entry</span>
          {kind && <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">Step {stepNumber} of {steps.length}</span>}
          {onCancel && (
            <button type="button" onClick={onCancel} aria-label="Close" className="ml-auto grid place-items-center w-8 h-8 rounded-lg text-slate-400 hover:text-ink hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors">
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {kind && (
          <div className="h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden" aria-hidden="true">
            <div className="h-full bg-accent transition-all duration-300" style={{ width: `${(stepNumber / steps.length) * 100}%` }} />
          </div>
        )}

        {answered.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {answered.map((r) => (
              <button
                key={r.id} type="button" onClick={() => jumpTo(r.id)}
                className="px-2.5 py-1 rounded-lg bg-slate-50 dark:bg-slate-900/60 hover:bg-accent/10 border border-slate-200 dark:border-slate-700 hover:border-accent/50 text-[11px] text-slate-600 dark:text-slate-300 max-w-[220px] truncate transition-colors"
                title={`Change ${r.label}`}
              >
                <span className="text-slate-400 dark:text-slate-500">{r.label}:</span> <span className="font-semibold text-ink">{r.value}</span>
              </button>
            ))}
          </div>
        )}

        <div ref={bodyRef} className="space-y-3">
          <h3 className="text-lg sm:text-xl font-bold text-ink">{title[step]}</h3>
          {hint[step] && <p className="text-xs text-slate-500 dark:text-slate-400 -mt-1.5">{hint[step]}</p>}
          {error && (
            <div role="alert" className="rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/60 px-3.5 py-2.5 text-xs text-rose-700 dark:text-rose-300 font-medium">{error}</div>
          )}
          {stepBody}
        </div>
      </div>

      <CameraCaptureModal isOpen={cameraOpen} onClose={() => setCameraOpen(false)} onCapture={(file) => setReceipt(file)} />
    </>
  );
};

/** The same wizard in a dialog, for the Daily Ledger and Sheet "add" actions. */
export const EntryWizardModal: React.FC<WizardProps & { isOpen: boolean }> = ({
  isOpen,
  onCancel,
  onDone,
  fullViewport = false,
  ...rest
}) => {
  useEffect(() => {
    if (!isOpen || !onCancel) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && document.querySelectorAll('[role="dialog"][aria-modal="true"]').length <= 1) {
        onCancel();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onCancel]);

  if (!isOpen) return null;

  if (fullViewport) {
    return (
      <div
        role="dialog"
        aria-modal="true"
        aria-label="New entry"
        data-pace-route="new-entry"
        className="no-print fixed inset-0 z-[75] w-full h-full overflow-hidden bg-canvas"
      >
        <ScrollLock />
        <EntryWizard {...rest} fullViewport onCancel={onCancel} onDone={onDone ?? onCancel} />
      </div>
    );
  }

  return (
    <div className="no-print fixed inset-0 z-[75] flex items-center justify-center p-3 sm:p-6 bg-slate-950/60 backdrop-blur-sm">
      <ScrollLock />
      <div role="dialog" aria-modal="true" aria-label="New entry" data-pace-route="new-entry" className="w-full max-w-4xl max-h-[94vh] overflow-y-auto rounded-2xl">
        <EntryWizard {...rest} onCancel={onCancel} onDone={onDone ?? onCancel} />
      </div>
    </div>
  );
};
