import type {
  DepartmentRecord, Employee, ExpenseArea, ExpenseCategorySystemKey, ExpenseReseller, IctPerson, InventoryProduct, PurchaseCompany, RentItem,
} from '../types';
import { formatBDT, toPaisa } from './money';

export type WorkflowStepKind =
  | 'text' | 'textarea' | 'number' | 'date' | 'month' | 'choice' | 'lookup' | 'lineItems'
  | 'payment' | 'fund' | 'remarks' | 'amount';
export type WorkflowSource = 'departments' | 'ictDepartments' | 'employees' | 'ictPeople' | 'areas' | 'resellers' | 'rentItems' | 'companies' | 'products';
export type WorkflowRole =
  | 'department' | 'employee' | 'ictPerson' | 'area' | 'reseller' | 'rentItem' | 'rentType' | 'month' | 'billMonth'
  | 'company' | 'invoiceNo' | 'invoiceDate' | 'division' | 'lineItems' | 'payee';
export type WorkflowEffect = 'none' | 'salary' | 'loan_issue' | 'rent' | 'stock_in';
export type WorkflowChannel = 'cash' | 'bank' | 'mobile';
export type PaymentPart = 'payVia' | 'bank' | 'branch' | 'method' | 'mobile';

export interface WorkflowOption { value: string; label: string; }

export interface WorkflowStep {
  key: string;
  label: string;
  kind: WorkflowStepKind;
  required?: boolean;
  help?: string;
  /** Show this step on the same screen as the previous visible step. */
  together?: boolean;
  source?: WorkflowSource;
  options?: WorkflowOption[];
  /** Choice options derived from an earlier answer (the Rent step always offers Regular monthly and Urgent / ad-hoc). */
  optionsFrom?: 'rentTypes';
  /** Narrow a lookup using an earlier step: employees by department, ICT people by ICT department, resellers by area. */
  filterBy?: { step: string; match: 'department' | 'area' };
  /** Show this step only when an earlier step's answer is one of `equals` (or simply answered, when `equals` is omitted). */
  showWhen?: { step: string; equals?: string[] };
  /** Gives an answer a meaning for the ledger and for the effect that runs on save. */
  role?: WorkflowRole;
  /** Payment step: which channels are allowed. One channel means it is chosen automatically. */
  channels?: WorkflowChannel[];
  /** Amount step: start from the configured amount of the chosen rent item. */
  prefill?: 'rentAmount';
}

export interface ExpenseWorkflow {
  version: 1;
  /** What happens on save besides the ledger entry. */
  effect: WorkflowEffect;
  steps: WorkflowStep[];
  /** Fixed text for the ledger, used instead of picking it from an answer. */
  ledger?: { department?: string; counterparty?: string };
}

export interface WorkflowLineInput { productId: string; quantity: string; unitPrice: string; }
export type WorkflowAnswers = Record<string, string | WorkflowLineInput[]>;

export interface WorkflowData {
  departments: Pick<DepartmentRecord, 'name' | 'active' | 'division'>[];
  employees: Pick<Employee, 'id' | 'name' | 'department' | 'active'>[];
  areas: Pick<ExpenseArea, 'id' | 'name' | 'active'>[];
  resellers: Pick<ExpenseReseller, 'id' | 'name' | 'areaId' | 'active'>[];
  ictPeople: Pick<IctPerson, 'id' | 'name' | 'department' | 'active'>[];
  rentItems: Pick<RentItem, 'id' | 'name' | 'department' | 'monthlyAmountPaisa' | 'urgentAmountPaisa' | 'active'>[];
  companies: Pick<PurchaseCompany, 'id' | 'name' | 'active'>[];
  products: Pick<InventoryProduct, 'id' | 'name' | 'unit' | 'active'>[];
  banks: string[];
  branches: string[];
  methods: string[];
  mobiles: string[];
  funds: { id: string; name: string; active: boolean; balancePaisa?: number }[];
}

export interface ExpandedStep { id: string; step: WorkflowStep; part?: PaymentPart; }

