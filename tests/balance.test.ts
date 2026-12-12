import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const TMP_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'pace-balance-test-'));
process.env.PACE_DATA_DIR = TMP_DIR;

const { validateEntryInput, validateTransactionInput, validateSalaryAdvanceInput, validateLoanIssueInput,
  validateLoanRepayInput, validateRentPaymentInput, validateEmployeeInput, validateRentItemInput,
  validateSalaryPayInput } = await import('../server/validation');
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

const NEGATIVES = ['-1', '-0.01', '-500', -5, '৳-10', '--5'];

test('negative amounts are rejected by every validator', () => {
  for (const n of NEGATIVES) {
    assert.throws(() => validateEntryInput({ kind: 'income', txDate: '2026-12-01', amount: n, channel: 'Hard Cash', method: 'Cash' }), /Amount/i);
    assert.throws(() => validateEntryInput({ kind: 'expense', txDate: '2026-12-01', amount: n, department: 'D', category: 'Transport', personName: 'X' }), /Amount/i);
    assert.throws(() => validateTransactionInput({ kind: 'expense', txDate: '2026-12-01', amount: n, department: 'D', subCategory: 'S', paymentMethod: 'Cash', counterparty: 'X', fundSourceId: 'f' }, false), /Amount/i);
    assert.throws(() => validateSalaryAdvanceInput({ employeeId: 'e', issuedDate: '2026-12-01', amount: n, department: 'D', fundSourceId: 'f', paymentMethod: 'Cash', purpose: 'abc' }), /greater than/i);
    assert.throws(() => validateLoanIssueInput({ employeeId: 'e', issuedDate: '2026-12-01', amount: n, paymentMethod: 'Cash', department: 'D', purpose: 'abc', fundSourceId: 'f' }), /greater than/i);
    assert.throws(() => validateLoanRepayInput({ paidDate: '2026-12-01', amount: n, paymentMethod: 'Cash', department: 'D', fundSourceId: 'f' }), /greater than/i);
    assert.throws(() => validateRentPaymentInput({ rentItemId: 'r', monthKey: '2026-12', paidDate: '2026-12-01', amount: n, department: 'D', fundSourceId: 'f', paymentMethod: 'Cash' }), /greater than/i);
    assert.throws(() => validateEmployeeInput({ name: 'Abc', role: 'r', monthlySalary: n }), /Monthly salary must be/i);
    assert.throws(() => validateLoanIssueInput({ employeeId: 'e', issuedDate: '2026-12-01', amount: '100', monthlyInstallment: n, paymentMethod: 'Cash', department: 'D', purpose: 'abc', fundSourceId: 'f' }), /installment/i);
    assert.throws(() => validateRentItemInput({ name: 'Abc', department: 'D', monthlyAmount: n }), /Monthly rent amount must be/i);
    assert.throws(() => validateSalaryPayInput({ employeeId: 'e', monthKey: '2026-12', paidDate: '2026-12-01', bonus: n, paymentMethod: 'Cash', department: 'D', fundSourceId: 'f' }), /valid amount/i);
    assert.throws(() => validateSalaryPayInput({ employeeId: 'e', monthKey: '2026-12', paidDate: '2026-12-01', payAmount: n, paymentMethod: 'Cash', department: 'D', fundSourceId: 'f' }), /Invalid/i);
  }
  // integer paisa fields too
  assert.throws(() => validateEntryInput({ kind: 'income', txDate: '2026-12-01', amountPaisa: -100, channel: 'Hard Cash', method: 'Cash' }), /Amount/i);
});

test('the database itself refuses a negative money value', async () => {
  await db.ready();
  const sqlite = (db as any).sqlite;
  assert.throws(() => sqlite.run(
    `INSERT INTO transactions (id, voucher_no, kind, tx_date, amount_paisa, head, sub_category, payment_method, counterparty, fund_source_id, created_at, updated_at)
     VALUES ('neg1', 'X-1', 'income', '2026-12-01', -5, 'h', 's', 'Cash', 'c', 'f', 'now', 'now')`,
  ), /Amount must be greater than zero/);
});

