import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Camera, Check, Paperclip, Plus, Trash2, X } from 'lucide-react';
import type {
  DepartmentRecord, Employee, ExpenseArea, ExpenseCategory, ExpenseReseller, FundSource, IctPerson, InventoryProduct,
  LedgerHead, LedgerTransaction, PurchaseCompany, RentItem,
} from '../types';
import { dhakaToday } from '../utils/ledger';
import { formatBDT, fromPaisa, sanitizePositiveAmountInput, toPaisa } from '../utils/money';
import {
  createEntry, loadExpenseAreas, loadExpenseCategories, loadExpenseResellers, loadFundSources, loadIctPeople,
  loadInventoryProducts, loadPurchaseCompanies,
} from '../utils/cloud';
import {
  answerLines, answerText, computeAmountPaisa, describeAnswers, expandSteps, lineTotals, normalizeAnswers, rentPrefillPaisa,
  roleAnswer, roleStep, stepError, stepOptions,
  type ExpandedStep, type PaymentPart, type WorkflowAnswers, type WorkflowData, type WorkflowLineInput,
} from '../utils/workflow';
import { ComboInput } from './ComboInput';
import { DatePicker, MonthPicker } from './DatePicker';
import { CameraCaptureModal } from './CameraCaptureModal';
import { EmployeePayrollCard } from './EmployeePayrollCard';

interface Props {
  heads: LedgerHead[];
  departments: DepartmentRecord[];
  employees: Employee[];
  rentItems: RentItem[];
  onSaved: (tx: LedgerTransaction) => void;
  onToast: (message: string) => void;
  onDone?: () => void;
  onCancel?: () => void;
  onBackToType: () => void;
  fullViewport?: boolean;
  initialDepartment?: string;
}

const SURFACE = 'bg-surface rounded-2xl border border-slate-200/80 dark:border-slate-700/80 shadow-sm';
const FIELD = 'w-full h-10 px-3.5 text-sm text-ink bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl focus:outline-none focus:bg-surface dark:focus:bg-slate-900 focus:border-accent focus:ring-2 focus:ring-accent/20 transition-colors placeholder:text-slate-400';
const PRIMARY = 'h-10 px-5 rounded-xl bg-primary hover:bg-primary-hover text-on-primary text-xs font-semibold inline-flex items-center gap-1.5 transition-colors disabled:opacity-60';
const SECONDARY = 'h-10 px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-surface dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700/60 text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5';
const norm = (value: string) => String(value || '').trim().toLowerCase();
const blankLine = (): WorkflowLineInput => ({ productId: '', quantity: '1', unitPrice: '' });
const PART_TITLE: Record<PaymentPart, string> = {
  payVia: 'How was this paid?', bank: 'Which bank?', branch: 'Which bank branch?', method: 'Which banking method?', mobile: 'Which mobile banking service?',
};
const PART_ANSWER: Record<Exclude<PaymentPart, 'payVia'>, string> = { bank: 'bankName', branch: 'bankBranch', method: 'method', mobile: 'mobileProvider' };
const CHANNEL_LABEL = { cash: 'Cash', bank: 'Bank', mobile: 'Mobile Banking' } as const;