export const WORKFLOW_SOURCES: Record<WorkflowSource, string> = {
  departments: 'Departments / offices (Admin → Channels & Offices)',
  ictDepartments: 'ICT Division departments (Admin → Channels & Offices)',
  employees: 'Employees',
  ictPeople: 'ICT Division people (not employees)',
  areas: 'Reseller areas',
  resellers: 'Resellers',
  rentItems: 'Rent items (Rent tab)',
  companies: 'Supplier companies',
  products: 'Products',
};
export const WORKFLOW_KINDS: Record<WorkflowStepKind, string> = {
  text: 'Short text', textarea: 'Long text', number: 'Number', date: 'Date', month: 'Month',
  choice: 'Fixed choices', lookup: 'Pick from a list', lineItems: 'Item rows (product, quantity, price)',
  payment: 'Payment channel (cash / bank / mobile)', fund: 'Fund source', remarks: 'Remarks', amount: 'Amount',
};
export const WORKFLOW_ROLES: Record<WorkflowRole, string> = {
  department: 'Department / office', employee: 'Employee', ictPerson: 'ICT Division person', area: 'Area', reseller: 'Reseller', rentItem: 'Rent item',
  rentType: 'Rent type', month: 'Payment month', billMonth: 'Bill month', company: 'Supplier', invoiceNo: 'Invoice number',
  invoiceDate: 'Invoice date', division: 'Division', lineItems: 'Purchased items', payee: 'Paid to',
};
export const WORKFLOW_EFFECTS: Record<WorkflowEffect, string> = {
  none: 'Ledger entry only',
  salary: 'Also record an employee salary payment',
  loan_issue: 'Also issue an employee loan',
  rent: 'Also record a rent payment',
  stock_in: 'Also add purchased items to product stock',
};
export const PAYMENT_PARTS: PaymentPart[] = ['payVia', 'bank', 'branch', 'method', 'mobile'];

const norm = (value: unknown) => String(value ?? '').trim().toLowerCase();
const isMonth = (value: string) => /^\d{4}-(0[1-9]|1[0-2])$/.test(value);
const isDate = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value));

export function answerText(answers: WorkflowAnswers, key: string): string {
  const value = answers[key];
  return typeof value === 'string' ? value.trim() : '';
}
export function answerLines(answers: WorkflowAnswers, key: string): WorkflowLineInput[] {
  const value = answers[key];
  return Array.isArray(value) ? value : [];
}
export function roleStep(workflow: ExpenseWorkflow, role: WorkflowRole): WorkflowStep | undefined {
  return workflow.steps.find((step) => step.role === role);
}
export function roleAnswer(workflow: ExpenseWorkflow, answers: WorkflowAnswers, role: WorkflowRole): string {
  const step = roleStep(workflow, role);
  return step ? answerText(answers, step.key) : '';
}
export const partKey = (part: PaymentPart) => part;

export function lookupOptions(step: WorkflowStep, answers: WorkflowAnswers, data: WorkflowData): WorkflowOption[] {
  const parent = step.filterBy ? answerText(answers, step.filterBy.step) : '';
  switch (step.source) {
    case 'departments': return data.departments.filter((d) => d.active && d.division !== 'ict').map((d) => ({ value: d.name, label: d.name }));
    case 'ictDepartments': return data.departments.filter((d) => d.active && d.division === 'ict').map((d) => ({ value: d.name, label: d.name }));
    case 'employees': {
      const list = data.employees.filter((e) => e.active);
      const scoped = step.filterBy ? (parent ? list.filter((e) => norm(e.department) === norm(parent)) : []) : list;
      return scoped.map((e) => ({ value: e.id, label: e.name }));
    }
    case 'ictPeople': {
      const list = data.ictPeople.filter((p) => p.active);
      const scoped = step.filterBy ? (parent ? list.filter((p) => norm(p.department) === norm(parent)) : []) : list;
      return scoped.map((p) => ({ value: p.id, label: p.name }));
    }
    case 'areas': return data.areas.filter((a) => a.active).map((a) => ({ value: a.id, label: a.name }));
    case 'resellers': {
      const list = data.resellers.filter((r) => r.active);
      const scoped = step.filterBy ? (parent ? list.filter((r) => r.areaId === parent) : []) : list;
      return scoped.map((r) => ({ value: r.id, label: r.name }));
    }
    case 'rentItems': return data.rentItems.filter((r) => r.active).map((r) => ({ value: r.id, label: r.name }));
    case 'companies': return data.companies.filter((c) => c.active).map((c) => ({ value: c.id, label: c.name }));
    case 'products': return data.products.filter((p) => p.active).map((p) => ({ value: p.id, label: p.name }));
    default: return [];
  }
}

