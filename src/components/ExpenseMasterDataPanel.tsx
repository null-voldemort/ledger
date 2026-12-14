import React, { useEffect, useState } from 'react';
import { Archive, Check, ChevronDown, ChevronRight, Edit3, Plus, RefreshCw, RotateCcw } from 'lucide-react';
import type { ExpenseArea, ExpenseCategory, ExpenseReseller, InventoryProduct, PurchaseCompany } from '../types';
import {
  loadExpenseAreas, loadExpenseCategories, loadExpenseResellers, loadInventoryProducts, loadPurchaseCompanies,
  saveExpenseArea, saveExpenseCategory, saveExpenseReseller, saveInventoryProduct, savePurchaseCompany,
  updateExpenseArea, updateExpenseCategory, updateExpenseReseller, updateInventoryProduct, updatePurchaseCompany,
} from '../utils/cloud';
import { WorkflowBuilder } from './WorkflowBuilder';

interface Props { isAdmin: boolean; onToast: (message: string) => void; }

const inputClass = 'h-8 min-w-0 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-surface dark:bg-slate-900 px-2.5 text-xs text-ink focus:outline-none focus:border-accent placeholder:text-slate-400';
const addButtonClass = 'h-8 px-3 rounded-lg bg-primary text-on-primary text-xs font-semibold inline-flex items-center justify-center gap-1 disabled:opacity-50 shrink-0';
const iconBtn = 'grid place-items-center w-7 h-7 rounded-md text-slate-400 hover:text-ink hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 transition-colors';

/** Stable top-level components: defining these inside the panel would remount their inputs on every keystroke. */
const Branch: React.FC<{ open: boolean; onToggle: () => void; title: string; count: number; hint: string; children: React.ReactNode }> = ({ open, onToggle, title, count, hint, children }) => (
  <div>
    <button type="button" onClick={onToggle} aria-expanded={open} className="flex items-center gap-2 w-full rounded-lg px-1.5 py-2 text-left hover:bg-slate-50 dark:hover:bg-slate-800/60">
      {open ? <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" /> : <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />}
      <span className="text-sm font-bold text-ink">{title}</span>
      <span className="text-xs tabular-nums text-slate-400">{count}</span>
      <span className="hidden sm:inline text-xs text-slate-400 truncate">{hint}</span>
    </button>
    {open && <div className="ml-[13px] pl-4 border-l border-slate-200 dark:border-slate-700 pb-2 space-y-0.5">{children}</div>}
  </div>
);

const Leaf: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div className="relative flex items-center gap-2 min-h-9 pr-1 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800/50">
    <span aria-hidden className="absolute -left-4 top-1/2 w-3 border-t border-slate-200 dark:border-slate-700" />
    {children}
  </div>
);

/** Which kind of record an inline rename is editing. */
type RenameKind = 'category' | 'area' | 'reseller' | 'company' | 'product';

