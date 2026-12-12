import { useSyncExternalStore } from 'react';
import type { ThemeMode } from '../types';

export type Theme = ThemeMode;

export interface ThemeMeta {
  id: Theme;
  label: string;
  subtitle: string;
  isDark: boolean;
  canvasSwatch: string;
  surfaceSwatch: string;
  accentSwatch: string;
  loginRgb: string;
}

export const THEME_OPTIONS: readonly ThemeMeta[] = [
  {
    id: 'light',
    label: 'Evergreen',
    subtitle: 'Clean white, deep green',
    isDark: false,
    canvasSwatch: '#f5fbf8',
    surfaceSwatch: '#ffffff',
    accentSwatch: '#006c45',
    loginRgb: '0, 108, 69',
  },
  {
    id: 'cream-blue',
    label: 'Harbor',
    subtitle: 'Cool white, ink blue',
    isDark: false,
    canvasSwatch: '#f6f9fd',
    surfaceSwatch: '#ffffff',
    accentSwatch: '#005ba6',
    loginRgb: '0, 91, 166',
  },
  {
    id: 'dark',
    label: 'Graphite',
    subtitle: 'Neutral charcoal, soft mint',
    isDark: true,
    canvasSwatch: '#07090c',
    surfaceSwatch: '#171a1c',
    accentSwatch: '#6ccea6',
    loginRgb: '108, 206, 166',
  },
  {
    id: 'midnight-blue',
    label: 'Night Harbor',
    subtitle: 'Deep navy, sky blue',
    isDark: true,
    canvasSwatch: '#030915',
    surfaceSwatch: '#111a26',
    accentSwatch: '#71c1f7',
    loginRgb: '113, 193, 247',
  },
  {
    id: 'obsidian-amber',
    label: 'Aubergine',
    subtitle: 'Plum dark, soft lavender',
    isDark: true,
    canvasSwatch: '#0b0710',
    surfaceSwatch: '#1c1722',
    accentSwatch: '#c2a7f4',
    loginRgb: '194, 167, 244',
  },
  {
    id: 'mulberry',
    label: 'Mulberry',
    subtitle: 'Bright white with rich plum',
    isDark: false,
    canvasSwatch: '#FAF8FA',
    surfaceSwatch: '#FFFFFF',
    accentSwatch: '#4A154B',
    loginRgb: '97, 31, 105',
  },
  {
    id: 'neumorphic',
    label: 'Clay',
    subtitle: 'Soft grey-blue, indigo accent',
    isDark: false,
    canvasSwatch: '#e4e8ee',
    surfaceSwatch: '#e4e8ee',
    accentSwatch: '#4361ee',
    loginRgb: '67, 97, 238',
  },
] as const;

const VALID_THEME_IDS = new Set<string>(THEME_OPTIONS.map((t) => t.id));
// Theme choices are stored per signed-in user, never in one shared slot, so one person's
// choice can't leak to another person using the same browser. The server copy
// (users.theme) stays the source of truth; this key only prevents a flash on reload.
const LEGACY_THEME_KEY = 'pace_theme_pref';
const THEME_OWNER_KEY = 'pace_theme_owner';
const themeKeyFor = (owner: string) => `pace_theme_pref:${owner}`;
let themeOwner: string | null = null;

/** Call with the signed-in user's id (or null on sign-out) before applying their theme. */
export function setThemeOwner(userId: string | null): void {
  themeOwner = userId || null;
  try {
    localStorage.removeItem(LEGACY_THEME_KEY);
    if (themeOwner) localStorage.setItem(THEME_OWNER_KEY, themeOwner);
    else localStorage.removeItem(THEME_OWNER_KEY);
  } catch { /* storage unavailable */ }
}

export function normalizeTheme(value: unknown, fallback: Theme = 'light'): Theme {
  return typeof value === 'string' && VALID_THEME_IDS.has(value) ? (value as Theme) : fallback;
}

export function getThemeMeta(t: Theme): ThemeMeta {
  return THEME_OPTIONS.find((item) => item.id === t) || THEME_OPTIONS[0];
}

export function isDarkTheme(t: Theme): boolean {
  return getThemeMeta(t).isDark;
}

export function initialTheme(): Theme {
  try {
    const owner = themeOwner || localStorage.getItem(THEME_OWNER_KEY);
    const saved = owner ? localStorage.getItem(themeKeyFor(owner)) : null;
    if (saved && VALID_THEME_IDS.has(saved)) return saved as Theme;
  } catch { /* storage unavailable */ }
  try {
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  } catch {
    return 'light';
  }
}

