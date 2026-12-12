import React, { useEffect, useRef, useState } from 'react';
import { Eye, EyeOff, KeyRound, Lock, LogOut, ShieldOff, User, X } from 'lucide-react';
import type { AppUser } from '../types';
import { fatherLogin } from '../utils/auth';
import { getTheme } from '../utils/theme';
import { ScrollLock } from './ScrollLock';

interface FatherModeModalProps {
  isOpen: boolean;
  currentUser: AppUser | null;
  onClose: () => void;
  onUnlocked: (user: AppUser) => void;
  onSignOut: () => Promise<void> | void;
}

export const FatherModeModal: React.FC<FatherModeModalProps> = ({
  isOpen,
  currentUser,
  onClose,
  onUnlocked,
  onSignOut,
}) => {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const userRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    setUsername('');
    setPassword('');
    setShowPassword(false);
    setError('');
    setBusy(false);
    const frame = window.requestAnimationFrame(() => userRef.current?.focus());
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const activeFather = Boolean(currentUser?.isFather);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setError('');
    setBusy(true);
    try {
      const unlocked = await fatherLogin(username, password, getTheme());
      onUnlocked(unlocked);
    } catch (err: any) {
      setError(err?.message || 'Access denied.');
    } finally {
      setBusy(false);
    }
  };

  const handleExit = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await onSignOut();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="no-print fixed inset-0 z-[120] flex items-center justify-center p-4 bg-slate-950/75 backdrop-blur-sm"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
    >
      <ScrollLock />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Restricted access"
        data-pace-stealth="true"
        className="w-full max-w-sm rounded-2xl bg-surface border border-slate-200 dark:border-slate-700 shadow-2xl overflow-hidden"
      >
        <div className="px-5 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-9 h-9 rounded-xl bg-slate-900 dark:bg-slate-800 text-accent grid place-items-center shrink-0">
              {activeFather ? <ShieldOff className="w-4 h-4" /> : <KeyRound className="w-4 h-4" />}
            </span>
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-ink">
                {activeFather ? 'Father Mode Active' : 'Father Mode'}
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                {activeFather
                  ? 'Stealth session — no entries logged'
                  : 'Private administrative mode'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            aria-label="Close"
            className="w-8 h-8 rounded-lg text-slate-400 hover:text-ink hover:bg-slate-100 dark:hover:bg-slate-800 grid place-items-center transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {activeFather ? (
          <div className="p-5 space-y-4">
            <div className="rounded-xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-700 p-3.5 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              Additions, edits, and deletions are running in stealth mode without audit, activity, or bin records.
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={onClose}
                disabled={busy}
                className="h-9 px-3.5 rounded-xl text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              >
                Continue
              </button>
              <button
                type="button"
                onClick={handleExit}
                disabled={busy}
                className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold disabled:opacity-60 transition-colors"
              >
                <LogOut className="w-3.5 h-3.5" />
                {busy ? 'Exiting...' : 'Exit Father Mode'}
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="p-5 space-y-3.5" autoComplete="off">
            {error && (
              <div
                role="alert"
                className="rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/60 px-3 py-2 text-xs text-rose-700 dark:text-rose-300 font-medium"
              >
                {error}
              </div>
            )}

            <div>
              <label
                htmlFor="father-mode-user"
                className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1"
              >
                Username
              </label>
              <div className="relative">
                <User className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  ref={userRef}
                  id="father-mode-user"
                  name="stealth-user"
                  type="text"
                  autoComplete="off"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  required
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  className="w-full h-10 pl-9 pr-3 text-sm bg-slate-50 dark:bg-slate-900 text-ink border border-slate-200 dark:border-slate-700 rounded-xl focus:outline-none focus:border-accent focus:ring-2 focus:ring-accent/20"
                />
              </div>
            </div>

            <div>
              <label
                htmlFor="father-mode-pass"
                className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1"
              >
                Password
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  id="father-mode-pass"
                  name="stealth-pass"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="off"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full h-10 pl-9 pr-10 text-sm bg-slate-50 dark:bg-slate-900 text-ink border border-slate-200 dark:border-slate-700 rounded-xl focus:outline-none focus:border-accent focus:ring-2 focus:ring-accent/20"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="absolute right-2 top-1/2 -translate-y-1/2 w-7 h-7 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 grid place-items-center"
                >
                  {showPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                </button>
              </div>
            </div>

            <div className="pt-2 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={onClose}
                disabled={busy}
                className="h-9 px-3.5 rounded-xl text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy}
                className="h-9 px-4 rounded-xl bg-slate-900 hover:bg-slate-800 dark:bg-primary dark:hover:bg-primary-hover text-white dark:text-slate-950 text-xs font-semibold disabled:opacity-60 transition-colors"
              >
                {busy ? 'Checking...' : 'Enter'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};
