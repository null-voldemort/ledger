import React, { useMemo, useState } from 'react';
import { X, Check, Wallet } from 'lucide-react';
import type { DepartmentRecord, Employee, EmployeeLoan, FundSource, LedgerHead, LedgerKind } from '../types';
import { PAYMENT_METHODS, dhakaMonth, dhakaToday } from '../utils/ledger';
import { formatBDT, sanitizePositiveAmountInput, toPaisa } from '../utils/money';
import { createTransaction, createSalaryAdvance, issueLoan, repayLoan } from '../utils/cloud';

import { DatePicker, MonthPicker } from './DatePicker';
import { Select } from './Select';
export type FinancialEntryType = '' | 'income' | 'expense' | 'salary_advance' | 'employee_loan' | 'loan_repayment';

interface Props {
  isOpen: boolean;
  initialType?: FinancialEntryType;
  onClose: () => void;
  heads: LedgerHead[];
  departments: DepartmentRecord[];
  employees: Employee[];
  loans: EmployeeLoan[];
  fundSources: FundSource[];
  onSaved: () => void;
  onToast: (message: string) => void;
}

const fieldClass =
  'h-10 w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 text-sm text-ink outline-none focus:border-accent focus:bg-surface dark:focus:bg-slate-900 focus:ring-2 focus:ring-accent/20 placeholder:text-slate-400 dark:placeholder:text-slate-500';
const labelClass = 'mb-1.5 block text-xs font-semibold text-slate-600 dark:text-slate-300';