export function stepOptions(workflow: ExpenseWorkflow, step: WorkflowStep, answers: WorkflowAnswers, data: WorkflowData): WorkflowOption[] {
  if (step.kind === 'lookup') return lookupOptions(step, answers, data);
  if (step.kind !== 'choice') return [];
  if (step.optionsFrom === 'rentTypes') {
    const rentStep = roleStep(workflow, 'rentItem');
    const item = rentStep ? data.rentItems.find((r) => r.id === answerText(answers, rentStep.key)) : undefined;
    if (!item) return [];
    // Both types are always offered: a regular monthly payment, or an urgent / ad-hoc one whose amount is typed in.
    return [
      { value: 'regular', label: item.monthlyAmountPaisa > 0 ? `Regular monthly rent · ${formatBDT(item.monthlyAmountPaisa)}` : 'Regular monthly rent' },
      { value: 'urgent', label: item.urgentAmountPaisa > 0 ? `Urgent / ad-hoc rent · ${formatBDT(item.urgentAmountPaisa)}` : 'Urgent / ad-hoc rent' },
    ];
  }
  return step.options || [];
}

export function isStepVisible(step: WorkflowStep, answers: WorkflowAnswers): boolean {
  if (!step.showWhen) return true;
  const value = answerText(answers, step.showWhen.step);
  if (!step.showWhen.equals || !step.showWhen.equals.length) return Boolean(value);
  return step.showWhen.equals.includes(value);
}

/** Fills the answers that never need a person: a single allowed channel, a single rent type. */
export function normalizeAnswers(workflow: ExpenseWorkflow, answers: WorkflowAnswers, data: WorkflowData): WorkflowAnswers {
  const next: WorkflowAnswers = { ...answers };
  for (let pass = 0; pass < 2; pass += 1) {
    for (const step of workflow.steps) {
      if (!isStepVisible(step, next)) continue;
      if (step.kind === 'payment') {
        const channels = step.channels?.length ? step.channels : (['cash', 'bank', 'mobile'] as WorkflowChannel[]);
        if (channels.length === 1) next.payVia = channels[0];
        else if (next.payVia && !channels.includes(next.payVia as WorkflowChannel)) next.payVia = '';
      } else if (step.kind === 'choice' && step.optionsFrom) {
        const options = stepOptions(workflow, step, next, data);
        if (options.length === 1) next[step.key] = options[0].value;
        else if (options.length === 0 || !options.some((o) => o.value === answerText(next, step.key))) next[step.key] = '';
      }
    }
  }
  return next;
}

export function expandSteps(workflow: ExpenseWorkflow, rawAnswers: WorkflowAnswers, data: WorkflowData): ExpandedStep[] {
  const answers = normalizeAnswers(workflow, rawAnswers, data);
  const hasLines = workflow.steps.some((step) => step.kind === 'lineItems');
  const out: ExpandedStep[] = [];
  for (const step of workflow.steps) {
    if (!isStepVisible(step, answers)) continue;
    if (step.kind === 'payment') {
      const channels = step.channels?.length ? step.channels : (['cash', 'bank', 'mobile'] as WorkflowChannel[]);
      if (channels.length > 1) out.push({ id: `${step.key}:payVia`, step, part: 'payVia' });
      const via = answerText(answers, 'payVia');
      if (via === 'bank') for (const part of ['bank', 'branch', 'method'] as PaymentPart[]) out.push({ id: `${step.key}:${part}`, step, part });
      if (via === 'mobile') out.push({ id: `${step.key}:mobile`, step, part: 'mobile' });
      continue;
    }
    if (step.kind === 'amount' && hasLines) continue;
    if (step.kind === 'choice' && step.optionsFrom && stepOptions(workflow, step, answers, data).length <= 1) continue;
    out.push({ id: step.key, step });
  }
  return out;
}

export function lineTotals(lines: WorkflowLineInput[], data: WorkflowData) {
  return lines.map((line) => {
    const product = data.products.find((item) => item.id === line.productId && item.active);
    const quantity = Number(line.quantity);
    const unitPricePaisa = toPaisa(line.unitPrice) || 0;
    const totalPaisa = Number.isSafeInteger(quantity) && quantity > 0 ? quantity * unitPricePaisa : 0;
    const valid = Boolean(product && Number.isSafeInteger(quantity) && quantity > 0 && quantity <= 1_000_000 && unitPricePaisa > 0 && Number.isSafeInteger(totalPaisa) && totalPaisa > 0);
    return { productId: line.productId, productName: product?.name || '', unit: product?.unit || 'pcs', quantity, unitPricePaisa, totalPaisa, valid };
  });
}

export function computeAmountPaisa(workflow: ExpenseWorkflow, answers: WorkflowAnswers, data: WorkflowData): number {
  const linesStep = workflow.steps.find((step) => step.kind === 'lineItems');
  if (linesStep) return lineTotals(answerLines(answers, linesStep.key), data).reduce((sum, line) => sum + line.totalPaisa, 0);
  const amountStep = workflow.steps.find((step) => step.kind === 'amount');
  return amountStep ? toPaisa(answerText(answers, amountStep.key)) || 0 : 0;
}

