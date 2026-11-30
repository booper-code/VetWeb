# Inventory lot tracking

The existing stock-batch drawer receives stock for clinics that have both a configured service endpoint and `inventoryLotsEnabled: true` on their clinic document. The demo still uses its local preview. Existing clinics are off by default.

## Isolated verification

- `npm run test:inventory-lots` uses a local demo Firestore/Auth project. It covers receiving retries, concurrent dispensing, FEFO, physical returns, legacy reconciliation, authorization, and rejection of direct client stock writes.
- `npm run test:rules` verifies the existing rules and billing workflows.
- `npm run test:offline:browser` includes a real-browser check for receipt persistence, expiry alerts, dispensing, deferred billing and physical visit returns.
- `npm run build:staging` builds the static app; `npm run build:inventory-lots` builds the separate Node service. Build the service after the app if using the same directory.

For a future **isolated** rehearsal, apply the matching rules, run the Node service with Application Default Credentials scoped to the isolated project, and set `GOOGLE_CLOUD_PROJECT`, `INVENTORY_LOT_APP_ORIGIN` (exact frontend origin), and `PORT`. Build the app with its isolated Firebase configuration and `NEXT_PUBLIC_INVENTORY_LOT_ENDPOINT` pointing to the service's `/inventory-lots` endpoint. Enable the clinic flag using trusted administrative access only after verifying that the app and service use the same isolated Firebase project. Keep the matching service and rules in place once lots exist; older app builds cannot dispense from those SKUs.

## Data behavior

- The first receipt, dispense, return or reconciliation retains existing units as an opening balance without inventing delivery dates. Legacy stock with a passed recorded expiry is unavailable until counted and reconciled. Undated stock and confirmed non-expiring stock remain distinct. Confirmed dated stock is eligible through its Manila expiry day.
- Creating a stocked SKU with a positive starting quantity uses the same trusted service, including CSV imports. A SKU can still be created with no starting stock.
- Billing charge and visit stock movements record exact lot allocations. A physical return reverses the original allocation; returns without provenance enter a separate held lot. Return of visit stock does not credit the patient's ledger.
- The catalog quantity is total on hand, including expired or held units. The trusted service checks eligible stock separately. Corrections retain lot IDs and require a reason, recorded in the operation and inventory audit trail.
- Clinic backup v2 includes tracked lot subcollections and lot operation records. Like v1, it is a paged export rather than a point-in-time Firestore backup. Use a provider backup for the pre-activation recovery copy.
