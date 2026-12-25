"use client";

import type { ComponentType } from 'react';
import {
  Activity, BookOpen, Briefcase, Building2, ChevronDown, ClipboardList,
  LogOut, Package, PawPrint, Search, Settings, TestTube, UserCog, Users
} from 'lucide-react';
import type { ClinicRole } from '@/types';
import { normalizeClinicRole } from '@/lib/clinic-role';

type NavItem = {
  id: string;
  label: string;
  icon: ComponentType<{ className?: string; 'aria-hidden'?: boolean | 'true' }>;
};

export const Sidebar = ({
  activeTab,
  setActiveTab,
  isOpen,
  setIsOpen,
  onCloseNavigation,
  currentUser,
  currentClinicName,
  currentClinicRole,
  isDemo,
  canOpenClose,
  aiEnabled,
  onSwitchClinic,
  onLogout,
  onOpenQuickSearch,
}: {
  activeTab: string;
  setActiveTab: (tab: string) => void;
  isOpen: boolean;
  setIsOpen: (open: boolean) => void;
  onCloseNavigation?: () => void;
  currentUser: string | null;
  currentClinicName: string;
  currentClinicRole: ClinicRole | null;
  isDemo: boolean;
  canOpenClose: boolean;
  aiEnabled: boolean;
  onSwitchClinic: () => void;
  onLogout: () => void;
  onOpenQuickSearch?: () => void;
}) => {
  const currentEmail = currentUser?.match(/\((.*?)\)/)?.[1] || '';
  const displayName = currentUser?.split(' (')[0] || 'Clinic Account';
  const initial = (displayName.trim()[0] || 'V').toUpperCase();
  const normalizedRole = normalizeClinicRole(currentClinicRole);
  const roleBadge = normalizedRole === 'owner' ? 'Owner' : normalizedRole === 'member' ? 'Member' : 'Demo';

  // Appointment booking and follow-up scheduling are excluded from the v1
  // production UI. Their views and data remain available in non-production
  // builds and for later work.
  const everydayItems: NavItem[] = [
    { id: 'dashboard', label: 'Overview', icon: BookOpen },
    { id: 'patients', label: 'Patients', icon: PawPrint },
    { id: 'inventory', label: 'Inventory', icon: Package },
    ...(canOpenClose ? [{ id: 'end-of-day-close', label: 'End-of-day report', icon: ClipboardList }] : []),
  ];

  const clinicItems: NavItem[] = [
    ...(aiEnabled ? [{ id: 'laboratory', label: 'Laboratory & AI', icon: TestTube }] : []),
    { id: 'staff', label: isDemo || currentClinicRole === 'owner' ? 'Staff & Payroll' : 'Staff', icon: Briefcase },
  ];

  const adminItems: NavItem[] = [
    { id: 'settings', label: 'Clinic setup', icon: Settings },
    { id: 'account', label: 'My account', icon: UserCog },
    ...(currentClinicRole === 'owner' ? [{ id: 'team', label: 'Team & invitations', icon: Users }] : []),
    ...(currentClinicRole ? [{ id: 'audit', label: 'Clinical audit', icon: Activity }] : []),
  ];

  const go = (tab: string) => {
    setActiveTab(tab);
    setIsOpen(false);
  };

  const renderItem = (item: NavItem) => {
    const Icon = item.icon;
    const active = activeTab === item.id;
    return (
      <button
        key={item.id}
        type="button"
        onClick={() => go(item.id)}
        aria-current={active ? 'page' : undefined}
        className="daybook-nav-item"
      >
        <Icon className="h-[19px] w-[19px] shrink-0" aria-hidden="true" />
        <span className="flex-1">{item.label}</span>
      </button>
    );
  };

  return (
    <aside
      id="workspace-navigation"
      aria-label="Main navigation"
      className={`daybook-rail fixed inset-y-0 left-0 z-50 flex w-[min(300px,85vw)] shrink-0 flex-col overflow-y-auto bg-nav px-3 py-4 text-white transition-transform duration-200 md:relative md:w-[222px] md:translate-x-0 ${
        isOpen ? 'translate-x-0' : 'invisible -translate-x-full md:visible'
      }`}
    >
      <div className="flex items-center gap-2 px-2 pb-5 text-[21px] font-extrabold tracking-[-0.9px] text-white">
        <span
          aria-hidden="true"
          className="daybook-mark grid h-[35px] w-[35px] place-items-center rounded-[10px]"
        >
          <Activity aria-hidden="true" size={23} />
        </span>
        <span>VetCloud<span className="daybook-wordmark">Pro</span></span>
        <button type="button" aria-label="Close navigation" className="ml-auto grid h-8 w-8 place-items-center rounded-lg hover:bg-white/10 md:hidden"
          onClick={onCloseNavigation ?? (() => setIsOpen(false))}>×</button>
      </div>

      {onOpenQuickSearch && (
        <button
          type="button"
          onClick={() => {
            setIsOpen(false);
            onOpenQuickSearch();
          }}
          className="mb-3 flex min-h-11 w-full items-center gap-2 rounded-lg border border-white/20 bg-white/10 px-3 py-2 text-left text-xs font-semibold text-white/95 transition hover:bg-white/15"
        >
          <Search className="h-4 w-4 shrink-0 text-white/80" aria-hidden="true" />
          <span className="flex-1">Quick Jump</span>
          <kbd className="rounded border border-white/25 bg-black/20 px-1.5 py-0.5 font-mono text-[10px] font-bold text-white/85">
            Ctrl+K
          </kbd>
        </button>
      )}

      {currentClinicName && (
        isDemo ? (
          <div className="mb-4 w-full rounded-lg border border-white/20 bg-white/5 px-3 py-2.5">
            <span className="daybook-rail-muted block text-[11px]">Current clinic · preview only</span>
            <strong className="mt-0.5 block truncate text-[13px] text-white">{currentClinicName}</strong>
          </div>
        ) : (
          <button
            type="button"
            onClick={onSwitchClinic}
            title="Switch clinic"
            className="mb-4 flex w-full items-center gap-2 rounded-lg border border-white/20 bg-white/5 px-3 py-2.5 text-left hover:bg-white/10"
          >
            <span className="min-w-0 flex-1">
              <span className="daybook-rail-muted flex items-center gap-1.5 text-[11px]">
                <Building2 className="h-3 w-3" aria-hidden="true" /> Current clinic · switch
              </span>
              <strong className="mt-0.5 block truncate text-[13px] text-white">{currentClinicName}</strong>
            </span>
            <ChevronDown className="daybook-rail-muted h-4 w-4 shrink-0" aria-hidden="true" />
          </button>
        )
      )}

      <div className="min-h-0 flex-1 overflow-y-auto pr-0.5">
        <p className="daybook-rail-muted px-2.5 pb-1.5 pt-1 text-[10px] font-bold uppercase tracking-[1.3px]">
          Everyday work
        </p>
        <nav aria-label="Everyday work" className="grid gap-[3px]">
          {everydayItems.map(renderItem)}
        </nav>

        <div className="daybook-rail-border mx-2 my-3 border-t" />
        <p className="daybook-rail-muted px-2.5 pb-1.5 text-[10px] font-bold uppercase tracking-[1.3px]">
          Clinic operations
        </p>
        <nav aria-label="Clinic operations" className="grid gap-[3px]">
          {clinicItems.map(renderItem)}
        </nav>
        <div className="daybook-rail-border mx-2 my-3 border-t" />
        <p className="daybook-rail-muted px-2.5 pb-1.5 text-[10px] font-bold uppercase tracking-[1.3px]">
          Administration
        </p>
        <nav aria-label="Administration" className="grid gap-[3px]">
          {adminItems.map(renderItem)}
        </nav>
      </div>

      <div className="daybook-rail-border mt-4 shrink-0 border-t bg-nav px-2 pt-4">
        <div className="flex items-center gap-2.5 px-1">
          <span
            aria-hidden="true"
            className="daybook-rail-avatar grid h-8 w-8 shrink-0 place-items-center rounded-full text-[13px] font-bold"
          >
            {initial}
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex min-w-0 items-center gap-1.5">
              <strong className="truncate text-[12.5px] font-semibold text-white" title={displayName}>{displayName}</strong>
              <span
                className="daybook-rail-pill shrink-0 rounded border border-white/25 bg-white/10 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-[0.5px]"
                title="Roles and permissions are managed by the clinic owner"
              >
                {roleBadge}
              </span>
            </div>
            <p className="daybook-rail-muted truncate text-[11px]">{currentEmail || (isDemo ? 'Fictional demo account' : 'Active session')}</p>
          </div>
        </div>
        <button
          type="button"
          onClick={onLogout}
          className="daybook-rail-logout mt-3 flex w-full items-center justify-center gap-2 rounded-[9px] border bg-transparent px-2 py-2 text-[12px] font-semibold"
        >
          <LogOut className="h-4 w-4" aria-hidden="true" />
          Logout
        </button>
      </div>
    </aside>
  );
};