export function rentPrefillPaisa(workflow: ExpenseWorkflow, answers: WorkflowAnswers, data: WorkflowData): number {
  const rentStep = roleStep(workflow, 'rentItem');
  const item = rentStep ? data.rentItems.find((r) => r.id === answerText(answers, rentStep.key)) : undefined;
  if (!item) return 0;
  const typeStep = roleStep(workflow, 'rentType');
  const type = typeStep ? answerText(answers, typeStep.key) : '';
  return type === 'urgent' ? item.urgentAmountPaisa : type === 'regular' ? item.monthlyAmountPaisa : 0;
}

/** One check shared by the form (to guide the person) and the server (to enforce the same rules). */
export function stepError(workflow: ExpenseWorkflow, expanded: ExpandedStep, rawAnswers: WorkflowAnswers, data: WorkflowData): string {
  const { step, part } = expanded;
  const answers = normalizeAnswers(workflow, rawAnswers, data);
  const required = step.required !== false;
  const label = step.label;
  if (part) {
    const value = answerText(answers, part === 'payVia' ? 'payVia' : part === 'bank' ? 'bankName' : part === 'branch' ? 'bankBranch' : part === 'method' ? 'method' : 'mobileProvider');
    const channels = step.channels?.length ? step.channels : (['cash', 'bank', 'mobile'] as WorkflowChannel[]);
    switch (part) {
      case 'payVia': return channels.includes(value as WorkflowChannel) ? '' : 'Choose how this was paid.';
      case 'bank': return data.banks.some((b) => norm(b) === norm(value)) ? '' : 'Choose a bank from the admin list.';
      case 'branch': return data.branches.some((b) => norm(b) === norm(value)) ? '' : 'Choose a bank branch from the admin list.';
      case 'method': return data.methods.some((b) => norm(b) === norm(value)) ? '' : 'Choose a banking method (ATM, Cheque, Bank Transfer...).';
      case 'mobile': return data.mobiles.some((b) => norm(b) === norm(value)) ? '' : 'Choose bKash, Nagad, Rocket or another configured mobile service.';
    }
  }
  const value = answerText(answers, step.key);
  switch (step.kind) {
    case 'text': case 'textarea':
      if (required && !value) return `Complete the required "${label}" field.`;
      return value.length > 500 ? `"${label}" is too long.` : '';
    case 'number':
      if (required && !value) return `Complete the required "${label}" field.`;
      return value && !/^-?\d+(\.\d+)?$/.test(value) ? `Enter a valid number for "${label}".` : '';
    case 'date':
      if (required && !value) return `Choose a date for "${label}".`;
      return value && !isDate(value) ? `Enter a valid date for "${label}".` : '';
    case 'month':
      if (required && !value) return `Choose a month for "${label}".`;
      return value && !isMonth(value) ? `Choose a valid month for "${label}".` : '';
    case 'choice': case 'lookup': {
      if (!value) return required ? `Choose "${label}".` : '';
      return stepOptions(workflow, step, answers, data).some((o) => o.value === value) ? '' : `Choose a valid option for "${label}".`;
    }
    case 'lineItems': {
      const lines = answerLines(answers, step.key);
      if (!lines.length || lines.length > 100) return 'Add at least one item row (up to 100).';
      const totals = lineTotals(lines, data);
      if (totals.some((line) => !line.valid)) return 'Choose a product and enter a whole-number quantity and a valid unit price on every row.';
      const sum = totals.reduce((acc, line) => acc + line.totalPaisa, 0);
      return Number.isSafeInteger(sum) && sum > 0 ? '' : 'The total must be greater than ৳0.00.';
    }
    case 'fund': return data.funds.some((f) => f.id === value && f.active) ? '' : 'Choose the fund source this expense will be paid from.';
    case 'amount': {
      const paisa = toPaisa(value) || 0;
      if (paisa <= 0) return 'Enter an amount greater than ৳0.00.';
      const fund = roleFundBalance(workflow, answers, data);
      return fund !== null && paisa > fund.balance ? `Not enough funds in ${fund.name}. Available balance is ${formatBDT(fund.balance)}.` : '';
    }
    case 'remarks': return value.length > 400 ? 'Remarks are too long (400 characters at most).' : (required && !value ? 'Remarks are required.' : '');
    default: return '';
  }
}

