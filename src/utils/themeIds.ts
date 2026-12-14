export const THEME_IDS = ['light', 'cream-blue', 'dark', 'midnight-blue', 'obsidian-amber', 'mulberry', 'neumorphic'] as const;
export const isThemeId = (value: unknown): value is (typeof THEME_IDS)[number] => typeof value === 'string' && (THEME_IDS as readonly string[]).includes(value);
