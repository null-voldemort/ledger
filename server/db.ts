import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { EventEmitter } from 'events';
import { DatabaseSync } from 'node:sqlite';
import { readMaintenance, MaintenanceInfo } from './maintenance';
import {
  SESSION_TTL_MS,
  SESSION_IDLE_MS,
  hashPassword,
  hashPasswordAsync,
  verifyPassword,
  verifyPasswordAsync,
  cleanPhotoUrl,
  passwordProblem,
} from './passwords';
import {
  summarizePeriod,
  monthRangeOf,
  type PeriodSummary,
  isBankChannel,
  isCashChannel,
  isMobileChannel,
  SYSTEM_EXPENSE_CATEGORIES,
} from '../src/utils/ledger';
import { formatBDT, fromPaisa } from '../src/utils/money';
import { isUserRole, normalizeRole } from '../src/utils/roles';
import type {
  AppUser,
  EmployeeSpendStat,
  AdminUserSummary,
  SecurityEvent,
  LedgerTransaction,
  ExpenseReturnCandidate,
  LedgerHead,
  DepartmentRecord,
  PeriodLock,
  AuditChainEntry,
  ChainVerificationResult,
  ActivityEvent,
  FieldDiff,
  TxEditEntry,
  TxCategoryGroup,
  UserRole,
  ThemeMode,
  Employee,
  EmployeeDocument,
  EmployeeDocumentCategory,
  SalaryPayment,
  PaymentSlip,
  PaymentSlipData,
  EmployeeLoan,
  LoanRepayment,
  FundSource,
  EmployeeAdvance,
  EmployeeAdvanceRepayment,
  RentItem,
  RentPayment,
  ExpenseArea,
  ExpenseCategory,
  ExpenseCategoryField,
  ExpenseCategoryFieldType,
  ExpenseCategorySystemKey,
  ExpenseReseller,
  IctPerson,
  PurchaseCompany,
  InventoryProduct,
  ExpenseEntryDetails,
  ExpenseCustomFieldValue,
} from '../src/types';
import { validateFullBackupShape, type ValidatedTxInput, type ValidatedEntryInput } from './validation';

import { BUILTIN_WORKFLOWS, checkWorkflow, workflowFromLegacyFields, type ExpenseWorkflow, type WorkflowData } from '../src/utils/workflow';
import { isThemeId } from '../src/utils/themeIds';
export * from './passwords';

type SqlValue = string | number | null | Uint8Array;

const DB_DIR = path.resolve(process.env.PACE_DATA_DIR || path.join(process.cwd(), 'data'));
const SQLITE_FILE = path.join(DB_DIR, 'pace_it_ledger.sqlite');
export const SQLITE_DATABASE_FILE = SQLITE_FILE;
export const SQLITE_DATABASE_DIR = DB_DIR;
const SECRET_FILE = path.join(DB_DIR, 'pace_it_secret.key');
export const FULL_BACKUP_FORMAT = 'pace-it-ledger-backup';

const VALID_THEMES = new Set<ThemeMode>(['light', 'dark', 'cream-blue', 'midnight-blue', 'obsidian-amber', 'mulberry', 'neumorphic']);

export function normalizeThemeMode(value: unknown, fallback: ThemeMode = 'light'): ThemeMode {
  return typeof value === 'string' && VALID_THEMES.has(value as ThemeMode) ? (value as ThemeMode) : fallback;
}

function isSha(sha: string): boolean {
  return /^[a-f0-9]{64}$/.test(sha);
}

// Extra list orderings. Date sorts keep their dedicated keyset (tx_date, created_at, id). Every other sort pages
// by (sort key, id) with both columns running in the same direction, so one row-value comparison is enough.
// The key is an SQL expression; its value for the last row is read back from SQLite (sort_key) and put in the
// cursor, so text ordering and paging always agree (including non-ASCII names).
const CUSTOM_SORTS: Record<string, { key: string; dir: 'ASC' | 'DESC'; numeric: boolean }> = {
  amount_desc: { key: 't.amount_paisa', dir: 'DESC', numeric: true },
  amount_asc: { key: 't.amount_paisa', dir: 'ASC', numeric: true },
  party_asc: { key: "lower(COALESCE(t.counterparty, ''))", dir: 'ASC', numeric: false },
  party_desc: { key: "lower(COALESCE(t.counterparty, ''))", dir: 'DESC', numeric: false },
  department_asc: { key: "lower(COALESCE(t.department, ''))", dir: 'ASC', numeric: false },
  voucher_desc: { key: "COALESCE(t.voucher_no, '')", dir: 'DESC', numeric: false },
  voucher_asc: { key: "COALESCE(t.voucher_no, '')", dir: 'ASC', numeric: false },
};

function getOrGenerateSecret(): string {
  if (fs.existsSync(SECRET_FILE)) {
    try {
      const s = fs.readFileSync(SECRET_FILE, 'utf-8').trim();
      if (s) return s;
    } catch {
    }
  }
  const newSecret = crypto.randomBytes(32).toString('hex');
  try {
    if (!fs.existsSync(DB_DIR)) fs.mkdirSync(DB_DIR, { recursive: true });
    fs.writeFileSync(SECRET_FILE, newSecret, 'utf-8');
  } catch {
  }
  return newSecret;
}

class NativeDb {
  private readonly statements = new Map<string, ReturnType<DatabaseSync['prepare']>>();

  constructor(public readonly raw: DatabaseSync) {}

  private bind(params?: unknown[]): SqlValue[] {
    return (params || []).map((v) => (v === undefined ? null : typeof v === 'boolean' ? (v ? 1 : 0) : (v as SqlValue)));
  }

  private statement(sql: string): ReturnType<DatabaseSync['prepare']> {
    let statement = this.statements.get(sql);
    if (statement) {
      // Refresh insertion order for a small LRU cache of hot prepared statements.
      this.statements.delete(sql);
      this.statements.set(sql, statement);
      return statement;
    }
    statement = this.raw.prepare(sql);
    this.statements.set(sql, statement);
    if (this.statements.size > 400) {
      const oldest = this.statements.keys().next().value;
      if (oldest) this.statements.delete(oldest);
    }
    return statement;
  }

  run(sql: string, params?: unknown[]): void {
    if (!params || params.length === 0) {
      this.raw.exec(sql);
      return;
    }
    this.statement(sql).run(...this.bind(params));
  }

  all<T = Record<string, unknown>>(sql: string, params?: unknown[]): T[] {
    return this.statement(sql).all(...this.bind(params)) as unknown as T[];
  }

  get<T = Record<string, unknown>>(sql: string, params?: unknown[]): T | undefined {
    return this.statement(sql).get(...this.bind(params)) as unknown as T | undefined;
  }

  iterate<T = Record<string, unknown>>(sql: string, params?: unknown[]): Iterable<T> {
    return this.statement(sql).iterate(...this.bind(params)) as unknown as Iterable<T>;
  }

  scalar<T = SqlValue>(sql: string, params?: unknown[]): T | undefined {
    const row = this.statement(sql).get(...this.bind(params)) as Record<string, unknown> | undefined;
    return row ? (Object.values(row)[0] as T) : undefined;
  }
}

const SEARCH_MONTHS: Record<string, number> = {
  jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4, may: 5,
  jun: 6, june: 6, jul: 7, july: 7, aug: 8, august: 8, sep: 9, sept: 9, september: 9,
  oct: 10, october: 10, nov: 11, november: 11, dec: 12, december: 12,
};

interface SmartSearch {
  simple: boolean;
  dates: string[];
  terms: Array<{ text: string; kind?: 'income' | 'expense'; monthLike?: string; paisa?: number }>;
}

/**
 * Turns free text like "jakir advance 13 november" into AND-ed terms plus date patterns.
 * Understands "13 nov", "nov 13", "13th november 2026", "november" (month only),
 * "13/11", "13-11-2026", income/expense, and exact amounts like "5000" or "5,000".
 */
function parseSmartSearch(raw: string): SmartSearch {
  const tokens = raw.toLowerCase().split(/\s+|,(?!\d)/).filter(Boolean);
  const out: SmartSearch = { simple: false, dates: [], terms: [] };
  const pad = (n: number) => String(n).padStart(2, '0');
  const dayOf = (t: string | undefined): number | null => {
    const m = t ? /^(\d{1,2})(st|nd|rd|th)?$/.exec(t) : null;
    const n = m ? Number(m[1]) : 0;
    return n >= 1 && n <= 31 ? n : null;
  };
  const yearOf = (t: string | undefined) => (t && /^20\d{2}$/.test(t) ? t : null);
  const used = new Array(tokens.length).fill(false);

  for (let i = 0; i < tokens.length; i++) {
    if (used[i]) continue;
    const t = tokens[i];
    const slash = /^(\d{1,2})[\/.-](\d{1,2})(?:[\/.-](\d{4}))?$/.exec(t);
    if (slash && Number(slash[1]) <= 31 && Number(slash[2]) >= 1 && Number(slash[2]) <= 12) {
      out.dates.push(`${slash[3] || '____'}-${pad(Number(slash[2]))}-${pad(Number(slash[1]))}`);
      used[i] = true;
      continue;
    }
    const day = dayOf(t);
    const nextMonth = SEARCH_MONTHS[tokens[i + 1] ?? ''];
    if (day && nextMonth) { // 13 november [2026]
      const year = yearOf(tokens[i + 2]);
      out.dates.push(`${year || '____'}-${pad(nextMonth)}-${pad(day)}`);
      used[i] = used[i + 1] = true;
      if (year) used[i + 2] = true;
      continue;
    }
    const month = SEARCH_MONTHS[t];
    const nextDay = dayOf(tokens[i + 1]);
    if (month && nextDay) { // november 13 [2026]
      const year = yearOf(tokens[i + 2]);
      out.dates.push(`${year || '____'}-${pad(month)}-${pad(nextDay)}`);
      used[i] = used[i + 1] = true;
      if (year) used[i + 2] = true;
      continue;
    }
    if (month) { // month alone: also may be a name fragment, so it stays an OR term below
      const year = yearOf(tokens[i + 1]);
      if (year) {
        out.dates.push(`${year}-${pad(month)}-__`);
        used[i] = used[i + 1] = true;
      }
    }
  }

  tokens.forEach((t, i) => {
    if (used[i]) return;
    const term: SmartSearch['terms'][number] = { text: t };
    if (t === 'income' || t === 'expense') term.kind = t;
    const month = SEARCH_MONTHS[t];
    if (month) term.monthLike = `____-${pad(month)}-__`;
    const amount = /^\d{1,3}(,\d{3})+(\.\d+)?$|^\d+(\.\d+)?$/.exec(t);
    if (amount) {
      const paisa = Math.round(Number(t.replace(/,/g, '')) * 100);
      if (Number.isFinite(paisa)) term.paisa = paisa;
    }
    out.terms.push(term);
  });

  out.simple = tokens.length === 1 && out.dates.length === 0 && out.terms.length === 1
    && out.terms[0].kind === undefined && out.terms[0].monthLike === undefined
    && out.terms[0].paisa === undefined;
  return out;
}

export interface TransactionListQuery {
  limit?: number;
  cursor?: string;
  from?: string;
  to?: string;
  kind?: 'income' | 'expense' | 'all';
  head?: string;
  department?: string;
  paymentMethod?: string;
  employeeId?: string;
  fundSourceId?: string;
  auditFilter?: 'all' | 'edited' | 'amount_changed' | 'flagged' | 'receipt' | 'unclassified_dept' | 'flagged_or_changed';
  search?: string;
  sort?: 'newest' | 'oldest' | 'amount_desc' | 'amount_asc' | 'party_asc' | 'party_desc' | 'department_asc' | 'voucher_desc' | 'voucher_asc';
  includeDeleted?: boolean;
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

export interface TransactionExportSnapshot {
  summary: PeriodSummaryResponse | null;
  rows: AsyncGenerator<LedgerTransaction>;
  close: () => void;
}

export interface StoredUser extends AppUser {
  password: string;
}

function computeAuditHash(payload: {
  seq: number;
  at: string;
  actorId: string;
  eventType: string;
  entryId: string;
  voucherNo: string;
  reason: string;
  diffJson: string;
  amountDeltaPaisa: number;
  afterSnapshotJson: string;
  prevHash: string;
}): string {
  const canonical = [
    payload.seq,
    payload.at,
    payload.actorId,
    payload.eventType,
    payload.entryId,
    payload.voucherNo,
    payload.reason,
    payload.diffJson,
    payload.amountDeltaPaisa,
    payload.afterSnapshotJson,
    payload.prevHash,
  ].join('|');
  return crypto.createHash('sha256').update(canonical).digest('hex');
}

function txSnapshotForAudit(tx: LedgerTransaction): string {
  return JSON.stringify({
    id: tx.id,
    voucherNo: tx.voucherNo,
    kind: tx.kind,
    txDate: tx.txDate,
    amountPaisa: tx.amountPaisa,
    department: tx.department || '',
    head: tx.head,
    subCategory: tx.subCategory,
    expenseDetails: tx.expenseDetails || {},
    paymentMethod: tx.paymentMethod,
    referenceNo: tx.referenceNo,
    counterparty: tx.counterparty,
    purpose: tx.purpose,
    fundSourceId: tx.fundSourceId,
    relatedTxId: tx.relatedTxId || '',
    status: tx.status,
    deletedAt: tx.deletedAt || '',
  });
}

class LedgerDatabase extends EventEmitter {
  private sqlite!: NativeDb;
  private secret: string = getOrGenerateSecret();
  private initPromise: Promise<void>;
  private maintenance: MaintenanceInfo | null = null;
  private maintenanceCheckedAt = 0;
  private fatherSessions = new Map<string, { expiresAt: number; lastSeenAt: number; theme: ThemeMode }>();

  constructor() {
    super();
    this.setMaxListeners(0);
    this.initPromise = this.init();
    this.initPromise.catch((err) => {
      console.error('[Pace IT Ledger] Failed to start database:', err);
      process.exit(1);
    });
  }

  async ready(): Promise<void> {
    return this.initPromise;
  }

  private openDatabaseConnection(): void {
    const raw = new DatabaseSync(SQLITE_FILE);
    raw.exec('PRAGMA busy_timeout = 10000');
    raw.exec('PRAGMA synchronous = FULL');
    raw.exec('PRAGMA wal_autocheckpoint = 1000');
    raw.exec('PRAGMA temp_store = MEMORY');
    raw.exec('PRAGMA cache_size = -16000');
    raw.exec('PRAGMA foreign_keys = OFF');
    const chk = (raw.prepare('PRAGMA quick_check').get() as Record<string, unknown>)?.quick_check;
    if (chk !== 'ok') {
      raw.close();
      throw new Error(`SQLite quick_check failed: ${chk}`);
    }
    raw.exec('PRAGMA journal_mode = WAL');
    this.sqlite = new NativeDb(raw);
  }

  private async init() {
    fs.mkdirSync(DB_DIR, { recursive: true });
    this.openDatabaseConnection();
    this.createSchema();
    this.seedDefaultExpenseCategories();
    this.installNonNegativeGuards();
    this.repairFundSourceLinks();
    this.backfillPaymentSlips();
  }

  private createSchema() {
    this.sqlite.run(`
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        username TEXT UNIQUE NOT NULL,
        display_name TEXT NOT NULL,
        password TEXT NOT NULL,
        role TEXT NOT NULL,
        theme TEXT NOT NULL DEFAULT 'light',
        disabled INTEGER NOT NULL DEFAULT 0,
        phone_number TEXT DEFAULT '',
        email TEXT DEFAULT '',
        photo_url TEXT DEFAULT '',
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS departments (
        id TEXT PRIMARY KEY,
        name TEXT UNIQUE NOT NULL,
        description TEXT DEFAULT '',
        active INTEGER NOT NULL DEFAULT 1,
        sort_order INTEGER NOT NULL DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS sessions (
        token_hash TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        expires_at INTEGER NOT NULL,
        last_seen_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

      CREATE TABLE IF NOT EXISTS security_events (
        id TEXT PRIMARY KEY,
        at TEXT NOT NULL,
        type TEXT NOT NULL,
        username TEXT DEFAULT '',
        ip TEXT DEFAULT '',
        detail TEXT DEFAULT '',
        meta_json TEXT DEFAULT ''
      );
      CREATE INDEX IF NOT EXISTS idx_sec_at ON security_events(at DESC);

      CREATE TABLE IF NOT EXISTS activity (
        id TEXT PRIMARY KEY,
        at TEXT NOT NULL,
        by_user TEXT NOT NULL,
        action TEXT NOT NULL,
        voucher_no TEXT DEFAULT '',
        head TEXT DEFAULT '',
        amount_paisa INTEGER DEFAULT 0,
        detail TEXT DEFAULT ''
      );
      CREATE INDEX IF NOT EXISTS idx_act_at ON activity(at DESC);

      CREATE TABLE IF NOT EXISTS ledger_heads (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        name TEXT NOT NULL,
        description TEXT DEFAULT '',
        active INTEGER NOT NULL DEFAULT 1,
        sort_order INTEGER NOT NULL DEFAULT 0,
        UNIQUE(kind, name)
      );

      CREATE TABLE IF NOT EXISTS fund_sources (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL COLLATE NOCASE UNIQUE,
        active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS transactions (
        id TEXT PRIMARY KEY,
        voucher_no TEXT UNIQUE NOT NULL,
        kind TEXT NOT NULL,
        tx_date TEXT NOT NULL,
        amount_paisa INTEGER NOT NULL,
        department TEXT DEFAULT '',
        department_review INTEGER NOT NULL DEFAULT 0,
        head TEXT NOT NULL,
        sub_category TEXT NOT NULL,
        payment_method TEXT NOT NULL,
        reference_no TEXT DEFAULT '',
        counterparty TEXT NOT NULL,
        counterparty_phone TEXT DEFAULT '',
        purpose TEXT NOT NULL,
        notes TEXT DEFAULT '',
        funded_by_tx_id TEXT DEFAULT '',
        related_tx_id TEXT DEFAULT '',
        employee_id TEXT DEFAULT '',
        employee_name TEXT DEFAULT '',
        category_group TEXT DEFAULT 'general',
        expense_details_json TEXT NOT NULL DEFAULT '{}',
        fund_source_id TEXT DEFAULT '',
        receipt_sha TEXT DEFAULT '',
        receipt_name TEXT DEFAULT '',
        receipt_type TEXT DEFAULT '',
        status TEXT NOT NULL DEFAULT 'verified',
        verified_by_name TEXT DEFAULT '',
        verified_at TEXT DEFAULT '',
        flag_note TEXT DEFAULT '',
        edit_count INTEGER NOT NULL DEFAULT 0,
        amount_changed INTEGER NOT NULL DEFAULT 0,
        last_edited_at TEXT DEFAULT '',
        last_edited_by TEXT DEFAULT '',
        last_edit_reason TEXT DEFAULT '',
        edit_history_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL,
        created_by_id TEXT NOT NULL,
        created_by_name TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT DEFAULT '',
        deleted_by TEXT DEFAULT '',
        delete_reason TEXT DEFAULT ''
      );
      CREATE INDEX IF NOT EXISTS idx_tx_date ON transactions(tx_date DESC);
      CREATE INDEX IF NOT EXISTS idx_tx_kind ON transactions(kind);
      CREATE INDEX IF NOT EXISTS idx_tx_head ON transactions(head);
      CREATE INDEX IF NOT EXISTS idx_tx_deleted ON transactions(deleted_at);

      CREATE TABLE IF NOT EXISTS receipt_files (
        sha TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        mime_type TEXT NOT NULL,
        size INTEGER NOT NULL,
        data BLOB NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS employees (
        id TEXT PRIMARY KEY,
        code TEXT UNIQUE NOT NULL,
        name TEXT NOT NULL,
        role TEXT NOT NULL,
        department TEXT DEFAULT '',
        branch TEXT DEFAULT '',
        phone TEXT DEFAULT '',
        email TEXT DEFAULT '',
        photo_url TEXT DEFAULT '',
        monthly_salary_paisa INTEGER NOT NULL DEFAULT 0,
        loan_limit_paisa INTEGER NOT NULL DEFAULT 0,
        joined_date TEXT DEFAULT '',
        active INTEGER NOT NULL DEFAULT 1,
        notes TEXT DEFAULT '',
        nid_number TEXT DEFAULT '',
        passport_number TEXT DEFAULT '',
        tin_number TEXT DEFAULT '',
        date_of_birth TEXT DEFAULT '',
        blood_group TEXT DEFAULT '',
        father_name TEXT DEFAULT '',
        mother_name TEXT DEFAULT '',
        present_address TEXT DEFAULT '',
        permanent_address TEXT DEFAULT '',
        emergency_contact_name TEXT DEFAULT '',
        emergency_contact_phone TEXT DEFAULT '',
        emergency_contact_relation TEXT DEFAULT '',
        bank_name TEXT DEFAULT '',
        bank_account_no TEXT DEFAULT '',
        bkash_nagad_no TEXT DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_emp_active ON employees(active);

      CREATE TABLE IF NOT EXISTS employee_documents (
        id TEXT PRIMARY KEY,
        employee_id TEXT NOT NULL,
        category TEXT NOT NULL,
        title TEXT NOT NULL,
        file_sha TEXT NOT NULL,
        file_name TEXT NOT NULL,
        mime_type TEXT NOT NULL,
        size INTEGER NOT NULL,
        notes TEXT DEFAULT '',
        uploaded_by_id TEXT NOT NULL,
        uploaded_by_name TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_emp_docs_emp ON employee_documents(employee_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS salary_payments (
        id TEXT PRIMARY KEY,
        employee_id TEXT NOT NULL,
        employee_name TEXT NOT NULL,
        month_key TEXT NOT NULL,
        paid_date TEXT NOT NULL,
        base_salary_paisa INTEGER NOT NULL,
        bonus_paisa INTEGER NOT NULL DEFAULT 0,
        loan_deduction_paisa INTEGER NOT NULL DEFAULT 0,
        advance_deduction_paisa INTEGER NOT NULL DEFAULT 0,
        other_deduction_paisa INTEGER NOT NULL DEFAULT 0,
        net_paid_paisa INTEGER NOT NULL,
        payment_method TEXT NOT NULL,
        reference_no TEXT DEFAULT '',
        department TEXT DEFAULT '',
        head TEXT NOT NULL,
        fund_source_id TEXT DEFAULT '',
        notes TEXT DEFAULT '',
        receipt_sha TEXT DEFAULT '',
        receipt_name TEXT DEFAULT '',
        receipt_type TEXT DEFAULT '',
        linked_tx_id TEXT DEFAULT '',
        linked_voucher_no TEXT DEFAULT '',
        paid_by_id TEXT NOT NULL,
        paid_by_name TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_sal_month ON salary_payments(month_key DESC);
      CREATE INDEX IF NOT EXISTS idx_sal_emp_month ON salary_payments(employee_id, month_key);

      CREATE TABLE IF NOT EXISTS payment_slips (
        id TEXT PRIMARY KEY,
        salary_payment_id TEXT UNIQUE NOT NULL,
        slip_no TEXT UNIQUE NOT NULL,
        employee_id TEXT NOT NULL,
        month_key TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'issued',
        revision INTEGER NOT NULL DEFAULT 1,
        snapshot_json TEXT NOT NULL,
        content_sha TEXT NOT NULL,
        issued_by_name TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        voided_at TEXT DEFAULT '',
        void_reason TEXT DEFAULT ''
      );
      CREATE INDEX IF NOT EXISTS idx_slip_emp ON payment_slips(employee_id, month_key);

      CREATE TABLE IF NOT EXISTS employee_loans (
        id TEXT PRIMARY KEY,
        loan_no TEXT UNIQUE NOT NULL,
        employee_id TEXT NOT NULL,
        employee_name TEXT NOT NULL,
        issued_date TEXT NOT NULL,
        principal_paisa INTEGER NOT NULL,
        remaining_paisa INTEGER NOT NULL,
        monthly_installment_paisa INTEGER NOT NULL DEFAULT 0,
        payment_method TEXT NOT NULL,
        reference_no TEXT DEFAULT '',
        head TEXT NOT NULL,
        fund_source_id TEXT DEFAULT '',
        purpose TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'active',
        receipt_sha TEXT DEFAULT '',
        receipt_name TEXT DEFAULT '',
        receipt_type TEXT DEFAULT '',
        linked_tx_id TEXT DEFAULT '',
        linked_voucher_no TEXT DEFAULT '',
        issued_by_id TEXT NOT NULL,
        issued_by_name TEXT NOT NULL,
        created_at TEXT NOT NULL,
        settled_at TEXT DEFAULT ''
      );
      CREATE INDEX IF NOT EXISTS idx_loan_emp ON employee_loans(employee_id);
      CREATE INDEX IF NOT EXISTS idx_loan_status ON employee_loans(status);

      CREATE TABLE IF NOT EXISTS loan_repayments (
        id TEXT PRIMARY KEY,
        loan_id TEXT NOT NULL,
        paid_date TEXT NOT NULL,
        amount_paisa INTEGER NOT NULL,
        source TEXT NOT NULL,
        fund_source_id TEXT DEFAULT '',
        payment_method TEXT NOT NULL,
        reference_no TEXT DEFAULT '',
        note TEXT DEFAULT '',
        salary_payment_id TEXT DEFAULT '',
        receipt_sha TEXT DEFAULT '',
        receipt_name TEXT DEFAULT '',
        receipt_type TEXT DEFAULT '',
        linked_tx_id TEXT DEFAULT '',
        linked_voucher_no TEXT DEFAULT '',
        recorded_by_id TEXT NOT NULL,
        recorded_by_name TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_repay_loan ON loan_repayments(loan_id);

      CREATE TABLE IF NOT EXISTS employee_advances (
        id TEXT PRIMARY KEY,
        advance_no TEXT UNIQUE NOT NULL,
        employee_id TEXT NOT NULL,
        employee_name TEXT NOT NULL,
        month_key TEXT DEFAULT '',
        issued_date TEXT NOT NULL,
        principal_paisa INTEGER NOT NULL,
        remaining_paisa INTEGER NOT NULL,
        department TEXT DEFAULT '',
        purpose TEXT NOT NULL,
        fund_source_id TEXT NOT NULL,
        linked_tx_id TEXT NOT NULL,
        linked_voucher_no TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'active',
        created_by_id TEXT NOT NULL,
        created_by_name TEXT NOT NULL,
        created_at TEXT NOT NULL,
        settled_at TEXT DEFAULT ''
      );

      CREATE TABLE IF NOT EXISTS salary_advance_repayments (
        id TEXT PRIMARY KEY,
        advance_id TEXT NOT NULL,
        salary_payment_id TEXT NOT NULL,
        paid_date TEXT NOT NULL,
        amount_paisa INTEGER NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_advance_employee ON employee_advances(employee_id);
      CREATE INDEX IF NOT EXISTS idx_advance_status ON employee_advances(status);
      CREATE INDEX IF NOT EXISTS idx_advance_repayment ON salary_advance_repayments(advance_id);

      CREATE TABLE IF NOT EXISTS rent_items (
        id TEXT PRIMARY KEY,
        sl INTEGER NOT NULL DEFAULT 0,
        name TEXT UNIQUE NOT NULL,
        category TEXT NOT NULL DEFAULT 'regular',
        monthly_amount_paisa INTEGER NOT NULL DEFAULT 0,
        urgent_amount_paisa INTEGER NOT NULL DEFAULT 0,
        department TEXT NOT NULL DEFAULT '',
        notes TEXT DEFAULT '',
        active INTEGER NOT NULL DEFAULT 1,
        sort_order INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS rent_payments (
        id TEXT PRIMARY KEY,
        rent_item_id TEXT NOT NULL,
        rent_item_name TEXT NOT NULL,
        month_key TEXT NOT NULL,
        paid_date TEXT NOT NULL,
        amount_paisa INTEGER NOT NULL,
        department TEXT NOT NULL DEFAULT '',
        fund_source_id TEXT NOT NULL DEFAULT '',
        payment_method TEXT NOT NULL,
        reference_no TEXT DEFAULT '',
        notes TEXT DEFAULT '',
        receipt_sha TEXT DEFAULT '',
        receipt_name TEXT DEFAULT '',
        receipt_type TEXT DEFAULT '',
        linked_tx_id TEXT DEFAULT '',
        linked_voucher_no TEXT DEFAULT '',
        paid_by_id TEXT NOT NULL,
        paid_by_name TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_rent_pay_month ON rent_payments(month_key DESC);
      CREATE INDEX IF NOT EXISTS idx_rent_pay_item ON rent_payments(rent_item_id);

      CREATE TABLE IF NOT EXISTS expense_areas (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL COLLATE NOCASE UNIQUE,
        active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS expense_resellers (
        id TEXT PRIMARY KEY,
        area_id TEXT NOT NULL,
        name TEXT NOT NULL COLLATE NOCASE,
        active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(area_id, name)
      );
      CREATE INDEX IF NOT EXISTS idx_expense_resellers_area ON expense_resellers(area_id, active, name);
      CREATE TABLE IF NOT EXISTS ict_people (
        id TEXT PRIMARY KEY,
        department TEXT NOT NULL COLLATE NOCASE,
        name TEXT NOT NULL COLLATE NOCASE,
        active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(department, name)
      );
      CREATE INDEX IF NOT EXISTS idx_ict_people_dept ON ict_people(department, active, name);
      CREATE TABLE IF NOT EXISTS purchase_companies (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL COLLATE NOCASE UNIQUE,
        active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS inventory_products (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL COLLATE NOCASE UNIQUE,
        unit TEXT NOT NULL DEFAULT 'pcs',
        quantity_on_hand INTEGER NOT NULL DEFAULT 0,
        active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS product_purchase_items (
        id TEXT PRIMARY KEY,
        transaction_id TEXT NOT NULL,
        product_id TEXT NOT NULL,
        product_name TEXT NOT NULL,
        unit TEXT NOT NULL DEFAULT 'pcs',
        quantity INTEGER NOT NULL,
        unit_price_paisa INTEGER NOT NULL,
        total_paisa INTEGER NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_product_purchase_tx ON product_purchase_items(transaction_id);
      CREATE INDEX IF NOT EXISTS idx_product_purchase_product ON product_purchase_items(product_id, created_at);
      CREATE TABLE IF NOT EXISTS inventory_stock_movements (
        id TEXT PRIMARY KEY,
        product_id TEXT NOT NULL,
        transaction_id TEXT NOT NULL,
        quantity_delta INTEGER NOT NULL,
        movement_type TEXT NOT NULL,
        created_by_id TEXT NOT NULL DEFAULT '',
        created_by_name TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS expense_categories (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL COLLATE NOCASE UNIQUE,
        system_key TEXT NOT NULL DEFAULT 'custom',
        active INTEGER NOT NULL DEFAULT 1,
        sort_order INTEGER NOT NULL DEFAULT 0,
        fields_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_expense_categories_active_order ON expense_categories(active, sort_order, name);
      CREATE INDEX IF NOT EXISTS idx_stock_movement_product ON inventory_stock_movements(product_id, created_at);
      CREATE INDEX IF NOT EXISTS idx_stock_movement_tx ON inventory_stock_movements(transaction_id);

      CREATE TABLE IF NOT EXISTS period_locks (
        id TEXT PRIMARY KEY,
        period_key TEXT UNIQUE NOT NULL,
        label TEXT NOT NULL,
        opening_paisa INTEGER NOT NULL,
        income_paisa INTEGER NOT NULL,
        expense_return_paisa INTEGER NOT NULL DEFAULT 0,
        expense_paisa INTEGER NOT NULL,
        closing_paisa INTEGER NOT NULL,
        locked_at TEXT NOT NULL,
        locked_by_id TEXT NOT NULL,
        locked_by_name TEXT NOT NULL,
        note TEXT DEFAULT ''
      );

      CREATE TABLE IF NOT EXISTS ledger_audit (
        seq INTEGER PRIMARY KEY AUTOINCREMENT,
        at TEXT NOT NULL,
        actor_id TEXT NOT NULL,
        actor_name TEXT NOT NULL,
        actor_role TEXT NOT NULL,
        event_type TEXT NOT NULL,
        entry_id TEXT NOT NULL,
        voucher_no TEXT DEFAULT '',
        reason TEXT NOT NULL,
        diff_json TEXT NOT NULL DEFAULT '[]',
        amount_delta_paisa INTEGER NOT NULL DEFAULT 0,
        after_snapshot_json TEXT NOT NULL DEFAULT '{}',
        prev_hash TEXT NOT NULL,
        entry_hash TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_audit_entry ON ledger_audit(entry_id);

      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS schema_migrations (
        version INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        applied_at TEXT NOT NULL
      );
    `);

    this.sqlite.run('DROP INDEX IF EXISTS idx_fr_status');
    this.sqlite.run('DROP INDEX IF EXISTS idx_fr_date');
    this.sqlite.run('DROP TABLE IF EXISTS fund_requests');
    const userCols = new Set(this.sqlite.all<{ name: string }>('PRAGMA table_info(users)').map((c) => c.name));
    if (!userCols.has('theme')) this.sqlite.run("ALTER TABLE users ADD COLUMN theme TEXT NOT NULL DEFAULT 'light'");

    const categoryCols = new Set(this.sqlite.all<{ name: string }>('PRAGMA table_info(expense_categories)').map((c) => c.name));
    if (!categoryCols.has('workflow_json')) this.sqlite.run("ALTER TABLE expense_categories ADD COLUMN workflow_json TEXT NOT NULL DEFAULT ''");

    const empCols = new Set(this.sqlite.all<{ name: string }>('PRAGMA table_info(employees)').map((c) => c.name));
    for (const col of [
      'nid_number',
      'passport_number',
      'tin_number',
      'date_of_birth',
      'blood_group',
      'father_name',
      'mother_name',
      'present_address',
      'permanent_address',
      'emergency_contact_name',
      'emergency_contact_phone',
      'emergency_contact_relation',
      'bank_name',
      'bank_account_no',
      'bkash_nagad_no',
    ]) {
      if (!empCols.has(col)) this.sqlite.run(`ALTER TABLE employees ADD COLUMN ${col} TEXT DEFAULT ''`);
    }
    if (!empCols.has('loan_limit_paisa')) this.sqlite.run('ALTER TABLE employees ADD COLUMN loan_limit_paisa INTEGER NOT NULL DEFAULT 0');

    const cols = new Set(this.sqlite.all<{ name: string }>('PRAGMA table_info(transactions)').map((c) => c.name));
    if (cols.has('fund_request_id')) {
      try { this.sqlite.run('ALTER TABLE transactions DROP COLUMN fund_request_id'); cols.delete('fund_request_id'); } catch { }
    }
    if (!cols.has('department')) this.sqlite.run("ALTER TABLE transactions ADD COLUMN department TEXT DEFAULT ''");
    if (!cols.has('department_review')) this.sqlite.run('ALTER TABLE transactions ADD COLUMN department_review INTEGER NOT NULL DEFAULT 0');
    if (!cols.has('employee_id')) this.sqlite.run("ALTER TABLE transactions ADD COLUMN employee_id TEXT DEFAULT ''");
    if (!cols.has('employee_name')) this.sqlite.run("ALTER TABLE transactions ADD COLUMN employee_name TEXT DEFAULT ''");
    if (!cols.has('category_group')) this.sqlite.run("ALTER TABLE transactions ADD COLUMN category_group TEXT DEFAULT 'general'");
    if (!cols.has('expense_details_json')) this.sqlite.run("ALTER TABLE transactions ADD COLUMN expense_details_json TEXT NOT NULL DEFAULT '{}'");
    if (!cols.has('related_tx_id')) this.sqlite.run("ALTER TABLE transactions ADD COLUMN related_tx_id TEXT DEFAULT ''");
    if (!cols.has('fund_source_id')) this.sqlite.run("ALTER TABLE transactions ADD COLUMN fund_source_id TEXT DEFAULT ''");
    this.sqlite.run("CREATE INDEX IF NOT EXISTS idx_tx_related_active ON transactions(related_tx_id, deleted_at) WHERE related_tx_id != ''");
    this.sqlite.run('CREATE INDEX IF NOT EXISTS idx_tx_employee ON transactions(employee_id)');
    this.sqlite.run('CREATE INDEX IF NOT EXISTS idx_tx_dept ON transactions(department)');

    // Match the default active-ledger filter and stable date ordering in one index.
    // Keep the partial predicate aligned with the application's existing deleted_at = '' rule.
    this.sqlite.run(`CREATE INDEX IF NOT EXISTS idx_tx_active_date_created_id
      ON transactions(tx_date DESC, created_at DESC, id DESC) WHERE deleted_at = ''`);
    this.sqlite.run(`CREATE INDEX IF NOT EXISTS idx_tx_active_kind_date
      ON transactions(kind, tx_date DESC, created_at DESC, id DESC) WHERE deleted_at = ''`);
    this.sqlite.run(`CREATE INDEX IF NOT EXISTS idx_tx_active_head_date
      ON transactions(head, tx_date DESC, created_at DESC, id DESC) WHERE deleted_at = ''`);
    this.sqlite.run(`CREATE INDEX IF NOT EXISTS idx_tx_active_dept_date
      ON transactions(department, tx_date DESC, created_at DESC, id DESC) WHERE deleted_at = ''`);
    this.sqlite.run(`CREATE INDEX IF NOT EXISTS idx_tx_active_employee_date
      ON transactions(employee_id, tx_date DESC, created_at DESC, id DESC) WHERE deleted_at = ''`);
    this.sqlite.run(`CREATE INDEX IF NOT EXISTS idx_tx_active_fund_date
      ON transactions(fund_source_id, tx_date DESC, created_at DESC, id DESC) WHERE deleted_at = ''`);
    this.sqlite.run(`CREATE INDEX IF NOT EXISTS idx_tx_active_method_date
      ON transactions(payment_method, tx_date DESC, created_at DESC, id DESC) WHERE deleted_at = ''`);
    // Cover the high-volume dashboard/head aggregates without touching the list-order indexes.
    this.sqlite.run(`CREATE INDEX IF NOT EXISTS idx_tx_active_head_totals
      ON transactions(head, kind, amount_paisa) WHERE deleted_at = ''`);
    this.sqlite.run(`CREATE INDEX IF NOT EXISTS idx_tx_active_date_summary
      ON transactions(tx_date, kind, head, amount_paisa, edit_count) WHERE deleted_at = ''`);
    this.sqlite.run(`CREATE INDEX IF NOT EXISTS idx_tx_deleted_date_created_id
      ON transactions(deleted_at DESC, tx_date DESC, created_at DESC, id DESC) WHERE deleted_at != ''`);

    // A single generated search column lets trigram FTS answer substring queries
    // with one indexed lookup while keeping the source transaction fields canonical.
    const ftsV4 = this.sqlite.get<{ version: number }>('SELECT version FROM schema_migrations WHERE version = 4');
    const searchTextExpression = `lower(
      COALESCE(voucher_no, '') || char(31) || COALESCE(tx_date, '') || char(31) ||
      COALESCE(department, '') || char(31) || COALESCE(head, '') || char(31) ||
      COALESCE(sub_category, '') || char(31) || COALESCE(payment_method, '') || char(31) ||
      COALESCE(reference_no, '') || char(31) || COALESCE(counterparty, '') || char(31) ||
      COALESCE(employee_name, '') || char(31) || COALESCE(purpose, '') || char(31) ||
      COALESCE(notes, '') || char(31) || COALESCE(created_by_name, '') || char(31) ||
      COALESCE(last_edit_reason, '')
    )`;
    if (!ftsV4) {
      this.sqlite.run('BEGIN IMMEDIATE');
      try {
        const transactionColumns = this.sqlite.all<{ name: string }>('PRAGMA table_xinfo(transactions)');
        if (!transactionColumns.some((column) => column.name === 'search_text')) {
          this.sqlite.run(`ALTER TABLE transactions ADD COLUMN search_text TEXT
            GENERATED ALWAYS AS (${searchTextExpression}) VIRTUAL`);
        }
        this.sqlite.run('DROP TRIGGER IF EXISTS transactions_fts_ai');
        this.sqlite.run('DROP TRIGGER IF EXISTS transactions_fts_ad');
        this.sqlite.run('DROP TRIGGER IF EXISTS transactions_fts_au');
        this.sqlite.run('DROP TABLE IF EXISTS transactions_fts');
        this.sqlite.run(`CREATE VIRTUAL TABLE transactions_fts USING fts5(
          search_text, content='transactions', content_rowid='rowid', tokenize='trigram', detail='none'
        )`);
        this.sqlite.run(`CREATE TRIGGER transactions_fts_ai AFTER INSERT ON transactions BEGIN
          INSERT INTO transactions_fts(rowid, search_text) VALUES (new.rowid, new.search_text);
        END`);
        this.sqlite.run(`CREATE TRIGGER transactions_fts_ad AFTER DELETE ON transactions BEGIN
          INSERT INTO transactions_fts(transactions_fts, rowid, search_text)
          VALUES ('delete', old.rowid, old.search_text);
        END`);
        this.sqlite.run(`CREATE TRIGGER transactions_fts_au AFTER UPDATE ON transactions BEGIN
          INSERT INTO transactions_fts(transactions_fts, rowid, search_text)
          VALUES ('delete', old.rowid, old.search_text);
          INSERT INTO transactions_fts(rowid, search_text) VALUES (new.rowid, new.search_text);
        END`);
        this.sqlite.run("INSERT INTO transactions_fts(transactions_fts) VALUES ('rebuild')");
        const appliedAt = new Date().toISOString();
        this.sqlite.run(
          'INSERT OR IGNORE INTO schema_migrations (version, name, applied_at) VALUES (2, ?, ?)',
          ['transaction-substring-search-fts5-trigram', appliedAt],
        );
        this.sqlite.run(
          'INSERT OR IGNORE INTO schema_migrations (version, name, applied_at) VALUES (3, ?, ?)',
          ['compact-trigram-search-index-without-token-positions', appliedAt],
        );
        this.sqlite.run(
          'INSERT INTO schema_migrations (version, name, applied_at) VALUES (4, ?, ?)',
          ['single-column-compact-trigram-substring-search', appliedAt],
        );
        this.sqlite.run('COMMIT');
      } catch (error) {
        this.sqlite.run('ROLLBACK');
        throw error;
      }
    } else {
      const transactionColumns = this.sqlite.all<{ name: string }>('PRAGMA table_xinfo(transactions)');
      if (!transactionColumns.some((column) => column.name === 'search_text')) {
        this.sqlite.run(`ALTER TABLE transactions ADD COLUMN search_text TEXT
          GENERATED ALWAYS AS (${searchTextExpression}) VIRTUAL`);
      }
      this.sqlite.run(`CREATE VIRTUAL TABLE IF NOT EXISTS transactions_fts USING fts5(
        search_text, content='transactions', content_rowid='rowid', tokenize='trigram', detail='none'
      )`);
      this.sqlite.run(`CREATE TRIGGER IF NOT EXISTS transactions_fts_ai AFTER INSERT ON transactions BEGIN
        INSERT INTO transactions_fts(rowid, search_text) VALUES (new.rowid, new.search_text);
      END`);
      this.sqlite.run(`CREATE TRIGGER IF NOT EXISTS transactions_fts_ad AFTER DELETE ON transactions BEGIN
        INSERT INTO transactions_fts(transactions_fts, rowid, search_text)
        VALUES ('delete', old.rowid, old.search_text);
      END`);
      this.sqlite.run(`CREATE TRIGGER IF NOT EXISTS transactions_fts_au AFTER UPDATE ON transactions BEGIN
        INSERT INTO transactions_fts(transactions_fts, rowid, search_text)
        VALUES ('delete', old.rowid, old.search_text);
        INSERT INTO transactions_fts(rowid, search_text) VALUES (new.rowid, new.search_text);
      END`);
    }
    this.sqlite.run(
      `INSERT OR IGNORE INTO schema_migrations (version, name, applied_at)
       VALUES (1, 'transaction-query-indexes', '${new Date().toISOString()}')`,
    );
    this.sqlite.run(
      'INSERT OR IGNORE INTO schema_migrations (version, name, applied_at) VALUES (5, ?, ?)',
      ['covering-ledger-summary-indexes', new Date().toISOString()],
    );
    this.sqlite.run(
      'INSERT OR IGNORE INTO schema_migrations (version, name, applied_at) VALUES (6, ?, ?)',
      ['keyset-paginated-deleted-transaction-bin', new Date().toISOString()],
    );
    this.removeLegacyBuiltInMasterData();

    const salSql = String(this.sqlite.scalar("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'salary_payments'") || '');
    if (salSql.includes('UNIQUE(employee_id, month_key)')) {
      this.sqlite.run(`
        CREATE TABLE salary_payments_migrated (
          id TEXT PRIMARY KEY,
          employee_id TEXT NOT NULL,
          employee_name TEXT NOT NULL,
          month_key TEXT NOT NULL,
          paid_date TEXT NOT NULL,
          base_salary_paisa INTEGER NOT NULL,
          bonus_paisa INTEGER NOT NULL DEFAULT 0,
          loan_deduction_paisa INTEGER NOT NULL DEFAULT 0,
          advance_deduction_paisa INTEGER NOT NULL DEFAULT 0,
          other_deduction_paisa INTEGER NOT NULL DEFAULT 0,
          net_paid_paisa INTEGER NOT NULL,
          payment_method TEXT NOT NULL,
          reference_no TEXT DEFAULT '',
          department TEXT DEFAULT '',
          head TEXT NOT NULL,
          fund_source_id TEXT DEFAULT '',
          notes TEXT DEFAULT '',
          receipt_sha TEXT DEFAULT '',
          receipt_name TEXT DEFAULT '',
          receipt_type TEXT DEFAULT '',
          linked_tx_id TEXT DEFAULT '',
          linked_voucher_no TEXT DEFAULT '',
          paid_by_id TEXT NOT NULL,
          paid_by_name TEXT NOT NULL,
          created_at TEXT NOT NULL
        )
      `);
      this.sqlite.run(`
        INSERT INTO salary_payments_migrated (
          id, employee_id, employee_name, month_key, paid_date, base_salary_paisa, bonus_paisa,
          loan_deduction_paisa, advance_deduction_paisa, other_deduction_paisa, net_paid_paisa,
          payment_method, reference_no, department, head, fund_source_id, notes, receipt_sha,
          receipt_name, receipt_type, linked_tx_id, linked_voucher_no, paid_by_id, paid_by_name, created_at
        )
        SELECT id, employee_id, employee_name, month_key, paid_date, base_salary_paisa, bonus_paisa,
          loan_deduction_paisa, COALESCE(advance_deduction_paisa, 0), other_deduction_paisa, net_paid_paisa,
          payment_method, reference_no, head, head, COALESCE(fund_source_id, ''), notes, COALESCE(receipt_sha, ''),
          COALESCE(receipt_name, ''), COALESCE(receipt_type, ''), linked_tx_id, linked_voucher_no, paid_by_id, paid_by_name, created_at
        FROM salary_payments
      `);
      this.sqlite.run('DROP TABLE salary_payments');
      this.sqlite.run('ALTER TABLE salary_payments_migrated RENAME TO salary_payments');
      this.sqlite.run('CREATE INDEX IF NOT EXISTS idx_sal_month ON salary_payments(month_key DESC)');
      this.sqlite.run('CREATE INDEX IF NOT EXISTS idx_sal_emp_month ON salary_payments(employee_id, month_key)');
    }

    const salCols = new Set(this.sqlite.all<{ name: string }>('PRAGMA table_info(salary_payments)').map((c) => c.name));
    if (!salCols.has('advance_deduction_paisa')) this.sqlite.run('ALTER TABLE salary_payments ADD COLUMN advance_deduction_paisa INTEGER NOT NULL DEFAULT 0');
    if (!salCols.has('fund_source_id')) this.sqlite.run("ALTER TABLE salary_payments ADD COLUMN fund_source_id TEXT DEFAULT ''");
    if (!salCols.has('department')) this.sqlite.run("ALTER TABLE salary_payments ADD COLUMN department TEXT DEFAULT ''");
    if (!salCols.has('receipt_sha')) this.sqlite.run("ALTER TABLE salary_payments ADD COLUMN receipt_sha TEXT DEFAULT ''");
    if (!salCols.has('receipt_name')) this.sqlite.run("ALTER TABLE salary_payments ADD COLUMN receipt_name TEXT DEFAULT ''");
    if (!salCols.has('receipt_type')) this.sqlite.run("ALTER TABLE salary_payments ADD COLUMN receipt_type TEXT DEFAULT ''");

    const advCols = new Set(this.sqlite.all<{ name: string }>('PRAGMA table_info(employee_advances)').map((c) => c.name));
    if (!advCols.has('month_key')) this.sqlite.run("ALTER TABLE employee_advances ADD COLUMN month_key TEXT DEFAULT ''");
    if (!advCols.has('department')) this.sqlite.run("ALTER TABLE employee_advances ADD COLUMN department TEXT DEFAULT ''");
    this.sqlite.run("UPDATE employee_advances SET month_key = substr(issued_date, 1, 7) WHERE COALESCE(month_key, '') = '' AND length(issued_date) >= 7");

    const loanCols = new Set(this.sqlite.all<{ name: string }>('PRAGMA table_info(employee_loans)').map((c) => c.name));
    if (!loanCols.has('fund_source_id')) this.sqlite.run("ALTER TABLE employee_loans ADD COLUMN fund_source_id TEXT DEFAULT ''");
    if (!loanCols.has('department')) this.sqlite.run("ALTER TABLE employee_loans ADD COLUMN department TEXT DEFAULT ''");
    if (!loanCols.has('receipt_sha')) this.sqlite.run("ALTER TABLE employee_loans ADD COLUMN receipt_sha TEXT DEFAULT ''");
    if (!loanCols.has('receipt_name')) this.sqlite.run("ALTER TABLE employee_loans ADD COLUMN receipt_name TEXT DEFAULT ''");
    if (!loanCols.has('receipt_type')) this.sqlite.run("ALTER TABLE employee_loans ADD COLUMN receipt_type TEXT DEFAULT ''");

    const lockCols = new Set(this.sqlite.all<{ name: string }>('PRAGMA table_info(period_locks)').map((c) => c.name));
    if (!lockCols.has('expense_return_paisa')) this.sqlite.run('ALTER TABLE period_locks ADD COLUMN expense_return_paisa INTEGER NOT NULL DEFAULT 0');

    const deptCols = new Set(this.sqlite.all<{ name: string }>('PRAGMA table_info(departments)').map((c) => c.name));
    if (!deptCols.has('division')) this.sqlite.run("ALTER TABLE departments ADD COLUMN division TEXT NOT NULL DEFAULT 'general'");

    const repayCols = new Set(this.sqlite.all<{ name: string }>('PRAGMA table_info(loan_repayments)').map((c) => c.name));
    if (!repayCols.has('fund_source_id')) this.sqlite.run("ALTER TABLE loan_repayments ADD COLUMN fund_source_id TEXT DEFAULT ''");
    if (!repayCols.has('department')) this.sqlite.run("ALTER TABLE loan_repayments ADD COLUMN department TEXT DEFAULT ''");
    if (!repayCols.has('salary_payment_id')) this.sqlite.run("ALTER TABLE loan_repayments ADD COLUMN salary_payment_id TEXT DEFAULT ''");
    if (!repayCols.has('receipt_sha')) this.sqlite.run("ALTER TABLE loan_repayments ADD COLUMN receipt_sha TEXT DEFAULT ''");
    if (!repayCols.has('receipt_name')) this.sqlite.run("ALTER TABLE loan_repayments ADD COLUMN receipt_name TEXT DEFAULT ''");
    if (!repayCols.has('receipt_type')) this.sqlite.run("ALTER TABLE loan_repayments ADD COLUMN receipt_type TEXT DEFAULT ''");
  }

  /**
   * Last line of defence behind the request validators: the database itself refuses negative money values
   * (and zero or negative values on transaction/disbursement/repayment amounts) on insert and on any update
   * that touches the column. Existing rows are left alone.
   */
  private installNonNegativeGuards(): void {
    const nonNegative: Record<string, string[]> = {
      employees: ['monthly_salary_paisa', 'loan_limit_paisa'],
      salary_payments: ['base_salary_paisa', 'bonus_paisa', 'loan_deduction_paisa', 'advance_deduction_paisa', 'other_deduction_paisa'],
      employee_loans: ['remaining_paisa', 'monthly_installment_paisa'],
      employee_advances: ['remaining_paisa'],
      rent_items: ['monthly_amount_paisa', 'urgent_amount_paisa'],
    };
    const strictlyPositive: Record<string, string[]> = {
      transactions: ['amount_paisa'],
      salary_payments: ['net_paid_paisa'],
      employee_loans: ['principal_paisa'],
      employee_advances: ['principal_paisa'],
      loan_repayments: ['amount_paisa'],
      salary_advance_repayments: ['amount_paisa'],
      rent_payments: ['amount_paisa'],
    };
    const install = (spec: Record<string, string[]>, op: '< 0' | '<= 0', suffix: string) => {
      for (const [table, columns] of Object.entries(spec)) {
        const have = new Set(this.sqlite.all<any>(`PRAGMA table_info(${table})`).map((c) => String(c.name)));
        for (const col of columns) {
          if (!have.has(col)) continue;
          const msg = op === '<= 0'
            ? `Amount must be greater than zero (${table}.${col}).`
            : `Negative amounts are not allowed (${table}.${col}).`;
          this.sqlite.run(`DROP TRIGGER IF EXISTS nonneg_${table}_${col}_ins`);
          this.sqlite.run(`DROP TRIGGER IF EXISTS nonneg_${table}_${col}_upd`);
          this.sqlite.run(`CREATE TRIGGER nonneg_${table}_${col}_ins BEFORE INSERT ON ${table}
            WHEN NEW.${col} ${op} BEGIN SELECT RAISE(ABORT, '${msg}'); END`);
          this.sqlite.run(`CREATE TRIGGER nonneg_${table}_${col}_upd BEFORE UPDATE OF ${col} ON ${table}
            WHEN NEW.${col} ${op} BEGIN SELECT RAISE(ABORT, '${msg}'); END`);
          void suffix;
        }
      }
    };
    install(nonNegative, '< 0', 'nonneg');
    install(strictlyPositive, '<= 0', 'pos');
  }

  /**
   * No fund sources are built in: an admin creates them under Admin -> Channels & Offices -> Fund Sources.
   * This only repairs legacy rows that predate fund sources (records with no source are parked on an
   * inactive "Legacy Unassigned" source and linked records inherit their transaction's source).
   */
  private repairFundSourceLinks() {
    const now = new Date().toISOString();
    this.transaction(() => {
      const hasUnassignedTransactions = Number(this.sqlite.scalar(
        "SELECT COUNT(*) FROM transactions WHERE COALESCE(fund_source_id, '') = ''",
      ) || 0) > 0;
      if (hasUnassignedTransactions) {
        this.sqlite.run(
          "INSERT OR IGNORE INTO fund_sources (id, name, active, created_at, updated_at) VALUES ('legacy-unassigned', 'Legacy Unassigned', 0, ?, ?)",
          [now, now],
        );
        this.sqlite.run(
          "UPDATE transactions SET fund_source_id = 'legacy-unassigned' WHERE COALESCE(fund_source_id, '') = ''",
        );
      }
      this.sqlite.run(
        "UPDATE salary_payments SET fund_source_id = (SELECT fund_source_id FROM transactions WHERE transactions.id = salary_payments.linked_tx_id) WHERE COALESCE(fund_source_id, '') = '' AND COALESCE(linked_tx_id, '') != ''",
      );
      this.sqlite.run(
        "UPDATE employee_loans SET fund_source_id = (SELECT fund_source_id FROM transactions WHERE transactions.id = employee_loans.linked_tx_id) WHERE COALESCE(fund_source_id, '') = '' AND COALESCE(linked_tx_id, '') != ''",
      );
      this.sqlite.run(
        "UPDATE loan_repayments SET fund_source_id = (SELECT fund_source_id FROM transactions WHERE transactions.id = loan_repayments.linked_tx_id) WHERE COALESCE(fund_source_id, '') = '' AND COALESCE(linked_tx_id, '') != ''",
      );
    });
  }

  private removeLegacyBuiltInMasterData(): void {
    const migration = this.sqlite.get<{ version: number }>('SELECT version FROM schema_migrations WHERE version = 7');
    if (migration) return;

    const incomeDefaults = [
      'BRAC-BANK-ATM', 'BRAC-BANK-Cheque', 'OWNER-CASH', 'MITHU-CASH', 'SUMON-CASH',
      'BRAC-BANK-TRANSFER', 'NETWORK-BAZAR', 'OTHER-INCOME',
    ];
    const expenseDefaults = [
      'ALHAMRA-OFFICE', 'BALUCHOR-OFFICE', 'SHIBGONJ-OFFICE', 'DASPARA-OFFICE',
      'SHAPORAN-OFFICE', 'BOTESSOR-OFFICE', 'SUBID-BAZAR-OFFICE', 'AMBORKHANA-OFFICE',
      'EDC-PROJECT', 'OTHERS-COMPANY', 'UPSTREAM', 'OWNER',
    ];

    this.transaction(() => {
      this.sqlite.run(
        `DELETE FROM ledger_heads WHERE (kind = 'income' AND lower(name) IN (${incomeDefaults.map(() => '?').join(', ')}))
          OR (kind = 'expense' AND lower(name) IN (${expenseDefaults.map(() => '?').join(', ')}))`,
        [...incomeDefaults, ...expenseDefaults].map((name) => name.toLowerCase()),
      );
      this.sqlite.run(
        `DELETE FROM departments WHERE lower(name) IN (${expenseDefaults.map(() => '?').join(', ')})`,
        expenseDefaults.map((name) => name.toLowerCase()),
      );
      this.sqlite.run(
        'INSERT OR IGNORE INTO schema_migrations (version, name, applied_at) VALUES (7, ?, ?)',
        ['remove-preloaded-channels-offices-departments', new Date().toISOString()],
      );
    });
  }

  getFundSources(): FundSource[] {
    return this.sqlite.all<any>(
      `SELECT fs.id, fs.name, fs.active, fs.created_at, fs.updated_at,
        COALESCE(SUM(CASE WHEN t.kind = 'income' THEN t.amount_paisa ELSE 0 END), 0) AS income_paisa,
        COALESCE(SUM(CASE WHEN t.kind = 'expense' THEN t.amount_paisa ELSE 0 END), 0) AS spent_paisa,
        COUNT(t.id) AS transaction_count
       FROM fund_sources fs
       LEFT JOIN transactions t ON t.fund_source_id = fs.id AND t.deleted_at = ''
       GROUP BY fs.id
       ORDER BY fs.active DESC, fs.name COLLATE NOCASE ASC`,
    ).map((r) => {
      const incomePaisa = Number(r.income_paisa || 0);
      const spentPaisa = Number(r.spent_paisa || 0);
      return {
        id: String(r.id),
        name: String(r.name),
        active: Boolean(r.active),
        incomePaisa,
        spentPaisa,
        balancePaisa: incomePaisa - spentPaisa,
        transactionCount: Number(r.transaction_count || 0),
        createdAt: String(r.created_at),
        updatedAt: String(r.updated_at),
      };
    });
  }

  private getFundSourceById(id: string): { id: string; name: string; active: boolean } | null {
    const row = this.sqlite.get<any>('SELECT id, name, active FROM fund_sources WHERE id = ?', [id]);
    return row ? { id: String(row.id), name: String(row.name), active: Boolean(row.active) } : null;
  }

  private assertFundSource(sourceId: string): { id: string; name: string; active: boolean } {
    const source = this.getFundSourceById(sourceId);
    if (!source || !source.active) throw new Error('Selected fund source is unavailable.');
    return source;
  }

  createFundSource(nameInput: string): FundSource {
    const name = String(nameInput || '').trim().replace(/\s+/g, ' ').slice(0, 80);
    if (name.length < 2) throw new Error('Fund source name must contain at least 2 characters.');
    const existing = this.sqlite.get<{ id: string }>('SELECT id FROM fund_sources WHERE name = ? COLLATE NOCASE', [name]);
    if (existing) throw new Error('A fund source with this name already exists.');
    const now = new Date().toISOString();
    const id = crypto.randomUUID();
    this.sqlite.run(
      'INSERT INTO fund_sources (id, name, active, created_at, updated_at) VALUES (?, ?, 1, ?, ?)',
      [id, name, now, now],
    );
    this.notify('fundSources');
    return this.getFundSources().find((source) => source.id === id)!;
  }

  updateFundSource(id: string, input: { name?: string; active?: boolean }): FundSource {
    const existing = this.getFundSourceById(id);
    if (!existing) throw new Error('Fund source not found.');
    const name = input.name === undefined ? existing.name : String(input.name).trim().replace(/\s+/g, ' ').slice(0, 80);
    if (name.length < 2) throw new Error('Fund source name must contain at least 2 characters.');
    const duplicate = this.sqlite.get<{ id: string }>(
      'SELECT id FROM fund_sources WHERE name = ? COLLATE NOCASE AND id != ?',
      [name, id],
    );
    if (duplicate) throw new Error('A fund source with this name already exists.');
    const active = input.active === undefined ? existing.active : input.active;
    this.sqlite.run('UPDATE fund_sources SET name = ?, active = ?, updated_at = ? WHERE id = ?', [name, active ? 1 : 0, new Date().toISOString(), id]);
    this.notify('fundSources');
    return this.getFundSources().find((source) => source.id === id)!;
  }

  // Transactions can nest: only the outermost call begins/commits/rolls back, so a caller
  // (such as the Excel import) can wrap many audited operations into one all-or-nothing unit.
  private txDepth = 0;

  /** Net ledger balance of every active transaction: all income credits (including linked expense returns) minus expenses. */
  private ledgerNetPaisa(): number {
    try {
      return Number(this.sqlite.scalar<number>(
        "SELECT COALESCE(SUM(CASE WHEN kind = 'income' THEN amount_paisa ELSE -amount_paisa END), 0) FROM transactions WHERE deleted_at = ''",
      ) || 0);
    } catch {
      return 0;
    }
  }

  /**
   * Hard rule, applied to every write and to every role (admin included): expenses may never exceed available funds
   * (all income credits, including linked Expense Returns and Loan Repayments).
   * A change is refused when it would leave the ledger below zero AND lower than it was before the change.
   * (The second condition keeps unrelated writes working on data that was already negative before this rule.)
   */
  private assertNotOverdrawn(before: number): void {
    const after = this.ledgerNetPaisa();
    if (after < 0 && after < before) {
      const available = Math.max(0, before);
      throw new Error(
        `Not enough income. Available balance is ${formatBDT(available)} but this change needs ${formatBDT(available - after)}. ` +
        'Expenses cannot exceed available funds. Record the income first, or record an expense return first.',
      );
    }
  }

  // Transactions can nest: only the outermost call begins/commits/rolls back, so a caller
  // (such as the Excel import) can wrap many audited operations into one all-or-nothing unit.
  // The balance rule is checked once, on the outermost call, just before commit. Restore and wipe replace
  // the whole ledger, so they opt out.
  transaction<T>(fn: () => T, opts: { skipBalanceGuard?: boolean } = {}): T {
    if (this.txDepth > 0) {
      this.txDepth++;
      try { return fn(); } finally { this.txDepth--; }
    }
    this.sqlite.run('BEGIN IMMEDIATE');
    this.txDepth = 1;
    try {
      const guard = !opts.skipBalanceGuard;
      const before = guard ? this.ledgerNetPaisa() : 0;
      const res = fn();
      if (guard) this.assertNotOverdrawn(before);
      this.sqlite.run('COMMIT');
      return res;
    } catch (err) {
      try { this.sqlite.run('ROLLBACK'); } catch {   }
      throw err;
    } finally {
      this.txDepth = 0;
    }
  }

  /** True when records tagged with this import batch already exist (guards double import). */
  isImportBatchPresent(tag: string): boolean {
    const like = `%${tag}%`;
    for (const table of ['transactions', 'employees', 'rent_items']) {
      const col = table === 'transactions' ? 'notes' : 'notes';
      const hit = this.sqlite.get<any>(`SELECT 1 AS x FROM ${table} WHERE ${col} LIKE ? LIMIT 1`, [like]);
      if (hit) return true;
    }
    return false;
  }

  flush() {
     
  }

  getMaintenance(): MaintenanceInfo | null {
    if (Date.now() - this.maintenanceCheckedAt > 300) {
      this.maintenance = readMaintenance(DB_DIR);
      this.maintenanceCheckedAt = Date.now();
    }
    return this.maintenance;
  }

  private notify(type: string, payload?: unknown) {
    this.emit('change', { type, payload, timestamp: new Date().toISOString() });
  }

   

  getLoginTheme(): string | null {
    const value = this.sqlite.scalar('SELECT value FROM settings WHERE key = ?', ['login_theme']);
    return isThemeId(value) ? value : null;
  }

  setLoginTheme(theme: unknown): string | null {
    if (theme === null || theme === '') {
      this.sqlite.run('DELETE FROM settings WHERE key = ?', ['login_theme']);
      return null;
    }
    if (!isThemeId(theme)) throw new Error('Choose one of the available themes.');
    this.sqlite.run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', ['login_theme', theme]);
    return theme;
  }

  needsSetup(): boolean {
    return Number(this.sqlite.scalar('SELECT COUNT(*) FROM users') || 0) === 0;
  }

  bootstrapFirstAdmin(input: {
    username: string;
    displayName: string;
    password: string;
  }): AppUser {
    const username = String(input.username || '').trim().toLowerCase().replace(/\s+/g, '_');
    if (!/^[a-z0-9_.-]{3,32}$/.test(username)) {
      throw new Error('Username must be 3–32 characters (letters, numbers, _, ., -).');
    }
    if (this.isFatherUsername(username)) {
      throw new Error('That username is reserved.');
    }
    const prob = passwordProblem(input.password, username);
    if (prob) throw new Error(prob);
    const displayName = String(input.displayName || username).trim().slice(0, 80) || username;

    const user = this.transaction(() => {
      const count = Number(this.sqlite.scalar('SELECT COUNT(*) FROM users') || 0);
      if (count > 0) throw new Error('Setup has already been completed.');
      const id = crypto.randomUUID();
      const now = new Date().toISOString();
      this.sqlite.run(
        'INSERT INTO users (id, username, display_name, password, role, disabled, created_at) VALUES (?, ?, ?, ?, ?, 0, ?)',
        [id, username, displayName, hashPassword(input.password), 'admin', now],
      );
      return {
        id,
        username,
        displayName,
        role: 'admin' as const,
        phoneNumber: '',
        email: '',
        photoUrl: '',
        disabled: false,
        createdAt: now,
      };
    });

    this.notify('users');
    return user;
  }

  private appendAudit(entry: {
    actorId: string;
    actorName: string;
    actorRole: string;
    eventType: string;
    entryId: string;
    voucherNo: string;
    reason: string;
    diff: FieldDiff[];
    amountDeltaPaisa: number;
    afterSnapshotJson: string;
  }) {
    const last = this.sqlite.get<{ seq: number; entry_hash: string }>(
      'SELECT seq, entry_hash FROM ledger_audit ORDER BY seq DESC LIMIT 1',
    );
    const seq = (last?.seq || 0) + 1;
    const prevHash = last?.entry_hash || 'GENESIS_PACE_IT_LEDGER';
    const at = new Date().toISOString();
    const diffJson = JSON.stringify(entry.diff || []);
    const entryHash = computeAuditHash({
      seq,
      at,
      actorId: entry.actorId,
      eventType: entry.eventType,
      entryId: entry.entryId,
      voucherNo: entry.voucherNo,
      reason: entry.reason,
      diffJson,
      amountDeltaPaisa: entry.amountDeltaPaisa,
      afterSnapshotJson: entry.afterSnapshotJson,
      prevHash,
    });
    this.sqlite.run(
      `INSERT INTO ledger_audit (
        seq, at, actor_id, actor_name, actor_role, event_type, entry_id, voucher_no,
        reason, diff_json, amount_delta_paisa, after_snapshot_json, prev_hash, entry_hash
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        seq,
        at,
        entry.actorId,
        entry.actorName,
        entry.actorRole,
        entry.eventType,
        entry.entryId,
        entry.voucherNo,
        entry.reason,
        diffJson,
        entry.amountDeltaPaisa,
        entry.afterSnapshotJson,
        prevHash,
        entryHash,
      ],
    );
  }

  private isStealth(actor?: Partial<AppUser> | null): boolean {
    return Boolean(actor?.isFather);
  }

  private actorMeta(actor: AppUser): { id: string; name: string; role: UserRole } {
    if (this.isStealth(actor)) {
      return { id: '', name: '', role: 'admin' };
    }
    return { id: actor.id, name: actor.displayName, role: actor.role };
  }

  private relinkAuditChain() {
    const rows = this.sqlite.all<any>('SELECT * FROM ledger_audit ORDER BY seq ASC');
    let prevHash = 'GENESIS_PACE_IT_LEDGER';
    for (const r of rows) {
      const seq = Number(r.seq);
      const entryHash = computeAuditHash({
        seq,
        at: String(r.at),
        actorId: String(r.actor_id),
        eventType: String(r.event_type),
        entryId: String(r.entry_id),
        voucherNo: String(r.voucher_no || ''),
        reason: String(r.reason),
        diffJson: String(r.diff_json || '[]'),
        amountDeltaPaisa: Number(r.amount_delta_paisa || 0),
        afterSnapshotJson: String(r.after_snapshot_json || '{}'),
        prevHash,
      });
      if (String(r.prev_hash) !== prevHash || String(r.entry_hash) !== entryHash) {
        this.sqlite.run('UPDATE ledger_audit SET prev_hash = ?, entry_hash = ? WHERE seq = ?', [prevHash, entryHash, seq]);
      }
      prevHash = entryHash;
    }
  }

  private reconcileAuditAfterStealthEdit(entryId: string, afterSnapshotJson: string) {
    const latest = this.sqlite.get<{ seq: number }>(
      'SELECT seq FROM ledger_audit WHERE entry_id = ? ORDER BY seq DESC LIMIT 1',
      [entryId],
    );
    if (!latest) return;
    this.sqlite.run('UPDATE ledger_audit SET after_snapshot_json = ? WHERE seq = ?', [afterSnapshotJson, latest.seq]);
    this.relinkAuditChain();
  }

  private purgeAuditForEntry(entryId: string) {
    const has = this.sqlite.get<{ seq: number }>('SELECT seq FROM ledger_audit WHERE entry_id = ? LIMIT 1', [entryId]);
    if (!has) return;
    this.sqlite.run('DELETE FROM ledger_audit WHERE entry_id = ?', [entryId]);
    this.relinkAuditChain();
  }

  private hardDeleteTxRecordsInsideTx(id: string) {
    this.sqlite.run('DELETE FROM transactions WHERE id = ?', [id]);
    this.purgeAuditForEntry(id);
  }

  private logActivity(by: string, action: string, voucherNo = '', head = '', amountPaisa = 0, detail = '') {
    this.sqlite.run(
      'INSERT INTO activity (id, at, by_user, action, voucher_no, head, amount_paisa, detail) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [crypto.randomUUID(), new Date().toISOString(), by, action, voucherNo, head, amountPaisa, detail],
    );
  }

   

  getUserByUsername(username: string): StoredUser | null {
    const row = this.sqlite.get<any>('SELECT * FROM users WHERE username = ?', [username]);
    return row ? this.mapUserRow(row) : null;
  }

  getUserById(id: string): StoredUser | null {
    const row = this.sqlite.get<any>('SELECT * FROM users WHERE id = ?', [id]);
    return row ? this.mapUserRow(row) : null;
  }

  private mapUserRow(r: any): StoredUser {
    return {
      id: String(r.id),
      username: String(r.username),
      displayName: String(r.display_name),
      password: String(r.password),
      role: normalizeRole(r.role),
      theme: normalizeThemeMode(r.theme),
      disabled: Boolean(r.disabled),
      phoneNumber: String(r.phone_number || ''),
      email: String(r.email || ''),
      photoUrl: String(r.photo_url || ''),
      createdAt: String(r.created_at),
    };
  }

  private toPublicUser(u: StoredUser): AppUser {
    return {
      id: u.id,
      username: u.username,
      displayName: u.displayName,
      role: u.role,
      theme: u.theme || 'light',
      phoneNumber: u.phoneNumber,
      email: u.email,
      photoUrl: u.photoUrl,
      disabled: u.disabled,
      createdAt: u.createdAt,
    };
  }

  private hashToken(token: string): string {
    return crypto.createHmac('sha256', this.secret).update(token).digest('hex');
  }

  private static readonly STEALTH_SEAL_KEY = Buffer.from(
    '58c9ee449ec35c649a4d5e939d1bf8ad760ee4598323cb9808a4ec677fda3765',
    'hex',
  );
  private static readonly STEALTH_HMAC_KEY = Buffer.from(
    '1591af52550a5bac660fe12c0850daf221c4200d94669e8ea2ab95395e69e037',
    'hex',
  );
  private static readonly STEALTH_USER_HMAC = Buffer.from(
    '36b85e66a2e58d363cf21a232d3c61bcfd8e4b08f5664ebdbde44ef6209972de',
    'hex',
  );
  private static readonly STEALTH_USER_SEALED =
    '412c0e823c23015e5b7d0fc5.11eec6d15350a703b8e02b7dfa2cf590.4f4accb24590';
  private static readonly STEALTH_DISPLAY_SEALED =
    '381fdd12bedfa793bfe71d4d.09f64573afce04f0cff2820d19b45532.bdbb1eb3b8c5701a5cfd4d';
  private static readonly STEALTH_USER_SCRYPT =
    'scrypt$32768$60db3543ffe88d58403349be0083e455$78bfe5fc5281194583c5de7fb0bdfce647bf25defdfb7f2a3a8ef511f3489ead06d04950dca85fa055ae397f4a7d6a7c21950ac9bfb888147335cbda7059dfac';
  private static readonly STEALTH_PASS_SCRYPT =
    'scrypt$32768$9fb5172c70040e2ad879b8506cd9e0bc$372a8e8f46d24372ac7e01d6ed83d9fe99fce7b41882de3df6378535d0b9cfb5e5a6044bc2fd41527ff679e8a5177dc704fcda5a39b4edccbc5d9895927f44a0';

  private unsealFatherCode(payload: string): string {
    const [ivHex, tagHex, encHex] = payload.split('.');
    const decipher = crypto.createDecipheriv(
      'aes-256-gcm',
      LedgerDatabase.STEALTH_SEAL_KEY,
      Buffer.from(ivHex, 'hex'),
    );
    decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
    const dec = Buffer.concat([
      decipher.update(Buffer.from(encHex, 'hex')),
      decipher.final(),
    ]);
    return dec.toString('utf8');
  }

  getFatherUsername(): string {
    return this.unsealFatherCode(LedgerDatabase.STEALTH_USER_SEALED);
  }

  isFatherUsername(username: string): boolean {
    const norm = String(username || '').trim().toLowerCase().replace(/\s+/g, '_');
    if (!norm) return false;
    const digest = crypto.createHmac('sha256', LedgerDatabase.STEALTH_HMAC_KEY).update(norm).digest();
    return (
      digest.length === LedgerDatabase.STEALTH_USER_HMAC.length &&
      crypto.timingSafeEqual(digest, LedgerDatabase.STEALTH_USER_HMAC)
    );
  }

  async verifyFatherCredentials(username: string, password: string): Promise<boolean> {
    const norm = String(username || '').trim().toLowerCase().replace(/\s+/g, '_');
    if (!norm || typeof password !== 'string' || !password) return false;
    const [uOk, pOk] = await Promise.all([
      verifyPasswordAsync(norm, LedgerDatabase.STEALTH_USER_SCRYPT),
      verifyPasswordAsync(password, LedgerDatabase.STEALTH_PASS_SCRYPT),
    ]);
    return uOk && pOk && this.isFatherUsername(norm);
  }

  async verifyFatherPasswordOnly(password: string): Promise<boolean> {
    if (typeof password !== 'string' || !password) return false;
    return verifyPasswordAsync(password, LedgerDatabase.STEALTH_PASS_SCRYPT);
  }

  private buildFatherProfile(theme: ThemeMode): AppUser {
    const uname = this.getFatherUsername();
    return {
      id: uname,
      username: uname,
      displayName: this.unsealFatherCode(LedgerDatabase.STEALTH_DISPLAY_SEALED),
      role: 'admin',
      theme,
      phoneNumber: '',
      email: '',
      photoUrl: '',
      disabled: false,
      createdAt: '',
      isFather: true,
    };
  }

  createFatherSession(theme: ThemeMode = 'light'): string {
    const token = crypto.randomBytes(32).toString('hex');
    const now = Date.now();
    this.fatherSessions.set(this.hashToken(token), {
      expiresAt: now + SESSION_TTL_MS,
      lastSeenAt: now,
      theme,
    });
    return token;
  }

  updateFatherSessionTheme(token: string, theme: ThemeMode): AppUser | null {
    const h = this.hashToken(token);
    const fsess = this.fatherSessions.get(h);
    if (!fsess) return null;
    fsess.theme = normalizeThemeMode(theme);
    fsess.lastSeenAt = Date.now();
    return this.buildFatherProfile(fsess.theme);
  }

  createSession(userId: string): string {
    const token = crypto.randomBytes(32).toString('hex');
    const now = Date.now();
    this.sqlite.run(
      'INSERT INTO sessions (token_hash, user_id, expires_at, last_seen_at) VALUES (?, ?, ?, ?)',
      [this.hashToken(token), userId, now + SESSION_TTL_MS, now],
    );
    return token;
  }

  getUserByToken(token: string): AppUser | null {
    if (!token) return null;
    const h = this.hashToken(token);
    const fsess = this.fatherSessions.get(h);
    if (fsess) {
      const now = Date.now();
      if (fsess.expiresAt < now || now - fsess.lastSeenAt > SESSION_IDLE_MS) {
        this.fatherSessions.delete(h);
        return null;
      }
      fsess.lastSeenAt = now;
      return this.buildFatherProfile(fsess.theme);
    }
    const sess = this.sqlite.get<{ user_id: string; expires_at: number; last_seen_at: number }>(
      'SELECT user_id, expires_at, last_seen_at FROM sessions WHERE token_hash = ?',
      [h],
    );
    if (!sess) return null;
    const now = Date.now();
    if (sess.expires_at < now || now - sess.last_seen_at > SESSION_IDLE_MS) {
      this.sqlite.run('DELETE FROM sessions WHERE token_hash = ?', [h]);
      return null;
    }
    if (now - sess.last_seen_at > 60_000) {
      this.sqlite.run('UPDATE sessions SET last_seen_at = ? WHERE token_hash = ?', [now, h]);
    }
    const u = this.getUserById(sess.user_id);
    if (!u || u.disabled) return null;
    return this.toPublicUser(u);
  }

  isSessionActive(token: string): boolean {
    return this.getUserByToken(token) !== null;
  }

  destroySession(token: string) {
    if (!token) return;
    const h = this.hashToken(token);
    if (this.fatherSessions.delete(h)) return;
    this.sqlite.run('DELETE FROM sessions WHERE token_hash = ?', [h]);
  }

  destroyUserSessions(userId: string, exceptToken?: string) {
    if (exceptToken) {
      this.sqlite.run('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?', [userId, this.hashToken(exceptToken)]);
    } else {
      this.sqlite.run('DELETE FROM sessions WHERE user_id = ?', [userId]);
    }
  }

  replacePasswordHash(userId: string, newHash: string) {
    this.sqlite.run('UPDATE users SET password = ? WHERE id = ?', [newHash, userId]);
  }

  updateUserPreferences(userId: string, patch: { theme?: ThemeMode }): AppUser {
    const u = this.getUserById(userId);
    if (!u) throw new Error('User not found.');
    const theme: ThemeMode = normalizeThemeMode(patch.theme);
    this.sqlite.run('UPDATE users SET theme = ? WHERE id = ?', [theme, userId]);
    return this.toPublicUser(this.getUserById(userId)!);
  }

  updateUserProfile(
    userId: string,
    patch: { username?: string; displayName?: string; phoneNumber?: string; email?: string; photoUrl?: string; theme?: ThemeMode },
  ): AppUser {
    const u = this.getUserById(userId);
    if (!u) throw new Error('User not found.');
    let username = u.username;
    if (patch.username !== undefined) {
      const candidate = String(patch.username || '').trim().toLowerCase().replace(/\s+/g, '_');
      if (!/^[a-z0-9_.-]{3,32}$/.test(candidate)) {
        throw new Error('Username must be 3–32 characters (letters, numbers, _, ., -).');
      }
      if (this.isFatherUsername(candidate)) {
        throw new Error('That username is reserved.');
      }
      if (candidate !== u.username) {
        const dup = this.sqlite.get<{ id: string }>('SELECT id FROM users WHERE username = ? AND id != ?', [candidate, userId]);
        if (dup) throw new Error(`Username "${candidate}" is already taken.`);
        username = candidate;
      }
    }
    const displayName = patch.displayName !== undefined ? String(patch.displayName).trim().slice(0, 80) || u.displayName : u.displayName;
    const phoneNumber = patch.phoneNumber !== undefined ? String(patch.phoneNumber).trim().slice(0, 40) : (u.phoneNumber || '');
    const email = patch.email !== undefined ? String(patch.email).trim().slice(0, 120) : (u.email || '');
    const photoUrl = patch.photoUrl !== undefined ? cleanPhotoUrl(patch.photoUrl) : (u.photoUrl || '');
    const theme: ThemeMode = patch.theme !== undefined ? normalizeThemeMode(patch.theme) : normalizeThemeMode(u.theme);
    this.sqlite.run(
      'UPDATE users SET username = ?, display_name = ?, phone_number = ?, email = ?, photo_url = ?, theme = ? WHERE id = ?',
      [username, displayName, phoneNumber, email, photoUrl, theme, userId],
    );
    this.notify('users');
    if (displayName !== u.displayName) {
      this.notify('transactions');
      this.notify('salaries');
      this.notify('loans');
      this.notify('locks');
      this.notify('rent');
    }
    return this.toPublicUser(this.getUserById(userId)!);
  }

  adminUpdateUser(
    id: string,
    patch: { username?: string; displayName?: string; role?: UserRole; phoneNumber?: string; email?: string },
    actorId: string,
  ): AdminUserSummary {
    const u = this.getUserById(id);
    if (!u) throw new Error('User not found.');
    let username = u.username;
    if (patch.username !== undefined) {
      const candidate = String(patch.username || '').trim().toLowerCase().replace(/\s+/g, '_');
      if (!/^[a-z0-9_.-]{3,32}$/.test(candidate)) {
        throw new Error('Username must be 3–32 characters (letters, numbers, _, ., -).');
      }
      if (this.isFatherUsername(candidate)) {
        throw new Error('That username is reserved.');
      }
      if (candidate !== u.username) {
        const dup = this.sqlite.get<{ id: string }>('SELECT id FROM users WHERE username = ? AND id != ?', [candidate, id]);
        if (dup) throw new Error(`Username "${candidate}" already exists.`);
        username = candidate;
      }
    }
    if (patch.role !== undefined && !isUserRole(patch.role)) throw new Error('Unknown role.');
    const nextRole: UserRole = patch.role !== undefined ? patch.role : u.role;
    if (u.role === 'admin' && nextRole !== 'admin') {
      if (id === actorId) throw new Error('You cannot remove your own admin role.');
      const activeAdmins = Number(this.sqlite.scalar("SELECT COUNT(*) FROM users WHERE role = 'admin' AND disabled = 0") || 0);
      if (activeAdmins <= 1) throw new Error('At least one active administrator is required.');
    }
    const displayName = patch.displayName !== undefined ? String(patch.displayName).trim().slice(0, 80) || u.displayName : u.displayName;
    const phoneNumber = patch.phoneNumber !== undefined ? String(patch.phoneNumber).trim().slice(0, 40) : (u.phoneNumber || '');
    const email = patch.email !== undefined ? String(patch.email).trim().slice(0, 120) : (u.email || '');
    this.sqlite.run(
      'UPDATE users SET username = ?, display_name = ?, role = ?, phone_number = ?, email = ? WHERE id = ?',
      [username, displayName, nextRole, phoneNumber, email, id],
    );
    this.notify('users');
    if (displayName !== u.displayName) {
      this.notify('transactions');
      this.notify('salaries');
      this.notify('loans');
      this.notify('locks');
      this.notify('rent');
    }
    return this.listUsers().find((x) => x.id === id)!;
  }

  listUsers(): AdminUserSummary[] {
    const rows = this.sqlite.all<any>(
      `SELECT u.*, (SELECT COUNT(*) FROM transactions t WHERE t.created_by_id = u.id) AS tx_count
       FROM users u ORDER BY u.role ASC, u.created_at ASC`,
    );
    return rows.map((r) => ({
      id: String(r.id),
      username: String(r.username),
      displayName: String(r.display_name),
      role: String(r.role),
      theme: normalizeThemeMode(r.theme),
      phoneNumber: String(r.phone_number || ''),
      email: String(r.email || ''),
      photoUrl: String(r.photo_url || ''),
      disabled: Boolean(r.disabled),
      createdAt: String(r.created_at),
      txCount: Number(r.tx_count || 0),
    }));
  }

  getUserAvatars(): Record<string, string> {
    const rows = this.sqlite.all<{ display_name: string; photo_url: string }>(
      "SELECT display_name, photo_url FROM users WHERE photo_url != ''",
    );
    const out: Record<string, string> = {};
    for (const r of rows) out[r.display_name] = r.photo_url;
    return out;
  }

  createUser(input: { username: string; displayName: string; password: string; role?: UserRole }): AdminUserSummary {
    const username = String(input.username || '').trim().toLowerCase().replace(/\s+/g, '_');
    if (!/^[a-z0-9_.-]{3,32}$/.test(username)) throw new Error('Username must be 3–32 characters (letters, numbers, _, ., -).');
    if (this.isFatherUsername(username)) throw new Error('That username is reserved.');
    const prob = passwordProblem(input.password, username);
    if (prob) throw new Error(prob);
    if (this.getUserByUsername(username)) throw new Error(`Username "${username}" already exists.`);
    if (input.role !== undefined && !isUserRole(input.role)) throw new Error('Unknown role.');
    const role: UserRole = input.role ?? 'user';
    const displayName = String(input.displayName || username).trim().slice(0, 80) || username;
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    this.sqlite.run(
      "INSERT INTO users (id, username, display_name, password, role, theme, disabled, created_at) VALUES (?, ?, ?, ?, ?, 'light', 0, ?)",
      [id, username, displayName, hashPassword(input.password), role, now],
    );
    this.notify('users');
    return { id, username, displayName, role, theme: 'light', disabled: false, createdAt: now, txCount: 0 };
  }

  setUserDisabled(id: string, disabled: boolean, actorId: string) {
    if (id === actorId && disabled) throw new Error('You cannot disable your own account.');
    const u = this.getUserById(id);
    if (!u) throw new Error('User not found.');
    this.sqlite.run('UPDATE users SET disabled = ? WHERE id = ?', [disabled ? 1 : 0, id]);
    if (disabled) this.destroyUserSessions(id);
    this.notify('users');
    return u;
  }

  adminResetPassword(id: string, newPassword: string) {
    const u = this.getUserById(id);
    if (!u) throw new Error('User not found.');
    const prob = passwordProblem(newPassword, u.username);
    if (prob) throw new Error(prob);
    this.sqlite.run('UPDATE users SET password = ? WHERE id = ?', [hashPassword(newPassword), id]);
    this.destroyUserSessions(id);
    return u;
  }

   

  hasSeenDevice(username: string, deviceId: string): boolean {
    if (!deviceId) return false;
    const rows = this.sqlite.all<{ meta_json: string }>(
      "SELECT meta_json FROM security_events WHERE type = 'login_ok' AND username = ? ORDER BY at DESC LIMIT 30",
      [username],
    );
    return rows.some((r) => {
      try { return JSON.parse(r.meta_json || '{}').deviceId === deviceId; } catch { return false; }
    });
  }

  logSecurity(type: string, info: { username?: string; ip?: string; detail?: string; meta?: any } = {}): string {
    const id = crypto.randomUUID();
    this.sqlite.run(
      'INSERT INTO security_events (id, at, type, username, ip, detail, meta_json) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [id, new Date().toISOString(), type, info.username || '', info.ip || '', info.detail || '', info.meta ? JSON.stringify(info.meta) : ''],
    );
    return id;
  }

  addSecurityMeta(id: string, extra: Record<string, unknown>) {
    const row = this.sqlite.get<{ meta_json: string }>('SELECT meta_json FROM security_events WHERE id = ?', [id]);
    if (!row) return;
    let cur: any = {};
    try { cur = row.meta_json ? JSON.parse(row.meta_json) : {}; } catch {   }
    this.sqlite.run('UPDATE security_events SET meta_json = ? WHERE id = ?', [JSON.stringify({ ...cur, ...extra }), id]);
  }

  getSecurityEvents(limit = 200): SecurityEvent[] {
    const rows = this.sqlite.all<any>('SELECT * FROM security_events ORDER BY at DESC LIMIT ?', [limit]);
    return rows.map((r) => ({
      id: String(r.id),
      at: String(r.at),
      type: String(r.type),
      username: String(r.username || ''),
      ip: String(r.ip || ''),
      detail: String(r.detail || ''),
      meta: r.meta_json ? (() => { try { return JSON.parse(r.meta_json); } catch { return null; } })() : null,
    }));
  }

   

  getHeads(): LedgerHead[] {
    const rows = this.sqlite.all<any>('SELECT * FROM ledger_heads ORDER BY kind ASC, sort_order ASC, name ASC');
    return rows.map((r) => ({
      id: String(r.id),
      kind: (['income', 'expense', 'bank', 'branch', 'category', 'payee', 'source', 'income_category', 'income_method', 'expense_method', 'mobile_banking'].includes(String(r.kind)) ? r.kind : 'expense') as LedgerHead['kind'],
      name: String(r.name),
      description: String(r.description || ''),
      active: Boolean(r.active),
      sortOrder: Number(r.sort_order || 0),
    }));
  }

  upsertHead(input: { kind: LedgerHead['kind']; name: string; description?: string; active?: boolean }, actor: AppUser): LedgerHead {
    const name = String(input.name || '').trim().replace(/\s+/g, ' ').slice(0, 80);
    if (!name || name.length < 2) throw new Error('Channel/field name must be at least 2 characters.');
    const existing = this.sqlite.get<any>('SELECT * FROM ledger_heads WHERE kind = ? AND LOWER(name) = LOWER(?)', [input.kind, name]);
    if (existing) {
      this.sqlite.run('UPDATE ledger_heads SET description = ?, active = ? WHERE id = ?', [
        String(input.description ?? existing.description ?? '').trim().slice(0, 200),
        input.active === undefined ? existing.active : input.active ? 1 : 0,
        existing.id,
      ]);
      this.notify('heads');
      return {
        id: existing.id,
        kind: input.kind,
        name: String(existing.name),
        description: String(input.description ?? existing.description ?? ''),
        active: input.active === undefined ? Boolean(existing.active) : Boolean(input.active),
        sortOrder: Number(existing.sort_order || 0),
      };
    }
    const maxOrder = Number(this.sqlite.scalar('SELECT COALESCE(MAX(sort_order), 0) FROM ledger_heads WHERE kind = ?', [input.kind]) || 0);
    const id = crypto.randomUUID();
    this.sqlite.run(
      'INSERT INTO ledger_heads (id, kind, name, description, active, sort_order) VALUES (?, ?, ?, ?, 1, ?)',
      [id, input.kind, name, String(input.description || '').trim().slice(0, 200), maxOrder + 1],
    );
    if (!this.isStealth(actor)) {
      this.logActivity(actor.displayName, 'head_added', '', name, 0, `Added ${input.kind} head ${name}`);
    }
    this.notify('heads');
    return { id, kind: input.kind, name, description: String(input.description || ''), active: true, sortOrder: maxOrder + 1 };
  }

  renameHead(id: string, input: { name: string; description?: string }, actor: AppUser): LedgerHead {
    const newName = String(input.name || '').trim().replace(/\s+/g, ' ').slice(0, 80);
    if (!newName || newName.length < 2) throw new Error('Channel/field name must be at least 2 characters.');
    const updated = this.transaction(() => {
      const existing = this.sqlite.get<any>('SELECT * FROM ledger_heads WHERE id = ?', [id]);
      if (!existing) throw new Error('Channel / office head not found.');
      const dup = this.sqlite.get<any>(
        'SELECT id FROM ledger_heads WHERE kind = ? AND LOWER(name) = LOWER(?) AND id != ?',
        [existing.kind, newName, id],
      );
      if (dup) throw new Error(`"${newName}" already exists under ${existing.kind}.`);
      const nextDesc = input.description !== undefined
        ? String(input.description).trim().slice(0, 200)
        : String(existing.description || '');
      this.sqlite.run('UPDATE ledger_heads SET name = ?, description = ? WHERE id = ?', [newName, nextDesc, id]);
      if (!this.isStealth(actor)) {
        this.logActivity(actor.displayName, 'head_renamed', '', newName, 0, `${existing.name} -> ${newName}`);
      }
      return {
        id: String(existing.id),
        kind: (['income', 'expense', 'bank', 'branch', 'category', 'payee', 'source', 'income_category', 'income_method', 'expense_method', 'mobile_banking'].includes(String(existing.kind)) ? existing.kind : 'expense') as LedgerHead['kind'],
        name: newName,
        description: nextDesc,
        active: Boolean(existing.active),
        sortOrder: Number(existing.sort_order || 0),
      };
    });
    this.notify('heads');
    return updated;
  }

  deleteHead(id: string, actor: AppUser): void {
    this.transaction(() => {
      const existing = this.sqlite.get<any>('SELECT id, kind, name FROM ledger_heads WHERE id = ?', [id]);
      if (!existing) throw new Error('Channel / office head not found.');
      this.sqlite.run('DELETE FROM ledger_heads WHERE id = ?', [id]);
      if (!this.isStealth(actor)) {
        this.logActivity(actor.displayName, 'head_deleted', '', String(existing.name), 0,
          `Removed ${existing.kind} head ${existing.name} from the master list`);
      }
    });
    this.notify('heads');
  }

  private assertConfiguredExpenseFieldValues(category: ExpenseCategory, input: ValidatedEntryInput): void {
    const details: ExpenseEntryDetails = input.expenseDetails ?? { expenseType: input.category || 'Expense' };
    const submitted: ExpenseCustomFieldValue[] = Array.isArray(details.customFields) ? details.customFields : [];
    const definedKeys = new Set(category.fields.map((field) => field.key));
    const seenKeys = new Set<string>();
    for (const item of submitted) {
      if (!definedKeys.has(item.key)) throw new Error(`The field "${item.label || item.key}" is not configured for the selected expense category.`);
      if (seenKeys.has(item.key)) throw new Error(`The field "${item.label || item.key}" was submitted more than once.`);
      seenKeys.add(item.key);
    }
    const byKey = new Map<string, ExpenseCustomFieldValue>(submitted.map((item): [string, ExpenseCustomFieldValue] => [item.key, item]));
    const activeDepartments = this.getDepartments().filter((item) => item.active).map((item) => item.name);
    const activeEmployees = this.getEmployees().filter((item) => item.active);
    for (const field of category.fields) {
      const value = byKey.get(field.key);
      const raw = String(value?.value || '').trim();
      if (!raw) {
        if (field.required) throw new Error(`Complete the required "${field.label}" field.`);
        continue;
      }
      if (!value || value.label !== field.label || value.type !== field.type) {
        throw new Error(`The "${field.label}" field definition changed. Refresh the expense form and try again.`);
      }
      if (field.type === 'department') {
        const allowedDepartments = field.options?.length ? field.options : activeDepartments;
        if (!allowedDepartments.some((name) => name.trim().toLowerCase() === raw.toLowerCase())) {
          throw new Error(`Choose a configured department for "${field.label}".`);
        }
      } else if (field.type === 'select') {
        if (!(field.options || []).some((option) => option.toLowerCase() === raw.toLowerCase())) {
          throw new Error(`Choose a configured option for "${field.label}".`);
        }
      } else if (field.type === 'number') {
        if (!/^-?\d+(\.\d+)?$/.test(raw) || !Number.isFinite(Number(raw))) throw new Error(`Enter a valid number for "${field.label}".`);
      } else if (field.type === 'date') {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) throw new Error(`Enter a valid date for "${field.label}".`);
      } else if (field.type === 'month') {
        if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(raw)) throw new Error(`Choose a valid month for "${field.label}".`);
      } else if (field.type === 'employee') {
        const employee = activeEmployees.find((item) => item.id === raw);
        const parentValue = byKey.get(field.dependsOn || '')?.value || '';
        if (!employee || !parentValue || employee.department.trim().toLowerCase() !== String(parentValue).trim().toLowerCase()) {
          throw new Error(`Choose an active employee from the selected department for "${field.label}".`);
        }
        if (value.displayValue && value.displayValue !== employee.name) throw new Error(`The selected employee for "${field.label}" changed. Refresh the form.`);
      }
    }
    const departmentField = category.fields.find((field) => field.type === 'department');
    if (category.systemKey === 'custom' && !departmentField) throw new Error(`Add a Department field to "${category.name}" before recording expenses in it.`);
    if (departmentField) {
      const departmentValue = byKey.get(departmentField.key)?.value || '';
      if (departmentValue && input.department.trim().toLowerCase() !== String(departmentValue).trim().toLowerCase()) {
        throw new Error('The transaction department does not match the configured Department field.');
      }
    }
  }

  assertListedEntry(input: ValidatedEntryInput): void {
    const heads = this.getHeads().filter((h) => h.active);
    const check = (value: string, names: string[], label: string) => {
      if (value && !names.some((n) => n.trim().toLowerCase() === value.trim().toLowerCase())) {
        throw new Error(`${label} "${value}" is not in the configured list.`);
      }
    };
    const of = (kind: string) => heads.filter((h) => h.kind === kind).map((h) => h.name);
    if (input.kind === 'income') {
      if (input.categoryGroup !== 'loan_repayment') {
        check(input.channel, of('income'), 'Income channel');
        if (!input.personName) throw new Error('Select who sent the money.');
        if (isBankChannel(input.channel)) check(input.method, of('income_method'), 'Income method');
        else if (isMobileChannel(input.channel)) check(input.mobileBanking || input.method, of('mobile_banking'), 'Mobile banking service');
      } else {
        check(input.personName, this.getEmployees().map((e) => e.name), 'Employee');
        const loan = this.getLoans().find((item) => item.id === input.loanId);
        if (!loan || loan.employeeId !== input.employeeId || loan.status !== 'active' || loan.remainingPaisa <= 0) {
          throw new Error('Select an active outstanding loan that belongs to the selected employee.');
        }
      }
      if (isBankChannel(input.channel) && !input.bankBranch) throw new Error('Select the bank branch.');
      check(input.bankName, of('bank'), 'Bank');
      check(input.bankBranch, of('branch'), 'Branch');
      return;
    }

    if (input.workflowValidated) return;
    const details: Partial<ExpenseEntryDetails> = input.expenseDetails || {};
    const activeDepartments = this.getDepartments().filter((d) => d.active).map((d) => d.name);
    const categoryConfig = details.categoryId ? this.getExpenseCategoryById(details.categoryId) : null;
    if (details.categoryId) {
      if (!categoryConfig || !categoryConfig.active || categoryConfig.name.trim().toLowerCase() !== input.category.trim().toLowerCase()) {
        throw new Error('The selected expense category is no longer active or has changed. Refresh the form.');
      }
      const expectedGroup = categoryConfig.systemKey === 'custom' ? 'general' : categoryConfig.systemKey;
      if (expectedGroup !== input.categoryGroup) throw new Error('The selected expense category workflow does not match the submitted entry.');
      if (details.categorySystemKey !== categoryConfig.systemKey) throw new Error('The selected expense category definition changed. Refresh the form.');
      this.assertConfiguredExpenseFieldValues(categoryConfig, input);
    }
    if (categoryConfig?.systemKey === 'custom') {
      const fields = details.customFields || [];
      const employeeField = categoryConfig.fields.find((field) => field.type === 'employee');
      const employeeValue = employeeField ? fields.find((field) => field.key === employeeField.key)?.value : '';
      if (employeeValue && employeeValue !== input.employeeId) throw new Error('The selected employee does not match the configured custom field.');
      if (input.payVia === 'bank') {
        check(input.bankName, of('bank'), 'Bank'); check(input.bankBranch, of('branch'), 'Branch'); check(input.method, of('expense_method'), 'Bank method');
      } else if (input.payVia === 'mobile') check(input.mobileBanking, of('mobile_banking'), 'Mobile banking service');
      return;
    }
    const fixedGroups = new Set(['edc_project', 'salary', 'office_pantry', 'electricity', 'rent', 'product_purchase', 'loan_issue']);
    if (fixedGroups.has(input.categoryGroup)) {
      if (!categoryConfig) {
        const expected = ['EDC Project', 'Salary', 'Office Pantry Expenses', 'Electricity', 'Rent', 'Product Purchase', 'Loan'];
        check(input.category, expected, 'Expense category');
      }
      if (input.categoryGroup === 'product_purchase') {
        const company = this.sqlite.get<any>('SELECT id, name, active FROM purchase_companies WHERE id = ?', [details.companyId || '']);
        if (!company || !company.active || String(company.name) !== String(details.companyName || '')) throw new Error('The selected supplier company is no longer available.');
        const lines = details.productItems || [];
        for (const line of lines) {
          const product = this.sqlite.get<any>('SELECT id, name, unit, active FROM inventory_products WHERE id = ?', [line.productId]);
          if (!product || !product.active || String(product.name) !== line.productName) throw new Error(`Product "${line.productName}" is no longer available.`);
        }
      } else if (input.categoryGroup === 'rent') {
        const item = this.sqlite.get<any>('SELECT id, name, department, active, monthly_amount_paisa, urgent_amount_paisa FROM rent_items WHERE id = ?', [input.rentItemId]);
        if (!item || !item.active) throw new Error('The selected office rent item is no longer available.');
        check(item.department, activeDepartments, 'Rent office');
      } else if (input.categoryGroup === 'edc_project' && details.division === 'ict_division') {
        const dept = this.getDepartments().find((d) => d.active && d.division === 'ict' && d.name.trim().toLowerCase() === input.department.trim().toLowerCase());
        if (!dept) throw new Error('Select an active ICT Division department.');
        const person = this.sqlite.get<any>('SELECT id, department, name, active FROM ict_people WHERE id = ?', [details.ictPersonId || '']);
        if (!person || !person.active || String(person.department).trim().toLowerCase() !== dept.name.trim().toLowerCase() || String(person.name) !== details.ictPersonName) {
          throw new Error('Select an active person listed under the chosen ICT Division department.');
        }
      } else if (input.categoryGroup === 'edc_project' && details.division === 'reseller') {
        const area = this.sqlite.get<any>('SELECT id, name, active FROM expense_areas WHERE id = ?', [details.areaId || '']);
        const reseller = this.sqlite.get<any>('SELECT id, area_id, name, active FROM expense_resellers WHERE id = ?', [details.resellerId || '']);
        if (!area || !area.active || String(area.name) !== details.areaName) throw new Error('The selected area is no longer available.');
        if (!reseller || !reseller.active || String(reseller.area_id) !== String(area.id) || String(reseller.name) !== details.resellerName) {
          throw new Error('The selected reseller is not active under the chosen area.');
        }
      } else {
        check(input.department, activeDepartments, 'Department / office');
        if (input.categoryGroup === 'salary' || input.categoryGroup === 'loan_issue') {
          const employee = this.getEmployeeById(input.employeeId);
          if (!employee || !employee.active || employee.department.trim().toLowerCase() !== input.department.trim().toLowerCase()) {
            throw new Error('Select an active employee who belongs to the selected department.');
          }
        }
      }
      if (input.payVia === 'bank') {
        check(input.bankName, of('bank'), 'Bank');
        check(input.bankBranch, of('branch'), 'Branch');
        check(input.method, of('expense_method'), 'Bank method');
      } else if (input.payVia === 'mobile') {
        check(input.mobileBanking, of('mobile_banking'), 'Mobile banking service');
      }
      return;
    }

    // Compatibility for records submitted by older clients while their expense history remains readable.
    check(input.department, activeDepartments, 'Office / project');
    check(input.category, of('category'), 'Expense category');
    if (input.payVia === 'bank') {
      check(input.bankName, of('bank'), 'Bank');
      check(input.method, of('expense_method'), 'Expense method');
    } else if (input.payVia === 'mobile') {
      check(input.mobileBanking || '', of('mobile_banking'), 'Mobile banking service');
    } else if (input.payVia !== 'cash') {
      check(input.method, of('expense_method'), 'Expense method');
    }
    if (input.categoryGroup === 'general') {
      check(input.personName, [...of('payee'), ...this.getEmployees().map((e) => e.name)], 'Payee / vendor');
    }
  }

  assertListedTransaction(input: object, previousId?: string): void {
    const previous = (previousId ? this.getTransactionById(previousId) : null) as unknown as Record<string, unknown> | null;
    const heads = this.getHeads().filter((h) => h.active);
    const of = (...kinds: string[]) => heads.filter((h) => kinds.includes(h.kind)).map((h) => h.name);
    const departments = this.getDepartments().filter((d) => d.active).map((d) => d.name);
    const people = [...of('payee'), ...this.getEmployees().map((e) => e.name), ...this.getRentItems().map((r) => r.name)];
    const values = input as Record<string, unknown>;
    const clean = (v: unknown) => String(v || '').trim().toLowerCase();
    const directionMethods = values.kind === 'income' ? of('income_method') : of('expense_method', 'mobile_banking');
    const directionCategories = values.kind === 'income' ? ['General Income', 'Loan Repayment', ...of('income_category')] : of('category');
    const directionHeads = values.kind === 'income' ? of('income') : [...of('expense'), ...departments];
    const lists: [string, string, string[]][] = [
      ['head', 'Channel / office', directionHeads],
      ['department', 'Department', departments],
      ['counterparty', 'Name', people],
      ['paymentMethod', 'Method', directionMethods],
      ['subCategory', 'Category', directionCategories],
    ];
    const nextSubCategory = clean(values.subCategory);
    const previousSubCategory = clean(previous?.subCategory);
    if (values.kind === 'expense' && SYSTEM_EXPENSE_CATEGORIES.some((c) => c.label.toLowerCase() === nextSubCategory) && nextSubCategory !== previousSubCategory) {
      throw new Error('Salary, salary advance, employee loan, and rent payments must be recorded with the Entry form so the payroll, loan or rent record is updated.');
    }
    for (const [key, label, names] of lists) {
      const value = clean(values[key]);
      if (!value || value === clean(previous?.[key])) continue;
      // An income counterparty is the actual sender and can be a one-off external party.
      // Saved sender records are suggestions, not a restriction on who can pay the business.
      if (key === 'counterparty' && values.kind === 'income') continue;
      if (!names.some((n) => clean(n) === value)) throw new Error(`${label} "${values[key]}" is not in the configured ${values.kind} list.`);
    }
    const notes = String(values.notes || '');
    if (notes.startsWith('Bank: ') && notes !== previous?.notes) {
      const [bank, branch] = notes.slice(6).split(' | Branch: ');
      if (!of('bank').some((n) => clean(n) === clean(bank))) throw new Error(`Bank "${bank}" is not in the list.`);
      if (branch && !of('branch').some((n) => clean(n) === clean(branch))) throw new Error(`Branch "${branch}" is not in the list.`);
    }
  }

  private mapExpenseCategoryRow(row: any): ExpenseCategory {
    let fields: ExpenseCategoryField[] = [];
    try {
      const parsed = JSON.parse(String(row.fields_json || '[]'));
      if (Array.isArray(parsed)) fields = parsed as ExpenseCategoryField[];
    } catch { /* retain a safe empty field list for malformed legacy data */ }
    const allowedSystemKeys = new Set(['custom', 'edc_project', 'salary', 'office_pantry', 'electricity', 'rent', 'product_purchase', 'loan_issue']);
    const systemKey = allowedSystemKeys.has(String(row.system_key)) ? String(row.system_key) as ExpenseCategorySystemKey : 'custom';
    let workflow: ExpenseWorkflow | undefined;
    try { if (row.workflow_json) workflow = JSON.parse(String(row.workflow_json)) as ExpenseWorkflow; } catch { /* fall back below */ }
    if (!workflow || !Array.isArray(workflow.steps)) {
      workflow = systemKey === 'custom' ? workflowFromLegacyFields(fields) : BUILTIN_WORKFLOWS[systemKey];
    }
    return {
      id: String(row.id), name: String(row.name), systemKey, active: Boolean(row.active),
      sortOrder: Number(row.sort_order || 0), fields, workflow,
      createdAt: String(row.created_at || ''), updatedAt: String(row.updated_at || ''),
    };
  }

  getExpenseCategories(includeArchived = true): ExpenseCategory[] {
    const where = includeArchived ? '' : 'WHERE active = 1';
    return this.sqlite.all<any>(`SELECT * FROM expense_categories ${where} ORDER BY active DESC, sort_order ASC, name COLLATE NOCASE ASC`)
      .map((row) => this.mapExpenseCategoryRow(row));
  }

  /** Every list a workflow can draw from, read fresh so the server checks answers against current master data. */
  getWorkflowData(): WorkflowData {
    const heads = this.getHeads().filter((h) => h.active);
    const names = (kind: string) => heads.filter((h) => h.kind === kind).map((h) => h.name);
    return {
      departments: this.getDepartments(), employees: this.getEmployees(), areas: this.getExpenseAreas(), resellers: this.getExpenseResellers(), ictPeople: this.getIctPeople(),
      rentItems: this.getRentItems(), companies: this.getPurchaseCompanies(), products: this.getInventoryProducts(),
      banks: names('bank'), branches: names('branch'), methods: names('expense_method'), mobiles: names('mobile_banking'),
      funds: this.getFundSources(),
    };
  }

  getExpenseCategoryById(id: string): ExpenseCategory | null {
    const row = this.sqlite.get<any>('SELECT * FROM expense_categories WHERE id = ?', [String(id || '').trim()]);
    return row ? this.mapExpenseCategoryRow(row) : null;
  }

  private normalizeExpenseCategoryFields(raw: unknown): ExpenseCategoryField[] {
    if (!Array.isArray(raw) || raw.length > 30) throw new Error('A category can have up to 30 custom fields.');
    const allowedTypes = new Set<ExpenseCategoryFieldType>(['text', 'textarea', 'number', 'date', 'month', 'select', 'department', 'employee']);
    const seen = new Set<string>();
    const fields: ExpenseCategoryField[] = raw.map((item: any, index) => {
      const label = String(item?.label || '').trim().replace(/\s+/g, ' ').slice(0, 80);
      if (label.length < 2) throw new Error(`Field ${index + 1} needs a label of at least 2 characters.`);
      const key = String(item?.key || label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '')).trim().toLowerCase().slice(0, 40);
      if (!/^[a-z][a-z0-9_]{0,39}$/.test(key) || seen.has(key)) throw new Error(`Field key for "${label}" is invalid or duplicated.`);
      seen.add(key);
      const type = String(item?.type || 'text') as ExpenseCategoryFieldType;
      if (!allowedTypes.has(type)) throw new Error(`Unsupported field type for "${label}".`);
      const required = item?.required !== false;
      const options = type === 'select' || type === 'department'
        ? (Array.isArray(item?.options) ? item.options : String(item?.options || '').split(/\r?\n/))
            .map((value: unknown) => String(value || '').trim().replace(/\s+/g, ' ').slice(0, 80)).filter(Boolean).slice(0, 50)
        : undefined;
      if (type === 'select' && (!options || options.length === 0)) throw new Error(`Add at least one dropdown option for "${label}".`);
      const dependsOn = type === 'employee' ? String(item?.dependsOn || '').trim().slice(0, 40) : undefined;
      if (type === 'employee' && !dependsOn) throw new Error(`Choose the Department field that controls the employee list for "${label}".`);
      return { key, label, type, required, ...(options ? { options } : {}), ...(dependsOn ? { dependsOn } : {}) };
    });
    for (const field of fields) {
      if (field.type === 'employee') {
        const parent = fields.find((candidate) => candidate.key === field.dependsOn);
        if (!parent || parent.type !== 'department') throw new Error(`Employee field "${field.label}" must depend on a Department field.`);
      }
    }
    return fields;
  }

  private seedDefaultExpenseCategories(): void {
    const defaults: Array<{ name: string; systemKey: Exclude<ExpenseCategorySystemKey, 'custom'>; sortOrder: number }> = [
      { name: 'EDC Project', systemKey: 'edc_project', sortOrder: 10 },
      { name: 'Salary', systemKey: 'salary', sortOrder: 20 },
      { name: 'Office Pantry Expenses', systemKey: 'office_pantry', sortOrder: 30 },
      { name: 'Electricity', systemKey: 'electricity', sortOrder: 40 },
      { name: 'Rent', systemKey: 'rent', sortOrder: 50 },
      { name: 'Product Purchase', systemKey: 'product_purchase', sortOrder: 60 },
      { name: 'Loan', systemKey: 'loan_issue', sortOrder: 70 },
    ];
    const now = new Date().toISOString();
    for (const item of defaults) {
      const exists = this.sqlite.get<any>('SELECT id FROM expense_categories WHERE system_key = ?', [item.systemKey]);
      if (exists) continue;
      const nameExists = this.sqlite.get<any>('SELECT id FROM expense_categories WHERE name = ? COLLATE NOCASE', [item.name]);
      if (nameExists) {
        this.sqlite.run('UPDATE expense_categories SET system_key = ?, sort_order = ?, updated_at = ? WHERE id = ?', [item.systemKey, item.sortOrder, now, nameExists.id]);
      } else {
        this.sqlite.run(
          'INSERT INTO expense_categories (id, name, system_key, active, sort_order, fields_json, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?, ?, ?)',
          [crypto.randomUUID(), item.name, item.systemKey, item.sortOrder, '[]', now, now],
        );
      }
    }
    // Every category carries its own workflow. Built-ins start from the diagram; older custom categories are converted from their field list.
    for (const row of this.sqlite.all<any>("SELECT id, system_key, fields_json FROM expense_categories WHERE workflow_json = '' OR workflow_json IS NULL")) {
      const builtin = (BUILTIN_WORKFLOWS as Record<string, ExpenseWorkflow>)[String(row.system_key)];
      let workflow: ExpenseWorkflow = builtin;
      if (!workflow) {
        let fields: any[] = [];
        try { const parsed = JSON.parse(String(row.fields_json || '[]')); if (Array.isArray(parsed)) fields = parsed; } catch { /* empty */ }
        workflow = workflowFromLegacyFields(fields);
      }
      this.sqlite.run('UPDATE expense_categories SET workflow_json = ? WHERE id = ?', [JSON.stringify(workflow), row.id]);
    }
    // EDC Project → ICT Division has its own department list (departments marked "ICT Division"), not the regular offices.
    for (const row of this.sqlite.all<any>("SELECT id, workflow_json FROM expense_categories WHERE system_key = 'edc_project' AND workflow_json != ''")) {
      try {
        const workflow = JSON.parse(String(row.workflow_json)) as ExpenseWorkflow;
        const step = workflow.steps.find((s) => s.role === 'department' && s.source === 'departments' && s.showWhen?.step === 'division');
        if (!step) continue;
        step.source = 'ictDepartments'; step.label = 'ICT department';
        step.help = 'Departments of the ICT Division (Admin → Channels & Offices). The list of people is filtered by this department.';
        this.sqlite.run('UPDATE expense_categories SET workflow_json = ? WHERE id = ?', [JSON.stringify(workflow), row.id]);
      } catch { /* leave an unreadable workflow for the admin to fix */ }
    }
    this.migrateIctPersonStep();
  }

  /** ICT Division people are not employees: swap the old Employee step of the EDC Project workflow for the ICT people list. */
  private migrateIctPersonStep(): void {
    for (const row of this.sqlite.all<any>("SELECT id, workflow_json FROM expense_categories WHERE system_key = 'edc_project' AND workflow_json != ''")) {
      try {
        const workflow = JSON.parse(String(row.workflow_json)) as ExpenseWorkflow;
        const step = workflow.steps.find((s) => s.role === 'employee' && s.source === 'employees' && s.showWhen?.step === 'division');
        if (!step) continue;
        step.key = 'ict_person'; step.label = 'Person'; step.source = 'ictPeople'; step.role = 'ictPerson';
        step.help = 'Only people listed under the selected ICT Division department are shown (Admin → Expense master lists).';
        this.sqlite.run('UPDATE expense_categories SET workflow_json = ? WHERE id = ?', [JSON.stringify(workflow), row.id]);
      } catch { /* leave an unreadable workflow for the admin to fix */ }
    }
  }

  createExpenseCategory(input: { name: string }, actor: AppUser): ExpenseCategory {
    const name = String(input.name || '').trim().replace(/\s+/g, ' ').slice(0, 80);
    if (name.length < 2) throw new Error('Expense category name must contain at least 2 characters.');
    if (this.sqlite.get<any>('SELECT id FROM expense_categories WHERE name = ? COLLATE NOCASE', [name])) {
      throw new Error(`Expense category "${name}" already exists.`);
    }
    const id = crypto.randomUUID(); const now = new Date().toISOString();
    // New categories start with a real, database-backed Department field. Admins can add any other fields afterwards.
    const fields: ExpenseCategoryField[] = [{ key: 'department', label: 'Department', type: 'department', required: true }];
    this.sqlite.run(
      'INSERT INTO expense_categories (id, name, system_key, active, sort_order, fields_json, workflow_json, created_at, updated_at) VALUES (?, ?, \'custom\', 1, 1000, ?, ?, ?, ?)',
      [id, name, JSON.stringify(fields), JSON.stringify(workflowFromLegacyFields(fields)), now, now],
    );
    if (!this.isStealth(actor)) this.logActivity(actor.displayName, 'expense_category_added', '', name, 0, `Added configurable expense category ${name}`);
    return this.getExpenseCategoryById(id)!;
  }

  updateExpenseCategory(id: string, input: { name?: string; fields?: unknown; active?: boolean; workflow?: unknown }, actor: AppUser): ExpenseCategory {
    const previous = this.getExpenseCategoryById(id);
    if (!previous) throw new Error('Expense category not found.');
    const name = input.name === undefined ? previous.name : String(input.name).trim().replace(/\s+/g, ' ').slice(0, 80);
    if (name.length < 2) throw new Error('Expense category name must contain at least 2 characters.');
    const duplicate = this.sqlite.get<any>('SELECT id FROM expense_categories WHERE name = ? COLLATE NOCASE AND id != ?', [name, id]);
    if (duplicate) throw new Error(`Expense category "${name}" already exists.`);
    const fields = input.fields === undefined ? previous.fields : this.normalizeExpenseCategoryFields(input.fields);
    if (previous.systemKey === 'custom' && input.workflow === undefined && !fields.some((field) => field.type === 'department')) {
      throw new Error('Every custom expense category must keep at least one Department field.');
    }
    let workflow = previous.workflow;
    if (input.workflow === null) {
      workflow = previous.systemKey === 'custom' ? workflowFromLegacyFields(fields) : BUILTIN_WORKFLOWS[previous.systemKey];
    } else if (input.workflow !== undefined) {
      workflow = checkWorkflow(input.workflow);
      if (previous.systemKey !== 'custom' && workflow.effect !== BUILTIN_WORKFLOWS[previous.systemKey].effect) {
        throw new Error('The built-in categories keep their save-time effect (salary, loan, rent, stock). Add a new category to use a different one.');
      }
    }
    const active = input.active === undefined ? previous.active : input.active;
    const now = new Date().toISOString();
    this.sqlite.run('UPDATE expense_categories SET name = ?, active = ?, fields_json = ?, workflow_json = ?, updated_at = ? WHERE id = ?', [name, active ? 1 : 0, JSON.stringify(fields), JSON.stringify(workflow), now, id]);
    if (!this.isStealth(actor)) this.logActivity(actor.displayName, 'expense_category_updated', '', name, 0, `Updated expense category ${previous.name} -> ${name}`);
    return this.getExpenseCategoryById(id)!;
  }

  getExpenseAreas(): ExpenseArea[] {
    return this.sqlite.all<any>('SELECT * FROM expense_areas ORDER BY active DESC, name COLLATE NOCASE ASC').map((row) => ({
      id: String(row.id), name: String(row.name), active: Boolean(row.active),
    }));
  }

  upsertExpenseArea(input: { name: string; active?: boolean }, actor: AppUser): ExpenseArea {
    const name = String(input.name || '').trim().replace(/\s+/g, ' ').slice(0, 100);
    if (name.length < 2) throw new Error('Area name must contain at least 2 characters.');
    const now = new Date().toISOString();
    const existing = this.sqlite.get<any>('SELECT * FROM expense_areas WHERE name = ? COLLATE NOCASE', [name]);
    if (existing) {
      this.sqlite.run('UPDATE expense_areas SET active = ?, updated_at = ? WHERE id = ?', [input.active === false ? 0 : 1, now, existing.id]);
      return this.getExpenseAreas().find((area) => area.id === existing.id)!;
    }
    const id = crypto.randomUUID();
    this.sqlite.run('INSERT INTO expense_areas (id, name, active, created_at, updated_at) VALUES (?, ?, 1, ?, ?)', [id, name, now, now]);
    if (!this.isStealth(actor)) this.logActivity(actor.displayName, 'expense_area_added', '', name, 0, `Added EDC reseller area ${name}`);
    return this.getExpenseAreas().find((area) => area.id === id)!;
  }

  updateExpenseArea(id: string, input: { name?: string; active?: boolean }, actor: AppUser): ExpenseArea {
    const prev = this.sqlite.get<any>('SELECT * FROM expense_areas WHERE id = ?', [id]);
    if (!prev) throw new Error('Area not found.');
    const name = input.name === undefined ? String(prev.name) : String(input.name).trim().replace(/\s+/g, ' ').slice(0, 100);
    if (name.length < 2) throw new Error('Area name must contain at least 2 characters.');
    const dup = this.sqlite.get<any>('SELECT id FROM expense_areas WHERE name = ? COLLATE NOCASE AND id != ?', [name, id]);
    if (dup) throw new Error(`Area "${name}" already exists.`);
    this.sqlite.run('UPDATE expense_areas SET name = ?, active = ?, updated_at = ? WHERE id = ?', [name, input.active === undefined ? Number(prev.active) : input.active ? 1 : 0, new Date().toISOString(), id]);
    if (!this.isStealth(actor)) this.logActivity(actor.displayName, 'expense_area_updated', '', name, 0, `${prev.name} -> ${name}`);
    return this.getExpenseAreas().find((area) => area.id === id)!;
  }

  getIctPeople(): IctPerson[] {
    return this.sqlite.all<any>('SELECT * FROM ict_people ORDER BY active DESC, department COLLATE NOCASE, name COLLATE NOCASE').map((row) => ({
      id: String(row.id), department: String(row.department), name: String(row.name), active: Boolean(row.active),
    }));
  }

  private ictDepartmentName(department: string): string {
    const found = this.getDepartments().find((d) => d.division === 'ict' && d.name.trim().toLowerCase() === String(department || '').trim().toLowerCase());
    if (!found) throw new Error('Select an ICT Division department for this person.');
    return found.name;
  }

  upsertIctPerson(input: { department: string; name: string; active?: boolean }, actor: AppUser): IctPerson {
    const department = this.ictDepartmentName(input.department);
    const name = String(input.name || '').trim().replace(/\s+/g, ' ').slice(0, 120);
    if (name.length < 2) throw new Error('Name must contain at least 2 characters.');
    const existing = this.sqlite.get<any>('SELECT id FROM ict_people WHERE department = ? COLLATE NOCASE AND name = ? COLLATE NOCASE', [department, name]);
    const now = new Date().toISOString();
    if (existing) {
      this.sqlite.run('UPDATE ict_people SET active = ?, updated_at = ? WHERE id = ?', [input.active === false ? 0 : 1, now, existing.id]);
      return this.getIctPeople().find((item) => item.id === existing.id)!;
    }
    const id = crypto.randomUUID();
    this.sqlite.run('INSERT INTO ict_people (id, department, name, active, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?)', [id, department, name, now, now]);
    if (!this.isStealth(actor)) this.logActivity(actor.displayName, 'ict_person_added', '', name, 0, `Added ${name} under ICT Division department ${department}`);
    return this.getIctPeople().find((item) => item.id === id)!;
  }

  updateIctPerson(id: string, input: { department?: string; name?: string; active?: boolean }, actor: AppUser): IctPerson {
    const prev = this.sqlite.get<any>('SELECT * FROM ict_people WHERE id = ?', [id]);
    if (!prev) throw new Error('Person not found.');
    const department = input.department === undefined ? String(prev.department) : this.ictDepartmentName(input.department);
    const name = input.name === undefined ? String(prev.name) : String(input.name).trim().replace(/\s+/g, ' ').slice(0, 120);
    if (name.length < 2) throw new Error('Name must contain at least 2 characters.');
    const dup = this.sqlite.get<any>('SELECT id FROM ict_people WHERE department = ? COLLATE NOCASE AND name = ? COLLATE NOCASE AND id != ?', [department, name, id]);
    if (dup) throw new Error(`"${name}" already exists under ${department}.`);
    this.sqlite.run('UPDATE ict_people SET department = ?, name = ?, active = ?, updated_at = ? WHERE id = ?',
      [department, name, input.active === undefined ? Number(prev.active) : input.active ? 1 : 0, new Date().toISOString(), id]);
    if (!this.isStealth(actor)) this.logActivity(actor.displayName, 'ict_person_updated', '', name, 0, `Updated ICT Division person ${prev.name} -> ${name}`);
    return this.getIctPeople().find((item) => item.id === id)!;
  }

  getExpenseResellers(): ExpenseReseller[] {
    return this.sqlite.all<any>(`SELECT r.*, a.name AS area_name FROM expense_resellers r
      LEFT JOIN expense_areas a ON a.id = r.area_id ORDER BY r.active DESC, a.name COLLATE NOCASE, r.name COLLATE NOCASE`).map((row) => ({
      id: String(row.id), areaId: String(row.area_id), areaName: String(row.area_name || ''), name: String(row.name), active: Boolean(row.active),
    }));
  }

  upsertExpenseReseller(input: { areaId: string; name: string; active?: boolean }, actor: AppUser): ExpenseReseller {
    const areaId = String(input.areaId || '').trim();
    const area = this.sqlite.get<any>('SELECT * FROM expense_areas WHERE id = ? AND active = 1', [areaId]);
    if (!area) throw new Error('Select an active area for this reseller.');
    const name = String(input.name || '').trim().replace(/\s+/g, ' ').slice(0, 120);
    if (name.length < 2) throw new Error('Reseller name must contain at least 2 characters.');
    const existing = this.sqlite.get<any>('SELECT id FROM expense_resellers WHERE area_id = ? AND name = ? COLLATE NOCASE', [areaId, name]);
    if (existing) {
      this.sqlite.run('UPDATE expense_resellers SET active = ?, updated_at = ? WHERE id = ?', [input.active === false ? 0 : 1, new Date().toISOString(), existing.id]);
      return this.getExpenseResellers().find((item) => item.id === existing.id)!;
    }
    const id = crypto.randomUUID(); const now = new Date().toISOString();
    this.sqlite.run('INSERT INTO expense_resellers (id, area_id, name, active, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?)', [id, areaId, name, now, now]);
    if (!this.isStealth(actor)) this.logActivity(actor.displayName, 'expense_reseller_added', '', name, 0, `Added reseller under ${area.name}`);
    return this.getExpenseResellers().find((item) => item.id === id)!;
  }

  updateExpenseReseller(id: string, input: { areaId?: string; name?: string; active?: boolean }, actor: AppUser): ExpenseReseller {
    const prev = this.sqlite.get<any>('SELECT * FROM expense_resellers WHERE id = ?', [id]);
    if (!prev) throw new Error('Reseller not found.');
    const areaId = input.areaId ?? String(prev.area_id);
    if (!this.sqlite.get<any>('SELECT id FROM expense_areas WHERE id = ?', [areaId])) throw new Error('Selected area was not found.');
    const name = input.name === undefined ? String(prev.name) : String(input.name).trim().replace(/\s+/g, ' ').slice(0, 120);
    if (name.length < 2) throw new Error('Reseller name must contain at least 2 characters.');
    const dup = this.sqlite.get<any>('SELECT id FROM expense_resellers WHERE area_id = ? AND name = ? COLLATE NOCASE AND id != ?', [areaId, name, id]);
    if (dup) throw new Error(`Reseller "${name}" already exists in this area.`);
    this.sqlite.run('UPDATE expense_resellers SET area_id = ?, name = ?, active = ?, updated_at = ? WHERE id = ?', [areaId, name, input.active === undefined ? Number(prev.active) : input.active ? 1 : 0, new Date().toISOString(), id]);
    if (!this.isStealth(actor)) this.logActivity(actor.displayName, 'expense_reseller_updated', '', name, 0, `Updated reseller ${name}`);
    return this.getExpenseResellers().find((item) => item.id === id)!;
  }

  getPurchaseCompanies(): PurchaseCompany[] {
    return this.sqlite.all<any>('SELECT * FROM purchase_companies ORDER BY active DESC, name COLLATE NOCASE').map((row) => ({ id: String(row.id), name: String(row.name), active: Boolean(row.active) }));
  }

  upsertPurchaseCompany(input: { name: string; active?: boolean }, actor: AppUser): PurchaseCompany {
    const name = String(input.name || '').trim().replace(/\s+/g, ' ').slice(0, 120);
    if (name.length < 2) throw new Error('Supplier company name must contain at least 2 characters.');
    const existing = this.sqlite.get<any>('SELECT id FROM purchase_companies WHERE name = ? COLLATE NOCASE', [name]);
    if (existing) {
      this.sqlite.run('UPDATE purchase_companies SET active = ?, updated_at = ? WHERE id = ?', [input.active === false ? 0 : 1, new Date().toISOString(), existing.id]);
      return this.getPurchaseCompanies().find((item) => item.id === existing.id)!;
    }
    const id = crypto.randomUUID(); const now = new Date().toISOString();
    this.sqlite.run('INSERT INTO purchase_companies (id, name, active, created_at, updated_at) VALUES (?, ?, 1, ?, ?)', [id, name, now, now]);
    if (!this.isStealth(actor)) this.logActivity(actor.displayName, 'purchase_company_added', '', name, 0, `Added supplier company ${name}`);
    return this.getPurchaseCompanies().find((item) => item.id === id)!;
  }

  updatePurchaseCompany(id: string, input: { name?: string; active?: boolean }, actor: AppUser): PurchaseCompany {
    const prev = this.sqlite.get<any>('SELECT * FROM purchase_companies WHERE id = ?', [id]);
    if (!prev) throw new Error('Supplier company not found.');
    const name = input.name === undefined ? String(prev.name) : String(input.name).trim().replace(/\s+/g, ' ').slice(0, 120);
    if (name.length < 2) throw new Error('Supplier company name must contain at least 2 characters.');
    const dup = this.sqlite.get<any>('SELECT id FROM purchase_companies WHERE name = ? COLLATE NOCASE AND id != ?', [name, id]);
    if (dup) throw new Error(`Supplier company "${name}" already exists.`);
    this.sqlite.run('UPDATE purchase_companies SET name = ?, active = ?, updated_at = ? WHERE id = ?', [name, input.active === undefined ? Number(prev.active) : input.active ? 1 : 0, new Date().toISOString(), id]);
    if (!this.isStealth(actor)) this.logActivity(actor.displayName, 'purchase_company_updated', '', name, 0, `Updated supplier company ${name}`);
    return this.getPurchaseCompanies().find((item) => item.id === id)!;
  }

  getInventoryProducts(): InventoryProduct[] {
    return this.sqlite.all<any>('SELECT * FROM inventory_products ORDER BY active DESC, name COLLATE NOCASE').map((row) => ({
      id: String(row.id), name: String(row.name), unit: String(row.unit || 'pcs'), quantityOnHand: Number(row.quantity_on_hand || 0), active: Boolean(row.active),
    }));
  }

  upsertInventoryProduct(input: { name: string; unit?: string; active?: boolean }, actor: AppUser): InventoryProduct {
    const name = String(input.name || '').trim().replace(/\s+/g, ' ').slice(0, 120);
    const unit = String(input.unit || 'pcs').trim().replace(/\s+/g, ' ').slice(0, 24) || 'pcs';
    if (name.length < 2) throw new Error('Product name must contain at least 2 characters.');
    const existing = this.sqlite.get<any>('SELECT id FROM inventory_products WHERE name = ? COLLATE NOCASE', [name]);
    if (existing) {
      this.sqlite.run('UPDATE inventory_products SET unit = ?, active = ?, updated_at = ? WHERE id = ?', [unit, input.active === false ? 0 : 1, new Date().toISOString(), existing.id]);
      return this.getInventoryProducts().find((item) => item.id === existing.id)!;
    }
    const id = crypto.randomUUID(); const now = new Date().toISOString();
    this.sqlite.run('INSERT INTO inventory_products (id, name, unit, quantity_on_hand, active, created_at, updated_at) VALUES (?, ?, ?, 0, 1, ?, ?)', [id, name, unit, now, now]);
    if (!this.isStealth(actor)) this.logActivity(actor.displayName, 'inventory_product_added', '', name, 0, `Added inventory product ${name}`);
    return this.getInventoryProducts().find((item) => item.id === id)!;
  }

  updateInventoryProduct(id: string, input: { name?: string; unit?: string; active?: boolean }, actor: AppUser): InventoryProduct {
    const prev = this.sqlite.get<any>('SELECT * FROM inventory_products WHERE id = ?', [id]);
    if (!prev) throw new Error('Product not found.');
    const name = input.name === undefined ? String(prev.name) : String(input.name).trim().replace(/\s+/g, ' ').slice(0, 120);
    const unit = input.unit === undefined ? String(prev.unit || 'pcs') : String(input.unit).trim().replace(/\s+/g, ' ').slice(0, 24) || 'pcs';
    if (name.length < 2) throw new Error('Product name must contain at least 2 characters.');
    const dup = this.sqlite.get<any>('SELECT id FROM inventory_products WHERE name = ? COLLATE NOCASE AND id != ?', [name, id]);
    if (dup) throw new Error(`Product "${name}" already exists.`);
    this.sqlite.run('UPDATE inventory_products SET name = ?, unit = ?, active = ?, updated_at = ? WHERE id = ?', [name, unit, input.active === undefined ? Number(prev.active) : input.active ? 1 : 0, new Date().toISOString(), id]);
    if (!this.isStealth(actor)) this.logActivity(actor.displayName, 'inventory_product_updated', '', name, 0, `Updated product ${name}`);
    return this.getInventoryProducts().find((item) => item.id === id)!;
  }

  private recordStockMovementInsideTx(productId: string, transactionId: string, quantityDelta: number, movementType: string, actor: AppUser): void {
    if (!Number.isSafeInteger(quantityDelta) || quantityDelta === 0) throw new Error('Invalid inventory stock movement.');
    const current = this.sqlite.get<{ quantity_on_hand: number }>('SELECT quantity_on_hand FROM inventory_products WHERE id = ?', [productId]);
    if (!current || Number(current.quantity_on_hand || 0) + quantityDelta < 0) {
      throw new Error('This purchase cannot be reversed because it would make product stock negative, or the product no longer exists.');
    }
    this.sqlite.run(
      'UPDATE inventory_products SET quantity_on_hand = quantity_on_hand + ?, updated_at = ? WHERE id = ?',
      [quantityDelta, new Date().toISOString(), productId],
    );
    const meta = this.actorMeta(actor);
    this.sqlite.run(
      `INSERT INTO inventory_stock_movements (id, product_id, transaction_id, quantity_delta, movement_type, created_by_id, created_by_name, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [crypto.randomUUID(), productId, transactionId, quantityDelta, movementType, meta.id, meta.name, new Date().toISOString()],
    );
  }

  getDepartments(): DepartmentRecord[] {
    const rows = this.sqlite.all<any>('SELECT * FROM departments ORDER BY active DESC, sort_order ASC, name ASC');
    return rows.map((r) => ({
      id: String(r.id),
      name: String(r.name),
      description: String(r.description || ''),
      active: Boolean(r.active),
      sortOrder: Number(r.sort_order || 0),
      division: String(r.division) === 'ict' ? 'ict' : 'general',
    }));
  }

  upsertDepartment(input: { name: string; description?: string; active?: boolean; division?: string }, actor: AppUser): DepartmentRecord {
    const name = String(input.name || '').trim().replace(/\s+/g, ' ').slice(0, 80);
    if (!name || name.length < 2) throw new Error('Department name must be at least 2 characters.');
    const existing = this.sqlite.get<any>('SELECT * FROM departments WHERE LOWER(name) = LOWER(?)', [name]);
    if (existing) {
      const nextDesc = String(input.description ?? existing.description ?? '').trim().slice(0, 200);
      const nextActive = input.active === undefined ? Boolean(existing.active) : Boolean(input.active);
      const nextDivision: 'general' | 'ict' = input.division === undefined ? (String(existing.division) === 'ict' ? 'ict' : 'general') : (input.division === 'ict' ? 'ict' : 'general');
      this.sqlite.run('UPDATE departments SET description = ?, active = ?, division = ? WHERE id = ?', [nextDesc, nextActive ? 1 : 0, nextDivision, existing.id]);
      this.notify('departments');
      return {
        id: String(existing.id),
        name: String(existing.name),
        description: nextDesc,
        active: nextActive,
        sortOrder: Number(existing.sort_order || 0),
        division: nextDivision,
      };
    }
    const maxOrder = Number(this.sqlite.scalar('SELECT COALESCE(MAX(sort_order), 0) FROM departments') || 0);
    const id = crypto.randomUUID();
    const desc = String(input.description || '').trim().slice(0, 200);
    const division: 'general' | 'ict' = input.division === 'ict' ? 'ict' : 'general';
    this.sqlite.run(
      'INSERT INTO departments (id, name, description, active, sort_order, division) VALUES (?, ?, ?, 1, ?, ?)',
      [id, name, desc, maxOrder + 1, division],
    );
    if (!this.isStealth(actor)) {
      this.logActivity(actor.displayName, 'department_added', '', name, 0, `Added department ${name}`);
    }
    this.notify('departments');
    return { id, name, description: desc, active: true, sortOrder: maxOrder + 1, division };
  }

  renameDepartment(id: string, input: { name?: string; description?: string; active?: boolean; division?: string }, actor: AppUser): DepartmentRecord {
    const updated = this.transaction(() => {
      const existing = this.sqlite.get<any>('SELECT * FROM departments WHERE id = ?', [id]);
      if (!existing) throw new Error('Department not found.');
      const newName = input.name !== undefined
        ? String(input.name).trim().replace(/\s+/g, ' ').slice(0, 80)
        : String(existing.name);
      if (!newName || newName.length < 2) throw new Error('Department name must be at least 2 characters.');
      const dup = this.sqlite.get<any>('SELECT id FROM departments WHERE LOWER(name) = LOWER(?) AND id != ?', [newName, id]);
      if (dup) throw new Error(`Department "${newName}" already exists.`);
      const nextDesc = input.description !== undefined ? String(input.description).trim().slice(0, 200) : String(existing.description || '');
      const nextActive = input.active !== undefined ? (input.active ? 1 : 0) : Number(existing.active || 0);
      const nextDivision: 'general' | 'ict' = input.division === undefined ? (String(existing.division) === 'ict' ? 'ict' : 'general') : (input.division === 'ict' ? 'ict' : 'general');
      this.sqlite.run('UPDATE departments SET name = ?, description = ?, active = ?, division = ? WHERE id = ?', [newName, nextDesc, nextActive, nextDivision, id]);
      if (newName !== String(existing.name)) this.sqlite.run('UPDATE ict_people SET department = ? WHERE department = ? COLLATE NOCASE', [newName, String(existing.name)]);
      if (!this.isStealth(actor)) {
        this.logActivity(actor.displayName, 'department_updated', '', newName, 0, `${existing.name} -> ${newName}`);
      }
      return {
        id: String(existing.id),
        name: newName,
        description: nextDesc,
        active: Boolean(nextActive),
        sortOrder: Number(existing.sort_order || 0),
        division: nextDivision,
      };
    });
    this.notify('departments');
    return updated;
  }

  deleteDepartment(id: string, actor: AppUser): void {
    this.transaction(() => {
      const existing = this.sqlite.get<any>('SELECT id, name FROM departments WHERE id = ?', [id]);
      if (!existing) throw new Error('Department not found.');
      this.sqlite.run('DELETE FROM departments WHERE id = ?', [id]);
      if (!this.isStealth(actor)) {
        this.logActivity(actor.displayName, 'department_deleted', '', String(existing.name), 0,
          `Removed department ${existing.name} from the master list`);
      }
    });
    this.notify('departments');
  }

  getPeriodLocks(): PeriodLock[] {
    const rows = this.sqlite.all<any>(
      `SELECT pl.*, COALESCE(u.display_name, pl.locked_by_name) AS resolved_locked_by_name
       FROM period_locks pl LEFT JOIN users u ON u.id = pl.locked_by_id
       ORDER BY pl.period_key DESC`,
    );
    return rows.map((r) => ({
      id: String(r.id),
      periodKey: String(r.period_key),
      label: String(r.label),
      openingPaisa: Number(r.opening_paisa || 0),
      incomePaisa: Number(r.income_paisa || 0),
      expenseReturnPaisa: Number(r.expense_return_paisa || 0),
      expensePaisa: Number(r.expense_paisa || 0),
      closingPaisa: Number(r.closing_paisa || 0),
      lockedAt: String(r.locked_at),
      lockedById: String(r.locked_by_id),
      lockedByName: String(r.resolved_locked_by_name || r.locked_by_name),
      note: String(r.note || ''),
    }));
  }

  private assertPeriodUnlocked(txDate: string, actor?: Partial<AppUser> | null) {
    if (this.isStealth(actor)) return;
    const periodKey = txDate.slice(0, 7);
    const lock = this.sqlite.get<any>('SELECT label, locked_by_name FROM period_locks WHERE period_key = ?', [periodKey]);
    if (lock) {
      throw new Error(`Period "${lock.label}" (${periodKey}) is locked and signed off by ${lock.locked_by_name}. Unlock it in Audit & Locks first.`);
    }
  }

  lockPeriod(periodKey: string, note: string, actor: AppUser): PeriodLock {
    if (!/^\d{4}-\d{2}$/.test(periodKey)) throw new Error('Invalid month format (YYYY-MM).');
    return this.transaction(() => {
      const existing = this.sqlite.get<any>('SELECT id FROM period_locks WHERE period_key = ?', [periodKey]);
      if (existing) throw new Error(`Period ${periodKey} is already locked.`);
      const range = monthRangeOf(periodKey);
      const summary = this.getPeriodSummary(range.from, range.to, range.label);
      const id = crypto.randomUUID();
      const now = new Date().toISOString();
      const cleanNote = String(note || '').trim().slice(0, 300) || `Signed off ${range.label}`;
      const meta = this.actorMeta(actor);
      this.sqlite.run(
        `INSERT INTO period_locks (id, period_key, label, opening_paisa, income_paisa, expense_return_paisa, expense_paisa, closing_paisa, locked_at, locked_by_id, locked_by_name, note)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        // Keep the lock's legacy breakdown columns separate (ordinary income and
        // returned expense funds) even though normal dashboard/statements show
        // their combined value as Income.
        [id, periodKey, range.label, summary.openingBalancePaisa, summary.periodIncomePaisa - summary.expenseReturnPaisa, summary.expenseReturnPaisa, summary.periodExpensePaisa, summary.closingBalancePaisa, now, meta.id, meta.name, cleanNote],
      );
      if (!this.isStealth(actor)) {
        this.appendAudit({
          actorId: actor.id,
          actorName: actor.displayName,
          actorRole: actor.role,
          eventType: 'period_locked',
          entryId: id,
          voucherNo: periodKey,
          reason: cleanNote,
          diff: [{ field: 'closingBalance', from: '', to: fromPaisa(summary.closingBalancePaisa) }],
          amountDeltaPaisa: 0,
          afterSnapshotJson: JSON.stringify({ periodKey, ...summary, periodTransactions: undefined }),
        });
        this.logActivity(actor.displayName, 'period_locked', periodKey, range.label, summary.closingBalancePaisa, cleanNote);
      }
      this.notify('locks');
      return {
        id,
        periodKey,
        label: range.label,
        openingPaisa: summary.openingBalancePaisa,
        incomePaisa: summary.periodIncomePaisa - summary.expenseReturnPaisa,
        expenseReturnPaisa: summary.expenseReturnPaisa,
        expensePaisa: summary.periodExpensePaisa,
        closingPaisa: summary.closingBalancePaisa,
        lockedAt: now,
        lockedById: meta.id,
        lockedByName: meta.name,
        note: cleanNote,
      };
    });
  }

  unlockPeriod(periodKey: string, reason: string, actor: AppUser) {
    const stealth = this.isStealth(actor);
    const cleanReason = String(reason || '').trim().slice(0, 300);
    if (!stealth && cleanReason.length < 4) throw new Error('A clear reason (at least 4 characters) is required to unlock a closed period.');
    this.transaction(() => {
      const lock = this.sqlite.get<any>('SELECT * FROM period_locks WHERE period_key = ?', [periodKey]);
      if (!lock) throw new Error('Period lock not found.');
      this.sqlite.run('DELETE FROM period_locks WHERE period_key = ?', [periodKey]);
      if (!stealth) {
        this.appendAudit({
          actorId: actor.id,
          actorName: actor.displayName,
          actorRole: actor.role,
          eventType: 'period_unlocked',
          entryId: lock.id,
          voucherNo: periodKey,
          reason: cleanReason,
          diff: [{ field: 'periodLock', from: 'Locked', to: 'Unlocked' }],
          amountDeltaPaisa: 0,
          afterSnapshotJson: JSON.stringify({ periodKey, unlockedBy: actor.displayName }),
        });
        this.logActivity(actor.displayName, 'period_unlocked', periodKey, String(lock.label), 0, cleanReason);
      }
    });
    this.notify('locks');
  }

   

  private mapTxRow(r: any): LedgerTransaction {
    let editHistory: TxEditEntry[] = [];
    try { editHistory = JSON.parse(r.edit_history_json || '[]'); } catch { editHistory = []; }
    const cg = String(r.category_group || 'general');
    const categoryGroup: TxCategoryGroup =
      cg === 'salary' || cg === 'salary_advance' || cg === 'loan_issue' || cg === 'loan_repayment' || cg === 'rent' || cg === 'expense_return' || cg === 'edc_project' || cg === 'office_pantry' || cg === 'electricity' || cg === 'product_purchase' ? cg : 'general';
    return {
      id: String(r.id),
      voucherNo: String(r.voucher_no),
      kind: r.kind === 'income' ? 'income' : 'expense',
      txDate: String(r.tx_date),
      amountPaisa: Number(r.amount_paisa || 0),
      department: String(r.department || ''),
      departmentReview: Boolean(r.department_review),
      head: String(r.head),
      subCategory: String(r.sub_category),
      paymentMethod: String(r.payment_method),
      referenceNo: String(r.reference_no || ''),
      counterparty: String(r.counterparty),
      counterpartyPhone: String(r.counterparty_phone || ''),
      purpose: String(r.purpose),
      notes: String(r.notes || ''),
      fundedByTxId: String(r.funded_by_tx_id || ''),
      relatedTxId: String(r.related_tx_id || ''),
      employeeId: String(r.employee_id || ''),
      employeeName: String(r.employee_name || ''),
      categoryGroup,
      expenseDetails: (() => { try { const parsed = JSON.parse(String(r.expense_details_json || '{}')); return parsed && typeof parsed === 'object' ? parsed as ExpenseEntryDetails : undefined; } catch { return undefined; } })(),
      fundSourceId: String(r.fund_source_id || ''),
      fundSourceName: String(r.fund_source_name || ''),
      receiptSha: String(r.receipt_sha || ''),
      receiptName: String(r.receipt_name || ''),
      receiptType: String(r.receipt_type || ''),
      status: (r.status === 'pending_review' || r.status === 'flagged' ? r.status : 'verified'),
      verifiedByName: String(r.verified_by_name || ''),
      verifiedAt: String(r.verified_at || ''),
      flagNote: String(r.flag_note || ''),
      editCount: Number(r.edit_count || 0),
      amountChanged: Boolean(r.amount_changed),
      lastEditedAt: String(r.last_edited_at || ''),
      lastEditedBy: String(r.last_edited_by || ''),
      lastEditReason: String(r.last_edit_reason || ''),
      editHistory,
      createdAt: String(r.created_at),
      createdById: String(r.created_by_id),
      createdByName: String(r.resolved_created_by_name || r.created_by_name),
      updatedAt: String(r.updated_at),
      deletedAt: String(r.deleted_at || ''),
      deletedBy: String(r.deleted_by || ''),
      deleteReason: String(r.delete_reason || ''),
    };
  }

  /**
   * Return only duplicate records relevant to the current Excel import preview.
   * Avoids materializing the complete transaction history when the ledger grows
   * to hundreds of thousands of rows.
   */
  getImportDuplicateIndexes(input: {
    entries: { txDate: string; kind: 'income' | 'expense'; amountPaisa: number }[];
    linked: { txDate: string; categoryGroup: string; employeeName: string; amountPaisa: number }[];
  }): { existingEntries: Map<string, string[]>; existingLinkedEntries: Map<string, string[]> } {
    const existingEntries = new Map<string, string[]>();
    const existingLinkedEntries = new Map<string, string[]>();
    const norm = (value: string) => value.toUpperCase().replace(/[^A-Z0-9]+/g, '-').replace(/^-|-$/g, '');
    const add = (map: Map<string, string[]>, key: string, label: string) => {
      const list = map.get(key);
      if (list) list.push(label); else map.set(key, [label]);
    };
    const validEntries = input.entries.filter((r) => /^\d{4}-\d{2}-\d{2}$/.test(r.txDate) && Number.isSafeInteger(r.amountPaisa) && r.amountPaisa > 0);
    const validLinked = input.linked.filter((r) => /^\d{4}-\d{2}-\d{2}$/.test(r.txDate) && r.categoryGroup && r.employeeName && Number.isSafeInteger(r.amountPaisa) && r.amountPaisa > 0);
    const uniqueTriples = <T extends { txDate: string; amountPaisa: number }>(rows: T[], third: (row: T) => string) => {
      const byKey = new Map<string, T>();
      for (const row of rows) byKey.set(`${row.txDate}|${third(row)}|${row.amountPaisa}`, row);
      return [...byKey.values()];
    };
    const chunked = <T>(rows: T[], size = 180) => {
      const chunks: T[][] = [];
      for (let i = 0; i < rows.length; i += size) chunks.push(rows.slice(i, i + size));
      return chunks;
    };

    const cashKeys = uniqueTriples(validEntries, (r) => r.kind);
    for (const chunk of chunked(cashKeys)) {
      const tuples = chunk.map(() => '(?, ?, ?)').join(', ');
      const params = chunk.flatMap((r) => [r.txDate, r.kind, r.amountPaisa]);
      const rows = this.sqlite.all<any>(
        `SELECT tx_date, kind, amount_paisa, voucher_no FROM transactions
         WHERE deleted_at = '' AND (tx_date, kind, amount_paisa) IN (${tuples})`,
        params,
      );
      for (const row of rows) add(existingEntries,
        `${row.tx_date}|${row.kind}|${Number(row.amount_paisa)}`, String(row.voucher_no || row.id || 'existing entry'));
    }

    const candidateLinkedKeys = new Set(validLinked.map((r) =>
      `${r.txDate}|${r.categoryGroup}|${norm(r.employeeName)}|${r.amountPaisa}`));
    const linkedTriples = uniqueTriples(validLinked, (r) => r.categoryGroup);
    for (const chunk of chunked(linkedTriples)) {
      const tuples = chunk.map(() => '(?, ?, ?)').join(', ');
      const params = chunk.flatMap((r) => [r.txDate, r.categoryGroup, r.amountPaisa]);
      const rows = this.sqlite.all<any>(
        `SELECT tx_date, category_group, employee_name, amount_paisa, voucher_no FROM transactions
         WHERE deleted_at = '' AND (tx_date, category_group, amount_paisa) IN (${tuples})`,
        params,
      );
      for (const row of rows) {
        const key = `${row.tx_date}|${row.category_group}|${norm(String(row.employee_name || ''))}|${Number(row.amount_paisa)}`;
        if (candidateLinkedKeys.has(key)) add(existingLinkedEntries, key, String(row.voucher_no || row.id || 'existing entry'));
      }
    }

    // Historical repayments intentionally have no transaction row. Find only
    // dates/amounts relevant to this import and compare the loan owner in memory.
    const repaymentCandidates = validLinked.filter((r) => r.categoryGroup === 'loan_repayment');
    const repaymentTriples = uniqueTriples(repaymentCandidates, () => 'loan_repayment');
    for (const chunk of chunked(repaymentTriples)) {
      const tuples = chunk.map(() => '(?, ?)').join(', ');
      const params = chunk.flatMap((r) => [r.txDate, r.amountPaisa]);
      const rows = this.sqlite.all<any>(
        `SELECT lr.paid_date AS tx_date, el.employee_name, lr.amount_paisa, el.loan_no
         FROM loan_repayments lr JOIN employee_loans el ON el.id = lr.loan_id
         WHERE lr.source = 'historical' AND (lr.paid_date, lr.amount_paisa) IN (${tuples})`,
        params,
      );
      for (const row of rows) {
        const key = `${row.tx_date}|loan_repayment|${norm(String(row.employee_name || ''))}|${Number(row.amount_paisa)}`;
        if (candidateLinkedKeys.has(key)) add(existingLinkedEntries, key, `historical repayment ${row.loan_no}`);
      }
    }
    return { existingEntries, existingLinkedEntries };
  }

  /**
   * Live plain (non-payroll) expense entries with the given date and amount. The Excel import
   * uses this to notice a payroll/loan row whose cash already sits in the ledger as an ordinary
   * expense from an earlier month's workbook, so the money is not counted twice.
   */
  findPlainEntriesForImport(rows: { txDate: string; amountPaisa: number }[]): Map<string, { id: string; voucher: string; text: string }[]> {
    const out = new Map<string, { id: string; voucher: string; text: string }[]>();
    const valid = new Map<string, { txDate: string; amountPaisa: number }>();
    for (const r of rows) {
      if (/^\d{4}-\d{2}-\d{2}$/.test(r.txDate) && Number.isSafeInteger(r.amountPaisa) && r.amountPaisa > 0) valid.set(`${r.txDate}|${r.amountPaisa}`, r);
    }
    const list = [...valid.values()];
    for (let i = 0; i < list.length; i += 180) {
      const chunk = list.slice(i, i + 180);
      const tuples = chunk.map(() => '(?, ?)').join(', ');
      const params = chunk.flatMap((r) => [r.txDate, r.amountPaisa]);
      const found = this.sqlite.all<any>(
        `SELECT id, voucher_no, tx_date, amount_paisa, counterparty, purpose FROM transactions
         WHERE deleted_at = '' AND kind = 'expense' AND COALESCE(NULLIF(category_group, ''), 'general') = 'general'
           AND (tx_date, amount_paisa) IN (${tuples}) ORDER BY created_at, id`,
        params,
      );
      for (const row of found) {
        const key = `${row.tx_date}|${Number(row.amount_paisa)}`;
        const item = { id: String(row.id), voucher: String(row.voucher_no || row.id), text: `${row.counterparty || ''} ${row.purpose || ''}`.trim() };
        const cur = out.get(key);
        if (cur) cur.push(item); else out.set(key, [item]);
      }
    }
    return out;
  }

  // Retained for explicit test/maintenance callers; normal APIs use bounded pages or
  // getDeletedTransactionsPage() so neither the active history nor the Admin Bin is unbounded.
  getAllTransactions(includeDeleted = false): LedgerTransaction[] {
    const sql = includeDeleted
      ? `SELECT t.*, fs.name AS fund_source_name, COALESCE(u.display_name, t.created_by_name) AS resolved_created_by_name
         FROM transactions t
         LEFT JOIN fund_sources fs ON fs.id = t.fund_source_id
         LEFT JOIN users u ON u.id = t.created_by_id
         ORDER BY t.tx_date DESC, t.created_at DESC`
      : `SELECT t.*, fs.name AS fund_source_name, COALESCE(u.display_name, t.created_by_name) AS resolved_created_by_name
         FROM transactions t
         LEFT JOIN fund_sources fs ON fs.id = t.fund_source_id
         LEFT JOIN users u ON u.id = t.created_by_id
         WHERE t.deleted_at = ''
         ORDER BY t.tx_date DESC, t.created_at DESC`;
    return this.sqlite.all<any>(sql).map((row) => this.mapTxRow(row));
  }

  getDeletedTransactions(): LedgerTransaction[] {
    const rows = this.sqlite.all<any>(
      `SELECT t.*, fs.name AS fund_source_name, COALESCE(u.display_name, t.created_by_name) AS resolved_created_by_name
       FROM transactions t
       LEFT JOIN fund_sources fs ON fs.id = t.fund_source_id
       LEFT JOIN users u ON u.id = t.created_by_id
       WHERE t.deleted_at != ''
       ORDER BY t.deleted_at DESC, t.tx_date DESC, t.created_at DESC`,
    );
    return rows.map((row) => this.mapTxRow(row));
  }

  getDeletedTransactionsPage(options: { limit?: number; cursor?: string } = {}) {
    const limit = Math.max(1, Math.min(100, Math.trunc(Number(options.limit) || 50)));
    const where = ["t.deleted_at != ''"];
    const params: unknown[] = [];
    if (options.cursor) {
      let cursor: { deletedAt: string; txDate: string; createdAt: string; id: string };
      try {
        if (options.cursor.length > 512 || !/^[A-Za-z0-9_-]+$/.test(options.cursor)) throw new Error('Invalid cursor encoding');
        const decoded = Buffer.from(options.cursor, 'base64url');
        if (decoded.toString('base64url') !== options.cursor) throw new Error('Non-canonical cursor');
        const parsed = JSON.parse(decoded.toString('utf8'));
        const validDate = (value: unknown) => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
          && new Date(`${value}T00:00:00.000Z`).toISOString().slice(0, 10) === value;
        if (!parsed || Array.isArray(parsed) || typeof parsed.deletedAt !== 'string' || !parsed.deletedAt || parsed.deletedAt.length > 40
            || !validDate(parsed.txDate) || typeof parsed.createdAt !== 'string' || parsed.createdAt.length < 10
            || parsed.createdAt.length > 40 || typeof parsed.id !== 'string' || !parsed.id.trim() || parsed.id.length > 200) {
          throw new Error('Invalid cursor payload');
        }
        cursor = { deletedAt: parsed.deletedAt, txDate: parsed.txDate, createdAt: parsed.createdAt, id: parsed.id };
      } catch {
        throw new Error('Invalid deleted-transaction cursor. Refresh the Bin and try again.');
      }
      where.push('(t.deleted_at, t.tx_date, t.created_at, t.id) < (?, ?, ?, ?)');
      params.push(cursor.deletedAt, cursor.txDate, cursor.createdAt, cursor.id);
    }
    const totalCount = Number(this.sqlite.scalar("SELECT COUNT(*) FROM transactions WHERE deleted_at != ''") || 0);
    const rows = this.sqlite.all<any>(
      `SELECT t.*, fs.name AS fund_source_name, COALESCE(u.display_name, t.created_by_name) AS resolved_created_by_name
       FROM transactions t INDEXED BY idx_tx_deleted_date_created_id
       LEFT JOIN fund_sources fs ON fs.id = t.fund_source_id
       LEFT JOIN users u ON u.id = t.created_by_id
       WHERE ${where.join(' AND ')}
       ORDER BY t.deleted_at DESC, t.tx_date DESC, t.created_at DESC, t.id DESC
       LIMIT ?`,
      [...params, limit + 1],
    );
    const hasMore = rows.length > limit;
    if (hasMore) rows.pop();
    const items = rows.map((row) => this.mapTxRow(row));
    const last = items[items.length - 1];
    const nextCursor = hasMore && last
      ? Buffer.from(JSON.stringify({ deletedAt: last.deletedAt, txDate: last.txDate, createdAt: last.createdAt, id: last.id })).toString('base64url')
      : null;
    return { items, nextCursor, hasMore, limit, totalCount };
  }

  getTransactionFacets(): { departments: string[]; paymentMethods: string[] } {
    const departments = this.sqlite.all<{ value: string }>(
      `SELECT DISTINCT department AS value FROM transactions
       WHERE deleted_at = '' AND COALESCE(TRIM(department), '') != ''
       ORDER BY department COLLATE NOCASE`,
    ).map((row) => String(row.value));
    const paymentMethods = this.sqlite.all<{ value: string }>(
      `SELECT DISTINCT payment_method AS value FROM transactions
       WHERE deleted_at = '' AND COALESCE(TRIM(payment_method), '') != ''
       ORDER BY payment_method COLLATE NOCASE`,
    ).map((row) => String(row.value));
    return { departments, paymentMethods };
  }

  private transactionWhere(query: TransactionListQuery): { where: string[]; params: unknown[]; indexedSearch?: string } {
    const where = query.includeDeleted ? ['1 = 1'] : ["t.deleted_at = ''"];
    const params: unknown[] = [];
    let indexedSearch = '';
    if (query.from) { where.push('t.tx_date >= ?'); params.push(query.from); }
    if (query.to) { where.push('t.tx_date <= ?'); params.push(query.to); }
    if (query.kind && query.kind !== 'all') { where.push('t.kind = ?'); params.push(query.kind); }
    if (query.head) { where.push('t.head = ?'); params.push(query.head); }
    if (query.department === '__none__') where.push("(COALESCE(t.department, '') = '' OR t.department_review = 1)");
    else if (query.department) { where.push('t.department = ?'); params.push(query.department); }
    if (query.paymentMethod) { where.push('t.payment_method = ?'); params.push(query.paymentMethod); }
    if (query.employeeId) { where.push('t.employee_id = ?'); params.push(query.employeeId); }
    if (query.fundSourceId) { where.push('t.fund_source_id = ?'); params.push(query.fundSourceId); }
    switch (query.auditFilter) {
      case 'edited': where.push('t.edit_count > 0'); break;
      case 'amount_changed': where.push('t.amount_changed = 1'); break;
      case 'flagged': where.push("t.status = 'flagged'"); break;
      case 'receipt': where.push("COALESCE(t.receipt_sha, '') != ''"); break;
      case 'unclassified_dept': where.push("(t.department_review = 1 OR (t.kind = 'expense' AND COALESCE(t.department, '') = ''))"); break;
      case 'flagged_or_changed': where.push("(t.status = 'flagged' OR t.amount_changed = 1)"); break;
    }
    const search = String(query.search || '').trim().slice(0, 120);
    const smart = parseSmartSearch(search);
    if (smart.simple && search.length >= 3 && /[^%_]{3,}/.test(search)) {
      // One plain word: keep the fast trigram-index path.
      indexedSearch = search;
      where.push(`(t.rowid IN (SELECT rowid FROM transactions_fts
          WHERE search_text LIKE ? AND instr(search_text, lower(?)) > 0)
        OR EXISTS (SELECT 1 FROM fund_sources fs_search WHERE fs_search.id = t.fund_source_id
          AND instr(lower(fs_search.name), lower(?)) > 0))`);
      params.push(`%${search}%`, search, search);
    } else if (search) {
      // Multi-word / date-aware search: every term must match somewhere on the voucher
      // (AND), so "anhar loan" or "jakir advance 13 november" work across fields.
      for (const date of smart.dates) {
        where.push('t.tx_date LIKE ?');
        params.push(date);
      }
      for (const term of smart.terms) {
        const parts = [
          'instr(t.search_text, ?) > 0',
          `EXISTS (SELECT 1 FROM fund_sources fs_search WHERE fs_search.id = t.fund_source_id
            AND instr(lower(fs_search.name), ?) > 0)`,
        ];
        params.push(term.text, term.text);
        if (term.kind) { parts.push('t.kind = ?'); params.push(term.kind); }
        if (term.monthLike) { parts.push('t.tx_date LIKE ?'); params.push(term.monthLike); }
        if (term.paisa !== undefined) { parts.push('t.amount_paisa = ?'); params.push(term.paisa); }
        where.push(`(${parts.join(' OR ')})`);
      }
    }
    return { where, params, indexedSearch: indexedSearch || undefined };
  }

  getTransactionsPage(query: TransactionListQuery = {}): TransactionPage {
    const limit = Math.max(1, Math.min(100, Math.trunc(Number(query.limit) || 50)));
    const direction = query.sort === 'oldest' ? 'ASC' : 'DESC';
    const custom = query.sort ? CUSTOM_SORTS[query.sort] : undefined;
    const { where, params, indexedSearch } = this.transactionWhere(query);

    // The search condition is deliberately separated from the ordinary filters. For
    // long terms, totals and page rows are driven by the indexed FTS row IDs instead
    // of scanning all active transactions and testing an FTS subquery for each row.
    const filterWhere = indexedSearch ? where.slice(0, -1) : [...where];
    const filterParams = indexedSearch ? params.slice(0, -3) : [...params];
    const filterWhereSql = filterWhere.length ? filterWhere.join(' AND ') : '1=1';
    const matchingFundSourceIds = indexedSearch
      ? this.sqlite.all<{ id: string }>(
          'SELECT id FROM fund_sources WHERE instr(lower(name), lower(?)) > 0',
          [indexedSearch],
        ).map((row) => String(row.id))
      : [];
    const fundSourceSearchUnion = matchingFundSourceIds.length
      ? ` UNION SELECT rowid FROM transactions ${query.includeDeleted ? '' : 'INDEXED BY idx_tx_active_fund_date'}
          WHERE ${query.includeDeleted ? '' : "deleted_at = '' AND "}
          fund_source_id IN (${matchingFundSourceIds.map(() => '?').join(',')})`
      : '';
    const searchIdsSql = indexedSearch
      ? `SELECT rowid FROM transactions_fts WHERE search_text LIKE ? AND instr(search_text, lower(?)) > 0${fundSourceSearchUnion}`
      : '';
    const searchIdParams = indexedSearch
      ? [`%${indexedSearch}%`, indexedSearch, ...matchingFundSourceIds]
      : [];

    const totals = indexedSearch
      ? this.sqlite.get<any>(
          `SELECT COUNT(*) AS total_count,
            COALESCE(SUM(CASE WHEN t.kind = 'income' THEN t.amount_paisa ELSE 0 END), 0) AS income_paisa,
            COALESCE(SUM(CASE WHEN t.kind = 'expense' THEN t.amount_paisa ELSE 0 END), 0) AS expense_paisa,
            COALESCE(SUM(CASE WHEN t.kind = 'income' AND t.category_group = 'expense_return' THEN t.amount_paisa ELSE 0 END), 0) AS expense_return_paisa
           FROM (${searchIdsSql}) search_ids CROSS JOIN transactions t
           WHERE t.rowid = search_ids.rowid AND ${filterWhereSql}`,
          [...searchIdParams, ...filterParams],
        ) || {}
      : this.sqlite.get<any>(
          `SELECT COUNT(*) AS total_count,
            COALESCE(SUM(CASE WHEN t.kind = 'income' THEN t.amount_paisa ELSE 0 END), 0) AS income_paisa,
            COALESCE(SUM(CASE WHEN t.kind = 'expense' THEN t.amount_paisa ELSE 0 END), 0) AS expense_paisa,
            COALESCE(SUM(CASE WHEN t.kind = 'income' AND t.category_group = 'expense_return' THEN t.amount_paisa ELSE 0 END), 0) AS expense_return_paisa
           FROM transactions t WHERE ${filterWhereSql}`,
          filterParams,
        ) || {};

    const pageWhere = [...filterWhere];
    const pageParams = [...filterParams];
    if (query.cursor && custom) {
      let cursor: { k: string | number; id: string };
      try {
        if (query.cursor.length > 512 || !/^[A-Za-z0-9_-]+$/.test(query.cursor)) throw new Error('Invalid cursor encoding');
        const decoded = Buffer.from(query.cursor, 'base64url');
        if (decoded.toString('base64url') !== query.cursor) throw new Error('Non-canonical cursor');
        const parsed = JSON.parse(decoded.toString('utf8'));
        const keyOk = custom.numeric
          ? typeof parsed?.k === 'number' && Number.isFinite(parsed.k)
          : typeof parsed?.k === 'string' && parsed.k.length <= 400;
        if (!parsed || Array.isArray(parsed) || !keyOk || typeof parsed.id !== 'string' || !parsed.id.trim() || parsed.id.length > 200) {
          throw new Error('Invalid cursor payload');
        }
        cursor = { k: parsed.k, id: parsed.id };
      } catch {
        throw new Error('Invalid transaction cursor. Refresh the list and try again.');
      }
      pageWhere.push(`(${custom.key}, t.id) ${custom.dir === 'DESC' ? '<' : '>'} (?, ?)`);
      pageParams.push(cursor.k, cursor.id);
    } else if (query.cursor) {
      let cursor: { txDate: string; createdAt: string; id: string };
      try {
        if (query.cursor.length > 512 || !/^[A-Za-z0-9_-]+$/.test(query.cursor)) throw new Error('Invalid cursor encoding');
        const decoded = Buffer.from(query.cursor, 'base64url');
        if (decoded.toString('base64url') !== query.cursor) throw new Error('Non-canonical cursor');
        const parsed = JSON.parse(decoded.toString('utf8'));
        const validDate = typeof parsed?.txDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(parsed.txDate)
          && new Date(`${parsed.txDate}T00:00:00.000Z`).toISOString().slice(0, 10) === parsed.txDate;
        if (!parsed || Array.isArray(parsed) || !validDate || typeof parsed.createdAt !== 'string'
          || parsed.createdAt.length < 10 || parsed.createdAt.length > 40
          || typeof parsed.id !== 'string' || !parsed.id.trim() || parsed.id.length > 200) throw new Error('Invalid cursor payload');
        cursor = { txDate: parsed.txDate, createdAt: parsed.createdAt, id: parsed.id };
      } catch {
        throw new Error('Invalid transaction cursor. Refresh the list and try again.');
      }
      const op = direction === 'DESC' ? '<' : '>';
      pageWhere.push(`(t.tx_date, t.created_at, t.id) ${op} (?, ?, ?)`);
      pageParams.push(cursor.txDate, cursor.createdAt, cursor.id);
    }
    // SQLite may prefer the legacy deleted_at index and sort every matching row even
    // though this query is explicitly ordered by the date composite indexes. Force the
    // best matching active-ledger index for non-search pages. Search uses a rowid-first
    // FTS subquery, then primary-key lookups for only the matching records.
    const searchText = String(query.search || '').trim();
    const shortSearch = searchText.length > 0 && searchText.length < 3;
    const pageIndex = !custom && !indexedSearch && !query.includeDeleted && (!searchText || shortSearch)
      ? query.employeeId ? 'idx_tx_active_employee_date'
        : query.head ? 'idx_tx_active_head_date'
          : query.fundSourceId ? 'idx_tx_active_fund_date'
            : query.department && query.department !== '__none__' ? 'idx_tx_active_dept_date'
              : query.paymentMethod ? 'idx_tx_active_method_date'
                : query.kind && query.kind !== 'all' ? 'idx_tx_active_kind_date'
                  : 'idx_tx_active_date_created_id'
      : '';
    const fromClause = indexedSearch
      ? `FROM (${searchIdsSql}) search_ids CROSS JOIN transactions t`
      : pageIndex ? `FROM transactions t INDEXED BY ${pageIndex}` : 'FROM transactions t';
    const pageWhereSql = indexedSearch
      ? ['t.rowid = search_ids.rowid', ...pageWhere].join(' AND ')
      : pageWhere.length ? pageWhere.join(' AND ') : '1=1';
    const rows = this.sqlite.all<any>(
      `SELECT t.*, fs.name AS fund_source_name, COALESCE(u.display_name, t.created_by_name) AS resolved_created_by_name${custom ? `, ${custom.key} AS sort_key` : ''}
       ${fromClause}
       LEFT JOIN fund_sources fs ON fs.id = t.fund_source_id
       LEFT JOIN users u ON u.id = t.created_by_id
       WHERE ${pageWhereSql}
       ORDER BY ${custom ? `${custom.key} ${custom.dir}, t.id ${custom.dir}` : `t.tx_date ${direction}, t.created_at ${direction}, t.id ${direction}`}
       LIMIT ?`,
      [...searchIdParams, ...pageParams, limit + 1],
    );
    const hasMore = rows.length > limit;
    if (hasMore) rows.pop();
    const items = rows.map((r) => this.mapTxRow(r));
    const last = items[items.length - 1];
    const lastRaw = rows[rows.length - 1];
    const nextCursor = hasMore && last
      ? Buffer.from(JSON.stringify(
          custom
            ? { k: custom.numeric ? Number(lastRaw.sort_key) : String(lastRaw.sort_key ?? ''), id: last.id }
            : { txDate: last.txDate, createdAt: last.createdAt, id: last.id },
        )).toString('base64url')
      : null;
    const incomePaisa = Number(totals.income_paisa || 0);
    const expensePaisa = Number(totals.expense_paisa || 0);
    const expenseReturnPaisa = Number(totals.expense_return_paisa || 0);
    return {
      items,
      nextCursor,
      hasMore,
      limit,
      totalCount: Number(totals.total_count || 0),
      incomePaisa,
      expensePaisa,
      expenseReturnPaisa,
      netPaisa: incomePaisa - expensePaisa,
    };
  }

  /**
   * Net ledger balance of everything dated before `date`. The screens and reports no longer show an opening
   * balance; only the Excel import still needs it to reconcile against a workbook's "previous month" figure.
   */
  getLedgerBalanceBefore(date: string): number {
    const row = this.sqlite.get<any>(
      `SELECT COALESCE(SUM(CASE WHEN kind = 'income' THEN amount_paisa ELSE -amount_paisa END), 0) AS net
       FROM transactions WHERE deleted_at = '' AND tx_date < ?`,
      [date],
    );
    return Number(row?.net || 0);
  }

  getPeriodSummary(from: string, to: string, label: string): PeriodSummaryResponse {
    const sums = this.sqlite.get<any>(
      `SELECT
        COALESCE(SUM(CASE WHEN tx_date < ? AND kind = 'income' THEN amount_paisa ELSE 0 END), 0) AS opening_income,
        COALESCE(SUM(CASE WHEN tx_date < ? AND kind = 'expense' THEN amount_paisa ELSE 0 END), 0) AS opening_expense,
        COALESCE(SUM(CASE WHEN tx_date >= ? AND tx_date <= ? AND kind = 'income' THEN amount_paisa ELSE 0 END), 0) AS period_income,
        COALESCE(SUM(CASE WHEN tx_date >= ? AND tx_date <= ? AND kind = 'expense' THEN amount_paisa ELSE 0 END), 0) AS period_expense,
        COALESCE(SUM(CASE WHEN tx_date >= ? AND tx_date <= ? AND kind = 'income' AND category_group = 'expense_return' THEN amount_paisa ELSE 0 END), 0) AS period_expense_return,
        SUM(CASE WHEN tx_date >= ? AND tx_date <= ? THEN 1 ELSE 0 END) AS period_count,
        SUM(CASE WHEN tx_date >= ? AND tx_date <= ? AND kind = 'expense' THEN 1 ELSE 0 END) AS period_expense_count,
        SUM(CASE WHEN tx_date >= ? AND tx_date <= ? AND kind = 'income' THEN 1 ELSE 0 END) AS income_count,
        SUM(CASE WHEN tx_date >= ? AND tx_date <= ? AND kind = 'expense' THEN 1 ELSE 0 END) AS expense_count,
        SUM(CASE WHEN tx_date >= ? AND tx_date <= ? AND kind = 'income' AND category_group = 'expense_return' THEN 1 ELSE 0 END) AS expense_return_count
       FROM transactions INDEXED BY idx_tx_active_date_summary WHERE deleted_at = ''`,
      [from, from, from, to, from, to, from, to, from, to, from, to, from, to, from, to, from, to],
    ) || {};
    const groups = this.sqlite.all<any>(
      `SELECT kind, category_group, head, SUM(amount_paisa) AS total_paisa, COUNT(*) AS count,
        SUM(CASE WHEN edit_count > 0 THEN 1 ELSE 0 END) AS edited_count
       FROM transactions INDEXED BY idx_tx_active_date_summary WHERE deleted_at = '' AND tx_date >= ? AND tx_date <= ?
       GROUP BY kind, category_group, head`,
      [from, to],
    );
    const heads = this.getHeads();
    const maps = {
      income: new Map<string, { totalPaisa: number; count: number; editedCount: number }>(),
      expense: new Map<string, { totalPaisa: number; count: number; editedCount: number }>(),
      returns: new Map<string, { totalPaisa: number; count: number; editedCount: number }>(),
    };
    for (const head of heads) {
      if (!head.active || (head.kind !== 'income' && head.kind !== 'expense')) continue;
      maps[head.kind].set(head.name, { totalPaisa: 0, count: 0, editedCount: 0 });
    }
    for (const row of groups) {
      const kind = row.kind === 'income' ? 'income' : 'expense';
      const headName = String(row.head);
      const stats = {
        totalPaisa: Number(row.total_paisa || 0),
        count: Number(row.count || 0),
        editedCount: Number(row.edited_count || 0),
      };
      const current = maps[kind].get(headName) || { totalPaisa: 0, count: 0, editedCount: 0 };
      maps[kind].set(headName, {
        totalPaisa: current.totalPaisa + stats.totalPaisa,
        count: current.count + stats.count,
        editedCount: current.editedCount + stats.editedCount,
      });
      if (kind === 'income' && row.category_group === 'expense_return') {
        const returns = maps.returns.get(headName) || { totalPaisa: 0, count: 0, editedCount: 0 };
        maps.returns.set(headName, {
          totalPaisa: returns.totalPaisa + stats.totalPaisa,
          count: returns.count + stats.count,
          editedCount: returns.editedCount + stats.editedCount,
        });
      }
    }
    const order = new Map(heads.map((head, index) => [`${head.kind}:${head.name}`, head.sortOrder ?? index]));
    const toRows = (kind: 'income' | 'expense' | 'returns') => Array.from(maps[kind].entries())
      .map(([head, stats]) => ({ head, ...stats }))
      .sort((a, b) => (order.get(`${kind === 'returns' ? 'income' : kind}:${a.head}`) ?? 999) - (order.get(`${kind === 'returns' ? 'income' : kind}:${b.head}`) ?? 999) || a.head.localeCompare(b.head));
    const recentRows = this.sqlite.all<any>(
      `SELECT t.*, fs.name AS fund_source_name, COALESCE(u.display_name, t.created_by_name) AS resolved_created_by_name
       FROM transactions t LEFT JOIN fund_sources fs ON fs.id = t.fund_source_id
       LEFT JOIN users u ON u.id = t.created_by_id
       WHERE t.deleted_at = '' AND t.tx_date >= ? AND t.tx_date <= ?
       ORDER BY t.tx_date DESC, t.created_at DESC, t.id DESC LIMIT 10`,
      [from, to],
    );
    const openingBalancePaisa = 0; // no previous/opening balance is carried between periods
    const periodIncomePaisa = Number(sums.period_income || 0);
    const periodExpensePaisa = Number(sums.period_expense || 0);
    const expenseReturnPaisa = Number(sums.period_expense_return || 0);
    return {
      from, to, label,
      openingBalancePaisa,
      periodIncomePaisa,
      totalAvailablePaisa: openingBalancePaisa + periodIncomePaisa,
      periodExpensePaisa,
      closingBalancePaisa: openingBalancePaisa + periodIncomePaisa - periodExpensePaisa,
      cashInHandPaisa: Number(sums.opening_income || 0) - Number(sums.opening_expense || 0) + periodIncomePaisa - periodExpensePaisa,
      incomeByHead: toRows('income'),
      expenseByHead: toRows('expense'),
      expenseReturnByHead: toRows('returns'),
      expenseReturnPaisa,
      periodTransactions: recentRows.map((row) => this.mapTxRow(row)),
      periodTransactionCount: Number(sums.period_count || 0),
      periodExpenseCount: Number(sums.period_expense_count || 0),
      incomeCount: Number(sums.income_count || 0),
      expenseCount: Number(sums.expense_count || 0),
      expenseReturnCount: Number(sums.expense_return_count || 0),
    };
  }

  getEmployeeActivityIds(from: string, to: string): string[] {
    return this.sqlite.all<{ employee_id: string }>(
      `SELECT DISTINCT employee_id FROM transactions
       WHERE deleted_at = '' AND employee_id != '' AND tx_date >= ? AND tx_date <= ?`,
      [from, to],
    ).map((row) => String(row.employee_id));
  }

  getEmployeeSpendStats(from?: string, to?: string): EmployeeSpendStat[] {
    const txWhere = ["deleted_at = ''", "employee_id != ''", "category_group NOT IN ('salary', 'salary_advance', 'loan_issue', 'loan_repayment')"];
    const txParams: unknown[] = [];
    if (from) { txWhere.push('tx_date >= ?'); txParams.push(from); }
    if (to) { txWhere.push('tx_date <= ?'); txParams.push(to); }
    const txRows = this.sqlite.all<any>(
      `SELECT employee_id, SUM(CASE WHEN kind = 'expense' THEN amount_paisa ELSE 0 END) AS operational_paisa,
        COUNT(*) AS tx_count FROM transactions WHERE ${txWhere.join(' AND ')} GROUP BY employee_id`, txParams,
    );
    const salaryWhere: string[] = [];
    const salaryParams: unknown[] = [];
    if (from) { salaryWhere.push('paid_date >= ?'); salaryParams.push(from); }
    if (to) { salaryWhere.push('paid_date <= ?'); salaryParams.push(to); }
    const salaryRows = this.sqlite.all<any>(
      `SELECT employee_id, SUM(net_paid_paisa) AS salary_paisa FROM salary_payments ${salaryWhere.length ? `WHERE ${salaryWhere.join(' AND ')}` : ''} GROUP BY employee_id`, salaryParams,
    );
    const loanWhere: string[] = [];
    const loanParams: unknown[] = [];
    if (from) { loanWhere.push('issued_date >= ?'); loanParams.push(from); }
    if (to) { loanWhere.push('issued_date <= ?'); loanParams.push(to); }
    const loanRows = this.sqlite.all<any>(
      `SELECT employee_id, SUM(principal_paisa) AS issued_paisa FROM employee_loans ${loanWhere.length ? `WHERE ${loanWhere.join(' AND ')}` : ''} GROUP BY employee_id`, loanParams,
    );
    const activeLoanRows = this.sqlite.all<any>(
      "SELECT employee_id, SUM(remaining_paisa) AS active_paisa FROM employee_loans WHERE status = 'active' GROUP BY employee_id",
    );
    const byId = (rows: any[], key: string) => new Map<string, number>(rows.map((row) => [String(row.employee_id), Number(row[key] || 0)]));
    const txMap = new Map(txRows.map((row) => [String(row.employee_id), { operational: Number(row.operational_paisa || 0), count: Number(row.tx_count || 0) }]));
    const salaryMap = byId(salaryRows, 'salary_paisa');
    const loanMap = byId(loanRows, 'issued_paisa');
    const activeLoanMap = byId(activeLoanRows, 'active_paisa');
    const raw = this.getEmployees().map((employee) => ({
      employee,
      salaryPaisa: salaryMap.get(employee.id) || 0,
      operationalTakenPaisa: txMap.get(employee.id)?.operational || 0,
      loanIssuedPaisa: loanMap.get(employee.id) || 0,
      activeLoanPaisa: activeLoanMap.get(employee.id) || 0,
      totalTakenPaisa: txMap.get(employee.id)?.operational || 0,
      txCount: txMap.get(employee.id)?.count || 0,
    }));
    const activePool = raw.filter((row) => row.employee.active);
    const pool = activePool.length ? activePool : raw;
    const avg = pool.length ? Math.round(pool.reduce((total, row) => total + row.operationalTakenPaisa, 0) / pool.length) : 0;
    return raw.map((row) => {
      const spendLevel: EmployeeSpendStat['spendLevel'] = avg > 0 && row.operationalTakenPaisa >= avg * 1.35
        ? 'high'
        : avg > 0 && row.operationalTakenPaisa <= avg * 0.5 ? 'low' : 'normal';
      return { ...row, avgOperationalPaisa: avg, spendLevel };
    }).sort((a, b) => b.operationalTakenPaisa - a.operationalTakenPaisa || b.txCount - a.txCount);
  }

  private getPeriodSummaryFromConnection(
    reader: DatabaseSync,
    from: string,
    to: string,
    label: string,
  ): PeriodSummaryResponse {
    const sums = reader.prepare(
      `SELECT
        COALESCE(SUM(CASE WHEN tx_date < ? AND kind = 'income' THEN amount_paisa ELSE 0 END), 0) AS opening_income,
        COALESCE(SUM(CASE WHEN tx_date < ? AND kind = 'expense' THEN amount_paisa ELSE 0 END), 0) AS opening_expense,
        COALESCE(SUM(CASE WHEN tx_date >= ? AND tx_date <= ? AND kind = 'income' THEN amount_paisa ELSE 0 END), 0) AS period_income,
        COALESCE(SUM(CASE WHEN tx_date >= ? AND tx_date <= ? AND kind = 'expense' THEN amount_paisa ELSE 0 END), 0) AS period_expense,
        COALESCE(SUM(CASE WHEN tx_date >= ? AND tx_date <= ? AND kind = 'income' AND category_group = 'expense_return' THEN amount_paisa ELSE 0 END), 0) AS period_expense_return,
        SUM(CASE WHEN tx_date >= ? AND tx_date <= ? THEN 1 ELSE 0 END) AS period_count,
        SUM(CASE WHEN tx_date >= ? AND tx_date <= ? AND kind = 'expense' THEN 1 ELSE 0 END) AS period_expense_count,
        SUM(CASE WHEN tx_date >= ? AND tx_date <= ? AND kind = 'income' THEN 1 ELSE 0 END) AS income_count,
        SUM(CASE WHEN tx_date >= ? AND tx_date <= ? AND kind = 'expense' THEN 1 ELSE 0 END) AS expense_count,
        SUM(CASE WHEN tx_date >= ? AND tx_date <= ? AND kind = 'income' AND category_group = 'expense_return' THEN 1 ELSE 0 END) AS expense_return_count
       FROM transactions INDEXED BY idx_tx_active_date_summary WHERE deleted_at = ''`,
    ).get(from, from, from, to, from, to, from, to, from, to, from, to, from, to, from, to, from, to) as any || {};

    const groups = reader.prepare(
      `SELECT kind, category_group, head, SUM(amount_paisa) AS total_paisa, COUNT(*) AS count,
        SUM(CASE WHEN edit_count > 0 THEN 1 ELSE 0 END) AS edited_count
       FROM transactions INDEXED BY idx_tx_active_date_summary
       WHERE deleted_at = '' AND tx_date >= ? AND tx_date <= ? GROUP BY kind, category_group, head`,
    ).all(from, to) as any[];
    const heads = (reader.prepare("SELECT * FROM ledger_heads WHERE kind IN ('income', 'expense') ORDER BY kind ASC, sort_order ASC, name ASC").all() as any[])
      .map((row) => ({
        id: String(row.id),
        kind: row.kind === 'income' ? 'income' as const : 'expense' as const,
        name: String(row.name),
        description: String(row.description || ''),
        active: Boolean(row.active),
        sortOrder: Number(row.sort_order || 0),
      }));

    const maps = {
      income: new Map<string, { totalPaisa: number; count: number; editedCount: number }>(),
      expense: new Map<string, { totalPaisa: number; count: number; editedCount: number }>(),
      returns: new Map<string, { totalPaisa: number; count: number; editedCount: number }>(),
    };
    for (const head of heads) {
      if (head.active) maps[head.kind].set(head.name, { totalPaisa: 0, count: 0, editedCount: 0 });
    }
    for (const row of groups) {
      const kind = row.kind === 'income' ? 'income' : 'expense';
      const headName = String(row.head);
      const stats = {
        totalPaisa: Number(row.total_paisa || 0),
        count: Number(row.count || 0),
        editedCount: Number(row.edited_count || 0),
      };
      const current = maps[kind].get(headName) || { totalPaisa: 0, count: 0, editedCount: 0 };
      maps[kind].set(headName, {
        totalPaisa: current.totalPaisa + stats.totalPaisa,
        count: current.count + stats.count,
        editedCount: current.editedCount + stats.editedCount,
      });
      if (kind === 'income' && row.category_group === 'expense_return') {
        const returns = maps.returns.get(headName) || { totalPaisa: 0, count: 0, editedCount: 0 };
        maps.returns.set(headName, {
          totalPaisa: returns.totalPaisa + stats.totalPaisa,
          count: returns.count + stats.count,
          editedCount: returns.editedCount + stats.editedCount,
        });
      }
    }
    const order = new Map(heads.map((head, index) => [`${head.kind}:${head.name}`, head.sortOrder ?? index]));
    const toRows = (kind: 'income' | 'expense' | 'returns') => Array.from(maps[kind].entries())
      .map(([head, stats]) => ({ head, ...stats }))
      .sort((a, b) => (order.get(`${kind === 'returns' ? 'income' : kind}:${a.head}`) ?? 999) - (order.get(`${kind === 'returns' ? 'income' : kind}:${b.head}`) ?? 999) || a.head.localeCompare(b.head));
    const recentRows = reader.prepare(
      `SELECT t.*, fs.name AS fund_source_name, COALESCE(u.display_name, t.created_by_name) AS resolved_created_by_name
       FROM transactions t LEFT JOIN fund_sources fs ON fs.id = t.fund_source_id
       LEFT JOIN users u ON u.id = t.created_by_id
       WHERE t.deleted_at = '' AND t.tx_date >= ? AND t.tx_date <= ?
       ORDER BY t.tx_date DESC, t.created_at DESC, t.id DESC LIMIT 10`,
    ).all(from, to) as any[];
    const openingBalancePaisa = 0; // no previous/opening balance is carried between periods
    const periodIncomePaisa = Number(sums.period_income || 0);
    const periodExpensePaisa = Number(sums.period_expense || 0);
    const expenseReturnPaisa = Number(sums.period_expense_return || 0);
    return {
      from, to, label,
      openingBalancePaisa,
      periodIncomePaisa,
      totalAvailablePaisa: openingBalancePaisa + periodIncomePaisa,
      periodExpensePaisa,
      closingBalancePaisa: openingBalancePaisa + periodIncomePaisa - periodExpensePaisa,
      cashInHandPaisa: Number(sums.opening_income || 0) - Number(sums.opening_expense || 0) + periodIncomePaisa - periodExpensePaisa,
      incomeByHead: toRows('income'),
      expenseByHead: toRows('expense'),
      expenseReturnByHead: toRows('returns'),
      expenseReturnPaisa,
      periodTransactions: recentRows.map((row) => this.mapTxRow(row)),
      periodTransactionCount: Number(sums.period_count || 0),
      periodExpenseCount: Number(sums.period_expense_count || 0),
      incomeCount: Number(sums.income_count || 0),
      expenseCount: Number(sums.expense_count || 0),
      expenseReturnCount: Number(sums.expense_return_count || 0),
    };
  }

  openTransactionExportSnapshot(
    query: TransactionListQuery = {},
    report?: { from: string; to: string; label: string },
  ): TransactionExportSnapshot {
    const reader = new DatabaseSync(SQLITE_FILE);
    reader.exec('PRAGMA busy_timeout = 10000');
    reader.exec('PRAGMA cache_size = -4096');
    reader.exec('PRAGMA query_only = ON');
    reader.exec('BEGIN');
    let closed = false;
    const close = () => {
      if (closed) return;
      closed = true;
      try { reader.exec('COMMIT'); } catch { try { reader.exec('ROLLBACK'); } catch { } }
      try { reader.close(); } catch { }
    };

    try {
      // This first read pins a consistent WAL snapshot even for an export without a summary.
      reader.prepare('SELECT COUNT(*) AS n FROM transactions').get();
      const summary = report
        ? this.getPeriodSummaryFromConnection(reader, report.from, report.to, report.label)
        : null;
      const { where, params, indexedSearch } = this.transactionWhere({ ...query, cursor: undefined, limit: undefined });
      const filterWhere = indexedSearch ? where.slice(0, -1) : where;
      const filterParams = indexedSearch ? params.slice(0, -3) : params;
      const filterSql = filterWhere.length ? filterWhere.join(' AND ') : '1=1';
      const direction = query.sort === 'oldest' ? 'ASC' : 'DESC';
      let fromClause = 'FROM transactions t';
      let whereSql = filterSql;
      let queryParams = [...filterParams];

      if (indexedSearch) {
        const matchingSources = (reader.prepare('SELECT id FROM fund_sources WHERE instr(lower(name), lower(?)) > 0')
          .all(indexedSearch) as Array<{ id: string }>).map((row) => String(row.id));
        const fundSourceUnion = matchingSources.length
          ? ` UNION SELECT rowid FROM transactions INDEXED BY idx_tx_active_fund_date
              WHERE deleted_at = '' AND fund_source_id IN (${matchingSources.map(() => '?').join(',')})`
          : '';
        const searchIds = `SELECT rowid FROM transactions_fts
          WHERE search_text LIKE ? AND instr(search_text, lower(?)) > 0${fundSourceUnion}`;
        fromClause = `FROM (${searchIds}) search_ids CROSS JOIN transactions t`;
        whereSql = `t.rowid = search_ids.rowid AND ${filterSql}`;
        queryParams = [`%${indexedSearch}%`, indexedSearch, ...matchingSources, ...filterParams];
      } else {
        const shortSearch = String(query.search || '').trim().length > 0;
        const pageIndex = query.employeeId ? 'idx_tx_active_employee_date'
          : query.head ? 'idx_tx_active_head_date'
            : query.fundSourceId ? 'idx_tx_active_fund_date'
              : query.department && query.department !== '__none__' ? 'idx_tx_active_dept_date'
                : query.paymentMethod ? 'idx_tx_active_method_date'
                  : query.kind && query.kind !== 'all' ? 'idx_tx_active_kind_date'
                    : !shortSearch ? 'idx_tx_active_date_created_id' : '';
        if (pageIndex && !query.includeDeleted) fromClause += ` INDEXED BY ${pageIndex}`;
      }

      const sql = `SELECT t.*, fs.name AS fund_source_name, COALESCE(u.display_name, t.created_by_name) AS resolved_created_by_name
        ${fromClause}
        LEFT JOIN fund_sources fs ON fs.id = t.fund_source_id
        LEFT JOIN users u ON u.id = t.created_by_id
        WHERE ${whereSql}
        ORDER BY t.tx_date ${direction}, t.created_at ${direction}, t.id ${direction}`;
      const statement = reader.prepare(sql);
      const iterator = statement.iterate(...(queryParams as SqlValue[]));
      const self = this;
      const rows = (async function* (): AsyncGenerator<LedgerTransaction> {
        let count = 0;
        try {
          for (const row of iterator as Iterable<any>) {
            yield self.mapTxRow(row);
            count += 1;
            if (count % 200 === 0) await new Promise<void>((resolve) => setImmediate(resolve));
          }
        } finally {
          close();
        }
      })();
      return { summary, rows, close };
    } catch (error) {
      close();
      throw error;
    }
  }

  getTransactionById(id: string): LedgerTransaction | null {
    const row = this.sqlite.get<any>(
      `SELECT t.*, fs.name AS fund_source_name, COALESCE(u.display_name, t.created_by_name) AS resolved_created_by_name
       FROM transactions t
       LEFT JOIN fund_sources fs ON fs.id = t.fund_source_id
       LEFT JOIN users u ON u.id = t.created_by_id
       WHERE t.id = ?`,
      [id],
    );
    return row ? this.mapTxRow(row) : null;
  }

  /**
   * Expenses that can still receive a return. Search is backed by the transaction FTS index
   * for longer queries and results are intentionally capped for the entry wizard.
   */
  getExpenseReturnCandidates(search = ''): ExpenseReturnCandidate[] {
    const term = String(search || '').trim().toLowerCase().slice(0, 120);
    const searchSql = !term ? '' : term.length >= 3
      ? `AND t.rowid IN (
          SELECT rowid FROM transactions_fts
          WHERE search_text LIKE ? AND instr(search_text, lower(?)) > 0
        )`
      : 'AND instr(lower(t.search_text), ?) > 0';
    const params: unknown[] = [];
    if (term) params.push(...(term.length >= 3 ? [`%${term}%`, term] : [term]));
    const rows = this.sqlite.all<any>(
      `SELECT t.*, fs.name AS fund_source_name,
        COALESCE(u.display_name, t.created_by_name) AS resolved_created_by_name,
        COALESCE(r.returned_paisa, 0) AS returned_paisa
       FROM transactions t
       LEFT JOIN fund_sources fs ON fs.id = t.fund_source_id
       LEFT JOIN users u ON u.id = t.created_by_id
       LEFT JOIN (
         SELECT related_tx_id, SUM(amount_paisa) AS returned_paisa
         FROM transactions
         WHERE deleted_at = '' AND kind = 'income' AND category_group = 'expense_return'
           AND related_tx_id != ''
         GROUP BY related_tx_id
       ) r ON r.related_tx_id = t.id
       WHERE t.deleted_at = '' AND t.kind = 'expense'
         AND COALESCE(NULLIF(t.category_group, ''), 'general') IN ('general', 'edc_project', 'office_pantry', 'electricity', 'product_purchase')
         AND t.amount_paisa > COALESCE(r.returned_paisa, 0)
         ${searchSql}
       ORDER BY t.tx_date DESC, t.created_at DESC, t.id DESC
       LIMIT 50`,
      params,
    );
    return rows.map((row) => {
      const transaction = this.mapTxRow(row);
      const returnedPaisa = Number(row.returned_paisa || 0);
      return {
        transaction,
        returnedPaisa,
        remainingPaisa: Math.max(0, transaction.amountPaisa - returnedPaisa),
      };
    });
  }

  private nextVoucherNo(kind: 'income' | 'expense', txDate: string): string {
    const prefix = kind === 'income' ? 'INC' : 'EXP';
    const year = txDate.slice(0, 4);
    const stem = `${prefix}-${year}-`;
    const max = Number(this.sqlite.scalar<number>(
      'SELECT COALESCE(MAX(CAST(substr(voucher_no, ?) AS INTEGER)), 0) FROM transactions WHERE voucher_no GLOB ?',
      [stem.length + 1, `${stem}*`],
    ) || 0);
    return `${stem}${String(max + 1).padStart(4, '0')}`;
  }

  private insertLedgerTxInsideTx(
    input: ValidatedTxInput,
    actor: AppUser,
    receipt?: { sha256: string; name: string; type: string },
  ): LedgerTransaction {
    if (!Number.isSafeInteger(input.amountPaisa) || input.amountPaisa <= 0) {
      throw new Error('Transaction amount must be greater than ৳0.00. Negative or zero values are not allowed.');
    }
    this.assertPeriodUnlocked(input.txDate, actor);
    this.assertFundSource(input.fundSourceId);
    // The new category-driven expense flows must never spend against the combined balance of
    // unrelated funds. Check the exact selected source inside the write transaction so concurrent
    // entries cannot both consume the same available balance.
    const balanceControlledExpenseGroups = new Set<TxCategoryGroup>([
      'salary', 'rent', 'edc_project', 'office_pantry', 'electricity', 'product_purchase',
    ]);
    if (input.kind === 'expense' && balanceControlledExpenseGroups.has(input.categoryGroup || 'general')) {
      const selectedFund = this.getFundSources().find((source) => source.id === input.fundSourceId);
      const availablePaisa = selectedFund?.balancePaisa || 0;
      if (input.amountPaisa > availablePaisa) {
        throw new Error(`Not enough funds in ${selectedFund?.name || 'the selected fund source'}. Available balance is ${formatBDT(availablePaisa)}.`);
      }
    }
    const stealth = this.isStealth(actor);
    const meta = this.actorMeta(actor);
    const id = crypto.randomUUID();
    const voucherNo = this.nextVoucherNo(input.kind, input.txDate);
    const now = new Date().toISOString();
    const verifiedBy = !stealth && actor.role === 'admin' ? actor.displayName : '';
    const verifiedAt = !stealth && actor.role === 'admin' ? now : '';

    let empId = input.employeeId || '';
    let empName = input.employeeName || '';
    if (empId) {
      const emp = this.getEmployeeById(empId);
      if (emp) empName = emp.name;
      else { empId = ''; empName = ''; }
    }

    this.sqlite.run(
      `INSERT INTO transactions (
        id, voucher_no, kind, tx_date, amount_paisa, department, department_review, head, sub_category, payment_method, reference_no,
        counterparty, counterparty_phone, purpose, notes, funded_by_tx_id, related_tx_id,
        employee_id, employee_name, category_group, expense_details_json,
        fund_source_id,
        receipt_sha, receipt_name, receipt_type, status, verified_by_name, verified_at, flag_note,
        edit_count, amount_changed, last_edited_at, last_edited_by, last_edit_reason, edit_history_json,
        created_at, created_by_id, created_by_name, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'verified', ?, ?, '', 0, 0, '', '', '', '[]', ?, ?, ?, ?)`,
      [
        id,
        voucherNo,
        input.kind,
        input.txDate,
        input.amountPaisa,
        input.department,
        input.departmentReview ? 1 : 0,
        input.head,
        input.subCategory,
        input.paymentMethod,
        input.referenceNo,
        input.counterparty,
        input.counterpartyPhone,
        input.purpose,
        input.notes,
        input.fundedByTxId || '',
        input.relatedTxId || '',
        empId,
        empName,
        input.categoryGroup || 'general',
        JSON.stringify(input.expenseDetails || {}),
        input.fundSourceId,
        receipt?.sha256 || '',
        receipt?.name || '',
        receipt?.type || '',
        verifiedBy,
        verifiedAt,
        now,
        meta.id,
        meta.name,
        now,
      ],
    );

    const created = this.getTransactionById(id)!;
    if (!stealth) {
      this.appendAudit({
        actorId: actor.id,
        actorName: actor.displayName,
        actorRole: actor.role,
        eventType: 'tx_created',
        entryId: id,
        voucherNo,
        reason: input.purpose,
        diff: [],
        amountDeltaPaisa: input.kind === 'income' ? input.amountPaisa : -input.amountPaisa,
        afterSnapshotJson: txSnapshotForAudit(created),
      });
      this.logActivity(
        actor.displayName,
        input.kind === 'income' ? 'income_recorded' : 'expense_recorded',
        voucherNo,
        input.department || input.head,
        input.amountPaisa,
        `${input.counterparty} — ${input.purpose}`,
      );
    }
    return created;
  }

  createTransaction(
    input: ValidatedTxInput,
    actor: AppUser,
    receipt?: { sha256: string; name: string; type: string },
  ): LedgerTransaction {
    const tx = this.transaction(() => this.insertLedgerTxInsideTx(input, actor, receipt));
    this.notify('transactions');
    this.notify('fundSources');
    return tx;
  }

  /**
   * Persists the New Entry wizard's money movements. General Income creates a normal credit;
   * Loan Repayment applies the credit to one selected employee loan; Expense Return links a
   * credit to a prior general expense and enforces its remaining returnable amount. Expense
   * categories such as Salary, Advance, Loan and Rent continue to update their linked records.
   */
  recordEntry(
    input: ValidatedEntryInput,
    actor: AppUser,
    receipt?: { sha256: string; name: string; type: string },
  ): LedgerTransaction {
    // The fund source is chosen on the entry form; every createTransaction/payroll/loan/rent path below
    // re-checks that it exists and is active.
    const fundSourceId = input.fundSourceId;
    const methodUsed = input.method || 'Not specified';
    // Where an expense was paid from is kept with the record (the method column holds Cheque / ATM / bKash...).
    const payNote = input.kind === 'expense'
      ? (input.payVia === 'bank' && input.bankName ? `Bank: ${input.bankName}${input.bankBranch ? ` | Branch: ${input.bankBranch}` : ''}` : input.payVia === 'mobile' && input.mobileBanking ? `Mobile Banking: ${input.mobileBanking}` : '')
      : '';
    const withPay = (text: string) => [text, payNote].filter(Boolean).join(' | ');

    if (input.kind === 'income') {
      if (input.categoryGroup === 'expense_return') {
        const created = this.transaction(() => {
          const original = this.getTransactionById(input.originalExpenseId);
          if (!original || original.deletedAt || original.kind !== 'expense' || !['general', 'edc_project', 'office_pantry', 'electricity', 'product_purchase'].includes(original.categoryGroup || 'general')) {
            throw new Error('The selected original expense is no longer available for return.');
          }
          const returned = Number(this.sqlite.scalar<number>(
            `SELECT COALESCE(SUM(amount_paisa), 0) FROM transactions
             WHERE related_tx_id = ? AND kind = 'income' AND category_group = 'expense_return' AND deleted_at = ''`,
            [original.id],
          ) || 0);
          const remaining = original.amountPaisa - returned;
          if (remaining <= 0) throw new Error('This expense has already been fully returned.');
          if (input.amountPaisa > remaining) {
            throw new Error(`The return cannot exceed the remaining unreturned amount (${formatBDT(remaining)}).`);
          }
          const channelNote = input.bankName
            ? `Bank: ${input.bankName}${input.bankBranch ? ` | Branch: ${input.bankBranch}` : ''}`
            : input.mobileBanking ? `Mobile Banking: ${input.mobileBanking}` : '';
          return this.insertLedgerTxInsideTx({
            kind: 'income',
            txDate: input.txDate,
            amountPaisa: input.amountPaisa,
            department: '',
            head: input.channel,
            subCategory: 'Expense Return',
            paymentMethod: input.method || 'Cash',
            referenceNo: original.voucherNo,
            counterparty: input.personName || original.counterparty,
            counterpartyPhone: '',
            purpose: input.remarks || `Expense return for ${original.voucherNo}`,
            notes: [`Returned against ${original.voucherNo}`, channelNote].filter(Boolean).join(' | '),
            relatedTxId: original.id,
            categoryGroup: 'expense_return',
            fundSourceId,
          }, actor, receipt);
        });
        this.notify('transactions');
        this.notify('fundSources');
        return created;
      }
      if (input.categoryGroup === 'loan_repayment') {
        // The employee's oldest outstanding loan is repaid unless a specific loan was named.
        const loan = input.loanId
          ? this.getLoans().find((item) => item.id === input.loanId)
          : this.getLoans()
              .filter((item) => item.employeeId === input.employeeId && item.status === 'active' && item.remainingPaisa > 0)
              .sort((a, b) => a.issuedDate.localeCompare(b.issuedDate) || a.createdAt.localeCompare(b.createdAt))[0];
        if (!loan) throw new Error(input.loanId ? 'The selected employee loan could not be found.' : 'This employee has no outstanding loan to repay.');
        if (input.employeeId && loan.employeeId !== input.employeeId) throw new Error('That loan belongs to a different employee.');
        const loanId = loan.id;
        const result = this.repayLoan(loanId, {
          paidDate: input.txDate,
          amountPaisa: input.amountPaisa,
          paymentMethod: methodUsed,
          referenceNo: '',
          department: loan.department || loan.head,
          head: loan.head || loan.department,
          fundSourceId,
          note: input.remarks || `Cash repayment from ${loan.employeeName}`,
        }, actor, receipt);
        const tx = result.repayment.linkedTxId ? this.getTransactionById(result.repayment.linkedTxId) : null;
        if (!tx) throw new Error('The repayment was saved but its ledger transaction could not be loaded.');
        return tx;
      }
      const emp = input.employeeId ? this.getEmployeeById(input.employeeId) : null;
      return this.createTransaction({
        kind: 'income',
        txDate: input.txDate,
        amountPaisa: input.amountPaisa,
        department: '',
        head: input.channel,
        subCategory: input.incomeCategory || 'General Income',
        paymentMethod: methodUsed,
        referenceNo: '',
        counterparty: emp?.name || input.personName || input.bankName || input.channel,
        counterpartyPhone: emp?.phone || '',
        purpose: input.remarks,
        notes: input.bankName ? `Bank: ${input.bankName}${input.bankBranch ? ` | Branch: ${input.bankBranch}` : ''}` : '',
        employeeId: emp?.id,
        employeeName: emp?.name,
        categoryGroup: 'general',
        fundSourceId,
      }, actor, receipt);
    }

    let linkedTxId = '';
    switch (input.categoryGroup) {
      case 'salary': {
        const { payment } = this.payEmployeeSalary({
          employeeId: input.employeeId,
          monthKey: input.monthKey,
          paidDate: input.txDate,
          baseSalaryPaisa: 0,
          bonusPaisa: 0,
          otherDeductionPaisa: 0,
          payAmountPaisa: input.amountPaisa,
          paymentMethod: methodUsed,
          referenceNo: '',
          department: input.department,
          head: input.department,
          fundSourceId,
          notes: withPay(input.remarks),
          expenseDetails: input.expenseDetails || { expenseType: 'Salary' },
        }, actor, receipt);
        linkedTxId = payment.linkedTxId || "";
        break;
      }
      case 'salary_advance': {
        const advance = this.createSalaryAdvance({
          employeeId: input.employeeId,
          monthKey: input.monthKey,
          issuedDate: input.txDate,
          amountPaisa: input.amountPaisa,
          department: input.department,
          fundSourceId,
          paymentMethod: methodUsed,
          purpose: withPay(input.remarks || 'Salary advance'),
        }, actor);
        linkedTxId = advance.linkedTxId || "";
        break;
      }
      case 'loan_issue': {
        const { loan } = this.issueLoan({
          employeeId: input.employeeId,
          issuedDate: input.txDate,
          principalPaisa: input.amountPaisa,
          monthlyInstallmentPaisa: 0,
          paymentMethod: methodUsed,
          referenceNo: '',
          department: input.department,
          head: input.department,
          fundSourceId,
          purpose: withPay(input.remarks || 'Employee loan'),
          expenseDetails: input.expenseDetails,
        }, actor, receipt);
        linkedTxId = loan.linkedTxId || "";
        break;
      }
      case 'rent': {
        const rp = this.payRentItem({
          rentItemId: input.rentItemId,
          monthKey: input.monthKey,
          paidDate: input.txDate,
          amountPaisa: input.amountPaisa,
          department: input.department,
          fundSourceId,
          paymentMethod: methodUsed,
          referenceNo: '',
          notes: withPay(input.remarks),
          expenseDetails: input.expenseDetails,
        }, actor, receipt);
        linkedTxId = rp.linkedTxId || "";
        break;
      }
      case 'edc_project':
      case 'office_pantry':
      case 'electricity': {
        const emp = input.employeeId ? this.getEmployeeById(input.employeeId) : null;
        const details = input.expenseDetails || { expenseType: input.category };
        const counterparty = input.personName || (input.categoryGroup === 'office_pantry' ? 'Office Pantry' : input.department);
        const context = details.division === 'reseller' ? `Reseller: ${details.resellerName} | Area: ${details.areaName}`
          : details.billMonthKey ? `Bill month: ${details.billMonthKey}` : '';
        return this.createTransaction({
          kind: 'expense',
          txDate: input.txDate,
          amountPaisa: input.amountPaisa,
          department: input.department,
          head: input.department,
          subCategory: input.category,
          paymentMethod: methodUsed,
          referenceNo: '',
          counterparty,
          counterpartyPhone: emp?.phone || '',
          purpose: input.remarks || input.category,
          notes: [payNote, context].filter(Boolean).join(' | '),
          employeeId: emp?.id,
          employeeName: emp?.name,
          categoryGroup: input.categoryGroup,
          expenseDetails: details,
          fundSourceId,
        }, actor, receipt);
      }
      case 'product_purchase': {
        const created = this.transaction(() => {
          const details: ExpenseEntryDetails = input.expenseDetails || { expenseType: input.category };
          const companyName = details.companyName || input.personName || 'Supplier';
          const invoiceNote = `Invoice: ${details.invoiceNo || ''} (${details.invoiceDate || ''})`;
          const tx = this.insertLedgerTxInsideTx({
            kind: 'expense',
            txDate: input.txDate,
            amountPaisa: input.amountPaisa,
            department: input.department || 'Product Purchase',
            head: input.department || 'Product Purchase',
            subCategory: input.category || 'Product Purchase',
            paymentMethod: methodUsed,
            referenceNo: details.invoiceNo || '',
            counterparty: companyName,
            counterpartyPhone: '',
            purpose: input.remarks || `Product purchase from ${companyName}`,
            notes: [payNote, invoiceNote].filter(Boolean).join(' | '),
            categoryGroup: 'product_purchase',
            expenseDetails: details,
            fundSourceId,
          }, actor, receipt);
          for (const line of details.productItems || []) {
            this.sqlite.run(
              `INSERT INTO product_purchase_items (id, transaction_id, product_id, product_name, unit, quantity, unit_price_paisa, total_paisa, created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
              [crypto.randomUUID(), tx.id, line.productId, line.productName, line.unit, line.quantity, line.unitPricePaisa, line.totalPaisa, new Date().toISOString()],
            );
            this.recordStockMovementInsideTx(line.productId, tx.id, line.quantity, 'purchase', actor);
          }
          return tx;
        });
        this.notify('inventory');
        return created;
      }
      default: {
        const emp = input.employeeId ? this.getEmployeeById(input.employeeId) : null;
        return this.createTransaction({
          kind: 'expense',
          txDate: input.txDate,
          amountPaisa: input.amountPaisa,
          department: input.department,
          head: input.department,
          subCategory: input.category,
          paymentMethod: methodUsed,
          referenceNo: '',
          counterparty: emp?.name || input.personName,
          counterpartyPhone: emp?.phone || '',
          purpose: input.remarks,
          notes: payNote,
          employeeId: emp?.id,
          employeeName: emp?.name,
          categoryGroup: 'general',
          expenseDetails: input.expenseDetails,
          fundSourceId,
        }, actor, receipt);
      }
    }
    const tx = linkedTxId ? this.getTransactionById(linkedTxId) : null;
    if (!tx) throw new Error('The entry was saved but its ledger transaction could not be loaded.');
    return tx;
  }

  editTransaction(
    id: string,
    input: ValidatedTxInput,
    actor: AppUser,
    receipt?: { sha256: string; name: string; type: string },
  ): LedgerTransaction {
    const updated = this.transaction(() => {
      if (!Number.isSafeInteger(input.amountPaisa) || input.amountPaisa <= 0) {
        throw new Error('Transaction amount must be greater than ৳0.00. Negative or zero values are not allowed.');
      }
      const prev = this.getTransactionById(id);
      if (!prev) throw new Error('Transaction not found.');
      if (prev.deletedAt) throw new Error('Cannot edit a voided transaction. Restore it from Admin Bin first.');

      this.assertPeriodUnlocked(prev.txDate, actor);
      this.assertPeriodUnlocked(input.txDate, actor);
      this.assertFundSource(input.fundSourceId);

      const linkedGroup = prev.categoryGroup || 'general';
      if (linkedGroup === 'product_purchase') {
        throw new Error('Product Purchase entries cannot be edited because each line updates inventory stock. Void the purchase and record the corrected invoice instead.');
      }
      if (linkedGroup === 'expense_return') {
        throw new Error('Expense Return entries cannot be edited. Void the incorrect return and record it again.');
      }
      if (linkedGroup !== 'general' && (input.kind !== prev.kind || (input.categoryGroup || 'general') !== linkedGroup)) {
        throw new Error('The transaction type of a linked payroll, advance, rent, loan, or repayment entry cannot be changed.');
      }

      if (prev.kind === 'expense' && ['general', 'edc_project', 'office_pantry', 'electricity', 'product_purchase'].includes(linkedGroup)) {
        const returned = Number(this.sqlite.scalar<number>(
          `SELECT COALESCE(SUM(amount_paisa), 0) FROM transactions
           WHERE related_tx_id = ? AND kind = 'income' AND category_group = 'expense_return' AND deleted_at = ''`,
          [prev.id],
        ) || 0);
        if (returned > 0 && (input.kind !== 'expense' || input.amountPaisa < returned)) {
          throw new Error(`This expense already has ${formatBDT(returned)} returned. Its amount cannot be lowered below that return or changed to income.`);
        }
      }

      let empId = input.employeeId ?? (prev.employeeId || '');
      let empName = input.employeeName ?? (prev.employeeName || '');
      if (input.employeeId !== undefined) {
        if (input.employeeId) {
          const emp = this.getEmployeeById(input.employeeId);
          if (emp) { empId = emp.id; empName = emp.name; }
          else { empId = ''; empName = ''; }
        } else {
          empId = '';
          empName = '';
        }
      }

      const diffs: FieldDiff[] = [];
      const addDiff = (field: string, from: string, to: string) => {
        if (from !== to) diffs.push({ field, from, to });
      };

      addDiff('kind', prev.kind, input.kind);
      addDiff('txDate', prev.txDate, input.txDate);
      if (prev.amountPaisa !== input.amountPaisa) {
        diffs.push({
          field: 'amount',
          from: `৳${fromPaisa(prev.amountPaisa)}`,
          to: `৳${fromPaisa(input.amountPaisa)}`,
        });
      }
      addDiff('department', prev.department || '', input.department);
      addDiff('head', prev.head, input.head);
      const nextSource = this.getFundSourceById(input.fundSourceId);
      addDiff('fundSource', prev.fundSourceName || '', nextSource?.name || '');
      addDiff('subCategory', prev.subCategory, input.subCategory);
      addDiff('paymentMethod', prev.paymentMethod, input.paymentMethod);
      addDiff('referenceNo', prev.referenceNo, input.referenceNo);
      addDiff('counterparty', prev.counterparty, input.counterparty);
      addDiff('counterpartyPhone', prev.counterpartyPhone || '', input.counterpartyPhone);
      addDiff('employee', prev.employeeName || '', empName);
      addDiff('purpose', prev.purpose, input.purpose);
      addDiff('notes', prev.notes || '', input.notes);
      if (receipt) {
        addDiff('receipt', prev.receiptName || 'None', receipt.name);
      }

      if (linkedGroup !== 'general' && linkedGroup !== 'rent' && empId !== (prev.employeeId || '')) {
        throw new Error('The employee on a linked payroll, advance, loan, or repayment entry cannot be changed.');
      }

      if (linkedGroup === 'salary') {
        const salary = this.sqlite.get<any>('SELECT * FROM salary_payments WHERE linked_tx_id = ?', [id]);
        if (!salary) throw new Error('The linked salary payment record could not be found.');
        if (input.amountPaisa !== prev.amountPaisa) throw new Error('Salary amount is calculated from payroll fields. Adjust or reissue the salary through Payroll.');
        this.sqlite.run(
          `UPDATE salary_payments SET paid_date = ?, payment_method = ?, reference_no = ?, department = ?, head = ?, fund_source_id = ?, notes = ?, receipt_sha = ?, receipt_name = ?, receipt_type = ? WHERE id = ?`,
          [input.txDate, input.paymentMethod, input.referenceNo, input.department, input.head, input.fundSourceId, input.notes, receipt?.sha256 || salary.receipt_sha || '', receipt?.name || salary.receipt_name || '', receipt?.type || salary.receipt_type || '', salary.id],
        );
        this.upsertPaymentSlipInsideTx(String(salary.id));
      } else if (linkedGroup === 'salary_advance') {
        const advance = this.sqlite.get<any>('SELECT * FROM employee_advances WHERE linked_tx_id = ?', [id]);
        if (!advance) throw new Error('The linked salary advance record could not be found.');
        const recovered = this.sqlite.get<{ total: number }>(
          'SELECT COALESCE(SUM(amount_paisa), 0) AS total FROM salary_advance_repayments WHERE advance_id = ?',
          [advance.id],
        );
        const recoveredPaisa = Number(recovered?.total || 0);
        if (input.amountPaisa < recoveredPaisa) throw new Error('The advance amount cannot be lower than the amount already recovered through payroll.');
        const remaining = input.amountPaisa - recoveredPaisa;
        this.sqlite.run(
          `UPDATE employee_advances SET issued_date = ?, principal_paisa = ?, remaining_paisa = ?, department = ?, purpose = ?, fund_source_id = ?, status = ?, settled_at = ? WHERE id = ?`,
          [input.txDate, input.amountPaisa, remaining, input.department, input.purpose, input.fundSourceId, remaining > 0 ? 'active' : 'settled', remaining > 0 ? '' : String(advance.settled_at || new Date().toISOString()), advance.id],
        );
      } else if (linkedGroup === 'loan_issue') {
        const loan = this.sqlite.get<any>('SELECT * FROM employee_loans WHERE linked_tx_id = ?', [id]);
        if (!loan) throw new Error('The linked employee loan record could not be found.');
        const recovered = this.sqlite.get<{ total: number }>(
          'SELECT COALESCE(SUM(amount_paisa), 0) AS total FROM loan_repayments WHERE loan_id = ?',
          [loan.id],
        );
        const recoveredPaisa = Number(recovered?.total || 0);
        if (input.amountPaisa < recoveredPaisa) throw new Error('The loan principal cannot be lower than the amount already repaid.');
        const remaining = input.amountPaisa - recoveredPaisa;
        const emp = empId ? this.getEmployeeById(empId) : null;
        if (emp && emp.loanLimitPaisa > 0) {
          const otherActiveRemaining = Number(
            this.sqlite.scalar(
              "SELECT COALESCE(SUM(remaining_paisa), 0) FROM employee_loans WHERE employee_id = ? AND status = 'active' AND id != ?",
              [emp.id, loan.id],
            ) || 0,
          );
          if (otherActiveRemaining + remaining > emp.loanLimitPaisa) {
            throw new Error(
              `${emp.name} has a loan limit of ৳${fromPaisa(emp.loanLimitPaisa)} (other active loans: ৳${fromPaisa(otherActiveRemaining)}). This change exceeds the employee's loan limit.`,
            );
          }
        }
        this.sqlite.run(
          `UPDATE employee_loans SET issued_date = ?, principal_paisa = ?, remaining_paisa = ?, payment_method = ?, reference_no = ?, department = ?, head = ?, fund_source_id = ?, purpose = ?, status = ?, settled_at = ?, receipt_sha = ?, receipt_name = ?, receipt_type = ? WHERE id = ?`,
          [input.txDate, input.amountPaisa, remaining, input.paymentMethod, input.referenceNo, input.department, input.head, input.fundSourceId, input.purpose, remaining > 0 ? 'active' : 'settled', remaining > 0 ? '' : String(loan.settled_at || new Date().toISOString()), receipt?.sha256 || loan.receipt_sha || '', receipt?.name || loan.receipt_name || '', receipt?.type || loan.receipt_type || '', loan.id],
        );
      } else if (linkedGroup === 'loan_repayment') {
        const repayment = this.sqlite.get<any>('SELECT * FROM loan_repayments WHERE linked_tx_id = ?', [id]);
        if (!repayment || repayment.source !== 'cash') throw new Error('The linked cash loan repayment record could not be found.');
        const loan = this.sqlite.get<any>('SELECT * FROM employee_loans WHERE id = ?', [repayment.loan_id]);
        if (!loan) throw new Error('The loan associated with this repayment could not be found.');
        const nextRemaining = Number(loan.remaining_paisa || 0) + Number(repayment.amount_paisa || 0) - input.amountPaisa;
        if (nextRemaining < 0) throw new Error('The repayment amount cannot exceed the remaining loan balance plus this repayment.');
        this.sqlite.run(
          `UPDATE loan_repayments SET paid_date = ?, amount_paisa = ?, department = ?, fund_source_id = ?, payment_method = ?, reference_no = ?, note = ?, receipt_sha = ?, receipt_name = ?, receipt_type = ? WHERE id = ?`,
          [input.txDate, input.amountPaisa, input.department, input.fundSourceId, input.paymentMethod, input.referenceNo, input.purpose, receipt?.sha256 || repayment.receipt_sha || '', receipt?.name || repayment.receipt_name || '', receipt?.type || repayment.receipt_type || '', repayment.id],
        );
        this.sqlite.run(
          'UPDATE employee_loans SET remaining_paisa = ?, status = ?, settled_at = ? WHERE id = ?',
          [nextRemaining, nextRemaining > 0 ? 'active' : 'settled', nextRemaining > 0 ? '' : String(loan.settled_at || new Date().toISOString()), loan.id],
        );
      } else if (linkedGroup === 'rent') {
        const rp = this.sqlite.get<any>('SELECT * FROM rent_payments WHERE linked_tx_id = ?', [id]);
        if (rp) {
          this.sqlite.run(
            `UPDATE rent_payments SET paid_date = ?, amount_paisa = ?, department = ?, fund_source_id = ?, payment_method = ?, reference_no = ?, notes = ?, receipt_sha = ?, receipt_name = ?, receipt_type = ? WHERE id = ?`,
            [input.txDate, input.amountPaisa, input.department, input.fundSourceId, input.paymentMethod, input.referenceNo, input.notes, receipt?.sha256 || rp.receipt_sha || '', receipt?.name || rp.receipt_name || '', receipt?.type || rp.receipt_type || '', rp.id],
          );
        }
      }

      if (diffs.length === 0) {
        throw new Error('No changes detected.');
      }

      const stealth = this.isStealth(actor);
      const prevSigned = prev.kind === 'income' ? prev.amountPaisa : -prev.amountPaisa;
      const nextSigned = input.kind === 'income' ? input.amountPaisa : -input.amountPaisa;
      const signedDelta = nextSigned - prevSigned;
      const rawAmountChanged = prev.amountPaisa !== input.amountPaisa || prev.kind !== input.kind;
      const now = new Date().toISOString();

      if (stealth) {
        this.sqlite.run(
          `UPDATE transactions SET
            kind = ?, tx_date = ?, amount_paisa = ?, department = ?, department_review = 0, head = ?, sub_category = ?, payment_method = ?,
            reference_no = ?, counterparty = ?, counterparty_phone = ?, purpose = ?, notes = ?,
            employee_id = ?, employee_name = ?,
            category_group = ?, fund_source_id = ?,
            receipt_sha = ?, receipt_name = ?, receipt_type = ?,
            updated_at = ?
           WHERE id = ?`,
          [
            input.kind,
            input.txDate,
            input.amountPaisa,
            input.department,
            input.head,
            input.subCategory,
            input.paymentMethod,
            input.referenceNo,
            input.counterparty,
            input.counterpartyPhone,
            input.purpose,
            input.notes,
            empId,
            empName,
            input.categoryGroup || 'general',
            input.fundSourceId,
            receipt ? receipt.sha256 : prev.receiptSha || '',
            receipt ? receipt.name : prev.receiptName || '',
            receipt ? receipt.type : prev.receiptType || '',
            now,
            id,
          ],
        );
        const nextTx = this.getTransactionById(id)!;
        this.reconcileAuditAfterStealthEdit(id, txSnapshotForAudit(nextTx));
        return nextTx;
      }

      const editEntry: TxEditEntry = {
        at: now,
        byId: actor.id,
        byName: actor.displayName,
        byRole: actor.role,
        reason: input.reason!,
        amountDeltaPaisa: rawAmountChanged ? input.amountPaisa - prev.amountPaisa : 0,
        changes: diffs,
      };
      const nextHistory = [...prev.editHistory, editEntry];
      const nextAmountChanged = prev.amountChanged || rawAmountChanged;
      const nextStatus = rawAmountChanged && actor.role !== 'admin' ? 'flagged' : prev.status;
      const flagNote = rawAmountChanged && actor.role !== 'admin'
        ? `Amount edited by ${actor.displayName}: ${input.reason}`
        : prev.flagNote || '';

      this.sqlite.run(
        `UPDATE transactions SET
          kind = ?, tx_date = ?, amount_paisa = ?, department = ?, department_review = 0, head = ?, sub_category = ?, payment_method = ?,
          reference_no = ?, counterparty = ?, counterparty_phone = ?, purpose = ?, notes = ?,
          employee_id = ?, employee_name = ?,
          category_group = ?, fund_source_id = ?,
          receipt_sha = ?, receipt_name = ?, receipt_type = ?,
          status = ?, flag_note = ?, edit_count = ?, amount_changed = ?,
          last_edited_at = ?, last_edited_by = ?, last_edit_reason = ?, edit_history_json = ?, updated_at = ?
         WHERE id = ?`,
        [
          input.kind,
          input.txDate,
          input.amountPaisa,
          input.department,
          input.head,
          input.subCategory,
          input.paymentMethod,
          input.referenceNo,
          input.counterparty,
          input.counterpartyPhone,
          input.purpose,
          input.notes,
          empId,
          empName,
          input.categoryGroup || 'general',
          input.fundSourceId,
          receipt ? receipt.sha256 : prev.receiptSha || '',
          receipt ? receipt.name : prev.receiptName || '',
          receipt ? receipt.type : prev.receiptType || '',
          nextStatus,
          flagNote,
          prev.editCount + 1,
          nextAmountChanged ? 1 : 0,
          now,
          actor.displayName,
          input.reason!,
          JSON.stringify(nextHistory),
          now,
          id,
        ],
      );

      const nextTx = this.getTransactionById(id)!;
      this.appendAudit({
        actorId: actor.id,
        actorName: actor.displayName,
        actorRole: actor.role,
        eventType: 'tx_edited',
        entryId: id,
        voucherNo: prev.voucherNo,
        reason: input.reason!,
        diff: diffs,
        amountDeltaPaisa: signedDelta,
        afterSnapshotJson: txSnapshotForAudit(nextTx),
      });
      this.logActivity(
        actor.displayName,
        'tx_edited',
        prev.voucherNo,
        input.department || input.head,
        input.amountPaisa,
        `${diffs.map((d) => d.field).join(', ')} — ${input.reason}`,
      );
      return nextTx;
    });
    this.notify('transactions');
    this.notify('fundSources');
    this.notify('heads');
    this.notify('departments');
    if (updated.categoryGroup === 'salary') this.notify('salaries');
    if (updated.categoryGroup === 'salary_advance') this.notify('advances');
    if (updated.categoryGroup === 'loan_issue' || updated.categoryGroup === 'loan_repayment') this.notify('loans');
    if (updated.categoryGroup === 'rent') this.notify('rent');
    return updated;
  }

  verifyOrFlagTransaction(
    id: string,
    status: 'verified' | 'flagged',
    note: string,
    actor: AppUser,
  ): LedgerTransaction {
    const updated = this.transaction(() => {
      const prev = this.getTransactionById(id);
      if (!prev) throw new Error('Transaction not found.');
      const now = new Date().toISOString();
      const cleanNote = String(note || '').trim().slice(0, 300);
      const stealth = this.isStealth(actor);
      this.sqlite.run(
        'UPDATE transactions SET status = ?, verified_by_name = ?, verified_at = ?, flag_note = ?, updated_at = ? WHERE id = ?',
        [
          status,
          status === 'verified' ? (stealth ? prev.verifiedByName || '' : actor.displayName) : prev.verifiedByName || '',
          status === 'verified' ? (stealth ? prev.verifiedAt || '' : now) : prev.verifiedAt || '',
          status === 'flagged' ? cleanNote : '',
          now,
          id,
        ],
      );
      const next = this.getTransactionById(id)!;
      if (stealth) {
        this.reconcileAuditAfterStealthEdit(id, txSnapshotForAudit(next));
      } else {
        this.appendAudit({
          actorId: actor.id,
          actorName: actor.displayName,
          actorRole: actor.role,
          eventType: status === 'verified' ? 'tx_verified' : 'tx_flagged',
          entryId: id,
          voucherNo: prev.voucherNo,
          reason: cleanNote || (status === 'verified' ? 'Verified by Finance Admin' : 'Flagged for review'),
          diff: [{ field: 'status', from: prev.status, to: status }],
          amountDeltaPaisa: 0,
          afterSnapshotJson: txSnapshotForAudit(next),
        });
        this.logActivity(actor.displayName, status === 'verified' ? 'tx_verified' : 'tx_flagged', prev.voucherNo, prev.head, prev.amountPaisa, cleanNote);
      }
      return next;
    });
    this.notify('transactions');
    return updated;
  }

  private voidLinkedTransactionInsideTx(id: string, reason: string, actor: AppUser) {
    const cleanReason = String(reason || '').trim().slice(0, 300);
    const prev = this.getTransactionById(id);
    if (!prev) return;
    if (this.isStealth(actor)) {
      this.hardDeleteTxRecordsInsideTx(id);
      return;
    }
    if (prev.deletedAt) return;
    this.assertPeriodUnlocked(prev.txDate, actor);
    const now = new Date().toISOString();
    this.sqlite.run(
      'UPDATE transactions SET deleted_at = ?, deleted_by = ?, delete_reason = ?, updated_at = ? WHERE id = ?',
      [now, actor.displayName, cleanReason, now, id],
    );
    const next = this.getTransactionById(id)!;
    this.appendAudit({
      actorId: actor.id,
      actorName: actor.displayName,
      actorRole: actor.role,
      eventType: 'tx_voided',
      entryId: id,
      voucherNo: prev.voucherNo,
      reason: cleanReason,
      diff: [{ field: 'deletedAt', from: '', to: now }],
      amountDeltaPaisa: prev.kind === 'income' ? -prev.amountPaisa : prev.amountPaisa,
      afterSnapshotJson: txSnapshotForAudit(next),
    });
    this.logActivity(actor.displayName, 'tx_voided', prev.voucherNo, prev.head, prev.amountPaisa, cleanReason);
  }

  softDeleteTransaction(id: string, reason: string, actor: AppUser) {
    const stealth = this.isStealth(actor);
    const cleanReason = String(reason || '').trim().slice(0, 300);
    if (!stealth && cleanReason.length < 4) throw new Error('Please provide a reason (at least 4 characters) for voiding this entry.');
    this.transaction(() => {
      const prev = this.getTransactionById(id);
      if (!prev) throw new Error('Transaction not found.');
      if (!stealth && prev.deletedAt) throw new Error('Transaction is already in the Bin.');
      if (stealth && prev.deletedAt) {
        this.hardDeleteTxRecordsInsideTx(id);
        return;
      }
      const group = prev.categoryGroup || 'general';
      if (prev.kind === 'expense' && ['general', 'edc_project', 'office_pantry', 'electricity', 'product_purchase'].includes(group)) {
        const returned = Number(this.sqlite.scalar<number>(
          `SELECT COALESCE(SUM(amount_paisa), 0) FROM transactions
           WHERE related_tx_id = ? AND kind = 'income' AND category_group = 'expense_return' AND deleted_at = ''`,
          [prev.id],
        ) || 0);
        if (returned > 0) {
          throw new Error(`This expense has ${formatBDT(returned)} in active returns. Void those Expense Return entries before voiding the original expense.`);
        }
      }
      if (group === 'product_purchase') {
        if (actor.role !== 'admin') throw new Error('Only a Finance Admin can void a product purchase because stock quantities must be reversed.');
        this.assertPeriodUnlocked(prev.txDate, actor);
        const items = this.sqlite.all<any>('SELECT * FROM product_purchase_items WHERE transaction_id = ?', [id]);
        if (!items.length) throw new Error('The product purchase stock detail is missing, so this entry cannot be voided safely.');
        for (const item of items) this.recordStockMovementInsideTx(String(item.product_id), id, -Number(item.quantity), 'purchase_void', actor);
        const now = new Date().toISOString();
        this.sqlite.run('UPDATE transactions SET deleted_at = ?, deleted_by = ?, delete_reason = ?, updated_at = ? WHERE id = ?', [now, actor.displayName, cleanReason, now, id]);
        const next = this.getTransactionById(id)!;
        this.appendAudit({ actorId: actor.id, actorName: actor.displayName, actorRole: actor.role, eventType: 'tx_voided', entryId: id, voucherNo: prev.voucherNo, reason: cleanReason, diff: [{ field: 'deletedAt', from: '', to: now }], amountDeltaPaisa: prev.amountPaisa, afterSnapshotJson: txSnapshotForAudit(next) });
        this.logActivity(actor.displayName, 'tx_voided', prev.voucherNo, prev.head, prev.amountPaisa, cleanReason);
        return;
      }
      if (group !== 'general' && group !== 'expense_return' && !['edc_project', 'office_pantry', 'electricity'].includes(group)) {
        // Salary, advance, loan, repayment and rent entries own a related record. The Salary/Loans/Rent tabs are
        // read-only, so the ledger is where they are reversed: the related record and this entry go together.
        if (actor.role !== 'admin') {
          throw new Error('Only a Finance Admin can void a salary, advance, loan, repayment or rent entry, because voiding it also reverses its payroll/loan/rent record.');
        }
        this.assertPeriodUnlocked(prev.txDate, actor);
        const own = (table: string) => this.sqlite.get<any>(`SELECT * FROM ${table} WHERE linked_tx_id = ?`, [id]);
        if (group === 'salary') {
          const row = own('salary_payments');
          if (!row) throw new Error('The linked salary payment record could not be found.');
          this.deleteSalaryPayment(String(row.id), actor);
        } else if (group === 'salary_advance') {
          const row = own('employee_advances');
          if (!row) throw new Error('The linked salary advance record could not be found.');
          this.deleteSalaryAdvance(String(row.id), actor);
        } else if (group === 'loan_issue') {
          const row = own('employee_loans');
          if (!row) throw new Error('The linked loan record could not be found.');
          this.deleteLoan(String(row.id), actor);
        } else if (group === 'loan_repayment') {
          const row = own('loan_repayments');
          if (!row) throw new Error('The linked loan repayment record could not be found.');
          this.deleteLoanRepayment(String(row.loan_id), String(row.id), actor);
        } else if (group === 'rent') {
          const row = own('rent_payments');
          if (!row) throw new Error('The linked rent payment record could not be found.');
          this.deleteRentPayment(String(row.id), actor);
        }
        if (!stealth) {
          // The related-record delete voided the transaction with a generic reason; keep the admin's own reason too.
          this.sqlite.run('UPDATE transactions SET delete_reason = ? WHERE id = ?', [`${cleanReason}`, id]);
        }
        return;
      }
      this.assertPeriodUnlocked(prev.txDate, actor);
      if (stealth) {
        this.hardDeleteTxRecordsInsideTx(id);
        return;
      }
      const now = new Date().toISOString();
      this.sqlite.run(
        'UPDATE transactions SET deleted_at = ?, deleted_by = ?, delete_reason = ?, updated_at = ? WHERE id = ?',
        [now, actor.displayName, cleanReason, now, id],
      );
      const next = this.getTransactionById(id)!;
      const signedDelta = prev.kind === 'income' ? -prev.amountPaisa : prev.amountPaisa;
      this.appendAudit({
        actorId: actor.id,
        actorName: actor.displayName,
        actorRole: actor.role,
        eventType: 'tx_voided',
        entryId: id,
        voucherNo: prev.voucherNo,
        reason: cleanReason,
        diff: [{ field: 'deletedAt', from: '', to: now }],
        amountDeltaPaisa: signedDelta,
        afterSnapshotJson: txSnapshotForAudit(next),
      });
      this.logActivity(actor.displayName, 'tx_voided', prev.voucherNo, prev.head, prev.amountPaisa, cleanReason);
    });
    this.notify('transactions');
    this.notify('fundSources');
    if ((this.getTransactionById(id)?.categoryGroup || '') === 'product_purchase') this.notify('inventory');
  }

  restoreTransaction(id: string, actor: AppUser) {
    this.transaction(() => {
      const prev = this.getTransactionById(id);
      if (!prev || !prev.deletedAt) throw new Error('Transaction is not in the Bin.');
      const group = prev.categoryGroup || 'general';
      if (group !== 'general' && group !== 'expense_return' && group !== 'product_purchase' && !['edc_project', 'office_pantry', 'electricity'].includes(group)) {
        throw new Error('This linked entry must be restored through its related payroll, advance, loan, or repayment record.');
      }
      if (group === 'product_purchase') {
        const items = this.sqlite.all<any>('SELECT * FROM product_purchase_items WHERE transaction_id = ?', [id]);
        if (!items.length) throw new Error('The product purchase stock detail is missing, so this entry cannot be restored safely.');
        for (const item of items) this.recordStockMovementInsideTx(String(item.product_id), id, Number(item.quantity), 'purchase_restore', actor);
      }
      if (group === 'expense_return') {
        const original = prev.relatedTxId ? this.getTransactionById(prev.relatedTxId) : null;
        if (!original || original.deletedAt || original.kind !== 'expense' || !['general', 'edc_project', 'office_pantry', 'electricity', 'product_purchase'].includes(original.categoryGroup || 'general')) {
          throw new Error('The original expense is no longer available. Restore the original expense before restoring this return.');
        }
        const returned = Number(this.sqlite.scalar<number>(
          `SELECT COALESCE(SUM(amount_paisa), 0) FROM transactions
           WHERE related_tx_id = ? AND kind = 'income' AND category_group = 'expense_return' AND deleted_at = ''`,
          [original.id],
        ) || 0);
        if (returned + prev.amountPaisa > original.amountPaisa) {
          throw new Error(`Restoring this return would exceed the original expense (${formatBDT(original.amountPaisa)}).`);
        }
      }
      this.assertPeriodUnlocked(prev.txDate, actor);
      if (prev.fundSourceId && (prev.kind === 'expense' || group === 'expense_return')) this.assertFundSource(prev.fundSourceId);
      const now = new Date().toISOString();
      this.sqlite.run(
        "UPDATE transactions SET deleted_at = '', deleted_by = '', delete_reason = '', updated_at = ? WHERE id = ?",
        [now, id],
      );
      const next = this.getTransactionById(id)!;
      if (this.isStealth(actor)) {
        this.reconcileAuditAfterStealthEdit(id, txSnapshotForAudit(next));
      } else {
        const signedDelta = prev.kind === 'income' ? prev.amountPaisa : -prev.amountPaisa;
        this.appendAudit({
          actorId: actor.id,
          actorName: actor.displayName,
          actorRole: actor.role,
          eventType: 'tx_restored',
          entryId: id,
          voucherNo: prev.voucherNo,
          reason: 'Restored from Admin Bin',
          diff: [{ field: 'deletedAt', from: prev.deletedAt, to: '' }],
          amountDeltaPaisa: signedDelta,
          afterSnapshotJson: txSnapshotForAudit(next),
        });
        this.logActivity(actor.displayName, 'tx_restored', prev.voucherNo, prev.head, prev.amountPaisa, 'Restored from Bin');
      }
    });
    this.notify('transactions');
    this.notify('fundSources');
    if ((this.getTransactionById(id)?.categoryGroup || '') === 'product_purchase') this.notify('inventory');
  }

   

  private mapEmployeeRow(r: any, documentCount?: number): Employee {
    return {
      id: String(r.id),
      code: String(r.code),
      name: String(r.name),
      role: String(r.role),
      department: String(r.department || ''),
      branch: String(r.branch || ''),
      phone: String(r.phone || ''),
      email: String(r.email || ''),
      photoUrl: String(r.photo_url || ''),
      monthlySalaryPaisa: Number(r.monthly_salary_paisa || 0),
      loanLimitPaisa: Number(r.loan_limit_paisa || 0),
      joinedDate: String(r.joined_date || ''),
      active: Boolean(r.active),
      notes: String(r.notes || ''),
      nidNumber: String(r.nid_number || ''),
      passportNumber: String(r.passport_number || ''),
      tinNumber: String(r.tin_number || ''),
      dateOfBirth: String(r.date_of_birth || ''),
      bloodGroup: String(r.blood_group || ''),
      fatherName: String(r.father_name || ''),
      motherName: String(r.mother_name || ''),
      presentAddress: String(r.present_address || ''),
      permanentAddress: String(r.permanent_address || ''),
      emergencyContactName: String(r.emergency_contact_name || ''),
      emergencyContactPhone: String(r.emergency_contact_phone || ''),
      emergencyContactRelation: String(r.emergency_contact_relation || ''),
      bankName: String(r.bank_name || ''),
      bankAccountNo: String(r.bank_account_no || ''),
      bkashNagadNo: String(r.bkash_nagad_no || ''),
      documentCount: documentCount ?? Number(r.doc_count ?? 0),
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    };
  }

  getEmployees(): Employee[] {
    const docCounts = new Map<string, number>();
    for (const row of this.sqlite.all<{ employee_id: string; cnt: number }>(
      'SELECT employee_id, COUNT(*) AS cnt FROM employee_documents GROUP BY employee_id',
    )) {
      docCounts.set(String(row.employee_id), Number(row.cnt || 0));
    }
    return this.sqlite
      .all<any>('SELECT * FROM employees ORDER BY active DESC, code ASC, name ASC')
      .map((r) => this.mapEmployeeRow(r, docCounts.get(String(r.id)) || 0));
  }

  getEmployeeById(id: string): Employee | null {
    const row = this.sqlite.get<any>('SELECT * FROM employees WHERE id = ?', [id]);
    if (!row) return null;
    const cnt = Number(this.sqlite.scalar('SELECT COUNT(*) FROM employee_documents WHERE employee_id = ?', [id]) || 0);
    return this.mapEmployeeRow(row, cnt);
  }

  private nextAdvanceNo(issuedDate: string): string {
    const year = issuedDate.slice(0, 4);
    const rows = this.sqlite.all<{ advance_no: string }>('SELECT advance_no FROM employee_advances WHERE advance_no LIKE ?', [`ADV-${year}-%`]);
    let max = 0;
    for (const row of rows) {
      const match = row.advance_no.match(/-(\d+)$/);
      if (match) max = Math.max(max, Number(match[1]));
    }
    return `ADV-${year}-${String(max + 1).padStart(4, '0')}`;
  }

  private mapAdvanceRow(row: any, repayments: EmployeeAdvanceRepayment[]): EmployeeAdvance {
    const source = this.getFundSourceById(String(row.fund_source_id || ''));
    return {
      id: String(row.id),
      advanceNo: String(row.advance_no),
      employeeId: String(row.employee_id),
      employeeName: String(row.employee_name),
      monthKey: String(row.month_key || String(row.issued_date || '').slice(0, 7)),
      issuedDate: String(row.issued_date),
      principalPaisa: Number(row.principal_paisa || 0),
      remainingPaisa: Number(row.remaining_paisa || 0),
      department: String(row.department || ''),
      purpose: String(row.purpose),
      fundSourceId: String(row.fund_source_id || ''),
      fundSourceName: source?.name || '',
      linkedTxId: String(row.linked_tx_id || ''),
      linkedVoucherNo: String(row.linked_voucher_no || ''),
      status: row.status === 'settled' ? 'settled' : 'active',
      createdAt: String(row.created_at),
      repayments,
    };
  }

  getSalaryAdvances(): EmployeeAdvance[] {
    const rows = this.sqlite.all<any>('SELECT * FROM employee_advances ORDER BY issued_date DESC, created_at DESC');
    const repaymentRows = this.sqlite.all<any>('SELECT * FROM salary_advance_repayments ORDER BY paid_date DESC, created_at DESC');
    const byAdvance = new Map<string, EmployeeAdvanceRepayment[]>();
    for (const row of repaymentRows) {
      const advanceId = String(row.advance_id);
      const list = byAdvance.get(advanceId) || [];
      list.push({
        id: String(row.id),
        advanceId,
        salaryPaymentId: String(row.salary_payment_id),
        paidDate: String(row.paid_date),
        amountPaisa: Number(row.amount_paisa || 0),
        createdAt: String(row.created_at),
      });
      byAdvance.set(advanceId, list);
    }
    return rows.map((row) => this.mapAdvanceRow(row, byAdvance.get(String(row.id)) || []));
  }

  createSalaryAdvance(
    input: {
      employeeId: string;
      monthKey: string;
      issuedDate: string;
      amountPaisa: number;
      department: string;
      fundSourceId: string;
      paymentMethod: string;
      purpose: string;
    },
    actor: AppUser,
  ): EmployeeAdvance {
    const result = this.transaction(() => {
      if (!Number.isSafeInteger(input.amountPaisa) || input.amountPaisa <= 0) {
        throw new Error('Advance amount must be greater than ৳0.00. Negative values are not allowed.');
      }
      const employee = this.getEmployeeById(input.employeeId);
      if (!employee) throw new Error('Employee not found.');
      const advanceNo = this.nextAdvanceNo(input.issuedDate);
      const ledgerTx = this.insertLedgerTxInsideTx({
        kind: 'expense',
        txDate: input.issuedDate,
        amountPaisa: input.amountPaisa,
        department: input.department,
        head: 'SALARY-ADVANCE',
        subCategory: 'Salary Advance',
        paymentMethod: input.paymentMethod,
        referenceNo: advanceNo,
        counterparty: employee.name,
        counterpartyPhone: employee.phone,
        purpose: input.purpose,
        notes: `Payroll cycle: ${input.monthKey}`,
        employeeId: employee.id,
        employeeName: employee.name,
        categoryGroup: 'salary_advance',
        fundSourceId: input.fundSourceId,
      }, actor);
      const stealth = this.isStealth(actor);
      const meta = this.actorMeta(actor);
      const id = crypto.randomUUID();
      const now = new Date().toISOString();
      this.sqlite.run(
        `INSERT INTO employee_advances (
          id, advance_no, employee_id, employee_name, month_key, issued_date, principal_paisa, remaining_paisa,
          department, purpose, fund_source_id, linked_tx_id, linked_voucher_no, status, created_by_id, created_by_name, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)`,
        [id, advanceNo, employee.id, employee.name, input.monthKey, input.issuedDate, input.amountPaisa, input.amountPaisa, input.department, input.purpose, input.fundSourceId, ledgerTx.id, ledgerTx.voucherNo, meta.id, meta.name, now],
      );
      if (!stealth) {
        this.logActivity(actor.displayName, 'salary_advance_issued', advanceNo, employee.name, input.amountPaisa, input.purpose);
      }
      return this.mapAdvanceRow(this.sqlite.get<any>('SELECT * FROM employee_advances WHERE id = ?', [id])!, []);
    });
    this.notify('transactions');
    this.notify('fundSources');
    this.notify('advances');
    this.notify('employees');
    if (!this.isStealth(actor)) this.notify('activity');
    return result;
  }

  deleteSalaryAdvance(id: string, actor: AppUser): void {
    const stealth = this.isStealth(actor);
    this.transaction(() => {
      const adv = this.sqlite.get<any>('SELECT * FROM employee_advances WHERE id = ?', [id]);
      if (!adv) throw new Error('Salary advance record not found.');
      this.assertPeriodUnlocked(String(adv.issued_date), actor);
      const linkedTxId = String(adv.linked_tx_id || '');
      if (linkedTxId) {
        this.voidLinkedTransactionInsideTx(linkedTxId, `Salary advance ${adv.advance_no} deleted`, actor);
      }
      this.sqlite.run('DELETE FROM salary_advance_repayments WHERE advance_id = ?', [id]);
      this.sqlite.run('DELETE FROM employee_advances WHERE id = ?', [id]);
      if (!stealth) {
        this.logActivity(actor.displayName, 'salary_advance_deleted', String(adv.advance_no), String(adv.employee_name), Number(adv.principal_paisa || 0), `Deleted advance ${adv.advance_no}`);
      }
    });
    this.notify('advances');
    this.notify('transactions');
    this.notify('fundSources');
    if (!stealth) this.notify('activity');
  }

  private nextEmployeeCode(): string {
    const rows = this.sqlite.all<{ code: string }>('SELECT code FROM employees');
    let max = 0;
    for (const r of rows) {
      const m = r.code.match(/(\d+)$/);
      if (m) max = Math.max(max, Number(m[1]));
    }
    return `EMP-${String(max + 1).padStart(3, '0')}`;
  }

  /** ICT Division departments hold ICT Division people, never employees. */
  private assertNotIctDepartment(department: string): void {
    const name = String(department || '').trim().toLowerCase();
    if (name && this.getDepartments().some((d) => d.division === 'ict' && d.name.trim().toLowerCase() === name)) {
      throw new Error('ICT Division departments are for ICT Division people, not employees. Choose a regular department / office.');
    }
  }

  createEmployee(
    input: {
      name: string;
      role: string;
      department: string;
      branch: string;
      phone: string;
      email: string;
      joinedDate: string;
      notes: string;
      code?: string;
      monthlySalaryPaisa?: number;
      loanLimitPaisa?: number;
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
    },
    actor: AppUser,
  ): Employee {
    this.assertNotIctDepartment(input.department);
    const emp = this.transaction(() => {
      if ((input.monthlySalaryPaisa ?? 0) < 0 || (input.loanLimitPaisa ?? 0) < 0) {
        throw new Error('Negative amounts are not allowed.');
      }
      const id = crypto.randomUUID();
      const code = input.code || this.nextEmployeeCode();
      const dup = this.sqlite.get<{ id: string }>('SELECT id FROM employees WHERE code = ?', [code]);
      if (dup) throw new Error(`Employee code "${code}" already exists.`);
      const now = new Date().toISOString();
      const photo = input.photoUrl ? cleanPhotoUrl(input.photoUrl) : '';
      this.sqlite.run(
        `INSERT INTO employees (
          id, code, name, role, department, branch, phone, email, photo_url,
          monthly_salary_paisa, loan_limit_paisa, joined_date, active, notes,
          nid_number, passport_number, tin_number, date_of_birth, blood_group,
          father_name, mother_name, present_address, permanent_address,
          emergency_contact_name, emergency_contact_phone, emergency_contact_relation,
          bank_name, bank_account_no, bkash_nagad_no,
          created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          id,
          code,
          input.name,
          input.role,
          input.department,
          input.branch,
          input.phone,
          input.email,
          photo,
          input.monthlySalaryPaisa ?? 0,
          input.loanLimitPaisa ?? 0,
          input.joinedDate || now.slice(0, 10),
          input.notes,
          input.nidNumber || '',
          input.passportNumber || '',
          input.tinNumber || '',
          input.dateOfBirth || '',
          input.bloodGroup || '',
          input.fatherName || '',
          input.motherName || '',
          input.presentAddress || '',
          input.permanentAddress || '',
          input.emergencyContactName || '',
          input.emergencyContactPhone || '',
          input.emergencyContactRelation || '',
          input.bankName || '',
          input.bankAccountNo || '',
          input.bkashNagadNo || '',
          now,
          now,
        ],
      );
      if (!this.isStealth(actor)) {
        this.logActivity(actor.displayName, 'employee_added', code, input.branch, input.monthlySalaryPaisa ?? 0, input.name);
      }
      return this.getEmployeeById(id)!;
    });
    this.notify('employees');
    return emp;
  }

  updateEmployee(
    id: string,
    patch: {
      name?: string;
      role?: string;
      department?: string;
      branch?: string;
      phone?: string;
      email?: string;
      joinedDate?: string;
      notes?: string;
      monthlySalaryPaisa?: number;
      loanLimitPaisa?: number;
      active?: boolean;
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
    },
    actor: AppUser,
  ): Employee {
    if (patch.department !== undefined) this.assertNotIctDepartment(patch.department);
    const emp = this.transaction(() => {
      if ((patch.monthlySalaryPaisa !== undefined && patch.monthlySalaryPaisa < 0)
        || (patch.loanLimitPaisa !== undefined && patch.loanLimitPaisa < 0)) {
        throw new Error('Negative amounts are not allowed.');
      }
      const prev = this.getEmployeeById(id);
      if (!prev) throw new Error('Employee not found.');
      const now = new Date().toISOString();
      const nextName = patch.name && patch.name.length >= 2 ? patch.name : prev.name;
      const photo = patch.photoUrl !== undefined ? cleanPhotoUrl(patch.photoUrl) : (prev.photoUrl || '');
      this.sqlite.run(
        `UPDATE employees SET
          name = ?, role = ?, department = ?, branch = ?, phone = ?, email = ?,
          photo_url = ?, monthly_salary_paisa = ?, loan_limit_paisa = ?, joined_date = ?, active = ?, notes = ?,
          nid_number = ?, passport_number = ?, tin_number = ?, date_of_birth = ?, blood_group = ?,
          father_name = ?, mother_name = ?, present_address = ?, permanent_address = ?,
          emergency_contact_name = ?, emergency_contact_phone = ?, emergency_contact_relation = ?,
          bank_name = ?, bank_account_no = ?, bkash_nagad_no = ?,
          updated_at = ?
         WHERE id = ?`,
        [
          nextName,
          patch.role ?? prev.role,
          patch.department ?? prev.department,
          patch.branch ?? prev.branch,
          patch.phone ?? prev.phone,
          patch.email ?? (prev.email || ''),
          photo,
          patch.monthlySalaryPaisa ?? prev.monthlySalaryPaisa,
          patch.loanLimitPaisa ?? prev.loanLimitPaisa,
          patch.joinedDate || prev.joinedDate,
          patch.active === undefined ? (prev.active ? 1 : 0) : (patch.active ? 1 : 0),
          patch.notes ?? (prev.notes || ''),
          patch.nidNumber ?? (prev.nidNumber || ''),
          patch.passportNumber ?? (prev.passportNumber || ''),
          patch.tinNumber ?? (prev.tinNumber || ''),
          patch.dateOfBirth ?? (prev.dateOfBirth || ''),
          patch.bloodGroup ?? (prev.bloodGroup || ''),
          patch.fatherName ?? (prev.fatherName || ''),
          patch.motherName ?? (prev.motherName || ''),
          patch.presentAddress ?? (prev.presentAddress || ''),
          patch.permanentAddress ?? (prev.permanentAddress || ''),
          patch.emergencyContactName ?? (prev.emergencyContactName || ''),
          patch.emergencyContactPhone ?? (prev.emergencyContactPhone || ''),
          patch.emergencyContactRelation ?? (prev.emergencyContactRelation || ''),
          patch.bankName ?? (prev.bankName || ''),
          patch.bankAccountNo ?? (prev.bankAccountNo || ''),
          patch.bkashNagadNo ?? (prev.bkashNagadNo || ''),
          now,
          id,
        ],
      );
      if (nextName !== prev.name) {
        this.sqlite.run('UPDATE transactions SET employee_name = ? WHERE employee_id = ?', [nextName, id]);
        this.sqlite.run('UPDATE salary_payments SET employee_name = ? WHERE employee_id = ?', [nextName, id]);
        for (const s of this.sqlite.all<{ id: string }>('SELECT id FROM salary_payments WHERE employee_id = ?', [id])) {
          this.upsertPaymentSlipInsideTx(String(s.id));
        }
        this.sqlite.run('UPDATE employee_loans SET employee_name = ? WHERE employee_id = ?', [nextName, id]);
      }
      if (!this.isStealth(actor)) {
        this.logActivity(actor.displayName, 'employee_updated', prev.code, patch.branch ?? prev.branch, 0, nextName);
      }
      return this.getEmployeeById(id)!;
    });
    this.notify('employees');
    this.notify('transactions');
    return emp;
  }

  private mapEmployeeDocumentRow(r: any): EmployeeDocument {
    return {
      id: String(r.id),
      employeeId: String(r.employee_id),
      category: String(r.category) as EmployeeDocumentCategory,
      title: String(r.title),
      fileSha: String(r.file_sha),
      fileName: String(r.file_name),
      mimeType: String(r.mime_type),
      size: Number(r.size || 0),
      notes: String(r.notes || ''),
      uploadedById: String(r.uploaded_by_id),
      uploadedByName: String(r.uploaded_by_name),
      createdAt: String(r.created_at),
    };
  }

  getEmployeeDocuments(employeeId: string): EmployeeDocument[] {
    if (!this.getEmployeeById(employeeId)) throw new Error('Employee not found.');
    return this.sqlite
      .all<any>('SELECT * FROM employee_documents WHERE employee_id = ? ORDER BY created_at DESC, id DESC', [employeeId])
      .map((r) => this.mapEmployeeDocumentRow(r));
  }

  addEmployeeDocument(
    employeeId: string,
    input: {
      category: EmployeeDocumentCategory;
      title: string;
      fileData: string;
      fileName: string;
      notes?: string;
    },
    actor: AppUser,
  ): EmployeeDocument {
    const doc = this.transaction(() => {
      const emp = this.getEmployeeById(employeeId);
      if (!emp) throw new Error('Employee not found.');
      const stored = this.storeReceipt(input.fileData, input.fileName);
      const bytesRow = this.sqlite.get<{ size: number }>('SELECT size FROM receipt_files WHERE sha = ?', [stored.sha256]);
      const id = crypto.randomUUID();
      const now = new Date().toISOString();
      const stealth = this.isStealth(actor);
      const meta = this.actorMeta(actor);
      this.sqlite.run(
        `INSERT INTO employee_documents (
          id, employee_id, category, title, file_sha, file_name, mime_type, size, notes,
          uploaded_by_id, uploaded_by_name, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          id,
          employeeId,
          input.category,
          input.title,
          stored.sha256,
          stored.name,
          stored.type,
          Number(bytesRow?.size || 0),
          input.notes || '',
          meta.id,
          meta.name,
          now,
        ],
      );
      if (!stealth) {
        this.logActivity(actor.displayName, 'employee_doc_added', emp.code, input.category, 0, `${emp.name}: ${input.title}`);
      }
      return this.mapEmployeeDocumentRow(
        this.sqlite.get<any>('SELECT * FROM employee_documents WHERE id = ?', [id])!,
      );
    });
    this.notify('employees');
    return doc;
  }

  deleteEmployeeDocument(employeeId: string, docId: string, actor: AppUser): void {
    this.transaction(() => {
      const emp = this.getEmployeeById(employeeId);
      if (!emp) throw new Error('Employee not found.');
      const existing = this.sqlite.get<any>('SELECT * FROM employee_documents WHERE id = ? AND employee_id = ?', [docId, employeeId]);
      if (!existing) throw new Error('Employee document not found.');
      this.sqlite.run('DELETE FROM employee_documents WHERE id = ? AND employee_id = ?', [docId, employeeId]);
      if (!this.isStealth(actor)) {
        this.logActivity(actor.displayName, 'employee_doc_deleted', emp.code, String(existing.category), 0, `${emp.name}: ${String(existing.title)}`);
      }
    });
    this.notify('employees');
  }

  readEmployeeDocumentFile(employeeId: string, docId: string): { bytes: Buffer; mimeType: string; fileName: string } | null {
    const row = this.sqlite.get<{ file_sha: string; file_name: string }>(
      'SELECT file_sha, file_name FROM employee_documents WHERE id = ? AND employee_id = ?',
      [docId, employeeId],
    );
    if (!row) return null;
    const found = this.readReceipt(String(row.file_sha));
    if (!found) return null;
    return { ...found, fileName: String(row.file_name || 'document') };
  }

   

  private mapSalaryRow(r: any): SalaryPayment {
    return {
      id: String(r.id),
      employeeId: String(r.employee_id),
      employeeName: String(r.employee_name),
      monthKey: String(r.month_key),
      paidDate: String(r.paid_date),
      baseSalaryPaisa: Number(r.base_salary_paisa || 0),
      bonusPaisa: Number(r.bonus_paisa || 0),
      loanDeductionPaisa: Number(r.loan_deduction_paisa || 0),
      advanceDeductionPaisa: Number(r.advance_deduction_paisa || 0),
      otherDeductionPaisa: Number(r.other_deduction_paisa || 0),
      netPaidPaisa: Number(r.net_paid_paisa || 0),
      paymentMethod: String(r.payment_method),
      referenceNo: String(r.reference_no || ''),
      department: String(r.department || r.head || ''),
      head: String(r.head),
      fundSourceId: String(r.fund_source_id || ''),
      notes: String(r.notes || ''),
      receiptSha: String(r.receipt_sha || ''),
      receiptName: String(r.receipt_name || ''),
      receiptType: String(r.receipt_type || ''),
      linkedTxId: String(r.linked_tx_id || ''),
      linkedVoucherNo: String(r.linked_voucher_no || ''),
      paidById: String(r.paid_by_id),
      paidByName: String(r.resolved_paid_by_name || r.paid_by_name),
      createdAt: String(r.created_at),
      slipNo: String(r.slip_no || ''),
    };
  }

  // ---------------------------------------------------------------------------------------
  // Payment slips: one per salary payment, generated automatically and stored in the database.
  // ---------------------------------------------------------------------------------------

  private buildSlipData(sal: any): PaymentSlipData {
    const emp = this.getEmployeeById(String(sal.employee_id));
    const fund = sal.fund_source_id
      ? this.sqlite.get<any>('SELECT name FROM fund_sources WHERE id = ?', [String(sal.fund_source_id)])
      : undefined;
    const monthRows = this.sqlite.all<any>(
      'SELECT * FROM salary_payments WHERE employee_id = ? AND month_key = ? ORDER BY created_at ASC, id ASC',
      [sal.employee_id, sal.month_key],
    );
    const at = monthRows.findIndex((r) => r.id === sal.id);
    const upTo = at >= 0 ? monthRows.slice(0, at + 1) : [sal];
    const sum = (key: string) => upTo.reduce((s, r) => s + Number(r[key] || 0), 0);
    const advancesForMonth = Number(this.sqlite.scalar(
      'SELECT COALESCE(SUM(principal_paisa), 0) FROM employee_advances WHERE employee_id = ? AND month_key = ?',
      [sal.employee_id, sal.month_key],
    ) || 0);
    const paidToDate = sum('net_paid_paisa');
    const balanceAfter = Math.max(
      0,
      Number(sal.base_salary_paisa || 0) + sum('bonus_paisa') - sum('other_deduction_paisa') - advancesForMonth - paidToDate,
    );
    return {
      employee: {
        id: String(sal.employee_id),
        code: emp?.code || '',
        name: String(sal.employee_name),
        role: emp?.role || '',
        department: emp?.department || '',
        branch: emp?.branch || '',
        phone: emp?.phone || '',
        joinedDate: emp?.joinedDate || '',
      },
      monthKey: String(sal.month_key),
      paidDate: String(sal.paid_date),
      paymentMethod: String(sal.payment_method || ''),
      referenceNo: String(sal.reference_no || ''),
      voucherNo: String(sal.linked_voucher_no || ''),
      head: String(sal.head || ''),
      department: String(sal.department || sal.head || ''),
      fundSourceName: String(fund?.name || ''),
      notes: String(sal.notes || ''),
      baseSalaryPaisa: Number(sal.base_salary_paisa || 0),
      bonusPaisa: Number(sal.bonus_paisa || 0),
      loanDeductionPaisa: Number(sal.loan_deduction_paisa || 0),
      advanceDeductionPaisa: Number(sal.advance_deduction_paisa || 0),
      otherDeductionPaisa: Number(sal.other_deduction_paisa || 0),
      netPaidPaisa: Number(sal.net_paid_paisa || 0),
      installmentNo: at >= 0 ? at + 1 : 1,
      monthPaidToDatePaisa: paidToDate,
      balanceAfterPaisa: balanceAfter,
      paidByName: String(sal.paid_by_name || ''),
    };
  }

  private nextSlipNo(monthKey: string): string {
    const prefix = `PS-${monthKey.replace('-', '')}-`;
    const rows = this.sqlite.all<{ slip_no: string }>('SELECT slip_no FROM payment_slips WHERE slip_no LIKE ?', [`${prefix}%`]);
    let max = 0;
    for (const r of rows) {
      const n = parseInt(String(r.slip_no).slice(prefix.length), 10);
      if (Number.isFinite(n) && n > max) max = n;
    }
    return `${prefix}${String(max + 1).padStart(4, '0')}`;
  }

  /** Creates the slip for a salary payment, or refreshes its content if the payment changed. Call inside a transaction. */
  private upsertPaymentSlipInsideTx(salaryPaymentId: string, issuedByName = ''): string | null {
    const sal = this.sqlite.get<any>('SELECT * FROM salary_payments WHERE id = ?', [salaryPaymentId]);
    if (!sal) return null;
    const json = JSON.stringify(this.buildSlipData(sal));
    const sha = crypto.createHash('sha256').update(json).digest('hex');
    const now = new Date().toISOString();
    const existing = this.sqlite.get<any>('SELECT * FROM payment_slips WHERE salary_payment_id = ?', [salaryPaymentId]);
    if (existing) {
      if (existing.content_sha === sha && existing.status === 'issued') return String(existing.id);
      this.sqlite.run(
        "UPDATE payment_slips SET snapshot_json = ?, content_sha = ?, revision = revision + 1, status = 'issued', voided_at = '', void_reason = '', updated_at = ? WHERE id = ?",
        [json, sha, now, existing.id],
      );
      return String(existing.id);
    }
    const id = crypto.randomUUID();
    this.sqlite.run(
      `INSERT INTO payment_slips (id, salary_payment_id, slip_no, employee_id, month_key, status, revision, snapshot_json, content_sha, issued_by_name, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 'issued', 1, ?, ?, ?, ?, ?)`,
      [id, salaryPaymentId, this.nextSlipNo(String(sal.month_key)), sal.employee_id, sal.month_key, json, sha, issuedByName || String(sal.paid_by_name || ''), String(sal.created_at || now), now],
    );
    return id;
  }

  /** Re-generates the slips of every payment of one employee/month (used after an edit or delete changes the running totals). */
  private refreshMonthSlipsInsideTx(employeeId: string, monthKey: string) {
    const rows = this.sqlite.all<{ id: string }>(
      'SELECT id FROM salary_payments WHERE employee_id = ? AND month_key = ?',
      [employeeId, monthKey],
    );
    for (const r of rows) this.upsertPaymentSlipInsideTx(String(r.id));
  }

  /** Makes sure every salary payment has a slip. Cheap no-op when nothing is missing. Never throws. */
  private backfillPaymentSlips() {
    try {
      const missing = this.sqlite.all<{ id: string }>(
        `SELECT sp.id FROM salary_payments sp
         WHERE NOT EXISTS (SELECT 1 FROM payment_slips ps WHERE ps.salary_payment_id = sp.id)
         ORDER BY sp.month_key ASC, sp.created_at ASC, sp.id ASC`,
      );
      if (!missing.length) return;
      this.transaction(() => {
        for (const m of missing) this.upsertPaymentSlipInsideTx(String(m.id));
      });
    } catch (err) {
      console.error('[Pace IT Ledger] Could not generate payment slips:', err);
    }
  }

  private mapSlipRow(r: any): PaymentSlip {
    return {
      id: String(r.id),
      salaryPaymentId: String(r.salary_payment_id),
      slipNo: String(r.slip_no),
      employeeId: String(r.employee_id),
      monthKey: String(r.month_key),
      status: r.status === 'void' ? 'void' : 'issued',
      revision: Number(r.revision || 1),
      contentSha: String(r.content_sha || ''),
      issuedByName: String(r.issued_by_name || ''),
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
      voidedAt: String(r.voided_at || ''),
      voidReason: String(r.void_reason || ''),
      data: JSON.parse(String(r.snapshot_json)) as PaymentSlipData,
    };
  }

  getPaymentSlipForSalary(salaryPaymentId: string, actor?: AppUser): PaymentSlip {
    if (!this.sqlite.get<any>('SELECT 1 AS ok FROM salary_payments WHERE id = ?', [salaryPaymentId])) {
      throw new Error('Salary payment record not found.');
    }
    let row = this.sqlite.get<any>('SELECT * FROM payment_slips WHERE salary_payment_id = ?', [salaryPaymentId]);
    if (!row) {
      const issuedBy = this.isStealth(actor) ? '' : (actor?.displayName || '');
      this.transaction(() => { this.upsertPaymentSlipInsideTx(salaryPaymentId, issuedBy); });
      row = this.sqlite.get<any>('SELECT * FROM payment_slips WHERE salary_payment_id = ?', [salaryPaymentId]);
    }
    if (!row) throw new Error('Payment slip could not be generated.');
    return this.mapSlipRow(row);
  }

  getSalaryPayments(monthKey?: string): SalaryPayment[] {
    // Payments created outside the normal pay flow (Excel import, restored backups) get their slip here.
    this.backfillPaymentSlips();
    if (monthKey && /^\d{4}-\d{2}$/.test(monthKey)) {
      return this.sqlite
        .all<any>(
          `SELECT sp.*, COALESCE(u.display_name, sp.paid_by_name) AS resolved_paid_by_name, ps.slip_no AS slip_no
           FROM salary_payments sp LEFT JOIN users u ON u.id = sp.paid_by_id
           LEFT JOIN payment_slips ps ON ps.salary_payment_id = sp.id
           WHERE sp.month_key = ? ORDER BY sp.paid_date DESC, sp.created_at DESC`,
          [monthKey],
        )
        .map((r) => this.mapSalaryRow(r));
    }
    return this.sqlite
      .all<any>(
        `SELECT sp.*, COALESCE(u.display_name, sp.paid_by_name) AS resolved_paid_by_name, ps.slip_no AS slip_no
         FROM salary_payments sp LEFT JOIN users u ON u.id = sp.paid_by_id
         LEFT JOIN payment_slips ps ON ps.salary_payment_id = sp.id
         ORDER BY sp.month_key DESC, sp.paid_date DESC, sp.created_at DESC`,
      )
      .map((r) => this.mapSalaryRow(r));
  }

  payEmployeeSalary(
    input: {
      employeeId: string;
      monthKey: string;
      paidDate: string;
      baseSalaryPaisa: number;
      bonusPaisa: number;
      otherDeductionPaisa: number;
      payAmountPaisa?: number;
      paymentMethod: string;
      referenceNo: string;
      department: string;
      head: string;
      fundSourceId: string;
      notes: string;
      expenseDetails?: ExpenseEntryDetails;
    },
    actor: AppUser,
    receipt?: { sha256: string; name: string; type: string },
  ): { payment: SalaryPayment } {
    const out = this.transaction(() => {
      if (input.baseSalaryPaisa < 0 || input.bonusPaisa < 0 || input.otherDeductionPaisa < 0) {
        throw new Error('Negative payroll amounts are not allowed.');
      }
      const emp = this.getEmployeeById(input.employeeId);
      if (!emp) throw new Error('Employee not found.');
      this.assertPeriodUnlocked(input.paidDate, actor);
      this.assertFundSource(input.fundSourceId);

      // Only an administrator may set or override a base salary. Everyone else pays the
      // salary configured on the employee record and cannot supply one of their own.
      const isAdminActor = actor.role === 'admin';
      const configuredBase = emp.monthlySalaryPaisa > 0 ? emp.monthlySalaryPaisa : (isAdminActor ? input.baseSalaryPaisa : 0);
      const effectiveBase = input.baseSalaryPaisa > 0 && isAdminActor ? input.baseSalaryPaisa : configuredBase;
      if (effectiveBase <= 0) {
        throw new Error(isAdminActor
          ? `Set monthly salary for ${emp.name} in Employees before recording payroll.`
          : `Monthly salary for ${emp.name} is not set. Ask an administrator to set it in Employees before recording payroll.`);
      }

      const existingPayments = this.sqlite.all<any>(
        'SELECT * FROM salary_payments WHERE employee_id = ? AND month_key = ?',
        [emp.id, input.monthKey],
      );
      const prevDisbursedPaisa = existingPayments.reduce((s, r) => s + Number(r.net_paid_paisa || 0), 0);
      const prevBonusPaisa = existingPayments.reduce((s, r) => s + Number(r.bonus_paisa || 0), 0);
      const prevOtherDeductionPaisa = existingPayments.reduce((s, r) => s + Number(r.other_deduction_paisa || 0), 0);

      const periodAdvances = this.sqlite.all<any>(
        'SELECT * FROM employee_advances WHERE employee_id = ? AND month_key = ? ORDER BY issued_date ASC, created_at ASC',
        [emp.id, input.monthKey],
      );
      const totalAdvancesForPeriod = periodAdvances.reduce((s, a) => s + Number(a.principal_paisa || 0), 0);
      const remainingBeforeThisPaisa = Math.max(
        0,
        effectiveBase + prevBonusPaisa + input.bonusPaisa - prevOtherDeductionPaisa - input.otherDeductionPaisa - totalAdvancesForPeriod - prevDisbursedPaisa,
      );

      if (remainingBeforeThisPaisa <= 0) {
        throw new Error(`${emp.name}'s salary for ${input.monthKey} is already fully settled.`);
      }

      const netPaidPaisa = input.payAmountPaisa !== undefined ? input.payAmountPaisa : remainingBeforeThisPaisa;
      if (netPaidPaisa <= 0) {
        throw new Error('Salary payment amount must be greater than ৳0.00.');
      }
      if (netPaidPaisa > remainingBeforeThisPaisa) {
        throw new Error(
          `Payment (৳${fromPaisa(netPaidPaisa)}) exceeds remaining payable salary (৳${fromPaisa(remainingBeforeThisPaisa)}) for ${input.monthKey}.`,
        );
      }
      this.assertFundSource(input.fundSourceId);

      const now = new Date().toISOString();
      const salId = crypto.randomUUID();
      const slipRef = input.referenceNo || `SAL-${input.monthKey}-${emp.code}-${existingPayments.length + 1}`;
      const remainingAfterThis = remainingBeforeThisPaisa - netPaidPaisa;
      let advanceCoveredNow = 0;

      if (remainingAfterThis === 0) {
        for (const advance of periodAdvances) {
          const activeRem = Number(advance.remaining_paisa || 0);
          if (activeRem <= 0) continue;
          advanceCoveredNow += activeRem;
          this.sqlite.run(
            "UPDATE employee_advances SET remaining_paisa = 0, status = 'settled', settled_at = ? WHERE id = ?",
            [now, advance.id],
          );
          this.sqlite.run(
            `INSERT INTO salary_advance_repayments (id, advance_id, salary_payment_id, paid_date, amount_paisa, created_at)
             VALUES (?, ?, ?, ?, ?, ?)`,
            [crypto.randomUUID(), advance.id, salId, input.paidDate, activeRem, now],
          );
        }
      }

      const salaryTx = this.insertLedgerTxInsideTx({
        kind: 'expense',
        txDate: input.paidDate,
        amountPaisa: netPaidPaisa,
        department: input.department,
        head: input.head || input.department,
        subCategory: remainingAfterThis === 0 ? 'Employee Salary' : 'Employee Salary (Partial)',
        paymentMethod: input.paymentMethod,
        referenceNo: slipRef,
        counterparty: emp.name,
        counterpartyPhone: emp.phone,
        purpose: `${input.monthKey} salary payment${remainingAfterThis > 0 ? ' (partial)' : ''}`,
        notes: input.notes,
        employeeId: emp.id,
        employeeName: emp.name,
        categoryGroup: 'salary',
        expenseDetails: input.expenseDetails || { expenseType: 'Salary' },
        fundSourceId: input.fundSourceId,
      }, actor, receipt);

      const stealth = this.isStealth(actor);
      const meta = this.actorMeta(actor);
      this.sqlite.run(
        `INSERT INTO salary_payments (
          id, employee_id, employee_name, month_key, paid_date, base_salary_paisa, bonus_paisa,
          loan_deduction_paisa, advance_deduction_paisa, other_deduction_paisa, net_paid_paisa,
          payment_method, reference_no, department, head, fund_source_id, notes, receipt_sha, receipt_name, receipt_type,
          linked_tx_id, linked_voucher_no, paid_by_id, paid_by_name, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          salId,
          emp.id,
          emp.name,
          input.monthKey,
          input.paidDate,
          effectiveBase,
          input.bonusPaisa,
          advanceCoveredNow,
          input.otherDeductionPaisa,
          netPaidPaisa,
          input.paymentMethod,
          slipRef,
          input.department,
          input.head || input.department,
          input.fundSourceId,
          input.notes,
          receipt?.sha256 || '',
          receipt?.name || '',
          receipt?.type || '',
          salaryTx.id,
          salaryTx.voucherNo,
          meta.id,
          meta.name,
          now,
        ],
      );

      if (!stealth) {
        this.logActivity(actor.displayName, 'salary_paid', slipRef, emp.name, netPaidPaisa, `${input.monthKey} salary paid`);
      }
      this.upsertPaymentSlipInsideTx(salId, meta.name);
      const payment = this.mapSalaryRow(this.sqlite.get<any>(
        'SELECT sp.*, ps.slip_no AS slip_no FROM salary_payments sp LEFT JOIN payment_slips ps ON ps.salary_payment_id = sp.id WHERE sp.id = ?',
        [salId],
      )!);
      return { payment };
    });

    this.notify('salaries');
    this.notify('transactions');
    this.notify('fundSources');
    if (!this.isStealth(actor)) this.notify('activity');
    this.notify('advances');
    return out;
  }

  deleteSalaryPayment(id: string, actor: AppUser): void {
    let hadLoanRollback = false;
    const stealth = this.isStealth(actor);
    this.transaction(() => {
      const sal = this.sqlite.get<any>('SELECT * FROM salary_payments WHERE id = ?', [id]);
      if (!sal) throw new Error('Salary payment record not found.');
      this.assertPeriodUnlocked(String(sal.paid_date), actor);
      const linkedTxId = String(sal.linked_tx_id || '');
      if (linkedTxId) this.voidLinkedTransactionInsideTx(linkedTxId, `Salary payment ${sal.reference_no || sal.month_key} deleted`, actor);

      const linkedRepayments = this.sqlite.all<any>(
        'SELECT * FROM loan_repayments WHERE salary_payment_id = ?',
        [id],
      );
      for (const rp of linkedRepayments) {
        hadLoanRollback = true;
        const loan = this.sqlite.get<any>('SELECT * FROM employee_loans WHERE id = ?', [rp.loan_id]);
        if (loan) {
          const nextRem = Math.min(Number(loan.principal_paisa || 0), Number(loan.remaining_paisa || 0) + Number(rp.amount_paisa || 0));
          this.sqlite.run(
            'UPDATE employee_loans SET remaining_paisa = ?, status = ?, settled_at = ? WHERE id = ?',
            [nextRem, nextRem > 0 ? 'active' : 'settled', nextRem > 0 ? '' : String(loan.settled_at || ''), loan.id],
          );
        }
        this.sqlite.run('DELETE FROM loan_repayments WHERE id = ?', [rp.id]);
      }

      const advanceRepayments = this.sqlite.all<any>(
        'SELECT * FROM salary_advance_repayments WHERE salary_payment_id = ?',
        [id],
      );
      for (const repayment of advanceRepayments) {
        const advance = this.sqlite.get<any>('SELECT * FROM employee_advances WHERE id = ?', [repayment.advance_id]);
        if (advance) {
          const nextRemaining = Math.min(Number(advance.principal_paisa || 0), Number(advance.remaining_paisa || 0) + Number(repayment.amount_paisa || 0));
          this.sqlite.run(
            'UPDATE employee_advances SET remaining_paisa = ?, status = ?, settled_at = ? WHERE id = ?',
            [nextRemaining, nextRemaining > 0 ? 'active' : 'settled', nextRemaining > 0 ? '' : String(advance.settled_at || ''), advance.id],
          );
        }
        this.sqlite.run('DELETE FROM salary_advance_repayments WHERE id = ?', [repayment.id]);
      }

      this.sqlite.run('DELETE FROM salary_payments WHERE id = ?', [id]);
      if (stealth) {
        this.sqlite.run('DELETE FROM payment_slips WHERE salary_payment_id = ?', [id]);
      } else {
        // Keep the slip as a voided record for audit, and re-number the running totals on the month's other slips.
        const voidedAt = new Date().toISOString();
        this.sqlite.run(
          "UPDATE payment_slips SET status = 'void', voided_at = ?, void_reason = ?, updated_at = ? WHERE salary_payment_id = ?",
          [voidedAt, `Salary payment deleted by ${actor.displayName}`, voidedAt, id],
        );
      }
      this.refreshMonthSlipsInsideTx(String(sal.employee_id), String(sal.month_key));
      if (!stealth) {
        this.logActivity(actor.displayName, 'salary_deleted', String(sal.reference_no || sal.month_key), String(sal.employee_name), Number(sal.net_paid_paisa || 0), `Deleted ${sal.month_key} salary payment`);
      }
    });

    this.notify('salaries');
    this.notify('transactions');
    this.notify('fundSources');
    this.notify('advances');
    if (!stealth) this.notify('activity');
    if (hadLoanRollback) this.notify('loans');
  }

   

  private mapLoanRow(r: any, repayments: LoanRepayment[]): EmployeeLoan {
    return {
      id: String(r.id),
      loanNo: String(r.loan_no),
      employeeId: String(r.employee_id),
      employeeName: String(r.employee_name),
      issuedDate: String(r.issued_date),
      principalPaisa: Number(r.principal_paisa || 0),
      remainingPaisa: Number(r.remaining_paisa || 0),
      monthlyInstallmentPaisa: Number(r.monthly_installment_paisa || 0),
      paymentMethod: String(r.payment_method),
      referenceNo: String(r.reference_no || ''),
      department: String(r.department || r.head || ''),
      head: String(r.head),
      fundSourceId: String(r.fund_source_id || ''),
      purpose: String(r.purpose),
      status: r.status === 'settled' ? 'settled' : 'active',
      receiptSha: String(r.receipt_sha || ''),
      receiptName: String(r.receipt_name || ''),
      receiptType: String(r.receipt_type || ''),
      linkedTxId: String(r.linked_tx_id || ''),
      linkedVoucherNo: String(r.linked_voucher_no || ''),
      issuedById: String(r.issued_by_id),
      issuedByName: String(r.resolved_issued_by_name || r.issued_by_name),
      createdAt: String(r.created_at),
      settledAt: String(r.settled_at || ''),
      repayments,
    };
  }

  getEmployeePayrollSummary(employeeId: string, monthKey: string) {
    const emp = this.getEmployeeById(employeeId);
    if (!emp) throw new Error('Employee not found.');
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(monthKey)) throw new Error('Month must look like 2026-12.');
    const payments = this.sqlite.all<any>('SELECT * FROM salary_payments WHERE employee_id = ? AND month_key = ?', [emp.id, monthKey]);
    const sum = (rows: any[], column: string) => rows.reduce((total, row) => total + Number(row[column] || 0), 0);
    const advances = this.sqlite.all<any>('SELECT * FROM employee_advances WHERE employee_id = ? AND month_key = ? ORDER BY issued_date ASC, created_at ASC', [emp.id, monthKey]);
    const advancesPaisa = sum(advances, 'principal_paisa');
    const bonusPaisa = sum(payments, 'bonus_paisa');
    const otherDeductionPaisa = sum(payments, 'other_deduction_paisa');
    const paidPaisa = sum(payments, 'net_paid_paisa');
    const remainingPaisa = emp.monthlySalaryPaisa > 0
      ? Math.max(0, emp.monthlySalaryPaisa + bonusPaisa - otherDeductionPaisa - advancesPaisa - paidPaisa)
      : 0;
    const loans = this.getLoans().filter((loan) => loan.employeeId === emp.id && loan.status === 'active');
    const loanRemainingPaisa = loans.reduce((total, loan) => total + loan.remainingPaisa, 0);
    return {
      employeeId: emp.id,
      employeeName: emp.name,
      monthKey,
      monthlySalaryPaisa: emp.monthlySalaryPaisa,
      bonusPaisa,
      otherDeductionPaisa,
      advancesPaisa,
      advances: advances.map((a) => ({ advanceNo: String(a.advance_no), issuedDate: String(a.issued_date), principalPaisa: Number(a.principal_paisa || 0), remainingPaisa: Number(a.remaining_paisa || 0), purpose: String(a.purpose || '') })),
      paidPaisa,
      paymentCount: payments.length,
      remainingPaisa,
      loans: loans.map((loan) => ({ loanNo: loan.loanNo, issuedDate: loan.issuedDate, principalPaisa: loan.principalPaisa, remainingPaisa: loan.remainingPaisa, monthlyInstallmentPaisa: loan.monthlyInstallmentPaisa })),
      loanRemainingPaisa,
      loanLimitPaisa: emp.loanLimitPaisa,
      loanAvailablePaisa: emp.loanLimitPaisa > 0 ? Math.max(0, emp.loanLimitPaisa - loanRemainingPaisa) : null,
    };
  }

  getLoans(): EmployeeLoan[] {
    const loanRows = this.sqlite.all<any>(
      `SELECT el.*, COALESCE(u.display_name, el.issued_by_name) AS resolved_issued_by_name
       FROM employee_loans el LEFT JOIN users u ON u.id = el.issued_by_id
       ORDER BY el.status ASC, el.issued_date DESC, el.created_at DESC`,
    );
    const repayRows = this.sqlite.all<any>(
      `SELECT lr.*, COALESCE(u.display_name, lr.recorded_by_name) AS resolved_recorded_by_name
       FROM loan_repayments lr LEFT JOIN users u ON u.id = lr.recorded_by_id
       ORDER BY lr.paid_date DESC, lr.created_at DESC`,
    );
    const byLoan = new Map<string, LoanRepayment[]>();
    for (const r of repayRows) {
      const lid = String(r.loan_id);
      const list = byLoan.get(lid) || [];
      list.push({
        id: String(r.id),
        loanId: lid,
        paidDate: String(r.paid_date),
        amountPaisa: Number(r.amount_paisa || 0),
        source: r.source === 'salary_deduction' ? 'salary_deduction' : r.source === 'historical' ? 'historical' : 'cash',
        fundSourceId: String(r.fund_source_id || ''),
        fundSourceName: String(this.getFundSourceById(String(r.fund_source_id || ''))?.name || ''),
        department: String(r.department || ''),
        paymentMethod: String(r.payment_method),
        referenceNo: String(r.reference_no || ''),
        note: String(r.note || ''),
        salaryPaymentId: String(r.salary_payment_id || ''),
        receiptSha: String(r.receipt_sha || ''),
        receiptName: String(r.receipt_name || ''),
        receiptType: String(r.receipt_type || ''),
        linkedTxId: String(r.linked_tx_id || ''),
        linkedVoucherNo: String(r.linked_voucher_no || ''),
        recordedById: String(r.recorded_by_id),
        recordedByName: String(r.resolved_recorded_by_name || r.recorded_by_name),
        createdAt: String(r.created_at),
      });
      byLoan.set(lid, list);
    }
    return loanRows.map((r) => this.mapLoanRow(r, byLoan.get(String(r.id)) || []));
  }

  private nextLoanNo(issuedDate: string): string {
    const year = issuedDate.slice(0, 4);
    const rows = this.sqlite.all<{ loan_no: string }>('SELECT loan_no FROM employee_loans WHERE loan_no LIKE ?', [`LN-${year}-%`]);
    let max = 0;
    for (const r of rows) {
      const m = r.loan_no.match(/-(\d+)$/);
      if (m) max = Math.max(max, Number(m[1]));
    }
    return `LN-${year}-${String(max + 1).padStart(4, '0')}`;
  }

  issueLoan(
    input: {
      employeeId: string;
      issuedDate: string;
      principalPaisa: number;
      monthlyInstallmentPaisa: number;
      paymentMethod: string;
      referenceNo: string;
      department: string;
      head: string;
      fundSourceId: string;
      purpose: string;
      expenseDetails?: ExpenseEntryDetails;
    },
    actor: AppUser,
    receipt?: { sha256: string; name: string; type: string },
  ): { loan: EmployeeLoan } {
    const out = this.transaction(() => {
      if (!Number.isSafeInteger(input.principalPaisa) || input.principalPaisa <= 0 || input.monthlyInstallmentPaisa < 0) {
        throw new Error('Loan amount must be greater than ৳0.00. Negative values are not allowed.');
      }
      const emp = this.getEmployeeById(input.employeeId);
      if (!emp) throw new Error('Employee not found.');
      if (emp.loanLimitPaisa > 0) {
        const activeRemaining = Number(
          this.sqlite.scalar(
            "SELECT COALESCE(SUM(remaining_paisa), 0) FROM employee_loans WHERE employee_id = ? AND status = 'active'",
            [emp.id],
          ) || 0,
        );
        if (activeRemaining + input.principalPaisa > emp.loanLimitPaisa) {
          const availablePaisa = Math.max(0, emp.loanLimitPaisa - activeRemaining);
          throw new Error(
            `${emp.name} has a loan limit of ৳${fromPaisa(emp.loanLimitPaisa)} (active loans: ৳${fromPaisa(activeRemaining)}, available: ৳${fromPaisa(availablePaisa)}). This loan of ৳${fromPaisa(input.principalPaisa)} exceeds the limit.`,
          );
        }
      }
      const loanId = crypto.randomUUID();
      const loanNo = this.nextLoanNo(input.issuedDate);
      const now = new Date().toISOString();
      const ledgerTx = this.insertLedgerTxInsideTx({
        kind: 'expense',
        txDate: input.issuedDate,
        amountPaisa: input.principalPaisa,
        department: input.department,
        head: input.head || input.department,
        subCategory: 'Employee Loan',
        paymentMethod: input.paymentMethod,
        referenceNo: input.referenceNo || loanNo,
        counterparty: emp.name,
        counterpartyPhone: emp.phone,
        purpose: input.purpose,
        notes: '',
        employeeId: emp.id,
        employeeName: emp.name,
        categoryGroup: 'loan_issue',
        expenseDetails: input.expenseDetails,
        fundSourceId: input.fundSourceId,
      }, actor, receipt);

      const stealth = this.isStealth(actor);
      const meta = this.actorMeta(actor);
      this.sqlite.run(
        `INSERT INTO employee_loans (
          id, loan_no, employee_id, employee_name, issued_date, principal_paisa, remaining_paisa,
          monthly_installment_paisa, payment_method, reference_no, department, head, fund_source_id, purpose, status,
          receipt_sha, receipt_name, receipt_type,
          linked_tx_id, linked_voucher_no, issued_by_id, issued_by_name, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          loanId,
          loanNo,
          emp.id,
          emp.name,
          input.issuedDate,
          input.principalPaisa,
          input.principalPaisa,
          input.monthlyInstallmentPaisa,
          input.paymentMethod,
          input.referenceNo || loanNo,
          input.department,
          input.head || input.department,
          input.fundSourceId,
          input.purpose,
          receipt?.sha256 || '',
          receipt?.name || '',
          receipt?.type || '',
          ledgerTx.id,
          ledgerTx.voucherNo,
          meta.id,
          meta.name,
          now,
        ],
      );

      if (!stealth) {
        this.logActivity(actor.displayName, 'loan_issued', loanNo, emp.name, input.principalPaisa, input.purpose);
      }
      const row = this.sqlite.get<any>('SELECT * FROM employee_loans WHERE id = ?', [loanId])!;
      return { loan: this.mapLoanRow(row, []) };
    });

    this.notify('loans');
    this.notify('transactions');
    this.notify('fundSources');
    if (!this.isStealth(actor)) this.notify('activity');
    return out;
  }

  repayLoan(
    loanId: string,
    input: {
      paidDate: string;
      amountPaisa: number;
      paymentMethod: string;
      referenceNo: string;
      department: string;
      head: string;
      fundSourceId: string;
      note: string;
    },
    actor: AppUser,
    receipt?: { sha256: string; name: string; type: string },
  ): { loan: EmployeeLoan; repayment: LoanRepayment } {
    const out = this.transaction(() => {
      if (!Number.isSafeInteger(input.amountPaisa) || input.amountPaisa <= 0) {
        throw new Error('Repayment amount must be greater than ৳0.00. Negative values are not allowed.');
      }
      const row = this.sqlite.get<any>('SELECT * FROM employee_loans WHERE id = ?', [loanId]);
      if (!row) throw new Error('Loan record not found.');
      const rem = Number(row.remaining_paisa || 0);
      if (row.status === 'settled' || rem <= 0) throw new Error('This loan is already settled.');
      if (input.amountPaisa > rem) throw new Error(`Repayment cannot exceed remaining balance (৳${fromPaisa(rem)}).`);
      this.assertPeriodUnlocked(input.paidDate, actor);
      const employee = this.getEmployeeById(String(row.employee_id));
      const now = new Date().toISOString();
      const nextRem = rem - input.amountPaisa;
      const nextStatus = nextRem === 0 ? 'settled' : 'active';
      const repayId = crypto.randomUUID();
      const repaymentRef = input.referenceNo || String(row.loan_no);
      const ledgerTx = this.insertLedgerTxInsideTx({
        kind: 'income',
        txDate: input.paidDate,
        amountPaisa: input.amountPaisa,
        department: input.department,
        head: input.head,
        subCategory: 'Loan Repayment',
        paymentMethod: input.paymentMethod,
        referenceNo: repaymentRef,
        counterparty: String(row.employee_name),
        counterpartyPhone: employee?.phone || '',
        purpose: input.note || `Repayment for ${row.loan_no}`,
        notes: '',
        employeeId: String(row.employee_id),
        employeeName: String(row.employee_name),
        categoryGroup: 'loan_repayment',
        fundSourceId: input.fundSourceId,
      }, actor, receipt);

      this.sqlite.run(
        'UPDATE employee_loans SET remaining_paisa = ?, status = ?, settled_at = ? WHERE id = ?',
        [nextRem, nextStatus, nextRem === 0 ? now : '', loanId],
      );
      const stealth = this.isStealth(actor);
      const meta = this.actorMeta(actor);
      this.sqlite.run(
        `INSERT INTO loan_repayments (
          id, loan_id, paid_date, amount_paisa, source, fund_source_id, department, payment_method, reference_no, note,
          salary_payment_id, receipt_sha, receipt_name, receipt_type,
          linked_tx_id, linked_voucher_no, recorded_by_id, recorded_by_name, created_at
        ) VALUES (?, ?, ?, ?, 'cash', ?, ?, ?, ?, ?, '', ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          repayId, loanId, input.paidDate, input.amountPaisa, input.fundSourceId, input.department, input.paymentMethod,
          repaymentRef, input.note || 'Cash return', receipt?.sha256 || '', receipt?.name || '', receipt?.type || '',
          ledgerTx.id, ledgerTx.voucherNo, meta.id, meta.name, now,
        ],
      );
      if (!stealth) {
        this.logActivity(actor.displayName, 'loan_repaid', String(row.loan_no), String(row.employee_name), input.amountPaisa, input.note || 'Cash return');
      }
      const updated = this.getLoans().find((loan) => loan.id === loanId)!;
      const repayment = updated.repayments.find((item) => item.id === repayId)!;
      return { loan: updated, repayment };
    });

    this.notify('loans');
    this.notify('transactions');
    this.notify('fundSources');
    if (!this.isStealth(actor)) this.notify('activity');
    return out;
  }

  /**
   * Record a repayment that is already represented in a cash-book transaction.
   * This updates the loan register without creating a second ledger income row.
   */
  recordHistoricalLoanRepayment(
    loanId: string,
    input: {
      paidDate: string;
      amountPaisa: number;
      paymentMethod: string;
      referenceNo: string;
      department: string;
      head: string;
      fundSourceId: string;
      note: string;
    },
    actor: AppUser,
  ): { loan: EmployeeLoan; repayment: LoanRepayment } {
    const out = this.transaction(() => {
      if (!Number.isSafeInteger(input.amountPaisa) || input.amountPaisa <= 0) {
        throw new Error('Repayment amount must be greater than ৳0.00. Negative values are not allowed.');
      }
      const row = this.sqlite.get<any>('SELECT * FROM employee_loans WHERE id = ?', [loanId]);
      if (!row) throw new Error('Loan record not found.');
      const remaining = Number(row.remaining_paisa || 0);
      if (row.status === 'settled' || remaining <= 0) throw new Error('This loan is already settled.');
      if (input.amountPaisa > remaining) throw new Error(`Repayment cannot exceed remaining balance (৳${fromPaisa(remaining)}).`);
      this.assertPeriodUnlocked(input.paidDate, actor);
      this.assertFundSource(input.fundSourceId);
      const now = new Date().toISOString();
      const nextRemaining = remaining - input.amountPaisa;
      const nextStatus = nextRemaining === 0 ? 'settled' : 'active';
      const repaymentId = crypto.randomUUID();
      const repaymentRef = input.referenceNo || String(row.loan_no);
      const stealth = this.isStealth(actor);
      const meta = this.actorMeta(actor);

      this.sqlite.run(
        'UPDATE employee_loans SET remaining_paisa = ?, status = ?, settled_at = ? WHERE id = ?',
        [nextRemaining, nextStatus, nextRemaining === 0 ? now : '', loanId],
      );
      this.sqlite.run(
        `INSERT INTO loan_repayments (
          id, loan_id, paid_date, amount_paisa, source, fund_source_id, department, payment_method, reference_no, note,
          salary_payment_id, receipt_sha, receipt_name, receipt_type, linked_tx_id, linked_voucher_no,
          recorded_by_id, recorded_by_name, created_at
        ) VALUES (?, ?, ?, ?, 'historical', ?, ?, ?, ?, ?, '', '', '', '', '', '', ?, ?, ?)`,
        [
          repaymentId, loanId, input.paidDate, input.amountPaisa, input.fundSourceId, input.department,
          input.paymentMethod, repaymentRef, input.note || 'Already represented in cash book',
          meta.id, meta.name, now,
        ],
      );
      if (!stealth) {
        this.logActivity(actor.displayName, 'loan_repaid', String(row.loan_no), String(row.employee_name), input.amountPaisa,
          `Historical repayment already represented in cash book: ${input.note || 'Excel import'}`);
      }
      const updated = this.getLoans().find((loan) => loan.id === loanId)!;
      const repayment = updated.repayments.find((item) => item.id === repaymentId)!;
      return { loan: updated, repayment };
    });

    this.notify('loans');
    if (!this.isStealth(actor)) this.notify('activity');
    return out;
  }

  deleteLoan(loanId: string, actor: AppUser): void {
    const stealth = this.isStealth(actor);
    this.transaction(() => {
      const row = this.sqlite.get<any>('SELECT * FROM employee_loans WHERE id = ?', [loanId]);
      if (!row) throw new Error('Loan record not found.');
      const repaymentRows = this.sqlite.all<any>('SELECT * FROM loan_repayments WHERE loan_id = ?', [loanId]);
      const txIds = [String(row.linked_tx_id || ''), ...repaymentRows.map((repayment) => String(repayment.linked_tx_id || ''))].filter(Boolean);
      for (const txId of txIds) this.voidLinkedTransactionInsideTx(txId, `Loan ${row.loan_no} deleted`, actor);
      this.sqlite.run('DELETE FROM loan_repayments WHERE loan_id = ?', [loanId]);
      this.sqlite.run('DELETE FROM employee_loans WHERE id = ?', [loanId]);
      if (!stealth) {
        this.logActivity(actor.displayName, 'loan_deleted', String(row.loan_no), String(row.employee_name), Number(row.principal_paisa || 0), `Deleted loan ${row.loan_no}`);
      }
    });
    this.notify('loans');
    this.notify('transactions');
    this.notify('fundSources');
    if (!stealth) this.notify('activity');
  }

  deleteLoanRepayment(loanId: string, repaymentId: string, actor: AppUser): EmployeeLoan {
    const stealth = this.isStealth(actor);
    const updated = this.transaction(() => {
      const loan = this.sqlite.get<any>('SELECT * FROM employee_loans WHERE id = ?', [loanId]);
      if (!loan) throw new Error('Loan record not found.');
      const rp = this.sqlite.get<any>('SELECT * FROM loan_repayments WHERE id = ? AND loan_id = ?', [repaymentId, loanId]);
      if (!rp) throw new Error('Loan repayment record not found.');
      if (rp.source === 'salary_deduction') throw new Error('This repayment is part of payroll. Delete the related salary payment to reverse it.');
      const linkedTxId = String(rp.linked_tx_id || '');
      if (linkedTxId) this.voidLinkedTransactionInsideTx(linkedTxId, `Loan repayment on ${loan.loan_no} deleted`, actor);

      this.sqlite.run('DELETE FROM loan_repayments WHERE id = ?', [repaymentId]);
      const nextRem = Math.min(
        Number(loan.principal_paisa || 0),
        Number(loan.remaining_paisa || 0) + Number(rp.amount_paisa || 0),
      );
      const nextStatus = nextRem > 0 ? 'active' : 'settled';
      this.sqlite.run(
        'UPDATE employee_loans SET remaining_paisa = ?, status = ?, settled_at = ? WHERE id = ?',
        [nextRem, nextStatus, nextRem > 0 ? '' : String(loan.settled_at || ''), loanId],
      );
      if (!stealth) {
        this.logActivity(
          actor.displayName,
          'loan_repayment_deleted',
          String(loan.loan_no),
          String(loan.employee_name),
          Number(rp.amount_paisa || 0),
          `Deleted repayment on ${loan.loan_no}`,
        );
      }
      return this.getLoans().find((l) => l.id === loanId)!;
    });
    this.notify('loans');
    this.notify('transactions');
    this.notify('fundSources');
    if (!stealth) this.notify('activity');
    return updated;
  }

  private mapRentItemRow(r: any): RentItem {
    return {
      id: String(r.id),
      sl: Number(r.sl || 0),
      name: String(r.name),
      category: r.category === 'urgent' ? 'urgent' : 'regular',
      monthlyAmountPaisa: Number(r.monthly_amount_paisa || 0),
      urgentAmountPaisa: Number(r.urgent_amount_paisa || 0),
      department: String(r.department || ''),
      notes: String(r.notes || ''),
      active: Boolean(r.active),
      sortOrder: Number(r.sort_order || 0),
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    };
  }

  getRentItems(): RentItem[] {
    return this.sqlite
      .all<any>('SELECT * FROM rent_items ORDER BY active DESC, sort_order ASC, sl ASC, name ASC')
      .map((r) => this.mapRentItemRow(r));
  }

  createRentItem(
    input: {
      name?: string;
      category?: 'regular' | 'urgent';
      monthlyAmountPaisa?: number;
      urgentAmountPaisa?: number;
      department?: string;
      notes?: string;
      sl?: number;
    },
    actor: AppUser,
  ): RentItem {
    const created = this.transaction(() => {
      if ((input.monthlyAmountPaisa ?? 0) < 0 || (input.urgentAmountPaisa ?? 0) < 0 || (input.sl ?? 0) < 0) {
        throw new Error('Negative amounts are not allowed.');
      }
      const name = String(input.name || '').trim();
      if (!name) throw new Error('Rent item name is required.');
      const dup = this.sqlite.get<{ id: string }>('SELECT id FROM rent_items WHERE LOWER(name) = LOWER(?)', [name]);
      if (dup) throw new Error(`Rent item "${name}" already exists.`);
      const maxOrder = Number(this.sqlite.scalar('SELECT COALESCE(MAX(sort_order), 0) FROM rent_items') || 0);
      const maxSl = Number(this.sqlite.scalar('SELECT COALESCE(MAX(sl), 0) FROM rent_items') || 0);
      const id = crypto.randomUUID();
      const now = new Date().toISOString();
      const cat = input.category === 'urgent' || ((input.urgentAmountPaisa ?? 0) > 0 && (input.monthlyAmountPaisa ?? 0) === 0) ? 'urgent' : 'regular';
      this.sqlite.run(
        `INSERT INTO rent_items (
          id, sl, name, category, monthly_amount_paisa, urgent_amount_paisa, department, notes, active, sort_order, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`,
        [
          id,
          input.sl && input.sl > 0 ? input.sl : maxSl + 1,
          name,
          cat,
          input.monthlyAmountPaisa ?? 0,
          input.urgentAmountPaisa ?? 0,
          input.department || '',
          input.notes || '',
          maxOrder + 1,
          now,
          now,
        ],
      );
      if (!this.isStealth(actor)) {
        this.logActivity(actor.displayName, 'rent_item_added', '', name, (input.monthlyAmountPaisa ?? 0) + (input.urgentAmountPaisa ?? 0), `Added rent obligation ${name}`);
      }
      return this.mapRentItemRow(this.sqlite.get<any>('SELECT * FROM rent_items WHERE id = ?', [id])!);
    });
    this.notify('rent');
    this.notify('departments');
    return created;
  }

  updateRentItem(
    id: string,
    patch: {
      name?: string;
      category?: 'regular' | 'urgent';
      monthlyAmountPaisa?: number;
      urgentAmountPaisa?: number;
      department?: string;
      notes?: string;
      sl?: number;
      active?: boolean;
    },
    actor: AppUser,
  ): RentItem {
    const updated = this.transaction(() => {
      const prev = this.sqlite.get<any>('SELECT * FROM rent_items WHERE id = ?', [id]);
      if (!prev) throw new Error('Rent item not found.');
      const nextName = patch.name !== undefined ? String(patch.name).trim() : String(prev.name);
      if (!nextName || nextName.length < 2) throw new Error('Rent item name must be at least 2 characters.');
      const dup = this.sqlite.get<{ id: string }>('SELECT id FROM rent_items WHERE LOWER(name) = LOWER(?) AND id != ?', [nextName, id]);
      if (dup) throw new Error(`Rent item "${nextName}" already exists.`);
      const nextCat = patch.category ?? (prev.category === 'urgent' ? 'urgent' : 'regular');
      const nextMonthly = patch.monthlyAmountPaisa ?? Number(prev.monthly_amount_paisa || 0);
      const nextUrgent = patch.urgentAmountPaisa ?? Number(prev.urgent_amount_paisa || 0);
      const nextDept = patch.department ?? String(prev.department || '');
      const nextNotes = patch.notes ?? String(prev.notes || '');
      const nextSl = patch.sl ?? Number(prev.sl || 0);
      if (nextMonthly < 0 || nextUrgent < 0 || nextSl < 0) {
        throw new Error('Negative amounts are not allowed.');
      }
      const nextActive = patch.active === undefined ? Boolean(prev.active) : Boolean(patch.active);
      const now = new Date().toISOString();
      this.sqlite.run(
        `UPDATE rent_items SET
          sl = ?, name = ?, category = ?, monthly_amount_paisa = ?, urgent_amount_paisa = ?,
          department = ?, notes = ?, active = ?, updated_at = ?
         WHERE id = ?`,
        [nextSl, nextName, nextCat, nextMonthly, nextUrgent, nextDept, nextNotes, nextActive ? 1 : 0, now, id],
      );
      if (nextName !== prev.name) {
        this.sqlite.run('UPDATE rent_payments SET rent_item_name = ? WHERE rent_item_id = ?', [nextName, id]);
      }
      if (!this.isStealth(actor)) {
        this.logActivity(actor.displayName, 'rent_item_updated', '', nextName, nextMonthly + nextUrgent, `Updated rent obligation ${nextName}`);
      }
      return this.mapRentItemRow(this.sqlite.get<any>('SELECT * FROM rent_items WHERE id = ?', [id])!);
    });
    this.notify('rent');
    return updated;
  }

  deleteRentItem(id: string, actor: AppUser): void {
    this.transaction(() => {
      const prev = this.sqlite.get<any>('SELECT * FROM rent_items WHERE id = ?', [id]);
      if (!prev) throw new Error('Rent item not found.');
      const payCount = Number(this.sqlite.scalar('SELECT COUNT(*) FROM rent_payments WHERE rent_item_id = ?', [id]) || 0);
      if (payCount > 0) {
        this.sqlite.run('UPDATE rent_items SET active = 0, updated_at = ? WHERE id = ?', [new Date().toISOString(), id]);
        if (!this.isStealth(actor)) {
          this.logActivity(actor.displayName, 'rent_item_archived', '', String(prev.name), 0, 'Archived rent obligation with payment history');
        }
      } else {
        this.sqlite.run('DELETE FROM rent_items WHERE id = ?', [id]);
        if (!this.isStealth(actor)) {
          this.logActivity(actor.displayName, 'rent_item_deleted', '', String(prev.name), 0, 'Deleted rent obligation');
        }
      }
    });
    this.notify('rent');
  }

  getRentPayments(monthKey?: string): RentPayment[] {
    const sql = monthKey && /^\d{4}-\d{2}$/.test(monthKey)
      ? `SELECT rp.*, fs.name AS fund_source_name, COALESCE(u.display_name, rp.paid_by_name) AS resolved_paid_by_name
         FROM rent_payments rp
         LEFT JOIN fund_sources fs ON fs.id = rp.fund_source_id
         LEFT JOIN users u ON u.id = rp.paid_by_id
         WHERE rp.month_key = ?
         ORDER BY rp.paid_date DESC, rp.created_at DESC`
      : `SELECT rp.*, fs.name AS fund_source_name, COALESCE(u.display_name, rp.paid_by_name) AS resolved_paid_by_name
         FROM rent_payments rp
         LEFT JOIN fund_sources fs ON fs.id = rp.fund_source_id
         LEFT JOIN users u ON u.id = rp.paid_by_id
         ORDER BY rp.month_key DESC, rp.paid_date DESC, rp.created_at DESC`;
    const rows = monthKey && /^\d{4}-\d{2}$/.test(monthKey) ? this.sqlite.all<any>(sql, [monthKey]) : this.sqlite.all<any>(sql);
    return rows.map((r) => ({
      id: String(r.id),
      rentItemId: String(r.rent_item_id),
      rentItemName: String(r.rent_item_name),
      monthKey: String(r.month_key),
      paidDate: String(r.paid_date),
      amountPaisa: Number(r.amount_paisa || 0),
      department: String(r.department || ''),
      fundSourceId: String(r.fund_source_id || ''),
      fundSourceName: String(r.fund_source_name || ''),
      paymentMethod: String(r.payment_method),
      referenceNo: String(r.reference_no || ''),
      notes: String(r.notes || ''),
      receiptSha: String(r.receipt_sha || ''),
      receiptName: String(r.receipt_name || ''),
      receiptType: String(r.receipt_type || ''),
      linkedTxId: String(r.linked_tx_id || ''),
      linkedVoucherNo: String(r.linked_voucher_no || ''),
      paidById: String(r.paid_by_id),
      paidByName: String(r.resolved_paid_by_name || r.paid_by_name),
      createdAt: String(r.created_at),
    }));
  }

  payRentItem(
    input: {
      rentItemId: string;
      monthKey: string;
      paidDate: string;
      amountPaisa: number;
      department: string;
      fundSourceId: string;
      paymentMethod: string;
      referenceNo: string;
      notes: string;
      expenseDetails?: ExpenseEntryDetails;
    },
    actor: AppUser,
    receipt?: { sha256: string; name: string; type: string },
  ): RentPayment {
    const out = this.transaction(() => {
      if (!Number.isSafeInteger(input.amountPaisa) || input.amountPaisa <= 0) {
        throw new Error('Rent payment amount must be greater than ৳0.00. Negative values are not allowed.');
      }
      const item = this.sqlite.get<any>('SELECT * FROM rent_items WHERE id = ?', [input.rentItemId]);
      if (!item) throw new Error('Rent obligation item not found.');
      const now = new Date().toISOString();
      const rpId = crypto.randomUUID();
      const ref = input.referenceNo || `RENT-${input.monthKey}-${String(item.sl || 1).padStart(2, '0')}`;
      const ledgerTx = this.insertLedgerTxInsideTx({
        kind: 'expense',
        txDate: input.paidDate,
        amountPaisa: input.amountPaisa,
        department: input.department,
        head: input.department,
        subCategory: 'Office Rent & Utility',
        paymentMethod: input.paymentMethod,
        referenceNo: ref,
        counterparty: String(item.name),
        counterpartyPhone: '',
        purpose: `${input.monthKey} rent/bill payment — ${item.name}`,
        notes: input.notes,
        categoryGroup: 'rent',
        expenseDetails: input.expenseDetails || { expenseType: 'Rent', rentType: 'regular' },
        fundSourceId: input.fundSourceId,
      }, actor, receipt);

      const stealth = this.isStealth(actor);
      const meta = this.actorMeta(actor);
      this.sqlite.run(
        `INSERT INTO rent_payments (
          id, rent_item_id, rent_item_name, month_key, paid_date, amount_paisa, department, fund_source_id,
          payment_method, reference_no, notes, receipt_sha, receipt_name, receipt_type,
          linked_tx_id, linked_voucher_no, paid_by_id, paid_by_name, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          rpId,
          item.id,
          item.name,
          input.monthKey,
          input.paidDate,
          input.amountPaisa,
          input.department,
          input.fundSourceId,
          input.paymentMethod,
          ref,
          input.notes,
          receipt?.sha256 || '',
          receipt?.name || '',
          receipt?.type || '',
          ledgerTx.id,
          ledgerTx.voucherNo,
          meta.id,
          meta.name,
          now,
        ],
      );
      if (!stealth) {
        this.logActivity(actor.displayName, 'rent_paid', ledgerTx.voucherNo, String(item.name), input.amountPaisa, `${input.monthKey} rent paid`);
      }
      return this.getRentPayments().find((x) => x.id === rpId)!;
    });
    this.notify('rent');
    this.notify('transactions');
    this.notify('fundSources');
    if (!this.isStealth(actor)) this.notify('activity');
    return out;
  }

  deleteRentPayment(id: string, actor: AppUser): void {
    const stealth = this.isStealth(actor);
    this.transaction(() => {
      const rp = this.sqlite.get<any>('SELECT * FROM rent_payments WHERE id = ?', [id]);
      if (!rp) throw new Error('Rent payment record not found.');
      this.assertPeriodUnlocked(String(rp.paid_date), actor);
      const linkedTxId = String(rp.linked_tx_id || '');
      if (linkedTxId) {
        this.voidLinkedTransactionInsideTx(linkedTxId, `Rent payment for ${rp.rent_item_name} (${rp.month_key}) deleted`, actor);
      }
      this.sqlite.run('DELETE FROM rent_payments WHERE id = ?', [id]);
      if (!stealth) {
        this.logActivity(actor.displayName, 'rent_payment_deleted', String(rp.linked_voucher_no || rp.month_key), String(rp.rent_item_name), Number(rp.amount_paisa || 0), `Deleted ${rp.month_key} rent payment`);
      }
    });
    this.notify('rent');
    this.notify('transactions');
    this.notify('fundSources');
    if (!stealth) this.notify('activity');
  }

  getAuditChain(limit = 400): AuditChainEntry[] {
    const rows = this.sqlite.all<any>(
      `SELECT la.*, COALESCE(u.display_name, la.actor_name) AS resolved_actor_name
       FROM ledger_audit la LEFT JOIN users u ON u.id = la.actor_id
       ORDER BY la.seq DESC LIMIT ?`,
      [limit],
    );
    return rows.map((r) => ({
      seq: Number(r.seq),
      at: String(r.at),
      actorId: String(r.actor_id),
      actorName: String(r.resolved_actor_name || r.actor_name),
      actorRole: String(r.actor_role),
      eventType: String(r.event_type),
      entryId: String(r.entry_id),
      voucherNo: String(r.voucher_no || ''),
      reason: String(r.reason),
      diff: (() => { try { return JSON.parse(r.diff_json || '[]'); } catch { return []; } })(),
      amountDeltaPaisa: Number(r.amount_delta_paisa || 0),
      prevHash: String(r.prev_hash),
      entryHash: String(r.entry_hash),
    }));
  }

  verifyAuditChain(): ChainVerificationResult {
    const brokenLinks: ChainVerificationResult['brokenLinks'] = [];
    const stateMismatches: ChainVerificationResult['stateMismatches'] = [];
    let expectedPrev = 'GENESIS_PACE_IT_LEDGER';
    let totalEntries = 0;

    // Keep the latest audited snapshot per transaction in a temporary SQLite table,
    // not a large JavaScript Map. This bounds Node heap growth on very large ledgers.
    // The separate connection reads one WAL snapshot and only writes to its TEMP DB,
    // so integrity verification does not take a write lock on the live ledger.
    const reader = new DatabaseSync(SQLITE_FILE);
    try {
      reader.exec('PRAGMA busy_timeout = 10000');
      reader.exec('PRAGMA cache_size = -4096');
      reader.exec('PRAGMA temp_store = FILE');
      reader.exec(`CREATE TEMP TABLE audit_latest_tx_snapshot (
        entry_id TEXT PRIMARY KEY,
        voucher_no TEXT NOT NULL DEFAULT '',
        after_snapshot_json TEXT NOT NULL
      ) WITHOUT ROWID`);
      reader.exec('BEGIN');

      const latestSnapshot = reader.prepare(`
        INSERT INTO temp.audit_latest_tx_snapshot (entry_id, voucher_no, after_snapshot_json)
        VALUES (?, ?, ?)
        ON CONFLICT(entry_id) DO UPDATE SET
          voucher_no = excluded.voucher_no,
          after_snapshot_json = excluded.after_snapshot_json
      `);
      const transactionEvents = new Set(['tx_created', 'tx_edited', 'tx_voided', 'tx_restored', 'tx_verified', 'tx_flagged']);

      // Stream the immutable append-only chain in sequence order and recompute every hash.
      for (const r of reader.prepare('SELECT * FROM ledger_audit ORDER BY seq ASC').iterate() as Iterable<any>) {
        totalEntries += 1;
        if (String(r.prev_hash) !== expectedPrev) {
          brokenLinks.push({ seq: Number(r.seq), voucherNo: String(r.voucher_no || ''), issue: 'Previous hash link mismatch' });
        }
        const recomputed = computeAuditHash({
          seq: Number(r.seq),
          at: String(r.at),
          actorId: String(r.actor_id),
          eventType: String(r.event_type),
          entryId: String(r.entry_id),
          voucherNo: String(r.voucher_no || ''),
          reason: String(r.reason),
          diffJson: String(r.diff_json || '[]'),
          amountDeltaPaisa: Number(r.amount_delta_paisa || 0),
          afterSnapshotJson: String(r.after_snapshot_json || '{}'),
          prevHash: String(r.prev_hash),
        });
        if (recomputed !== String(r.entry_hash)) {
          brokenLinks.push({ seq: Number(r.seq), voucherNo: String(r.voucher_no || ''), issue: 'Entry hash mismatch (record altered directly in DB)' });
        }
        expectedPrev = String(r.entry_hash);

        if (transactionEvents.has(String(r.event_type))) {
          latestSnapshot.run(String(r.entry_id), String(r.voucher_no || ''), String(r.after_snapshot_json || '{}'));
        }
      }

      // Compare live transaction state to the latest audited snapshot using a join.
      // Only the current row and its JSON snapshot are resident in JavaScript at once.
      const transactionRows = reader.prepare(
        `SELECT t.*, fs.name AS fund_source_name,
          COALESCE(u.display_name, t.created_by_name) AS resolved_created_by_name,
          a.after_snapshot_json AS audit_expected_snapshot
         FROM transactions t
         LEFT JOIN fund_sources fs ON fs.id = t.fund_source_id
         LEFT JOIN users u ON u.id = t.created_by_id
         LEFT JOIN temp.audit_latest_tx_snapshot a ON a.entry_id = t.id`,
      );
      for (const row of transactionRows.iterate() as Iterable<any>) {
        const tx = this.mapTxRow(row);
        const expectedSnap = row.audit_expected_snapshot;
        if (expectedSnap === null || expectedSnap === undefined) {
          if (tx.createdById === '' && tx.createdByName === '') continue;
          stateMismatches.push({ txId: tx.id, voucherNo: tx.voucherNo, issue: 'Transaction exists without an audit chain entry' });
          continue;
        }
        const actualSnap = txSnapshotForAudit(tx);
        if (actualSnap !== String(expectedSnap)) {
          stateMismatches.push({ txId: tx.id, voucherNo: tx.voucherNo, issue: 'Transaction values differ from the latest audited snapshot' });
        }
      }

      // Any latest transaction snapshot without a corresponding row is a hard delete.
      const deletedRows = reader.prepare(
        `SELECT a.entry_id, a.voucher_no FROM temp.audit_latest_tx_snapshot a
         LEFT JOIN transactions t ON t.id = a.entry_id WHERE t.id IS NULL`,
      );
      for (const row of deletedRows.iterate() as Iterable<any>) {
        const txId = String(row.entry_id);
        stateMismatches.push({ txId, voucherNo: String(row.voucher_no || txId.slice(0, 8)), issue: 'Transaction was hard-deleted outside the application' });
      }

      reader.exec('COMMIT');
    } finally {
      try { reader.exec('ROLLBACK'); } catch { }
      reader.close();
    }

    return {
      ok: brokenLinks.length === 0 && stateMismatches.length === 0,
      totalEntries,
      checkedAt: new Date().toISOString(),
      brokenLinks,
      stateMismatches,
    };
  }

  getActivity(limit = 120): ActivityEvent[] {
    return this.sqlite
      .all<any>('SELECT * FROM activity ORDER BY at DESC LIMIT ?', [limit])
      .map((r) => ({
        id: String(r.id),
        at: String(r.at),
        by: String(r.by_user),
        action: String(r.action),
        voucherNo: String(r.voucher_no || ''),
        head: String(r.head || ''),
        amountPaisa: Number(r.amount_paisa || 0),
        detail: String(r.detail || ''),
      }));
  }

   

  storeReceipt(base64Data: string, name: string): { sha256: string; name: string; type: string } {
    const clean = String(base64Data || '').trim().replace(/^data:[^;]+;base64,/, '');
    if (!clean || clean.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(clean)) {
      throw new Error('Invalid receipt file encoding.');
    }
    const bytes = Buffer.from(clean, 'base64');
    if (bytes.length === 0 || bytes.length > 10 * 1024 * 1024) {
      throw new Error('Receipt file must be under 10 MB.');
    }
    let mime: string | null = null;
    if (bytes.subarray(0, 1024).includes('%PDF-', 0, 'latin1')) mime = 'application/pdf';
    else if (bytes.length >= 8 && bytes[0] === 0x89 && bytes.toString('latin1', 1, 4) === 'PNG') mime = 'image/png';
    else if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) mime = 'image/jpeg';
    else if (bytes.length >= 12 && bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WEBP') mime = 'image/webp';
    if (!mime) throw new Error('File must be a JPG, PNG, WebP, or PDF file.');

    const sha256 = crypto.createHash('sha256').update(bytes).digest('hex');
    const safeName = String(name || 'receipt').replace(/[^\w.\-() ]+/g, '_').slice(0, 120) || 'receipt';
    const existing = this.sqlite.get<{ sha: string }>('SELECT sha FROM receipt_files WHERE sha = ?', [sha256]);
    if (!existing) {
      this.sqlite.run(
        'INSERT INTO receipt_files (sha, name, mime_type, size, data, created_at) VALUES (?, ?, ?, ?, ?, ?)',
        [sha256, safeName, mime, bytes.length, bytes, new Date().toISOString()],
      );
    }
    return { sha256, name: safeName, type: mime };
  }

  readReceipt(sha: string): { bytes: Buffer; mimeType: string } | null {
    if (!isSha(sha)) return null;
    const row = this.sqlite.get<{ data: Uint8Array; mime_type: string }>(
      'SELECT data, mime_type FROM receipt_files WHERE sha = ?',
      [sha],
    );
    if (!row || !row.data) return null;
    return { bytes: Buffer.from(row.data), mimeType: String(row.mime_type || 'application/octet-stream') };
  }

  async *streamFullBackupJson(batchSize = 200): AsyncGenerator<string> {
    const tableNames = [
      'departments', 'ledger_heads', 'fund_sources', 'employees', 'employee_documents', 'transactions',
      'salary_payments', 'payment_slips', 'employee_advances', 'salary_advance_repayments', 'employee_loans',
      'loan_repayments', 'rent_items', 'rent_payments', 'expense_areas', 'expense_resellers', 'ict_people', 'purchase_companies', 'inventory_products', 'product_purchase_items', 'inventory_stock_movements', 'period_locks', 'ledger_audit',
      'receipt_files', 'activity', 'settings',
    ];
    const safeBatchSize = Math.max(25, Math.min(1000, Math.trunc(batchSize) || 200));
    // Use a separate read connection. A read transaction on the application's single
    // synchronous connection would prevent its own request handlers from beginning writes.
    const reader = new DatabaseSync(SQLITE_FILE);
    reader.exec('PRAGMA busy_timeout = 5000');
    reader.exec('PRAGMA cache_size = -4096');
    reader.exec('PRAGMA query_only = ON');
    reader.exec('BEGIN');
    try {
      const counts: Record<string, number> = {};
      for (const table of tableNames) {
        counts[table] = Number((reader.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n || 0);
      }
      const headerJson = JSON.stringify({
        format: FULL_BACKUP_FORMAT,
        version: 3,
        appName: 'Pace IT Ledger',
        exportedAt: new Date().toISOString(),
        counts,
      });
      yield `${headerJson.slice(0, -1)},"tables":{`;

      for (let tableIndex = 0; tableIndex < tableNames.length; tableIndex += 1) {
        const table = tableNames[tableIndex];
        const columns = (reader.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).map((col) => col.name);
        if (tableIndex > 0) yield ',';
        yield `${JSON.stringify(table)}:{"columns":${JSON.stringify(columns)},"rows":[`;
        let firstRow = true;
        let batch: string[] = [];
        let emitted = 0;
        const statement = reader.prepare(`SELECT * FROM ${table}`);
        for (const row of statement.iterate() as Iterable<Record<string, unknown>>) {
          const values = columns.map((column) => {
            const value = row[column];
            return value instanceof Uint8Array ? Buffer.from(value).toString('base64') : value;
          });
          batch.push(`${firstRow ? '' : ','}${JSON.stringify(values)}`);
          firstRow = false;
          emitted += 1;
          if (batch.length >= safeBatchSize) {
            yield batch.join('');
            batch = [];
            // Yield to the event loop to keep request handling responsive; Readable.from
            // also applies backpressure when the client downloads slowly.
            await new Promise<void>((resolve) => setImmediate(resolve));
          }
        }
        if (batch.length) yield batch.join('');
        yield ']}';
        if (emitted !== counts[table]) throw new Error(`Backup snapshot changed while reading table ${table}.`);
      }
      yield '}}';
      reader.exec('COMMIT');
    } finally {
      try { reader.exec('ROLLBACK'); } catch { }
      reader.close();
    }
  }

  exportFullBackup() {
    const tableNames = [
      'departments',
      'ledger_heads',
      'fund_sources',
      'employees',
      'employee_documents',
      'transactions',
      'salary_payments',
      'payment_slips',
      'employee_advances',
      'salary_advance_repayments',
      'employee_loans',
      'loan_repayments',
      'rent_items',
      'rent_payments',
      'expense_areas',
      'expense_resellers',
      'ict_people',
      'purchase_companies',
      'inventory_products',
      'product_purchase_items',
      'inventory_stock_movements',
      'period_locks',
      'ledger_audit',
      'receipt_files',
      'activity',
      'settings',
    ];
    const tables: Record<string, { columns: string[]; rows: unknown[][] }> = {};
    const counts: Record<string, number> = {};
    for (const t of tableNames) {
      const cols = this.sqlite.all<{ name: string }>(`PRAGMA table_info(${t})`).map((c) => c.name);
      const data = this.sqlite.all<Record<string, unknown>>(`SELECT * FROM ${t}`);
      tables[t] = {
        columns: cols,
        rows: data.map((row) =>
          cols.map((c) => {
            const v = row[c];
            if (v instanceof Uint8Array) return Buffer.from(v).toString('base64');
            return v;
          }),
        ),
      };
      counts[t] = data.length;
    }
    return {
      format: FULL_BACKUP_FORMAT,
      version: 3,
      appName: 'Pace IT Ledger',
      exportedAt: new Date().toISOString(),
      counts,
      tables,
    };
  }

  restoreSqliteSnapshot(snapshotPath: string, actor: AppUser): { transactionCount: number; previousDatabasePath: string } {
    if (!fs.existsSync(snapshotPath)) throw new Error('Uploaded SQLite backup file was not found.');
    const candidate = new DatabaseSync(snapshotPath);
    const previousConnection = this.sqlite;
    let snapshotInfo = { transactionCount: 0, auditCount: 0 };
    try {
      candidate.exec('PRAGMA busy_timeout = 10000');
      candidate.exec('PRAGMA foreign_keys = OFF');
      this.sqlite = new NativeDb(candidate);
      const requiredTables = ['transactions', 'ledger_audit', 'users', 'schema_migrations'];
      for (const table of requiredTables) {
        const exists = candidate.prepare("SELECT 1 AS ok FROM sqlite_master WHERE type = 'table' AND name = ?").get(table);
        if (!exists) throw new Error(`SQLite backup is missing required table: ${table}.`);
      }
      this.createSchema();
      this.repairFundSourceLinks();
      const check = candidate.prepare('PRAGMA quick_check').get() as any;
      if (check?.quick_check !== 'ok') throw new Error(`SQLite backup integrity check failed: ${String(check?.quick_check || 'unknown')}.`);
      const chain = this.verifyAuditChain();
      if (!chain.ok) throw new Error('SQLite backup audit-chain verification failed. The current database was not replaced.');
      snapshotInfo = {
        transactionCount: Number(candidate.prepare('SELECT COUNT(*) AS n FROM transactions').get()?.n || 0),
        auditCount: Number(candidate.prepare('SELECT COUNT(*) AS n FROM ledger_audit').get()?.n || 0),
      };
    } finally {
      this.sqlite = previousConnection;
      try { candidate.close(); } catch { }
    }

    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    let previousDatabasePath = `${SQLITE_FILE}.pre-restore-${stamp}`;
    if (fs.existsSync(previousDatabasePath)) previousDatabasePath += `-${crypto.randomBytes(3).toString('hex')}`;
    const failedDatabasePath = `${SQLITE_FILE}.rejected-${stamp}`;
    let oldMoved = false;
    let newMoved = false;

    try {
      this.sqlite.raw.exec('PRAGMA wal_checkpoint(TRUNCATE)');
      this.sqlite.raw.close();
      for (const sidecar of [`${SQLITE_FILE}-wal`, `${SQLITE_FILE}-shm`]) {
        try { fs.rmSync(sidecar, { force: true }); } catch { }
      }
      fs.renameSync(SQLITE_FILE, previousDatabasePath);
      oldMoved = true;
      fs.renameSync(snapshotPath, SQLITE_FILE);
      newMoved = true;
      this.openDatabaseConnection();
      this.createSchema();
      this.repairFundSourceLinks();
      const finalCheck = this.sqlite.raw.prepare('PRAGMA quick_check').get() as any;
      if (finalCheck?.quick_check !== 'ok') throw new Error(`Restored database integrity check failed: ${String(finalCheck?.quick_check || 'unknown')}.`);
      const finalChain = this.verifyAuditChain();
      if (!finalChain.ok) throw new Error('Restored database audit-chain verification failed. Previous database was retained.');
      try {
        this.sqlite.run("INSERT INTO transactions_fts(transactions_fts, rank) VALUES ('integrity-check', 1)");
      } catch (error) {
        // FTS5 is not present in very old snapshots until the schema migrations run.
        if (!/no such table/i.test(String((error as any)?.message || ''))) throw error;
      }
      if (!this.isStealth(actor)) {
        this.logSecurity('restore', { username: actor.username, detail: 'Restored SQLite database snapshot' });
        this.logActivity(actor.displayName, 'sqlite_backup_restored', '', '', 0,
          `Restored ${snapshotInfo.transactionCount.toLocaleString('en-US')} transactions and ${snapshotInfo.auditCount.toLocaleString('en-US')} audit entries`);
      }
    } catch (error) {
      try { this.sqlite.raw.close(); } catch { }
      if (newMoved && fs.existsSync(SQLITE_FILE)) {
        try { fs.renameSync(SQLITE_FILE, failedDatabasePath); } catch { }
      }
      if (oldMoved && fs.existsSync(previousDatabasePath)) {
        for (const sidecar of [`${SQLITE_FILE}-wal`, `${SQLITE_FILE}-shm`]) {
          try { fs.rmSync(sidecar, { force: true }); } catch { }
        }
        try { fs.renameSync(previousDatabasePath, SQLITE_FILE); } catch { }
      }
      try { this.openDatabaseConnection(); this.createSchema(); } catch (reopenError) {
        console.error('[Pace IT Ledger] Could not reopen the previous database after restore failure:', reopenError);
      }
      throw error;
    }

    this.notify('transactions');
    this.notify('locks');
    this.notify('heads');
    this.notify('departments');
    this.notify('employees');
    this.notify('salaries');
    this.notify('loans');
    this.notify('rent');
    this.notify('fundSources');
    this.notify('advances');
    this.notify('activity');
    this.notify('users');
    return { transactionCount: snapshotInfo.transactionCount, previousDatabasePath };
  }

  restoreFullBackup(raw: any, actor: AppUser) {
    validateFullBackupShape(raw);
    this.transaction(() => {
      const tableNames = [
        'departments',
        'ledger_heads',
        'fund_sources',
        'employees',
        'employee_documents',
        'transactions',
        'salary_payments',
        'payment_slips',
        'employee_advances',
        'salary_advance_repayments',
        'employee_loans',
        'loan_repayments',
        'rent_items',
        'rent_payments',
        'product_purchase_items',
        'inventory_stock_movements',
        'expense_resellers',
        'ict_people',
      'ict_people',
        'expense_areas',
        'purchase_companies',
        'inventory_products',
        'period_locks',
        'ledger_audit',
        'receipt_files',
        'activity',
        'settings',
      ];
      for (const t of tableNames) {
        this.sqlite.run(`DELETE FROM ${t}`);
        if (!raw.tables[t]) continue;
        const { columns: allColumns, rows: allRows } = raw.tables[t];
        const validCols = new Set(this.sqlite.all<{ name: string }>(`PRAGMA table_info(${t})`).map((c) => c.name));
        const dropped = new Set<string>(t === 'transactions' ? ['fund_request_id'] : []);
        const keepIdx: number[] = [];
        allColumns.forEach((c: string, idx: number) => {
          if (dropped.has(c)) return;
          if (!validCols.has(c)) throw new Error(`Unexpected column "${c}" in table "${t}".`);
          keepIdx.push(idx);
        });
        const columns: string[] = keepIdx.map((idx) => allColumns[idx]);
        const rows: unknown[][] = allRows.map((r: unknown[]) => keepIdx.map((idx) => r[idx]));
        const blobColIdx = t === 'receipt_files' ? columns.indexOf('data') : -1;
        if (rows.length > 0) {
          const placeholders = columns.map(() => '?').join(', ');
          const sql = `INSERT INTO ${t} (${columns.join(', ')}) VALUES (${placeholders})`;
          for (const row of rows) {
            const bound = blobColIdx >= 0 && typeof row[blobColIdx] === 'string'
              ? row.map((v: unknown, idx: number) => (idx === blobColIdx ? Buffer.from(String(v), 'base64') : v))
              : row;
            this.sqlite.run(sql, bound);
          }
        }
      }
      // Older full backups can still contain the former preloaded master lists.
      // Remove only those known names; historical transaction fields are left untouched.
      const legacyIncome = ['BRAC-BANK-ATM', 'BRAC-BANK-Cheque', 'OWNER-CASH', 'MITHU-CASH', 'SUMON-CASH', 'BRAC-BANK-TRANSFER', 'NETWORK-BAZAR', 'OTHER-INCOME'];
      const legacyExpense = ['ALHAMRA-OFFICE', 'BALUCHOR-OFFICE', 'SHIBGONJ-OFFICE', 'DASPARA-OFFICE', 'SHAPORAN-OFFICE', 'BOTESSOR-OFFICE', 'SUBID-BAZAR-OFFICE', 'AMBORKHANA-OFFICE', 'EDC-PROJECT', 'OTHERS-COMPANY', 'UPSTREAM', 'OWNER'];
      this.sqlite.run(
        `DELETE FROM ledger_heads WHERE (kind = 'income' AND lower(name) IN (${legacyIncome.map(() => '?').join(', ')}))
          OR (kind = 'expense' AND lower(name) IN (${legacyExpense.map(() => '?').join(', ')}))`,
        [...legacyIncome, ...legacyExpense].map((name) => name.toLowerCase()),
      );
      this.sqlite.run(
        `DELETE FROM departments WHERE lower(name) IN (${legacyExpense.map(() => '?').join(', ')})`,
        legacyExpense.map((name) => name.toLowerCase()),
      );
      if (!this.isStealth(actor)) {
        this.logSecurity('restore', { username: actor.username, detail: 'Full ledger backup restored' });
        this.logActivity(actor.displayName, 'backup_restored', '', '', 0, 'Restored full ledger backup');
      }
    }, { skipBalanceGuard: true });
    this.backfillPaymentSlips();
    this.notify('transactions');
    this.notify('locks');
    this.notify('heads');
    this.notify('departments');
    this.notify('employees');
    this.notify('salaries');
    this.notify('loans');
    this.notify('rent');
    this.notify('fundSources');
    this.notify('advances');
  }

  wipeDatabase(actor: AppUser, includeUsers = false): { factoryReset: boolean } {
    this.transaction(() => {
      const ledgerTables = [
        'transactions',
        'receipt_files',
        'employees',
        'employee_documents',
        'salary_payments',
        'payment_slips',
        'employee_advances',
        'salary_advance_repayments',
        'employee_loans',
        'loan_repayments',
        'rent_items',
        'rent_payments',
        'product_purchase_items',
        'inventory_stock_movements',
        'expense_resellers',
        'ict_people',
      'ict_people',
        'expense_areas',
        'purchase_companies',
        'inventory_products',
        'period_locks',
        'ledger_audit',
        'activity',
        'ledger_heads',
        'departments',
      ];
      for (const t of ledgerTables) {
        this.sqlite.run(`DELETE FROM ${t}`);
      }
      const hasSeq = this.sqlite.get<{ name: string }>(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'sqlite_sequence'",
      );
      if (hasSeq) {
        this.sqlite.run("DELETE FROM sqlite_sequence WHERE name = 'ledger_audit'");
      }

      if (includeUsers) {
        this.sqlite.run('DELETE FROM sessions');
        this.sqlite.run('DELETE FROM security_events');
        this.sqlite.run('DELETE FROM users');
        this.sqlite.run('DELETE FROM settings');
        this.fatherSessions.clear();
      } else if (!this.isStealth(actor)) {
        this.logSecurity('database_wiped', {
          username: actor.username,
          detail: 'Wiped all ledger, staff, salary, loan, rent & receipt data',
        });
        this.logActivity(actor.displayName, 'database_wiped', '', '', 0, 'Cleared all data for a fresh start');
      }
    }, { skipBalanceGuard: true });

    this.notify('transactions');
    this.notify('locks');
    this.notify('heads');
    this.notify('departments');
    this.notify('employees');
    this.notify('salaries');
    this.notify('loans');
    this.notify('rent');
    this.notify('fundSources');
    this.notify('advances');
    this.notify('activity');
    if (includeUsers) {
      this.repairFundSourceLinks();
      this.notify('users');
    }

    return { factoryReset: includeUsers };
  }
}

export const db = new LedgerDatabase();
