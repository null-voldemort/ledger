import React, { useRef, useState } from 'react';
import { Database, Download, Upload, X } from 'lucide-react';
import { downloadFullBackup, downloadSqliteBackup, restoreFullBackup, restoreSqliteBackup } from '../utils/cloud';
import { DatabaseWipeCard } from './DatabaseWipeCard';
import { ScrollLock } from './ScrollLock';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  isAdmin: boolean;
  onRestored: () => void;
  onFactoryReset?: () => void;
  onToast: (msg: string) => void;
  embedded?: boolean;
}

export const BackupModal: React.FC<Props> = ({ isOpen, onClose, isAdmin, onRestored, onFactoryReset, onToast, embedded = false }) => {
  const [parsedBackup, setParsedBackup] = useState<any>(null);
  const fileReaderRef = useRef<FileReader | null>(null);
  const [restoreFile, setRestoreFile] = useState<File | null>(null);
  const [fileName, setFileName] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  if (!isOpen) return null;

  const handleDownload = async () => {
    setBusy(true);
    setError('');
    try {
      await downloadFullBackup();
      onToast('JSON backup download started');
    } catch (err: any) {
      setError(err?.message || 'Backup export failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    fileReaderRef.current?.abort();
    fileReaderRef.current = null;
    setError('');
    setFileName(file.name);
    setRestoreFile(file);
    setParsedBackup(null);
    if (/\.(sqlite|sqlite3|db)$/i.test(file.name) || file.type === 'application/vnd.sqlite3') return;
    const reader = new FileReader();
    fileReaderRef.current = reader;
    reader.onload = () => {
      if (fileReaderRef.current !== reader) return;
      fileReaderRef.current = null;
      try {
        const json = JSON.parse(String(reader.result || ''));
        if (!json || json.format !== 'pace-it-ledger-backup' || !json.tables) {
          setError('Selected file is not a valid Pace IT Ledger full backup.');
          setParsedBackup(null);
          setRestoreFile(null);
          return;
        }
        setParsedBackup(json);
      } catch {
        setError('Could not parse JSON backup file.');
        setParsedBackup(null);
        setRestoreFile(null);
      }
    };
    reader.onerror = () => {
      if (fileReaderRef.current === reader) {
        fileReaderRef.current = null;
        setError('Could not read the selected backup file.');
        setParsedBackup(null);
        setRestoreFile(null);
      }
    };
    reader.readAsText(file);
  };

  const handleRestore = async (e: React.FormEvent) => {
    e.preventDefault();
    const sqliteFile = Boolean(restoreFile && (/\.(sqlite|sqlite3|db)$/i.test(restoreFile.name) || restoreFile.type === 'application/vnd.sqlite3'));
    if (!sqliteFile && !parsedBackup) return;
    setBusy(true);
    setError('');
    try {
      if (sqliteFile && restoreFile) {
        const result = await restoreSqliteBackup(restoreFile, password);
        onToast(`SQLite backup restored — ${result.transactionCount.toLocaleString()} transactions`);
      } else if (parsedBackup) {
        await restoreFullBackup(parsedBackup, password);
        onToast('JSON backup restored — reloading data');
      } else {
        throw new Error('Select a valid SQLite or JSON backup file.');
      }
      onRestored();
      onClose();
    } catch (err: any) {
      setError(err?.message || 'Restore failed.');
    } finally {
      setBusy(false);
    }
  };

  const body = (
    <>
      {!embedded && (
      <div className="flex items-center gap-3">
        <span className="grid place-items-center w-10 h-9 rounded-xl bg-primary/10 dark:bg-primary/15 text-primary shrink-0">
          <Database className="w-5 h-5" />
        </span>
        <div>
          <h2 className="text-base font-bold text-ink">Database &amp; Backup</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">Export, restore, or reset the ledger, staff, receipts, and hash chain.</p>
        </div>
        <button type="button" onClick={onClose} aria-label="Close" className="ml-auto grid place-items-center w-9 h-9 rounded-lg text-slate-400 hover:text-ink hover:bg-slate-100 dark:hover:bg-slate-800">
            <X className="w-4 h-4" />
          </button>
      </div>
      )}

      {error && <div className="rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/60 px-3.5 py-2 text-xs text-rose-700 dark:text-rose-300">{error}</div>}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
      <div className="rounded-xl border border-accent-border dark:border-brand-800/60 bg-accent-soft/70 dark:bg-primary/10 p-3 flex items-center justify-between gap-3">
        <div>
          <div className="text-sm font-bold text-ink">Download Full SQLite Backup</div>
          <div className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">Recommended for large ledgers. Snapshot is made by SQLite and downloaded as a file without buffering it in the browser.</div>
        </div>
        <button
          type="button"
          disabled={busy}
          onClick={async () => {
            setBusy(true); setError('');
            try { await downloadSqliteBackup(); onToast('SQLite ledger backup download started'); }
            catch (err: any) { setError(err?.message || 'SQLite backup export failed.'); }
            finally { setBusy(false); }
          }}
          className="shrink-0 h-9 px-4 rounded-xl bg-primary hover:bg-primary-hover text-on-primary text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
        >
          <Download className="w-4 h-4" /> Download
        </button>
      </div>

      <div className="rounded-xl border border-slate-200/70 dark:border-slate-700/70 bg-slate-50/70 dark:bg-slate-900/50 p-3 flex items-center justify-between gap-3">
        <div>
          <div className="text-sm font-bold text-ink">Download Full JSON Backup (legacy)</div>
          <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">Compatible with earlier backup files; large databases should use SQLite format.</div>
        </div>
        <button
          type="button"
          disabled={busy}
          onClick={handleDownload}
          className="shrink-0 h-9 px-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-surface dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-ink text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
        >
          <Download className="w-4 h-4 text-primary" /> JSON
        </button>
      </div>
      </div>

      {isAdmin && (
        <>
          <form onSubmit={handleRestore} className="rounded-xl border border-amber-200 dark:border-amber-800/60 bg-amber-50/50 dark:bg-amber-950/30 p-3 space-y-3">
            <div>
              <div className="text-sm font-bold text-ink">Restore from Full Backup (Admin Only)</div>
              <div className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">SQLite restores are streamed to disk, integrity-checked, and keep the current database as a pre-restore file. They require the same installation's audit-signing key. Legacy JSON restores remain available for smaller backups.</div>
            </div>
            <label className="h-10 px-3.5 rounded-xl border border-dashed border-amber-300 dark:border-amber-700 bg-surface dark:bg-slate-900 flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
              <Upload className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
              <span className="truncate">{fileName || 'Choose a .sqlite or legacy .json backup'}</span>
              <input type="file" accept="application/json,.json,.sqlite,.sqlite3,.db,application/vnd.sqlite3" onChange={handleFile} className="hidden" />
            </label>
            {(parsedBackup || (restoreFile && (/\.(sqlite|sqlite3|db)$/i.test(restoreFile.name) || restoreFile.type === 'application/vnd.sqlite3'))) && (
              <>
                <input
                  type="password"
                  required
                  placeholder="Confirm your Admin password to restore"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full h-9 px-3 text-xs bg-surface dark:bg-slate-900 text-ink border border-amber-300 dark:border-amber-700 rounded-xl focus:outline-none focus:border-amber-500"
                />
                <button disabled={busy || (!parsedBackup && !(restoreFile && (/\.(sqlite|sqlite3|db)$/i.test(restoreFile.name) || restoreFile.type === 'application/vnd.sqlite3')))} className="w-full h-9 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold disabled:opacity-50">
                  {busy ? 'Restoring...' : 'Restore Database Snapshot'}
                </button>
              </>
            )}
          </form>

          <DatabaseWipeCard
            onWiped={() => { onRestored(); onClose(); }}
            onFactoryReset={() => { onClose(); onFactoryReset?.(); }}
            onToast={onToast}
          />
        </>
      )}
    </>
  );

  if (embedded) {
    return <div className="space-y-4">{body}</div>;
  }

  return (
    <div className="no-print fixed inset-0 z-[75] flex items-center justify-center p-3 sm:p-6 bg-slate-950/60 backdrop-blur-sm">
      <ScrollLock />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Database Backup and Restore"
        className="bg-surface w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-2xl shadow-xl border border-slate-200/80 dark:border-slate-700/80 p-6 space-y-4"
      >
        {body}
      </div>
    </div>
  );
};
