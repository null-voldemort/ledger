import React, { useEffect, useState } from 'react';
import { Check, Monitor } from 'lucide-react';
import { fetchLoginTheme, saveLoginTheme } from '../utils/cloud';
import { THEME_OPTIONS } from '../utils/theme';
import { setStoredLoginTheme } from '../utils/loginTheme';

interface Props {
  onToast: (message: string) => void;
}

export const LoginThemeSetting: React.FC<Props> = ({ onToast }) => {
  const [value, setValue] = useState<string | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    void fetchLoginTheme().then((theme) => { if (alive) setValue(theme); });
    return () => { alive = false; };
  }, []);

  const choose = async (next: string | null) => {
    if (busy || next === value) return;
    setBusy(true);
    try {
      const saved = await saveLoginTheme(next);
      setValue(saved);
      setStoredLoginTheme(saved);
      onToast(saved ? 'Login page theme updated for everyone' : 'Login page now follows each device');
    } catch (err) {
      onToast((err as Error)?.message || 'Could not save the login theme');
    } finally {
      setBusy(false);
    }
  };

  const tile = (active: boolean) => `relative text-left rounded-xl border p-2.5 transition-colors disabled:opacity-60 ${active ? 'border-accent ring-2 ring-accent/25 bg-accent/5' : 'border-slate-200 dark:border-slate-700 bg-surface hover:border-slate-300 dark:hover:border-slate-600'}`;

  return (
    <section className="rounded-xl border border-slate-200/70 dark:border-slate-700/70 bg-surface p-3.5">
      <h3 className="text-[13px] font-bold text-ink">Login page theme</h3>
      <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 mb-3">
        The look of the sign-in screen for everyone, on every device. After signing in, each person still sees the theme they picked for themselves.
      </p>
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2.5" role="radiogroup" aria-label="Login page theme">
        <button type="button" role="radio" aria-checked={value === null} disabled={busy || value === undefined} onClick={() => void choose(null)} className={tile(value === null)}>
          <div className="h-14 rounded-lg border border-dashed border-slate-300 dark:border-slate-600 flex items-center justify-center text-slate-400"><Monitor className="w-5 h-5" /></div>
          <div className="mt-2 text-xs font-bold text-ink">Follow each device</div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400">Light or dark to match the device</div>
          {value === null && <Check className="w-4 h-4 text-accent absolute top-2 right-2" />}
        </button>
        {THEME_OPTIONS.map((t) => (
          <button key={t.id} type="button" role="radio" aria-checked={value === t.id} disabled={busy || value === undefined} onClick={() => void choose(t.id)} className={tile(value === t.id)}>
            <div className="h-14 rounded-lg overflow-hidden border border-black/5 flex items-center justify-center gap-2" style={{ background: t.canvasSwatch }}>
              <span className="h-8 w-14 rounded-md shadow-sm" style={{ background: t.surfaceSwatch }} />
              <span className="h-5 w-5 rounded-full" style={{ background: t.accentSwatch }} />
            </div>
            <div className="mt-2 text-xs font-bold text-ink">{t.label}</div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400">{t.subtitle}</div>
            {value === t.id && <Check className="w-4 h-4 text-accent absolute top-2 right-2" />}
          </button>
        ))}
      </div>
    </section>
  );
};
