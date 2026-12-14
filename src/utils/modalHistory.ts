import { extractModalLayers } from './appRoutes';

const MODAL_SELECTOR =
  '[role="dialog"][aria-modal="true"], [role="alertdialog"][aria-modal="true"]';
const MODAL_DEPTH_KEY = '__paceModalDepth';
const MODAL_PUSHED_KEY = '__paceModalPushed';
const MODAL_ROUTES_KEY = '__paceModalRoutes';
const APP_ENTRY_KEY = '__paceAppEntry';

type HistoryState = Record<string, unknown>;

function asHistoryState(value: unknown): HistoryState {
  return value && typeof value === 'object' ? (value as HistoryState) : {};
}

function readNonNegInt(value: unknown, key: string): number {
  const count = Number(asHistoryState(value)[key] ?? 0);
  return Number.isFinite(count) ? Math.max(0, Math.floor(count)) : 0;
}

function readModalDepth(value: unknown): number {
  return readNonNegInt(value, MODAL_DEPTH_KEY);
}

function getVisibleModals(): HTMLElement[] {
  return Array.from(document.querySelectorAll<HTMLElement>(MODAL_SELECTOR)).filter((element) => {
    if (element.dataset.paceStealth === 'true') return false;
    const style = window.getComputedStyle(element);
    return style.display !== 'none' && style.visibility !== 'hidden';
  });
}

function slugify(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 56)
    .replace(/-+$/g, '');
}

/** A dialog's explicit paceRoute or accessible name becomes its URL segment. */
function modalRouteName(modal: HTMLElement, index: number): string {
  const explicitRoute = (modal.dataset.paceRoute || '').trim().replace(/^\/+|\/+$/g, '');
  if (explicitRoute) return explicitRoute;
  const labelledBy = (modal.getAttribute('aria-labelledby') || '')
    .split(/\s+/)
    .filter(Boolean)
    .map((id) => document.getElementById(id)?.textContent || '')
    .join(' ');
  const heading = modal.querySelector('h1, h2, h3, [data-modal-title]')?.textContent || '';
  const label = modal.getAttribute('aria-label') || labelledBy || heading || '';
  const identity = modal.dataset.paceId || modal.dataset.recordId || '';
  const slug = [slugify(label), slugify(identity)].filter(Boolean).join('-');
  return slug || `dialog-${index + 1}`;
}

