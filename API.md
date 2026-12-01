# Pace IT Ledger API

Reference for the HTTP API served under `/api` (source: `server/api.ts`, `server/validation.ts`, `server.ts`). The web app is the main client, but any HTTP client can use it.

## Contents

1. [Conventions](#1-conventions)
2. [Authentication and sessions](#2-authentication-and-sessions)
3. [Roles and access levels](#3-roles-and-access-levels)
4. [Errors and limits](#4-errors-and-limits)
5. [Endpoint reference](#5-endpoint-reference)
   - [System and live updates](#51-system-and-live-updates)
   - [Auth and profile](#52-auth-and-profile)
   - [Master data](#53-master-data-heads-departments-fund-sources)
   - [Transactions](#54-transactions)
   - [Exports](#55-exports)
   - [Receipts](#56-receipts)
   - [Employees](#57-employees)
   - [Salary and advances](#58-salary-and-advances)
   - [Loans](#59-loans)
   - [Rent](#510-rent)
   - [Period locks, audit and activity](#511-period-locks-audit-and-activity)
   - [Administration](#512-administration)
   - [Backup, restore and wipe](#513-backup-restore-and-wipe)
   - [Excel import](#514-excel-import)
6. [Data shapes](#6-data-shapes)

---

## 1. Conventions

| Topic | Rule |
| --- | --- |
| Base path | `/api` (for example `http://localhost:3000/api/transactions`). |
| Format | JSON request and response bodies (`Content-Type: application/json`) unless an endpoint says otherwise. |
| Money | Stored and returned as **integer paisa** (1 taka = 100 paisa), in fields ending in `Paisa`. Requests accept either `xxxPaisa` (safe integer) or a decimal string/number such as `"1250.50"` in the matching field (`amount`, `bonus`, ...). The string form allows `৳`, commas, spaces and Bengali digits, and at most 2 decimals. Amounts must be above 0 unless a field is documented as allowing 0. Maximum 10,000,000,000 paisa (৳100,000,000). |
| Dates | `YYYY-MM-DD` (real calendar dates only). Months are `YYYY-MM` (`monthKey`, `periodKey`). Timestamps (`createdAt`, `at`, ...) are ISO 8601 UTC strings. |
| IDs | Opaque strings (UUIDs). Voucher numbers such as `EXP-2026-0012` are display values; use `id` in URLs. |
| Text | Control characters are stripped and values trimmed and truncated to the field limits in section 6. |
| Caching | Every response carries `Cache-Control: no-store` (receipts excepted). |
| Success codes | `200` for reads, updates and deletes; `201` for creation endpoints that say so below. |

## 2. Authentication and sessions

The API uses a **session cookie**, not tokens in headers.

1. On a fresh installation, `GET /api/auth/setup-status` returns `{ "needsSetup": true }`. `POST /api/auth/setup` creates the first Finance Admin and signs in. It returns `403` once any account exists.
2. `POST /api/auth/login` sets the `pace_it_session` cookie (`HttpOnly`, `Path=/`, valid 30 days). Send the cookie on every later request (`curl -c/-b`, `credentials: 'include'` in `fetch`).
3. Over HTTPS (including `X-Forwarded-Proto: https`, `PACE_HTTPS=1`, `COOKIE_SECURE=1`) the cookie is `Secure; SameSite=None; Partitioned`; over plain HTTP it is `SameSite=Lax`.
4. `POST /api/auth/logout` ends the current session; `POST /api/auth/logout-all` ends all of the user's sessions. Changing the password ends all other sessions.
5. The role is read from the database on every request, so a role change or disabled account takes effect immediately.

**Cross-site protection.** For every non-`GET`/`HEAD`/`OPTIONS` request the server rejects (`403`) requests with `Sec-Fetch-Site: cross-site`, or with an `Origin` whose host differs from `X-Forwarded-Host`/`Host` and is not listed in `PACE_TRUSTED_HOSTS`. Command-line clients that send no `Origin` header are not affected.

**Maintenance mode.** While a restore or wipe is running, every non-read request except `POST /auth/logout` gets `503` with `{ "error": "...", "maintenance": true }` and a `Retry-After: 60` header.

**Admin password confirmation.** Destructive endpoints (marked *password* below) require the caller's own password, in the JSON field `password` (or the `X-Admin-Password` header for `restore-sqlite`). Wrong passwords return `403`; 5 wrong attempts lock confirmation for 15 minutes (`429`).

### Example

```bash
# sign in and keep the cookie
curl -c jar.txt -H 'Content-Type: application/json' \
  -d '{"username":"admin","password":"your-password"}' \
  http://localhost:3000/api/auth/login

# first page of expenses in November 2026
curl -b jar.txt \
  'http://localhost:3000/api/transactions?from=2026-11-01&to=2026-11-30&kind=expense&limit=50'

# create an expense (Admin or Accountant)
curl -b jar.txt -H 'Content-Type: application/json' -d '{
  "kind":"expense","txDate":"2026-11-14","amount":"4850.00",
  "department":"Field Operations","head":"EDC-PROJECT",
  "subCategory":"Hardware","paymentMethod":"BRAC Bank Transfer",
  "counterparty":"Dhaka Optical Suppliers","purpose":"ONU and fibre drum",
  "fundSourceId":"<fund source id>"
}' http://localhost:3000/api/transactions
```

## 3. Roles and access levels

Roles: `admin`, `accountant`, `general_manager`, `ceo`, `cto`, `visitor`, `user`. Only `admin` and `accountant` can change data; every other role (and any unknown value) is read-only.

Access levels used in the endpoint tables:

| Level | Who |
| --- | --- |
| **Public** | No session needed. |
| **Any user** | Any signed-in account, including read-only roles. |
| **Editor** | `admin` or `accountant`. Others get `403` "Your account is read-only...". |
| **Admin** | `admin` only. Others get `403` "Administrator access required.". |

## 4. Errors and limits

Errors are JSON: `{ "error": "Human-readable message" }`. Internal details (SQL, file paths) are never returned; those cases show a generic message.

| Status | Meaning |
| --- | --- |
| `400` | Validation failed or the operation was refused (message explains why). |
| `401` | No session, or the session expired/was revoked. |
| `403` | Wrong role, wrong confirmation password, cross-site request blocked, or a **locked period** (write endpoints return `403` when the message mentions a lock). |
| `404` | Not found (`GET /transactions/:id`, `/receipts/:sha`, unknown `/api/...` path). |
| `413` | Body too large. |
| `415` | Wrong content type on `restore-sqlite`. |
| `429` | Login lockout, admin-confirm lockout, or too many live-update streams. |
| `503` | Maintenance mode, or another restore is running. |

| Limit | Value |
| --- | --- |
| JSON body | 2 MB default; 20 MB for `/transactions*`, `/salaries*`, `/loans*`, `/rent-payments*` and import validate/commit; 100 MB for JSON restore. |
| Excel upload | 25 MB (`application/octet-stream`). |
| SQLite restore upload | 10 GB. |
| Receipt file | 10 MB, JPG, PNG or PDF. |
| Page size | 1 to 100 (default 50). |
| Login | 5 failed attempts per username+IP, 20 per IP, then 15-minute lockout. |
| Live-update streams | 6 per user. |
| Password | 6 to 200 characters, not a common password, not all one character, must not contain the username (when 4+ characters). |

---

## 5. Endpoint reference

### 5.1 System and live updates

| Method and path | Access | Description |
| --- | --- | --- |
| `GET /status` | Any user | `{ "maintenance": { "on": false } }` or `{ "maintenance": { "on": true, "reason", "since" } }`. |
| `GET /events` | Any user | Server-sent events stream. Each message is `data: {"type","payload","timestamp"}` announcing that a data area changed (for example `transactions`, `employees`, `salaries`, `loans`); clients then re-fetch. A `: ping` comment is sent every 25 s. The stream closes when the session ends. Max 6 per user (`429`). |

### 5.2 Auth and profile

| Method and path | Access | Description |
| --- | --- | --- |
| `GET /auth/setup-status` | Public | `{ "needsSetup": boolean }`. |
| `POST /auth/setup` | Public (first run only) | Body `{ username, displayName, password, loadSampleData? }`. Creates the first admin, signs in, returns `{ user }`. `403` if already set up. |
| `POST /auth/login` | Public | Body `{ username, password }` (username is lower-cased, spaces become `_`). Returns `{ user }` and sets the cookie. `401` wrong credentials (message shows attempts left), `403` account disabled, `429` locked out (`Retry-After`). |
| `POST /auth/logout` | Public | Ends the current session. `{ ok: true }`. |
| `POST /auth/logout-all` | Any user | Ends every session of the caller. |
| `GET /auth/me` | Any user | `{ user }` (an `AppUser`). |
| `PUT /auth/preferences` | Any user | Body `{ theme: "light" \| "dark" }`. Returns `{ ok, user }`. |
| `PUT /auth/profile` | Any user | Body any of `{ username, displayName, phoneNumber, email, photoUrl, theme }`. Changing `username` also requires `currentPassword`. `photoUrl` must be a `data:image/jpeg\|png\|webp;base64,...` URL up to 600,000 characters. Returns `{ ok, user }`. |
| `POST /auth/change-password` | Any user | Body `{ currentPassword, password }`. Other sessions are signed out. `{ ok: true }`. |
| `GET /auth/avatars` | Any user | Map of display name to photo URL. |

### 5.3 Master data (heads, departments, fund sources)

All three are readable by any user and changed by admins only.

| Method and path | Access | Description |
| --- | --- | --- |
| `GET /heads` | Any user | List of `LedgerHead` (income channels and expense offices/heads). |
| `POST /heads` | Admin | Body `{ kind: "income"\|"expense", name, description?, active? }`. Creates or updates by name. Returns the head. |
| `PATCH /heads/:id` | Admin | Body `{ name?, description? }`. Renames. |
| `GET /departments` | Any user | List of `DepartmentRecord`. |
| `POST /departments` | Admin | Body `{ name, description?, active? }`. |
| `PATCH /departments/:id` | Admin | Body `{ name?, description?, active? }`. |
| `GET /fund-sources` | Any user | List of `FundSource` with `incomePaisa`, `spentPaisa`, `balancePaisa`, `transactionCount`. A balance below zero means someone paid ahead of income. |
| `POST /fund-sources` | Admin | Body `{ name }`. `201`, returns the source. |
| `PATCH /fund-sources/:id` | Admin | Body `{ name?, active? }`. |

### 5.4 Transactions

Voiding is a soft delete: voided entries leave all totals and lists and appear in the Voided Bin until restored.

| Method and path | Access | Description |
| --- | --- | --- |
| `GET /transactions` | Any user | Cursor-paginated list. See query parameters below. |
| `GET /transactions/summary` | Any user | Query `from`, `to` (both required), `label?` (max 80). Returns a `PeriodSummary`: opening balance, income, expense, closing balance, totals by head, and the period's transactions. |
| `GET /transactions/employee-stats` | Any user | Query `from?`, `to?`. Array of `EmployeeSpendStat` (salary, operational spend, loans, `spendLevel`). |
| `GET /transactions/facets` | Any user | `{ departments: string[], paymentMethods: string[] }` used in filters. |
| `GET /transactions/employee-activity` | Any user | Query `from`, `to` (required). Array of employee IDs with activity in the range. |
| `GET /transactions/export.csv` | Any user | See [Exports](#55-exports). |
| `GET /transactions/export.xlsx` | Any user | See [Exports](#55-exports). |
| `GET /transactions/:id` | Any user | One `LedgerTransaction`, including `editHistory`. `404` if missing. |
| `POST /transactions` | Editor | Create. Body below. `201`, returns the transaction. `403` for a locked period. |
| `PATCH /transactions/:id` | Editor | Edit. Same body plus a mandatory `reason` (3 to 300 characters) for the audit log. An accountant changing the amount flags the entry for admin review. |
| `POST /transactions/:id/verify` | Admin | Body `{ status?: "verified"\|"flagged", note? }` (default `verified`). Returns the transaction. |
| `POST /transactions/:id/void` | Editor | Body `{ reason }`. `{ ok: true }`. |
| `POST /transactions/:id/restore` | Admin | Restores a voided entry. `{ ok: true }`. |

**`GET /transactions` query parameters** (all optional)

| Parameter | Values |
| --- | --- |
| `from`, `to` | `YYYY-MM-DD`; `from` must not be after `to`. |
| `kind` | `income` or `expense` (anything else means all). |
| `head`, `department`, `paymentMethod`, `employeeId`, `fundSourceId` | Exact-match filters. |
| `auditFilter` | `all`, `edited`, `amount_changed`, `flagged`, `receipt`, `unclassified_dept`, `flagged_or_changed`. |
| `search` | Free text, max 120 characters. |
| `sort` | `newest` (default), `oldest`, `amount_desc`, `amount_asc`, `party_asc`, `party_desc`, `department_asc`, `voucher_desc`, `voucher_asc`. |
| `limit` | 1 to 100, default 50. |
| `cursor` | The `nextCursor` of the previous page, with identical filters and sort. |

Response:

```json
{
  "items": [ /* LedgerTransaction */ ],
  "nextCursor": "eyJ...", "hasMore": true, "limit": 50,
  "totalCount": 1234, "incomePaisa": 0, "expensePaisa": 0, "netPaisa": 0
}
```

`totalCount` and the three totals cover everything that matches the filters, not just the current page.

**Create/edit body**

| Field | Required | Notes |
| --- | --- | --- |
| `kind` | yes | `income` or `expense`. |
| `txDate` | yes | `YYYY-MM-DD`. |
| `amountPaisa` or `amount` | yes | Above 0. |
| `department` | yes | Max 80. |
| `head` | no | Max 80; defaults to `department`. |
| `subCategory` | yes | Max 80. |
| `paymentMethod` | yes | Max 60. |
| `counterparty` | yes | Sender (income) or payee (expense), max 120. |
| `purpose` | yes | 2 to 400 characters. |
| `fundSourceId` | yes | Must be an existing fund source. |
| `referenceNo`, `counterpartyPhone`, `notes`, `fundedByTxId`, `employeeId`, `employeeName` | no | Max 80 / 40 / 1000 / 64 / 64 / 120. |
| `categoryGroup` | no | `general` (default), `salary`, `salary_advance`, `loan_issue`, `loan_repayment`, `rent`. |
| `reason` | edit only | Required on `PATCH`, 3 to 300 characters. |
| `receipt` | no | `{ data, name }` where `data` is base64 (a `data:...;base64,` prefix is allowed). See [Receipts](#56-receipts). |

### 5.5 Exports

Both exports are streamed from a read-only snapshot. They accept the same filters as `GET /transactions` (`from`, `to`, `kind`, `head`, `department`, `paymentMethod`, `employeeId`, `fundSourceId`, `auditFilter`, `search`, `sort`) plus `label` (max 80, used in the file name).

| Method and path | Access | Description |
| --- | --- | --- |
| `GET /transactions/export.csv` | Any user | UTF-8 CSV, `Content-Disposition: attachment; filename="Pace-IT-<label>.csv"`. Text cells are escaped against spreadsheet formula injection. |
| `GET /transactions/export.xlsx` | Any user | XLSX with one `Transactions` sheet. With `report=statement` and required `from` and `to`, it instead returns the statement workbook (summary plus itemized ledger, sorted oldest to newest, and the sign-off when the range is exactly one locked month). |

### 5.6 Receipts

| Method and path | Access | Description |
| --- | --- | --- |
| `GET /receipts/:sha` | Any user | Returns the file bytes (`application/pdf`, `image/png` or `image/jpeg`, detected from the content) with a sandboxing `Content-Security-Policy`. `404` if unknown. |

Receipts are uploaded inline as `receipt: { data, name }` on transaction, salary, loan, repayment and rent-payment writes. The server checks the real file signature (JPG, PNG or PDF, under 10 MB), stores it once by SHA-256, and returns the hash as `receiptSha` on the record. The same file uploaded twice is stored once.

### 5.7 Employees

| Method and path | Access | Description |
| --- | --- | --- |
| `GET /employees` | Any user | List of `Employee`. |
| `POST /employees` | Admin | Body `{ name, role, department?, branch?, phone?, email?, joinedDate?, notes?, code?, monthlySalaryPaisa\|monthlySalary?, photoUrl? }`. `name` at least 2 characters and `role` are required. A code like `EMP-004` is generated if `code` is empty. `201`. |
| `PATCH /employees/:id` | Admin | Same fields, all optional, plus `active`. |

### 5.8 Salary and advances

Paying salary or an advance also creates the linked ledger expense, so the cash book stays in step.

| Method and path | Access | Description |
| --- | --- | --- |
| `GET /salaries` | Any user | List of `SalaryPayment`. Optional query `monthKey` (`YYYY-MM`). |
| `POST /salaries/pay` | Editor | Body `{ employeeId, monthKey, paidDate, department, paymentMethod, fundSourceId, baseSalaryPaisa\|baseSalary?, bonusPaisa\|bonus?, otherDeductionPaisa\|otherDeduction?, payAmountPaisa\|payAmount?, head?, referenceNo?, notes?, receipt? }`. `201`, returns `{ payment: SalaryPayment }`. Loan and advance deductions are computed by the server and returned in the payment. An overpayment is rejected. |
| `DELETE /salaries/:id` | Admin | Deletes the payment and its linked entry. `{ ok: true }`. |
| `GET /advances` | Any user | List of `EmployeeAdvance`. |
| `POST /advances` | Editor | Body `{ employeeId, issuedDate, amountPaisa\|amount, department, fundSourceId, paymentMethod, purpose (3+ chars), monthKey? }`. `201`, returns the `EmployeeAdvance`. |
| `DELETE /advances/:id` | Admin | `{ ok: true }`. |

### 5.9 Loans

| Method and path | Access | Description |
| --- | --- | --- |
| `GET /loans` | Any user | List of `EmployeeLoan`, each with its `repayments`. |
| `POST /loans` | Editor | Body `{ employeeId, issuedDate, principalPaisa\|amount, department, paymentMethod, fundSourceId, purpose (3+ chars), monthlyInstallmentPaisa\|monthlyInstallment?, head?, referenceNo?, receipt? }`. `201`, returns `{ loan }`. |
| `DELETE /loans/:id` | Admin | `{ ok: true }`. |
| `POST /loans/:id/repay` | Editor | Body `{ paidDate, amountPaisa\|amount, department, paymentMethod, fundSourceId, head? (default OTHER-INCOME), referenceNo?, note?, receipt? }`. `201`, returns `{ loan, repayment }`. A repayment above the remaining balance is rejected. |
| `DELETE /loans/:id/repayments/:repaymentId` | Admin | Returns `{ ok: true, loan }`. |

### 5.10 Rent

| Method and path | Access | Description |
| --- | --- | --- |
| `GET /rent-items` | Any user | List of `RentItem` (rent obligations). |
| `POST /rent-items` | Admin | Body `{ name, department, category?: "regular"\|"urgent", monthlyAmountPaisa\|monthlyAmount?, urgentAmountPaisa\|urgentAmount?, notes?, sl? }`. At least one amount above 0. `201`. |
| `PATCH /rent-items/:id` | Admin | Same fields, all optional, plus `active`. |
| `DELETE /rent-items/:id` | Admin | `{ ok: true }`. |
| `GET /rent-payments` | Any user | List of `RentPayment`. Optional query `monthKey`. |
| `POST /rent-payments` | Editor | Body `{ rentItemId, monthKey, paidDate, amountPaisa\|amount, department, fundSourceId, paymentMethod, referenceNo?, notes?, receipt? }`. `201`, returns the `RentPayment`. |
| `DELETE /rent-payments/:id` | Admin | `{ ok: true }`. |

### 5.11 Period locks, audit and activity

| Method and path | Access | Description |
| --- | --- | --- |
| `GET /locks` | Any user | List of `PeriodLock` (a signed-off month with its opening, income, expense and closing figures). |
| `POST /locks` | Admin | Body `{ periodKey: "YYYY-MM", note? }`. Locks the month; returns the `PeriodLock`. Writes dated in a locked month are refused until unlocked. |
| `POST /locks/:periodKey/unlock` | Admin, *password* | Body `{ password, reason }` (`reason` 4 to 300 characters). `{ ok: true }`. |
| `GET /audit` | Any user | Latest 400 `AuditChainEntry` records (the hash-chained audit log). |
| `GET /audit/verify` | Any user | Recomputes the chain. Returns `ChainVerificationResult`: `ok`, `totalEntries`, `checkedAt`, `brokenLinks[]`, `stateMismatches[]`. |
| `GET /activity` | Any user | Latest 120 `ActivityEvent` items. |

### 5.12 Administration

All Admin only.

| Method and path | Description |
| --- | --- |
| `GET /admin/users` | List of `AdminUserSummary` (includes `disabled`, `txCount`). |
| `POST /admin/users` | Body `{ username, displayName?, password, role }`. `201`. |
| `PATCH /admin/users/:id` | Body `{ username?, displayName?, role?, phoneNumber?, email? }`. Returns `{ ok, user }`. You cannot remove your own admin role, and at least one active admin must remain. |
| `PATCH /admin/users/:id/disabled` | Body `{ disabled: boolean }`. `{ ok: true }`. |
| `POST /admin/users/:id/reset-password` | Body `{ password }` (same password rules). `{ ok: true }`. |
| `GET /admin/bin` | Voided transactions, newest first. Query `limit` (1 to 100) and `cursor`. Returns `{ items, nextCursor, hasMore, limit, totalCount }`. |
| `GET /admin/security-events` | Latest 200 `SecurityEvent` records (logins, lockouts, role changes, imports, and so on). |

### 5.13 Backup, restore and wipe

All Admin only.

| Method and path | Description |
| --- | --- |
| `GET /admin/backup/sqlite` | Streams a consistent, verified SQLite snapshot (`application/vnd.sqlite3`, `pace-it-ledger-<date>.sqlite`). Includes receipts. Preferred backup. |
| `GET /admin/backup` | Streams the legacy JSON backup (`pace-it-ledger-backup-<date>.json`). |
| `POST /admin/restore-sqlite` | *password* in header `X-Admin-Password`. Body is the raw `.sqlite` file with `Content-Type: application/vnd.sqlite3` (or `application/octet-stream`), up to 10 GB. The file's schema, integrity, full-text index and audit chain are checked before the swap; the old database is kept as `.pre-restore-*`. Returns `{ ok, transactionCount, previousDatabasePath }`. `503` if another maintenance job is running. |
| `POST /admin/restore` | *password*. Body `{ password, backup }` where `backup` is the parsed legacy JSON backup (limit 100 MB). `{ ok: true }`. |
| `POST /admin/wipe` | *password*. Body `{ password, confirmText: "WIPE", includeUsers?: boolean }`. Clears ledger data; with `includeUsers` it is a factory reset and the session cookie is cleared. Returns `{ ok, factoryReset }`. |

### 5.14 Excel import

All Admin only. Nothing is written until `commit`. See the Importing from Excel section of `README.md` for how the workbook is interpreted.

| Method and path | Description |
| --- | --- |
| `POST /admin/import/preview` | Raw `.xlsx` bytes as the body (`Content-Type: application/octet-stream`, 100 bytes to 25 MB). Optional header `X-File-Name` (URL-encoded). Returns `{ validation }` containing the editable import plan, checks and issues. |
| `POST /admin/import/validate` | Body `{ plan }`: the plan from the preview after your edits. Returns a fresh `{ validation }`. |
| `POST /admin/import/commit` | *password*. Body `{ plan, password }`. Writes everything in one transaction and returns `{ ok: true, result }` with counts (`entries`, `employees`, `salaryPayments`, `loans`, `loanRepayments`, `rentItems`) and the `batch` tag. `400` with "Nothing was imported." on any error, including an already-imported file or a locked period. |

---

## 6. Data shapes

Optional fields (`?`) may be missing from responses. Types are TypeScript-style; the source of truth is `src/types.ts`.

### AppUser

`id`, `username`, `displayName`, `role` (one of the seven roles), `theme?` (`light`/`dark`), `phoneNumber?`, `email?`, `photoUrl?`, `disabled?`, `createdAt?`.

### LedgerTransaction

| Field | Type | Notes |
| --- | --- | --- |
| `id`, `voucherNo` | string | Voucher like `EXP-2026-0012`. |
| `kind` | `income` \| `expense` | |
| `txDate` | string | `YYYY-MM-DD`. |
| `amountPaisa` | number | |
| `department`, `head`, `subCategory`, `paymentMethod`, `referenceNo`, `counterparty`, `purpose` | string | |
| `counterpartyPhone?`, `notes?`, `fundedByTxId?`, `employeeId?`, `employeeName?` | string | |
| `categoryGroup?` | `general` \| `salary` \| `salary_advance` \| `loan_issue` \| `loan_repayment` \| `rent` | |
| `departmentReview?` | boolean | |
| `fundSourceId`, `fundSourceName?` | string | |
| `receiptSha?`, `receiptName?`, `receiptType?` | string | Fetch the file with `GET /receipts/:sha`. |
| `status` | `verified` \| `pending_review` \| `flagged` | |
| `verifiedByName?`, `verifiedAt?`, `flagNote?` | string | |
| `editCount`, `amountChanged` | number, boolean | |
| `lastEditedAt?`, `lastEditedBy?`, `lastEditReason?` | string | |
| `editHistory` | `TxEditEntry[]` | `{ at, byId, byName, byRole, reason, amountDeltaPaisa?, changes: { field, from, to }[] }`. |
| `createdAt`, `createdById`, `createdByName`, `updatedAt` | string | |
| `deletedAt?`, `deletedBy?`, `deleteReason?` | string | Present only for voided entries. |

### Employee

`id`, `code`, `name`, `role`, `department`, `branch`, `phone`, `email?`, `photoUrl?`, `monthlySalaryPaisa`, `joinedDate`, `active`, `notes?`, `createdAt`, `updatedAt`.

### SalaryPayment

`id`, `employeeId`, `employeeName`, `monthKey`, `paidDate`, `baseSalaryPaisa`, `bonusPaisa`, `loanDeductionPaisa`, `advanceDeductionPaisa`, `otherDeductionPaisa`, `netPaidPaisa`, `paymentMethod`, `referenceNo`, `department`, `head`, `fundSourceId`, `notes?`, receipt fields, `linkedTxId?`, `linkedVoucherNo?`, `paidById`, `paidByName`, `createdAt`.

### EmployeeAdvance

`id`, `advanceNo`, `employeeId`, `employeeName`, `monthKey`, `issuedDate`, `principalPaisa`, `remainingPaisa`, `department`, `purpose`, `fundSourceId`, `fundSourceName`, `linkedTxId`, `linkedVoucherNo`, `status` (`active`/`settled`), `createdAt`, `repayments[]` (`{ id, advanceId, salaryPaymentId, paidDate, amountPaisa, createdAt }`).

### EmployeeLoan and LoanRepayment

`EmployeeLoan`: `id`, `loanNo`, `employeeId`, `employeeName`, `issuedDate`, `principalPaisa`, `remainingPaisa`, `monthlyInstallmentPaisa`, `paymentMethod`, `referenceNo?`, `department`, `head`, `fundSourceId`, `purpose`, `status` (`active`/`settled`), receipt fields, `linkedTxId?`, `linkedVoucherNo?`, `issuedById`, `issuedByName`, `createdAt`, `settledAt?`, `repayments: LoanRepayment[]`.

`LoanRepayment`: `id`, `loanId`, `paidDate`, `amountPaisa`, `source` (`cash` \| `salary_deduction` \| `historical`), `fundSourceId?`, `fundSourceName?`, `department?`, `paymentMethod`, `referenceNo?`, `note?`, `salaryPaymentId?`, receipt fields, `linkedTxId?`, `linkedVoucherNo?`, `recordedById`, `recordedByName`, `createdAt`.

### RentItem and RentPayment

`RentItem`: `id`, `sl`, `name`, `category` (`regular`/`urgent`), `monthlyAmountPaisa`, `urgentAmountPaisa`, `department`, `notes?`, `active`, `sortOrder`, `createdAt`, `updatedAt`.

`RentPayment`: `id`, `rentItemId`, `rentItemName`, `monthKey`, `paidDate`, `amountPaisa`, `department`, `fundSourceId`, `fundSourceName?`, `paymentMethod`, `referenceNo?`, `notes?`, receipt fields, `linkedTxId?`, `linkedVoucherNo?`, `paidById`, `paidByName`, `createdAt`.

### Master data

`LedgerHead`: `id`, `kind`, `name`, `description?`, `active`, `sortOrder`.
`DepartmentRecord`: `id`, `name`, `description?`, `active`, `sortOrder`.
`FundSource`: `id`, `name`, `active`, `incomePaisa`, `spentPaisa`, `balancePaisa`, `transactionCount`, `createdAt`, `updatedAt`.

### PeriodSummary

`from`, `to`, `label`, `openingBalancePaisa`, `periodIncomePaisa`, `totalAvailablePaisa`, `periodExpensePaisa`, `closingBalancePaisa`, `incomeByHead[]` and `expenseByHead[]` (`{ head, totalPaisa, count, editedCount }`), `periodTransactions[]`, plus `periodTransactionCount`, `periodExpenseCount`, `incomeCount`, `expenseCount` from the API.

### PeriodLock

`id`, `periodKey`, `label`, `openingPaisa`, `incomePaisa`, `expensePaisa`, `closingPaisa`, `lockedAt`, `lockedById`, `lockedByName`, `note?`.

### AuditChainEntry

`seq`, `at`, `actorId`, `actorName`, `actorRole`, `eventType`, `entryId`, `voucherNo`, `reason`, `diff[]` (`{ field, from, to }`), `amountDeltaPaisa`, `prevHash`, `entryHash`. Each entry's hash covers the previous one (the first links to `GENESIS_PACE_IT_LEDGER`), so edits to history are detectable by `GET /audit/verify`.

### ActivityEvent, SecurityEvent, AdminUserSummary

`ActivityEvent`: `id`, `at`, `by`, `action`, `voucherNo?`, `head?`, `amountPaisa?`, `detail?`.
`SecurityEvent`: `id`, `at`, `type`, `username`, `ip`, `detail`, `meta?` (`browser`, `os`, `device`, `deviceId`, `screen`, `tz`, `lang`, `host`, `mac`, `newDevice`).
`AdminUserSummary`: `AppUser` fields plus `disabled: boolean`, `createdAt`, `txCount?`.
