'use client';

import { useSyncExternalStore } from 'react';
import { Moon, Palette } from 'lucide-react';
import {
  DEFAULT_PALETTE,
  THEME_PALETTES,
  getThemePalette,
  getThemePreference,
  normalizeThemePalette,
  normalizeThemePreference,
  setThemePalette,
  setThemePreference,
  subscribeThemePalette,
  subscribeThemePreference,
} from '@/lib/theme';

export function ThemeSelector({ className = '' }: { className?: string }) {
  const preference = useSyncExternalStore(subscribeThemePreference, getThemePreference, () => 'system');
  const palette = useSyncExternalStore(subscribeThemePalette, getThemePalette, () => DEFAULT_PALETTE);
  return (
    <div className={`inline-flex max-w-full flex-wrap items-center gap-2 ${className}`}>
      <label className="vc-appearance">
        <span className="sr-only">Appearance</span>
        <Moon aria-hidden="true" className="h-4 w-4 shrink-0" />
        <select
          title="Appearance"
          value={preference}
          onChange={event => setThemePreference(normalizeThemePreference(event.target.value))}
        >
          <option value="system">System</option>
          <option value="light">Light</option>
          <option value="dark">Dark</option>
        </select>
      </label>

      <label className="vc-appearance">
        <span className="sr-only">Color theme</span>
        <Palette aria-hidden="true" className="h-4 w-4 shrink-0" />
        <select
          title="Color theme"
          value={palette}
          onChange={event => setThemePalette(normalizeThemePalette(event.target.value))}
        >
          {THEME_PALETTES.map(option => (
            <option key={option.id} value={option.id}>{option.label}</option>
          ))}
        </select>
      </label>
    </div>
  );
}