function basePathFromHash(hash: string): string {
  const parts = String(hash || '').replace(/^#\/?/, '').split('/').filter(Boolean);
  const modalIndex = parts.findIndex((part) => part.toLowerCase() === 'modal');
  const base = (modalIndex >= 0 ? parts.slice(0, modalIndex) : parts).join('/');
  return base || 'dashboard';
}

function hashForModalStack(basePath: string, routes: string[]): string {
  return `#${[basePath || 'dashboard', ...routes.flatMap((route) => ['modal', route])].join('/')}`;
}

function writeHistoryState(state: HistoryState, hash: string, replace = false): void {
  if (replace) window.history.replaceState({ ...state }, '', hash);
  else window.history.pushState({ ...state }, '', hash);
}

/**
 * A URL layer matches a dialog route when equal, or when the URL names only the parent
 * (e.g. "admin") and the dialog has resolved its default sub-route (e.g. "admin/accounts").
 */
function layerMatchesRoute(route: string, layer: string | undefined): boolean {
  if (layer === undefined) return false;
  return route === layer || route.startsWith(`${layer}/`);
}

function closeTopModal(modal: HTMLElement): boolean {
  const buttons = Array.from(modal.querySelectorAll<HTMLButtonElement>('button'));
  const closeButton = buttons.find((button) => {
    const label = `${button.getAttribute('aria-label') || ''} ${button.getAttribute('title') || ''}`.trim();
    return /^(close\b|dismiss\b)/i.test(label) && !button.disabled;
  });
  const cancelButton = buttons.find((button) =>
    /^(cancel|back)$/i.test((button.innerText || button.textContent || '').trim()) && !button.disabled,
  );
  const target = closeButton || cancelButton;

  if (target) {
    target.click();
    return true;
  }

  // A few dialogs expose Escape rather than a visible close control.
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  return false;
}

/**
 * Keeps the URL synchronized with each visible dialog layer.
 * Examples: #daily-ledger/modal/new-entry and
 * #employees/modal/employee/emp-1/modal/payment-slip/sal-1.
 * Browser Back dismisses the top modal before it navigates to the previous page.
 * Direct deep links in new tabs hydrate into the requested modal(s) without pushing
 * synthetic history entries, and closing them replaces back to the parent page URL.
 */
export function installModalBackNavigation(): () => void {
  const initialState = asHistoryState(window.history.state);
  let knownModals = getVisibleModals();
  let knownRoutes = knownModals.map(modalRouteName);

  window.history.replaceState(
    {
      ...initialState,
      [APP_ENTRY_KEY]: true,
      [MODAL_DEPTH_KEY]: knownModals.length,
      [MODAL_PUSHED_KEY]: readNonNegInt(initialState, MODAL_PUSHED_KEY),
      [MODAL_ROUTES_KEY]: knownRoutes,
    },
    '',
    window.location.href,
  );

  let skipNextPop = false;
  let closingFromPop = false;
  let observerQueued = false;

  const syncModalLayers = () => {
    observerQueued = false;
    const nextModals = getVisibleModals();
    const nextRoutes = nextModals.map(modalRouteName);
    const added = nextModals.filter((modal) => !knownModals.includes(modal));
    const removed = knownModals.filter((modal) => !nextModals.includes(modal));

    if (added.length === 0 && removed.length === 0) {
      // Also refresh a modal's URL if its accessible label or active sub-tab changes while open.
      if (nextRoutes.some((route, index) => route !== knownRoutes[index])) {
        const state = asHistoryState(window.history.state);
        const basePath = basePathFromHash(window.location.hash);
        const urlLayers = extractModalLayers(window.location.hash);
        const matchesUrlPrefix =
          urlLayers.length >= nextRoutes.length &&
          nextRoutes.every((route, idx) => route === urlLayers[idx]);
        writeHistoryState(
          { ...state, [MODAL_DEPTH_KEY]: nextModals.length, [MODAL_ROUTES_KEY]: nextRoutes },
          matchesUrlPrefix ? window.location.hash : hashForModalStack(basePath, nextRoutes),
          true,
        );
      }
      knownRoutes = nextRoutes;
      return;
    }

    const currentState = asHistoryState(window.history.state);
    const pushed = readNonNegInt(currentState, MODAL_PUSHED_KEY);
    const basePath = basePathFromHash(window.location.hash);

    if (closingFromPop) {
      // The browser already moved to the previous URL; the React close state is catching up.
      closingFromPop = false;
      writeHistoryState(
        {
          ...currentState,
          [MODAL_DEPTH_KEY]: nextModals.length,
          [MODAL_PUSHED_KEY]: pushed,
          [MODAL_ROUTES_KEY]: nextRoutes,
        },
        window.location.hash,
        true,
      );
    } else if (added.length > 0 && removed.length > 0) {
      // Replace a dialog route when one modal swaps directly to another.
      writeHistoryState(
        {
          ...currentState,
          [MODAL_DEPTH_KEY]: nextModals.length,
          [MODAL_PUSHED_KEY]: pushed,
          [MODAL_ROUTES_KEY]: nextRoutes,
        },
        hashForModalStack(basePath, nextRoutes),
        true,
      );
    } else if (added.length > 0) {
      const oldCount = knownModals.length;
      const initialUrlHash = window.location.hash;
      const urlLayers = extractModalLayers(initialUrlHash);
      let nextPushed = pushed;

      for (let index = oldCount; index < nextRoutes.length; index += 1) {
        const stack = nextRoutes.slice(0, index + 1);
        const state = asHistoryState(window.history.state);
        const matchesExistingUrl =
          urlLayers.length >= stack.length &&
          stack.every((route, idx) => layerMatchesRoute(route, urlLayers[idx]));

        if (matchesExistingUrl) {
          // Preserve the full deep-link or restored Forward URL while layers finish mounting.
          writeHistoryState(
            {
              ...state,
              [MODAL_DEPTH_KEY]: stack.length,
              [MODAL_PUSHED_KEY]: nextPushed,
              [MODAL_ROUTES_KEY]: stack,
            },
            index === nextRoutes.length - 1 ? initialUrlHash : hashForModalStack(basePath, stack),
            true,
          );
        } else {
          nextPushed += 1;
          writeHistoryState(
            {
              ...state,
              [MODAL_DEPTH_KEY]: stack.length,
              [MODAL_PUSHED_KEY]: nextPushed,
              [MODAL_ROUTES_KEY]: stack,
            },
            hashForModalStack(basePath, stack),
            false,
          );
        }
      }
    } else if (removed.length > 0 && pushed > 0) {
      // Closing via X, Cancel or Escape removes pushed URL layers via browser history.
      const steps = Math.min(removed.length, pushed);
      skipNextPop = true;
      window.history.go(-steps);
    } else {
      // Hydrated deep-link modals (pushed === 0) or cross-tab switches replace back cleanly.
      writeHistoryState(
        {
          ...currentState,
          [MODAL_DEPTH_KEY]: nextModals.length,
          [MODAL_PUSHED_KEY]: 0,
          [MODAL_ROUTES_KEY]: nextRoutes,
        },
        hashForModalStack(basePath, nextRoutes),
        true,
      );
    }

    knownModals = nextModals;
    knownRoutes = nextRoutes;
  };

  const observer = new MutationObserver(() => {
    if (observerQueued) return;
    observerQueued = true;
    // Coalesce the dialog's initial DOM insertion and aria/visibility attributes.
    queueMicrotask(syncModalLayers);
  });
  observer.observe(document.body, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['aria-modal', 'aria-label', 'aria-labelledby', 'aria-hidden', 'role', 'style', 'class', 'data-pace-route'],
  });

  const onPopState = () => {
    if (skipNextPop) {
      skipNextPop = false;
      const currentState = asHistoryState(window.history.state);
      const openModals = getVisibleModals();
      const routes = openModals.map(modalRouteName);
      window.history.replaceState(
        { ...currentState, [MODAL_DEPTH_KEY]: openModals.length, [MODAL_ROUTES_KEY]: routes },
        '',
        window.location.href,
      );
      return;
    }

    const openModals = getVisibleModals();
    if (openModals.length > 0) {
      // One Back action closes only the top layer, not the whole app.
      const topModal = openModals[openModals.length - 1];
      closingFromPop = true;
      closeTopModal(topModal);

      // If a dialog refuses to close (for example, while saving), restore its route layer.
      window.setTimeout(() => {
        if (!closingFromPop || !getVisibleModals().includes(topModal)) return;
        closingFromPop = false;
        const state = asHistoryState(window.history.state);
        const routes = getVisibleModals().map(modalRouteName);
        window.history.pushState(
          { ...state, [MODAL_DEPTH_KEY]: routes.length, [MODAL_ROUTES_KEY]: routes },
          '',
          hashForModalStack(basePathFromHash(window.location.hash), routes),
        );
      }, 700);
      return;
    }

    const currentState = asHistoryState(window.history.state);
    if (readModalDepth(currentState) !== 0) {
      window.history.replaceState(
        { ...currentState, [MODAL_DEPTH_KEY]: 0, [MODAL_ROUTES_KEY]: [] },
        '',
        window.location.href,
      );
    }
  };

  window.addEventListener('popstate', onPopState);

  return () => {
    observer.disconnect();
    window.removeEventListener('popstate', onPopState);
  };
}
