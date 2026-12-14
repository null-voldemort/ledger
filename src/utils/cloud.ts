import type {
  ActivityEvent,
  AdminUserSummary,
  AuditChainEntry,
  ChainVerificationResult,
  DepartmentRecord,
  Employee,
  EmployeeDocument,
  EmployeeDocumentCategory,
  EmployeeLoan,
  ExpenseReturnCandidate,
  EmployeeSpendStat,
  EmployeeAdvance,
  ExpenseArea,
  ExpenseCategory,
  ExpenseCategoryField,
  ExpenseReseller,
  IctPerson,
  ExpenseEntryDetails,
  InventoryProduct,
  PurchaseCompany,
  FundSource,
  LedgerHead,
  LedgerTransaction,
  LoanRepayment,
  PeriodLock,
  RentCategory,
  RentItem,
  RentPayment,
  SalaryPayment,
  PaymentSlip,
  SecurityEvent,
  TxCategoryGroup,
  UserRole,
} from '../types';
import { getDeviceId, signOut } from './auth';
import type { ImportPlan, ImportValidation } from './importPlan';
import { createCloudSyncRefreshers, type CloudRefreshCallback } from './cloudSync';
import type { PeriodSummary } from './ledger';
import type { ExpenseWorkflow, WorkflowAnswers } from './workflow';

async function authFetch(path: string, options: RequestInit = {}) {
  const headers = new Headers(options.headers);
  headers.set('X-Device-Id', getDeviceId());
  if (options.body !== undefined && options.body !== null && !headers.has('Content-Type') && !(options.body instanceof FormData)) {
    headers.set('Content-Type', 'application/json');
  }
  const res = await fetch(path, { ...options, headers, credentials: 'include' });
  const raw = await res.text();
  let data: any = null;
  if (raw) {
    try { data = JSON.parse(raw); } catch { data = null; }
  }
  if (!res.ok) {
    if (res.status === 503 && data?.maintenance) {
      window.dispatchEvent(new CustomEvent('pace-maintenance', { detail: { on: true } }));
    }
    if (res.status === 401) {
      try { await signOut(); } catch {}
    }
    throw new Error(typeof data?.error === 'string' && data.error ? data.error : `Request failed (${res.status})`);
  }
  return data;
}

export type TransactionSort = 'newest' | 'oldest' | 'amount_desc' | 'amount_asc' | 'party_asc' | 'party_desc' | 'department_asc' | 'voucher_desc' | 'voucher_asc';

export interface TransactionListQuery {
  limit?: number;
  cursor?: string;
  from?: string;
  to?: string;
  kind?: 'all' | 'income' | 'expense';
  head?: string;
  department?: string;
  paymentMethod?: string;
  employeeId?: string;
  fundSourceId?: string;
  auditFilter?: 'all' | 'edited' | 'amount_changed' | 'flagged' | 'receipt' | 'unclassified_dept' | 'flagged_or_changed';
  search?: string;
  sort?: TransactionSort;
}

export interface TransactionPage {
  items: LedgerTransaction[];
  nextCursor: string | null;
  hasMore: boolean;
  limit: number;
  totalCount: number;
  /** Includes linked Expense Return credits. */
  incomePaisa: number;
  expensePaisa: number;
  /** Classification-only detail already included in incomePaisa. */
  expenseReturnPaisa: number;
  netPaisa: number;
}

export interface PeriodSummaryResponse extends PeriodSummary {
  periodTransactionCount: number;
  periodExpenseCount: number;
  incomeCount: number;
  expenseCount: number;
  /** Classification-only detail; already included in periodIncomePaisa and incomeCount. */
  expenseReturnPaisa: number;
  expenseReturnCount: number;
  expenseReturnByHead: { head: string; totalPaisa: number; count: number; editedCount: number }[];
}

