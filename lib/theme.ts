export type ThemePreference = 'system' | 'light' | 'dark';
export type ThemePalette = 'obsidian' | 'botanical' | 'indigo';

export const DEFAULT_PALETTE: ThemePalette = 'obsidian';

export const THEME_PALETTES: ReadonlyArray<{ id: ThemePalette; label: string }> = [
  { id: 'obsidian', label: 'Obsidian Ink' },
  { id: 'botanical', label: 'Botanical' },
  { id: 'indigo', label: 'Deep Indigo' },
];

export const THEME_STORAGE_KEY = 'vetcloud.appearance.v1';
export const PALETTE_STORAGE_KEY = 'vetcloud.palette.v1';
const SYSTEM_DARK = '(prefers-color-scheme: dark)';
const THEME_CHANGE = 'vetcloud-appearance-change';
const PALETTE_CHANGE = 'vetcloud-palette-change';
let transitionEpoch = 0;

export function normalizeThemePreference(value: unknown): ThemePreference {
  return value === 'light' || value === 'dark' ? value : 'system';
}

export function normalizeThemePalette(value: unknown): ThemePalette {
  return value === 'botanical' || value === 'indigo' ? value : DEFAULT_PALETTE;
}

// Keep this script synchronous and independent of the client bundle. Only fixed
// constants are interpolated; neither persisted data nor user input is markup.
export const themeInitScript = `(() => {
  let savedTheme, savedPalette;
  try {
    savedTheme = window.localStorage.getItem(${JSON.stringify(THEME_STORAGE_KEY)});
    savedPalette = window.localStorage.getItem(${JSON.stringify(PALETTE_STORAGE_KEY)});
  } catch {}
  const preference = savedTheme === 'light' || savedTheme === 'dark' ? savedTheme : 'system';
  const palette = savedPalette === 'botanical' || savedPalette === 'indigo' ? savedPalette : ${JSON.stringify(DEFAULT_PALETTE)};
  const root = document.documentElement;
  root.dataset.palette = palette;
  root.dataset.themePreference = preference;
  root.dataset.theme = preference === 'system'
    ? (window.matchMedia?.(${JSON.stringify(SYSTEM_DARK)})?.matches ? 'dark' : 'light')
    : preference;
})();`;

const systemMedia = () => window.matchMedia?.(SYSTEM_DARK);

export function getThemePreference(): ThemePreference {
  return typeof document === 'undefined' ? 'system' : normalizeThemePreference(document.documentElement.dataset.themePreference);
}

export function getThemePalette(): ThemePalette {
  return typeof document === 'undefined' ? DEFAULT_PALETTE : normalizeThemePalette(document.documentElement.dataset.palette);
}

function suppressTransitionsForOneFrame() {
  const root = document.documentElement;
  const epoch = ++transitionEpoch;
  root.dataset.themeChanging = '';
  window.requestAnimationFrame(() => window.requestAnimationFrame(() => {
    if (epoch === transitionEpoch) delete root.dataset.themeChanging;
  }));
}

function applyTheme(preference: ThemePreference, media = systemMedia()) {
  const root = document.documentElement;
  const resolved = preference === 'system' ? (media?.matches ? 'dark' : 'light') : preference;
  root.dataset.themePreference = preference;
  if (root.dataset.theme === resolved) return;

  // Change text and its surface on the same frame; normal hover transitions
  // otherwise crossfade the surface after the foreground has already changed.
  suppressTransitionsForOneFrame();
  root.dataset.theme = resolved;
}

function applyPalette(palette: ThemePalette) {
  const root = document.documentElement;
  if (root.dataset.palette === palette) return;
  suppressTransitionsForOneFrame();
  root.dataset.palette = palette;
}

export function setThemePreference(preference: ThemePreference) {
  applyTheme(preference);
  try { window.localStorage.setItem(THEME_STORAGE_KEY, preference); } catch { /* Keep the document override when storage is unavailable. */ }
  window.dispatchEvent(new Event(THEME_CHANGE));
}

export function setThemePalette(palette: ThemePalette) {
  applyPalette(palette);
  try { window.localStorage.setItem(PALETTE_STORAGE_KEY, palette); } catch { /* Keep the document override when storage is unavailable. */ }
  window.dispatchEvent(new Event(PALETTE_CHANGE));
}

export function subscribeThemePreference(onChange: () => void) {
  const media = systemMedia();
  const syncSystem = () => {
    if (getThemePreference() === 'system') applyTheme('system', media);
  };
  const syncStorage = (event: StorageEvent) => {
    if (event.key !== null && event.key !== THEME_STORAGE_KEY) return;
    applyTheme(normalizeThemePreference(event.newValue), media);
    onChange();
  };
  syncSystem();
  media?.addEventListener('change', syncSystem);
  window.addEventListener('storage', syncStorage);
  window.addEventListener(THEME_CHANGE, onChange);
  return () => {
    media?.removeEventListener('change', syncSystem);
    window.removeEventListener('storage', syncStorage);
    window.removeEventListener(THEME_CHANGE, onChange);
  };
}

export function subscribeThemePalette(onChange: () => void) {
  const syncStorage = (event: StorageEvent) => {
    if (event.key !== null && event.key !== PALETTE_STORAGE_KEY) return;
    applyPalette(normalizeThemePalette(event.newValue));
    onChange();
  };
  window.addEventListener('storage', syncStorage);
  window.addEventListener(PALETTE_CHANGE, onChange);
  return () => {
    window.removeEventListener('storage', syncStorage);
    window.removeEventListener(PALETTE_CHANGE, onChange);
  };
}
