import { toPaisa } from '../src/utils/money';
import { categoryGroupOf, isBankChannel } from '../src/utils/ledger';
import type { EmployeeDocumentCategory, ExpenseEntryDetails, ExpenseCustomFieldValue, ProductPurchaseLine, RentCategory, TxCategoryGroup, ExpenseCategoryFieldType } from '../src/types';

export function decodeBase64Payload(raw: string): Buffer {
  const s = String(raw || '').trim().replace(/^data:[^;]+;base64,/, '');
  if (!s || s.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(s)) {
    throw new Error('Invalid base64 payload.');
  }
  const buf = Buffer.from(s, 'base64');
  if (!buf.length) throw new Error('Empty file payload.');
  return buf;
}

export function isIsoDate(s: unknown): s is string {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export interface ValidatedTxInput {
  kind: 'income' | 'expense';
  txDate: string;
  amountPaisa: number;
  department: string;
  departmentReview?: boolean;
  head: string;
  subCategory: string;
  paymentMethod: string;
  referenceNo: string;
  counterparty: string;
  counterpartyPhone: string;
  purpose: string;
  notes: string;
  fundedByTxId?: string;
  relatedTxId?: string;
  employeeId?: string;
  employeeName?: string;
  categoryGroup?: TxCategoryGroup;
  expenseDetails?: ExpenseEntryDetails;
  fundSourceId: string;
  reason?: string;
}

function cleanStr(v: unknown, max: number): string {
  return String(v ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim().slice(0, max);
}

function parsePaisaField(paisaVal: unknown, strVal: unknown, allowZero = false): number | null {
  let out: number | null = null;
  if (typeof paisaVal === 'number' && Number.isSafeInteger(paisaVal)) {
    out = paisaVal;
  } else if (strVal !== undefined && strVal !== '') {
    out = toPaisa(strVal as string | number);
  } else if (allowZero) {
    out = 0;
  }
  if (out === null) return null;
  if (allowZero ? out < 0 : out <= 0) return null;
  if (out > 10_000_000_000) return null;
  return out;
}

/** An optional money field: absent means 0, but a value that is present and negative/invalid is rejected, never zeroed. */
function optionalPaisa(paisaVal: unknown, strVal: unknown, label: string): number {
  const absent = (paisaVal === undefined || paisaVal === null || paisaVal === '') && (strVal === undefined || strVal === null || strVal === '');
  if (absent) return 0;
  const parsed = parsePaisaField(paisaVal, strVal, true);
  if (parsed === null) throw new Error(`${label} must be a valid amount of ৳0.00 or more. Negative values are not allowed.`);
  return parsed;
}

export function validateTransactionInput(body: any, isEdit: boolean, skipAuditReason = false): ValidatedTxInput {
  if (!body || typeof body !== 'object') throw new Error('Invalid transaction payload.');
  const kind = body.kind;
  if (kind !== 'income' && kind !== 'expense') throw new Error('Transaction type must be income or expense.');
  if (!isIsoDate(body.txDate)) throw new Error('Valid transaction date (YYYY-MM-DD) is required.');

  const amountPaisa = parsePaisaField(body.amountPaisa, body.amount, false);
  if (!amountPaisa) {
    throw new Error('Amount must be greater than ৳0.00 and within valid limits.');
  }

  // Income has no department: it belongs to a channel. Only expenses are charged to a department.
  const department = cleanStr(body.department, 80);
  if (kind === 'expense' && !department) throw new Error('Department is required.');

  const head = cleanStr(body.head, 80) || department;
  if (!head) throw new Error(kind === 'income' ? 'Income source channel is required.' : 'Expense office/head is required.');

  const subCategory = cleanStr(body.subCategory, 80);
  if (!subCategory) throw new Error('Transaction category is required.');
  const paymentMethod = cleanStr(body.paymentMethod, 60);
  if (!paymentMethod) throw new Error('Payment method is required.');
  const referenceNo = cleanStr(body.referenceNo, 80);
  const counterparty = cleanStr(body.counterparty, 120);
  if (!counterparty) {
    throw new Error(kind === 'income' ? 'Sender / source person is required.' : 'Payee / vendor / where spent is required.');
  }
  const counterpartyPhone = cleanStr(body.counterpartyPhone, 40);
  const purpose = cleanStr(body.purpose, 400);
  const notes = cleanStr(body.notes, 1000);
  const fundedByTxId = cleanStr(body.fundedByTxId, 64) || undefined;
  const employeeId = cleanStr(body.employeeId, 64) || undefined;
  const employeeName = cleanStr(body.employeeName, 120) || undefined;
  const validGroups: TxCategoryGroup[] = ['general', 'salary', 'salary_advance', 'loan_issue', 'loan_repayment', 'rent', 'expense_return', 'edc_project', 'office_pantry', 'electricity', 'product_purchase'];
  const categoryGroup = validGroups.includes(body.categoryGroup) ? (body.categoryGroup as TxCategoryGroup) : 'general';
  const fundSourceId = cleanStr(body.fundSourceId, 64);
  if (!fundSourceId) throw new Error('Select the fund source for this transaction.');

  let reason: string | undefined;
  if (isEdit && !skipAuditReason) {
    reason = cleanStr(body.reason, 300);
    if (!reason || reason.length < 3) {
      throw new Error('Every edit requires a short reason (at least 3 characters) for the audit log.');
    }
  } else if (isEdit) {
    reason = cleanStr(body.reason, 300) || undefined;
  }

  return {
    kind,
    txDate: body.txDate,
    amountPaisa,
    department,
    departmentReview: false,
    head,
    subCategory,
    paymentMethod,
    referenceNo,
    counterparty,
    counterpartyPhone,
    purpose,
    notes,
    fundedByTxId,
    relatedTxId: cleanStr(body.relatedTxId, 64) || undefined,
    employeeId,
    employeeName,
    categoryGroup,
    fundSourceId,
    reason,
  };
}

export interface ValidatedEntryInput {
  kind: 'income' | 'expense';
  txDate: string;
  amountPaisa: number;
  remarks: string;
  // income
  channel: string;
  bankName: string;
  bankBranch: string;
  incomeCategory: string;
  method: string;
  // expense
  department: string;
  category: string;
  categoryGroup: 'general' | 'salary' | 'salary_advance' | 'loan_issue' | 'loan_repayment' | 'rent' | 'expense_return' | 'edc_project' | 'office_pantry' | 'electricity' | 'product_purchase';
  loanId: string;
  originalExpenseId: string;
  employeeId: string;
  personName: string;
  rentItemId: string;
  monthKey: string;
  payVia: '' | 'cash' | 'bank' | 'mobile';
  mobileBanking: string;
  fundSourceId: string;
  expenseDetails?: ExpenseEntryDetails;
  /** Set only by the workflow engine, which has already checked every answer against the category's rules and master lists. */
  workflowValidated?: boolean;
}

const EXPENSE_FLOW_GROUPS = new Set(['edc_project', 'salary', 'office_pantry', 'electricity', 'rent', 'product_purchase', 'loan_issue']);
const isMonthKey = (value: string) => /^\d{4}-(0[1-9]|1[0-2])$/.test(value);

/**
 * Validates the diagram-driven Income / Expense wizard. Income retains the three established paths;
 * the Expense side is now a fixed six-category flow with typed, server-validated metadata.
 */
export function validateEntryInput(body: any): ValidatedEntryInput {
  if (!body || typeof body !== 'object') throw new Error('Invalid entry payload.');
  const kind = body.kind;
  if (kind !== 'income' && kind !== 'expense') throw new Error('Entry type must be income or expense.');
  if (!isIsoDate(body.txDate)) throw new Error('Valid date (YYYY-MM-DD) is required.');
  const amountPaisa = parsePaisaField(body.amountPaisa, body.amount, false);
  if (!amountPaisa) throw new Error('Amount must be greater than ৳0.00 and within valid limits.');
  const remarks = cleanStr(body.remarks, 400);
  const monthKeyRaw = cleanStr(body.monthKey, 7);
  if (monthKeyRaw && !isMonthKey(monthKeyRaw)) throw new Error('Valid month (YYYY-MM) is required.');
  const monthKey = monthKeyRaw || body.txDate.slice(0, 7);
  const fundSourceId = cleanStr(body.fundSourceId, 64);
  if (!fundSourceId) throw new Error(kind === 'income' ? 'Select the fund source that received this money.' : 'Select the fund source this was paid from.');

  const base = {
    kind, txDate: body.txDate as string, amountPaisa, remarks, monthKey, fundSourceId,
    channel: '', bankName: '', bankBranch: '', incomeCategory: '', method: '', department: '', category: '',
    categoryGroup: 'general' as ValidatedEntryInput['categoryGroup'], loanId: '', originalExpenseId: '',
    employeeId: '', personName: '', rentItemId: '', payVia: '' as ValidatedEntryInput['payVia'], mobileBanking: '',
  };

  if (kind === 'income') {
    const categoryGroup = body.categoryGroup === 'loan_repayment'
      ? 'loan_repayment'
      : body.categoryGroup === 'expense_return' ? 'expense_return' : 'general';
    const method = cleanStr(body.method, 60);
    const loanId = cleanStr(body.loanId, 64);
    const originalExpenseId = cleanStr(body.originalExpenseId, 64);
    const employeeId = cleanStr(body.employeeId, 64);
    const personName = cleanStr(body.personName, 120);
    if (categoryGroup === 'loan_repayment') {
      if (!employeeId || !loanId) throw new Error('Select the employee and the specific outstanding loan being repaid.');
      if (!method) throw new Error('Select the repayment method.');
      return { ...base, incomeCategory: 'Loan Repayment', method, categoryGroup, loanId, employeeId, personName };
    }
    const channel = cleanStr(body.channel, 80);
    if (!channel) throw new Error('Select the income channel.');
    const bankName = cleanStr(body.bankName, 80);
    if (isBankChannel(channel) && !bankName) throw new Error('Bank name is required for a bank channel.');
    const bankBranch = cleanStr(body.bankBranch, 80);
    if (isBankChannel(channel) && !bankBranch) throw new Error('Bank branch is required for a bank channel.');
    const mobileBanking = cleanStr(body.mobileBanking, 60);
    const isMobile = /mobile|b\s*kash|nagad|rocket|upay|tap/i.test(channel);
    const resolvedMethod = isBankChannel(channel) ? method : isMobile ? mobileBanking : 'Cash';
    if (isBankChannel(channel) && !resolvedMethod) throw new Error('Select the banking method (ATM, Cheque or Bank Transfer).');
    if (isMobile && !mobileBanking) throw new Error('Select the mobile banking service (bKash, Nagad, Rocket...).');
    if (!employeeId && !personName) throw new Error('Select who sent the money.');
    if (categoryGroup === 'expense_return' && !originalExpenseId) throw new Error('Select the original expense being returned.');
    return {
      ...base, channel, bankName: isBankChannel(channel) ? bankName : '', bankBranch: isBankChannel(channel) ? bankBranch : '',
      incomeCategory: categoryGroup === 'expense_return' ? 'Expense Return' : 'General Income', method: resolvedMethod,
      mobileBanking: isMobile ? mobileBanking : '', categoryGroup, originalExpenseId, loanId, employeeId, personName,
    };
  }

  const category = cleanStr(body.category || body.expenseCategory, 80);
  if (!category) throw new Error('Choose an expense category.');
  const validExpenseGroups: TxCategoryGroup[] = ['general', 'salary', 'salary_advance', 'loan_issue', 'loan_repayment', 'rent', 'expense_return', 'edc_project', 'office_pantry', 'electricity', 'product_purchase'];
  const categoryGroup = validExpenseGroups.includes(body.categoryGroup) ? body.categoryGroup as ValidatedEntryInput['categoryGroup'] : categoryGroupOf(category) as ValidatedEntryInput['categoryGroup'];
  const detailsRaw = body.expenseDetails && typeof body.expenseDetails === 'object' ? body.expenseDetails : {};
  const employeeId = cleanStr(body.employeeId, 64);
  const personName = cleanStr(body.personName, 120);
  const rentItemId = cleanStr(body.rentItemId, 64);
  const departmentRaw = cleanStr(body.department, 80);
  const bankName = cleanStr(body.bankName, 80);
  const bankBranch = cleanStr(body.bankBranch, 80);
  const rawMethod = cleanStr(body.method, 60);
  const mobileBanking = cleanStr(body.mobileBanking, 60);
  // Older entry clients did not send payVia. Infer their channel from the explicit bank/mobile fields,
  // otherwise retain their historical Cash default. Reject unsupported values when a client did send one.
  const suppliedPayVia = cleanStr(body.payVia, 20).toLowerCase();
  if (suppliedPayVia && !['cash', 'bank', 'mobile'].includes(suppliedPayVia)) {
    throw new Error('Choose Cash, Bank or Mobile Banking.');
  }
  const payVia: NonNullable<ValidatedEntryInput['payVia']> = suppliedPayVia
    ? suppliedPayVia as NonNullable<ValidatedEntryInput['payVia']>
    : bankName ? 'bank' : mobileBanking ? 'mobile' : 'cash';
  if (categoryGroup === 'office_pantry' && payVia !== 'cash') throw new Error('Office Pantry Expenses can only be paid by Cash as specified in the expense workflow.');
  if (payVia === 'bank') {
    if (!bankName) throw new Error('Select the bank.');
    if (!bankBranch) throw new Error('Select the bank branch.');
    if (!rawMethod) throw new Error('Select the banking method (ATM, Cheque, Bank Transfer...).');
  }
  if (payVia === 'mobile' && !mobileBanking) throw new Error('Select the mobile banking service (bKash, Nagad, Rocket...).');
  const method = payVia === 'cash' ? 'Cash' : payVia === 'mobile' ? mobileBanking : rawMethod;

  let department = departmentRaw;
  let employee = employeeId;
  let counterparty = personName;
  let resolvedRentItemId = rentItemId;
  let resolvedMonthKey = monthKey;
  const categoryId = cleanStr(detailsRaw.categoryId, 64);
  const categorySystemKey = cleanStr(detailsRaw.categorySystemKey, 40);
  const rawCustomFields = Array.isArray(detailsRaw.customFields) ? detailsRaw.customFields.slice(0, 30) : [];
  const customFields: ExpenseCustomFieldValue[] = rawCustomFields.map((item: any) => ({
    key: cleanStr(item?.key, 40),
    label: cleanStr(item?.label, 80),
    type: cleanStr(item?.type, 20) as ExpenseCategoryFieldType,
    value: cleanStr(item?.value, 500),
    ...(item?.displayValue !== undefined ? { displayValue: cleanStr(item.displayValue, 160) } : {}),
  }));
  let expenseDetails: ExpenseEntryDetails = {
    expenseType: category,
    ...(categoryId ? { categoryId } : {}),
    ...(categorySystemKey ? { categorySystemKey: categorySystemKey as ExpenseEntryDetails['categorySystemKey'] } : {}),
    ...(customFields.length ? { customFields } : {}),
  };

  if (EXPENSE_FLOW_GROUPS.has(categoryGroup)) {
    switch (categoryGroup) {
      case 'edc_project': {
        const division = detailsRaw.division === 'reseller' ? 'reseller' : detailsRaw.division === 'ict_division' ? 'ict_division' : '';
        if (!division) throw new Error('Choose ICT Division or Reseller under EDC Project.');
        if (division === 'ict_division') {
          const ictPersonId = cleanStr(detailsRaw.ictPersonId, 64);
          const ictPersonName = cleanStr(detailsRaw.ictPersonName || personName, 120);
          if (!department || !ictPersonId || !ictPersonName) throw new Error('Select the ICT Division department and a person listed under that department.');
          counterparty = ictPersonName;
          employee = '';
          expenseDetails = { ...expenseDetails, division, ictPersonId, ictPersonName };
        } else {
          const areaId = cleanStr(detailsRaw.areaId, 64);
          const areaName = cleanStr(detailsRaw.areaName, 100);
          const resellerId = cleanStr(detailsRaw.resellerId, 64);
          const resellerName = cleanStr(detailsRaw.resellerName || personName, 120);
          if (!areaId || !areaName || !resellerId || !resellerName) throw new Error('Select the area and a reseller listed under that area.');
          department = `Area: ${areaName}`;
          counterparty = resellerName;
          employee = '';
          expenseDetails = { ...expenseDetails, division, areaId, areaName, resellerId, resellerName };
        }
        if (division === 'ict_division') expenseDetails = { ...expenseDetails, division };
        break;
      }
      case 'salary':
        if (!department || !employee) throw new Error('Select the department and an employee assigned to that department.');
        break;
      case 'loan_issue':
        if (!department || !employee) throw new Error('Select a department and an employee from that department for the loan.');
        counterparty = personName || counterparty;
        break;
      case 'office_pantry':
        if (!department) throw new Error('Select the department / office for the pantry expense.');
        counterparty = 'Office Pantry';
        employee = '';
        break;
      case 'electricity': {
        if (!department) throw new Error('Select the office for the electricity bill.');
        const billMonthKey = cleanStr(detailsRaw.billMonthKey || monthKey, 7);
        if (!isMonthKey(billMonthKey)) throw new Error('Choose a valid electricity bill month.');
        resolvedMonthKey = billMonthKey;
        counterparty = department;
        expenseDetails = { ...expenseDetails, billMonthKey };
        break;
      }
      case 'rent': {
        if (!resolvedRentItemId) throw new Error('Select an office from the Rent list.');
        const rentType = detailsRaw.rentType === 'urgent' ? 'urgent' : 'regular';
        expenseDetails = { ...expenseDetails, rentType };
        counterparty = personName || department || 'Office Rent';
        break;
      }
      case 'product_purchase': {
        const companyId = cleanStr(detailsRaw.companyId, 64);
        const companyName = cleanStr(detailsRaw.companyName, 120);
        const invoiceNo = cleanStr(detailsRaw.invoiceNo, 80);
        const invoiceDate = cleanStr(detailsRaw.invoiceDate, 10);
        if (!companyId || !companyName) throw new Error('Select the supplier company.');
        if (!invoiceNo) throw new Error('Enter the supplier invoice number.');
        if (!isIsoDate(invoiceDate)) throw new Error('Enter a valid invoice date.');
        if (!Array.isArray(detailsRaw.productItems) || detailsRaw.productItems.length < 1 || detailsRaw.productItems.length > 100) {
          throw new Error('Add at least one product purchase line (up to 100 lines).');
        }
        const productItems: ProductPurchaseLine[] = detailsRaw.productItems.map((line: any, index: number) => {
          const productId = cleanStr(line?.productId, 64);
          const productName = cleanStr(line?.productName, 120);
          const unit = cleanStr(line?.unit, 24) || 'pcs';
          const quantity = Number(line?.quantity);
          const unitPricePaisa = parsePaisaField(line?.unitPricePaisa, line?.unitPrice, true);
          if (!productId || !productName) throw new Error(`Select a product on line ${index + 1}.`);
          if (!Number.isSafeInteger(quantity) || quantity <= 0 || quantity > 1_000_000) throw new Error(`Enter a whole-number quantity greater than zero on line ${index + 1}.`);
          if (unitPricePaisa === null || unitPricePaisa <= 0) throw new Error(`Enter a valid unit price on line ${index + 1}.`);
          const totalPaisa = quantity * unitPricePaisa;
          if (!Number.isSafeInteger(totalPaisa) || totalPaisa <= 0) throw new Error(`The total on line ${index + 1} is outside the supported range.`);
          return { productId, productName, unit, quantity, unitPricePaisa, totalPaisa };
        });
        const lineTotal = productItems.reduce((sum, line) => sum + line.totalPaisa, 0);
        if (!Number.isSafeInteger(lineTotal) || lineTotal !== amountPaisa) throw new Error('Product purchase amount must equal the sum of all product line totals.');
        department = 'Product Purchase';
        counterparty = companyName;
        employee = '';
        expenseDetails = { ...expenseDetails, companyId, companyName, invoiceNo, invoiceDate, productItems };
        break;
      }
    }
  } else if (categorySystemKey === 'custom' && categoryId) {
    // Custom categories are driven entirely by their saved field definitions.
    const departmentField = customFields.find((field) => field.type === 'department');
    const employeeField = customFields.find((field) => field.type === 'employee');
    department = departmentField?.value || department;
    employee = employeeField?.value || employee;
    counterparty = employeeField?.displayValue || personName || department || category;
    if (!department) throw new Error('Complete the configured Department field for this expense category.');
  } else {
    // Compatibility for older clients and historic Salary Advance / Loan records.
    if (!department) throw new Error('Department is required.');
    if (categoryGroup === 'rent') {
      if (!rentItemId) throw new Error('Select the rent item being paid.');
    } else if (categoryGroup === 'general') {
      if (!employee && !personName) throw new Error('Select an employee or type a name.');
    } else if (!employee) {
      throw new Error(`Select an employee for ${category}. A typed name cannot update payroll / loan records.`);
    }
  }

  if (categoryGroup === 'salary' || categoryGroup === 'rent') {
    if (!isMonthKey(resolvedMonthKey)) throw new Error('Choose the month this payment is for.');
  }
  if (categoryGroup === 'salary') {
    if (!department || !employee) throw new Error('Select the department and employee for Salary.');
  }
  if (categoryGroup === 'rent') {
    if (!resolvedRentItemId) throw new Error('Select a rent item from the Rent list.');
  }

  return {
    ...base, department, category, categoryGroup, employeeId: employee, personName: counterparty,
    rentItemId: resolvedRentItemId, monthKey: resolvedMonthKey, method, payVia, bankName: payVia === 'bank' ? bankName : '',
    bankBranch: payVia === 'bank' ? bankBranch : '', mobileBanking: payVia === 'mobile' ? mobileBanking : '', expenseDetails,
  };
}

export function validateEmployeeInput(body: any, isEdit = false) {
  if (!body || typeof body !== 'object') throw new Error('Invalid employee payload.');
  const name = cleanStr(body.name, 100);
  if (!isEdit && (!name || name.length < 2)) throw new Error('Employee full name is required.');
  const role = cleanStr(body.role, 80);
  const department = cleanStr(body.department, 80);
  const branch = cleanStr(body.branch, 80);
  if (!isEdit && !role) throw new Error('Employee role or designation is required.');
  const phone = cleanStr(body.phone, 40);
  const email = cleanStr(body.email, 120);
  const joinedDate = body.joinedDate && isIsoDate(body.joinedDate) ? body.joinedDate : '';
  const notes = cleanStr(body.notes, 500);
  const code = cleanStr(body.code, 32);

  let monthlySalaryPaisa: number | undefined;
  if (body.monthlySalaryPaisa !== undefined || body.monthlySalary !== undefined) {
    const parsed = parsePaisaField(body.monthlySalaryPaisa, body.monthlySalary, true);
    if (parsed === null) throw new Error('Monthly salary must be ৳0.00 or more. Negative values are not allowed.');
    monthlySalaryPaisa = parsed;
  }

  let loanLimitPaisa: number | undefined;
  if (body.loanLimitPaisa !== undefined || body.loanLimit !== undefined) {
    const parsed = parsePaisaField(body.loanLimitPaisa, body.loanLimit, true);
    if (parsed === null) throw new Error('Loan limit must be ৳0.00 or more. Negative values are not allowed.');
    loanLimitPaisa = parsed;
  }

  const optField = (key: string, max: number): string | undefined =>
    body[key] !== undefined ? cleanStr(body[key], max) : (isEdit ? undefined : '');

  let dateOfBirth: string | undefined;
  if (body.dateOfBirth !== undefined) {
    const rawDob = cleanStr(body.dateOfBirth, 10);
    if (rawDob && !isIsoDate(rawDob)) throw new Error('Invalid date of birth (use YYYY-MM-DD).');
    dateOfBirth = rawDob;
  } else if (!isEdit) {
    dateOfBirth = '';
  }

  return {
    name,
    role: role || '',
    department: department || '',
    branch: branch || '',
    phone,
    email,
    joinedDate: String(joinedDate),
    notes,
    code,
    monthlySalaryPaisa,
    loanLimitPaisa,
    active: body.active !== undefined ? Boolean(body.active) : undefined,
    photoUrl: body.photoUrl !== undefined ? String(body.photoUrl || '') : undefined,
    nidNumber: optField('nidNumber', 40),
    passportNumber: optField('passportNumber', 40),
    tinNumber: optField('tinNumber', 40),
    dateOfBirth,
    bloodGroup: optField('bloodGroup', 16),
    fatherName: optField('fatherName', 100),
    motherName: optField('motherName', 100),
    presentAddress: optField('presentAddress', 250),
    permanentAddress: optField('permanentAddress', 250),
    emergencyContactName: optField('emergencyContactName', 100),
    emergencyContactPhone: optField('emergencyContactPhone', 40),
    emergencyContactRelation: optField('emergencyContactRelation', 60),
    bankName: optField('bankName', 100),
    bankAccountNo: optField('bankAccountNo', 60),
    bkashNagadNo: optField('bkashNagadNo', 40),
  };
}

/**
 * Build a true PATCH payload for employee updates. The validator also serves POST
 * create requests, so its normalized result contains empty strings for omitted
 * optional fields. Do not pass those defaults through to UPDATE: an omitted field
 * must preserve the database value, while an explicitly submitted empty string may
 * intentionally clear it.
 */
export function employeePatchFromRequest(body: any, validated: ReturnType<typeof validateEmployeeInput>) {
  return {
    ...validated,
    name: body?.name !== undefined ? validated.name : undefined,
    role: body?.role !== undefined ? validated.role : undefined,
    department: body?.department !== undefined ? validated.department : undefined,
    branch: body?.branch !== undefined ? validated.branch : undefined,
    phone: body?.phone !== undefined ? validated.phone : undefined,
    email: body?.email !== undefined ? validated.email : undefined,
    joinedDate: body?.joinedDate !== undefined ? validated.joinedDate : undefined,
    notes: body?.notes !== undefined ? validated.notes : undefined,
  };
}

const VALID_DOC_CATEGORIES = new Set<EmployeeDocumentCategory>([
  'photo',
  'nid_front',
  'nid_back',
  'passport',
  'cv',
  'contract',
  'certificate',
  'other',
]);

export function validateEmployeeDocumentInput(body: any) {
  if (!body || typeof body !== 'object') throw new Error('Invalid document payload.');
  const rawCategory = cleanStr(body.category, 32) as EmployeeDocumentCategory;
  if (!VALID_DOC_CATEGORIES.has(rawCategory)) {
    throw new Error('Select a valid document category.');
  }
  const title = cleanStr(body.title, 120);
  if (!title) throw new Error('Document title is required.');
  const fileData = String(body.fileData || '').trim();
  if (!fileData) throw new Error('Select a photo or PDF file to upload.');
  const fileName = cleanStr(body.fileName, 120) || 'document';
  const notes = cleanStr(body.notes, 300);
  return {
    category: rawCategory,
    title,
    fileData,
    fileName,
    notes,
  };
}

export function validateSalaryPayInput(body: any) {
  if (!body || typeof body !== 'object') throw new Error('Invalid salary payment payload.');
  const employeeId = cleanStr(body.employeeId, 64);
  if (!employeeId) throw new Error('Employee is required.');
  const monthKey = cleanStr(body.monthKey, 7);
  if (!/^\d{4}-\d{2}$/.test(monthKey)) throw new Error('Valid salary month (YYYY-MM) is required.');
  if (!isIsoDate(body.paidDate)) throw new Error('Valid payment date (YYYY-MM-DD) is required.');

  const baseSalaryPaisa = optionalPaisa(body.baseSalaryPaisa, body.baseSalary, 'Base salary');
  const bonusPaisa = optionalPaisa(body.bonusPaisa, body.bonus, 'Bonus');
  const otherDeductionPaisa = optionalPaisa(body.otherDeductionPaisa, body.otherDeduction, 'Other deduction');
  const payAmountPaisa = body.payAmountPaisa !== undefined || body.payAmount !== undefined
    ? parsePaisaField(body.payAmountPaisa, body.payAmount, true)
    : undefined;

  if (payAmountPaisa === null) throw new Error('Invalid salary payment amount.');

  const paymentMethod = cleanStr(body.paymentMethod, 60);
  if (!paymentMethod) throw new Error('Payment method is required.');
  const referenceNo = cleanStr(body.referenceNo, 80);
  const department = cleanStr(body.department, 80);
  if (!department) throw new Error('Department is required.');
  const head = cleanStr(body.head, 80) || department;
  const fundSourceId = cleanStr(body.fundSourceId, 64);
  if (!fundSourceId) throw new Error('Select the funding source for salary payment.');
  const notes = cleanStr(body.notes, 400);

  return {
    employeeId,
    monthKey,
    paidDate: body.paidDate,
    baseSalaryPaisa,
    bonusPaisa,
    otherDeductionPaisa,
    payAmountPaisa,
    paymentMethod,
    referenceNo,
    department,
    head,
    fundSourceId,
    notes,
  };
}

export function validateSalaryAdvanceInput(body: any) {
  if (!body || typeof body !== 'object') throw new Error('Invalid salary advance payload.');
  const employeeId = cleanStr(body.employeeId, 64);
  if (!employeeId) throw new Error('Employee is required.');
  if (!isIsoDate(body.issuedDate)) throw new Error('Valid advance date (YYYY-MM-DD) is required.');
  const monthKey = cleanStr(body.monthKey, 7) || body.issuedDate.slice(0, 7);
  if (!/^\d{4}-\d{2}$/.test(monthKey)) throw new Error('Valid payroll month (YYYY-MM) is required.');
  const amountPaisa = parsePaisaField(body.amountPaisa, body.amount, false);
  if (!amountPaisa) throw new Error('Advance amount must be greater than ৳0.00.');
  const department = cleanStr(body.department, 80);
  if (!department) throw new Error('Department is required.');
  const fundSourceId = cleanStr(body.fundSourceId, 64);
  if (!fundSourceId) throw new Error('Select the funding source for this advance.');
  const paymentMethod = cleanStr(body.paymentMethod, 60);
  if (!paymentMethod) throw new Error('Payment method is required.');
  const purpose = cleanStr(body.purpose, 400);
  if (!purpose || purpose.length < 3) throw new Error('Reason for the salary advance is required.');
  return { employeeId, issuedDate: body.issuedDate, monthKey, amountPaisa, department, fundSourceId, paymentMethod, purpose };
}

export function validateLoanIssueInput(body: any) {
  if (!body || typeof body !== 'object') throw new Error('Invalid loan payload.');
  const employeeId = cleanStr(body.employeeId, 64);
  if (!employeeId) throw new Error('Employee is required.');
  if (!isIsoDate(body.issuedDate)) throw new Error('Valid issue date (YYYY-MM-DD) is required.');
  const principalPaisa = parsePaisaField(body.principalPaisa, body.amount, false);
  if (!principalPaisa) throw new Error('Loan amount must be greater than ৳0.00.');
  const monthlyInstallmentPaisa = optionalPaisa(body.monthlyInstallmentPaisa, body.monthlyInstallment, 'Monthly installment');
  const paymentMethod = cleanStr(body.paymentMethod, 60);
  if (!paymentMethod) throw new Error('Payment method is required.');
  const referenceNo = cleanStr(body.referenceNo, 80);
  const department = cleanStr(body.department, 80);
  if (!department) throw new Error('Department is required.');
  const head = cleanStr(body.head, 80) || department;
  const purpose = cleanStr(body.purpose, 400);
  if (!purpose || purpose.length < 3) throw new Error('Purpose of loan is required.');
  const fundSourceId = cleanStr(body.fundSourceId, 64);
  if (!fundSourceId) throw new Error('Select the funding source for this loan.');

  return {
    employeeId,
    issuedDate: body.issuedDate,
    principalPaisa,
    monthlyInstallmentPaisa,
    paymentMethod,
    referenceNo,
    department,
    head,
    fundSourceId,
    purpose,
  };
}

export function validateLoanRepayInput(body: any) {
  if (!body || typeof body !== 'object') throw new Error('Invalid repayment payload.');
  if (!isIsoDate(body.paidDate)) throw new Error('Valid repayment date (YYYY-MM-DD) is required.');
  const amountPaisa = parsePaisaField(body.amountPaisa, body.amount, false);
  if (!amountPaisa) throw new Error('Repayment amount must be greater than ৳0.00.');
  const paymentMethod = cleanStr(body.paymentMethod, 60);
  if (!paymentMethod) throw new Error('Payment method is required.');
  const referenceNo = cleanStr(body.referenceNo, 80);
  const department = cleanStr(body.department, 80);
  if (!department) throw new Error('Department is required.');
  const head = cleanStr(body.head, 80) || 'Loan Repayment';
  const fundSourceId = cleanStr(body.fundSourceId, 64);
  if (!fundSourceId) throw new Error('Select the fund source receiving the repayment.');
  const note = cleanStr(body.note, 300);

  return {
    paidDate: body.paidDate,
    amountPaisa,
    paymentMethod,
    referenceNo,
    department,
    head,
    fundSourceId,
    note,
  };
}

export function validateRentItemInput(body: any, isEdit = false) {
  if (!body || typeof body !== 'object') throw new Error('Invalid rent item payload.');
  const name = cleanStr(body.name, 120);
  if (!isEdit && (!name || name.length < 2)) throw new Error('Rent item name is required.');
  const category: RentCategory = body.category === 'urgent' ? 'urgent' : 'regular';
  const monthlyAmountPaisa = body.monthlyAmountPaisa !== undefined || body.monthlyAmount !== undefined
    ? parsePaisaField(body.monthlyAmountPaisa, body.monthlyAmount, true)
    : undefined;
  const urgentAmountPaisa = body.urgentAmountPaisa !== undefined || body.urgentAmount !== undefined
    ? parsePaisaField(body.urgentAmountPaisa, body.urgentAmount, true)
    : undefined;
  if (monthlyAmountPaisa === null) throw new Error('Monthly rent amount must be ৳0.00 or more. Negative values are not allowed.');
  if (urgentAmountPaisa === null) throw new Error('Urgent rent amount must be ৳0.00 or more. Negative values are not allowed.');
  if (!isEdit && (monthlyAmountPaisa ?? 0) === 0 && (urgentAmountPaisa ?? 0) === 0) {
    throw new Error('Enter a regular monthly amount or urgent amount greater than ৳0.00.');
  }
  const department = cleanStr(body.department, 80);
  if (!isEdit && !department) throw new Error('Department is required.');
  const notes = cleanStr(body.notes, 300);
  let sl: number | undefined;
  if (body.sl !== undefined && body.sl !== '') {
    const parsedSl = Number(body.sl);
    if (!Number.isFinite(parsedSl) || parsedSl < 0) throw new Error('Serial number cannot be negative.');
    sl = Math.round(parsedSl);
  }

  return {
    name: name || undefined,
    category: body.category !== undefined ? category : undefined,
    monthlyAmountPaisa,
    urgentAmountPaisa,
    department: department || undefined,
    notes: body.notes !== undefined ? notes : undefined,
    sl,
    active: body.active !== undefined ? Boolean(body.active) : undefined,
  };
}

export function validateRentPaymentInput(body: any) {
  if (!body || typeof body !== 'object') throw new Error('Invalid rent payment payload.');
  const rentItemId = cleanStr(body.rentItemId, 64);
  if (!rentItemId) throw new Error('Select a rent obligation item.');
  const monthKey = cleanStr(body.monthKey, 7);
  if (!/^\d{4}-\d{2}$/.test(monthKey)) throw new Error('Valid month (YYYY-MM) is required.');
  if (!isIsoDate(body.paidDate)) throw new Error('Valid payment date (YYYY-MM-DD) is required.');
  const amountPaisa = parsePaisaField(body.amountPaisa, body.amount, false);
  if (!amountPaisa) throw new Error('Rent payment amount must be greater than ৳0.00.');
  const department = cleanStr(body.department, 80);
  if (!department) throw new Error('Department is required.');
  const fundSourceId = cleanStr(body.fundSourceId, 64);
  if (!fundSourceId) throw new Error('Select the funding source for rent payment.');
  const paymentMethod = cleanStr(body.paymentMethod, 60);
  if (!paymentMethod) throw new Error('Payment method is required.');
  const referenceNo = cleanStr(body.referenceNo, 80);
  const notes = cleanStr(body.notes, 400);

  return {
    rentItemId,
    monthKey,
    paidDate: body.paidDate,
    amountPaisa,
    department,
    fundSourceId,
    paymentMethod,
    referenceNo,
    notes,
  };
}

export function validateFullBackupShape(raw: any): void {
  if (!raw || typeof raw !== 'object') throw new Error('Invalid backup file.');
  if (raw.format !== 'pace-it-ledger-backup') throw new Error('Unsupported backup format.');
  if (!raw.tables || typeof raw.tables !== 'object') throw new Error('Backup is missing tables.');
  const required = ['ledger_heads', 'transactions', 'period_locks', 'ledger_audit'];
  for (const t of required) {
    const tbl = raw.tables[t];
    if (!tbl || !Array.isArray(tbl.columns) || !Array.isArray(tbl.rows)) {
      throw new Error(`Backup table "${t}" is missing or malformed.`);
    }
  }
}
