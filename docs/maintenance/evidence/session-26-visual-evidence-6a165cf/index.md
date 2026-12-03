# Session 26 visual evidence — `6a165cf`

Screenshots are viewport captures (not full-page), from the local static demo
browser harness with fictional, in-memory Demo Clinic records.

| File | Screen | Viewport |
| --- | --- | --- |
| `01-dashboard-desktop.png` | Dashboard | 1440 × 1000 |
| `02-patient-directory-desktop.png` | Patient directory | 1440 × 1000 |
| `03-patient-dossier-desktop.png` | Patient dossier | 1440 × 1000 |
| `04-consultation-editor-desktop.png` | Consultation editor | 1440 × 1000 |
| `05-inventory-desktop.png` | Inventory | 1440 × 1000 |
| `06-stock-management-desktop.png` | Stock item details | 1440 × 1000 |
| `07-billing-desktop.png` | Patient billing | 1440 × 1000 |
| `08-payroll-desktop.png` | Staff & payroll | 1440 × 1000 |
| `09-end-of-day-desktop.png` | End-of-day report | 1440 × 1000 |
| `10-clinic-settings-desktop.png` | Clinic settings | 1440 × 1000 |
| `11-dashboard-mobile.png` | Dashboard | 390 × 844 |
| `12-patient-dossier-mobile.png` | Patient dossier | 390 × 844 |
| `13-billing-mobile.png` | Patient billing | 390 × 844 |

## Profile and limitations

- Earlier visual reference only; the payroll capture shows a loading state.
  See [v1 development-freeze verification](../../verification-v1.md) for the
  integrated candidate.

- Built locally from the current checkout with `VETCLOUD_STATIC_EXPORT=1`,
  `VETCLOUD_PRODUCTION_STATIC=1`, and the v1 gates set: AI off, scheduling off,
  CSV receipt history off, assistant tools URL empty. No endpoint origins or
  Firebase staging credentials were supplied; this is a local production-feature
  profile, not the canonical approved production build or hosted artifact.
- The browser used the existing static demo fixture and blocked external
  requests. No hosted staging/production records or services were accessed and
  no demo form was submitted.
- The app’s “An app update is ready” notice appears in the captures. External
  image requests are blocked by the harness, so image placeholders may appear
  instead of profile photos.
- Appointments, follow-up scheduling and AI-clerk functionality are excluded
  from the production v1 profile.
