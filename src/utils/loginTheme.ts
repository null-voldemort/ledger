import { applyTheme, initialTheme, normalizeTheme } from './theme';
import { isThemeId } from './themeIds';
import { fetchLoginTheme } from './cloud';

const KEY = 'pace_login_theme';

export function setStoredLoginTheme(theme: string | null): void {
  try {
    if (theme) localStorage.setItem(KEY, theme);
    else localStorage.removeItem(KEY);
  } catch { /* storage unavailable */ }
}

export function storedLoginTheme(): string | null {
  try {
    const value = localStorage.getItem(KEY);
    return isThemeId(value) ? value : null;
  } catch {
    return null;
  }
}

export async function applyLoginTheme(): Promise<void> {
  const cached = storedLoginTheme();
  if (cached) applyTheme(normalizeTheme(cached));
  const theme = await fetchLoginTheme();
  setStoredLoginTheme(theme);
  applyTheme(theme ? normalizeTheme(theme) : initialTheme());
}
