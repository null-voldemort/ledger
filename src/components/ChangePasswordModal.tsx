import React, { useState } from 'react';
import { Check, Eye, EyeOff, KeyRound, X } from 'lucide-react';
import { ScrollLock } from './ScrollLock';
import { MIN_PASSWORD_LENGTH, PASSWORD_LENGTH_MESSAGE } from '../utils/passwordRules';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  onSave: (currentPassword: string, password: string) => Promise<void>;
}

const fieldClass =
  'h-11 w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 pl-3.5 pr-11 text-sm text-ink outline-none transition-colors placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-accent focus:bg-surface dark:focus:bg-slate-900 focus:ring-2 focus:ring-accent/20';
const labelClass = 'mb-1.5 block text-xs font-semibold text-slate-600 dark:text-slate-300';

const Rule: React.FC<{ ok: boolean; children: React.ReactNode }> = ({ ok, children }) => (
  <li className={`flex items-center gap-2 text-xs ${ok ? 'text-primary' : 'text-slate-400 dark:text-slate-500'}`}>
    <span className={`grid h-4 w-4 place-items-center rounded-full ${ok ? 'bg-accent text-slate-950' : 'border border-slate-300 dark:border-slate-600'}`}>
      {ok && <Check className="h-3 w-3" strokeWidth={3} />}
    </span>
    {children}
  </li>
);

export const ChangePasswordModal: React.FC<Props> = ({ isOpen, onClose, onSave }) => {
  const [current, setCurrent] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [show, setShow] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  if (!isOpen) return null;

  const longEnough = password.length >= MIN_PASSWORD_LENGTH;
  const matches = confirm.length > 0 && password === confirm;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!current) return setError('Enter your current password.');
    if (!longEnough) return setError(PASSWORD_LENGTH_MESSAGE);
    if (password !== confirm) return setError('The two new passwords do not match.');
    setBusy(true);
    try { await onSave(current, password); setCurrent(''); setPassword(''); setConfirm(''); setShow(false); }
    catch (err: any) { setError(err?.message || 'Could not change password.'); }
    finally { setBusy(false); }
  };

  const type = show ? 'text' : 'password';

  return (
    <div className="no-print fixed inset-0 z-[85] flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-sm" onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) onClose(); }}>
      <ScrollLock />
      <form onSubmit={submit} role="dialog" aria-modal="true" aria-label="Change password" data-pace-route="change-password" className="w-full max-w-md overflow-hidden rounded-2xl border border-slate-200/80 dark:border-slate-700/80 bg-surface shadow-xl">
        <div className="flex items-center gap-3 border-b border-slate-100 dark:border-slate-800 px-6 py-4">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-primary/10 dark:bg-primary/15 text-primary">
            <KeyRound className="h-5 w-5" />
          </span>
          <div className="min-w-0">
            <h2 className="text-base font-bold text-ink">Change password</h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">Choose something you can remember but others can’t guess.</p>
          </div>
          <button type="button" onClick={onClose} disabled={busy} aria-label="Close" className="ml-auto grid h-9 w-9 place-items-center rounded-lg text-slate-400 hover:text-ink hover:bg-slate-100 dark:hover:bg-slate-800"><X className="h-4 w-4" /></button>
        </div>

        <div className="space-y-4 px-6 py-5">
          {error && <div role="alert" className="rounded-xl border border-rose-200 dark:border-rose-800/60 bg-rose-50 dark:bg-rose-950/40 px-3 py-2.5 text-xs font-medium text-rose-700 dark:text-rose-300">{error}</div>}

          <label className="block">
            <span className={labelClass}>Current password</span>
            <input autoFocus type={type} autoComplete="current-password" required value={current} onChange={(e) => setCurrent(e.target.value)} className={fieldClass} />
          </label>

          <div className="grid gap-4">
            <label className="block">
              <span className={labelClass}>New password</span>
              <div className="relative">
                <input type={type} autoComplete="new-password" required value={password} onChange={(e) => setPassword(e.target.value)} className={fieldClass} />
                <button type="button" onClick={() => setShow((v) => !v)} aria-label={show ? 'Hide passwords' : 'Show passwords'} className="absolute right-1.5 top-1/2 grid h-8 w-8 -translate-y-1/2 place-items-center rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-600 dark:hover:text-slate-200">
                  {show ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </label>
            <label className="block">
              <span className={labelClass}>Repeat new password</span>
              <input type={type} autoComplete="new-password" required value={confirm} onChange={(e) => setConfirm(e.target.value)} className={fieldClass} />
            </label>
          </div>

          <ul className="space-y-1.5 rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200/60 dark:border-slate-700/60 px-3.5 py-3">
            <Rule ok={longEnough}>At least {MIN_PASSWORD_LENGTH} characters</Rule>
            <Rule ok={matches}>Both new passwords match</Rule>
          </ul>
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-slate-100 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/50 px-6 py-4">
          <button type="button" onClick={onClose} disabled={busy} className="h-10 rounded-xl border border-slate-200 dark:border-slate-700 bg-surface dark:bg-slate-800 px-5 text-xs font-semibold text-slate-700 dark:text-slate-200 transition-colors hover:bg-slate-50 dark:hover:bg-slate-700">Cancel</button>
          <button disabled={busy || !current || !longEnough || !matches} className="h-10 rounded-xl bg-primary hover:bg-primary-hover dark:bg-primary dark:hover:bg-primary-hover px-5 text-xs font-semibold text-white dark:text-slate-950 transition-colors disabled:opacity-50">{busy ? 'Saving…' : 'Save password'}</button>
        </div>
      </form>
    </div>
  );
};
