"use client";

import React from 'react';
import { Menu, Plus, Search } from 'lucide-react';
import type { ClinicRole } from '@/types';
import { ThemeSelector } from '@/components/ThemeSelector';

const roleLabel = (role: ClinicRole | null) => {
  if (role === 'owner') return 'Owner';
  if (role === 'member') return 'Member';
  return 'Demo';
};

export const Header = ({
  toggleSidebar,
  sidebarOpen,
  filterLabel,
  searchQuery,
  setSearchQuery,
  currentClinicRole,
  onRecordVisit,
  canEdit,
  clinicName,
  onFindPatient,
  assistantAction
}: {
  toggleSidebar: () => void;
  sidebarOpen: boolean;
  filterLabel?: string;
  searchQuery: string;
  setSearchQuery: React.Dispatch<React.SetStateAction<string>>;
  currentClinicRole: ClinicRole | null;
  onRecordVisit: (event: React.MouseEvent<HTMLButtonElement>) => void;
  canEdit: boolean;
  clinicName?: string;
  onFindPatient?: () => void;
  assistantAction?: React.ReactNode;
}) => (
  <header className="sticky top-0 z-40 border-b border-line bg-panel">
    <div className="daybook-toolbar">
      <button
        type="button"
        aria-label="Toggle navigation"
        id="workspace-navigation-toggle"
        aria-controls="workspace-navigation"
        aria-expanded={sidebarOpen}
        onClick={toggleSidebar}
        className="col-start-1 row-start-1 grid h-10 w-10 place-items-center rounded-[9px] border border-menu-line bg-menu-tint text-menu-text md:hidden"
      >
        <Menu className="h-5 w-5" aria-hidden="true" />
      </button>
      <strong className="daybook-clinic md:hidden" title={clinicName}>{clinicName}</strong>
      {onFindPatient && <button type="button" className="vc-btn daybook-find" onClick={onFindPatient}>
        <Search size={16} aria-hidden="true" /> Find patient
      </button>}

      <ThemeSelector className="daybook-appearance md:order-4 md:shrink-0" />

      <div
        className="hidden h-10 items-center gap-1.5 rounded-[9px] border border-control-line px-2.5 text-[12px] font-semibold text-role-text md:order-3 md:flex md:shrink-0"
        title="Roles and permissions are managed by the clinic owner"
      >
        <span className="text-[10px] font-bold uppercase tracking-[0.8px] text-role-label">Role</span>
        {roleLabel(currentClinicRole)}
      </div>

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

      <div className="daybook-tools flex flex-wrap items-center justify-end gap-2 self-end md:order-2 md:ml-auto md:self-center">
        {assistantAction}
        <button
          type="button"
          onClick={onRecordVisit}
          disabled={!canEdit}
           title={canEdit ? 'Record a visit for a patient' : 'An online clinic session is required to record a visit.'}
          className="vc-btn vc-btn-primary h-10 daybook-record-visit"
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          Record visit
        </button>
      </div>
    </div>
  </header>
);
