import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const TMP_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'pace-ledger-multimonth-test-'));
process.env.PACE_DATA_DIR = TMP_DIR;

const X = await import('../server/excelImport');
const { db } = await import('../server/db');
const { toPaisa } = await import('../src/utils/money');

test.after(async () => {
  await db.ready();
  const raw = (db as any).sqlite?.raw;
  if (raw) {
    try { raw.exec('PRAGMA wal_checkpoint(TRUNCATE)'); } catch { /* already closed */ }
    try { raw.close(); } catch { /* keep original result */ }
  }
  fs.rmSync(TMP_DIR, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

function put(grid: unknown[][], row: number, col: number, value: unknown) {
  while (grid.length < row) grid.push([]);
  const r = grid[row - 1];
  while (r.length < col) r.push(null);
  r[col - 1] = value;
}

// September: opening 1,000. Mithu is handed a ৳3,000 advance on 28 Sep that really belongs to October's payroll.
// That cash left in September, so September's cash book lists it as a plain expense.
function september(): Record<string, unknown[][]> {
  const ex: unknown[][] = []; put(ex, 3, 10, '2026-09-01'); put(ex, 3, 7, 41500); put(ex, 7, 5, 51000); put(ex, 7, 10, 9500);
  put(ex, 9, 2, '2026-09-01'); put(ex, 9, 4, 'Previous Month'); put(ex, 9, 5, 1000);
  put(ex, 10, 2, '2026-09-02'); put(ex, 10, 4, 'OWNER-CASH'); put(ex, 10, 5, 50000);
  put(ex, 9, 7, '2026-09-10'); put(ex, 9, 8, 'ALHAMRA-OFFICE'); put(ex, 9, 9, 'Sumon Loan'); put(ex, 9, 10, 6000);
  put(ex, 10, 7, '2026-09-15'); put(ex, 10, 8, 'ALHAMRA-OFFICE'); put(ex, 10, 9, 'Stationary'); put(ex, 10, 10, 500);
  put(ex, 11, 7, '2026-09-28'); put(ex, 11, 8, 'ALHAMRA-OFFICE'); put(ex, 11, 9, 'Mithu Salary Advance'); put(ex, 11, 10, 3000);
  const sal: unknown[][] = []; put(sal, 3, 11, '2026-09-01'); put(sal, 6, 11, 0);
  put(sal, 8, 3, 'ALHAMRA-MITHU'); put(sal, 8, 4, 20000); put(sal, 9, 3, 'ALHAMRA-SUMON'); put(sal, 9, 4, 15000);
  const loan: unknown[][] = []; put(loan, 7, 4, 6000); put(loan, 7, 5, 0);
  put(loan, 9, 7, '2026-09-10'); put(loan, 9, 8, 'ALHAMRA-SUMON-LONE'); put(loan, 9, 9, 6000);
  return { Expense: ex, salary: sal, LONE: loan };
}

// October: opens with September's closing (41,500). Its Salary sheet repeats the 28 Sep advance (it is October's
// advance), and its cumulative Loan register repeats Sumon's September loan before showing his October repayment.
function october(opening = 41500): Record<string, unknown[][]> {
  const ex: unknown[][] = []; put(ex, 3, 10, '2026-10-01'); put(ex, 3, 7, opening + 10000 - 10700);
  put(ex, 7, 5, opening + 10000); put(ex, 7, 10, 10700);
  put(ex, 9, 2, '2026-10-01'); put(ex, 9, 4, 'Previous Month'); put(ex, 9, 5, opening);
  put(ex, 10, 2, '2026-10-02'); put(ex, 10, 4, 'OWNER-CASH'); put(ex, 10, 5, 10000);
  put(ex, 9, 7, '2026-10-12'); put(ex, 9, 8, 'ALHAMRA-OFFICE'); put(ex, 9, 9, 'Stationary'); put(ex, 9, 10, 700);
  put(ex, 10, 7, '2026-10-20'); put(ex, 10, 8, 'ALHAMRA-OFFICE'); put(ex, 10, 9, 'Mithu Salary'); put(ex, 10, 10, 10000);
  const sal: unknown[][] = []; put(sal, 3, 11, '2026-10-01'); put(sal, 6, 11, 13000);
  put(sal, 8, 3, 'ALHAMRA-MITHU'); put(sal, 8, 4, 20000); put(sal, 9, 3, 'ALHAMRA-SUMON'); put(sal, 9, 4, 15000);
  put(sal, 8, 8, '2026-09-28'); put(sal, 8, 9, 'ALHAMRA-MITHU-SALARY'); put(sal, 8, 11, 3000);
  put(sal, 9, 8, '2026-10-20'); put(sal, 9, 9, 'ALHAMRA-MITHU-SALARY'); put(sal, 9, 11, 10000);
  const loan: unknown[][] = []; put(loan, 7, 4, 6000); put(loan, 7, 5, 2000);
  put(loan, 9, 7, '2026-09-10'); put(loan, 9, 8, 'ALHAMRA-SUMON-LONE'); put(loan, 9, 9, 6000);
  put(loan, 9, 11, '2026-10-15'); put(loan, 9, 12, 'ALHAMRA-SUMON-PAID'); put(loan, 9, 13, 2000);
  return { Expense: ex, salary: sal, LONE: loan };
}

// Mirrors the server's importContext().
function contextFor(hash: string, sheetMonth = '', candidate?: any): any {
  const employees = db.getEmployees();
  let existingEntries = new Map<string, string[]>();
  let existingLinkedEntries = new Map<string, string[]>();
  let existingPlainEntries = new Map<string, { id: string; voucher: string; text: string }[]>();
  if (candidate) {
    const paisa = (a: string) => toPaisa(a) ?? 0;
    const nameOf = (ref: string) => candidate.employees.find((e: any) => e.key === ref)?.name
      || (ref.startsWith('db:') ? employees.find((e: any) => e.id === ref.slice(3))?.name : '') || ref;
    const idx = db.getImportDuplicateIndexes({
      entries: candidate.entries.filter((e: any) => e.include).map((e: any) => ({ txDate: e.txDate, kind: e.kind, amountPaisa: paisa(e.amount) })),
      linked: [
        ...candidate.salaryPayments.filter((r: any) => r.include).map((r: any) => ({ txDate: r.txDate, categoryGroup: r.type === 'advance' ? 'salary_advance' : 'salary', employeeName: nameOf(r.employeeRef), amountPaisa: paisa(r.amount) })),
        ...candidate.loans.filter((r: any) => r.include).map((r: any) => ({ txDate: r.txDate, categoryGroup: 'loan_issue', employeeName: nameOf(r.employeeRef), amountPaisa: paisa(r.amount) })),
        ...candidate.loanRepayments.filter((r: any) => r.include).map((r: any) => ({ txDate: r.txDate, categoryGroup: 'loan_repayment', employeeName: nameOf(r.employeeRef), amountPaisa: paisa(r.amount) })),
      ],
    });
    existingEntries = idx.existingEntries;
    existingLinkedEntries = idx.existingLinkedEntries;
    existingPlainEntries = db.findPlainEntriesForImport([
      ...candidate.salaryPayments.filter((r: any) => r.include).map((r: any) => ({ txDate: r.txDate, amountPaisa: paisa(r.amount) })),
      ...candidate.loans.filter((r: any) => r.include).map((r: any) => ({ txDate: r.txDate, amountPaisa: paisa(r.amount) })),
    ]);
  }
  let openingBalancePaisa = 0;
  if (/^\d{4}-\d{2}$/.test(sheetMonth)) {
    const [y, m] = sheetMonth.split('-').map(Number);
    const last = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
    openingBalancePaisa = db.getPeriodSummary(`${sheetMonth}-01`, last, sheetMonth).openingBalancePaisa;
  }
  const heads = db.getHeads();
  return {
    fundSources: db.getFundSources(), employees,
    rentItems: db.getRentItems().map((r: any) => ({ id: r.id, name: r.name, category: r.category, monthlyAmountPaisa: r.monthlyAmountPaisa, urgentAmountPaisa: r.urgentAmountPaisa, department: r.department, notes: r.notes || '' })),
    headNames: { income: heads.filter((h: any) => h.kind === 'income').map((h: any) => h.name), expense: heads.filter((h: any) => h.kind === 'expense').map((h: any) => h.name) },
    departmentNames: db.getDepartments().map((d: any) => d.name),
    lockedPeriods: db.getPeriodLocks().map((l: any) => l.periodKey),
    existingEntries, existingLinkedEntries, existingPlainEntries, openingBalancePaisa,
    existingLoans: db.getLoans().map((l: any) => ({ id: l.id, employeeId: l.employeeId, employeeName: l.employeeName, principalPaisa: l.principalPaisa, remainingPaisa: l.remainingPaisa, issuedDate: l.issuedDate, status: l.status })),
    alreadyImported: db.isImportBatchPresent(X.importTag(hash)),
  };
}

function preview(grids: Record<string, unknown[][]>, hash: string) {
  const draft = X.buildImportPlan(grids as any, { fileName: 'm.xlsx', fileHash: hash }, contextFor(hash));
  const ctx = contextFor(hash, draft.sheetMonth, draft);
  return X.buildImportPlan(grids as any, { fileName: 'm.xlsx', fileHash: hash }, ctx);
}
const recheck = (plan: any, hash: string) => X.validateImportPlan(plan, contextFor(hash, plan.sheetMonth, plan));
const settleRepayments = (plan: any) => plan.loanRepayments.forEach((r: any) => { r.treatment = 'already-recorded'; });
const monthTotals = (m: string) => {
  const tx = db.getAllTransactions(false).filter((t: any) => t.txDate.startsWith(m));
  const sum = (k: string) => tx.filter((t: any) => t.kind === k).reduce((s: number, t: any) => s + t.amountPaisa, 0);
  return { income: sum('income'), expense: sum('expense') };
};

const H_SEP = 'a1'.repeat(32);
const H_OCT = 'b2'.repeat(32);
let admin: any;

test('first month into an empty ledger: opening balance is brought forward, no warning about a mismatch', async () => {
  admin = await db.bootstrapFirstAdmin({ username: 'admin', displayName: 'Finance Admin', password: 'SylhetVault#2026', loadSampleData: false });
  const plan = preview(september(), H_SEP);
  const v = recheck(plan, H_SEP);
  assert.equal(v.errorCount, 0, JSON.stringify(v.planIssues));
  assert.equal(v.planIssues.length, 0, 'an empty ledger needs no mismatch warning');
  X.commitImportPlan(plan, admin, contextFor(H_SEP, plan.sheetMonth, plan), db as any);
  assert.equal(db.getAllTransactions(false).length >= 4, true);
  assert.equal(db.getLoans().length, 1);
});

test('next month: a repayment of last month\'s loan attaches to the loan already in the ledger (no duplicate loan)', () => {
  const plan = preview(october(), H_OCT);
  // The repeated September loan row is recognised and unticked...
  const carried = plan.loans.find((l) => l.txDate === '2026-09-10')!;
  assert.equal(carried.include, false);
  // ...and the repayment is attached to the existing loan, not left dangling.
  const loanId = db.getLoans()[0].id;
  assert.equal(plan.loanRepayments[0].loanRef, `db:${loanId}`);
  settleRepayments(plan);
  const v = recheck(plan, H_OCT);
  assert.equal(v.plan.loanRepayments[0].issues!.filter((i) => i.level === 'error').length, 0);

  // Repaying more than is still owed is refused with the real balance.
  const tooMuch = JSON.parse(JSON.stringify(plan));
  tooMuch.loanRepayments[0].amount = '6500';
  const v2 = recheck(tooMuch, H_OCT);
  assert.match(v2.plan.loanRepayments[0].issues!.map((i) => i.message).join(' '), /remaining balance/);
});

test('an advance already booked last month as a plain expense is replaced, never counted twice', () => {
  const plan = preview(october(), H_OCT);
  settleRepayments(plan);
  const carried = plan.salaryPayments.find((s) => s.txDate === '2026-09-28')!;
  assert.equal(carried.include, true);

  // Default: replace.
  const v = recheck(plan, H_OCT);
  assert.equal(v.errorCount, 0, JSON.stringify(v.planIssues) + JSON.stringify(v.plan.salaryPayments.map((s) => s.issues)));
  const row = v.plan.salaryPayments.find((s) => s.txDate === '2026-09-28')!;
  assert.match(row.existingMatch || '', /Mithu Salary Advance/);
  assert.match(row.issues!.map((i) => i.message).join(' '), /voided \(kept in the Bin/);
  assert.equal(v.planIssues.length, 0, 'replacing nets to zero, so no opening-balance bridge is needed');
  assert.equal(v.plan.entries.some((e) => e.source.startsWith('System')), false);

  // "Skip" leaves the row out; "Add anyway" warns that it would be a second entry.
  const skip = JSON.parse(JSON.stringify(plan));
  skip.salaryPayments.find((s: any) => s.txDate === '2026-09-28').existingAction = 'skip';
  const vs = recheck(skip, H_OCT);
  assert.equal(vs.errorCount, 0);
  assert.equal(vs.counts.salaryPayments, 1, 'only the 20 Oct payment remains');
  const add = JSON.parse(JSON.stringify(plan));
  add.salaryPayments.find((s: any) => s.txDate === '2026-09-28').existingAction = 'add';
  const va = recheck(add, H_OCT);
  assert.match(va.plan.salaryPayments.find((s) => s.txDate === '2026-09-28')!.issues!.map((i) => i.message).join(' '), /SECOND entry/);

  // Commit the default and check September is untouched.
  const sepBefore = monthTotals('2026-09');
  const binBefore = db.getDeletedTransactions().length;
  X.commitImportPlan(plan, admin, contextFor(H_OCT, plan.sheetMonth, plan), db as any);
  assert.deepEqual(monthTotals('2026-09'), sepBefore, 'September income and expense are unchanged');
  assert.equal(db.getDeletedTransactions().length, binBefore + 1, 'the plain entry went to the Bin');
  const bin = db.getDeletedTransactions().find((t: any) => /Mithu Salary Advance/.test(t.counterparty))!;
  assert.match(bin.deleteReason || '', /Replaced by a linked payroll\/loan record imported from Excel \[import:b2b2b2b2b2b2\]/);
  const linked = db.getAllTransactions(false).find((t: any) => t.txDate === '2026-09-28' && t.categoryGroup === 'salary');
  assert.ok(linked, 'a proper linked salary entry now exists for that date');
  assert.equal(linked!.amountPaisa, 300000);
  assert.equal(db.getAllTransactions(false).some((t: any) => t.subCategory === 'Opening Balance Reconciliation' && t.txDate === '2026-09-30'), false);

  // The loan was repaid in place: ৳6,000 less ৳2,000, and still just one loan.
  assert.equal(db.getLoans().length, 1);
  assert.equal(db.getLoans()[0].remainingPaisa, 400000);
  // Cash: October closes where the workbook says it does.
  const all = db.getAllTransactions(false);
  const bal = all.filter((t: any) => t.kind === 'income').reduce((s: number, t: any) => s + t.amountPaisa, 0)
    - all.filter((t: any) => t.kind === 'expense').reduce((s: number, t: any) => s + t.amountPaisa, 0);
  assert.equal(bal, 4080000);
  assert.equal(db.verifyAuditChain().ok, true);
});

test('a bridging entry on a ledger that already has history is flagged loudly, not applied silently', () => {
  const plan = preview(october(99999), 'c3'.repeat(32));
  const v = X.validateImportPlan(plan, contextFor('c3'.repeat(32), plan.sheetMonth, plan));
  assert.ok(v.planIssues.some((i) => i.level === 'warn' && /reconciliation .* entry of ৳/.test(i.message)), JSON.stringify(v.planIssues));
});
