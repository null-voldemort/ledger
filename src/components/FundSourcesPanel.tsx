import React, { useCallback, useEffect, useState } from 'react';
import { Check, Edit3, Plus } from 'lucide-react';
import type { FundSource } from '../types';
import { createFundSource, loadFundSources, updateFundSource } from '../utils/cloud';
import { formatBDT } from '../utils/money';

interface Props {
  isAdmin: boolean;
  onToast: (msg: string) => void;
  onError: (msg: string) => void;
}

const inlineInputCls =
  'h-8 px-2.5 text-xs text-ink bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg focus:outline-none focus:bg-surface dark:focus:bg-slate-900 focus:border-accent';

/**
 * Fund sources are admin-defined: there are none built in. Every income and expense entry is recorded
 * against one, so an admin must add at least one here before entries can be saved.
 */
export const FundSourcesPanel: React.FC<Props> = ({ isAdmin, onToast, onError }) => {
  const [sources, setSources] = useState<FundSource[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');

  const refresh = useCallback(async () => {
    try {
      setSources(await loadFundSources());
    } catch (err: any) {
      onError(err?.message || 'Could not load fund sources.');
    } finally {
      setLoaded(true);
    }
  }, [onError]);

  useEffect(() => { void refresh(); }, [refresh]);

  const run = async (action: () => Promise<unknown>, okMessage: string, failMessage: string): Promise<boolean> => {
    setBusy(true);
    onError('');
    try {
      await action();
      await refresh();
      onToast(okMessage);
      return true;
    } catch (err: any) {
      onError(err?.message || failMessage);
      return false;
    } finally {
      setBusy(false);
    }
  };

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    const value = name.trim();
    if (!isAdmin || !value) return;
    if (await run(() => createFundSource(value), `${value} added`, 'Could not add fund source.')) setName('');
  };

  const handleRename = async (e: React.FormEvent) => {
    e.preventDefault();
    const value = editName.trim();
    if (!isAdmin || !editingId || !value) return;
    if (await run(() => updateFundSource(editingId, { name: value }), `${value} updated`, 'Could not rename fund source.')) setEditingId(null);
  };

  const toggleActive = (f: FundSource) =>
    run(
      () => updateFundSource(f.id, { active: !f.active }),
      `${f.name} ${f.active ? 'archived' : 'activated'}`,
      'Could not update fund source.',
    );

  const activeCount = sources.filter((f) => f.active).length;

  return (
    <div className="space-y-4">
      {isAdmin && (
        <form onSubmit={handleAdd} className="rounded-xl border border-slate-200/80 dark:border-slate-700/80 bg-surface p-3.5 sm:p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label htmlFor="fund-source-name" className="text-xs font-bold text-ink">Add a fund source</label>
            <span className="text-[10px] text-slate-400">Where money comes into, or is paid from</span>
          </div>
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              id="fund-source-name"
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={80}
              placeholder="e.g. Owner, Company Account, Project Fund"
              className="flex-1 min-w-0 h-10 px-3.5 text-sm text-ink bg-surface border border-slate-200 dark:border-slate-700 rounded-xl focus:outline-none focus:border-accent focus:ring-2 focus:ring-accent/20 transition-colors placeholder:text-slate-400 dark:placeholder:text-slate-500"
            />
            <button
              disabled={busy || name.trim().length < 2}
              className="h-10 px-5 rounded-xl bg-primary hover:bg-primary-hover text-on-primary text-xs font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-50 shrink-0 sm:min-w-28"
            >
              <Plus className="w-4 h-4" /> Add
            </button>
          </div>
        </form>
      )}

      {loaded && activeCount === 0 && (
        <p className="rounded-xl border border-amber-200 dark:border-amber-800/70 bg-amber-50 dark:bg-amber-950/30 px-3.5 py-3 text-xs text-amber-800 dark:text-amber-200">
          {isAdmin
            ? 'No active fund source yet. Income and expense entries cannot be saved until you add one above.'
            : 'No active fund source yet. Ask an admin to add one before recording entries.'}
        </p>
      )}

      <div className="rounded-xl border border-slate-200/70 dark:border-slate-700/70 bg-surface p-3.5 min-h-[190px] max-h-[420px] overflow-y-auto space-y-2">
        <div className="flex items-center justify-between gap-2 sticky top-0 -mt-1 pt-1 pb-2 bg-surface">
          <h3 className="text-xs font-bold uppercase tracking-wider text-primary">Fund Sources</h3>
          <span className="text-[10px] font-semibold tabular-nums text-slate-400 rounded-full bg-slate-100 dark:bg-slate-800 px-2 py-0.5">{sources.length}</span>
        </div>
        {!loaded && <p className="py-4 text-xs text-slate-400">Loading...</p>}
        {loaded && sources.length === 0 && <p className="py-4 text-xs text-slate-400">No fund sources yet.{isAdmin ? ' Add one above.' : ''}</p>}
        {sources.map((f) => (
          <div key={f.id} className="py-1.5 border-b border-slate-100 dark:border-slate-800 last:border-b-0 text-xs">
            {editingId === f.id ? (
              <form onSubmit={handleRename} className="space-y-1.5 py-1">
                <input type="text" required maxLength={80} value={editName} onChange={(e) => setEditName(e.target.value)} placeholder="Fund source name" aria-label="Fund source name" className={`w-full ${inlineInputCls}`} />
                <div className="flex items-center gap-1.5">
                  <span className="flex-1" />
                  <button type="submit" disabled={busy} className="h-8 px-2.5 rounded-lg bg-primary text-on-primary text-[11px] font-semibold inline-flex items-center gap-1 disabled:opacity-50"><Check className="w-3 h-3" /> Save</button>
                  <button type="button" onClick={() => setEditingId(null)} className="h-8 px-2 text-[11px] text-slate-500 hover:text-ink">Cancel</button>
                </div>
              </form>
            ) : (
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className={`font-semibold truncate ${f.active ? 'text-ink' : 'text-slate-400 line-through'}`}>{f.name}</div>
                  <div className="text-[11px] text-slate-400 tabular-nums">
                    {f.transactionCount} {f.transactionCount === 1 ? 'entry' : 'entries'} · Balance {formatBDT(f.balancePaisa)}
                  </div>
                </div>
                {isAdmin && (
                  <div className="flex items-center gap-2.5 shrink-0">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => { setEditingId(f.id); setEditName(f.name); onError(''); }}
                      aria-label={`Rename ${f.name}`}
                      className="text-[11px] font-semibold text-primary hover:underline inline-flex items-center gap-0.5"
                    >
                      <Edit3 className="w-3 h-3" /> Edit
                    </button>
                    <button type="button" disabled={busy} onClick={() => void toggleActive(f)} className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 hover:text-ink">
                      {f.active ? 'Archive' : 'Enable'}
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        ))}
      </div>

      <p className="text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
        Archiving hides a fund source from new entries. Existing transactions and reports keep their original fund source.
      </p>
    </div>
  );
};
