import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const TMP_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'pace-workflow-engine-'));
process.env.PACE_DATA_DIR = TMP_DIR;

const { db } = await import('../server/db');
const { validateEntryInput, validateEmployeeInput, validateRentItemInput } = await import('../server/validation');
const { resolveWorkflowEntry } = await import('../server/workflowEntry');
const { checkWorkflow, BUILTIN_WORKFLOWS } = await import('../src/utils/workflow');

let admin: any; let fund: any; let employee: any; let ictPerson: any; let area: any; let reseller: any; let rentItem: any; let company: any; let product: any;

test.before(async () => {
  admin = await db.bootstrapFirstAdmin({ username: 'admin', displayName: 'Finance Admin', password: 'WorkflowEngine#2026' });
  db.upsertDepartment({ name: 'ICT Operations' }, admin);
  db.upsertDepartment({ name: 'Sylhet Office' }, admin);
  db.upsertDepartment({ name: 'ICT NOC', division: 'ict' }, admin);
  db.upsertHead({ kind: 'income', name: 'Cash' }, admin);
  db.upsertHead({ kind: 'bank', name: 'BRAC Bank' }, admin);
  db.upsertHead({ kind: 'branch', name: 'Zindabazar Branch' }, admin);
  db.upsertHead({ kind: 'expense_method', name: 'Bank Transfer' }, admin);
  db.upsertHead({ kind: 'mobile_banking', name: 'bKash' }, admin);
  fund = db.createFundSource('Operating Fund');
  employee = db.createEmployee(validateEmployeeInput({
    name: 'Rahim Uddin', role: 'Technician', department: 'ICT Operations', branch: 'Sylhet', phone: '01700000000', monthlySalary: '30000', joinedDate: '2026-01-01',
  }), admin);
  ictPerson = db.upsertIctPerson({ department: 'ICT NOC', name: 'Karim Ahmed' }, admin);
  area = db.upsertExpenseArea({ name: 'Sylhet Sadar' }, admin);
  reseller = db.upsertExpenseReseller({ areaId: area.id, name: 'North Zone Reseller' }, admin);
  rentItem = db.createRentItem(validateRentItemInput({ name: 'Sylhet Main Office', department: 'Sylhet Office', monthlyAmount: '15000', urgentAmount: '18000' }), admin);
  company = db.upsertPurchaseCompany({ name: 'Networking Supplier Ltd' }, admin);
  product = db.upsertInventoryProduct({ name: 'Dual Band Router', unit: 'pcs' }, admin);
  const seed = validateEntryInput({ kind: 'income', txDate: '2026-12-01', amount: '1000000', channel: 'Cash', incomeCategory: 'General Income', personName: 'Opening funds', method: 'Cash', fundSourceId: fund.id });
  db.assertListedEntry(seed); db.recordEntry(seed, admin);
});

