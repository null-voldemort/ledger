import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Archive, Check, ChevronDown, ChevronRight, Edit3, Plus, RotateCcw, Search, SlidersHorizontal, Trash2, X } from 'lucide-react';
import { ConfirmDialog } from './ConfirmDialog';
import { Select } from './Select';
import type { DepartmentRecord, IctPerson, LedgerHead } from '../types';
import { deleteDepartment, deleteHead, renameDepartment, renameHead, saveDepartment, saveHead, loadIctPeople, saveIctPerson, updateIctPerson } from '../utils/cloud';
import { ScrollLock } from './ScrollLock';
import { FundSourcesPanel } from './FundSourcesPanel';
import { ExpenseMasterDataPanel } from './ExpenseMasterDataPanel';

type MasterSection = 'income' | 'expense' | 'shared' | 'funds';
type MasterKind = LedgerHead['kind'] | 'department';
type ListId =
  | 'income_channels' | 'senders' | 'income_methods'
  | 'offices' | 'ict_departments' | 'bank_methods' | 'mobile_banking' | 'expense_setup'
  | 'banks' | 'branches' | 'funds';

interface ListDef {
  id: ListId;
  group: string;
  label: string;
  hint: string;
  section: MasterSection;
  kind: MasterKind | null;
  division?: 'general' | 'ict';
  addLabel?: string;
}

const LISTS: ListDef[] = [
  { id: 'income_channels', group: 'Income', label: 'Income channels', hint: 'Where money comes in, such as Cash or a bank account.', section: 'income', kind: 'income', addLabel: 'an income channel' },
  { id: 'senders', group: 'Income', label: 'Received from', hint: 'People and organisations that send you money.', section: 'income', kind: 'source', addLabel: 'a sender' },
  { id: 'income_methods', group: 'Income', label: 'Income methods', hint: 'How incoming money arrives, such as Bank Transfer or Cheque.', section: 'income', kind: 'income_method', addLabel: 'an income method' },
  { id: 'offices', group: 'Expense', label: 'Offices & projects', hint: 'Regular offices and projects that expenses are recorded against.', section: 'expense', kind: 'department', division: 'general', addLabel: 'an office or project' },
  { id: 'ict_departments', group: 'Expense', label: 'ICT Division departments', hint: 'Departments of the ICT Division. Add the people of each department under it. They are not employees.', section: 'expense', kind: 'department', division: 'ict', addLabel: 'an ICT Division department' },
  { id: 'bank_methods', group: 'Expense', label: 'Bank payment methods', hint: 'How you pay from a bank, such as ATM, Cheque or Bank Transfer.', section: 'expense', kind: 'expense_method', addLabel: 'a bank payment method' },
  { id: 'mobile_banking', group: 'Expense', label: 'Mobile banking', hint: 'bKash, Nagad, Rocket and similar services.', section: 'expense', kind: 'mobile_banking', addLabel: 'a mobile banking service' },
  { id: 'expense_setup', group: 'Expense', label: 'Categories & resellers', hint: 'Expense categories and their steps, reseller areas with their resellers, suppliers and products.', section: 'expense', kind: null },
  { id: 'banks', group: 'Shared', label: 'Banks', hint: 'Used in both income and expense entries.', section: 'shared', kind: 'bank', addLabel: 'a bank' },
  { id: 'branches', group: 'Shared', label: 'Branches', hint: 'Bank branches used in entries.', section: 'shared', kind: 'branch', addLabel: 'a branch' },
  { id: 'funds', group: 'Funds', label: 'Fund sources', hint: 'Every entry is recorded against one fund.', section: 'funds', kind: null },
];

