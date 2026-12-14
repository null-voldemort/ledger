import React, { useEffect, useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, Check, Plus, RotateCcw, Trash2 } from 'lucide-react';
import type { ExpenseCategory } from '../types';
import {
  WORKFLOW_EFFECTS, WORKFLOW_KINDS, WORKFLOW_ROLES, WORKFLOW_SOURCES,
  type ExpenseWorkflow, type WorkflowChannel, type WorkflowEffect, type WorkflowOption, type WorkflowRole, type WorkflowSource, type WorkflowStep, type WorkflowStepKind,
} from '../utils/workflow';
import { Select } from './Select';

interface Props {
  category: ExpenseCategory;
  isAdmin: boolean;
  onSave: (workflow: ExpenseWorkflow | null) => Promise<void>;
}

const inputClass = 'h-9 min-w-0 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-surface dark:bg-slate-900 px-3 text-xs text-ink focus:outline-none focus:border-accent';
const buttonClass = 'h-9 px-3 rounded-lg bg-primary text-on-primary text-xs font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-50';
const ghostClass = 'h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-[11px] font-semibold text-slate-600 dark:text-slate-300 inline-flex items-center gap-1 disabled:opacity-40';
const labelClass = 'block space-y-1 text-[10px] font-semibold text-slate-500';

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
const ROLE_HINTS: Record<WorkflowRole, string> = {
  department: 'The ledger records the expense against this office.',
  employee: 'The ledger payee is this employee. Needed for salary and loan.',
  ictPerson: 'The ledger payee is this ICT Division person (not an employee).',
  area: 'The ledger department becomes "Area: …".',
  reseller: 'The ledger payee is this reseller.',
  rentItem: 'The ledger office and payee come from this rent item.',
  rentType: 'Regular or urgent. Only asked when the rent item has both amounts.',
  month: 'The month this payment belongs to (salary or rent month).',
  billMonth: 'The month printed on the bill.',
  company: 'The ledger payee is this supplier.',
  invoiceNo: 'Stored as the supplier invoice number.',
  invoiceDate: 'Stored as the supplier invoice date.',
  division: 'Choices must be ict_division and reseller.',
  lineItems: 'The items bought. Their total becomes the amount.',
  payee: 'The ledger payee is this answer.',
};
const CHANNELS: Array<[WorkflowChannel, string]> = [['cash', 'Cash'], ['bank', 'Bank'], ['mobile', 'Mobile Banking']];
const REQUIRED_KINDS: WorkflowStepKind[] = ['text', 'textarea', 'number', 'date', 'month', 'choice', 'lookup', 'remarks'];

const deriveKey = (label: string) => label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40) || 'step';
const uniqueKey = (label: string, taken: Set<string>) => {
  let base = deriveKey(label);
  if (!/^[a-z]/.test(base)) base = `step_${base}`;
  let key = base.slice(0, 40);
  let n = 2;
  while (taken.has(key)) key = `${base.slice(0, 36)}_${n++}`;
  return key;
};
const optionsToText = (options: WorkflowOption[] = []) => options.map((o) => (o.value === o.label ? o.label : `${o.value} = ${o.label}`)).join('\n');
const textToOptions = (text: string): WorkflowOption[] => text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean).map((line) => {
  const at = line.indexOf('=');
  if (at > 0) return { value: line.slice(0, at).trim(), label: line.slice(at + 1).trim() };
  return { value: line, label: line };
}).filter((o) => o.value && o.label);

function describeStep(step: WorkflowStep, steps: WorkflowStep[]): string {
  const ref = (key: string) => steps.find((s) => s.key === key)?.label || key;
  let text = '';
  switch (step.kind) {
    case 'lookup': text = `Pick from ${step.source ? WORKFLOW_SOURCES[step.source].replace(/ \(.*\)$/, '') : 'a list'}${step.filterBy ? `, only those matching “${ref(step.filterBy.step)}”` : ''}`; break;
    case 'choice': text = step.optionsFrom === 'rentTypes' ? 'Choose regular or urgent (skipped when the office has only one)' : `Choose: ${(step.options || []).map((o) => o.label).join(' / ') || '—'}`; break;
    case 'lineItems': text = 'Add item rows (product, quantity, unit price); the total becomes the amount'; break;
    case 'payment': text = `Payment channel: ${(step.channels || ['cash', 'bank', 'mobile']).join(' / ')}${(step.channels || ['bank']).includes('bank') ? '; bank adds bank, branch and method' : ''}${(step.channels || ['mobile']).includes('mobile') ? '; mobile adds the service' : ''}`; break;
    case 'fund': text = 'Choose the fund source (balance is checked)'; break;
    case 'amount': text = step.prefill === 'rentAmount' ? 'Enter the amount (starts from the rent item’s configured amount)' : 'Enter the amount'; break;
    default: text = WORKFLOW_KINDS[step.kind];
  }
  const when = step.showWhen ? ` — only when “${ref(step.showWhen.step)}” ${step.showWhen.equals?.length ? `is ${step.showWhen.equals.join(' or ')}` : 'is answered'}` : '';
  return `${step.label}: ${text}${when}${step.required === false ? ' (optional)' : ''}`;
}