function detectDomTheme(): Theme {
  if (typeof document === 'undefined') return 'light';
  const attr = document.documentElement.dataset.theme;
  if (attr && VALID_THEME_IDS.has(attr)) return attr as Theme;
  return document.documentElement.classList.contains('dark') ? 'dark' : 'light';
}

let current: Theme = detectDomTheme();
const listeners = new Set<() => void>();

export function getTheme(): Theme {
  return current;
}

function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

export function useTheme(): Theme {
  return useSyncExternalStore(subscribe, getTheme, getTheme);
}

export interface ThemeOrigin { x: number; y: number }

type ViewTransitionLike = { ready: Promise<void>; finished: Promise<void> };
type StartViewTransition = (cb: () => void) => ViewTransitionLike;

const FX_KEY = 'pace_fx_low';

function readLowEndHint(): boolean {
  try {
    if (localStorage.getItem(FX_KEY) === '1') return true;
  } catch { /* storage unavailable */ }
  try {
    const nav = navigator as Navigator & { deviceMemory?: number };
    if (nav.hardwareConcurrency && nav.hardwareConcurrency <= 2) return true;
    if (nav.deviceMemory && nav.deviceMemory <= 2) return true;
    if (window.matchMedia('(prefers-reduced-data: reduce)').matches) return true;
  } catch { /* ignore */ }
  return false;
}

let lowEnd = typeof window !== 'undefined' ? readLowEndHint() : false;

function markLowEnd() {
  lowEnd = true;
  try { localStorage.setItem(FX_KEY, '1'); } catch { /* ignore */ }
}

function watchFrames(ms: number) {
  let last = 0;
  let frames = 0;
  let slow = 0;
  const end = performance.now() + ms;
  const tick = (now: number) => {
    if (last) {
      frames++;
      if (frames > 2 && now - last > 28) slow++;
    }
    last = now;
    if (now < end) requestAnimationFrame(tick);
    else if (frames > 10 && slow / (frames - 2) > 0.2) markLowEnd();
  };
  requestAnimationFrame(tick);
}

const REVEAL_ENABLED = true;
const REVEAL_MS = 500;
const REVEAL_EASE = 'cubic-bezier(0.22, 1, 0.36, 1)';

export function applyTheme(raw: Theme, opts?: { origin?: ThemeOrigin }): void {
  const t = normalizeTheme(raw);
  const root = document.documentElement;
  const darkFlag = isDarkTheme(t);
  try {
    if (themeOwner) localStorage.setItem(themeKeyFor(themeOwner), t);
  } catch { /* storage unavailable */ }

  if (
    t === current &&
    root.dataset.theme === t &&
    root.classList.contains('dark') === darkFlag
  ) {
    return;
  }
  current = t;

  const commit = () => {
    root.classList.add('theme-switching');
    root.dataset.theme = t;
    root.classList.toggle('dark', darkFlag);
    listeners.forEach((fn) => fn());
  };
  const release = () => {
    requestAnimationFrame(() => requestAnimationFrame(() => root.classList.remove('theme-switching')));
  };
  const animate = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const vt = (document as Document & { startViewTransition?: StartViewTransition }).startViewTransition;
  if (!animate || typeof vt !== 'function' || document.visibilityState !== 'visible') {
    commit();
    release();
    return;
  }

  const origin = opts?.origin;
  const reveal = REVEAL_ENABLED && !!origin && !lowEnd;
  try {
    if (reveal) root.classList.add('theme-reveal');
    const transition = vt.call(document, commit);
    if (reveal && origin) {
      const { x, y } = origin;
      const radius = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y));
      transition.ready
        .then(() => {
          root.animate(
            { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${Math.ceil(radius)}px at ${x}px ${y}px)`] },
            { duration: REVEAL_MS, easing: REVEAL_EASE, pseudoElement: '::view-transition-new(root)' },
          );
          watchFrames(REVEAL_MS);
        })
        .catch(() => { /* transition skipped */ });
    }
    transition.finished.catch(() => undefined).finally(() => {
      root.classList.remove('theme-reveal');
      release();
    });
  } catch {
    root.classList.remove('theme-reveal');
    commit();
    release();
  }
}
