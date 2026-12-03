# Applying the Daybook UI

Start each module in a separate worktree from the **hybrid foundation commit**, not from the reference prototype or the acceptance branch. Install with `npm ci` (Node in `.node-version`). Use the offline demo for visual checks. The prototype is a visual reference, never a data source.

## Use the shared vocabulary

| Element | Implementation |
| --- | --- |
| Canvas, surfaces, text | `bg-canvas`, `bg-panel`, `text-ink`, `text-muted`, `border-line`. `--daybook-paper` is the card/dialog surface; `--daybook-wash` is for identity panels. Theme selection, including System, belongs to `ThemeSelector`; don't add module-local theme state. |
| Headings and identity | `.vc-page-heading` with `h1`, `.vc-section-head` with `h2`, `.vc-kicker` for a short journal label. Use the serif display face for titles and metric values; leave names, notes, forms and transactions in the sans-serif face. Use monospace for record IDs, not paragraphs. |
| Actions and fields | `vc-btn`, `vc-btn-primary`, `vc-btn-sm`, `vc-btn-danger`; `vc-label` and `vc-input`. Use real buttons and labels, visible keyboard focus, and the existing disabled/pending/error state. Keep recovery instructions and draft values when a save fails. |
| Cards, tables and badges | `vc-card vc-section`, `vc-section-head`, `vc-clean-list`/`vc-clean-row`, `vc-table-wrap` around `vc-table`. Use `vc-badge` plus `vc-badge-amber`, `-red`, `-teal`, or `-blue` **and text**. Distinguish missing, unknown, zero, and partial. |
| Dialogs | `.daybook-dialog` on a named native `<dialog>`; keep the feature's existing open/close, Escape, dirty-state, and return-focus handlers. `.daybook-dialog` uses a full viewport on phones; apply that treatment to charts and other long tasks. Short confirmations should stay compact. |
| Responsive | Below 768px use the shell drawer. Stack forms, wrap actions, and give primary controls at least 44px height. Keep the primary identity visible; use the patient directory's mobile row pattern for identity-first lists. For financial comparisons retain column headings and scroll the table wrapper, not the page. Allow long names and IDs to wrap. |

## File ownership

- **Foundation:** `app/globals.css` (primitives and layouts), `app/theme.css` (theme roles), `app/page.tsx` (workspace wiring), `components/{Header,Sidebar,DashboardHome,DaybookIllustration,PatientRecordsView,ClinicPatientSearch}.tsx`. Coordinate changes to these shared files. The report destination and access condition are already wired.
- **Inventory:** style `components/InventoryControlView.tsx` and inventory-specific children in place; keep the catalogue, lot review, and stock operations intact.
- **Staff and Payroll:** style `components/StaffPayrollView.tsx` and its presentation children; preserve role-visible sections, compensation boundaries, periods and transactional reviews.
- **End-of-day report:** style `components/EndOfDayClose.tsx` and its presentation children. Reuse the report loader, Manila business day, pagination, freshness indicators and financial classifications. Billing stays within patient charts.
- **Administration and other modules:** adopt shared primitives within the owning component. Prefer module-local classes when a treatment is genuinely unique. Don't change `lib/`, rules, service endpoints, feature switches, or trusted writes for a visual change.

## Check before handing off

Run `npx tsc --noEmit` and `npm run lint -- --max-warnings=1`. Build a fresh local export before running the module's existing browser suite (see [development](development.md)). Check at 320px, 390px and desktop; switch light/dark, navigate by keyboard, cancel a dirty form, and test a bounded or offline view. Check financial amounts alongside their labels and data scope. Keep ports 3000, 3002 and the shared hybrid preview on 3003 available to their respective owners.