test.after(async () => {
  await db.ready();
  const raw = (db as any).sqlite?.raw;
  if (raw) { try { raw.exec('PRAGMA wal_checkpoint(TRUNCATE)'); } catch { /* closed */ } try { raw.close(); } catch { /* keep result */ } }
  fs.rmSync(TMP_DIR, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

const category = (systemKey: string) => db.getExpenseCategories().find((c: any) => c.systemKey === systemKey)!;
function save(cat: any, answers: Record<string, unknown>, txDate = '2026-12-05') {
  const input = resolveWorkflowEntry({ kind: 'expense', txDate, categoryId: cat.id, answers }, cat, db.getWorkflowData());
  db.assertListedEntry(input);
  return db.recordEntry(input, admin);
}

test('all seven built-in categories are stored as workflows that pass the definition check', () => {
  for (const [key, wf] of Object.entries(BUILTIN_WORKFLOWS)) {
    assert.doesNotThrow(() => checkWorkflow(JSON.parse(JSON.stringify(wf))), key);
    assert.deepEqual(category(key).workflow, wf, `${key} is seeded from the diagram`);
  }
});

test('built-in workflows follow the diagram rules', () => {
  const pantry = category('office_pantry');
  const tx = save(pantry, { department: 'ICT Operations', fund: fund.id, amount: '200', remarks: 'Tea' });
  assert.equal(tx.categoryGroup, 'office_pantry');
  assert.equal(tx.paymentMethod, 'Cash');
  assert.equal(tx.counterparty, 'Office Pantry');

  const edc = category('edc_project');
  const ict = save(edc, { division: 'ict_division', department: 'ICT NOC', ict_person: ictPerson.id, payVia: 'bank', bankName: 'BRAC Bank', bankBranch: 'Zindabazar Branch', method: 'Bank Transfer', fund: fund.id, amount: '900' });
  assert.equal(ict.employeeId, '');
  assert.equal(ict.counterparty, 'Karim Ahmed');
  assert.equal(ict.expenseDetails?.ictPersonId, ictPerson.id);
  assert.equal(ict.expenseDetails?.ictPersonName, 'Karim Ahmed');
  assert.equal(ict.department, 'ICT NOC');
  const res = save(edc, { division: 'reseller', area: area.id, reseller: reseller.id, payVia: 'cash', fund: fund.id, amount: '300' });
  assert.equal(res.department, 'Area: Sylhet Sadar');
  assert.equal(res.counterparty, 'North Zone Reseller');
  assert.equal(res.expenseDetails?.resellerName, 'North Zone Reseller');
  assert.throws(() => save(edc, { division: 'reseller', area: area.id, reseller: 'not-a-reseller', payVia: 'cash', fund: fund.id, amount: '300' }), /valid option|Choose/i);

  const elec = save(category('electricity'), { department: 'Sylhet Office', payVia: 'mobile', mobileProvider: 'bKash', bill_month: '2026-11', fund: fund.id, amount: '4500' });
  assert.equal(elec.expenseDetails?.billMonthKey, '2026-11');

  const rent = save(category('rent'), { rent_item: rentItem.id, month: '2026-12', rent_type: 'urgent', payVia: 'cash', fund: fund.id, amount: '18000' });
  assert.equal(rent.categoryGroup, 'rent');
  assert.equal(rent.expenseDetails?.rentType, 'urgent');

  // An ad-hoc (urgent) payment is allowed even when the office has no urgent amount preset, with any amount.
  const monthlyOnly = db.createRentItem(validateRentItemInput({ name: 'Zindabazar Office', department: 'Sylhet Office', monthlyAmount: '9000', urgentAmount: '0' }), admin);
  const adhoc = save(category('rent'), { rent_item: monthlyOnly.id, month: '2026-12', rent_type: 'urgent', payVia: 'cash', fund: fund.id, amount: '2500' });
  assert.equal(adhoc.expenseDetails?.rentType, 'urgent');
  assert.equal(adhoc.amountPaisa, 250000);
  const regularOnly = save(category('rent'), { rent_item: monthlyOnly.id, month: '2026-12', rent_type: 'regular', payVia: 'cash', fund: fund.id, amount: '9000' });
  assert.equal(regularOnly.expenseDetails?.rentType, 'regular');

  const salary = save(category('salary'), { department: 'ICT Operations', employee: employee.id, month: '2026-12', payVia: 'cash', fund: fund.id, amount: '30000' });
  assert.equal(salary.categoryGroup, 'salary');

  const stock = save(category('product_purchase'), { company: company.id, products: [{ productId: product.id, quantity: '3', unitPrice: '2500' }], invoice_no: 'INV-9', invoice_date: '2026-12-04', payVia: 'cash', fund: fund.id });
  assert.equal(stock.amountPaisa, 750000);
  assert.equal(db.getInventoryProducts().find((p: any) => p.id === product.id)!.quantityOnHand, 3);

  assert.throws(() => save(category('office_pantry'), { department: 'ICT Operations', payVia: 'bank', fund: fund.id, amount: '100' }), /can only be paid by Cash/);
  assert.throws(() => save(category('loan_issue'), { department: 'Sylhet Office', employee: employee.id, fund: fund.id, amount: '100' }), /valid option|Choose/i);
});

test('a brand-new complex category is created with data only and needs no code', () => {
  const cat = db.createExpenseCategory({ name: 'Spare Parts Purchase' }, admin);
  const updated = db.updateExpenseCategory(cat.id, {
    workflow: {
      effect: 'stock_in',
      steps: [
        { label: 'Office', kind: 'lookup', source: 'departments', role: 'department' },
        { label: 'Supplier', kind: 'lookup', source: 'companies', role: 'company' },
        { label: 'Urgency', kind: 'choice', key: 'urgency', options: ['normal', 'urgent'] },
        { label: 'Urgent reason', kind: 'text', key: 'reason', showWhen: { step: 'urgency', equals: ['urgent'] } },
        { label: 'Items', kind: 'lineItems', role: 'lineItems' },
        { label: 'Payment', kind: 'payment', channels: ['cash', 'bank'] },
        { label: 'Fund source', kind: 'fund' },
        { label: 'Remarks', kind: 'remarks', required: false },
      ],
    },
  }, admin);
  assert.equal(updated.workflow.effect, 'stock_in');
  const base = { office: 'Sylhet Office', supplier: company.id, urgency: 'normal', items: [{ productId: product.id, quantity: '2', unitPrice: '100' }], payVia: 'cash', fund_source: fund.id };

  const normal = save(updated, base);
  assert.equal(normal.subCategory, 'Spare Parts Purchase');
  assert.equal(normal.department, 'Sylhet Office');
  assert.equal(normal.amountPaisa, 20000);
  assert.equal(db.getInventoryProducts().find((p: any) => p.id === product.id)!.quantityOnHand, 5);
  assert.ok(normal.expenseDetails?.customFields?.some((f: any) => f.key === 'urgency' && f.value === 'normal'));

  assert.throws(() => save(updated, { ...base, urgency: 'urgent' }), /urgent reason/i);
  assert.ok(save(updated, { ...base, urgency: 'urgent', reason: 'Outage' }));
  assert.throws(() => save(updated, { ...base, payVia: 'mobile' }), /can only be paid by Cash or Bank/);
});

test('workflow definitions with broken rules are refused', () => {
  const base = { effect: 'none', steps: [{ label: 'Office', kind: 'lookup', source: 'departments', role: 'department' }, { label: 'Fund source', kind: 'fund' }, { label: 'Amount', kind: 'amount' }] };
  assert.doesNotThrow(() => checkWorkflow(base));
  assert.throws(() => checkWorkflow({ ...base, steps: base.steps.slice(0, 1) }), /Fund source/);
  assert.throws(() => checkWorkflow({ ...base, effect: 'salary' }), /Employee/);
  assert.throws(() => checkWorkflow({ ...base, steps: [{ label: 'Person', kind: 'lookup', source: 'employees', filterBy: { step: 'later', match: 'department' } }, ...base.steps] }), /before it/);
  assert.throws(() => checkWorkflow({ ...base, steps: [{ label: 'Office', kind: 'lookup', source: 'departments', role: 'department' }, { label: 'Office two', kind: 'lookup', source: 'departments', role: 'department' }, base.steps[1], base.steps[2]] }), /Only one step/);
  assert.throws(() => db.updateExpenseCategory(category('salary').id, { workflow: { ...BUILTIN_WORKFLOWS.salary, effect: 'none' } }, admin), /keep their save-time effect/);
});

test('payroll summary shows what is payable and what the employee still owes', () => {
  const before = db.getEmployeePayrollSummary(employee.id, '2027-01');
  assert.equal(before.monthlySalaryPaisa, 3000000);
  assert.equal(before.remainingPaisa, 3000000);
  assert.deepEqual(before.loans, []);
  save(category('salary'), { department: 'ICT Operations', employee: employee.id, month: '2027-01', payVia: 'cash', fund: fund.id, amount: '10000' }, '2027-01-05');
  const loan = db.issueLoan({ employeeId: employee.id, issuedDate: '2027-01-06', principalPaisa: 500000, monthlyInstallmentPaisa: 100000, paymentMethod: 'Cash', referenceNo: '', department: 'ICT Operations', head: 'ICT Operations', fundSourceId: fund.id, purpose: 'Test loan' }, admin);
  const after = db.getEmployeePayrollSummary(employee.id, '2027-01');
  assert.equal(after.paidPaisa, 1000000);
  assert.equal(after.remainingPaisa, 2000000);
  assert.equal(after.loans.length, 1);
  assert.equal(after.loanRemainingPaisa, 500000);
  assert.equal(after.loans[0].loanNo, loan.loan.loanNo);
  assert.throws(() => db.getEmployeePayrollSummary(employee.id, 'January'), /Month must look like/);
  assert.throws(() => db.getEmployeePayrollSummary('missing', '2027-01'), /not found/i);
});

test('ICT Division people are not employees, and only appear under their own ICT department', () => {
  assert.equal(db.getEmployees().some((e: any) => e.name === 'Karim Ahmed'), false);
  const other = db.upsertDepartment({ name: 'ICT Support', division: 'ict' }, admin);
  assert.ok(other);
  const stranger = db.upsertIctPerson({ department: 'ICT Support', name: 'Selim Hossain' }, admin);
  const edc = category('edc_project');
  const base = { division: 'ict_division', payVia: 'cash', fund: fund.id, amount: '500' };
  // A person of another ICT department cannot be paid under this one.
  assert.throws(() => save(edc, { ...base, department: 'ICT NOC', ict_person: stranger.id }), /valid option|Choose/i);
  assert.ok(save(edc, { ...base, department: 'ICT Support', ict_person: stranger.id }));
  // Regular departments cannot hold ICT people, and employees are not accepted in their place.
  assert.throws(() => db.upsertIctPerson({ department: 'ICT Operations', name: 'Someone' }, admin), /ICT Division department/);
  assert.throws(() => save(edc, { ...base, department: 'ICT NOC', ict_person: employee.id }), /valid option|Choose/i);
  // An archived person disappears from the entry form.
  db.updateIctPerson(stranger.id, { active: false }, admin);
  assert.throws(() => save(edc, { ...base, department: 'ICT Support', ict_person: stranger.id }), /valid option|Choose/i);
  // Renaming the department keeps its people attached.
  const noc = db.getDepartments().find((d: any) => d.name === 'ICT NOC')!;
  db.renameDepartment(noc.id, { name: 'ICT Network Operations' }, admin);
  assert.equal(db.getIctPeople().find((p: any) => p.id === ictPerson.id)?.department, 'ICT Network Operations');
  db.renameDepartment(noc.id, { name: 'ICT NOC' }, admin);
});

test('ICT Division uses its own departments, never the regular offices', () => {
  const edc = category('edc_project');
  const base = { division: 'ict_division', payVia: 'cash', fund: fund.id, amount: '500' };
  assert.ok(save(edc, { ...base, department: 'ICT NOC', ict_person: ictPerson.id }));
  assert.throws(() => save(edc, { ...base, department: 'ICT Operations', ict_person: ictPerson.id }), /valid option|Choose/i);
  // The regular department list no longer offers ICT Division departments.
  assert.throws(() => save(category('office_pantry'), { department: 'ICT NOC', fund: fund.id, amount: '100' }), /valid option|Choose/i);
  const deptStep = category('edc_project').workflow.steps.find((s: any) => s.key === 'department');
  assert.equal(deptStep?.source, 'ictDepartments');
});

test('an EDC Project workflow saved with the old Employee step is upgraded to the ICT people step', () => {
  const edc = category('edc_project');
  const old = JSON.parse(JSON.stringify(edc.workflow));
  const step = old.steps.find((s: any) => s.key === 'ict_person');
  Object.assign(step, { key: 'employee', label: 'Employee', source: 'employees', role: 'employee' });
  (db as any).sqlite.run('UPDATE expense_categories SET workflow_json = ? WHERE id = ?', [JSON.stringify(old), edc.id]);
  (db as any).migrateIctPersonStep();
  const upgraded = category('edc_project').workflow.steps.find((s: any) => s.role === 'ictPerson');
  assert.equal(upgraded?.source, 'ictPeople');
  assert.equal(category('edc_project').workflow.steps.some((s: any) => s.role === 'employee'), false);
  assert.ok(save(category('edc_project'), { division: 'ict_division', department: 'ICT NOC', ict_person: ictPerson.id, payVia: 'cash', fund: fund.id, amount: '100' }));
});

test('employees can never be placed in an ICT Division department', () => {
  const input = validateEmployeeInput({ name: 'Test Person', role: 'Tech', department: 'ICT NOC', branch: 'Sylhet', phone: '01900000000', monthlySalary: '10000', joinedDate: '2026-01-01' });
  assert.throws(() => db.createEmployee(input, admin), /ICT Division departments are for ICT Division people/);
  assert.throws(() => db.updateEmployee(employee.id, { department: 'ICT NOC' }, admin), /ICT Division departments are for ICT Division people/);
  assert.ok(db.updateEmployee(employee.id, { department: 'Sylhet Office' }, admin));
  db.updateEmployee(employee.id, { department: 'ICT Operations' }, admin);
});
