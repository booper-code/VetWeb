# Hybrid Daybook implementation plan

**Goal:** deliver the approved shell, Overview, and hybrid patient interface in a separate local branch.

**Architecture:** restyle existing React components; share tokens and responsive primitives through the existing CSS entry point. Keep `app/page.tsx` as the owner of navigation, authorization flags, data, and guarded callbacks.

**Stack:** Next.js 16, React 19, TypeScript, Tailwind v4, existing Node and browser tests.

**Design:** [Hybrid Clinic Daybook](../specs/2026-12-03-hybrid-daybook-design.md).

**Constraints:** preview on loopback port 3003; read-only references; no new cloud reads or writes, production access, standalone Billing, or changed feature gates.

## Implementation and review

- [x] Pin tests for the new register and partial-data presentation in `tests/`; exercise same-day boundaries, missing occurrence timestamps and missing patient linkage.
- [x] Apply paper/ink and dark tokens to `app/globals.css` and `app/theme.css`; update `components/Sidebar.tsx`, `components/Header.tsx`, and `app/page.tsx`. Verify role-gated report access, visible mobile lookup and drawer focus.
- [x] Implement the hero, loaded metrics, visit register and stock watch in `components/DashboardHome.tsx`. Use the existing report callback for collections and existing stock/clinical callbacks for rows.
- [x] Update the directory and dossier in `components/PatientRecordsView.tsx`. Check same-name identification, narrow rows, chart navigation, entry/edit actions, draft protection and patient-only billing.
- [x] Document shared primitives and changed-file ownership in `docs/maintenance/`; run targeted UI checks, TypeScript and lint. Start the local preview, verify all three listeners, and commit the scoped changes.