function roleFundBalance(workflow: ExpenseWorkflow, answers: WorkflowAnswers, data: WorkflowData): { name: string; balance: number } | null {
  const fundStep = workflow.steps.find((step) => step.kind === 'fund');
  const fund = fundStep ? data.funds.find((f) => f.id === answerText(answers, fundStep.key)) : undefined;
  return fund && typeof fund.balancePaisa === 'number' ? { name: fund.name, balance: fund.balancePaisa } : null;
}

export interface AnswerRow { id: string; label: string; value: string; }

/** Human-readable summary of what was entered; used by the review screen and stored with the ledger entry. */
export function describeAnswers(workflow: ExpenseWorkflow, rawAnswers: WorkflowAnswers, data: WorkflowData): AnswerRow[] {
  const answers = normalizeAnswers(workflow, rawAnswers, data);
  const rows: AnswerRow[] = [];
  for (const expanded of expandSteps(workflow, answers, data)) {
    const { step, part } = expanded;
    if (part === 'payVia') { const v = answerText(answers, 'payVia'); rows.push({ id: expanded.id, label: 'Payment channel', value: v === 'cash' ? 'Cash' : v === 'bank' ? 'Bank' : 'Mobile Banking' }); continue; }
    if (part) { rows.push({ id: expanded.id, label: part === 'bank' ? 'Bank' : part === 'branch' ? 'Branch' : part === 'method' ? 'Method' : 'Mobile banking', value: answerText(answers, part === 'bank' ? 'bankName' : part === 'branch' ? 'bankBranch' : part === 'method' ? 'method' : 'mobileProvider') }); continue; }
    const value = answerText(answers, step.key);
    switch (step.kind) {
      case 'choice': case 'lookup': rows.push({ id: expanded.id, label: step.label, value: stepOptions(workflow, step, answers, data).find((o) => o.value === value)?.label || value }); break;
      case 'fund': rows.push({ id: expanded.id, label: step.label, value: data.funds.find((f) => f.id === value)?.name || '' }); break;
      case 'remarks': rows.push({ id: expanded.id, label: step.label, value: value || '—' }); break;
      case 'amount': break;
      case 'lineItems':
        lineTotals(answerLines(answers, step.key), data).filter((l) => l.valid).forEach((line, index) => rows.push({ id: expanded.id, label: `${step.label} ${index + 1}`, value: `${line.productName} · ${line.quantity} ${line.unit} × ${formatBDT(line.unitPricePaisa)} = ${formatBDT(line.totalPaisa)}` }));
        break;
      default: rows.push({ id: expanded.id, label: step.label, value });
    }
  }
  return rows;
}

// ---------------------------------------------------------------------------------------------
// Definition checking (admin saves) and the seven built-in workflows
// ---------------------------------------------------------------------------------------------

const KEY = /^[a-z][a-z0-9_]{0,39}$/;
const ROLE_RULES: Record<WorkflowRole, { kinds: WorkflowStepKind[]; source?: WorkflowSource }> = {
  department: { kinds: ['lookup'], source: 'departments' },
  employee: { kinds: ['lookup'], source: 'employees' },
  ictPerson: { kinds: ['lookup'], source: 'ictPeople' },
  area: { kinds: ['lookup'], source: 'areas' },
  reseller: { kinds: ['lookup'], source: 'resellers' },
  rentItem: { kinds: ['lookup'], source: 'rentItems' },
  rentType: { kinds: ['choice'] },
  month: { kinds: ['month'] },
  billMonth: { kinds: ['month'] },
  company: { kinds: ['lookup'], source: 'companies' },
  invoiceNo: { kinds: ['text'] },
  invoiceDate: { kinds: ['date'] },
  division: { kinds: ['choice'] },
  lineItems: { kinds: ['lineItems'] },
  payee: { kinds: ['text', 'lookup'] },
};
const EFFECT_ROLES: Record<WorkflowEffect, WorkflowRole[]> = {
  none: [], salary: ['department', 'employee', 'month'], loan_issue: ['department', 'employee'], rent: ['rentItem', 'month'], stock_in: ['lineItems', 'company'],
};

