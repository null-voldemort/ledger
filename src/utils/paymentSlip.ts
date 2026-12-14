import type { PaymentSlip } from '../types';
import { formatMonthLabel, formatShortDate } from './ledger';

const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve',
  'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

function below1000(n: number): string {
  const parts: string[] = [];
  if (n >= 100) { parts.push(`${ONES[Math.floor(n / 100)]} Hundred`); n %= 100; }
  if (n >= 20) { parts.push(TENS[Math.floor(n / 10)] + (n % 10 ? `-${ONES[n % 10]}` : '')); }
  else if (n > 0) parts.push(ONES[n]);
  return parts.join(' ');
}

/** 1825000 paisa -> "Taka Eighteen Thousand Two Hundred Fifty Only" (lakh / crore grouping). */
export function takaInWords(paisa: number): string {
  const total = Math.max(0, Math.round(paisa || 0));
  let taka = Math.floor(total / 100);
  const ps = total % 100;
  if (taka === 0 && ps === 0) return 'Taka Zero Only';
  const parts: string[] = [];
  const crore = Math.floor(taka / 10_000_000); taka %= 10_000_000;
  const lakh = Math.floor(taka / 100_000); taka %= 100_000;
  const thousand = Math.floor(taka / 1000); taka %= 1000;
  if (crore) parts.push(`${below1000(crore)} Crore`);
  if (lakh) parts.push(`${below1000(lakh)} Lakh`);
  if (thousand) parts.push(`${below1000(thousand)} Thousand`);
  if (taka) parts.push(below1000(taka));
  let out = parts.length ? `Taka ${parts.join(' ')}` : 'Taka Zero';
  if (ps) out += ` and ${below1000(ps)} Paisa`;
  return `${out} Only`;
}

export function slipMoney(paisa: number, symbol = '৳'): string {
  const n = Math.round(paisa || 0);
  const abs = Math.abs(n);
  const whole = Math.floor(abs / 100).toLocaleString('en-US');
  return `${n < 0 ? '-' : ''}${symbol}${whole}.${String(abs % 100).padStart(2, '0')}`;
}

export interface SlipLine { label: string; paisa: number }

/** Everything the slip shows, derived once so the screen/print sheet and the PDF always agree. */
export function describeSlip(slip: PaymentSlip) {
  const d = slip.data;
  const earnings: SlipLine[] = [{ label: 'Basic salary', paisa: d.baseSalaryPaisa }];
  if (d.bonusPaisa > 0) earnings.push({ label: 'Bonus / allowance', paisa: d.bonusPaisa });
  const deductions: SlipLine[] = [];
  if (d.advanceDeductionPaisa > 0) deductions.push({ label: 'Advance recovered', paisa: d.advanceDeductionPaisa });
  if (d.loanDeductionPaisa > 0) deductions.push({ label: 'Loan installment', paisa: d.loanDeductionPaisa });
  if (d.otherDeductionPaisa > 0) deductions.push({ label: 'Other deductions', paisa: d.otherDeductionPaisa });
  const gross = earnings.reduce((s, l) => s + l.paisa, 0);
  const totalDeductions = deductions.reduce((s, l) => s + l.paisa, 0);
  const partial = d.balanceAfterPaisa > 0;
  const info: [string, string][] = [
    ['Salary month', formatMonthLabel(d.monthKey)],
    ['Payment date', formatShortDate(d.paidDate)],
    ['Payment method', d.paymentMethod || '-'],
    ['Reference', d.referenceNo || '-'],
  ];
  if (d.voucherNo) info.push(['Ledger voucher', d.voucherNo]);
  if (d.fundSourceName) info.push(['Paid from', d.fundSourceName]);
  const person: [string, string][] = [
    ['Employee', d.employee.name],
    ['Employee ID', d.employee.code || '-'],
    ['Designation', d.employee.role || '-'],
    ['Department', d.employee.department || d.department || '-'],
    ['Branch', d.employee.branch || '-'],
  ];
  return {
    earnings,
    deductions,
    gross,
    totalDeductions,
    partial,
    info,
    person,
    words: takaInWords(d.netPaidPaisa),
    statusText: partial ? `PARTIAL PAYMENT · installment ${d.installmentNo}` : d.installmentNo > 1 ? `FINAL PAYMENT · installment ${d.installmentNo}` : 'FULL PAYMENT',
    issued: formatShortDate(slip.createdAt.slice(0, 10)),
    integrity: slip.contentSha.slice(0, 12).toUpperCase(),
    fileName: `Payslip_${slip.slipNo}_${d.employee.name.replace(/[^A-Za-z0-9]+/g, '_').replace(/^_|_$/g, '') || d.employee.code.replace(/[^A-Za-z0-9-]+/g, '') || 'employee'}.pdf`,
  };
}
