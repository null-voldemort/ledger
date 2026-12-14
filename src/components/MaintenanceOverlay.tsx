import React from 'react';
import { Loader2, DatabaseBackup } from 'lucide-react';

interface Props {
  since?: number;
}

export const MaintenanceOverlay: React.FC<Props> = ({ since }) => {
  const [now, setNow] = React.useState(Date.now());
  React.useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const secs = since ? Math.max(0, Math.floor((now - since) / 1000)) : 0;
  const mm = String(Math.floor(secs / 60)).padStart(2, '0');
  const ss = String(secs % 60).padStart(2, '0');
  return (
    <div role="alertdialog" aria-modal="true" aria-live="assertive" aria-label="Backup in progress"
      className="no-print fixed inset-0 z-[1000] flex items-center justify-center p-6 bg-slate-950/80 backdrop-blur-md">
      <div className="w-full max-w-md rounded-2xl bg-surface shadow-xl border border-slate-200/80 dark:border-slate-700/80 p-8 text-center">
        <span className="mx-auto grid place-items-center w-14 h-14 rounded-2xl bg-amber-50 dark:bg-amber-950/40 text-amber-600 dark:text-amber-400 mb-4">
          <DatabaseBackup className="w-7 h-7" />
        </span>
        <h2 className="text-lg font-bold text-ink">Database Backup In Progress</h2>
        <p className="text-sm text-slate-600 dark:text-slate-300 mt-2">
          A data backup is currently running. Entries cannot be added, edited, or deleted until it finishes.
          This screen closes automatically once complete.
        </p>
        <div className="mt-5 inline-flex items-center gap-2 text-xs font-semibold text-slate-500 dark:text-slate-400 tabular-nums">
          <Loader2 className="w-4 h-4 animate-spin text-primary" />
          {since ? `Waiting ${mm}:${ss}` : 'Waiting…'}
        </div>
      </div>
    </div>
  );
};
