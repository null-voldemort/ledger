import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const TMP_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'pace-entries-test-'));
process.env.PACE_DATA_DIR = TMP_DIR;

const { validateEntryInput, validateEmployeeInput, validateRentItemInput } = await import('../server/validation');
const { categoryGroupOf, isBankChannel } = await import('../src/utils/ledger');
const { db } = await import('../server/db');

test.after(async () => {
  await db.ready();
  const raw = (db as any).sqlite?.raw;
  if (raw) {
    try { raw.exec('PRAGMA wal_checkpoint(TRUNCATE)'); } catch { /* already closed */ }
    try { raw.close(); } catch { /* keep the original result */ }
  }
  fs.rmSync(TMP_DIR, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

test('category and channel rules used by the entry form', () => {
  assert.equal(categoryGroupOf(' salary '), 'salary');
  assert.equal(categoryGroupOf('Salary Advance'), 'salary_advance');
  assert.equal(categoryGroupOf('LOAN'), 'loan_issue');
  assert.equal(categoryGroupOf('Rent'), 'rent');
  assert.equal(categoryGroupOf('Transport'), 'general');
  assert.equal(isBankChannel('Bank'), true);
  assert.equal(isBankChannel('bank transfer'), true);
  assert.equal(isBankChannel('Hard Cash'), false);
  assert.equal(isBankChannel('BRAC-BANK-ATM'), false);
});

test('entry validation follows the step-by-step form', () => {
  const income = { fundSourceId: 'fund-1', kind: 'income', txDate: '2026-12-01', amount: '1000', remarks: 'Top up', channel: 'Hard Cash', incomeCategory: 'Service Revenue', personName: 'Customer One', method: 'Cash' };
  assert.equal(validateEntryInput(income).department, '');
  assert.equal(validateEntryInput(income).fundSourceId, 'fund-1');
  assert.throws(() => validateEntryInput({ ...income, fundSourceId: '' }), /fund source that received/i);
  assert.throws(() => validateEntryInput({ ...income, channel: 'Bank', method: 'ATM' }), /Bank name/i);
  assert.equal(validateEntryInput({ ...income, channel: 'Bank', bankName: 'BRAC', bankBranch: 'Zindabazar', method: 'ATM' }).bankName, 'BRAC');
  assert.throws(() => validateEntryInput({ ...income, channel: 'Bank', bankName: 'BRAC', bankBranch: '' }), /Bank branch/i);
  assert.throws(() => validateEntryInput({ ...income, personName: '' }), /who sent the money/i);
  // a bank name is dropped when the channel is not a bank
  assert.equal(validateEntryInput({ ...income, bankName: 'BRAC' }).bankName, '');
  assert.equal(validateEntryInput({ ...income, method: '' }).method, 'Cash', 'cash receipts do not need a separate banking method');
  assert.throws(() => validateEntryInput({ ...income, channel: 'Mobile Banking', mobileBanking: '' }), /mobile banking service/i);
  assert.equal(validateEntryInput({ ...income, channel: 'Mobile Banking', mobileBanking: 'bKash' }).method, 'bKash');
  assert.equal(validateEntryInput({ ...income, remarks: '' }).remarks, '', 'remarks are optional');
  assert.equal(validateEntryInput({ ...income, remarks: undefined }).remarks, '');
  assert.throws(() => validateEntryInput({ ...income, amount: '0' }), /Amount/i);

  const expense = { fundSourceId: 'fund-1', kind: 'expense', txDate: '2026-12-01', amount: '500', remarks: 'Fuel', department: 'ALHAMRA-OFFICE', category: 'Transport', personName: 'Karim', method: 'Cash' };
  assert.equal(validateEntryInput(expense).categoryGroup, 'general');
  assert.throws(() => validateEntryInput({ ...expense, fundSourceId: '' }), /fund source this was paid from/i);
  assert.throws(() => validateEntryInput({ ...expense, personName: '' }), /employee or type a name/i);
  assert.throws(() => validateEntryInput({ ...expense, department: '' }), /Department/i);
  // payroll-type categories need a real employee, rent needs a rent item
  assert.throws(() => validateEntryInput({ ...expense, category: 'Salary' }), /Select the department and an employee assigned to that department/i);
  assert.throws(() => validateEntryInput({ ...expense, category: 'Rent' }), /Rent list/i);
  assert.equal(validateEntryInput({ ...expense, category: 'Loan', employeeId: 'e1' }).categoryGroup, 'loan_issue');
  assert.equal(validateEntryInput({ ...expense, category: 'Rent', rentItemId: 'r1' }).monthKey, '2026-12');
});

test('entry persistence keeps legacy Finance-linked records compatible while recording senders for Income', async () => {
  const admin = await db.bootstrapFirstAdmin({ username: 'admin', displayName: 'Finance Admin', password: 'SylhetVault#2026' });
  await db.createUser({ username: 'acct', displayName: 'Accountant One', password: 'LedgerPass#2026', role: 'accountant' });
  const accountant = { ...(db.getUserByUsername('acct') as any), role: 'accountant' } as any;
  // Nothing is built in: an admin creates the fund source, and entries must name one.
  assert.equal(db.getFundSources().length, 0, 'no fund sources are seeded');
  const fund = db.createFundSource('Main Fund');
  assert.throws(() => db.recordEntry(validateEntryInput({ kind: 'income', txDate: '2026-12-01', amount: '1', channel: 'Hard Cash', method: 'Cash', personName: 'X' }), admin), /fund source/i);
  const rec = (body: any) => db.recordEntry(validateEntryInput({ fundSourceId: fund.id, ...(body.kind === 'income' ? { incomeCategory: 'Service Revenue', personName: 'Test Sender' } : {}), ...(body.kind === 'expense' ? { method: 'Cash' } : {}), ...body }), admin);

  // --- income: no department; bank name kept with the entry
  const cash = rec({ kind: 'income', txDate: '2026-12-01', amount: '5000', remarks: 'Owner top up', channel: 'Hard Cash', incomeCategory: 'Service Revenue', personName: 'Owner / Managing Director', method: 'Cash' });
  assert.equal(cash.kind, 'income');
  assert.equal(cash.department || '', '');
  assert.equal(cash.head, 'Hard Cash');
  assert.equal(cash.paymentMethod, 'Cash');
  const bank = rec({ kind: 'income', txDate: '2026-12-02', amount: '2500.50', remarks: 'Transfer in', channel: 'Bank', bankName: 'BRAC Bank', bankBranch: 'Zindabazar', incomeCategory: 'Service Revenue', personName: 'ABC Customer', method: 'Bank Transfer' });
  assert.equal(bank.counterparty, 'ABC Customer', 'the actual sender is saved as the counterparty, not the bank');
  assert.equal(bank.amountPaisa, 250_050);
  assert.equal(db.getHeads().some((h) => h.kind === 'income' && h.name === 'Bank'), false, 'entry values do not recreate master-list channels');

  // Entries are recorded against the fund source that was chosen, and no other source is created behind the scenes.
  assert.equal(db.getFundSources().length, 1);
  assert.equal(cash.fundSourceId, fund.id);
  assert.equal(bank.fundSourceId, fund.id);

  // An archived fund source can no longer take new entries.
  const archived = db.createFundSource('Closed Fund');
  db.updateFundSource(archived.id, { active: false });
  assert.throws(() => db.recordEntry(validateEntryInput({ kind: 'income', txDate: '2026-12-01', amount: '1', channel: 'Hard Cash', method: 'Cash', personName: 'X', fundSourceId: archived.id }), admin), /fund source is unavailable/i);

  // --- remarks are optional on every kind of entry
  const noRemark = rec({ kind: 'income', txDate: '2026-12-02', amount: '10', remarks: '', channel: 'Hard Cash', method: 'Cash' });
  assert.equal(noRemark.purpose, '');
  const noRemarkExpense = rec({ kind: 'expense', txDate: '2026-12-02', amount: '10', department: 'ALHAMRA-OFFICE', category: 'Transport', personName: 'Karim' });
  assert.equal(noRemarkExpense.purpose, '');

  // --- no opening balance: a later period does not carry earlier income or expense
  const jan = db.getPeriodSummary('2027-01-01', '2027-01-31', 'Jan');
  assert.equal(jan.openingBalancePaisa, 0);
  assert.equal(jan.closingBalancePaisa, 0);
  assert.equal(jan.totalAvailablePaisa, 0);

  // --- plain expense, custom name
  const fuel = rec({ kind: 'expense', txDate: '2026-12-03', amount: '300', remarks: 'Fuel', department: 'ALHAMRA-OFFICE', category: 'Transport', personName: 'Karim' });
  assert.equal(fuel.categoryGroup, 'general');
  assert.equal(fuel.counterparty, 'Karim');
  assert.equal(fuel.subCategory, 'Transport');
  assert.equal(fuel.department, 'ALHAMRA-OFFICE');

  // --- expense return: linked cash returns are included in the regular income total
  const initialReturnCandidates = db.getExpenseReturnCandidates();
  const fuelCandidate = initialReturnCandidates.find((candidate: any) => candidate.transaction.id === fuel.id);
  assert.equal(fuelCandidate?.remainingPaisa, 30_000);
  const returned = rec({
    kind: 'income', txDate: '2026-12-03', amount: '100', remarks: 'Unused money returned',
    channel: 'Hard Cash', method: 'Cash', categoryGroup: 'expense_return', originalExpenseId: fuel.id,
    personName: 'Karim',
  });
  assert.equal(returned.kind, 'income');
  assert.equal(returned.categoryGroup, 'expense_return');
  assert.equal(returned.relatedTxId, fuel.id);
  assert.equal(returned.referenceNo, fuel.voucherNo);
  rec({ kind: 'income', txDate: '2026-12-03', amount: '50', remarks: 'Regular same-channel receipt', channel: 'Hard Cash', method: 'Cash' });
  assert.equal(db.getExpenseReturnCandidates().find((candidate: any) => candidate.transaction.id === fuel.id)?.remainingPaisa, 20_000);
  assert.throws(() => rec({
    kind: 'income', txDate: '2026-12-03', amount: '250', channel: 'Hard Cash', method: 'Cash',
    categoryGroup: 'expense_return', originalExpenseId: fuel.id, personName: 'Karim',
  }), /remaining unreturned amount/i);
  assert.throws(() => db.softDeleteTransaction(fuel.id, 'Void original expense', admin), /active returns/i);
  const returnSummary = db.getPeriodSummary('2026-12-03', '2026-12-03', 'Return test');
  assert.equal(returnSummary.expenseReturnPaisa, 10_000);
  assert.equal(returnSummary.expenseReturnCount, 1);
  assert.equal(returnSummary.periodIncomePaisa, 15_000, 'linked returns are included in income');
  assert.equal(returnSummary.periodExpensePaisa, 30_000);
  assert.equal(returnSummary.closingBalancePaisa, returnSummary.periodIncomePaisa - 30_000);
  assert.equal(returnSummary.incomeByHead.some((row: any) => row.head === 'Hard Cash' && row.totalPaisa === 15_000 && row.count === 2), true, 'expense returns aggregate into the existing income channel breakdown');
  const returnPage = db.getTransactionsPage({ from: '2026-12-03', to: '2026-12-03', limit: 50 });
  assert.equal(returnPage.incomePaisa, 15_000, 'transaction summaries include returns in income');
  assert.equal(returnPage.netPaisa, -15_000, 'transaction net movement does not add returns twice');
  db.softDeleteTransaction(returned.id, 'Incorrect return record', admin);
  assert.equal(db.getExpenseReturnCandidates().find((candidate: any) => candidate.transaction.id === fuel.id)?.remainingPaisa, 30_000, 'voiding a return restores the available unreturned amount');

  // expenses can never exceed income, so fund the payroll/loan/rent steps below
  rec({ kind: 'income', txDate: '2026-12-04', amount: '1000000', remarks: 'Funding for payroll tests', channel: 'Hard Cash', method: 'Cash' });

  // --- salary
  const emp = db.createEmployee(
    validateEmployeeInput({ name: 'Mahmudul Hasan', role: 'Splicer', department: 'Field', branch: 'EDC-PROJECT', phone: '01711000111', monthlySalary: '20000', joinedDate: '2026-10-01' }),
    admin,
  );
  const salary = rec({ kind: 'expense', txDate: '2026-12-05', amount: '12000', remarks: 'Dec salary part 1', department: 'ALHAMRA-OFFICE', category: 'Salary', employeeId: emp.id });
  assert.equal(salary.categoryGroup, 'salary');
  assert.equal(salary.employeeId, emp.id);
  const pay = db.getSalaryPayments('2026-12').find((p: any) => p.linkedTxId === salary.id);
  assert.ok(pay, 'Salary tab sees the payment');
  assert.equal(pay!.netPaidPaisa, 1_200_000);
  // month can be set separately from the date
  const prev = rec({ kind: 'expense', txDate: '2026-12-06', amount: '1000', remarks: 'Nov balance', department: 'ALHAMRA-OFFICE', category: 'Salary', employeeId: emp.id, monthKey: '2026-11' });
  assert.equal(db.getSalaryPayments('2026-11').some((p: any) => p.linkedTxId === prev.id), true);
  // cannot pay more than the configured salary leaves payable
  assert.throws(() => rec({ kind: 'expense', txDate: '2026-12-07', amount: '9000', remarks: 'Too much', department: 'ALHAMRA-OFFICE', category: 'Salary', employeeId: emp.id }), /exceeds remaining/i);

  // --- advance and loan
  const adv = rec({ kind: 'expense', txDate: '2026-12-08', amount: '1500', remarks: 'Medical', department: 'ALHAMRA-OFFICE', category: 'Salary Advance', employeeId: emp.id });
  assert.equal(adv.categoryGroup, 'salary_advance');
  assert.equal(db.getSalaryAdvances().some((a: any) => a.linkedTxId === adv.id && a.remainingPaisa === 150_000), true);
  const loanTx = rec({ kind: 'expense', txDate: '2026-12-09', amount: '8000', remarks: 'Personal loan', department: 'ALHAMRA-OFFICE', category: 'Loan', employeeId: emp.id });
  assert.equal(loanTx.categoryGroup, 'loan_issue');
  const loan = db.getLoans().find((l: any) => l.linkedTxId === loanTx.id);
  assert.ok(loan);
  assert.equal(loan!.remainingPaisa, 800_000);
  assert.equal(loan!.status, 'active');

  // --- loan repayment from the Daily Ledger income flow updates both cash and the loan register
  const repayment = rec({
    kind: 'income', txDate: '2026-12-10', amount: '2500', remarks: 'Installment returned',
    channel: 'Hard Cash', method: 'Cash', categoryGroup: 'loan_repayment', loanId: loan!.id,
    employeeId: emp.id,
  });
  assert.equal(repayment.kind, 'income');
  assert.equal(repayment.categoryGroup, 'loan_repayment');
  assert.equal(repayment.subCategory, 'Loan Repayment');
  assert.equal(db.getLoans().find((item: any) => item.id === loan!.id)!.remainingPaisa, 550_000);
  assert.ok(db.getLoans().find((item: any) => item.id === loan!.id)!.repayments.some((item: any) => item.linkedTxId === repayment.id));

  // Loan repayment requires a real employee and an explicitly selected outstanding loan.
  assert.throws(() => rec({
    kind: 'income', txDate: '2026-12-10', amount: '100', channel: 'Hard Cash', method: 'Cash',
    categoryGroup: 'loan_repayment', personName: 'Former Staff Member',
  }), /employee/i);
  assert.throws(() => rec({
    kind: 'income', txDate: '2026-12-10', amount: '100', remarks: 'No loan selected',
    method: 'Cash', categoryGroup: 'loan_repayment', employeeId: emp.id, personName: emp.name,
  }), /specific outstanding loan/i);
  assert.equal(db.getLoans().find((item: any) => item.id === loan!.id)!.remainingPaisa, 550_000);

  // When the employee has multiple outstanding loans, the selected loan id controls the repayment.
  const secondLoanTx = rec({ kind: 'expense', txDate: '2026-12-10', amount: '1000', remarks: 'Second personal loan', department: 'ALHAMRA-OFFICE', category: 'Loan', employeeId: emp.id });
  const secondLoan = db.getLoans().find((item: any) => item.linkedTxId === secondLoanTx.id);
  assert.ok(secondLoan);
  const targetedRepayment = rec({
    kind: 'income', txDate: '2026-12-10', amount: '250', remarks: 'Repay second loan',
    method: 'Cash', categoryGroup: 'loan_repayment', employeeId: emp.id, loanId: secondLoan!.id,
  });
  assert.ok(db.getLoans().find((item: any) => item.id === secondLoan!.id)!.repayments.some((item: any) => item.linkedTxId === targetedRepayment.id), 'the repayment is attached to the selected loan');
  assert.equal(db.getLoans().find((item: any) => item.id === secondLoan!.id)!.remainingPaisa, 75_000);
  assert.equal(db.getLoans().find((item: any) => item.id === loan!.id)!.remainingPaisa, 550_000, 'the first loan is not changed');

  // General income is always recorded as 'General Income', whatever the client sends.
  const general = rec({ kind: 'income', txDate: '2026-12-10', amount: '10', channel: 'Hard Cash', method: 'Cash', incomeCategory: 'Anything' });
  assert.equal(general.subCategory, 'General Income');

  // --- rent
  const item = db.createRentItem(validateRentItemInput({ name: 'POP Utility', category: 'regular', monthlyAmount: '6500', department: 'ALHAMRA-OFFICE' }), admin);
  const rentTx = rec({ kind: 'expense', txDate: '2026-12-10', amount: '6500', remarks: 'Dec rent', department: 'ALHAMRA-OFFICE', category: 'Rent', rentItemId: item.id });
  assert.equal(rentTx.categoryGroup, 'rent');
  assert.equal(db.getRentPayments('2026-12').some((p: any) => p.linkedTxId === rentTx.id), true);

  // --- reversing happens from the ledger, by an admin, and takes the related record with it
  assert.throws(() => db.softDeleteTransaction(loanTx.id, 'Wrong loan entry', accountant), /Finance Admin/i);
  assert.equal(db.getLoans().some((l: any) => l.id === loan!.id), true);

  db.softDeleteTransaction(loanTx.id, 'Wrong loan entry', admin);
  assert.equal(db.getLoans().some((l: any) => l.id === loan!.id), false);
  assert.ok(db.getTransactionById(loanTx.id)!.deletedAt);

  db.softDeleteTransaction(rentTx.id, 'Wrong rent entry', admin);
  assert.equal(db.getRentPayments('2026-12').some((p: any) => p.linkedTxId === rentTx.id), false);

  db.softDeleteTransaction(adv.id, 'Wrong advance', admin);
  assert.equal(db.getSalaryAdvances().some((a: any) => a.linkedTxId === adv.id), false);

  db.softDeleteTransaction(salary.id, 'Wrong salary entry', admin);
  assert.equal(db.getSalaryPayments('2026-12').some((p: any) => p.linkedTxId === salary.id), false);
  assert.equal(db.getTransactionById(salary.id)!.deletedAt !== undefined && db.getTransactionById(salary.id)!.deletedAt !== '', true);

  // a plain entry still voids for anyone who can edit
  db.softDeleteTransaction(fuel.id, 'Duplicate entry', accountant);

  // Period locks preserve their legacy audit breakdown while statement totals combine credits as Income.
  const lockExpense = rec({ kind: 'expense', txDate: '2026-12-11', amount: '500', remarks: 'Final cash purchase', department: 'ALHAMRA-OFFICE', category: 'Transport', personName: 'Karim' });
  rec({ kind: 'income', txDate: '2026-12-11', amount: '100', remarks: 'Final unused amount returned', channel: 'Hard Cash', method: 'Cash', categoryGroup: 'expense_return', originalExpenseId: lockExpense.id });
  const lockedPeriod = db.lockPeriod('2026-12', 'Close December with returned funds', admin);
  assert.equal(lockedPeriod.expenseReturnPaisa, 10_000);
  assert.equal(lockedPeriod.incomePaisa, lockedPeriod.closingPaisa + lockedPeriod.expensePaisa - lockedPeriod.expenseReturnPaisa - lockedPeriod.openingPaisa, 'lock audit columns keep ordinary income and returns separate');
  assert.equal(db.getPeriodLocks().find((item: any) => item.periodKey === '2026-12')!.expenseReturnPaisa, 10_000);

  assert.equal(db.verifyAuditChain().ok, true, 'audit chain stays intact through entries, reversals and period lock');
});
