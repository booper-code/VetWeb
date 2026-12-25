"use client";

import React, { useEffect } from 'react';
import { Menu, Search } from 'lucide-react';
import { subscribeThemePreference } from '@/lib/theme';

export const Header = ({
  toggleSidebar,
  sidebarOpen,
  filterLabel,
  searchQuery,
  setSearchQuery,
  clinicName,
  assistantAction,
  onOpenQuickSearch,
}: {
  toggleSidebar: () => void;
  sidebarOpen: boolean;
  filterLabel?: string;
  searchQuery: string;
  setSearchQuery: React.Dispatch<React.SetStateAction<string>>;
  clinicName?: string;
  assistantAction?: React.ReactNode;
  onOpenQuickSearch?: () => void;
}) => {
  useEffect(() => subscribeThemePreference(() => {}), []);
  const hasDesktopControls = Boolean(filterLabel || assistantAction);
  return (
    <header className={`sticky top-0 z-40 border-b border-line bg-panel${hasDesktopControls ? '' : ' md:hidden'}`}>
      <div className="daybook-toolbar">
        <button
          type="button"
          aria-label="Toggle navigation"
          id="workspace-navigation-toggle"
          aria-controls="workspace-navigation"
          aria-expanded={sidebarOpen}
          onClick={toggleSidebar}
          className="col-start-1 row-start-1 grid h-11 w-11 place-items-center rounded-[9px] border border-menu-line bg-menu-tint text-menu-text md:hidden"
        >
          <Menu className="h-5 w-5" aria-hidden="true" />
        </button>
        <strong className="daybook-clinic md:hidden" title={clinicName}>{clinicName}</strong>

        {filterLabel && <div className="daybook-filter flex min-w-0 flex-wrap md:flex-nowrap items-center gap-1 md:order-1 md:mr-auto md:min-w-[18rem] md:max-w-[470px] md:flex-1">
          <label htmlFor="workspace-search" className="w-full text-xs font-semibold text-ink md:w-auto md:whitespace-nowrap">{filterLabel}</label>
          <input
            id="workspace-search"
            type="search"
            value={searchQuery}
            maxLength={100}
            onChange={event => setSearchQuery(event.target.value)}
            className="block h-10 w-full min-w-0 flex-1 rounded-[9px] border border-search-line bg-search-field px-3 py-1.5 text-[13px] text-ink [&::-webkit-search-cancel-button]:hidden"
          />
          {searchQuery && <button type="button" className="vc-btn vc-btn-sm" onClick={event => {
            setSearchQuery('');
            event.currentTarget.ownerDocument.getElementById('workspace-search')?.focus();
          }}>Clear filter</button>}
        </div>}

        {(assistantAction || onOpenQuickSearch) && (
          <div className="daybook-tools flex flex-wrap items-center justify-end gap-2 self-end md:order-2 md:ml-auto md:self-center">
            {onOpenQuickSearch && (
              <button
                type="button"
                onClick={onOpenQuickSearch}
                className="vc-btn vc-btn-sm"
                title="Quick jump to patients, SKUs, or sections (Ctrl+K)"
              >
                <Search className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Quick Jump</span>
                <kbd className="hidden rounded border border-line bg-canvas px-1 py-0.5 font-mono text-[10px] font-bold text-content-faint sm:inline">
                  Ctrl+K
                </kbd>
              </button>
            )}
            {assistantAction}
          </div>
        )}
      </div>
    </header>
  );
};