function transactionQueryString(query: TransactionListQuery = {}): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== null && value !== '') params.set(key, String(value));
  }
  const encoded = params.toString();
  return encoded ? `?${encoded}` : '';
}

export async function loadTransactions(query: TransactionListQuery = {}): Promise<TransactionPage> {
  return authFetch(`/api/transactions${transactionQueryString({ limit: 50, ...query })}`);
}

export async function loadTransaction(id: string): Promise<LedgerTransaction> {
  return authFetch(`/api/transactions/${encodeURIComponent(id)}`);
}

export async function loadExpenseReturnCandidates(search = ''): Promise<ExpenseReturnCandidate[]> {
  const params = new URLSearchParams();
  if (search.trim()) params.set('search', search.trim());
  return authFetch(`/api/entries/expense-return-candidates${params.size ? `?${params.toString()}` : ''}`);
}

export async function loadPeriodSummary(from: string, to: string, label: string): Promise<PeriodSummaryResponse> {
  const params = new URLSearchParams({ from, to, label });
  return authFetch(`/api/transactions/summary?${params.toString()}`);
}

export async function loadEmployeeSpendStats(from?: string, to?: string): Promise<EmployeeSpendStat[]> {
  const params = new URLSearchParams();
  if (from) params.set('from', from);
  if (to) params.set('to', to);
  const query = params.toString();
  return authFetch(`/api/transactions/employee-stats${query ? `?${query}` : ''}`);
}

export interface TransactionFacets {
  departments: string[];
  paymentMethods: string[];
}

export async function loadTransactionFacets(): Promise<TransactionFacets> {
  return authFetch('/api/transactions/facets');
}

export async function loadEmployeeActivityIds(from: string, to: string): Promise<string[]> {
  const params = new URLSearchParams({ from, to });
  return authFetch(`/api/transactions/employee-activity?${params.toString()}`);
}

function startFileDownload(url: string): void {
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.rel = 'noopener';
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
}

export function downloadTransactionExcel(query: TransactionListQuery = {}, label = 'Daily-Ledger'): void {
  const params = new URLSearchParams(transactionQueryString(query).replace(/^\?/, ''));
  params.set('label', label.slice(0, 80));
  startFileDownload(`/api/transactions/export.xlsx?${params.toString()}`);
}

export function downloadTransactionCsv(query: TransactionListQuery = {}, label = 'Ledger-Transactions'): void {
  const params = new URLSearchParams(transactionQueryString(query).replace(/^\?/, ''));
  params.set('label', label.slice(0, 80));
  startFileDownload(`/api/transactions/export.csv?${params.toString()}`);
}

export function downloadStatementExcel(from: string, to: string, label: string): void {
  const params = new URLSearchParams({ report: 'statement', from, to, label: label.slice(0, 80) });
  startFileDownload(`/api/transactions/export.xlsx?${params.toString()}`);
}

export async function loadFundSources(): Promise<FundSource[]> {
  return authFetch('/api/fund-sources');
}

export async function createFundSource(name: string): Promise<FundSource> {
  return authFetch('/api/fund-sources', { method: 'POST', body: JSON.stringify({ name }) });
}

