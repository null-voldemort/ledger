import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const TMP_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'pace-update-persist-test-'));
process.env.PACE_DATA_DIR = TMP_DIR;

const { employeePatchFromRequest, validateEmployeeInput, validateRentItemInput } = await import('../server/validation');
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

const patch = (body: any) => employeePatchFromRequest(body, validateEmployeeInput(body, true));

test('a profile-picture update (and any other partial update) never erases other employee fields', async () => {
  const admin = db.bootstrapFirstAdmin({ username: 'admin', displayName: 'Finance Admin', password: 'SecureEmployeeTest#2026' });
  db.createFundSource('Main Fund');
  const created = db.createEmployee(validateEmployeeInput({
    name: 'Full Profile', role: 'Splicer', department: 'Field Ops', branch: 'EDC-PROJECT', phone: '01711000111',
    email: 'full@example.com', notes: 'n', joinedDate: '2026-10-01', monthlySalary: '20000', loanLimit: '5000',
    nidNumber: '123', passportNumber: 'P1', tinNumber: 'T1', dateOfBirth: '1990-01-02', bloodGroup: 'O+',
    fatherName: 'F', motherName: 'M', presentAddress: 'PA', permanentAddress: 'PM',
    emergencyContactName: 'EC', emergencyContactPhone: '019', emergencyContactRelation: 'Brother',
    bankName: 'BRAC', bankAccountNo: '999', bkashNagadNo: '017',
  }), admin);
  const keys = Object.keys(created).filter((k) => !['photoUrl', 'updatedAt', 'documentCount'].includes(k));

  // photo-only, loan-limit-only, active-only, salary-only and an empty body each leave everything else alone
  for (const body of [
    { photoUrl: 'data:image/png;base64,AAAA' }, { loanLimit: '7000' }, { active: false }, { monthlySalary: '21000' }, {},
  ] as any[]) {
    const after = db.updateEmployee(created.id, patch(body), admin) as any;
    for (const k of keys) {
      const expected = body.loanLimit && k === 'loanLimitPaisa' ? 700_000
        : body.monthlySalary && k === 'monthlySalaryPaisa' ? 2_100_000
        : body.active === false && k === 'active' ? false
        : (created as any)[k];
      if (k === 'monthlySalaryPaisa' && !body.monthlySalary) continue; // changed by an earlier step
      if (k === 'loanLimitPaisa' && !body.loanLimit) continue;
      if (k === 'active' && body.active === undefined) continue;
      assert.deepEqual(after[k], expected, `${k} changed after ${JSON.stringify(Object.keys(body))}`);
    }
    assert.equal(after.department, 'Field Ops');
    assert.equal(after.role, 'Splicer');
    assert.equal(after.email, 'full@example.com');
    assert.equal(after.phone, '01711000111');
  }
  // the photo really was stored and survives later updates
  assert.equal((db.getEmployeeById(created.id) as any).photoUrl.startsWith('data:image/png'), true);
});

test('partial rent-item and user-profile updates keep the other saved fields', async () => {
  const admin = db.getUserByUsername('admin') as any;
  const item = db.createRentItem(validateRentItemInput({ name: 'POP Utility', category: 'regular', monthlyAmount: '6500', department: 'Field Ops', notes: 'keep me' }), admin);
  const after = db.updateRentItem(item.id, validateRentItemInput({ notes: 'changed' }, true), admin);
  assert.equal(after.department, 'Field Ops');
  assert.equal(after.monthlyAmountPaisa, 650_000);
  assert.equal(after.category, 'regular');
  assert.equal(after.notes, 'changed');

  db.updateUserProfile(admin.id, { phoneNumber: '01999', email: 'a@b.co' });
  const afterPhoto = db.updateUserProfile(admin.id, { photoUrl: 'data:image/png;base64,AAAA' }) as any;
  assert.equal(afterPhoto.phoneNumber, '01999');
  assert.equal(afterPhoto.email, 'a@b.co');
  assert.equal(afterPhoto.displayName, 'Finance Admin');
});

