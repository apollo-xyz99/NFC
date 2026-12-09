# Audit Hardening & UI/UX Polish Implementation Plan

> **For agentic workers:** Execute task-by-task with verification before completion (`superpowers:verification-before-completion`) and Ponytail minimalism (smallest complete fix, zero bloat).

**Goal:** Fix all verified security, offline-sync data-loss, scalability, and UI/UX accessibility findings surfaced by `graphify`, `ponytail-audit`, and `ui-ux-pro-max`.

**Architecture:** Harden the local SQLite trust boundary in `server/local-server.mjs`, preserve original scan timestamps during offline-to-cloud sync in `src/lib/localAdapter.js`, and standardize keyboard focus, `Escape` dismissal, and ARIA semantics across shared UI components.

**Tech Stack:** React 18, Vite 6, Tailwind CSS v4, Node.js 26 built-in `node:http` & `node:sqlite`, Supabase JS.

## Global Constraints
- Zero new npm dependencies.
- Preserve existing Hybrid Auto-Failover & Plan B Standalone flows without breaking loopback auto-mirror or LAN ESP32 `record_scan` calls.
- All fixes must be verified with fresh test/build runs before reporting completion.

## Review Focus
1. Unauthorized LAN client sending `POST /api/db/query` `delete`/`update` must receive HTTP `401`, while ESP32 LAN `POST /rest/v1/rpc/record_scan` still returns HTTP `200`.
2. Empty `filters` on `DELETE`/`UPDATE` in `handleDbQuery` must be rejected (`400`) to prevent accidental full-table wipe.
3. Offline scan captured at `07:15` and synced at `10:00` must preserve original `time_in` (`07:15`) instead of being dropped by Supabase `invalid_time`.
4. Muting sound in `Navbar` must also mute blocked-QR error beeps in `QrScannerModal`.
5. Pressing `Escape` must close `ConfirmModal`, `QrScannerModal`, and `IdCardPrintModal`; keyboard tabbing must show a clear focus ring everywhere.

---

### Task 1: Harden Local SQLite Server Trust Boundary & Prune `live_scans`
**Files:**
- Modify: `server/local-server.mjs`
- [ ] Require Bearer admin token OR loopback origin (`127.0.0.1` / `::1`) for mutating `/api/db/query`, `/api/photos/*`, `/api/sync/mark-synced`, and admin RPCs (`set_time_simulation`, `quick_pair_nfc`, `purge_old_attendance`, `bulk_delete_cohort`).
- [ ] Reject `delete` / `update` with empty `filters` in `handleDbQuery`.
- [ ] Auto-prune `live_scans` to the latest 200 rows to bound disk growth.
- [ ] Verify with Node self-test (unauthorized write blocked, empty-WHERE blocked, valid auth + ESP32 `record_scan` pass).

### Task 2: Preserve Original Scan Timestamps During Offline-to-Cloud Sync
**Files:**
- Modify: `src/lib/localAdapter.js`
- [ ] Export `syncOfflineItemToCloud(cloudSb, item, schedule)` helper that resolves student by `student_code`/`card_uid` and upserts/updates `attendance` with the exact original `work_date` and `scanned_at` (morning vs afternoon window), falling back to RPC only if needed, and never marking failed/rejected scans as synced.
- [ ] Verify with Node unit test simulating a `07:15` offline scan synced at `10:00`.

### Task 3: UI/UX Accessibility, Focus Rings, Escape Dismissal, and Mute Consistency
**Files:**
- Modify: `src/index.css`, `src/components/Navbar.jsx`, `src/components/Toast.jsx`, `src/components/ConfirmModal.jsx`, `src/components/QrScannerModal.jsx`, `src/components/IdCardPrintModal.jsx`, `src/views/KioskView.jsx`, `src/App.jsx`
- [ ] Add global `*:focus-visible` 2px high-contrast teal outline in `src/index.css`.
- [ ] Add `aria-label` to all icon-only buttons (`Navbar`, `Toast`, `QrScannerModal`, `IdCardPrintModal`).
- [ ] Add `role="dialog" aria-modal="true"` + `Escape` key handler to `ConfirmModal`, `QrScannerModal`, and `IdCardPrintModal`.
- [ ] Add `aria-live="polite"` to `ToastContainer` and Kiosk active scan card.
- [ ] Pass `soundEnabled` to `QrScannerModal` so muted mode is respected.

### Task 4: Verification Before Completion & Graphify Sync
- [ ] Run Local Server security & pruning self-test (`PASS`).
- [ ] Run Offline Sync timestamp-preservation & `qrToken` self-tests (`PASS`).
- [ ] Run `npm.cmd run build` (`exit 0`).
- [ ] Run `graphify update .` (`exit 0`).
- [ ] Commit cleanly on `main`.