export const ExpenseEntryFlow: React.FC<Props> = ({
  heads, departments, employees, rentItems, onSaved, onToast, onDone, onCancel, onBackToType, fullViewport = false, initialDepartment = '',
}) => {
  const [categories, setCategories] = useState<ExpenseCategory[]>([]);
  const [categoriesLoaded, setCategoriesLoaded] = useState(false);
  const [categoryId, setCategoryId] = useState('');
  const [categoryText, setCategoryText] = useState<string | null>(null);
  const [answers, setAnswers] = useState<WorkflowAnswers>({});
  const [fundSources, setFundSources] = useState<FundSource[]>([]);
  const [fundsLoaded, setFundsLoaded] = useState(false);
  const [areas, setAreas] = useState<ExpenseArea[]>([]);
  const [resellers, setResellers] = useState<ExpenseReseller[]>([]);
  const [ictPeople, setIctPeople] = useState<IctPerson[]>([]);
  const [companies, setCompanies] = useState<PurchaseCompany[]>([]);
  const [products, setProducts] = useState<InventoryProduct[]>([]);
  const [txDate, setTxDate] = useState(dhakaToday);
  const [receipt, setReceipt] = useState<{ name: string; data: string }>();
  const [cameraOpen, setCameraOpen] = useState(false);
  const [stepIndex, setStepIndex] = useState(0);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const bodyRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let active = true;
    void Promise.all([loadFundSources(), loadExpenseAreas(), loadExpenseResellers(), loadIctPeople(), loadPurchaseCompanies(), loadInventoryProducts(), loadExpenseCategories()])
      .then(([funds, nextAreas, nextResellers, nextIctPeople, nextCompanies, nextProducts, nextCategories]) => {
        if (!active) return;
        setFundSources(funds); setAreas(nextAreas); setResellers(nextResellers); setIctPeople(nextIctPeople); setCompanies(nextCompanies); setProducts(nextProducts); setCategories(nextCategories);
      })
      .catch((err: any) => { if (active) setError(err?.message || 'Could not load expense lists.'); })
      .finally(() => { if (active) { setFundsLoaded(true); setCategoriesLoaded(true); } });
    return () => { active = false; };
  }, []);

  const activeCategories = useMemo(() => categories.filter((item) => item.active), [categories]);
  const selectedCategory = activeCategories.find((item) => item.id === categoryId);
  const workflow = selectedCategory?.workflow;
  const activeFundSources = useMemo(() => fundSources.filter((item) => item.active), [fundSources]);

  const data: WorkflowData = useMemo(() => {
    const names = (kind: string) => heads.filter((h) => h.active && h.kind === kind).map((h) => h.name);
    return {
      departments, employees, areas, resellers, ictPeople, rentItems, companies, products, funds: fundSources,
      banks: names('bank'), branches: names('branch'), methods: names('expense_method'), mobiles: names('mobile_banking'),
    };
  }, [heads, departments, employees, areas, resellers, ictPeople, rentItems, companies, products, fundSources]);

  const effective = useMemo(() => (workflow ? normalizeAnswers(workflow, answers, data) : answers), [workflow, answers, data]);
  const expanded = useMemo(() => (workflow ? expandSteps(workflow, effective, data) : []), [workflow, effective, data]);
  const screens = useMemo(() => {
    const out: ExpandedStep[][] = [];
    for (const item of expanded) {
      if (item.step.together && !item.part && out.length) out[out.length - 1].push(item);
      else out.push([item]);
    }
    return out;
  }, [expanded]);
  const reviewIndex = screens.length + 1;
  const screenCount = selectedCategory ? screens.length + 2 : 1;
  const index = Math.min(stepIndex, screenCount - 1);
  const screen = index > 0 && index < reviewIndex ? screens[index - 1] : [];
  const isReview = Boolean(selectedCategory) && index === reviewIndex;
  const isCategory = index === 0;

  const total = workflow ? computeAmountPaisa(workflow, effective, data) : 0;
  const fundStep = workflow?.steps.find((step) => step.kind === 'fund');
  const selectedFund = fundStep ? activeFundSources.find((item) => item.id === answerText(effective, fundStep.key)) : undefined;
  const amountStep = workflow?.steps.find((step) => step.kind === 'amount');
  const payrollMode = workflow?.effect === 'salary' ? 'salary' : workflow?.effect === 'loan_issue' ? 'loan' : null;
  const payrollEmployeeId = workflow && payrollMode ? roleAnswer(workflow, effective, 'employee') : '';
  const payrollMonth = (workflow && roleAnswer(workflow, effective, 'month')) || txDate.slice(0, 7);
  const hasRentPrefill = amountStep?.prefill === 'rentAmount';
  const prefill = workflow && hasRentPrefill ? rentPrefillPaisa(workflow, effective, data) : 0;
  const rentTypeAnswer = workflow ? roleAnswer(workflow, effective, 'rentType') : '';

  useEffect(() => {
    if (!amountStep || !hasRentPrefill) return;
    setAnswers((current) => ({ ...current, [amountStep.key]: prefill ? fromPaisa(prefill) : '' }));
  }, [prefill, rentTypeAnswer, amountStep?.key, hasRentPrefill]);

  useEffect(() => { setError(''); const el = bodyRef.current?.querySelector<HTMLElement>('input:not([type=hidden]),select,textarea'); const timer = window.setTimeout(() => el?.focus({ preventScroll: true }), 20); return () => window.clearTimeout(timer); }, [index]);

  const clearDependents = (next: WorkflowAnswers, key: string, seen = new Set<string>()): WorkflowAnswers => {
    if (!workflow || seen.has(key)) return next;
    seen.add(key);
    let result = next;
    for (const step of workflow.steps) {
      if (step.filterBy?.step === key || step.showWhen?.step === key || (step.optionsFrom === 'rentTypes' && roleStep(workflow, 'rentItem')?.key === key)) {
        result = clearDependents({ ...result, [step.key]: '' }, step.key, seen);
      }
    }
    return result;
  };
  const setAnswer = (key: string, value: string | WorkflowLineInput[]) => setAnswers((current) => clearDependents({ ...current, [key]: value }, key));
  const setPart = (part: PaymentPart, value: string) => {
    setAnswers((current) => {
      if (part === 'payVia') return { ...current, payVia: value, bankName: '', bankBranch: '', method: '', mobileProvider: '' };
      return { ...current, [PART_ANSWER[part]]: value };
    });
  };

  const chooseCategory = (nextId: string) => {
    const next = activeCategories.find((item) => item.id === nextId);
    const base: WorkflowAnswers = {};
    const deptStep = next && roleStep(next.workflow, 'department');
    if (deptStep && initialDepartment && deptStep.source === 'departments' && departments.some((d) => d.active && norm(d.name) === norm(initialDepartment))) {
      base[deptStep.key] = departments.find((d) => norm(d.name) === norm(initialDepartment))!.name;
    }
    setCategoryId(nextId); setAnswers(base); setError(''); setStepIndex(next ? 1 : 0);
  };

  const validateScreen = (items: ExpandedStep[]): string => {
    if (!workflow) return '';
    for (const item of items) { const issue = stepError(workflow, item, effective, data); if (issue) return issue; }
    return '';
  };
  const goNext = () => { const issue = validateScreen(screen); if (issue) { setError(issue); return; } setError(''); setStepIndex(index + 1); };
  const goBack = () => { setError(''); if (index <= 0) onBackToType(); else setStepIndex(index - 1); };

  const handleFile = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]; event.target.value = '';
    if (!file) return;
    if (file.size > 10 * 1024 * 1024) { setError('Receipt file must be under 10 MB.'); return; }
    const reader = new FileReader(); reader.onload = () => { if (typeof reader.result === 'string') setReceipt({ name: file.name, data: reader.result }); }; reader.readAsDataURL(file);
  };

  const save = async () => {
    if (!workflow || !selectedCategory) return;
    for (let i = 0; i < screens.length; i += 1) {
      const issue = validateScreen(screens[i]);
      if (issue) { setError(issue); setStepIndex(i + 1); return; }
    }
    if (total <= 0) { setError('The amount must be greater than ৳0.00.'); return; }
    if (selectedFund && total > selectedFund.balancePaisa) { setError(`Not enough funds in ${selectedFund.name}. Available balance is ${formatBDT(selectedFund.balancePaisa)}.`); return; }
    setBusy(true); setError('');
    try {
      const remarksStep = workflow.steps.find((step) => step.kind === 'remarks');
      const saved = await createEntry({
        kind: 'expense', txDate, amount: fromPaisa(total), remarks: remarksStep ? answerText(effective, remarksStep.key) : '',
        fundSourceId: selectedFund?.id || '', category: selectedCategory.name, categoryId: selectedCategory.id, answers: effective, receipt,
      });
      onToast(`${saved.voucherNo} saved`); onSaved(saved); onDone?.();
    } catch (err: any) { setError(err?.message || 'Could not save the expense.'); }
    finally { setBusy(false); }
  };

  const choiceClass = (selected: boolean) => `min-h-12 rounded-xl border px-3 py-2 text-sm font-bold text-left transition-colors ${selected ? 'border-accent bg-accent/10 text-primary ring-2 ring-accent/20' : 'border-slate-200 dark:border-slate-700 bg-slate-50/50 dark:bg-slate-900/60 text-ink hover:border-accent/50'}`;
  const form = (children: React.ReactNode) => <form onSubmit={(event) => { event.preventDefault(); goNext(); }} className="space-y-3">{children}<div className="flex items-center gap-2 pt-1"><button type="button" onClick={goBack} className={SECONDARY}><ArrowLeft className="w-3.5 h-3.5" />Back</button><button type="submit" className={PRIMARY}>Next<ArrowRight className="w-3.5 h-3.5" /></button></div></form>;
  const backOnly = <button type="button" onClick={goBack} className={SECONDARY}><ArrowLeft className="w-3.5 h-3.5" />Back</button>;
  const advanceIf = (alone: boolean) => { if (alone) { setError(''); setStepIndex((i) => i + 1); } };

  const renderControl = (item: ExpandedStep, alone: boolean): React.ReactNode => {
    if (!workflow) return null;
    const { step, part } = item;
    if (part === 'payVia') {
      const channels = step.channels?.length ? step.channels : (['cash', 'bank', 'mobile'] as const);
      return <div className="grid grid-cols-3 gap-2">{channels.map((id) => <button key={id} type="button" onClick={() => { setPart('payVia', id); advanceIf(alone); }} className={choiceClass(answerText(effective, 'payVia') === id)}>{CHANNEL_LABEL[id]}</button>)}</div>;
    }
    if (part === 'method') {
      return <div className="space-y-2"><div className="grid grid-cols-2 sm:grid-cols-3 gap-2">{data.methods.map((name) => <button key={name} type="button" onClick={() => { setPart('method', name); advanceIf(alone); }} className={choiceClass(answerText(effective, 'method') === name)}>{name}</button>)}</div>{!data.methods.length && <p className="text-xs text-amber-600">Add bank methods in Admin → Expense → Bank Payment Methods.</p>}</div>;
    }
    if (part) {
      const list = part === 'bank' ? data.banks : part === 'branch' ? data.branches : data.mobiles;
      const placeholder = part === 'bank' ? 'Select bank' : part === 'branch' ? 'Select branch' : 'Select bKash, Nagad, Rocket...';
      return <ComboInput strict value={answerText(effective, PART_ANSWER[part])} onChange={(value) => setPart(part, value)} options={list} ariaLabel={PART_TITLE[part]} placeholder={placeholder} className={FIELD} />;
    }
    const value = answerText(effective, step.key);
    switch (step.kind) {
      case 'choice': {
        const options = stepOptions(workflow, step, effective, data);
        return <div className="space-y-2"><div className="grid grid-cols-2 gap-3">{options.map((option) => <button key={option.value} type="button" onClick={() => { setAnswer(step.key, option.value); advanceIf(alone); }} className={choiceClass(value === option.value)}>{option.label}</button>)}</div>{!options.length && <p className="text-xs text-amber-600">Nothing is available to choose here yet.</p>}</div>;
      }
      case 'lookup': {
        const options = stepOptions(workflow, step, effective, data);
        const selected = options.find((option) => option.value === value);
        const placeholder = step.filterBy && !answerText(effective, step.filterBy.step) ? 'Choose the earlier step first' : `Select ${step.label.toLowerCase()}`;
        return <ComboInput strict value={selected?.label || ''} onChange={(text) => setAnswer(step.key, options.find((option) => norm(option.label) === norm(text))?.value || '')} options={options.map((option) => option.label)} ariaLabel={step.label} placeholder={placeholder} className={FIELD} />;
      }
      case 'text': return <input value={value} onChange={(event) => setAnswer(step.key, event.target.value)} className={FIELD} aria-label={step.label} maxLength={500} />;
      case 'textarea': return <textarea value={value} onChange={(event) => setAnswer(step.key, event.target.value)} className={`${FIELD} h-24 py-2`} aria-label={step.label} maxLength={500} />;
      case 'number': return <input type="number" value={value} onChange={(event) => setAnswer(step.key, event.target.value)} className={FIELD} aria-label={step.label} />;
      case 'date': return <DatePicker value={value} onChange={(next) => setAnswer(step.key, next)} className={FIELD} ariaLabel={step.label} />;
      case 'month': return <MonthPicker value={value} onChange={(next) => setAnswer(step.key, next)} className={FIELD} ariaLabel={step.label} />;
      case 'remarks': return <input value={value} onChange={(event) => setAnswer(step.key, event.target.value)} maxLength={400} className={FIELD} placeholder={step.required === false ? 'Remarks (optional)' : 'Remarks'} aria-label={step.label} />;
      case 'amount': return <div className="space-y-2">{payrollMode && payrollEmployeeId && <EmployeePayrollCard employeeId={payrollEmployeeId} monthKey={payrollMonth} mode={payrollMode} onUseAmount={payrollMode === 'salary' ? (paisa) => setAnswer(step.key, fromPaisa(paisa)) : undefined} />}<input type="text" inputMode="decimal" value={value} onChange={(event) => setAnswer(step.key, sanitizePositiveAmountInput(event.target.value))} className={`${FIELD} font-mono font-extrabold text-lg`} placeholder="0.00" aria-label="Amount in taka" />{prefill > 0 && <p className="text-[11px] text-slate-500">Configured amount: {formatBDT(prefill)}. You may adjust the amount paid.</p>}{hasRentPrefill && prefill === 0 && rentTypeAnswer === 'urgent' && <p className="text-[11px] text-slate-500">Urgent / ad-hoc payment: enter the amount being paid.</p>}</div>;
      case 'fund': return !fundsLoaded ? <p className="text-xs text-slate-500">Loading fund sources...</p> : activeFundSources.length
        ? <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">{activeFundSources.map((fund) => <button key={fund.id} type="button" onClick={() => { setAnswer(step.key, fund.id); advanceIf(alone); }} className={choiceClass(value === fund.id)}><span className="block">{fund.name}</span><span className="block text-[10px] opacity-70">Available {formatBDT(fund.balancePaisa)}</span></button>)}</div>
        : <p className="rounded-xl border border-amber-200 bg-amber-50 dark:bg-amber-950/30 px-3 py-2 text-xs text-amber-700">No fund source is configured. Ask an admin to add one.</p>;
      case 'lineItems': {
        const lines = answerLines(effective, step.key);
        const rows = lines.length ? lines : [blankLine()];
        const computed = lineTotals(rows, data);
        const activeProducts = data.products.filter((p) => p.active);
        const update = (i: number, patch: Partial<WorkflowLineInput>) => setAnswer(step.key, rows.map((line, at) => (at === i ? { ...line, ...patch } : line)));
        return <div className="space-y-3">{rows.map((line, i) => {
          const product = activeProducts.find((p) => p.id === line.productId);
          return <div key={i} className="rounded-xl border border-slate-200 dark:border-slate-700 p-3 space-y-2.5">
            <div className="flex items-center justify-between"><span className="text-xs font-bold text-ink">Item {i + 1}</span><button type="button" onClick={() => setAnswer(step.key, rows.length > 1 ? rows.filter((_, at) => at !== i) : [blankLine()])} className="text-slate-400 hover:text-rose-500" aria-label="Remove item"><Trash2 className="w-3.5 h-3.5" /></button></div>
            <ComboInput strict value={product?.name || ''} onChange={(text) => update(i, { productId: activeProducts.find((p) => norm(p.name) === norm(text))?.id || '' })} options={activeProducts.map((p) => p.name)} ariaLabel={`Product ${i + 1}`} placeholder="Select product" className={FIELD} />
            <div className="grid grid-cols-2 gap-2">
              <label className="text-[11px] text-slate-500">Quantity<input type="number" min="1" step="1" value={line.quantity} onChange={(event) => update(i, { quantity: event.target.value })} className={FIELD} /></label>
              <label className="text-[11px] text-slate-500">Unit price (৳)<input type="text" inputMode="decimal" value={line.unitPrice} onChange={(event) => update(i, { unitPrice: sanitizePositiveAmountInput(event.target.value) })} className={FIELD} placeholder="0.00" /></label>
            </div>
            <div className="flex justify-between text-xs"><span className="text-slate-500">Unit: {product?.unit || '—'}</span><span className="font-bold tabular-nums">Line total: {formatBDT(computed[i]?.totalPaisa || 0)}</span></div>
          </div>;
        })}
          <button type="button" onClick={() => setAnswer(step.key, [...rows, blankLine()])} className={SECONDARY}><Plus className="w-3.5 h-3.5" />Add another item</button>
          <div className="rounded-xl bg-slate-50 dark:bg-slate-900 p-3 flex items-center justify-between"><span className="text-xs font-semibold text-slate-500">Total (paid in full)</span><span className="text-lg font-extrabold tabular-nums text-ink">{formatBDT(total)}</span></div>
        </div>;
      }
      default: return null;
    }
  };

  const isButtonScreen = (items: ExpandedStep[]) => items.length === 1 && (items[0].part === 'payVia' || items[0].part === 'method' || items[0].step.kind === 'fund' || (items[0].step.kind === 'choice' && !items[0].part));

  const titleOf = (items: ExpandedStep[]) => (items[0].part ? PART_TITLE[items[0].part] : items[0].step.label);
  const hintOf = (items: ExpandedStep[]) => (items[0].part ? '' : items[0].step.help || '');

  const reviewRows = workflow && selectedCategory ? [
    { id: 'category', label: 'Expense category', value: selectedCategory.name },
    ...describeAnswers(workflow, effective, data),
    { id: 'total', label: 'Total amount', value: total > 0 ? formatBDT(total) : '' },
  ] : [];

  const body = (() => {
    if (isCategory) {
      return <div className="space-y-3"><ComboInput strict value={categoryText ?? selectedCategory?.name ?? ''} onChange={(text) => { const match = activeCategories.find((item) => norm(item.name) === norm(text)); if (match) { setCategoryText(null); chooseCategory(match.id); } else setCategoryText(text); }} options={activeCategories.map((item) => item.name)} ariaLabel="Expense category" placeholder={categoriesLoaded ? 'Select an expense category' : 'Loading expense categories...'} className={FIELD} />{categoriesLoaded && !activeCategories.length && <p className="text-xs text-amber-600">No active expense categories. Ask an admin to add one under Admin → Expense Categories.</p>}<button type="button" onClick={onBackToType} className={SECONDARY}><ArrowLeft className="w-3.5 h-3.5" />Back to Income / Expense</button></div>;
    }
    if (isReview) {
      return <div className="space-y-3"><div className="rounded-xl border border-slate-200 dark:border-slate-700 divide-y divide-slate-100 dark:divide-slate-800 overflow-hidden bg-slate-50/40 dark:bg-slate-900/40">{reviewRows.map((row, i) => <div key={`${row.id}-${i}`} className="flex items-start gap-3 px-3.5 py-2.5 text-sm"><span className="w-28 shrink-0 text-xs font-semibold text-slate-500">{row.label}</span><span className="min-w-0 flex-1 break-words text-xs font-semibold text-ink">{row.value}</span></div>)}<div className="flex items-center gap-3 px-3.5 py-2.5"><span className="w-28 shrink-0 text-xs font-semibold text-slate-500">Date</span><DatePicker value={txDate} onChange={setTxDate} required className="h-9 px-2.5 text-sm font-semibold text-ink bg-surface border border-slate-200 dark:border-slate-700 rounded-lg" ariaLabel="Expense date" /></div><div className="flex flex-wrap items-center gap-2 px-3.5 py-2.5"><span className="w-28 shrink-0 text-xs font-semibold text-slate-500">Receipt</span><span className="flex-1 min-w-0 truncate text-xs text-slate-500">{receipt?.name || 'Optional'}</span><button type="button" onClick={() => setCameraOpen(true)} className="h-8 px-2.5 rounded-lg border border-accent-border bg-accent-soft text-xs font-semibold text-primary inline-flex items-center gap-1.5"><Camera className="w-3.5 h-3.5" />Photo</button><label className="h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-surface text-xs font-semibold text-ink inline-flex items-center gap-1.5 cursor-pointer"><Paperclip className="w-3.5 h-3.5" />Attach<input type="file" accept="image/jpeg,image/png,application/pdf" onChange={handleFile} className="hidden" /></label></div></div><div className="flex items-center gap-2">{backOnly}<button type="button" onClick={() => void save()} disabled={busy} className={PRIMARY}><Check className="w-3.5 h-3.5" />{busy ? 'Saving...' : `Save ${formatBDT(total)}`}</button></div></div>;
    }
    if (!screen.length) return null;
    if (isButtonScreen(screen)) return <div className="space-y-3">{renderControl(screen[0], true)}{backOnly}</div>;
    return form(<div className="space-y-3">{screen.map((item) => { const Wrap = item.step.kind === 'lineItems' ? 'div' : 'label'; return <Wrap key={item.id} className="block space-y-1 text-xs font-medium text-slate-500">{screen.length > 1 && <span>{item.part ? PART_TITLE[item.part] : item.step.label}</span>}{renderControl(item, false)}</Wrap>; })}</div>);
  })();

  const heading = isCategory ? 'Choose the expense category' : isReview ? 'Review and save' : screen.length ? titleOf(screen) : '';
  const hint = isCategory ? 'Choose from the categories configured by an administrator. New categories appear here automatically.' : isReview ? '' : screen.length ? hintOf(screen) : '';

  const content = <div className={`${SURFACE} w-full ${fullViewport ? 'max-w-2xl p-5 sm:p-7' : 'max-w-none p-6 sm:p-9'} space-y-4`}>
    <div className="flex items-center justify-between gap-3"><div><div className={`${fullViewport ? 'text-xs' : 'text-sm'} font-bold text-ink`}>New Expense</div><div className="text-[11px] text-slate-500">Step {index + 1} of {screenCount}</div></div><button type="button" onClick={onCancel || onBackToType} aria-label="Close" className="w-8 h-8 grid place-items-center rounded-lg text-slate-400 hover:text-ink hover:bg-slate-100 dark:hover:bg-slate-800"><X className="w-4 h-4" /></button></div>
    <div className="h-1 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden"><div className="h-full bg-accent transition-all" style={{ width: `${((index + 1) / screenCount) * 100}%` }} /></div>
    {error && <div role="alert" className="rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/60 px-3.5 py-2.5 text-xs text-rose-700 dark:text-rose-300">{error}</div>}
    <div ref={bodyRef} className="space-y-3"><h3 className={`${fullViewport ? 'text-lg' : 'text-lg sm:text-xl'} font-bold text-ink`}>{heading}</h3>{hint && <p className="text-xs text-slate-500 dark:text-slate-400">{hint}</p>}{body}</div>
  </div>;
  if (fullViewport) return <div className="flex flex-col h-full w-full bg-canvas"><header className="shrink-0 bg-surface border-b border-slate-200 dark:border-slate-800 px-5 sm:px-8 h-16 flex items-center justify-between"><span className="text-sm font-extrabold text-ink">New Expense</span><button type="button" onClick={onCancel || onBackToType} className="h-9 px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-ink inline-flex items-center gap-1"><X className="w-4 h-4" />Close</button></header><div className="flex-1 min-h-0 overflow-y-auto px-4 sm:px-8 py-6 sm:py-12 flex items-start justify-center">{content}</div><CameraCaptureModal isOpen={cameraOpen} onClose={() => setCameraOpen(false)} onCapture={setReceipt} /></div>;
  return <><div className="w-full">{content}</div><CameraCaptureModal isOpen={cameraOpen} onClose={() => setCameraOpen(false)} onCapture={setReceipt} /></>;
};