test('expense lifecycle: create, edit, void and restore keep the data and the balance rule holds', async () => {
  const { validateEntryInput } = await import('../server/validation');
  const admin = db.getUserByUsername('admin') as any;
  const fundSourceId = db.getFundSources()[0].id;
  const rec = (b: any) => db.recordEntry(validateEntryInput({ fundSourceId, ...b }), admin);
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d, 0x49, 0x48, 0x44, 0x52]).toString('base64');
  const receipt = db.storeReceipt(png, 'memo.png');

  const income = rec({ kind: 'income', txDate: '2026-12-01', amount: '1000', channel: 'Hard Cash', method: 'Cash', personName: 'Customer' });
  const exp = db.recordEntry(validateEntryInput({ fundSourceId, kind: 'expense', txDate: '2026-12-02', amount: '600', remarks: 'Fuel', department: 'Field Ops', category: 'Transport', personName: 'Karim', method: 'Cash' }), admin, receipt);
  assert.equal(exp.receiptSha, receipt.sha256);
  assert.throws(() => rec({ kind: 'expense', txDate: '2026-12-02', amount: '500', department: 'Field Ops', category: 'Transport', personName: 'Karim', method: 'Cash' }), /Not enough income/);

  const { validateTransactionInput } = await import('../server/validation');
  const base = {
    kind: 'expense', txDate: '2026-12-02', amount: '600', department: 'Field Ops', head: 'Field Ops', subCategory: 'Transport',
    paymentMethod: 'Cash', referenceNo: '', counterparty: 'Karim', purpose: 'Fuel', fundSourceId: exp.fundSourceId,
  };
  assert.throws(() => db.editTransaction(exp.id, validateTransactionInput({ ...base, amount: '1100', reason: 'typo fix' }, true), admin), /Not enough income/);
  const edited = db.editTransaction(exp.id, validateTransactionInput({ ...base, amount: '300', reason: 'typo fix' }, true), admin);
  assert.equal(edited.amountPaisa, 30_000);
  assert.equal(edited.receiptSha, receipt.sha256, 'editing without a new receipt must keep the stored receipt');
  assert.equal(edited.counterparty, 'Karim');
  assert.throws(() => db.editTransaction(exp.id, validateTransactionInput({ ...base, amount: '300', reason: 'nothing changed' }, true), admin), /No changes/);

  // voiding the income would leave the expense uncovered: refused. Voiding the expense and restoring it works.
  assert.throws(() => db.softDeleteTransaction(income.id, 'mistake entry', admin), /Not enough income/);
  db.softDeleteTransaction(exp.id, 'duplicate memo', admin);
  assert.equal(db.getAllTransactions(false).some((t: any) => t.id === exp.id), false);
  db.restoreTransaction(exp.id, admin);
  const back = db.getAllTransactions(false).find((t: any) => t.id === exp.id) as any;
  assert.ok(back);
  assert.equal(back.amountPaisa, 30_000);
  assert.equal(back.receiptSha, receipt.sha256);
  assert.equal(db.verifyAuditChain().ok, true);
});

test('expense payment details are stored with the entry', async () => {
  const { validateEntryInput } = await import('../server/validation');
  const admin = db.getUserByUsername('admin') as any;
  const fundSourceId = db.getFundSources()[0].id;
  db.recordEntry(validateEntryInput({ fundSourceId, kind: 'income', txDate: '2026-12-03', amount: '5000', channel: 'Hard Cash', method: 'Cash', personName: 'Customer' }), admin);
  const bank = db.recordEntry(validateEntryInput({ fundSourceId, kind: 'expense', txDate: '2026-12-03', amount: '100', department: 'Field Ops', category: 'Transport', personName: 'Karim', payVia: 'bank', bankName: 'BRAC Bank', bankBranch: 'Zindabazar', method: 'Cheque' }), admin);
  assert.equal(bank.paymentMethod, 'Cheque');
  assert.equal(bank.notes, 'Bank: BRAC Bank | Branch: Zindabazar');
  const mobile = db.recordEntry(validateEntryInput({ fundSourceId, kind: 'expense', txDate: '2026-12-03', amount: '100', department: 'Field Ops', category: 'Transport', personName: 'Karim', payVia: 'mobile', mobileBanking: 'bKash' }), admin);
  assert.equal(mobile.paymentMethod, 'bKash');
  assert.equal(mobile.notes, 'Mobile Banking: bKash');
  const cash = db.recordEntry(validateEntryInput({ fundSourceId, kind: 'expense', txDate: '2026-12-03', amount: '100', department: 'Field Ops', category: 'Transport', personName: 'Karim', payVia: 'cash' }), admin);
  assert.equal(cash.paymentMethod, 'Cash');
  assert.equal(cash.notes, '');
});
