import type { LedgerView } from '../components/Sidebar';

/** Public, copyable URL names for the application's main pages. */
export const VIEW_PATHS: Record<LedgerView, string> = {
  home: 'dashboard',
  ledger: 'daily-ledger',
  sheet: 'sheet',
  rent: 'office-rent',
  employees: 'employees',
  salary: 'salary',
  loans: 'loans',
  audit: 'audit-locks',
};

const PATH_VIEWS = Object.fromEntries(
  Object.entries(VIEW_PATHS).map(([view, path]) => [path, view as LedgerView]),
) as Record<string, LedgerView>;

// Keep old links working, while all newly generated links use the descriptive names above.
const LEGACY_PATHS: Record<string, LedgerView> = {
  home: 'home',
  dashboard: 'home',
  ledger: 'ledger',
  sheet: 'sheet',
  rent: 'rent',
  employees: 'employees',
  salary: 'salary',
  loans: 'loans',
  audit: 'audit',
};

export function pageHashForView(view: LedgerView): string {
  return `#${VIEW_PATHS[view]}`;
}

/** Returns the app view represented by the first path segment in a hash route. */
export function viewFromHash(hash: string): LedgerView | null {
  const path = String(hash || '').replace(/^#\/?/, '').split(/[/?]/, 1)[0].toLowerCase();
  if (!path || path === 'login') return null;
  return PATH_VIEWS[path] || LEGACY_PATHS[path] || null;
}

/** Converts an old/unknown page hash to a canonical page hash while retaining modal segments. */
export function canonicalHashForAuthenticatedUser(hash: string): string {
  const rawPath = String(hash || '').replace(/^#\/?/, '');
  const parts = rawPath.split('/').filter(Boolean);
  const rawPage = (parts[0] || '').toLowerCase();
  const view = rawPage === 'login' ? null : (PATH_VIEWS[rawPage] || LEGACY_PATHS[rawPage] || null);
  const canonicalPage = view ? VIEW_PATHS[view] : VIEW_PATHS.home;

  if (parts.length <= 1 || !view) return `#${canonicalPage}`;

  // Preserve descriptive modal paths; the modal-history manager owns their lifecycle.
  const modalIndex = parts.findIndex((part) => part.toLowerCase() === 'modal');
  if (modalIndex < 0) return `#${canonicalPage}`;
  return `#${[canonicalPage, ...parts.slice(modalIndex)].join('/')}`;
}

export function isLoginHash(hash: string): boolean {
  return String(hash || '').replace(/^#\/?/, '').split('/')[0].toLowerCase() === 'login';
}

export function isPlainLeftClick(e: {
  button: number;
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
}): boolean {
  return e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey;
}

export function modalHash(view: LedgerView, ...segments: Array<string | undefined | null>): string {
  const cleaned = segments
    .filter((s): s is string => Boolean(s))
    .map((s) => s.replace(/^\/+|\/+$/g, ''))
    .filter(Boolean);
  if (cleaned.length === 0) return pageHashForView(view);
  return `#${[VIEW_PATHS[view], 'modal', ...cleaned].join('/')}`;
}

export function appendModalHash(baseHashOrPath: string, ...segments: Array<string | undefined | null>): string {
  const base = String(baseHashOrPath || '').replace(/^#\/?|\/+$/g, '') || VIEW_PATHS.home;
  const cleaned = segments
    .filter((s): s is string => Boolean(s))
    .map((s) => s.replace(/^\/+|\/+$/g, ''))
    .filter(Boolean);
  return cleaned.length > 0 ? `#${[base, 'modal', ...cleaned].join('/')}` : `#${base}`;
}

export function extractModalLayers(hash: string): string[] {
  const rawPath = String(hash || '').replace(/^#\/?/, '');
  const parts = rawPath.split('/').filter(Boolean);
  if (parts.length <= 1) return [];
  const modalStart = parts.findIndex((p, idx) => idx > 0 && p.toLowerCase() === 'modal');
  if (modalStart < 0) return [];
  const layers: string[] = [];
  let current: string[] = [];
  for (let i = modalStart + 1; i < parts.length; i += 1) {
    if (parts[i].toLowerCase() === 'modal') {
      if (current.length > 0) {
        layers.push(current.join('/'));
        current = [];
      }
    } else {
      current.push(parts[i]);
    }
  }
  if (current.length > 0) {
    layers.push(current.join('/'));
  }
  return layers;
}