interface ListRow { id: string; name: string; description: string; active: boolean; head?: LedgerHead; dept?: DepartmentRecord; }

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
  const [listId, setListId] = useState<ListId>('income_channels');
  const [kind, setKind] = useState<MasterKind>('income');
  const [query, setQuery] = useState('');
  const [openDeptId, setOpenDeptId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingKind, setEditingKind] = useState<'head' | 'department'>('head');
  const [editName, setEditName] = useState('');
  const [editDesc, setEditDesc] = useState('');
  const [deptDivision, setDeptDivision] = useState<'general' | 'ict'>('general');
  const [editDivision, setEditDivision] = useState<'general' | 'ict'>('general');
  const [busy, setBusy] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<
    { type: 'head'; head: LedgerHead } | { type: 'department'; department: DepartmentRecord } | null
  >(null);
  const [error, setError] = useState('');
  const [ictPeople, setIctPeople] = useState<IctPerson[]>([]);
  const [personDrafts, setPersonDrafts] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    void loadIctPeople().then((list) => { if (active) setIctPeople(list); }).catch(() => { /* the list stays empty until the next refresh */ });
    return () => { active = false; };
  }, [isOpen]);

  if (!isOpen) return null;

  const addIctPerson = async (d: DepartmentRecord) => {
    const personName = (personDrafts[d.id] || '').trim();
    if (!isAdmin || busy || personName.length < 2) return;
    setBusy(true); setError('');
    try {
      await saveIctPerson({ department: d.name, name: personName });
      setIctPeople(await loadIctPeople());
      setPersonDrafts((prev) => ({ ...prev, [d.id]: '' }));
      onToast(`${personName} added under ${d.name}`);
    } catch (err: any) { setError(err?.message || 'Could not add person.'); }
    finally { setBusy(false); }
  };
  const toggleIctPerson = async (person: IctPerson) => {
    if (!isAdmin || busy) return;
    setBusy(true); setError('');
    try {
      await updateIctPerson(person.id, { active: !person.active });
      setIctPeople(await loadIctPeople());
      onToast(`${person.name} ${person.active ? 'archived' : 'activated'}`);
    } catch (err: any) { setError(err?.message || 'Could not update person.'); }
    finally { setBusy(false); }
  };
  const renderIctPeople = (d: DepartmentRecord) => {
    const people = ictPeople.filter((p) => p.department.trim().toLowerCase() === d.name.trim().toLowerCase());
    return (
      <div className="mt-2 ml-3 pl-3 border-l-2 border-slate-100 dark:border-slate-800 space-y-1.5">
        <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">People in {d.name}</div>
        {people.length === 0 && <p className="text-xs text-slate-400">No people yet. Add the first name below.</p>}
        {people.map((p) => (
          <div key={p.id} className="flex items-center justify-between gap-2">
            <span className={`truncate ${p.active ? 'text-ink' : 'text-slate-400 line-through'}`}>{p.name}</span>
            {isAdmin && <button type="button" disabled={busy} onClick={() => void toggleIctPerson(p)} className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 hover:text-ink shrink-0">{p.active ? 'Archive' : 'Enable'}</button>}
          </div>
        ))}
        {isAdmin && (
          <form className="flex items-center gap-1.5" onSubmit={(e) => { e.preventDefault(); void addIctPerson(d); }}>
            <input type="text" value={personDrafts[d.id] || ''} onChange={(e) => setPersonDrafts((prev) => ({ ...prev, [d.id]: e.target.value }))} placeholder="Add person name" aria-label={`Add person to ${d.name}`} className={`flex-1 min-w-0 ${inlineInputCls}`} />
            <button type="submit" disabled={busy || (personDrafts[d.id] || '').trim().length < 2} className="h-8 px-2.5 rounded-lg bg-primary text-on-primary text-[11px] font-semibold inline-flex items-center gap-1 disabled:opacity-50"><Plus className="w-3 h-3" /> Add</button>
          </form>
        )}
      </div>
    );
  };

  const selectList = (list: ListDef) => {
    setListId(list.id);
    if (list.kind) setKind(list.kind);
    setDeptDivision(list.division === 'ict' ? 'ict' : 'general');
    setName('');
    setDescription('');
    setQuery('');
    setError('');
    setEditingId(null);
  };

  const rowsFor = (list: ListDef): ListRow[] => {
    if (list.kind === 'department') {
      return departments
        .filter((d) => (d.division === 'ict') === (list.division === 'ict'))
        .map((d) => ({ id: d.id, name: d.name, description: d.description || '', active: d.active, dept: d }));
    }
    if (list.kind) {
      return heads.filter((h) => h.kind === list.kind).map((h) => ({ id: h.id, name: h.name, description: h.description || '', active: h.active, head: h }));
    }
    return [];
  };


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
        await saveDepartment({ name: name.trim(), description: keep, active: true, division: deptDivision });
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
      await saveDepartment({ name: d.name, description: d.description || '', active: !d.active, division: d.division || 'general' });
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
    setEditDivision(d.division === 'ict' ? 'ict' : 'general');
    setError('');
  };

  const handleRename = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin || !editingId || !editName.trim()) return;
    setBusy(true);
    setError('');
    try {
      if (editingKind === 'department') {
        await renameDepartment(editingId, { name: editName.trim(), description: editDesc.trim(), division: editDivision });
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

  const iconBtn = 'grid place-items-center w-8 h-8 rounded-lg text-slate-400 hover:text-ink hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 transition-colors';

  const renderRow = (row: ListRow) => {
    const editing = editingId === row.id && editingKind === (row.dept ? 'department' : 'head');
    const isIct = row.dept?.division === 'ict';
    const peopleCount = isIct ? ictPeople.filter((p) => p.department.trim().toLowerCase() === row.name.trim().toLowerCase() && p.active).length : 0;
    const open = openDeptId === row.id;
    if (editing) {
      return (
        <li key={row.id} className="px-4 sm:px-5 py-3 bg-slate-50/70 dark:bg-slate-900/40">
          <form onSubmit={handleRename} className="space-y-2 max-w-xl">
            <input type="text" required autoFocus value={editName} onChange={(e) => setEditName(e.target.value)} aria-label="Name" className={`w-full ${inlineInputCls}`} />
            {row.dept && <input type="text" value={editDesc} onChange={(e) => setEditDesc(e.target.value)} placeholder="Description (optional)" aria-label="Description" className={`w-full ${inlineInputCls}`} />}
            {row.dept && (
              <Select value={editDivision} onChange={(e) => setEditDivision(e.target.value === 'ict' ? 'ict' : 'general')} aria-label="Type" className={`w-full ${inlineInputCls}`}>
                <option value="general">Regular office / project</option>
                <option value="ict">ICT Division department</option>
              </Select>
            )}
            <div className="flex items-center gap-2">
              <button type="submit" disabled={busy} className="h-8 px-3 rounded-lg bg-primary text-on-primary text-xs font-semibold inline-flex items-center gap-1 disabled:opacity-50"><Check className="w-3.5 h-3.5" /> Save changes</button>
              <button type="button" onClick={() => setEditingId(null)} className="h-8 px-2 text-xs text-slate-500 hover:text-ink">Cancel</button>
            </div>
          </form>
        </li>
      );
    }
    return (
      <li key={row.id} className="px-4 sm:px-5 py-2.5">
        <div className="flex items-center gap-2">
          {isIct && (
            <button type="button" onClick={() => setOpenDeptId(open ? null : row.id)} aria-expanded={open} aria-label={`${open ? 'Hide' : 'Show'} people in ${row.name}`} className={iconBtn}>
              {open ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
            </button>
          )}
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 min-w-0">
              <span className={`text-sm font-semibold truncate ${row.active ? 'text-ink' : 'text-slate-400 line-through'}`}>{row.name}</span>
              {!row.active && <span className="shrink-0 rounded-full bg-slate-100 dark:bg-slate-800 px-2 py-0.5 text-[10px] font-semibold text-slate-500">Archived</span>}
              {isIct && <span className="shrink-0 rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-semibold text-primary">{peopleCount} {peopleCount === 1 ? 'person' : 'people'}</span>}
            </div>
            {row.description && <div className="text-xs text-slate-400 truncate mt-0.5">{row.description}</div>}
          </div>
          {isAdmin && (
            <div className="flex items-center gap-0.5 shrink-0">
              <button type="button" disabled={busy} onClick={() => (row.dept ? startEditDept(row.dept) : startEditHead(row.head!))} title="Edit" aria-label={`Edit ${row.name}`} className={iconBtn}><Edit3 className="w-4 h-4" /></button>
              <button type="button" disabled={busy} onClick={() => (row.dept ? toggleDeptActive(row.dept) : toggleHeadActive(row.head!))} title={row.active ? 'Archive' : 'Enable'} aria-label={`${row.active ? 'Archive' : 'Enable'} ${row.name}`} className={iconBtn}>
                {row.active ? <Archive className="w-4 h-4" /> : <RotateCcw className="w-4 h-4" />}
              </button>
              <button type="button" disabled={busy} onClick={() => (row.dept ? handleDeleteDepartment(row.dept) : handleDeleteHead(row.head!))} title="Delete" aria-label={`Delete ${row.name}`} className={`${iconBtn} hover:!text-rose-600 dark:hover:!text-rose-400`}><Trash2 className="w-4 h-4" /></button>
            </div>
          )}
        </div>
        {isIct && open && <div className="ml-10 pb-2 text-xs">{renderIctPeople(row.dept!)}</div>}
      </li>
    );
  };

  const renderListPanel = (list: ListDef) => {
    const rows = rowsFor(list);
    const q = query.trim().toLowerCase();
    const shown = q ? rows.filter((r) => r.name.toLowerCase().includes(q)) : rows;
    return (
      <div className={`rounded-2xl border border-slate-200/80 dark:border-slate-700/80 bg-surface overflow-hidden ${embedded ? 'flex flex-col min-h-0' : ''}`}>
        <div className="shrink-0 px-4 sm:px-5 pt-4 pb-4 border-b border-slate-100 dark:border-slate-800 space-y-3">
          <div>
            <div className="flex items-baseline justify-between gap-3">
              <h3 className="text-base font-bold text-ink">{list.label}</h3>
              <span className="text-xs tabular-nums text-slate-400">{rows.length} {rows.length === 1 ? 'item' : 'items'}</span>
            </div>
            <p className="text-xs leading-relaxed text-slate-500 dark:text-slate-400 mt-1 max-w-2xl">{list.hint}</p>
          </div>
          {isAdmin && (
            <form onSubmit={handleAdd} className="flex flex-col sm:flex-row gap-2">
              <input
                type="text" value={name} onChange={(e) => setName(e.target.value)}
                placeholder={`Add ${list.addLabel}`} aria-label={`Add ${list.addLabel}`}
                className="flex-1 min-w-0 h-10 px-3.5 text-sm text-ink bg-surface border border-slate-200 dark:border-slate-700 rounded-xl focus:outline-none focus:border-accent focus:ring-2 focus:ring-accent/20 placeholder:text-slate-400"
              />
              <button disabled={busy || !name.trim()} className="h-10 px-5 rounded-xl bg-primary hover:bg-primary-hover text-on-primary text-xs font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-50 shrink-0">
                <Plus className="w-4 h-4" /> Add
              </button>
            </form>
          )}
          {rows.length > 8 && (
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input type="text" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={`Search ${list.label.toLowerCase()}`} aria-label="Search this list" className="w-full h-9 pl-9 pr-3 text-xs text-ink bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg focus:outline-none focus:border-accent" />
            </div>
          )}
        </div>
        {shown.length === 0 ? (
          <p className="px-5 py-10 text-center text-sm text-slate-400">
            {q ? `Nothing matches “${query.trim()}”.` : isAdmin ? `No ${list.label.toLowerCase()} yet. Type a name above and press Add.` : `No ${list.label.toLowerCase()} yet.`}
          </p>
        ) : (
          <ul className={`divide-y divide-slate-100 dark:divide-slate-800 ${embedded ? 'lg:flex-1 lg:min-h-0 lg:overflow-y-auto overscroll-contain' : ''}`}>{shown.map(renderRow)}</ul>
        )}
        <p className="shrink-0 px-4 sm:px-5 py-3 border-t border-slate-100 dark:border-slate-800 text-[11px] text-slate-400">
          Archiving or deleting only removes a name from the pick-lists. Past transactions and reports stay unchanged.
        </p>
      </div>
    );
  };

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

      <div className={embedded ? 'h-full min-h-0 flex flex-col gap-3' : 'flex-1 min-h-0 overflow-y-auto p-5 sm:p-6 space-y-5'}>
        {error && <div role="alert" className="shrink-0 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/60 px-3.5 py-2 text-xs text-rose-700 dark:text-rose-300">{error}</div>}
        <div className={`grid grid-cols-1 lg:grid-cols-[14.5rem_minmax(0,1fr)] gap-4 lg:gap-6 ${embedded ? 'flex-1 min-h-0 overflow-y-auto overscroll-contain lg:overflow-hidden lg:grid-rows-[minmax(0,1fr)] lg:items-stretch' : 'items-start'}`}>
          <nav aria-label="Lists" className={`flex lg:flex-col gap-1 overflow-x-auto pb-1 lg:pb-0 ${embedded ? 'lg:overflow-y-auto lg:h-full lg:min-h-0 overscroll-contain lg:pr-1' : 'lg:overflow-visible lg:sticky lg:top-2'}`}>
            {['Income', 'Expense', 'Shared', 'Funds'].map((group) => (
              <div key={group} className="flex lg:flex-col gap-1 lg:mb-3 shrink-0 lg:shrink">
                <div className="hidden lg:block px-3 pb-1 text-xs font-semibold text-slate-400">{group}</div>
                {LISTS.filter((l) => l.group === group).map((l) => {
                  const selected = l.id === listId;
                  const count = l.kind ? rowsFor(l).length : undefined;
                  return (
                    <button
                      key={l.id} type="button" onClick={() => selectList(l)} aria-current={selected ? 'page' : undefined}
                      className={`flex items-center justify-between gap-3 rounded-lg px-3 py-2 text-left text-sm whitespace-nowrap transition-colors ${selected ? 'bg-primary/10 text-primary font-semibold' : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'}`}
                    >
                      <span className="truncate">{l.label}</span>
                      {count !== undefined && <span className={`text-xs tabular-nums ${selected ? 'text-primary' : 'text-slate-400'}`}>{count}</span>}
                    </button>
                  );
                })}
              </div>
            ))}
          </nav>
          <div className={embedded ? 'min-w-0 lg:h-full lg:min-h-0 flex flex-col gap-4' : 'min-w-0 space-y-4'}>
            {listId === 'funds' && (
              <div className={embedded ? 'lg:flex-1 lg:min-h-0 lg:overflow-y-auto overscroll-contain' : undefined}>
                <div className="mb-3"><h3 className="text-base font-bold text-ink">Fund sources</h3><p className="text-xs text-slate-500 dark:text-slate-400 mt-1">Every entry is recorded against one fund.</p></div>
                <FundSourcesPanel isAdmin={isAdmin} onToast={onToast} onError={setError} />
              </div>
            )}
            {listId === 'expense_setup' && (
              <div className={embedded ? 'lg:flex-1 lg:min-h-0 lg:overflow-y-auto overscroll-contain' : undefined}>
                <div className="mb-3"><h3 className="text-base font-bold text-ink">Categories & resellers</h3><p className="text-xs text-slate-500 dark:text-slate-400 mt-1">Expense categories and their steps, reseller areas and resellers, suppliers and products.</p></div>
                <ExpenseMasterDataPanel isAdmin={isAdmin} onToast={onToast} />
              </div>
            )}
            {listId !== 'funds' && listId !== 'expense_setup' && renderListPanel(LISTS.find((l) => l.id === listId)!)}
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