export async function updateFundSource(id: string, payload: { name?: string; active?: boolean }): Promise<FundSource> {
  return authFetch(`/api/fund-sources/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(payload) });
}

export interface SaveTxPayload {
  kind: 'income' | 'expense';
  txDate: string;
  amount: string;
  department: string;
  head: string;
  subCategory: string;
  paymentMethod: string;
  referenceNo: string;
  counterparty: string;
  counterpartyPhone?: string;
  purpose: string;
  notes?: string;
  employeeId?: string;
  employeeName?: string;
  categoryGroup?: TxCategoryGroup;
  fundSourceId: string;
  reason?: string;
  receipt?: { name: string; data: string };
}

export async function createTransaction(payload: SaveTxPayload): Promise<LedgerTransaction> {
  return authFetch('/api/transactions', { method: 'POST', body: JSON.stringify(payload) });
}

export interface EntryPayload {
  kind: 'income' | 'expense';
  txDate: string;
  amount: string;
  remarks: string;
  // income
  channel?: string;
  bankName?: string;
  bankBranch?: string;
  method?: string;
  categoryGroup?: TxCategoryGroup;
  incomeCategory?: string;
  loanId?: string;
  originalExpenseId?: string;
  mobileBanking?: string;
  // expense
  department?: string;
  category?: string;
  employeeId?: string;
  personName?: string;
  rentItemId?: string;
  /** Expense payment: cash, bank (bankName + method) or mobile banking (mobileBanking). */
  payVia?: 'cash' | 'bank' | 'mobile';
  expenseDetails?: ExpenseEntryDetails;
  /** Fund source the money went into (income) or was paid from (expense). Admins create these under Channels & Offices. */
  fundSourceId: string;
  /** Legacy month key retained for older clients; new operational entries do not use it. */
  monthKey?: string;
  receipt?: { name: string; data: string };
  /** Expense entries driven by a category workflow send the category and the answers to its steps instead of fixed fields. */
  categoryId?: string;
  answers?: WorkflowAnswers;
}

/** Creates every Income or Expense entry. Salary, advance, loan and rent categories also create their payroll/loan/rent record. */
export async function createEntry(payload: EntryPayload): Promise<LedgerTransaction> {
  return authFetch('/api/entries', { method: 'POST', body: JSON.stringify(payload) });
}

export async function editTransaction(id: string, payload: SaveTxPayload): Promise<LedgerTransaction> {
  return authFetch(`/api/transactions/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(payload) });
}

export async function verifyOrFlagTransaction(
  id: string,
  status: 'verified' | 'flagged',
  note: string,
): Promise<LedgerTransaction> {
  return authFetch(`/api/transactions/${encodeURIComponent(id)}/verify`, {
    method: 'POST',
    body: JSON.stringify({ status, note }),
  });
}

export async function voidTransaction(id: string, reason: string): Promise<void> {
  await authFetch(`/api/transactions/${encodeURIComponent(id)}/void`, { method: 'POST', body: JSON.stringify({ reason }) });
}

export async function restoreTransaction(id: string): Promise<void> {
  await authFetch(`/api/transactions/${encodeURIComponent(id)}/restore`, { method: 'POST' });
}

export interface EmployeeUpsertPayload {
  code?: string;
  name?: string;
  role?: string;
  department?: string;
  branch?: string;
  phone?: string;
  email?: string;
  monthlySalary?: string;
  loanLimit?: string;
  loanLimitPaisa?: number;
  joinedDate?: string;
  active?: boolean;
  notes?: string;
  photoUrl?: string;
  nidNumber?: string;
  passportNumber?: string;
  tinNumber?: string;
  dateOfBirth?: string;
  bloodGroup?: string;
  fatherName?: string;
  motherName?: string;
  presentAddress?: string;
  permanentAddress?: string;
  emergencyContactName?: string;
  emergencyContactPhone?: string;
  emergencyContactRelation?: string;
  bankName?: string;
  bankAccountNo?: string;
  bkashNagadNo?: string;
}

export async function loadEmployees(): Promise<Employee[]> {
  return authFetch('/api/employees');
}

export async function loadEmployee(id: string): Promise<Employee> {
  return authFetch(`/api/employees/${encodeURIComponent(id)}`);
}

export async function createEmployee(
  payload: EmployeeUpsertPayload & { name: string; role: string; branch: string; phone: string },
): Promise<Employee> {
  return authFetch('/api/employees', { method: 'POST', body: JSON.stringify(payload) });
}