export function checkWorkflow(input: unknown): ExpenseWorkflow {
  const raw = input as Partial<ExpenseWorkflow> | null;
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.steps)) throw new Error('A workflow needs a list of steps.');
  if (raw.steps.length < 1 || raw.steps.length > 40) throw new Error('A workflow can have 1 to 40 steps.');
  const effect = (raw.effect || 'none') as WorkflowEffect;
  if (!(effect in WORKFLOW_EFFECTS)) throw new Error('Unknown workflow effect.');
  const seen = new Map<string, WorkflowStep>();
  const roles = new Set<WorkflowRole>();
  const steps: WorkflowStep[] = raw.steps.map((item: any, index) => {
    const label = String(item?.label || '').trim().replace(/\s+/g, ' ').slice(0, 80);
    if (label.length < 2) throw new Error(`Step ${index + 1} needs a label of at least 2 characters.`);
    const key = String(item?.key || label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '')).trim().toLowerCase().slice(0, 40);
    if (!KEY.test(key) || seen.has(key) || PAYMENT_PARTS.includes(key as PaymentPart) || ['bankName', 'bankbranch', 'mobileprovider'].includes(key)) throw new Error(`The key for "${label}" is invalid or already used.`);
    const kind = item?.kind as WorkflowStepKind;
    if (!(kind in WORKFLOW_KINDS)) throw new Error(`Unsupported step type for "${label}".`);
    const step: WorkflowStep = { key, label, kind };
    if (item?.required === false) step.required = false;
    if (item?.help) step.help = String(item.help).trim().slice(0, 200);
    if (item?.together && index > 0) step.together = true;
    if (kind === 'lookup') {
      if (!item?.source || !(item.source in WORKFLOW_SOURCES)) throw new Error(`Choose where the list for "${label}" comes from.`);
      step.source = item.source;
    }
    if (kind === 'lineItems') step.source = 'products';
    if (kind === 'choice') {
      if (item?.optionsFrom === 'rentTypes') step.optionsFrom = 'rentTypes';
      else {
        const options = (Array.isArray(item?.options) ? item.options : [])
          .map((o: any) => typeof o === 'string' ? { value: o.trim(), label: o.trim() } : { value: String(o?.value ?? o?.label ?? '').trim(), label: String(o?.label ?? o?.value ?? '').trim() })
          .map((o: WorkflowOption) => ({ value: o.value.slice(0, 80), label: o.label.slice(0, 80) }))
          .filter((o: WorkflowOption) => o.value && o.label).slice(0, 50);
        if (!options.length) throw new Error(`Add at least one choice for "${label}".`);
        if (new Set(options.map((o: WorkflowOption) => o.value)).size !== options.length) throw new Error(`"${label}" has repeated choices.`);
        step.options = options;
      }
    }
    if (kind === 'payment') {
      const channels = (Array.isArray(item?.channels) ? item.channels : ['cash', 'bank', 'mobile']).filter((c: string) => ['cash', 'bank', 'mobile'].includes(c));
      if (!channels.length) throw new Error('Allow at least one payment channel.');
      step.channels = Array.from(new Set(channels)) as WorkflowChannel[];
    }
    if (kind === 'amount' && item?.prefill === 'rentAmount') step.prefill = 'rentAmount';
    if (item?.filterBy) {
      const match = item.filterBy.match === 'area' ? 'area' : 'department';
      const parent = seen.get(String(item.filterBy.step));
      if (!parent) throw new Error(`"${label}" can only be narrowed by a step that comes before it.`);
      if (kind !== 'lookup' || !((step.source === 'employees' && match === 'department' && parent.source === 'departments') || (step.source === 'ictPeople' && match === 'department' && parent.source === 'ictDepartments') || (step.source === 'resellers' && match === 'area' && parent.source === 'areas'))) {
        throw new Error(`"${label}" can only be narrowed this way: employees by a department step, ICT people by an ICT department step, or resellers by an area step.`);
      }
      step.filterBy = { step: parent.key, match };
    }
    if (item?.showWhen) {
      const parent = seen.get(String(item.showWhen.step));
      if (!parent) throw new Error(`"${label}" can only depend on a step that comes before it.`);
      if (!['choice', 'lookup', 'text', 'month', 'date', 'number'].includes(parent.kind)) throw new Error(`"${label}" cannot depend on "${parent.label}".`);
      const equals = Array.isArray(item.showWhen.equals) ? item.showWhen.equals.map((v: unknown) => String(v).trim()).filter(Boolean).slice(0, 20) : undefined;
      step.showWhen = { step: parent.key, ...(equals?.length ? { equals } : {}) };
    }
    if (item?.role) {
      const role = item.role as WorkflowRole;
      const rule = ROLE_RULES[role];
      if (!rule) throw new Error(`Unknown meaning for "${label}".`);
      if (roles.has(role)) throw new Error(`Only one step can be used as "${WORKFLOW_ROLES[role]}".`);
      if (!rule.kinds.includes(kind) || (rule.source && step.source !== rule.source && !(role === 'department' && step.source === 'ictDepartments'))) throw new Error(`"${label}" cannot be used as "${WORKFLOW_ROLES[role]}": use ${rule.kinds.map((k) => WORKFLOW_KINDS[k]).join(' / ')}${rule.source ? ` from ${WORKFLOW_SOURCES[rule.source]}` : ''}.`);
      roles.add(role);
      step.role = role;
    }
    if (kind === 'amount' && step.required === false) delete step.required;
    seen.set(key, step);
    return step;
  });
  const count = (kind: WorkflowStepKind) => steps.filter((s) => s.kind === kind).length;
  if (count('fund') !== 1) throw new Error('Add exactly one Fund source step.');
  if (count('payment') > 1 || count('remarks') > 1 || count('amount') > 1 || count('lineItems') > 1) throw new Error('Payment, remarks, amount and item rows can each be used once.');
  if (!count('amount') && !count('lineItems')) throw new Error('Add an Amount step, or an item rows step that works out the amount.');
  if (count('amount') && count('lineItems')) throw new Error('Use either an Amount step or item rows, not both: item rows already work out the amount.');
  for (const role of EFFECT_ROLES[effect]) if (!roles.has(role)) throw new Error(`"${WORKFLOW_EFFECTS[effect]}" needs a step used as "${WORKFLOW_ROLES[role]}".`);
  const role = (name: WorkflowRole) => steps.find((s) => s.role === name);
  if (role('rentType') && !role('rentItem')) throw new Error('A rent type step needs a rent item step.');
  if (role('rentType') && role('rentType')!.optionsFrom !== 'rentTypes' && !role('rentType')!.options?.every((o) => ['regular', 'urgent'].includes(o.value))) throw new Error('Rent type choices must be regular and urgent.');
  if (role('division') && !role('division')!.options?.every((o) => ['ict_division', 'reseller'].includes(o.value))) throw new Error('Division choices must be ict_division and reseller.');
  const ledger: ExpenseWorkflow['ledger'] = {};
  const dept = String(raw.ledger?.department || '').trim().slice(0, 80);
  const party = String(raw.ledger?.counterparty || '').trim().slice(0, 120);
  if (dept) ledger.department = dept;
  if (party) ledger.counterparty = party;
  const hasDepartmentSource = Boolean(ledger.department) || role('department') || role('area') || role('rentItem');
  if (!hasDepartmentSource) throw new Error('Every category needs a Department step (or a fixed department) so the ledger knows which office it belongs to.');
  return { version: 1, effect, steps, ...(Object.keys(ledger).length ? { ledger } : {}) };
}

