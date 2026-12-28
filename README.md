# Vehicle Finance Manager

Offline Windows desktop app (Electron + React/TypeScript + Tailwind + SQLite/better-sqlite3 + jsPDF).

## Run / build
```
npm install
npm start          # build + launch
npm test           # financial-logic tests (22 checks, in-memory SQLite)
npm run dist       # Windows installer -> release/Vehicle Finance Manager Setup 1.0.0.exe
```
Data file: `%APPDATA%\vehicle-finance-manager\vehicle-finance.db` (Settings → Show). Created automatically on first run.

## Structure
- `src/main/core.ts` – schema + ALL business logic/validation (integer paise, DB transactions). No Electron imports, so it is unit-tested.
- `src/main/main.ts` – window, IPC (`api` channel), backup/restore, file dialogs. `preload.ts` exposes one `call()` bridge (contextIsolation on, nodeIntegration off, sandbox on).
- `src/renderer` – React UI, `pdf.ts` (jsPDF receipts/statements), `docs.tsx` (preview + print).

## Assumptions / design decisions
- **Money** is stored as integer paise; amounts are parsed from text without floats.
- **Finance terms** are independent: finance amount, down payment, EMI amount, EMI count, total payable (defaults to EMI × count, editable for interest/charges). The schedule always sums exactly to total payable (last EMI absorbs the difference).
- **Schedule dates**: first EMI falls in the month of the *start date* on the *due day* (clamped to month-end, e.g. 31 → 28/29/30).
- **Payments** are allocated to the chosen EMI first, then following unpaid EMIs; partial and multi-EMI payments are supported. Overpayment beyond total outstanding is rejected.
- **EMI status**: Paid / Partially Paid / Overdue (unpaid, due date passed) / Pending (unpaid, not yet due). Dashboard "Pending" = not yet due, "Overdue" = past due with balance (they don't overlap).
- **Cash book**: only `Cash` mode payments auto-create the PLUS entry, in the same DB transaction as the payment. UPI/bank/cheque/card never touch cash. Auto entries are read-only; correct them by voiding the payment.
- **Duplicate protection**: per-form idempotency token (double click), unique (mode, transaction ref), and a confirmation prompt for identical amount/date/mode payments or identical cash entries.
- **No hard deletes of financial history**: payments/cash entries are *voided* (kept, excluded from totals, reason logged); customers/vehicles with history are *archived* (blocked while an outstanding balance exists). Customers with no records at all are deleted outright.
- Finance terms can't be edited once valid payments exist (void them first).
- **Aadhaar**: only the last 4 digits are ever stored/displayed (`XXXX XXXX 1234`) – minimal retention instead of encrypting the full number.
- **PDFs** use "Rs." because the built-in PDF fonts lack the ₹ glyph; the on-screen preview shows ₹.
- Statements cover the **cash book** (opening/received/spent/closing); non-cash collections in the period are noted separately.
- Opening balance is set in Settings (changing it after entries exist asks for confirmation).
- Restore validates the file (required tables + integrity check), saves a `pre-restore-*.db` safety copy, then replaces the database.
- The installer is unsigned (Windows SmartScreen may warn) and uses the default Electron icon; supply `build/icon.ico` and a code-signing cert for a branded release.

---
# Version 2 — accounting & masters expansion

## What was added (existing UI/navigation preserved; new sections added to the sidebar)
- **Double-entry accounting** (`src/main/accounting.ts`): ledger groups, ledgers (with opening balances), journal entries, account transfers, cash book, **bank book**, multiple bank accounts, trial balance, profit & loss, balance sheet, ledger statements (incl. per-customer receivable statement), audit log, and a data-consistency check (Settings).
- **Agent master**, **vehicle catalogue** (kept separate from registrations), expanded **customers** and **vehicle registration** (chassis, engine, registration date, RC; duplicate registration/chassis/engine blocked).
- **Finance agreement** is now central: agreement number/date, agent, interest, additional charges, up to **two guarantors**, multiple agreements per customer (one *active* agreement per vehicle).
- **Import & Opening Balances**: CSV import with validation, reconciliation preview (nothing saved until you finalize), and duplicate-file protection.
- Schema is versioned (`PRAGMA user_version`). Existing databases are upgraded automatically after a **`pre-migration-v1-*.db` safety copy** is written to the app data folder. Restoring an older backup upgrades it on load.

## Accounting rules implemented (from the client's answers)
- **Flat-rate interest** is only a *suggestion* in the form. The backend stores the interest/charges you confirm and enforces `total = finance + interest + charges`; it does not assume any rule.
- **Interest income is accrued by EMI due date**: each EMI's interest is posted `Dr Customer Receivables / Cr Interest Income` when it falls due (run at startup and whenever reports/dashboard load; idempotent). If an EMI is paid early, its interest accrues at payment time.
- **Disbursement**: `Dr Customer Receivables (finance + additional charges) / Cr Cash | Bank | Disbursement Suspense`, plus `Cr Other Charges Income` for charges. The user must choose the source; "Not recorded" parks it in *Finance Disbursement Suspense* (visible on the trial balance to be cleared by the accountant). Down payment is informational (customer ↔ dealer) and not booked.
- **Receipt**: `Dr Cash/Bank / Cr Customer Receivables`, posted in the same DB transaction as the payment and EMI allocation. Voiding a payment posts a reversing entry (both stay on record).
- **Late fees are manual only**: added to an EMI's due amount and booked `Dr Receivable / Cr Late Fee Income`; a waiver reverses the entry.
- **Customer Receivables** is a control ledger carrying customer/agreement dimensions (no ledger per customer). Manual journals cannot post to it, so EMI balances can never drift from the schedule.
- Cheque/UPI/card payments credit the chosen bank account immediately (no cheque-clearing workflow).
- **Cash book / bank book are views of the ledger** (single source of truth). The old `cash_transactions` table remains as the voucher record for manual entries.

## Migration & import
- **v1 → v2 migration** posts every existing valid payment and manual cash entry as journals dated as originally entered; legacy principal is brought forward against *Opening Balance Equity* (the old system never recorded where it came from). The cash balance, outstanding amounts and overdue counts are unchanged (verified on a real v1 database).
- **Import = opening balances only**: each CSV row creates/matches the customer (name + mobile), the vehicle, the agreement and its full EMI schedule. "Amount paid so far" is applied to the oldest EMIs as an *opening paid* amount — **no payment or cash-book records are created**, so nothing is double-counted. EMIs due on/before the cut-over date are treated as already in the opening receivable; later EMIs accrue normally. Imported agreements' finance terms are locked.
- Excel: save as **CSV UTF-8** (no Excel parser is bundled, to stay dependency-light and offline). Customers without vehicles are added through the Customers screen.
- Opening cash: Settings. Bank/other ledger openings: Accounts. A difference between total debit and credit openings is shown as "Difference in opening balances" on the trial balance/balance sheet rather than posted silently.

## Other decisions / limitations
- An agreement's terms can be edited until a payment (or opening balance) exists; editing reverses the old postings and re-posts them (audited). A vehicle with finance records cannot be moved to another customer.
- Audit log covers agreements, payments voids, cash entries, journals, late fees, ledger opening-balance changes and imports.
- Not implemented (outside the confirmed scope): GST/TDS, cheque clearing, penal-interest rules, Excel (.xlsx) parsing, multi-user logins.