export async function updateEmployee(
  id: string,
  payload: EmployeeUpsertPayload,
): Promise<Employee> {
  return authFetch(`/api/employees/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(payload) });
}

export async function loadEmployeeDocuments(employeeId: string): Promise<EmployeeDocument[]> {
  return authFetch(`/api/employees/${encodeURIComponent(employeeId)}/documents`);
}

export async function uploadEmployeeDocument(
  employeeId: string,
  payload: {
    category: EmployeeDocumentCategory;
    title: string;
    fileData: string;
    fileName: string;
    notes?: string;
  },
): Promise<EmployeeDocument> {
  return authFetch(`/api/employees/${encodeURIComponent(employeeId)}/documents`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function deleteEmployeeDocument(employeeId: string, docId: string): Promise<void> {
  await authFetch(`/api/employees/${encodeURIComponent(employeeId)}/documents/${encodeURIComponent(docId)}`, {
    method: 'DELETE',
  });
}

export function employeeDocumentFileUrl(employeeId: string, docId: string): string {
  return `/api/employees/${encodeURIComponent(employeeId)}/documents/${encodeURIComponent(docId)}/file`;
}

export async function loadAdvances(): Promise<EmployeeAdvance[]> {
  return authFetch('/api/advances');
}

export async function createSalaryAdvance(payload: {
  employeeId: string;
  monthKey?: string;
  issuedDate: string;
  amount: string;
  department: string;
  fundSourceId: string;
  paymentMethod: string;
  purpose: string;
}): Promise<EmployeeAdvance> {
  return authFetch('/api/advances', { method: 'POST', body: JSON.stringify(payload) });
}

export async function deleteSalaryAdvance(id: string): Promise<void> {
  await authFetch(`/api/advances/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export async function loadSalaries(monthKey?: string): Promise<SalaryPayment[]> {
  const qs = monthKey ? `?monthKey=${encodeURIComponent(monthKey)}` : '';
  return authFetch(`/api/salaries${qs}`);
}

export async function paySalary(payload: {
  employeeId: string;
  monthKey: string;
  paidDate: string;
  baseSalary: string;
  payAmount?: string;
  bonus?: string;
  otherDeduction?: string;
  paymentMethod: string;
  referenceNo?: string;
  department: string;
  head?: string;
  fundSourceId: string;
  notes?: string;
  receipt?: { name: string; data: string };
}): Promise<{ payment: SalaryPayment }> {
  return authFetch('/api/salaries/pay', { method: 'POST', body: JSON.stringify(payload) });
}

export async function loadPaymentSlip(salaryPaymentId: string): Promise<PaymentSlip> {
  return authFetch(`/api/salaries/${encodeURIComponent(salaryPaymentId)}/slip`);
}

export async function deleteSalaryPayment(id: string): Promise<void> {
  await authFetch(`/api/salaries/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export async function loadLoans(): Promise<EmployeeLoan[]> {
  return authFetch('/api/loans');
}

export async function issueLoan(payload: {
  employeeId: string;
  issuedDate: string;
  amount: string;
  monthlyInstallment?: string;
  paymentMethod: string;
  referenceNo?: string;
  department: string;
  head?: string;
  fundSourceId: string;
  purpose: string;
  receipt?: { name: string; data: string };
}): Promise<{ loan: EmployeeLoan }> {
  return authFetch('/api/loans', { method: 'POST', body: JSON.stringify(payload) });
}

export async function deleteLoan(id: string): Promise<void> {
  await authFetch(`/api/loans/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export async function repayLoan(
  id: string,
  payload: {
    paidDate: string;
    amount: string;
    paymentMethod: string;
    referenceNo?: string;
    department: string;
    head?: string;
    fundSourceId: string;
    note?: string;
    receipt?: { name: string; data: string };
  },
): Promise<{ loan: EmployeeLoan; repayment: LoanRepayment }> {
  return authFetch(`/api/loans/${encodeURIComponent(id)}/repay`, { method: 'POST', body: JSON.stringify(payload) });
}

export async function deleteLoanRepayment(loanId: string, repaymentId: string): Promise<{ ok: boolean; loan: EmployeeLoan }> {
  return authFetch(`/api/loans/${encodeURIComponent(loanId)}/repayments/${encodeURIComponent(repaymentId)}`, {
    method: 'DELETE',
  });
}

export async function loadHeads(): Promise<LedgerHead[]> {
  return authFetch('/api/heads');
}

export async function saveHead(payload: {
  kind: LedgerHead['kind'];
  name: string;
  description?: string;
  active?: boolean;
}): Promise<LedgerHead> {
  return authFetch('/api/heads', { method: 'POST', body: JSON.stringify(payload) });
}

export async function renameHead(
  id: string,
  payload: { name: string; description?: string },
): Promise<LedgerHead> {
  return authFetch(`/api/heads/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(payload) });
}

export async function deleteHead(id: string): Promise<{ ok: boolean }> {
  return authFetch(`/api/heads/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export async function loadDepartments(): Promise<DepartmentRecord[]> {
  return authFetch('/api/departments');
}

export async function saveDepartment(payload: {
  name: string;
  description?: string;
  active?: boolean;
  division?: 'general' | 'ict';
}): Promise<DepartmentRecord> {
  return authFetch('/api/departments', { method: 'POST', body: JSON.stringify(payload) });
}

export async function renameDepartment(
  id: string,
  payload: { name: string; description?: string; division?: 'general' | 'ict' },
): Promise<DepartmentRecord> {
  return authFetch(`/api/departments/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(payload) });
}

export async function deleteDepartment(id: string): Promise<{ ok: boolean }> {
  return authFetch(`/api/departments/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export async function loadRentItems(): Promise<RentItem[]> {
  return authFetch('/api/rent-items');
}

export async function createRentItem(payload: {
  sl?: number;
  name: string;
  category: RentCategory;
  monthlyAmount: string;
  urgentAmount?: string;
  department: string;
  notes?: string;
  active?: boolean;
}): Promise<RentItem> {
  return authFetch('/api/rent-items', { method: 'POST', body: JSON.stringify(payload) });
}

export async function updateRentItem(
  id: string,
  payload: {
    sl?: number;
    name?: string;
    category?: RentCategory;
    monthlyAmount?: string;
    urgentAmount?: string;
    department?: string;
    notes?: string;
    active?: boolean;
  },
): Promise<RentItem> {
  return authFetch(`/api/rent-items/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(payload) });
}

export async function loadExpenseCategories(): Promise<ExpenseCategory[]> { return authFetch('/api/expense-categories'); }
export async function saveExpenseCategory(payload: { name: string }): Promise<ExpenseCategory> {
  return authFetch('/api/expense-categories', { method: 'POST', body: JSON.stringify(payload) });
}
export async function updateExpenseCategory(id: string, payload: { name?: string; fields?: ExpenseCategoryField[]; active?: boolean; workflow?: ExpenseWorkflow | null }): Promise<ExpenseCategory> {
  return authFetch(`/api/expense-categories/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(payload) });
}

export async function loadExpenseAreas(): Promise<ExpenseArea[]> { return authFetch('/api/expense-areas'); }
export async function saveExpenseArea(payload: { name: string; active?: boolean }): Promise<ExpenseArea> {
  return authFetch('/api/expense-areas', { method: 'POST', body: JSON.stringify(payload) });
}
export async function updateExpenseArea(id: string, payload: { name?: string; active?: boolean }): Promise<ExpenseArea> {
  return authFetch(`/api/expense-areas/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(payload) });
}
export async function loadIctPeople(): Promise<IctPerson[]> { return authFetch('/api/ict-people'); }
export async function saveIctPerson(payload: { department: string; name: string; active?: boolean }): Promise<IctPerson> {
  return authFetch('/api/ict-people', { method: 'POST', body: JSON.stringify(payload) });
}
export async function updateIctPerson(id: string, payload: { department?: string; name?: string; active?: boolean }): Promise<IctPerson> {
  return authFetch(`/api/ict-people/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(payload) });
}
export async function loadExpenseResellers(): Promise<ExpenseReseller[]> { return authFetch('/api/expense-resellers'); }
export async function saveExpenseReseller(payload: { areaId: string; name: string; active?: boolean }): Promise<ExpenseReseller> {
  return authFetch('/api/expense-resellers', { method: 'POST', body: JSON.stringify(payload) });
}
export async function updateExpenseReseller(id: string, payload: { areaId?: string; name?: string; active?: boolean }): Promise<ExpenseReseller> {
  return authFetch(`/api/expense-resellers/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(payload) });
}
export async function loadPurchaseCompanies(): Promise<PurchaseCompany[]> { return authFetch('/api/expense-companies'); }
export async function savePurchaseCompany(payload: { name: string; active?: boolean }): Promise<PurchaseCompany> {
  return authFetch('/api/expense-companies', { method: 'POST', body: JSON.stringify(payload) });
}
export async function updatePurchaseCompany(id: string, payload: { name?: string; active?: boolean }): Promise<PurchaseCompany> {
  return authFetch(`/api/expense-companies/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(payload) });
}
export async function loadInventoryProducts(): Promise<InventoryProduct[]> { return authFetch('/api/inventory-products'); }
export async function saveInventoryProduct(payload: { name: string; unit?: string; active?: boolean }): Promise<InventoryProduct> {
  return authFetch('/api/inventory-products', { method: 'POST', body: JSON.stringify(payload) });
}
export async function updateInventoryProduct(id: string, payload: { name?: string; unit?: string; active?: boolean }): Promise<InventoryProduct> {
  return authFetch(`/api/inventory-products/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(payload) });
}

export async function deleteRentItem(id: string): Promise<void> {
  await authFetch(`/api/rent-items/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export async function loadRentPayments(monthKey?: string): Promise<RentPayment[]> {
  const qs = monthKey ? `?monthKey=${encodeURIComponent(monthKey)}` : '';
  return authFetch(`/api/rent-payments${qs}`);
}

export async function recordRentPayment(payload: {
  rentItemId: string;
  monthKey: string;
  paidDate: string;
  amount: string;
  department: string;
  fundSourceId: string;
  paymentMethod: string;
  referenceNo?: string;
  notes?: string;
  receipt?: { name: string; data: string };
}): Promise<RentPayment> {
  return authFetch('/api/rent-payments', { method: 'POST', body: JSON.stringify(payload) });
}

export async function deleteRentPayment(id: string): Promise<void> {
  await authFetch(`/api/rent-payments/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export async function loadPeriodLocks(): Promise<PeriodLock[]> {
  return authFetch('/api/locks');
}

export async function lockPeriod(periodKey: string, note: string): Promise<PeriodLock> {
  return authFetch('/api/locks', { method: 'POST', body: JSON.stringify({ periodKey, note }) });
}

export async function unlockPeriod(periodKey: string, reason: string, password: string): Promise<void> {
  await authFetch(`/api/locks/${encodeURIComponent(periodKey)}/unlock`, {
    method: 'POST',
    body: JSON.stringify({ reason, password }),
  });
}

export async function loadAuditChain(): Promise<AuditChainEntry[]> {
  return authFetch('/api/audit');
}

export async function verifyAuditChain(): Promise<ChainVerificationResult> {
  return authFetch('/api/audit/verify');
}

export async function loadActivity(): Promise<ActivityEvent[]> {
  return authFetch('/api/activity');
}

export async function loadUserAvatars(): Promise<Record<string, string>> {
  return authFetch('/api/auth/avatars');
}

export async function listUsers(): Promise<AdminUserSummary[]> {
  return authFetch('/api/admin/users');
}

export async function createUserAccount(
  _token: string,
  username: string,
  password: string,
  displayName: string,
  role: UserRole = 'user',
): Promise<AdminUserSummary> {
  return authFetch('/api/admin/users', { method: 'POST', body: JSON.stringify({ username, password, displayName, role }) });
}

export async function adminUpdateUser(
  id: string,
  payload: { username?: string; displayName?: string; role?: UserRole; phoneNumber?: string; email?: string },
): Promise<AdminUserSummary> {
  return authFetch(`/api/admin/users/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(payload) });
}

export async function disableUserAccount(_token: string, id: string, disabled: boolean): Promise<void> {
  await authFetch(`/api/admin/users/${encodeURIComponent(id)}/disabled`, { method: 'PATCH', body: JSON.stringify({ disabled }) });
}

export async function resetUserPassword(id: string, password: string): Promise<void> {
  await authFetch(`/api/admin/users/${encodeURIComponent(id)}/reset-password`, { method: 'POST', body: JSON.stringify({ password }) });
}

export interface DeletedTransactionPage {
  items: LedgerTransaction[];
  nextCursor: string | null;
  hasMore: boolean;
  limit: number;
  totalCount: number;
}

export async function loadBin(query: { limit?: number; cursor?: string } = {}): Promise<DeletedTransactionPage> {
  const params = new URLSearchParams();
  params.set('limit', String(query.limit || 50));
  if (query.cursor) params.set('cursor', query.cursor);
  return authFetch(`/api/admin/bin?${params.toString()}`);
}

export async function loadSecurityLog(): Promise<SecurityEvent[]> {
  return authFetch('/api/admin/security-events');
}

export async function downloadFullBackup(): Promise<void> {
  startFileDownload('/api/admin/backup');
}

export async function downloadSqliteBackup(): Promise<void> {
  startFileDownload('/api/admin/backup/sqlite');
}

export async function restoreSqliteBackup(file: File, password: string): Promise<{ transactionCount: number }> {
  const response = await fetch('/api/admin/restore-sqlite', {
    method: 'POST',
    credentials: 'include',
    headers: {
      'Content-Type': 'application/vnd.sqlite3',
      'X-Admin-Password': password,
      'X-Device-Id': getDeviceId(),
    },
    body: file,
  });
  if (!response.ok) {
    let message = `Restore failed (${response.status}).`;
    try { const body = await response.json(); if (body?.error) message = body.error; } catch { }
    throw new Error(message);
  }
  return response.json();
}

export async function previewExcelImport(file: File): Promise<ImportValidation> {
  const response = await fetch('/api/admin/import/preview', {
    method: 'POST',
    credentials: 'include',
    headers: {
      'Content-Type': 'application/octet-stream',
      'X-File-Name': encodeURIComponent(file.name),
      'X-Device-Id': getDeviceId(),
    },
    body: file,
  });
  if (!response.ok) {
    let message = `Could not read that file (${response.status}).`;
    try { const body = await response.json(); if (body?.error) message = body.error; } catch { }
    throw new Error(message);
  }
  return (await response.json()).validation;
}

export async function validateExcelImport(plan: ImportPlan): Promise<ImportValidation> {
  return (await authFetch('/api/admin/import/validate', { method: 'POST', body: JSON.stringify({ plan }) })).validation;
}

export async function commitExcelImport(plan: ImportPlan, password: string): Promise<Record<string, number | string>> {
  return (await authFetch('/api/admin/import/commit', { method: 'POST', body: JSON.stringify({ plan, password }) })).result;
}

export async function restoreFullBackup(backup: unknown, password: string): Promise<void> {
  await authFetch('/api/admin/restore', { method: 'POST', body: JSON.stringify({ backup, password }) });
}

export async function wipeDatabase(
  password: string,
  confirmText: string,
  includeUsers: boolean,
): Promise<{ ok: boolean; factoryReset: boolean }> {
  return authFetch('/api/admin/wipe', {
    method: 'POST',
    body: JSON.stringify({ password, confirmText, includeUsers }),
  });
}

export function subscribeToCloud(callbacks: {
  transactions?: CloudRefreshCallback;
  heads?: CloudRefreshCallback;
  departments?: CloudRefreshCallback;
  locks?: CloudRefreshCallback;
  audit?: CloudRefreshCallback;
  activity?: CloudRefreshCallback;
  employees?: CloudRefreshCallback;
  salaries?: CloudRefreshCallback;
  loans?: CloudRefreshCallback;
  advances?: CloudRefreshCallback;
  fundSources?: CloudRefreshCallback;
  rentItems?: CloudRefreshCallback;
  rentPayments?: CloudRefreshCallback;
  me?: CloudRefreshCallback;
  maintenance?: (state: { on: boolean; since?: number }) => void;
}) {
  const sync = createCloudSyncRefreshers({
    ...callbacks,
    fetchStatus: () => authFetch('/api/status'),
  });

  let closed = false;
  let es: EventSource | null = null;
  let reconnectTimer: number | null = null;
  let debounceTimer: number | null = null;

  const scheduleRefresh = () => {
    if (debounceTimer) window.clearTimeout(debounceTimer);
    debounceTimer = window.setTimeout(() => { void sync.refreshAll(); }, 250);
  };

  const connect = () => {
    if (closed) return;
    try {
      es = new EventSource('/api/events', { withCredentials: true });
      es.onmessage = (ev) => {
        try {
          const msg = JSON.parse(ev.data);
          if (msg?.type === 'maintenance' && msg?.payload) {
            callbacks.maintenance?.({ on: Boolean(msg.payload.on), since: msg.payload.since });
            return;
          }
          scheduleRefresh();
        } catch {
          scheduleRefresh();
        }
      };
      es.onerror = () => {
        es?.close();
        es = null;
        if (!closed && !reconnectTimer) {
          reconnectTimer = window.setTimeout(() => {
            reconnectTimer = null;
            connect();
          }, 4000);
        }
      };
    } catch {}
  };

  connect();
  const poll = window.setInterval(() => {
    if (!document.hidden) void sync.refreshAll();
  }, 30000);

  return () => {
    closed = true;
    sync.dispose();
    if (es) es.close();
    if (reconnectTimer) window.clearTimeout(reconnectTimer);
    if (debounceTimer) window.clearTimeout(debounceTimer);
    window.clearInterval(poll);
  };
}

export async function fetchLoginTheme(): Promise<string | null> {
  try {
    const res = await fetch('/api/auth/login-theme', { credentials: 'include' });
    if (!res.ok) return null;
    const body = await res.json();
    return typeof body?.theme === 'string' ? body.theme : null;
  } catch {
    return null;
  }
}

export async function saveLoginTheme(theme: string | null): Promise<string | null> {
  const body = await authFetch('/api/admin/login-theme', { method: 'PUT', body: JSON.stringify({ theme }) });
  return body?.theme ?? null;
}

export interface PayrollSummary {
  employeeId: string;
  employeeName: string;
  monthKey: string;
  monthlySalaryPaisa: number;
  bonusPaisa: number;
  otherDeductionPaisa: number;
  advancesPaisa: number;
  advances: Array<{ advanceNo: string; issuedDate: string; principalPaisa: number; remainingPaisa: number; purpose: string }>;
  paidPaisa: number;
  paymentCount: number;
  remainingPaisa: number;
  loans: Array<{ loanNo: string; issuedDate: string; principalPaisa: number; remainingPaisa: number; monthlyInstallmentPaisa: number }>;
  loanRemainingPaisa: number;
  loanLimitPaisa: number;
  loanAvailablePaisa: number | null;
}

export async function fetchPayrollSummary(employeeId: string, monthKey: string): Promise<PayrollSummary> {
  return authFetch(`/api/employees/${encodeURIComponent(employeeId)}/payroll-summary?monthKey=${encodeURIComponent(monthKey)}`);
}
