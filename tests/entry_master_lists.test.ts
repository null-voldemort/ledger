import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const TMP_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'pace-entry-master-lists-'));
process.env.PACE_DATA_DIR = TMP_DIR;
const { db } = await import('../server/db');
const { validateEntryInput: validateEntryInputRaw } = await import('../server/validation');
// Entries must name a fund source; these tests are about the other fields.
const validateEntryInput = (body: any) => validateEntryInputRaw({ fundSourceId: 'fund-test', ...body });

let admin: any;
test.before(async () => {
  admin = await db.bootstrapFirstAdmin({
    username: 'admin',
    displayName: 'Finance Admin',
    password: 'SylhetVault#2026',
  });
  db.upsertHead({ kind: 'income', name: 'Bank' }, admin);
  db.upsertHead({ kind: 'income', name: 'Cash' }, admin);
  db.upsertHead({ kind: 'income_category', name: 'Service Revenue' }, admin);
  db.upsertHead({ kind: 'income_method', name: 'Bank Transfer' }, admin);
  db.upsertHead({ kind: 'bank', name: 'BRAC Bank' }, admin);
  db.upsertHead({ kind: 'branch', name: 'Zindabazar' }, admin);
  db.upsertHead({ kind: 'category', name: 'Electricity' }, admin);
  db.upsertHead({ kind: 'expense_method', name: 'Bank Transfer' }, admin);
  db.upsertHead({ kind: 'mobile_banking', name: 'bKash' }, admin);
  db.upsertHead({ kind: 'payee', name: 'BPDB' }, admin);
  db.upsertDepartment({ name: 'EDC Project' }, admin);
});

test.after(async () => {
  await db.ready();
  const raw = (db as any).sqlite?.raw;
  if (raw) {
    try { raw.exec('PRAGMA wal_checkpoint(TRUNCATE)'); } catch { /* already closed */ }
    try { raw.close(); } catch { /* keep the original result */ }
  }
  fs.rmSync(TMP_DIR, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

test('bank income requires and stores a real sender, independent of the bank and receiving method', () => {
  const input = validateEntryInput({
    kind: 'income', txDate: '2026-12-12', amount: '50000',
    incomeCategory: 'Service Revenue', channel: 'Bank', bankName: 'BRAC Bank',
    bankBranch: 'Zindabazar', method: 'Bank Transfer', personName: 'ABC Customer Ltd',
  });
  db.assertListedEntry(input);
  db.assertListedTransaction({
    kind: 'income', head: 'Bank', department: '', subCategory: 'General Income',
    paymentMethod: 'Bank Transfer', counterparty: 'ABC Customer Ltd', notes: '',
  });
  assert.equal(input.personName, 'ABC Customer Ltd');
  assert.throws(() => validateEntryInput({
    kind: 'income', txDate: '2026-12-12', amount: '50000', incomeCategory: 'Service Revenue',
    channel: 'Bank', bankName: 'BRAC Bank', bankBranch: 'Zindabazar', method: 'Bank Transfer', personName: '',
  }), /who sent the money/i);
  assert.equal(input.incomeCategory, 'General Income');
  assert.throws(() => db.assertListedEntry({ ...input, method: 'Cash' }), /Income method/i);
});

test('EDC Project reseller entry is restricted to the selected active area and reseller', () => {
  const area = db.upsertExpenseArea({ name: 'Sylhet Sadar' }, admin);
  const otherArea = db.upsertExpenseArea({ name: 'Beanibazar' }, admin);
  const reseller = db.upsertExpenseReseller({ areaId: area.id, name: 'North Zone Reseller' }, admin);
  const input = validateEntryInput({
    kind: 'expense', txDate: '2026-12-12', amount: '12000', department: `Area: ${area.name}`,
    category: 'EDC Project', personName: reseller.name, payVia: 'mobile', mobileBanking: 'bKash',
    expenseDetails: { division: 'reseller', areaId: area.id, areaName: area.name, resellerId: reseller.id, resellerName: reseller.name },
  });
  db.assertListedEntry(input);
  assert.equal(input.categoryGroup, 'edc_project');
  assert.equal(input.expenseDetails?.areaName, area.name);
  assert.throws(() => db.assertListedEntry({ ...input, expenseDetails: { ...input.expenseDetails!, areaId: otherArea.id, areaName: otherArea.name } }), /not active under the chosen area/i);
});

test('expense payment: cash, bank with branch and method, and configured mobile banking', () => {
  db.upsertHead({ kind: 'mobile_banking', name: 'bKash' }, admin);
  const base = {
    kind: 'expense', txDate: '2026-12-12', amount: '500', department: 'EDC Project',
    category: 'Electricity', expenseDetails: { billMonthKey: '2026-12' },
  };

  const cash = validateEntryInput({ ...base, payVia: 'cash', method: 'anything' });
  assert.equal(cash.method, 'Cash');
  db.assertListedEntry(cash);

  assert.throws(() => validateEntryInput({ ...base, payVia: 'bank', method: 'Bank Transfer' }), /Select the bank/i);
  assert.throws(() => validateEntryInput({ ...base, payVia: 'bank', bankName: 'BRAC Bank', method: 'Bank Transfer' }), /bank branch/i);
  assert.throws(() => validateEntryInput({ ...base, payVia: 'bank', bankName: 'BRAC Bank', bankBranch: 'Zindabazar', method: '' }), /banking method/i);
  const bank = validateEntryInput({ ...base, payVia: 'bank', bankName: 'BRAC Bank', bankBranch: 'Zindabazar', method: 'Bank Transfer' });
  db.assertListedEntry(bank);
  assert.throws(() => db.assertListedEntry({ ...bank, bankName: 'Unknown Bank' }), /Bank/);
  assert.throws(() => db.assertListedEntry({ ...bank, method: 'Cheque' }), /Bank method/i);

  assert.throws(() => validateEntryInput({ ...base, payVia: 'mobile' }), /mobile banking/i);
  const mobile = validateEntryInput({ ...base, payVia: 'mobile', mobileBanking: 'bKash' });
  assert.equal(mobile.method, 'bKash');
  db.assertListedEntry(mobile);
  assert.throws(() => db.assertListedEntry({ ...mobile, mobileBanking: 'Nagad' }), /Mobile banking/i);
  assert.throws(() => validateEntryInput({ ...base, payVia: 'wallet' }), /Choose Cash, Bank or Mobile Banking/i);
});