const OptionsEditor: React.FC<{ value: WorkflowOption[]; disabled: boolean; onChange: (options: WorkflowOption[]) => void }> = ({ value, disabled, onChange }) => {
  const [text, setText] = useState(optionsToText(value));
  return (
    <textarea
      className={`${inputClass} h-20 py-2`} disabled={disabled} value={text}
      onChange={(event) => { setText(event.target.value); onChange(textToOptions(event.target.value)); }}
      placeholder={'One choice per line.\nUse "value = Label" to store a different value.'}
    />
  );
};

export const WorkflowBuilder: React.FC<Props> = ({ category, isAdmin, onSave }) => {
  const [draft, setDraft] = useState<ExpenseWorkflow>(category.workflow);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const builtin = category.systemKey !== 'custom';
  const editable = isAdmin && !busy;

  useEffect(() => { setDraft(category.workflow); setError(''); setSaved(false); }, [category.id, category.updatedAt]);

  const dirty = useMemo(() => JSON.stringify(draft) !== JSON.stringify(category.workflow), [draft, category.workflow]);
  const steps = draft.steps;
  const touch = (next: ExpenseWorkflow) => { setDraft(next); setSaved(false); };
  const setSteps = (next: WorkflowStep[]) => touch({ ...draft, steps: next });
  const patch = (index: number, change: Partial<WorkflowStep>) => setSteps(steps.map((s, i) => (i === index ? { ...s, ...change } : s)));
  const clear = (index: number, ...keys: Array<keyof WorkflowStep>) => setSteps(steps.map((s, i) => {
    if (i !== index) return s;
    const copy = { ...s };
    for (const key of keys) delete copy[key];
    return copy;
  }));
  const move = (index: number, dir: -1 | 1) => {
    const to = index + dir;
    if (to < 0 || to >= steps.length) return;
    const next = [...steps];
    [next[index], next[to]] = [next[to], next[index]];
    setSteps(next);
  };
  const remove = (index: number) => {
    const gone = steps[index].key;
    setSteps(steps.filter((_, i) => i !== index).map((s) => {
      const copy = { ...s };
      if (copy.filterBy?.step === gone) delete copy.filterBy;
      if (copy.showWhen?.step === gone) delete copy.showWhen;
      return copy;
    }));
  };
  const add = () => {
    const label = 'New step';
    setSteps([...steps, { key: uniqueKey(label, new Set(steps.map((s) => s.key))), label, kind: 'text' }]);
  };
  const changeKind = (index: number, kind: WorkflowStepKind) => {
    const current = steps[index];
    const next: WorkflowStep = { key: current.key, label: current.label, kind };
    if (current.help) next.help = current.help;
    if (current.together) next.together = true;
    if (current.showWhen) next.showWhen = current.showWhen;
    if (kind === 'remarks') next.required = false;
    else if (current.required === false && REQUIRED_KINDS.includes(kind)) next.required = false;
    if (kind === 'lookup') next.source = 'departments';
    if (kind === 'choice') next.options = [];
    if (kind === 'lineItems') next.source = 'products';
    if (kind === 'payment') next.channels = ['cash', 'bank', 'mobile'];
    setSteps(steps.map((s, i) => (i === index ? next : s)));
  };
  const changeSource = (index: number, source: WorkflowSource) => {
    const copy: WorkflowStep = { ...steps[index], source };
    delete copy.filterBy;
    delete copy.role;
    setSteps(steps.map((s, i) => (i === index ? copy : s)));
  };
  const rolesFor = (index: number): WorkflowRole[] => {
    const step = steps[index];
    const used = new Set(steps.filter((_, i) => i !== index).map((s) => s.role).filter(Boolean));
    return (Object.keys(ROLE_RULES) as WorkflowRole[]).filter((role) => {
      const rule = ROLE_RULES[role];
      return rule.kinds.includes(step.kind) && (!rule.source || step.source === rule.source) && !used.has(role);
    });
  };
  const narrowChoices = (index: number): Array<{ key: string; label: string }> => {
    const step = steps[index];
    const parentSource = step.source === 'employees' ? 'departments' : step.source === 'ictPeople' ? 'ictDepartments' : step.source === 'resellers' ? 'areas' : '';
    if (!parentSource) return [];
    return steps.slice(0, index).filter((s) => s.kind === 'lookup' && s.source === parentSource).map((s) => ({ key: s.key, label: s.label }));
  };

  const problems = useMemo(() => {
    const out: string[] = [];
    steps.forEach((step, index) => {
      const before = new Set(steps.slice(0, index).map((s) => s.key));
      if (step.showWhen && !before.has(step.showWhen.step)) out.push(`“${step.label}” depends on a step that is not above it.`);
      if (step.filterBy && !before.has(step.filterBy.step)) out.push(`“${step.label}” is narrowed by a step that is not above it.`);
    });
    return out;
  }, [steps]);

  const submit = async (workflow: ExpenseWorkflow | null) => {
    if (!isAdmin || busy) return;
    setBusy(true); setError('');
    try {
      const cleaned = workflow && {
        ...workflow,
        ...(workflow.ledger && (workflow.ledger.department || workflow.ledger.counterparty) ? {} : { ledger: undefined }),
      };
      await onSave(cleaned);
      setSaved(true);
    } catch (err: any) {
      setError(err?.message || 'Could not save this workflow.');
    } finally { setBusy(false); }
  };

  const setLedger = (key: 'department' | 'counterparty', value: string) => touch({ ...draft, ledger: { ...draft.ledger, [key]: value } });
  const fixedChannels = (step: WorkflowStep) => step.channels || ['cash', 'bank', 'mobile'];

  return (
    <div className="space-y-3">
      <div className="rounded-lg border border-slate-200 dark:border-slate-700 p-2.5 space-y-2">
        <div className="text-[11px] font-bold text-ink">What happens when this expense is saved</div>
        <label className={labelClass}>
          Effect
          <Select className={inputClass} disabled={!editable || builtin} value={draft.effect} onChange={(e) => touch({ ...draft, effect: e.target.value as WorkflowEffect })} aria-label="Effect on save">
            {(Object.keys(WORKFLOW_EFFECTS) as WorkflowEffect[]).map((key) => <option key={key} value={key}>{WORKFLOW_EFFECTS[key]}</option>)}
          </Select>
        </label>
        {builtin && <p className="text-[10px] text-slate-500">Built-in categories keep their effect. Add a new category to use a different one.</p>}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <label className={labelClass}>Fixed ledger department (optional)<input className={inputClass} disabled={!editable} value={draft.ledger?.department || ''} onChange={(e) => setLedger('department', e.target.value)} placeholder="Leave empty to use the department step" /></label>
          <label className={labelClass}>Fixed ledger payee (optional)<input className={inputClass} disabled={!editable} value={draft.ledger?.counterparty || ''} onChange={(e) => setLedger('counterparty', e.target.value)} placeholder="Leave empty to use the answers" /></label>
        </div>
      </div>

      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div className="text-[11px] font-bold text-ink">Steps ({steps.length})</div>
          {isAdmin && <button type="button" disabled={!editable || steps.length >= 40} onClick={add} className={ghostClass}><Plus className="w-3 h-3" />Add step</button>}
        </div>
        {steps.map((step, index) => {
          const roles = rolesFor(index);
          const narrow = narrowChoices(index);
          const earlier = steps.slice(0, index);
          return (
            <div key={step.key} className="rounded-lg bg-slate-50 dark:bg-slate-900 p-2.5 space-y-2">
              <div className="flex items-center gap-2">
                <span className="w-5 h-5 shrink-0 rounded-full bg-accent/10 text-primary text-[10px] font-bold grid place-items-center">{index + 1}</span>
                <input className={inputClass} disabled={!editable} value={step.label} onChange={(e) => patch(index, { label: e.target.value })} aria-label={`Step ${index + 1} label`} />
                {isAdmin && <>
                  <button type="button" disabled={!editable || index === 0} onClick={() => move(index, -1)} className={ghostClass} aria-label="Move up"><ArrowUp className="w-3 h-3" /></button>
                  <button type="button" disabled={!editable || index === steps.length - 1} onClick={() => move(index, 1)} className={ghostClass} aria-label="Move down"><ArrowDown className="w-3 h-3" /></button>
                  <button type="button" disabled={!editable} onClick={() => remove(index)} className={`${ghostClass} hover:text-rose-500`} aria-label="Delete step"><Trash2 className="w-3 h-3" /></button>
                </>}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <label className={labelClass}>
                  Type
                  <Select className={inputClass} disabled={!editable} value={step.kind} onChange={(e) => changeKind(index, e.target.value as WorkflowStepKind)} aria-label="Step type">
                    {(Object.keys(WORKFLOW_KINDS) as WorkflowStepKind[]).map((kind) => <option key={kind} value={kind}>{WORKFLOW_KINDS[kind]}</option>)}
                  </Select>
                </label>
                {step.kind === 'lookup' && (
                  <label className={labelClass}>
                    List comes from
                    <Select className={inputClass} disabled={!editable} value={step.source || ''} onChange={(e) => changeSource(index, e.target.value as WorkflowSource)} aria-label="List source">
                      {(Object.keys(WORKFLOW_SOURCES) as WorkflowSource[]).map((source) => <option key={source} value={source}>{WORKFLOW_SOURCES[source]}</option>)}
                    </Select>
                  </label>
                )}
                {step.kind === 'lookup' && narrow.length > 0 && (
                  <label className={labelClass}>
                    Narrow the list by
                    <Select
                      className={inputClass} disabled={!editable} value={step.filterBy?.step || ''} aria-label="Narrow by"
                      onChange={(e) => (e.target.value ? patch(index, { filterBy: { step: e.target.value, match: step.source === 'resellers' ? 'area' : 'department' } }) : clear(index, 'filterBy'))}
                    >
                      <option value="">Show the whole list</option>
                      {narrow.map((n) => <option key={n.key} value={n.key}>{step.source === 'employees' || step.source === 'ictPeople' ? `Only people in “${n.label}”` : `Only resellers in “${n.label}”`}</option>)}
                    </Select>
                  </label>
                )}
                {roles.length > 0 && (
                  <label className={labelClass}>
                    Meaning for the ledger
                    <Select className={inputClass} disabled={!editable} value={step.role || ''} onChange={(e) => (e.target.value ? patch(index, { role: e.target.value as WorkflowRole }) : clear(index, 'role'))} aria-label="Meaning">
                      <option value="">Just record the answer</option>
                      {roles.map((role) => <option key={role} value={role}>{WORKFLOW_ROLES[role]}</option>)}
                    </Select>
                  </label>
                )}
                {step.role && !roles.includes(step.role) && (
                  <label className={labelClass}>
                    Meaning for the ledger
                    <Select className={inputClass} disabled={!editable} value={step.role} onChange={(e) => (e.target.value ? patch(index, { role: e.target.value as WorkflowRole }) : clear(index, 'role'))} aria-label="Meaning">
                      <option value="">Just record the answer</option>
                      <option value={step.role}>{WORKFLOW_ROLES[step.role]}</option>
                      {roles.map((role) => <option key={role} value={role}>{WORKFLOW_ROLES[role]}</option>)}
                    </Select>
                  </label>
                )}
              </div>
              {step.role && <p className="text-[10px] text-slate-500">{WORKFLOW_ROLES[step.role]}: {ROLE_HINTS[step.role]}</p>}
              {step.kind === 'choice' && (
                <div className="space-y-1.5">
                  <label className="text-[10px] text-slate-500 inline-flex items-center gap-1.5">
                    <input type="checkbox" disabled={!editable} checked={step.optionsFrom === 'rentTypes'} onChange={(e) => (e.target.checked ? setSteps(steps.map((s, i) => { if (i !== index) return s; const { options: _o, ...rest } = s; return { ...rest, optionsFrom: 'rentTypes' as const }; })) : setSteps(steps.map((s, i) => { if (i !== index) return s; const { optionsFrom: _f, ...rest } = s; return { ...rest, options: [] }; })))} />
                    Offer regular / urgent from the chosen rent item
                  </label>
                  {step.optionsFrom !== 'rentTypes' && <OptionsEditor key={step.key} value={step.options || []} disabled={!editable} onChange={(options) => patch(index, { options })} />}
                </div>
              )}
              {step.kind === 'payment' && (
                <div className="flex flex-wrap gap-3">
                  {CHANNELS.map(([channel, label]) => (
                    <label key={channel} className="text-[10px] text-slate-500 inline-flex items-center gap-1.5">
                      <input
                        type="checkbox" disabled={!editable} checked={fixedChannels(step).includes(channel)}
                        onChange={(e) => {
                          const current = fixedChannels(step);
                          const next = e.target.checked ? [...current, channel] : current.filter((c) => c !== channel);
                          if (next.length) patch(index, { channels: CHANNELS.map(([c]) => c).filter((c) => next.includes(c)) });
                        }}
                      />
                      {label}
                    </label>
                  ))}
                  <span className="text-[10px] text-slate-400">One channel means it is chosen automatically.</span>
                </div>
              )}
              {step.kind === 'amount' && (
                <label className="text-[10px] text-slate-500 inline-flex items-center gap-1.5">
                  <input type="checkbox" disabled={!editable} checked={step.prefill === 'rentAmount'} onChange={(e) => (e.target.checked ? patch(index, { prefill: 'rentAmount' }) : clear(index, 'prefill'))} />
                  Start from the configured amount of the chosen rent item
                </label>
              )}
              <div className="grid grid-cols-1 sm:grid-cols-[1fr_1fr] gap-2">
                <label className={labelClass}>
                  Show only when
                  <Select
                    className={inputClass} disabled={!editable || earlier.length === 0} value={step.showWhen?.step || ''} aria-label="Show only when"
                    onChange={(e) => (e.target.value ? patch(index, { showWhen: { step: e.target.value, ...(step.showWhen?.equals?.length ? { equals: step.showWhen.equals } : {}) } }) : clear(index, 'showWhen'))}
                  >
                    <option value="">Always ask</option>
                    {earlier.filter((s) => ['choice', 'lookup', 'text', 'month', 'date', 'number'].includes(s.kind)).map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
                  </Select>
                </label>
                {step.showWhen && (
                  <label className={labelClass}>
                    …is one of (comma separated; empty = is answered)
                    <input
                      className={inputClass} disabled={!editable} defaultValue={(step.showWhen.equals || []).join(', ')} key={`${step.key}-${step.showWhen.step}`}
                      onChange={(e) => {
                        const equals = e.target.value.split(/[,\n]/).map((v) => v.trim()).filter(Boolean);
                        patch(index, { showWhen: { step: step.showWhen!.step, ...(equals.length ? { equals } : {}) } });
                      }}
                      placeholder="e.g. urgent, reseller"
                    />
                  </label>
                )}
              </div>
              <label className={labelClass}>Hint shown under the question (optional)<input className={inputClass} disabled={!editable} value={step.help || ''} onChange={(e) => (e.target.value ? patch(index, { help: e.target.value }) : clear(index, 'help'))} /></label>
              <div className="flex flex-wrap gap-4">
                {REQUIRED_KINDS.includes(step.kind) && (
                  <label className="text-[10px] text-slate-500 inline-flex items-center gap-1.5">
                    <input type="checkbox" disabled={!editable} checked={step.required !== false} onChange={(e) => (e.target.checked ? clear(index, 'required') : patch(index, { required: false }))} />
                    Required
                  </label>
                )}
                {index > 0 && (
                  <label className="text-[10px] text-slate-500 inline-flex items-center gap-1.5">
                    <input type="checkbox" disabled={!editable} checked={Boolean(step.together)} onChange={(e) => (e.target.checked ? patch(index, { together: true }) : clear(index, 'together'))} />
                    Same screen as the step above
                  </label>
                )}
              </div>
            </div>
          );
        })}
      </div>

      <div className="rounded-lg border border-slate-200 dark:border-slate-700 p-2.5 space-y-1.5">
        <div className="text-[11px] font-bold text-ink">What the person will be asked</div>
        <ol className="list-decimal pl-4 space-y-0.5 text-[11px] text-slate-600 dark:text-slate-300">
          {steps.map((step) => <li key={step.key}>{describeStep(step, steps)}</li>)}
        </ol>
        <p className="text-[10px] text-slate-400">{WORKFLOW_EFFECTS[draft.effect]}. The same rules are checked again on the server when an entry is saved.</p>
      </div>

      {problems.map((problem) => <div key={problem} className="rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 px-3 py-2 text-[11px] text-amber-700 dark:text-amber-300">{problem}</div>)}
      {error && <div role="alert" className="rounded-lg bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">{error}</div>}
      {isAdmin && (
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className={buttonClass} disabled={!editable || !dirty} onClick={() => void submit(draft)}><Check className="w-3.5 h-3.5" />Save workflow</button>
          <button type="button" className={ghostClass} disabled={!editable} onClick={() => { if (window.confirm(builtin ? 'Restore the default steps for this built-in category?' : 'Reset this category to its basic steps?')) void submit(null); }}><RotateCcw className="w-3 h-3" />{builtin ? 'Reset to default' : 'Reset'}</button>
          {dirty && <button type="button" className={ghostClass} disabled={busy} onClick={() => { setDraft(category.workflow); setError(''); }}>Discard changes</button>}
          {saved && !dirty && <span className="text-[11px] font-semibold text-emerald-600">Saved</span>}
        </div>
      )}
    </div>
  );
};
