# Inventory lot integrity Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix the five defects reviewed at `43dc25f`, distinguish dispensable stock in reorder alerts, and measure transaction scaling.

**Architecture:** Retain the trusted transaction boundary and clinic-local data. Recover receipts by replaying the original reviewed operation, keep historical returns for deleted SKUs in held retired inventory, and share a durable return record between billing and standalone returns.

**Tech Stack:** Next.js, Firebase Auth, Firestore Admin and Web SDKs, Node test runner, Playwright.

**Spec:** [Approved inventory-lot design](../../INVENTORY-LOTS.md) and the approved held-stock recovery requirements.

## Global Constraints

- Preserve clinic permissions, atomicity, audit trails, Batches A–C, and the existing release candidate. No deploy, merge, or Batch D.
- Retired SKUs cannot be used for sale, dispensing, or ordinary receiving; returned quantities remain visible and held.
- Use targeted failing regressions before implementation. Measure before changing the lot query or storage layout.

## Review Focus

- An uncertain receipt survives reconnect and a fresh drawer without a new operation ID.
- Dated starting stock takes precedence over a later delivery, including CSV creation.
- A stale or unauthorized reconciliation cannot repair drift; its successful retry must not reapply the count.
- A deleted SKU cannot be rebound to new product history; all recovered stock stays held.
- Concurrent standalone and combined returns cannot restore the same stock twice, including after a financial-only reversal.

### Task 1: Receipt recovery, FEFO and reconciliation

- [x] Extend `tests/offline-browser.test.mjs` and `tests/inventory-lot-service.test.mjs` with the targeted failing scenarios.
- [x] Keep the scoped receipt request in memory on shared devices and persist it only on trusted devices. Replay its original fingerprint and ID; remove it on confirmation or explicit device wipe.
- [x] Use dated expiry for new explicit starting stock. Permit only audited reconciliation to repair a mismatched total in the same transaction.
- [x] Rerun the targeted tests.

### Task 2: Historical, standalone and combined returns

- [x] Add service tests for a deleted historical SKU, retired write restrictions, a settled charge, and standalone/combined concurrency.
- [x] Add retired SKU recovery using the original dispense snapshot or SKU code and the existing audit chain. Reserve the code and exclude retired rows from stock and sales paths.
- [x] Add a standalone trusted billing-return action and expose it in Patient Billing. Use a deterministic per-charge return record shared with the combined path, recognizing old combined reversal entries.
- [x] Rerun the return tests and verify deferred visit billing remains stock-neutral.

### Task 3: Alerts, scaling and final verification

- [x] Test that expired and held units show in on-hand totals and cannot suppress reorder for lot-tracked SKUs.
- [x] Use the allocator's shared eligibility rule for alerts.
- [x] Measure concurrent transactions on a long-lived SKU in the emulator. Skip depleted lots after an initial full validation to bound dispensing reads.
- [x] Run targeted emulator and browser tests, type checking, and isolated builds. Record the measurements in the inventory-lots operating notes.
