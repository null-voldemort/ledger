import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const TMP_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'pace-expense-workflow-'));
process.env.PACE_DATA_DIR = TMP_DIR;

const { db } = await import('../server/db');
const { validateEntryInput, validateEmployeeInput, validateRentItemInput } = await import('../server/validation');

let admin: any;
let fund: any;
let employee: any;
let pantryExpense: any;

test.before(async () => {
  admin = await db.bootstrapFirstAdmin({ username: 'admin', displayName: 'Finance Admin', password: 'ExpenseFlow#2026' });
  db.upsertDepartment({ name: 'ICT Operations' }, admin);
  db.upsertDepartment({ name: 'Sylhet Office' }, admin);
  db.upsertHead({ kind: 'income', name: 'Cash' }, admin);
  db.upsertHead({ kind: 'income', name: 'Bank' }, admin);
  db.upsertHead({ kind: 'bank', name: 'BRAC Bank' }, admin);
  db.upsertHead({ kind: 'branch', name: 'Zindabazar Branch' }, admin);
  db.upsertHead({ kind: 'expense_method', name: 'Bank Transfer' }, admin);
  db.upsertHead({ kind: 'mobile_banking', name: 'bKash' }, admin);
  fund = db.createFundSource('Operating Fund');
  employee = db.createEmployee(validateEmployeeInput({
    name: 'Rahim Uddin', role: 'Technician', department: 'ICT Operations', branch: 'Sylhet',
    phone: '01700000000', monthlySalary: '30000', joinedDate: '2026-01-01',
  }), admin);

  const seed = validateEntryInput({
    kind: 'income', txDate: '2026-12-01', amount: '1000000', channel: 'Cash',
    incomeCategory: 'General Income', personName: 'Opening funds', method: 'Cash', fundSourceId: fund.id,
  });
  db.assertListedEntry(seed);
  db.recordEntry(seed, admin);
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

function record(body: Record<string, unknown>) {
  const input = validateEntryInput({ fundSourceId: fund.id, ...body });
  db.assertListedEntry(input);
  return db.recordEntry(input, admin);
}

test('EDC Project supports ICT department/person and area/reseller paths', () => {
  db.upsertDepartment({ name: 'ICT Field', division: 'ict' }, admin);
  const person = db.upsertIctPerson({ department: 'ICT Field', name: 'Nasir Uddin' }, admin);
  const ict = record({
    kind: 'expense', txDate: '2026-12-02', amount: '1200', category: 'EDC Project',
    department: 'ICT Field', personName: person.name,
    payVia: 'cash', expenseDetails: { division: 'ict_division', ictPersonId: person.id, ictPersonName: person.name }, remarks: 'Field work',
  });
  assert.equal(ict.categoryGroup, 'edc_project');
  assert.equal(ict.employeeId, '');
  assert.equal(ict.counterparty, 'Nasir Uddin');
  assert.equal(ict.expenseDetails?.division, 'ict_division');
  assert.equal(ict.expenseDetails?.ictPersonId, person.id);

  const area = db.upsertExpenseArea({ name: 'Sylhet Sadar' }, admin);
  const reseller = db.upsertExpenseReseller({ areaId: area.id, name: 'North Zone Reseller' }, admin);
  const resellerExpense = record({
    kind: 'expense', txDate: '2026-12-02', amount: '900', category: 'EDC Project',
    department: 'Area: Sylhet Sadar', personName: reseller.name, payVia: 'mobile', mobileBanking: 'bKash',
    expenseDetails: { division: 'reseller', areaId: area.id, areaName: area.name, resellerId: reseller.id, resellerName: reseller.name },
  });
  assert.equal(resellerExpense.expenseDetails?.areaName, area.name);
  assert.equal(resellerExpense.counterparty, reseller.name);
  assert.throws(() => db.assertListedEntry({
    ...validateEntryInput({
      kind: 'expense', txDate: '2026-12-02', amount: '900', category: 'EDC Project',
      department: 'Area: wrong', personName: reseller.name, payVia: 'mobile', mobileBanking: 'bKash',
      expenseDetails: { division: 'reseller', areaId: 'wrong', areaName: 'Wrong', resellerId: reseller.id, resellerName: reseller.name }, fundSourceId: fund.id,
    }),
  }), /area is no longer available/i);
});

test('Salary and Office Pantry use their diagram-specific employee/department rules', () => {
  const salary = record({
    kind: 'expense', txDate: '2026-12-03', amount: '5000', category: 'Salary',
    department: 'ICT Operations', employeeId: employee.id, personName: employee.name,
    monthKey: '2026-12', payVia: 'cash', remarks: 'December salary part payment',
  });
  assert.equal(salary.categoryGroup, 'salary');
  assert.equal(db.getSalaryPayments('2026-12').some((row: any) => row.linkedTxId === salary.id), true);

  pantryExpense = record({
    kind: 'expense', txDate: '2026-12-03', amount: '800', category: 'Office Pantry Expenses',
    department: 'Sylhet Office', payVia: 'cash', remarks: 'Tea and snacks',
  });
  assert.equal(pantryExpense.categoryGroup, 'office_pantry');

  const emptyFund = db.createFundSource('Empty Expense Test Fund');
  const overspend = validateEntryInput({
    kind: 'expense', txDate: '2026-12-03', amount: '1', category: 'Office Pantry Expenses',
    department: 'Sylhet Office', payVia: 'cash', fundSourceId: emptyFund.id,
  });
  db.assertListedEntry(overspend);
  assert.throws(() => db.recordEntry(overspend, admin), /Not enough funds in Empty Expense Test Fund/i);

  assert.throws(() => validateEntryInput({
    kind: 'expense', txDate: '2026-12-03', amount: '800', category: 'Office Pantry Expenses',
    department: 'Sylhet Office', payVia: 'bank', bankName: 'BRAC Bank', bankBranch: 'Zindabazar Branch', method: 'Bank Transfer', fundSourceId: fund.id,
  }), /only be paid by Cash/i);
});

test('Electricity and Rent capture office, bill month, rent type and payment-channel metadata', () => {
  const electricity = record({
    kind: 'expense', txDate: '2026-12-04', amount: '4000', category: 'Electricity',
    department: 'Sylhet Office', payVia: 'bank', bankName: 'BRAC Bank', bankBranch: 'Zindabazar Branch',
    method: 'Bank Transfer', expenseDetails: { billMonthKey: '2026-11' },
  });
  assert.equal(electricity.expenseDetails?.billMonthKey, '2026-11');
  assert.match(String(electricity.notes), /Bank: BRAC Bank.*Branch: Zindabazar Branch/);

  const rentItem = db.createRentItem(validateRentItemInput({
    name: 'Sylhet Main Office', department: 'Sylhet Office', monthlyAmount: '15000', urgentAmount: '18000',
  }), admin);
  const rent = record({
    kind: 'expense', txDate: '2026-12-04', amount: '18000', category: 'Rent',
    department: 'Sylhet Office', rentItemId: rentItem.id, monthKey: '2026-12', payVia: 'cash',
    personName: rentItem.name, expenseDetails: { rentType: 'urgent' },
  });
  assert.equal(rent.categoryGroup, 'rent');
  assert.equal(rent.expenseDetails?.rentType, 'urgent');
  assert.equal(db.getRentPayments('2026-12').some((row: any) => row.linkedTxId === rent.id), true);
});

test('Product Purchase saves supplier invoice lines and updates stock atomically; void / restore reverse stock', () => {
  const company = db.upsertPurchaseCompany({ name: 'Networking Supplier Ltd' }, admin);
  const product = db.upsertInventoryProduct({ name: 'Dual Band Router', unit: 'pcs' }, admin);
  const purchase = record({
    kind: 'expense', txDate: '2026-12-05', amount: '10000', category: 'Product Purchase',
    department: 'Product Purchase', personName: company.name, payVia: 'bank', bankName: 'BRAC Bank',
    bankBranch: 'Zindabazar Branch', method: 'Bank Transfer', remarks: 'Invoice payment',
    expenseDetails: {
      companyId: company.id, companyName: company.name, invoiceNo: 'INV-1001', invoiceDate: '2026-12-05',
      productItems: [{ productId: product.id, productName: product.name, unit: product.unit, quantity: 10, unitPricePaisa: 100000, totalPaisa: 1000000 }],
    },
  });
  assert.equal(purchase.categoryGroup, 'product_purchase');
  assert.equal(db.getInventoryProducts().find((row: any) => row.id === product.id)?.quantityOnHand, 10);
  assert.equal(db.getTransactionById(purchase.id)?.expenseDetails?.productItems?.[0]?.totalPaisa, 1000000);

  db.softDeleteTransaction(purchase.id, 'Incorrect supplier invoice', admin);
  assert.equal(db.getInventoryProducts().find((row: any) => row.id === product.id)?.quantityOnHand, 0);
  db.restoreTransaction(purchase.id, admin);
  assert.equal(db.getInventoryProducts().find((row: any) => row.id === product.id)?.quantityOnHand, 10);
});


test('Expense categories are database-configured, support custom fields, and include the integrated Loan flow', () => {
  const categories = db.getExpenseCategories();
  const loanCategory = categories.find((item: any) => item.systemKey === 'loan_issue');
  assert.ok(loanCategory, 'Loan category should be seeded from the diagram');
  assert.equal(loanCategory.name, 'Loan');

  const loanInput = validateEntryInput({
    kind: 'expense', txDate: '2026-12-07', amount: '2500', category: loanCategory.name,
    department: 'ICT Operations', employeeId: employee.id, personName: employee.name,
    payVia: 'cash', fundSourceId: fund.id,
    expenseDetails: { categoryId: loanCategory.id, categorySystemKey: loanCategory.systemKey, expenseType: loanCategory.name },
    remarks: 'Employee loan from Expense category dropdown',
  });
  db.assertListedEntry(loanInput);
  const loanExpense = db.recordEntry(loanInput, admin);
  assert.equal(loanExpense.categoryGroup, 'loan_issue');
  const issuedLoan = db.getLoans().find((item: any) => item.linkedTxId === loanExpense.id);
  assert.ok(issuedLoan, 'Loan category should update the Employee Loans register');
  assert.equal(issuedLoan.employeeId, employee.id);
  assert.equal(issuedLoan.principalPaisa, 250000);

  const customCategory = db.createExpenseCategory({ name: 'Transport' }, admin);
  assert.equal(customCategory.systemKey, 'custom');
  assert.deepEqual(customCategory.fields.map((field: any) => field.type), ['department']);
  const configured = db.updateExpenseCategory(customCategory.id, {
    fields: [
      { ...customCategory.fields[0], options: ['Transport Unit'] },
      { key: 'travel_mode', label: 'Travel Mode', type: 'select', required: true, options: ['Bus', 'Train', 'Taxi'] },
      { key: 'travel_date', label: 'Travel Date', type: 'date', required: false },
    ],
  }, admin);
  assert.equal(configured.fields.length, 3);

  const customInput = validateEntryInput({
    kind: 'expense', txDate: '2026-12-07', amount: '350', category: configured.name,
    categoryGroup: 'general', department: 'Transport Unit', payVia: 'cash', fundSourceId: fund.id,
    expenseDetails: {
      categoryId: configured.id, categorySystemKey: 'custom', expenseType: configured.name,
      customFields: [
        { key: 'department', label: 'Department', type: 'department', value: 'Transport Unit' },
        { key: 'travel_mode', label: 'Travel Mode', type: 'select', value: 'Bus' },
        { key: 'travel_date', label: 'Travel Date', type: 'date', value: '2026-12-07' },
      ],
    },
    remarks: 'Bus fare',
  });
  db.assertListedEntry(customInput);
  const customTx = db.recordEntry(customInput, admin);
  assert.equal(customTx.categoryGroup, 'general');
  assert.equal(customTx.subCategory, 'Transport');
  assert.equal(customTx.expenseDetails?.customFields?.find((field: any) => field.key === 'travel_mode')?.value, 'Bus');
  const customExpenseDetails = customInput.expenseDetails!;
  assert.throws(() => db.assertListedEntry({
    ...customInput,
    expenseDetails: {
      ...customExpenseDetails,
      // Keep the required expenseType explicit when building this negative test payload.
      expenseType: customExpenseDetails.expenseType,
      customFields: [...(customExpenseDetails.customFields || []), { key: 'unconfigured', label: 'Unconfigured', type: 'text', value: 'Not allowed' }],
    },
  }), /not configured/i);
  assert.throws(() => db.assertListedEntry({ ...customInput, department: 'ICT Operations' }), /configured department/i);

  assert.throws(() => db.updateExpenseCategory(configured.id, { fields: [{ key: 'travel_mode', label: 'Travel Mode', type: 'select', required: true, options: ['Bus'] }] }, admin), /must keep at least one Department field/i);
});

test('Expense Return candidates remain linked to original expenses and are included in income totals', () => {
  const candidate = db.getExpenseReturnCandidates().find((row: any) => row.transaction.id === pantryExpense.id);
  assert.ok(candidate);
  assert.equal(candidate.remainingPaisa, 80000);
  const returned = record({
    kind: 'income', txDate: '2026-12-06', amount: '300', channel: 'Cash', method: 'Cash',
    categoryGroup: 'expense_return', originalExpenseId: pantryExpense.id, personName: 'Office assistant',
    remarks: 'Unused pantry cash returned',
  });
  assert.equal(returned.categoryGroup, 'expense_return');
  assert.equal(returned.relatedTxId, pantryExpense.id);
  assert.equal(db.getExpenseReturnCandidates().find((row: any) => row.transaction.id === pantryExpense.id)?.remainingPaisa, 50000);
  assert.throws(() => db.softDeleteTransaction(pantryExpense.id, 'Try void expense with active return', admin), /active returns/i);
  const summary = db.getPeriodSummary('2026-12-06', '2026-12-06', 'Expense return check');
  assert.equal(summary.expenseReturnPaisa, 30000);
  assert.equal(summary.periodIncomePaisa, 30000);
  assert.equal(summary.incomeCount, 1);
  assert.equal(summary.incomeByHead.some((row: any) => row.head === 'Cash' && row.totalPaisa === 30000), true);
  assert.equal(summary.closingBalancePaisa, summary.periodIncomePaisa - summary.periodExpensePaisa);
  assert.equal(db.verifyAuditChain().ok, true);
});
