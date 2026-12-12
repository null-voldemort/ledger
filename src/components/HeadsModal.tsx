import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import { ComboInput } from './ComboInput';
import { ConfirmDialog } from './ConfirmDialog';
import { ArrowDownLeft, ArrowUpRight, Check, Edit3, Landmark, Layers3, Plus, SlidersHorizontal, Trash2, X } from 'lucide-react';
import type { DepartmentRecord, LedgerHead } from '../types';
import { deleteDepartment, deleteHead, renameDepartment, renameHead, saveDepartment, saveHead } from '../utils/cloud';
import { ScrollLock } from './ScrollLock';
import { FundSourcesPanel } from './FundSourcesPanel';

type MasterSection = 'income' | 'expense' | 'shared' | 'funds';
type MasterKind = LedgerHead['kind'] | 'department';

const SECTION_OPTIONS: Record<MasterSection, { value: MasterKind; label: string }[]> = {
  income: [
    { value: 'income', label: 'Income Channel' },
    { value: 'income_method', label: 'Income Method' },
    { value: 'source', label: 'Received From' },
  ],
  expense: [
    { value: 'department', label: 'Office / Project' },
    { value: 'category', label: 'Expense Category' },
    { value: 'expense_method', label: 'Bank Method' },
    { value: 'mobile_banking', label: 'Mobile Banking' },
    { value: 'payee', label: 'Paid To / Vendor' },
  ],
  shared: [
    { value: 'bank', label: 'Bank' },
    { value: 'branch', label: 'Branch' },
  ],
  funds: [],
};

const SECTION_META: Record<MasterSection, { title: string; subtitle: string }> = {
  income: { title: 'Income setup', subtitle: 'Configure income channels, senders, and receiving methods independently.' },
  expense: { title: 'Expense setup', subtitle: 'Configure the offices and projects used in entries, then manage expense categories, vendors, bank methods, and mobile banking.' },
  shared: { title: 'Shared lists', subtitle: 'Manage reference lists used across Income and Expense entries.' },
  funds: { title: 'Fund sources', subtitle: 'Add the funds that money comes into or is paid from. Every entry is recorded against one.' },
};

interface Props {
  isOpen: boolean;
  onClose: () => void;
  heads: LedgerHead[];
  departments: DepartmentRecord[];
  isAdmin: boolean;
  onChanged: () => void;
  onDepartmentsChanged: () => void;
  onToast: (msg: string) => void;
  embedded?: boolean;
}