const opt = (value: string, label: string): WorkflowOption => ({ value, label });
const payment = (channels?: WorkflowChannel[]): WorkflowStep => ({ key: 'payment', label: 'Payment channel', kind: 'payment', ...(channels ? { channels } : {}) });
const tail: WorkflowStep[] = [
  { key: 'fund', label: 'Fund source', kind: 'fund', help: 'The fund source is retained for balance tracking and reporting.' },
  { key: 'remarks', label: 'Remarks', kind: 'remarks', required: false },
];
const departmentStep: WorkflowStep = { key: 'department', label: 'Department / office', kind: 'lookup', source: 'departments', role: 'department', help: 'Options come from Admin → Channels / Offices. Employee lists are filtered by this department.' };
const employeeStep: WorkflowStep = { key: 'employee', label: 'Employee', kind: 'lookup', source: 'employees', role: 'employee', filterBy: { step: 'department', match: 'department' }, help: 'Only people from the selected department are listed.' };

/** The seven categories drawn in the expense diagram, expressed as data. Editing these changes the form and the rules. */
export const BUILTIN_WORKFLOWS: Record<Exclude<ExpenseCategorySystemKey, 'custom'>, ExpenseWorkflow> = {
  loan_issue: {
    version: 1, effect: 'loan_issue',
    steps: [departmentStep, employeeStep, payment(['cash']), ...tail, { key: 'amount', label: 'Amount', kind: 'amount' }],
  },
  edc_project: {
    version: 1, effect: 'none',
    steps: [
      { key: 'division', label: 'Division', kind: 'choice', role: 'division', options: [opt('ict_division', 'ICT Division'), opt('reseller', 'Reseller')], help: 'Choose ICT Division to select a department and a person, or Reseller to select an area and reseller.' },
      { ...departmentStep, label: 'ICT department', source: 'ictDepartments', help: 'Departments of the ICT Division (Admin → Channels & Offices). The list of people is filtered by this department.', showWhen: { step: 'division', equals: ['ict_division'] } },
      { key: 'ict_person', label: 'Person', kind: 'lookup', source: 'ictPeople', role: 'ictPerson', filterBy: { step: 'department', match: 'department' }, showWhen: { step: 'division', equals: ['ict_division'] }, help: 'Only people listed under the selected ICT department are shown. They are not employees.' },
      { key: 'area', label: 'Area (district / upazila)', kind: 'lookup', source: 'areas', role: 'area', showWhen: { step: 'division', equals: ['reseller'] }, help: 'Area list is maintained in the Expense workflow master lists in Admin.' },
      { key: 'reseller', label: 'Reseller', kind: 'lookup', source: 'resellers', role: 'reseller', filterBy: { step: 'area', match: 'area' }, showWhen: { step: 'division', equals: ['reseller'] }, help: 'Only active resellers under the selected area are displayed.' },
      payment(), ...tail, { key: 'amount', label: 'Amount', kind: 'amount' },
    ],
  },
  salary: {
    version: 1, effect: 'salary',
    steps: [departmentStep, employeeStep, { key: 'month', label: 'Salary month', kind: 'month', role: 'month' }, payment(), ...tail, { key: 'amount', label: 'Amount', kind: 'amount' }],
  },
  office_pantry: {
    version: 1, effect: 'none', ledger: { counterparty: 'Office Pantry' },
    steps: [departmentStep, payment(['cash']), ...tail, { key: 'amount', label: 'Amount', kind: 'amount' }],
  },
  electricity: {
    version: 1, effect: 'none',
    steps: [{ ...departmentStep, label: 'Office' }, payment(), { key: 'bill_month', label: 'Bill month', kind: 'month', role: 'billMonth', help: 'Select the month printed on the electricity bill, which may differ from the payment date.' }, ...tail, { key: 'amount', label: 'Amount', kind: 'amount' }],
  },
  rent: {
    version: 1, effect: 'rent',
    steps: [
      { key: 'rent_item', label: 'Office (from Rent items)', kind: 'lookup', source: 'rentItems', role: 'rentItem', help: 'This list comes from Rent → rent items in the app.' },
      { key: 'month', label: 'Rent month and year', kind: 'month', role: 'month' },
      { key: 'rent_type', label: 'Rent type', kind: 'choice', role: 'rentType', optionsFrom: 'rentTypes', help: 'Choose Regular monthly rent for the scheduled payment, or Urgent / ad-hoc rent for a one-off payment. Any amount can be entered.' },
      payment(), ...tail, { key: 'amount', label: 'Amount', kind: 'amount', prefill: 'rentAmount' },
    ],
  },
  product_purchase: {
    version: 1, effect: 'stock_in', ledger: { department: 'Product Purchase' },
    steps: [
      { key: 'company', label: 'Supplier company', kind: 'lookup', source: 'companies', role: 'company', help: 'Supplier list comes from the company list in the admin panel.' },
      { key: 'products', label: 'Products', kind: 'lineItems', source: 'products', role: 'lineItems', help: 'Select each item from the admin product list. Quantities are added to stock only after the purchase is saved.' },
      { key: 'invoice_no', label: 'Invoice number', kind: 'text', role: 'invoiceNo' },
      { key: 'invoice_date', label: 'Invoice date', kind: 'date', role: 'invoiceDate', together: true },
      payment(), ...tail,
    ],
  },
};

