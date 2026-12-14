import React, { useEffect, useState } from 'react';
import { fetchPayrollSummary, type PayrollSummary } from '../utils/cloud';
import { formatBDT } from '../utils/money';

interface Props {
  employeeId: string;
  monthKey: string;
  mode: 'salary' | 'loan';
  onUseAmount?: (paisa: number) => void;
}

const Row: React.FC<{ label: string; value: string; strong?: boolean; tone?: 'warn' | 'good' }> = ({ label, value, strong, tone }) => (
  <div className="flex items-baseline justify-between gap-3 py-1">
    <span className="text-xs text-slate-500 dark:text-slate-400">{label}</span>
    <span className={`font-mono text-xs ${strong ? 'font-extrabold text-sm' : 'font-semibold'} ${tone === 'warn' ? 'text-amber-600 dark:text-amber-400' : tone === 'good' ? 'text-primary' : 'text-ink'}`}>{value}</span>
  </div>
);

export const EmployeePayrollCard: React.FC<Props> = ({ employeeId, monthKey, mode, onUseAmount }) => {
  const [summary, setSummary] = useState<PayrollSummary | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let alive = true;
    setSummary(null); setError('');
    fetchPayrollSummary(employeeId, monthKey).then((data) => { if (alive) setSummary(data); }).catch((e) => { if (alive) setError((e as Error)?.message || 'Could not load the details.'); });
    return () => { alive = false; };
  }, [employeeId, monthKey]);

  const box = 'rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/50 dark:bg-slate-900/40 px-3.5 py-2.5 divide-y divide-slate-100 dark:divide-slate-800';
  if (error) return <p className="text-xs text-amber-600">{error}</p>;
  if (!summary) return <div className={box}><p className="text-xs text-slate-500 py-1">Loading employee details...</p></div>;

  const loansBlock = (
    <div className="pt-1.5">
      <Row label="Active loans" value={summary.loans.length ? `${summary.loans.length} · ${formatBDT(summary.loanRemainingPaisa)} owed` : 'None'} tone={summary.loans.length ? 'warn' : undefined} />
      {summary.loans.map((loan) => (
        <Row key={loan.loanNo} label={`${loan.loanNo}${loan.monthlyInstallmentPaisa ? ` · installment ${formatBDT(loan.monthlyInstallmentPaisa)}` : ''}`} value={formatBDT(loan.remainingPaisa)} />
      ))}
      {mode === 'loan' && <Row label="Loan limit" value={summary.loanLimitPaisa > 0 ? formatBDT(summary.loanLimitPaisa) : 'No limit'} />}
      {mode === 'loan' && summary.loanAvailablePaisa !== null && <Row label="Can still borrow" value={formatBDT(summary.loanAvailablePaisa)} strong tone="good" />}
    </div>
  );

  if (mode === 'loan') return <div className={box}><Row label={summary.employeeName} value="Loan position" />{loansBlock}</div>;

  return (
    <div className={box}>
      <div className="pb-1.5">
        <Row label={`${summary.employeeName} · monthly salary`} value={summary.monthlySalaryPaisa > 0 ? formatBDT(summary.monthlySalaryPaisa) : 'Not set'} tone={summary.monthlySalaryPaisa > 0 ? undefined : 'warn'} />
        {summary.bonusPaisa > 0 && <Row label="Bonus paid so far" value={`+ ${formatBDT(summary.bonusPaisa)}`} />}
        {summary.advancesPaisa > 0 && <Row label={`Advances taken in ${summary.monthKey} (deducted)`} value={`− ${formatBDT(summary.advancesPaisa)}`} tone="warn" />}
        {summary.otherDeductionPaisa > 0 && <Row label="Other deductions" value={`− ${formatBDT(summary.otherDeductionPaisa)}`} />}
        {summary.paidPaisa > 0 && <Row label={`Already paid for ${summary.monthKey}`} value={`− ${formatBDT(summary.paidPaisa)}`} />}
        <Row label="Payable now" value={formatBDT(summary.remainingPaisa)} strong tone={summary.remainingPaisa > 0 ? 'good' : 'warn'} />
        {summary.monthlySalaryPaisa > 0 && summary.remainingPaisa === 0 && <p className="text-[11px] text-amber-600 dark:text-amber-400">This month's salary is already fully settled.</p>}
        {onUseAmount && summary.remainingPaisa > 0 && (
          <button type="button" onClick={() => onUseAmount(summary.remainingPaisa)} className="mt-1 h-8 px-3 rounded-lg border border-accent-border bg-accent-soft text-xs font-semibold text-primary">Pay full {formatBDT(summary.remainingPaisa)}</button>
        )}
      </div>
      {loansBlock}
    </div>
  );
};
