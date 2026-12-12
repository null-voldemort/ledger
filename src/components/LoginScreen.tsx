import React, { useEffect, useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { DevelopedBy } from './DevelopedBy';
import { login, getSetupStatus, setupFirstAdmin } from '../utils/auth';
import { AppUser } from '../types';
import logoFull from '../logo/logo-full.png';
import { LoginStage } from './LoginStage';
import { BRAND_NAME } from '../brand';
import { isDarkTheme, useTheme } from '../utils/theme';
import { MIN_PASSWORD_LENGTH, PASSWORD_LENGTH_MESSAGE } from '../utils/passwordRules';

interface LoginScreenProps {
  onUnlock: (user: AppUser) => void;
}

export const LoginScreen: React.FC<LoginScreenProps> = ({ onUnlock }) => {
  const dark = isDarkTheme(useTheme());
  const [needsSetup, setNeedsSetup] = useState<boolean | null>(null);
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [shake, setShake] = useState(0);
  const [canAutoFocus] = useState(() => typeof window !== 'undefined' && !window.matchMedia('(pointer: coarse)').matches);

  useEffect(() => {
    let mounted = true;
    getSetupStatus()
      .then((s) => {
        if (!mounted) return;
        setNeedsSetup(s.needsSetup);
      })
      .catch(() => { if (mounted) setNeedsSetup(false); });
    return () => { mounted = false; };
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;

    if (needsSetup) {
      const name = username.trim();
      if (name.length < 3) { setError('Username must be at least 3 characters.'); return; }
      if (password.length < MIN_PASSWORD_LENGTH) { setError(PASSWORD_LENGTH_MESSAGE); return; }
      if (password !== confirmPassword) { setError('Passwords do not match.'); return; }
      setBusy(true);
      setError('');
      try {
        const user = await setupFirstAdmin({
          username: name,
          displayName: displayName.trim() || name,
          password,
        });
        onUnlock(user);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Could not complete setup.');
        setShake((n) => n + 1);
      } finally {
        setBusy(false);
      }
      return;
    }

    const name = username.trim();
    if (name.length < 2) { setError('Enter your username.'); return; }
    if (!password) { setError('Enter your password.'); return; }
    setBusy(true);
    setError('');

    try {
      const user = await login(name, password);
      onUnlock(user);
    } catch (err) {
      await new Promise((r) => setTimeout(r, 300));
      setError(err instanceof Error ? err.message : 'Could not log in.');
      setShake((n) => n + 1);
      setPassword('');
    } finally {
      setBusy(false);
    }
  };

  const labelCls = 'block mb-2 pl-1 text-sm font-semibold text-slate-700 dark:text-slate-300';
  const fieldCls = 'login-input clay-field block w-full h-14 px-5 text-[15px] text-ink placeholder:text-slate-500 dark:placeholder:text-slate-500 focus:outline-none';

  return (
    <div className="clay-page relative min-h-dvh w-full overflow-hidden bg-canvas text-ink">
      <span aria-hidden="true" className="clay-blob clay-blob-a" />
      <span aria-hidden="true" className="clay-blob clay-blob-b" />

      <div className="relative z-10 min-h-dvh grid grid-cols-1 lg:grid-cols-[1.05fr_1fr] items-center gap-8 lg:gap-4 px-5 py-8 sm:px-10 lg:px-16">
        {/* Intro + clay scene (desktop) */}
        <section className="hidden lg:flex flex-col items-center justify-center">
          <div className="clay-logo-card">
            <img src={logoFull} alt={BRAND_NAME} width={935} height={257} draggable={false} className="select-none" />
          </div>
          <LoginStage busy={busy} className="mt-10" />
        </section>

        {/* Sign-in card */}
        <section className="flex flex-col items-center">
          <div className="clay-logo-card clay-logo-card-compact">
            <img src={logoFull} alt={BRAND_NAME} width={935} height={257} draggable={false} className="select-none" />
          </div>
          <form
            key={shake}
            onSubmit={handleSubmit}
            noValidate
            className={`clay-card w-full max-w-[26rem] p-7 sm:p-9 ${shake ? 'login-shake' : ''}`}
          >
            <div className="mb-7">
              <div className="min-w-0">
                <h1 className="font-display text-2xl font-bold tracking-tight text-ink">
                  {needsSetup ? 'Create admin account' : 'Sign in'}
                </h1>
                {needsSetup && (
                  <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
                    First run: set up the administrator login.
                  </p>
                )}
              </div>
            </div>

            <div className="space-y-5">
              <div>
                <label htmlFor="username" className={labelCls}>Username</label>
                <input
                  id="username"
                  type="text"
                  autoFocus={canAutoFocus && !username}
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  autoComplete="username"
                  placeholder="Enter username"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  className={fieldCls}
                />
              </div>

              {needsSetup && (
                <div>
                  <label htmlFor="displayName" className={labelCls}>Full name</label>
                  <input
                    id="displayName"
                    type="text"
                    autoComplete="name"
                    placeholder="Enter full name"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    className={fieldCls}
                  />
                </div>
              )}

              <div>
                <label htmlFor="password" className={labelCls}>
                  Password
                  {needsSetup && <span className="ml-1.5 font-normal text-slate-400">{MIN_PASSWORD_LENGTH}+ characters</span>}
                </label>
                <div className="relative">
                  <input
                    id="password"
                    type={showPassword ? 'text' : 'password'}
                    autoFocus={canAutoFocus && Boolean(username)}
                    autoComplete={needsSetup ? 'new-password' : 'current-password'}
                    placeholder="Enter password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className={`${fieldCls} pr-14`}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    className="absolute right-2 top-1/2 -translate-y-1/2 flex items-center justify-center w-10 h-10 rounded-full text-slate-500 hover:text-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                    title={showPassword ? 'Hide password' : 'Show password'}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                  >
                    {showPassword ? <EyeOff className="w-[18px] h-[18px]" /> : <Eye className="w-[18px] h-[18px]" />}
                  </button>
                </div>
              </div>

              {needsSetup && (
                <div>
                  <label htmlFor="confirmPassword" className={labelCls}>Confirm password</label>
                  <input
                    id="confirmPassword"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    placeholder="Repeat password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    className={fieldCls}
                  />
                </div>
              )}
            </div>

            {error ? (
              <div className="mt-4 px-4 py-3 rounded-2xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800/60 text-rose-700 dark:text-rose-200 text-sm font-medium" role="alert">
                {error}
              </div>
            ) : (
              <div className="h-4" aria-hidden="true" />
            )}

            <button
              type="submit"
              disabled={busy || needsSetup === null}
              className="clay-button mt-3 w-full h-14 text-base font-semibold text-on-primary disabled:cursor-wait disabled:opacity-70 focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-accent"
            >
              {busy
                ? (needsSetup ? 'Creating account…' : 'Signing in…')
                : needsSetup
                  ? 'Create account'
                  : 'Sign in'}
            </button>

            {needsSetup === false && (
              <p className="mt-5 text-center text-xs text-slate-500 dark:text-slate-400">
                Forgot your password? Ask an administrator to reset it.
              </p>
            )}
          </form>

          <DevelopedBy tone={dark ? 'dark' : 'light'} className="mt-4" />
        </section>
      </div>
    </div>
  );
};