/** Turns an old-style custom category (flat field list) into the same workflow shape. */
export function workflowFromLegacyFields(fields: Array<{ key: string; label: string; type: string; required: boolean; options?: string[]; dependsOn?: string }>): ExpenseWorkflow {
  let hasDepartment = false; let hasEmployee = false;
  const steps: WorkflowStep[] = fields.map((field) => {
    const base: WorkflowStep = { key: field.key, label: field.label, kind: 'text', ...(field.required ? {} : { required: false }) };
    if (field.type === 'department') {
      const useRole = !hasDepartment; hasDepartment = true;
      return { ...base, kind: 'lookup', source: 'departments', ...(useRole ? { role: 'department' as const } : {}) };
    }
    if (field.type === 'employee') {
      const useRole = !hasEmployee; hasEmployee = true;
      return { ...base, kind: 'lookup', source: 'employees', ...(useRole ? { role: 'employee' as const } : {}), filterBy: { step: field.dependsOn || 'department', match: 'department' } };
    }
    if (field.type === 'select') return { ...base, kind: 'choice', options: (field.options || []).map((o) => opt(o, o)) };
    if (['textarea', 'number', 'date', 'month'].includes(field.type)) return { ...base, kind: field.type as WorkflowStepKind };
    return base;
  });
  return { version: 1, effect: 'none', steps: [...steps, payment(), ...tail, { key: 'amount', label: 'Amount', kind: 'amount' }] };
}
