# Batch A corrections

Scope: the two required findings in [Astra’s independent review](batch-a-review.md). The [original implementation report](batch-a-implementation.md) remains the baseline for the rest of Batch A.

## 1. Wrong-patient PDF attribution

[`exportPatientsPdf`](../../lib/pdf.ts) attaches visits to charts in a partial patient export only when the stored patient ID exactly matches an exported chart. When unlinked visits are present, the chart section explains that they were omitted because the patient list is incomplete. The existing unique-name legacy fallback still applies to a complete patient set, as specified by Astra. The separate patient and consultation coverage labels and financial totals are preserved.

The [generated-PDF regressions](../../tests/patient-pdf.test.mjs) reproduced the wrong-chart note before the fix. They now verify that a partial patient export with complete consultations excludes the unlinked note and the visit linked to an omitted ID. A visit linked to the included patient still appears exactly once despite a name change. The complementary test verifies that a complete patient export with partial consultations excludes an ambiguous legacy visit shared by two loaded same-name patients and retains the unique legacy match.

Extracted from a generated synthetic PDF with `pdftotext -layout`:

```text
Balances for loaded patient records only
Current ledger debt: PHP 0.00
Unverified legacy amount: PHP 75.50 (1)
…
Unlinked legacy visits were omitted because the patient list is incomplete.
Pat · A-1
linked-1  …  VERIFIED-ID-LINKED-NOTE
```

`OMITTED-LEGACY-NOTE` was absent; `VERIFIED-ID-LINKED-NOTE` appeared once.

## 2. Unconfirmed empty clinic list

The [membership adapter](../../lib/clinics.ts) returns whether Firestore confirmed the result. The [chooser](../../components/ClinicWorkspaceScreen.tsx) treats a cache-only or locally pending empty result as unconfirmed: it offers reconnection and Retry, with neither “No clinic memberships yet” nor “Create clinic.” A server-confirmed empty result still offers clinic creation. Previously known memberships for the same user remain accessible after a failed or unconfirmed retry, and a failed invitation does not prevent clinic selection.

The [Chromium regression](../../tests/theme.browser.test.mjs) runs the real chooser and membership adapter together with a local Firestore snapshot fixture. Before the fix, the cache-only empty snapshot showed the empty-state prompt. The corrected test covers offline Retry, loading while the retry is held, confirmed nonempty after reconnecting, an unavailable invitation, failed refresh with known clinics retained, and confirmed empty with an enabled Create clinic button after entering a name.

## Targeted verification and self-review

| Check | Result |
| --- | --- |
| `npm run build:staging` | Passed; TypeScript and static export completed. |
| `node --test --test-concurrency=1 tests/theme.browser.test.mjs tests/patient-pdf.test.mjs tests/clinic-ux-batch-a.browser.test.mjs` | **19/19 passed**, including the staged PDF download and the adapter/chooser regression. |
| `tests/firestore.rules.test.mjs` under the Firestore/Auth emulators | Passed. The membership adapter returned a server-confirmed Member record after invitation acceptance, and the authorization scenarios passed. |
| ESLint on changed source and tests; `git diff --check` | Passed. |

One focused self-review traced the partial-export flag from the patient directory into chart matching, and Firestore snapshot metadata into the chooser’s empty and creation states. It also checked that membership state remains keyed to the signed-in user and invitation handling remains independent. Neither correction changes Firestore rules, write paths, permission checks, financial logic, or audit mechanisms. The full Batch A suite was not repeated. Batch B was not started.