test('an expense larger than the available income is refused, for every role including admin', async () => {
  const admin = await db.bootstrapFirstAdmin({ username: 'admin', displayName: 'Finance Admin', password: 'SylhetVault#2026' });
  await db.createUser({ username: 'acct', displayName: 'Accountant', password: 'LedgerPass#2026', role: 'accountant' });
  const accountant = { ...(db.getUserByUsername('acct') as any), role: 'accountant' } as any;
  const fund = db.createFundSource('Main Fund');
  const expense = (amount: string, date = '2026-12-02') => ({ fundSourceId: fund.id, kind: 'expense', txDate: date, amount, department: 'ALHAMRA-OFFICE', category: 'Transport', personName: 'Karim', method: 'Cash' });
  const income = (amount: string) => ({ fundSourceId: fund.id, kind: 'income', txDate: '2026-12-01', amount, channel: 'Hard Cash', incomeCategory: 'Service Revenue', personName: 'Customer One', method: 'Cash' });
  const net = () => db.getAllTransactions().reduce((s: number, t: any) => s + (t.kind === 'income' ? t.amountPaisa : -t.amountPaisa), 0);

  // no income at all
  assert.throws(() => db.recordEntry(validateEntryInput(expense('1')), admin), /Not enough income/);
  assert.throws(() => db.recordEntry(validateEntryInput(expense('1')), accountant), /Not enough income/);
  assert.equal(db.getAllTransactions().length, 0, 'nothing was saved');

  db.recordEntry(validateEntryInput(income('1000')), admin);
  // exactly the balance is fine; one paisa more is not
  assert.throws(() => db.recordEntry(validateEntryInput(expense('1000.01')), admin), /Not enough income/);
  const e1 = db.recordEntry(validateEntryInput(expense('400')), admin);
  assert.throws(() => db.recordEntry(validateEntryInput(expense('600.01')), admin), /Not enough income/);
  const e2 = db.recordEntry(validateEntryInput(expense('600')), admin);
  assert.equal(net(), 0);
  assert.throws(() => db.recordEntry(validateEntryInput(expense('0.01')), admin), /Not enough income/);

  // the error tells the user what is available
  try { db.recordEntry(validateEntryInput(expense('50')), admin); assert.fail('should throw'); }
  catch (err: any) { assert.match(err.message, /Available balance is ৳0\.00/); assert.match(err.message, /record the income first/i); }

  // editing an expense upward is refused; downward is fine
  const edit = (id: string, amount: string, who: any) => db.editTransaction(id, validateTransactionInput({
    kind: 'expense', txDate: '2026-12-02', amount, department: 'ALHAMRA-OFFICE', head: 'ALHAMRA-OFFICE', subCategory: 'Transport',
    paymentMethod: 'Cash', counterparty: 'Karim', fundSourceId: e1.fundSourceId, reason: 'fix amount',
  }, true), who);
  assert.throws(() => edit(e1.id, '401', admin), /Not enough income/);
  edit(e1.id, '300', admin);
  assert.equal(net(), 100_00);

  // voiding income that is already spent is refused; voiding an expense is fine
  const inc = db.getAllTransactions().find((t: any) => t.kind === 'income')!;
  assert.throws(() => db.softDeleteTransaction(inc.id, 'wrong entry', admin), /Not enough income/);
  db.softDeleteTransaction(e2.id, 'duplicate entry', admin);
  assert.equal(net(), 700_00);
  assert.throws(() => db.softDeleteTransaction(inc.id, 'wrong entry', admin), /Not enough income/);
  // restoring that expense is refused once the income can no longer cover it? (income still there -> allowed)
  db.restoreTransaction(e2.id, admin);
  assert.equal(net(), 100_00);
  // an expense whose restore would overdraw is refused
  const e3 = db.recordEntry(validateEntryInput(expense('100')), admin);
  db.softDeleteTransaction(e3.id, 'duplicate entry', admin);
  db.recordEntry(validateEntryInput(expense('100')), admin);
  assert.throws(() => db.restoreTransaction(e3.id, admin), /Not enough income/);
  assert.ok(net() >= 0);
});
