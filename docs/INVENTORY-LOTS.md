# Inventory lot tracking

The existing stock-batch drawer receives stock for clinics that have both a configured service endpoint and `inventoryLotsEnabled: true` on their clinic document. The demo still uses its local preview. Existing clinics are off by default.

## Isolated verification

- `npm run test:inventory-lots` uses a local demo Firestore/Auth project. It covers receiving retries, concurrent dispensing, FEFO, physical returns, legacy reconciliation, authorization, and rejection of direct client stock writes.
- `npm run test:rules` verifies the existing rules and billing workflows.
- `npm run test:offline:browser` includes a real-browser check for receipt persistence, expiry alerts, dispensing, deferred billing and physical visit returns.
- `npm run build:staging` builds the static app; `npm run build:inventory-lots` builds the separate Node service. Build the service after the app if using the same directory.
- Set `INVENTORY_LOT_MEASURE=1` when running `npm run test:inventory-lots` to compare a 12-lot SKU with the same stock plus 2,500 depleted lots. The harness runs three waves of four simultaneous dispenses per SKU, after a warmup. Long-history p95 was 15.3 s with the full-history query and 7.7 s in the final run. After a one-time full validation, dispensing skips depleted lots; returns and reconciliation still read the full history. All 24 measured requests committed exactly once in each run. These emulator timings vary with contention and are not a production latency estimate.

For a future **isolated** rehearsal, apply the matching rules, run the Node service with Application Default Credentials scoped to the isolated project, and set `GOOGLE_CLOUD_PROJECT`, `INVENTORY_LOT_APP_ORIGIN` (exact frontend origin), and `PORT`. Build the app with its isolated Firebase configuration and `NEXT_PUBLIC_INVENTORY_LOT_ENDPOINT` pointing to the service's `/inventory-lots` endpoint. Enable the clinic flag using trusted administrative access only after verifying that the app and service use the same isolated Firebase project. Keep the matching service and rules in place once lots exist; older app builds cannot dispense from those SKUs.

## Data behavior

- The first receipt, dispense, return or reconciliation retains existing units as an opening balance without inventing delivery dates. Legacy stock with a passed recorded expiry is unavailable until counted and reconciled. Undated stock and confirmed non-expiring stock remain distinct. Confirmed dated stock is eligible through its Manila expiry day.
- Creating a stocked SKU with a positive starting quantity uses the same trusted service, including CSV imports. A supplied starting-stock expiry participates in FEFO as a confirmed date. A SKU can still be created with no starting stock.
- The browser preserves an unconfirmed stock receipt for the signed-in clinic member across reconnects and drawer closure. Shared devices keep it in the current page's memory; explicitly trusted devices also retain it across reloads. Clearing device data clears receipt recovery. Retry uses the original receipt ID and does not record another delivery.
- Billing charge and visit stock movements record exact lot allocations. A physical return restores the original allocation; returns without recoverable provenance enter a separate held lot. For a historical deleted SKU, the trusted service reserves the original code and records the return against a retired catalog entry. Retired stock can be counted and reconciled, but cannot be sold, dispensed, received as a delivery, or released from hold.
- Return visit stock or use **Return stock** on a direct charge to record a physical return without changing the ledger. A combined billing reversal uses the same return record and cannot restore the units a second time. Billing-only reversals and settled charges remain eligible for a separate physical return.
- Catalog quantity is total on hand, including expired or held units. Stock alerts show the dispensable quantity separately for tracked items and use it to decide whether to reorder. Only a trusted clinic member can reconcile stock; each correction requires a reason and records the reviewed change in the operation and inventory audit trail. A count correction can rebuild a mismatched catalog total from the lot balances.
- Clinic backup v2 includes tracked lot subcollections, lot operation records, and billing stock-return records. Like v1, it is a paged export rather than a point-in-time Firestore backup. Use a provider backup for the pre-activation recovery copy.