export const ExpenseMasterDataPanel: React.FC<Props> = ({ isAdmin, onToast }) => {
  const [categories, setCategories] = useState<ExpenseCategory[]>([]);
  const [areas, setAreas] = useState<ExpenseArea[]>([]);
  const [resellers, setResellers] = useState<ExpenseReseller[]>([]);
  const [companies, setCompanies] = useState<PurchaseCompany[]>([]);
  const [products, setProducts] = useState<InventoryProduct[]>([]);
  const [open, setOpen] = useState<Record<string, boolean>>({ categories: true });
  const [openCategoryId, setOpenCategoryId] = useState('');
  const [adding, setAdding] = useState<Record<string, string>>({});
  const [productUnit, setProductUnit] = useState('pcs');
  const [renaming, setRenaming] = useState<{ kind: RenameKind; id: string; value: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const refresh = async () => {
    const [cats, a, r, c, p] = await Promise.all([loadExpenseCategories(), loadExpenseAreas(), loadExpenseResellers(), loadPurchaseCompanies(), loadInventoryProducts()]);
    setCategories(cats); setAreas(a); setResellers(r); setCompanies(c); setProducts(p);
  };
  useEffect(() => { void refresh().catch((err) => setError(err?.message || 'Could not load expense master lists.')); }, []);

  const run = async (fn: () => Promise<unknown>, success: string, afterRefresh?: () => void) => {
    if (!isAdmin || busy) return;
    setBusy(true); setError('');
    try { await fn(); await refresh(); afterRefresh?.(); onToast(success); }
    catch (err: any) { setError(err?.message || 'Could not save master data.'); }
    finally { setBusy(false); }
  };

  const isOpen = (key: string) => !!open[key];
  const toggle = (key: string) => setOpen((prev) => ({ ...prev, [key]: !prev[key] }));
  const draft = (key: string) => adding[key] || '';
  const setDraft = (key: string, value: string) => setAdding((prev) => ({ ...prev, [key]: value }));

  const expandAll = () => setOpen({ categories: true, areas: true, companies: true, products: true, ...Object.fromEntries(areas.map((a) => [`area:${a.id}`, true])) });
  const collapseAll = () => { setOpen({}); setOpenCategoryId(''); };

  const commitRename = () => {
    if (!renaming) return;
    const { kind, id, value } = renaming;
    const name = value.trim();
    if (name.length < 2) return;
    const call = kind === 'category' ? () => updateExpenseCategory(id, { name })
      : kind === 'area' ? () => updateExpenseArea(id, { name })
      : kind === 'reseller' ? () => updateExpenseReseller(id, { name })
      : kind === 'company' ? () => updatePurchaseCompany(id, { name })
      : () => updateInventoryProduct(id, { name });
    void run(call, `Renamed to ${name}`, () => setRenaming(null));
  };

  // ---- tree building blocks -------------------------------------------------------------------
  const renameForm = (kind: RenameKind, id: string) => (
    <form className="flex items-center gap-1.5 flex-1 min-w-0 py-1" onSubmit={(e) => { e.preventDefault(); commitRename(); }}>
      <input autoFocus className={inputClass} value={renaming?.value || ''} onChange={(e) => setRenaming({ kind, id, value: e.target.value })} aria-label="New name" />
      <button type="submit" disabled={busy || (renaming?.value.trim().length || 0) < 2} className={addButtonClass}><Check className="w-3.5 h-3.5" />Save</button>
      <button type="button" onClick={() => setRenaming(null)} className="h-8 px-2 text-xs text-slate-500 hover:text-ink">Cancel</button>
    </form>
  );

  const actions = (kind: RenameKind, id: string, name: string, active: boolean, onToggle: () => void) => isAdmin && (
    <span className="flex items-center shrink-0">
      <button type="button" disabled={busy} onClick={() => setRenaming({ kind, id, value: name })} title="Rename" aria-label={`Rename ${name}`} className={iconBtn}><Edit3 className="w-3.5 h-3.5" /></button>
      <button type="button" disabled={busy} onClick={onToggle} title={active ? 'Archive' : 'Enable'} aria-label={`${active ? 'Archive' : 'Enable'} ${name}`} className={iconBtn}>
        {active ? <Archive className="w-3.5 h-3.5" /> : <RotateCcw className="w-3.5 h-3.5" />}
      </button>
    </span>
  );

  const nameCell = (name: string, active: boolean, detail?: string) => (
    <span className="min-w-0 flex-1 flex items-baseline gap-2">
      <span className={`text-sm truncate ${active ? 'text-ink' : 'text-slate-400 line-through'}`}>{name}</span>
      {!active && <span className="text-[10px] font-semibold text-slate-400 shrink-0">Archived</span>}
      {detail && <span className="text-xs text-slate-400 truncate">{detail}</span>}
    </span>
  );

  const addRow = (key: string, placeholder: string, onAdd: (name: string) => Promise<unknown>, success: string, extra?: React.ReactNode) => isAdmin && (
    <form className="relative flex items-center gap-1.5 py-1" onSubmit={(e) => { e.preventDefault(); const value = draft(key).trim(); if (value.length < 2) return; void run(async () => { await onAdd(value); setDraft(key, ''); }, success); }}>
      <span aria-hidden className="absolute -left-4 top-1/2 w-3 border-t border-slate-200 dark:border-slate-700" />
      <input className={inputClass} value={draft(key)} onChange={(e) => setDraft(key, e.target.value)} placeholder={placeholder} aria-label={placeholder} />
      {extra}
      <button type="submit" disabled={busy || draft(key).trim().length < 2} className={addButtonClass}><Plus className="w-3.5 h-3.5" />Add</button>
    </form>
  );

  // ---- the tree ---------------------------------------------------------------------------------
  return (
    <div className="rounded-2xl border border-slate-200/80 dark:border-slate-700/80 bg-surface overflow-hidden">
      <div className="flex items-center justify-between gap-3 px-4 py-2.5 border-b border-slate-100 dark:border-slate-800">
        <div className="flex items-center gap-1 text-xs">
          <button type="button" onClick={expandAll} className="h-7 px-2 rounded-md font-semibold text-slate-500 hover:text-ink hover:bg-slate-100 dark:hover:bg-slate-800">Expand all</button>
          <button type="button" onClick={collapseAll} className="h-7 px-2 rounded-md font-semibold text-slate-500 hover:text-ink hover:bg-slate-100 dark:hover:bg-slate-800">Collapse all</button>
        </div>
        <button type="button" disabled={busy} onClick={() => { setBusy(true); void refresh().catch((err) => setError(err?.message || 'Refresh failed.')).finally(() => setBusy(false)); }} title="Reload lists" aria-label="Reload lists" className={iconBtn}><RefreshCw className="w-3.5 h-3.5" /></button>
      </div>
      {error && <div role="alert" className="mx-4 mt-3 rounded-lg bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">{error}</div>}
      {!isAdmin && <p className="px-4 pt-3 text-xs text-slate-500 dark:text-slate-400">Only Finance Admins can change these lists.</p>}

      <div className="p-3 sm:p-4 space-y-1">
        <Branch open={isOpen('categories')} onToggle={() => toggle('categories')} title="Expense categories" count={categories.length} hint="The choices in New Expense, each with its own steps">
          {addRow('category', 'Add a category, e.g. Transport', async (name) => { const created = await saveExpenseCategory({ name }); setOpenCategoryId(created.id); }, 'Expense category created')}
          {categories.map((cat) => {
            const expanded = openCategoryId === cat.id;
            return (
              <div key={cat.id}>
                <Leaf>
                  {renaming?.kind === 'category' && renaming.id === cat.id ? renameForm('category', cat.id) : (
                    <>
                      <button type="button" onClick={() => { setOpenCategoryId(expanded ? '' : cat.id); setError(''); }} aria-expanded={expanded} className="flex items-center gap-1.5 min-w-0 flex-1 text-left py-1.5">
                        {expanded ? <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" /> : <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />}
                        {nameCell(cat.name, cat.active, `${cat.systemKey === 'custom' ? 'Custom' : 'Built-in'} · ${cat.workflow.steps.length} steps`)}
                      </button>
                      {actions('category', cat.id, cat.name, cat.active, () => void run(() => updateExpenseCategory(cat.id, { active: !cat.active }), `${cat.name} ${cat.active ? 'archived' : 'enabled'}`))}
                    </>
                  )}
                </Leaf>
                {expanded && (
                  <div className="ml-[13px] pl-4 border-l border-slate-200 dark:border-slate-700 py-2 space-y-2">
                    {cat.systemKey !== 'custom' && <p className="text-xs text-slate-500">Built-in category. You can edit its steps, order and rules; its salary, loan, rent or stock effect stays connected to the system.</p>}
                    <WorkflowBuilder category={cat} isAdmin={isAdmin} onSave={async (workflow) => { await updateExpenseCategory(cat.id, { workflow }); await refresh(); onToast(workflow ? 'Workflow saved' : 'Workflow reset'); }} />
                  </div>
                )}
              </div>
            );
          })}
          {!categories.length && <p className="text-xs text-slate-400 py-2">No categories yet.</p>}
        </Branch>

        <Branch open={isOpen('areas')} onToggle={() => toggle('areas')} title="Reseller areas" count={areas.length} hint="Each area holds its resellers">
          {addRow('area', 'Add a district or upazila', async (name) => { await saveExpenseArea({ name }); }, 'Area saved')}
          {areas.map((area) => {
            const list = resellers.filter((r) => r.areaId === area.id);
            const key = `area:${area.id}`;
            return (
              <div key={area.id}>
                <Leaf>
                  {renaming?.kind === 'area' && renaming.id === area.id ? renameForm('area', area.id) : (
                    <>
                      <button type="button" onClick={() => toggle(key)} aria-expanded={isOpen(key)} className="flex items-center gap-1.5 min-w-0 flex-1 text-left py-1.5">
                        {isOpen(key) ? <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" /> : <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />}
                        {nameCell(area.name, area.active, `${list.filter((r) => r.active).length} ${list.filter((r) => r.active).length === 1 ? 'reseller' : 'resellers'}`)}
                      </button>
                      {actions('area', area.id, area.name, area.active, () => void run(() => updateExpenseArea(area.id, { active: !area.active }), `${area.name} ${area.active ? 'archived' : 'enabled'}`))}
                    </>
                  )}
                </Leaf>
                {isOpen(key) && (
                  <div className="ml-[13px] pl-4 border-l border-slate-200 dark:border-slate-700 space-y-0.5 pb-1">
                    {list.map((r) => (
                      <Leaf key={r.id}>
                        {renaming?.kind === 'reseller' && renaming.id === r.id ? renameForm('reseller', r.id) : (
                          <>
                            {nameCell(r.name, r.active)}
                            {actions('reseller', r.id, r.name, r.active, () => void run(() => updateExpenseReseller(r.id, { active: !r.active }), `${r.name} ${r.active ? 'archived' : 'enabled'}`))}
                          </>
                        )}
                      </Leaf>
                    ))}
                    {list.length === 0 && <p className="relative text-xs text-slate-400 py-1.5">No resellers in this area yet.</p>}
                    {addRow(`reseller:${area.id}`, `Add a reseller to ${area.name}`, async (name) => { await saveExpenseReseller({ areaId: area.id, name }); }, 'Reseller saved')}
                  </div>
                )}
              </div>
            );
          })}
          {!areas.length && <p className="text-xs text-slate-400 py-2">Add an area first, then add resellers inside it.</p>}
        </Branch>

        <Branch open={isOpen('companies')} onToggle={() => toggle('companies')} title="Suppliers" count={companies.length} hint="Companies named on product invoices">
          {addRow('company', 'Add a supplier company', async (name) => { await savePurchaseCompany({ name }); }, 'Supplier saved')}
          {companies.map((c) => (
            <Leaf key={c.id}>
              {renaming?.kind === 'company' && renaming.id === c.id ? renameForm('company', c.id) : (
                <>
                  {nameCell(c.name, c.active)}
                  {actions('company', c.id, c.name, c.active, () => void run(() => updatePurchaseCompany(c.id, { active: !c.active }), `${c.name} ${c.active ? 'archived' : 'enabled'}`))}
                </>
              )}
            </Leaf>
          ))}
          {!companies.length && <p className="text-xs text-slate-400 py-2">No suppliers yet.</p>}
        </Branch>

        <Branch open={isOpen('products')} onToggle={() => toggle('products')} title="Products" count={products.length} hint="Purchases add to stock; voiding one takes it back out">
          {addRow('product', 'Add a product', async (name) => { await saveInventoryProduct({ name, unit: productUnit.trim() || 'pcs' }); }, 'Product saved',
            <input className={`${inputClass} !w-20 shrink-0`} value={productUnit} onChange={(e) => setProductUnit(e.target.value)} placeholder="Unit" aria-label="Unit" />)}
          {products.map((p) => (
            <Leaf key={p.id}>
              {renaming?.kind === 'product' && renaming.id === p.id ? renameForm('product', p.id) : (
                <>
                  {nameCell(p.name, p.active, `${p.quantityOnHand} ${p.unit} in stock`)}
                  {actions('product', p.id, p.name, p.active, () => void run(() => updateInventoryProduct(p.id, { active: !p.active }), `${p.name} ${p.active ? 'archived' : 'enabled'}`))}
                </>
              )}
            </Leaf>
          ))}
          {!products.length && <p className="text-xs text-slate-400 py-2">No products yet.</p>}
        </Branch>
      </div>
    </div>
  );
};