export const FinancialEntryModal: React.FC<Props> = ({
  isOpen,
  initialType = '',
  onClose,
  heads,
  departments,
  employees,
  loans,
  fundSources,
  onSaved,
  onToast,
}) => {
  const [type, setType] = useState<FinancialEntryType>(initialType);
  const [date, setDate] = useState(dhakaToday());
  const [monthKey, setMonthKey] = useState(dhakaMonth());
  const [amount, setAmount] = useState('');
  const [department, setDepartment] = useState('');
  const [fundSourceId, setFundSourceId] = useState('');
  const [employeeId, setEmployeeId] = useState('');
  const [loanId, setLoanId] = useState('');
  const [head, setHead] = useState('');
  const [category, setCategory] = useState('');
  const [method, setMethod] = useState('');
  const [counterparty, setCounterparty] = useState('');
  const [purpose, setPurpose] = useState('');
  const [referenceNo, setReferenceNo] = useState('');
  const [installment, setInstallment] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const activeSources = useMemo(() => fundSources.filter((source) => source.active), [fundSources]);
  const activeDepartments = useMemo(() => departments.filter((d) => d.active && d.division !== 'ict'), [departments]);
  const activeEmployees = useMemo(() => employees.filter((employee) => employee.active), [employees]);
  const headOptions = useMemo(() => {
    const kind: LedgerKind = type === 'income' || type === 'loan_repayment' ? 'income' : 'expense';
    return heads.filter((item) => item.kind === kind && item.active);
  }, [heads, type]);

  React.useEffect(() => {
    if (!isOpen) return;
    setType(initialType);
    setDate(dhakaToday());
    setMonthKey(dhakaMonth());
    setAmount('');
    setDepartment('');
    setFundSourceId('');
    setEmployeeId('');
    setLoanId('');
    setHead('');
    setCategory('');
    setMethod('');
    setCounterparty('');
    setPurpose('');
    setReferenceNo('');
    setInstallment('');
    setError('');
  }, [isOpen, initialType]);

  if (!isOpen) return null;

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    setError('');
    const amountPaisa = toPaisa(amount);
    if (!type) return setError('Select a transaction type.');
    if (!amountPaisa || amountPaisa <= 0) return setError('Enter a valid amount greater than ৳0.00.');
    if (!department.trim()) return setError('Select a department.');
    if (!fundSourceId) return setError('Select the funding source.');
    if (!method) return setError('Select a payment method.');
    setBusy(true);
    try {
      if (type === 'income' || type === 'expense') {
        if (!head || !category || !counterparty.trim() || purpose.trim().length < 2) throw new Error('Complete the category, party, and description fields.');
        await createTransaction({
          kind: type,
          txDate: date,
          amount,
          department: department.trim(),
          head,
          subCategory: category,
          paymentMethod: method,
          referenceNo,
          counterparty: counterparty.trim(),
          purpose: purpose.trim(),
          employeeId: employeeId || undefined,
          employeeName: employees.find((employee) => employee.id === employeeId)?.name,
          categoryGroup: 'general',
          fundSourceId,
        });
      } else if (type === 'salary_advance') {
        if (!employeeId || purpose.trim().length < 3) throw new Error('Select an employee and enter the reason for the advance.');
        await createSalaryAdvance({
          employeeId,
          monthKey: monthKey || date.slice(0, 7),
          issuedDate: date,
          amount,
          department: department.trim(),
          fundSourceId,
          paymentMethod: method,
          purpose: purpose.trim(),
        });
      } else if (type === 'employee_loan') {
        if (!employeeId || !head || purpose.trim().length < 3) throw new Error('Select an employee, expense head, and loan purpose.');
        if (installment.trim()) {
          const instP = toPaisa(installment);
          if (instP === null || instP < 0) throw new Error('Monthly installment cannot be negative.');
        }
        const emp = employees.find((item) => item.id === employeeId);
        if (emp && emp.loanLimitPaisa > 0) {
          const activeLoanPaisa = loans
            .filter((l) => l.employeeId === emp.id && l.status === 'active')
            .reduce((sum, l) => sum + l.remainingPaisa, 0);
          if (activeLoanPaisa + amountPaisa > emp.loanLimitPaisa) {
            const avail = Math.max(0, emp.loanLimitPaisa - activeLoanPaisa);
            throw new Error(
              `${emp.name}'s loan limit is ${formatBDT(emp.loanLimitPaisa)} (active loans: ${formatBDT(activeLoanPaisa)}, available: ${formatBDT(avail)}).`,
            );
          }
        }
        await issueLoan({
          employeeId,
          issuedDate: date,
          amount,
          monthlyInstallment: installment,
          paymentMethod: method,
          referenceNo,
          department: department.trim(),
          head,
          fundSourceId,
          purpose: purpose.trim(),
        });
      } else if (type === 'loan_repayment') {
        if (!loanId || !head) throw new Error('Select a loan and an income category.');
        await repayLoan(loanId, {
          paidDate: date,
          amount,
          paymentMethod: method,
          referenceNo,
          department: department.trim(),
          head,
          fundSourceId,
          note: purpose.trim(),
        });
      }
      onSaved();
      onClose();
      onToast('Transaction recorded in the Daily Ledger.');
    } catch (saveError: any) {
      setError(saveError?.message || 'Could not save this transaction.');
    } finally {
      setBusy(false);
    }
  };

  const isIncome = type === 'income' || type === 'loan_repayment';
  const needsEmployee = type === 'salary_advance' || type === 'employee_loan';
  const needsHead = type === 'income' || type === 'expense' || type === 'employee_loan' || type === 'loan_repayment';

  return (
    <div role="dialog" aria-modal="true" aria-label="New financial transaction" className="fixed inset-0 z-[90] flex items-end justify-center bg-slate-950/60 p-0 backdrop-blur-sm sm:items-center sm:p-4" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onClose(); }}>
      <form onSubmit={save} className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-t-2xl bg-surface border border-slate-200/80 dark:border-slate-700/80 shadow-xl sm:rounded-2xl">
        <div className="flex items-center gap-3 border-b border-slate-100 dark:border-slate-800 px-5 py-4">
          <span className="grid h-10 w-10 place-items-center rounded-xl bg-primary/10 dark:bg-primary/15 text-primary">
            <Wallet className="h-5 w-5" />
          </span>
          <div className="min-w-0">
            <h2 className="text-base font-bold text-ink">New Financial Transaction</h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">Record incoming or outgoing funds and link the department, employee, or loan.</p>
          </div>
          <button type="button" onClick={onClose} disabled={busy} className="ml-auto grid h-9 w-9 place-items-center rounded-lg text-slate-400 hover:text-ink hover:bg-slate-100 dark:hover:bg-slate-800" aria-label="Close">
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          {error && <div role="alert" className="rounded-xl border border-rose-200 dark:border-rose-800/60 bg-rose-50 dark:bg-rose-950/40 px-3 py-2.5 text-xs font-medium text-rose-700 dark:text-rose-300">{error}</div>}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label><span className={labelClass}>Transaction type *</span><Select required value={type} onChange={(event) => { setType(event.target.value as FinancialEntryType); setAmount(''); setDepartment(''); setFundSourceId(''); setEmployeeId(''); setLoanId(''); setHead(''); setCategory(''); setMethod(''); setCounterparty(''); setPurpose(''); setReferenceNo(''); setInstallment(''); }} className={fieldClass}><option value="">Select type</option><option value="income">Income</option><option value="expense">Expense</option><option value="salary_advance">Salary advance</option><option value="employee_loan">Employee loan</option><option value="loan_repayment">Loan repayment</option></Select></label>
            <label><span className={labelClass}>Date *</span><DatePicker required value={date} onChange={setDate} className={fieldClass} ariaLabel="Date" /></label>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <label><span className={labelClass}>Amount (BDT) *</span><input required inputMode="decimal" value={amount} onChange={(event) => setAmount(sanitizePositiveAmountInput(event.target.value))} placeholder="Enter amount" className={`${fieldClass} font-mono font-bold tabular-nums`} /></label>
            <label><span className={labelClass}>Department *</span><Select required value={department} onChange={(event) => setDepartment(event.target.value)} className={fieldClass}><option value="">Select department</option>{activeDepartments.map((d) => <option key={d.id} value={d.name}>{d.name}</option>)}</Select></label>
            <label><span className={labelClass}>Funding source *</span><Select required value={fundSourceId} onChange={(event) => setFundSourceId(event.target.value)} className={fieldClass}><option value="">Select fund source</option>{activeSources.map((source) => <option key={source.id} value={source.id}>{source.name} · Available {formatBDT(source.balancePaisa)}</option>)}</Select></label>
          </div>
          {needsEmployee && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="block"><span className={labelClass}>Employee *</span><Select required value={employeeId} onChange={(event) => setEmployeeId(event.target.value)} className={fieldClass}><option value="">Select employee</option>{activeEmployees.map((employee) => <option key={employee.id} value={employee.id}>{employee.name} ({employee.code})</option>)}</Select></label>
              {type === 'salary_advance' && (
                <label className="block"><span className={labelClass}>Payroll Month *</span><MonthPicker required value={monthKey} onChange={setMonthKey} className={fieldClass} ariaLabel="Payroll month" /></label>
              )}
            </div>
          )}
          {type === 'employee_loan' && employeeId && (() => {
            const emp = employees.find((e) => e.id === employeeId);
            if (!emp || emp.loanLimitPaisa <= 0) return null;
            const activePaisa = loans
              .filter((l) => l.employeeId === emp.id && l.status === 'active')
              .reduce((sum, l) => sum + l.remainingPaisa, 0);
            const availPaisa = Math.max(0, emp.loanLimitPaisa - activePaisa);
            return (
              <div className={`rounded-xl border px-3.5 py-2 text-xs flex flex-wrap items-center justify-between gap-2 ${
                availPaisa <= 0
                  ? 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800/60 text-rose-700 dark:text-rose-300'
                  : 'bg-accent-soft dark:bg-primary/10 border-accent-border dark:border-brand-800/70 text-primary'
              }`}>
                <span className="font-semibold">
                  Loan Limit: <span className="font-mono font-bold tabular-nums">{formatBDT(emp.loanLimitPaisa)}</span>
                </span>
                <span className="font-mono tabular-nums">
                  Active: <strong>{formatBDT(activePaisa)}</strong> · Available: <strong>{formatBDT(availPaisa)}</strong>
                </span>
              </div>
            );
          })()}
          {type === 'loan_repayment' && <label className="block"><span className={labelClass}>Employee loan *</span><Select required value={loanId} onChange={(event) => setLoanId(event.target.value)} className={fieldClass}><option value="">Select outstanding loan</option>{loans.filter((loan) => loan.status === 'active' && loan.remainingPaisa > 0).map((loan) => <option key={loan.id} value={loan.id}>{loan.loanNo} · {loan.employeeName} · Due {formatBDT(loan.remainingPaisa)}</option>)}</Select></label>}
          {needsHead && <div className="grid grid-cols-1 gap-3 sm:grid-cols-2"><label><span className={labelClass}>{isIncome ? 'Income category *' : 'Expense head *'}</span><Select required value={head} onChange={(event) => setHead(event.target.value)} className={fieldClass}><option value="">Select category</option>{headOptions.map((item) => <option key={item.id} value={item.name}>{item.name}</option>)}</Select></label>{(type === 'income' || type === 'expense') && <label><span className={labelClass}>Transaction category *</span><input required value={category} onChange={(event) => setCategory(event.target.value)} placeholder="Enter transaction category" className={fieldClass} /></label>}</div>}
          {type === 'employee_loan' && <label className="block"><span className={labelClass}>Monthly salary installment note (optional)</span><input inputMode="decimal" value={installment} onChange={(event) => setInstallment(sanitizePositiveAmountInput(event.target.value))} placeholder="Reference installment amount" className={fieldClass} /></label>}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label><span className={labelClass}>Payment method *</span><Select required value={method} onChange={(event) => setMethod(event.target.value)} className={fieldClass}><option value="">Select payment method</option>{PAYMENT_METHODS.map((item) => <option key={item} value={item}>{item}</option>)}</Select></label>
            <label><span className={labelClass}>Reference number</span><input value={referenceNo} onChange={(event) => setReferenceNo(event.target.value)} placeholder="Optional reference" className={fieldClass} /></label>
          </div>
          {(type === 'income' || type === 'expense') && <div className="grid grid-cols-1 gap-3 sm:grid-cols-2"><label><span className={labelClass}>Employee (optional)</span><Select value={employeeId} onChange={(event) => setEmployeeId(event.target.value)} className={fieldClass}><option value="">No employee linked</option>{activeEmployees.map((employee) => <option key={employee.id} value={employee.id}>{employee.name} ({employee.code})</option>)}</Select></label><label><span className={labelClass}>{isIncome ? 'Received from *' : 'Paid to / vendor *'}</span><input required value={counterparty} onChange={(event) => setCounterparty(event.target.value)} placeholder="Enter person or organization" className={fieldClass} /></label></div>}
          <label className="block"><span className={labelClass}>{type === 'salary_advance' ? 'Reason for advance *' : type === 'employee_loan' ? 'Loan purpose *' : type === 'loan_repayment' ? 'Repayment description' : 'Description *'}</span><textarea required={type !== 'loan_repayment'} value={purpose} onChange={(event) => setPurpose(event.target.value)} rows={3} placeholder="Describe this transaction" className={`${fieldClass} h-auto min-h-20 py-2.5`} /></label>
        </div>
        <div className="flex items-center justify-between gap-3 border-t border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 px-5 py-4">
          <div className="min-w-0 text-[11px] text-slate-500 dark:text-slate-400">The selected fund will be updated when this record is saved.</div>
          <div className="flex shrink-0 gap-2">
            <button type="button" onClick={onClose} disabled={busy} className="h-10 rounded-xl border border-slate-200 dark:border-slate-700 bg-surface dark:bg-slate-800 px-4 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700">Cancel</button>
            <button type="submit" disabled={busy || !activeSources.length} className="inline-flex h-10 items-center gap-2 rounded-xl bg-primary hover:bg-primary-hover dark:bg-primary dark:hover:bg-primary-hover px-4 text-xs font-semibold text-white dark:text-slate-950 disabled:opacity-50"><Check className="h-4 w-4" /> {busy ? 'Saving...' : 'Save transaction'}</button>
          </div>
        </div>
      </form>
    </div>
  );
};