export const HeadsModal: React.FC<Props> = ({
  isOpen,
  onClose,
  heads,
  departments,
  isAdmin,
  onChanged,
  onDepartmentsChanged,
  onToast,
  embedded = false,
}) => {
  const [section, setSection] = useState<MasterSection>('income');
  const [kind, setKind] = useState<MasterKind>('income');
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingKind, setEditingKind] = useState<'head' | 'department'>('head');
  const [editName, setEditName] = useState('');
  const [editDesc, setEditDesc] = useState('');
  const [busy, setBusy] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<
    { type: 'head'; head: LedgerHead } | { type: 'department'; department: DepartmentRecord } | null
  >(null);
  const [error, setError] = useState('');

  if (!isOpen) return null;

  const changeSection = (next: MasterSection) => {
    setSection(next);
    if (SECTION_OPTIONS[next].length) setKind(SECTION_OPTIONS[next][0].value);
    setName('');
    setDescription('');
    setError('');
    setEditingId(null);
  };

  const changeKind = (next: MasterKind) => {
    setKind(next);
    setName('');
    setDescription('');
    setError('');
  };

  const incomeHeads = heads.filter((h) => h.kind === 'income');
  const mobileBankingHeads = heads.filter((h) => h.kind === 'mobile_banking');
  const bankHeads = heads.filter((h) => h.kind === 'bank');
  const branchHeads = heads.filter((h) => h.kind === 'branch');
  const categoryHeads = heads.filter((h) => h.kind === 'category');
  const payeeHeads = heads.filter((h) => h.kind === 'payee');
  const sourceHeads = heads.filter((h) => h.kind === 'source');
  const incomeMethodHeads = heads.filter((h) => h.kind === 'income_method');
  const expenseMethodHeads = heads.filter((h) => h.kind === 'expense_method');

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin || !kind || !name.trim()) return;
    setBusy(true);
    setError('');
    try {
      // Re-adding an existing name keeps its stored description.
      const same = (x: { name: string }) => x.name.trim().toLowerCase() === name.trim().toLowerCase();
      const keep = (kind === 'department' ? departments.find(same) : heads.filter((x) => x.kind === kind).find(same))?.description || description.trim();
      if (kind === 'department') {
        await saveDepartment({ name: name.trim(), description: keep, active: true });
        onDepartmentsChanged();
      } else {
        await saveHead({ kind, name: name.trim(), description: keep, active: true });
        onChanged();
      }
      setName('');
      setDescription('');
      onToast(`${name.trim()} saved`);
    } catch (err: any) {
      setError(err?.message || 'Could not save entry.');
    } finally {
      setBusy(false);
    }
  };

  const toggleHeadActive = async (h: LedgerHead) => {
    if (!isAdmin) return;
    setBusy(true);
    try {
      await saveHead({ kind: h.kind, name: h.name, description: h.description || '', active: !h.active });
      onChanged();
      onToast(`${h.name} ${!h.active ? 'activated' : 'archived'}`);
    } catch (err: any) {
      setError(err?.message || 'Could not update.');
    } finally {
      setBusy(false);
    }
  };

  const toggleDeptActive = async (d: DepartmentRecord) => {
    if (!isAdmin) return;
    setBusy(true);
    try {
      await saveDepartment({ name: d.name, description: d.description || '', active: !d.active });
      onDepartmentsChanged();
      onToast(`${d.name} ${!d.active ? 'activated' : 'archived'}`);
    } catch (err: any) {
      setError(err?.message || 'Could not update department.');
    } finally {
      setBusy(false);
    }
  };

  const labelFor = (h: LedgerHead) =>
    ({ income: 'income channel', income_category: 'income category', income_method: 'income method', expense_method: 'bank method', mobile_banking: 'mobile banking service', bank: 'bank', branch: 'branch', category: 'expense category', payee: 'payee / vendor', source: 'sender / received-from entry' } as Record<string, string>)[h.kind] || 'item';

  const handleDeleteHead = (h: LedgerHead) => {
    if (!isAdmin || busy) return;
    setPendingDelete({ type: 'head', head: h });
  };

  const runDeleteHead = async (h: LedgerHead) => {
    if (!isAdmin || busy) return;
    setBusy(true);
    setError('');
    try {
      await deleteHead(h.id);
      if (editingId === h.id) setEditingId(null);
      onChanged();
      onToast(`${h.name} deleted from the list`);
    } catch (err: any) {
      setError(err?.message || 'Could not delete channel/office.');
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteDepartment = (d: DepartmentRecord) => {
    if (!isAdmin || busy) return;
    setPendingDelete({ type: 'department', department: d });
  };

  const runDeleteDepartment = async (d: DepartmentRecord) => {
    if (!isAdmin || busy) return;
    setBusy(true);
    setError('');
    try {
      await deleteDepartment(d.id);
      if (editingId === d.id) setEditingId(null);
      onDepartmentsChanged();
      onToast(`${d.name} deleted from the list`);
    } catch (err: any) {
      setError(err?.message || 'Could not delete department.');
    } finally {
      setBusy(false);
    }
  };

  const startEditHead = (h: LedgerHead) => {
    setEditingKind('head');
    setEditingId(h.id);
    setEditName(h.name);
    setEditDesc(h.description || '');
    setError('');
  };

  const startEditDept = (d: DepartmentRecord) => {
    setEditingKind('department');
    setEditingId(d.id);
    setEditName(d.name);
    setEditDesc(d.description || '');
    setError('');
  };

  const handleRename = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin || !editingId || !editName.trim()) return;
    setBusy(true);
    setError('');
    try {
      if (editingKind === 'department') {
        await renameDepartment(editingId, { name: editName.trim(), description: editDesc.trim() });
        onDepartmentsChanged();
      } else {
        await renameHead(editingId, { name: editName.trim(), description: editDesc.trim() });
        onChanged();
      }
      setEditingId(null);
      onToast(`${editName.trim()} updated`);
    } catch (err: any) {
      setError(err?.message || 'Could not rename.');
    } finally {
      setBusy(false);
    }
  };

  const inlineInputCls =
    'h-8 px-2.5 text-xs text-ink bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg focus:outline-none focus:bg-surface dark:focus:bg-slate-900 focus:border-accent';

  const renderHeadList = (items: LedgerHead[], title: string, titleCls: string) => (
    <div className="rounded-xl border border-slate-200/70 dark:border-slate-700/70 bg-surface p-3.5 min-h-[190px] max-h-[330px] overflow-y-auto space-y-2">
      <div className="flex items-center justify-between gap-2 sticky top-0 -mt-1 pt-1 pb-2 bg-surface">
        <h3 className={`text-xs font-bold uppercase tracking-wider ${titleCls}`}>{title}</h3>
        <span className="text-[10px] font-semibold tabular-nums text-slate-400 rounded-full bg-slate-100 dark:bg-slate-800 px-2 py-0.5">{items.length}</span>
      </div>
      {items.length === 0 && <p className="py-4 text-xs text-slate-400">No entries yet. Add one above.</p>}
      {items.map((h) => (
        <div key={h.id} className="py-1.5 border-b border-slate-100 dark:border-slate-800 last:border-b-0 text-xs">
          {editingKind === 'head' && editingId === h.id ? (
            <form onSubmit={handleRename} className="space-y-1.5 py-1">
              <input
                type="text"
                required
                value={editName}
                onChange={(e) => setEditName(e.target.value)}
                placeholder="Channel or field name"
                className={`w-full ${inlineInputCls}`}
              />
              <div className="flex items-center gap-1.5">
                <span className="flex-1" />
                <button
                  type="submit"
                  disabled={busy}
                  className="h-8 px-2.5 rounded-lg bg-primary text-on-primary text-[11px] font-semibold inline-flex items-center gap-1 disabled:opacity-50"
                >
                  <Check className="w-3 h-3" /> Save
                </button>
                <button
                  type="button"
                  onClick={() => setEditingId(null)}
                  className="h-8 px-2 text-[11px] text-slate-500 hover:text-ink"
                >
                  Cancel
                </button>
              </div>
            </form>
          ) : (
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className={`font-semibold truncate ${h.active ? 'text-ink' : 'text-slate-400 line-through'}`}>{h.name}</div>
                {h.description && <div className="text-[11px] text-slate-400 truncate">{h.description}</div>}
              </div>
              {isAdmin && (
                <div className="flex items-center gap-2.5 shrink-0">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => startEditHead(h)}
                    title="Rename"
                    aria-label={`Rename ${h.name}`}
                    className="text-[11px] font-semibold text-primary hover:underline inline-flex items-center gap-0.5"
                  >
                    <Edit3 className="w-3 h-3" /> Edit
                  </button>
                  <button type="button" disabled={busy} onClick={() => toggleHeadActive(h)} className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 hover:text-ink">
                    {h.active ? 'Archive' : 'Enable'}
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => handleDeleteHead(h)}
                    title={`Delete ${h.name}`}
                    aria-label={`Delete ${h.name}`}
                    className="text-[11px] font-semibold text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 inline-flex items-center gap-0.5"
                  >
                    <Trash2 className="w-3 h-3" /> Delete
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      ))}
    </div>
  );

  const renderDepartmentList = (items: DepartmentRecord[], title: string, titleCls: string) => (
    <div className="rounded-xl border border-slate-200/70 dark:border-slate-700/70 bg-surface p-3.5 min-h-[190px] max-h-[330px] overflow-y-auto space-y-2">
      <div className="flex items-center justify-between gap-2 sticky top-0 -mt-1 pt-1 pb-2 bg-surface">
        <h3 className={`text-xs font-bold uppercase tracking-wider ${titleCls}`}>{title}</h3>
        <span className="text-[10px] font-semibold tabular-nums text-slate-400 rounded-full bg-slate-100 dark:bg-slate-800 px-2 py-0.5">{items.length}</span>
      </div>
      {items.length === 0 && <p className="py-4 text-xs text-slate-400">No offices or projects yet. Add one above.</p>}
      {items.map((d) => (
        <div key={d.id} className="py-1.5 border-b border-slate-100 dark:border-slate-800 last:border-b-0 text-xs">
          {editingKind === 'department' && editingId === d.id ? (
            <form onSubmit={handleRename} className="space-y-1.5 py-1">
              <input type="text" required value={editName} onChange={(e) => setEditName(e.target.value)} placeholder="Office or project name" className={`w-full ${inlineInputCls}`} />
              <input type="text" value={editDesc} onChange={(e) => setEditDesc(e.target.value)} placeholder="Description (optional)" className={`w-full ${inlineInputCls}`} />
              <div className="flex items-center gap-1.5">
                <span className="flex-1" />
                <button type="submit" disabled={busy} className="h-8 px-2.5 rounded-lg bg-primary text-on-primary text-[11px] font-semibold inline-flex items-center gap-1 disabled:opacity-50"><Check className="w-3 h-3" /> Save</button>
                <button type="button" onClick={() => setEditingId(null)} className="h-8 px-2 text-[11px] text-slate-500 hover:text-ink">Cancel</button>
              </div>
            </form>
          ) : (
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className={`font-semibold truncate ${d.active ? 'text-ink' : 'text-slate-400 line-through'}`}>{d.name}</div>
                {d.description && <div className="text-[11px] text-slate-400 truncate">{d.description}</div>}
              </div>
              {isAdmin && (
                <div className="flex items-center gap-2.5 shrink-0">
                  <button type="button" disabled={busy} onClick={() => startEditDept(d)} title="Rename" aria-label={`Rename ${d.name}`} className="text-[11px] font-semibold text-primary hover:underline inline-flex items-center gap-0.5"><Edit3 className="w-3 h-3" /> Edit</button>
                  <button type="button" disabled={busy} onClick={() => toggleDeptActive(d)} className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 hover:text-ink">{d.active ? 'Archive' : 'Enable'}</button>
                  <button type="button" disabled={busy} onClick={() => handleDeleteDepartment(d)} title={`Delete ${d.name}`} aria-label={`Delete ${d.name}`} className="text-[11px] font-semibold text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 inline-flex items-center gap-0.5"><Trash2 className="w-3 h-3" /> Delete</button>
                </div>
              )}
            </div>
          )}
        </div>
      ))}
    </div>
  );

  const body = (
    <>
      {!embedded && (
      <div className="shrink-0 px-5 sm:px-6 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center gap-3">
        <span className="grid place-items-center w-10 h-10 rounded-xl bg-primary/10 dark:bg-primary/15 text-primary shrink-0">
          <SlidersHorizontal className="w-5 h-5" />
        </span>
        <div>
          <h2 className="text-base font-bold text-ink">Channels, Offices &amp; Departments</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {isAdmin
              ? 'Manage separate Income, Expense, and shared reference lists.'
              : 'Directory of active Income, Expense, and shared reference lists.'}
          </p>
        </div>
        <button type="button" onClick={onClose} aria-label="Close" className="ml-auto grid place-items-center w-9 h-9 rounded-lg text-slate-400 hover:text-ink hover:bg-slate-100 dark:hover:bg-slate-800">
            <X className="w-4 h-4" />
          </button>
      </div>
      )}

      <div className={embedded ? 'space-y-4' : 'flex-1 min-h-0 overflow-y-auto p-5 sm:p-6 space-y-5'}>
        {error && <div className="rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/60 px-3.5 py-2 text-xs text-rose-700 dark:text-rose-300">{error}</div>}

        <div className="space-y-4">
          <div className="rounded-2xl border border-slate-200/80 dark:border-slate-700/80 bg-slate-50/70 dark:bg-slate-900/40 p-3.5 sm:p-4 space-y-3">
            <div className="flex items-start gap-3">
              <span className="grid place-items-center w-9 h-9 rounded-xl bg-primary/10 text-primary shrink-0">
                {section === 'income' ? <ArrowDownLeft className="w-4 h-4" /> : section === 'expense' ? <ArrowUpRight className="w-4 h-4" /> : section === 'funds' ? <Landmark className="w-4 h-4" /> : <Layers3 className="w-4 h-4" />}
              </span>
              <div className="min-w-0 flex-1">
                <h3 className="text-sm font-bold text-ink">{SECTION_META[section].title}</h3>
                <p className="text-xs leading-relaxed text-slate-500 dark:text-slate-400 mt-0.5">{SECTION_META[section].subtitle}</p>
              </div>
            </div>

            <div role="tablist" aria-label="Master data type" className="grid grid-cols-2 sm:grid-cols-4 gap-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-surface p-1">
              {([
                { id: 'income' as const, label: 'Income', detail: 'Channels, senders & methods', count: incomeHeads.length + incomeMethodHeads.length + sourceHeads.length },
                { id: 'expense' as const, label: 'Expense', detail: 'Offices, projects, categories & methods', count: departments.length + categoryHeads.length + mobileBankingHeads.length + expenseMethodHeads.length + payeeHeads.length },
                { id: 'shared' as const, label: 'Shared', detail: 'Banks & branches', count: bankHeads.length + branchHeads.length },
                { id: 'funds' as const, label: 'Fund Sources', detail: 'Where money comes from & goes', count: undefined },
              ]).map((item) => {
                const selected = section === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    aria-controls="master-data-content"
                    onClick={() => changeSection(item.id)}
                    className={`min-w-0 rounded-lg px-2.5 py-2.5 text-left transition-colors ${
                      selected
                        ? 'bg-primary text-on-primary shadow-sm'
                        : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    <span className="flex items-center justify-between gap-1">
                      <span className="text-xs sm:text-sm font-bold">{item.label}</span>
                      {item.count !== undefined && <span className={`text-[10px] font-semibold tabular-nums rounded-full px-1.5 py-0.5 ${selected ? 'bg-white/20 text-on-primary' : 'bg-slate-100 dark:bg-slate-700 text-slate-500 dark:text-slate-300'}`}>{item.count}</span>}
                    </span>
                    <span className={`hidden sm:block text-[10px] mt-0.5 truncate ${selected ? 'text-on-primary opacity-80' : 'text-slate-400'}`}>{item.detail}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div id="master-data-content" role="tabpanel" aria-label={`${section} master data`} className="space-y-4">
          {section === 'funds' && <FundSourcesPanel isAdmin={isAdmin} onToast={onToast} onError={setError} />}

          {isAdmin && section !== 'funds' && (
            <form onSubmit={handleAdd} className="rounded-xl border border-slate-200/80 dark:border-slate-700/80 bg-surface p-3.5 sm:p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="text-xs font-bold text-ink">Add to {section === 'income' ? 'Income' : section === 'expense' ? 'Expense' : 'Shared lists'}</label>
                <span className="text-[10px] text-slate-400">Choose a list, then add its name</span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {SECTION_OPTIONS[section].map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    onClick={() => changeKind(option.value)}
                    aria-pressed={kind === option.value}
                    className={`h-8 px-3 rounded-lg border text-[11px] font-semibold transition-colors ${
                      kind === option.value
                        ? 'border-primary bg-primary/10 text-primary'
                        : 'border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800'
                    }`}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
              <div className="flex flex-col sm:flex-row gap-2">
                <div className="flex-1 min-w-0">
                  <ComboInput
                    value={name}
                    onChange={setName}
                    options={(kind === 'department' ? departments : heads.filter((x) => x.kind === kind)).map((x) => x.name)}
                    ariaLabel="Name"
                    className="w-full h-10 px-3.5 text-sm text-ink bg-surface border border-slate-200 dark:border-slate-700 rounded-xl focus:outline-none focus:border-accent focus:ring-2 focus:ring-accent/20 transition-colors placeholder:text-slate-400 dark:placeholder:text-slate-500"
                    placeholder={({ department: 'Select or type a department', income: 'Add an income channel', income_category: 'Add an income category', income_method: 'Add an income method', expense_method: 'Add a bank payment method (Cheque, ATM, Bank Transfer...)', mobile_banking: 'Add bKash, Nagad, Rocket, Tap...', bank: 'Select or type a bank', branch: 'Select or type a branch', category: 'Add an expense category', payee: 'Add a payee or vendor', source: 'Add a sender / received-from name' } as Record<string, string>)[kind] || 'Select or type a name'}
                  />
                </div>
                <button disabled={busy || !name.trim()} className="h-10 px-5 rounded-xl bg-primary hover:bg-primary-hover text-on-primary text-xs font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-50 shrink-0 sm:min-w-28">
                  <Plus className="w-4 h-4" /> Add
                </button>
              </div>
            </form>
          )}

          {section !== 'funds' && (
          <div className="flex items-start gap-2 rounded-lg bg-slate-50 dark:bg-slate-900/50 px-3 py-2.5">
            <span className="mt-0.5 text-slate-400"><SlidersHorizontal className="w-3.5 h-3.5" /></span>
            <p className="text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
              Deleting or archiving only changes the selectable master list. Existing transactions and historical reports remain unchanged.
            </p>
          </div>
          )}

          {section === 'income' && (
            <div className="grid grid-cols-1 xl:grid-cols-2 gap-3.5">
              {renderHeadList(incomeHeads, 'Income Channels', 'text-primary')}
              {renderHeadList(sourceHeads, 'Received From / Senders', 'text-primary')}
              {renderHeadList(incomeMethodHeads, 'Income Methods', 'text-primary')}
            </div>
          )}

          {section === 'expense' && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 xl:grid-cols-2 gap-3.5">
                {renderDepartmentList(departments, 'Expense Offices & Projects', 'text-primary')}
                {renderHeadList(categoryHeads, 'Expense Categories', 'text-primary')}
                {renderHeadList(expenseMethodHeads, 'Bank Payment Methods', 'text-primary')}
                {renderHeadList(mobileBankingHeads, 'Mobile Banking (bKash, Nagad, Rocket, Tap...)', 'text-primary')}
                {renderHeadList(payeeHeads, 'Paid To / Vendors', 'text-primary')}
              </div>
              <p className="text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                Add every expense category yourself. A category named Salary, Salary Advance, Loan or Rent also updates the employee payroll, loan or rent records.
              </p>
            </div>
          )}

          {section === 'shared' && (
            <div className="grid grid-cols-1 xl:grid-cols-2 gap-3.5">
              {renderHeadList(bankHeads, 'Banks', 'text-primary')}
              {renderHeadList(branchHeads, 'Branches', 'text-primary')}
            </div>
          )}
          </div>
        </div>
      </div>
      {pendingDelete &&
        createPortal(
          <ConfirmDialog
            isOpen
            title={pendingDelete.type === 'head' ? `Delete this ${labelFor(pendingDelete.head)}?` : 'Delete this department?'}
            message={`“${pendingDelete.type === 'head' ? pendingDelete.head.name : pendingDelete.department.name}” will be removed from the pick-list. Existing transactions and their history stay unchanged.`}
            confirmLabel="Delete"
            onCancel={() => setPendingDelete(null)}
            onConfirm={() => {
              const p = pendingDelete;
              setPendingDelete(null);
              if (p.type === 'head') void runDeleteHead(p.head);
              else void runDeleteDepartment(p.department);
            }}
          />,
          document.body,
        )}
    </>
  );

  if (embedded) {
    return body;
  }

  return (
    <div className="no-print fixed inset-0 z-[75] flex items-center justify-center p-3 sm:p-6 bg-slate-950/60 backdrop-blur-sm">
      <ScrollLock />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Channels, Offices, and Departments"
        className="bg-surface w-full max-w-5xl rounded-2xl shadow-xl border border-slate-200/80 dark:border-slate-700/80 overflow-hidden max-h-[90vh] flex flex-col"
      >
        {body}
      </div>
    </div>
  );
};
