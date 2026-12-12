# Income & Expense API Reference

**Status:** implementation reference for the current unversioned HTTP API under `/api`.  
**Last source review:** 12 December 2026.  
**Scope:** web application backend (`server/api.ts`) and the matching web client contracts. This file documents the checked-out source snapshot; deploy the same commit to make production behavior match it.

This document describes the server routes and validation rules in `server/api.ts`, `server/validation.ts`, `server/db.ts`, and `server.ts`, together with the current Income/Expense entry contract in `src/components/EntryWizard.tsx` and `src/utils/cloud.ts`. It also records client/server route mismatches found during the documentation review. Paths are relative to `/api`; there is currently no `/v1` prefix. The API is therefore **unversioned**: route or payload changes must be coordinated between the deployed server and its web/mobile clients. The Android release build's `SERVER_BASE_URL` only selects the server host at build time; it does not create a separate API version.

> **Important integration note:** the current router exposes 77 endpoints. Some older Finance helper functions in `src/utils/cloud.ts` still call write routes that are not registered by `server/api.ts`. Those calls are listed in [Known frontend/server mismatches](#9-known-frontendserver-mismatches); do not treat them as supported API endpoints until the server routes are implemented.

## Contents

1. [Conventions](#1-conventions)
2. [Authentication and sessions](#2-authentication-and-sessions)
3. [Roles and access levels](#3-roles-and-access-levels)
4. [Errors and limits](#4-errors-and-limits)
5. [Endpoint reference](#5-endpoint-reference)
   - [System and live updates](#51-system-and-live-updates)
   - [Auth and profile](#52-auth-and-profile)
   - [Master data](#53-master-data-direction-specific-lists)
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
7. [Android app guide](#7-android-app-guide)
8. [Complete endpoint index](#8-complete-endpoint-index)
9. [Known frontend/server mismatches](#9-known-frontendserver-mismatches)

---

## 1. Conventions

| Topic | Rule |
| --- | --- |
| Base path | `/api` (for example `http://localhost:3000/api/transactions`). |
| Format | JSON request and response bodies (`Content-Type: application/json`) unless an endpoint says otherwise. |
| Money | Stored and returned as **integer paisa** (1 taka = 100 paisa), in fields ending in `Paisa`. Requests accept either `xxxPaisa` (safe integer) or a decimal string/number such as `"1250.50"` in the matching field (`amount`, `bonus`, ...). The string form allows `৳`, commas, spaces and Bengali digits, and at most 2 decimals. Amounts must be above 0 unless a field is documented as allowing 0. Maximum 10,000,000,000 paisa (৳100,000,000). |
| Negative values | Never accepted, in any money field. An optional field (bonus, deduction, base salary, installment) that is present but negative or invalid is rejected with `400`; it is not silently treated as 0. The database also refuses a negative money value as a last backstop. |
| Balance rule | Expenses can never exceed income, for every role including `admin`. See [Balance rule](#41-balance-rule). |
| Dates | `YYYY-MM-DD` (real calendar dates only). Months are `YYYY-MM` (`monthKey`, `periodKey`). Timestamps (`createdAt`, `at`, ...) are ISO 8601 UTC strings. |
| IDs | Opaque strings (UUIDs). Voucher numbers such as `EXP-2026-0012` are display values; use `id` in URLs. |
| Text | Control characters are stripped and values trimmed and truncated to the field limits in section 6. |
| Caching | Every response carries `Cache-Control: no-store`, except receipts and employee-vault files (`private, max-age=86400`) and the live-update stream (`no-cache, no-transform`). |
| Success codes | `200` for reads, updates and deletes; `201` for creation endpoints that say so below. |

## 2. Authentication and sessions

The API uses a **session cookie**, not tokens in headers.

1. On a fresh installation, `GET /api/auth/setup-status` returns `{ "needsSetup": true }`. `POST /api/auth/setup` creates the first Finance Admin and signs in. It returns `403` once any account exists.
2. `POST /api/auth/login` sets the `pace_it_session` cookie (`HttpOnly`, `Path=/`, valid 30 days, and ended after 12 hours without any request). Send the cookie on every later request (`curl -c/-b`, `credentials: 'include'` in `fetch`).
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
| `400` | Validation failed or the operation was refused (message explains why), including a negative amount or `Not enough income`. |
| `401` | No session, or the session expired/was revoked. |
| `403` | Wrong role, wrong confirmation password, cross-site request blocked, or a **locked period** (write endpoints return `403` when the message mentions a lock). |
| `404` | Not found (`GET /transactions/:id`, `/receipts/:sha`, unknown `/api/...` path). |
| `413` | Body too large: `{ "error": "Upload is too large." }`. Also returned by SQLite restore. |
| `415` | Wrong content type on `restore-sqlite`. |
| `429` | Login lockout, admin-confirm lockout, or too many live-update streams. |
| `500` | Unexpected server error (login and a few streaming endpoints). The body is still `{ "error": "..." }` with a generic message. A request body that is not valid JSON gets `400` `Malformed request.` |
| `503` | Maintenance mode, or another restore is running. |

| Limit | Value |
| --- | --- |
| JSON body | 2 MB default; 20 MB for `POST`/`PATCH` on `/transactions*`, `/employees*`, `/salaries*`, `/loans*`, `/rent-payments*` and for import validate/commit; 100 MB for JSON restore. **`POST /entries` is not in the 20 MB group: it gets the 2 MB default**, so a receipt on `/entries` must be about 1.4 MB or less before base64 (see the note under 5.4). |
| Excel upload | 25 MB (`application/octet-stream`). |
| SQLite restore upload | 10 GB. |
| Receipt / vault file | 10 MB after decoding; JPG, PNG, WebP or PDF. Base64 text is about 33% larger than the file. |
| Page size | 1 to 100 (default 50). |
| Login | 5 failed attempts per username+IP, 20 per IP, then 15-minute lockout. |
| Live-update streams | 6 per user. |
| Username (new accounts) | 3 to 32 characters: lower-case letters, digits, `_`, `.`, `-` (spaces become `_`, upper case is lower-cased). |
| Password | 6 to 200 characters, not a common password, not all one character, must not contain the username (when 4+ characters). |

### 4.1 Balance rule

The ledger balance is all active (non-voided) income minus all active expenses, across all dates. Any write that would leave it **below zero and lower than it was before the write** is refused with `400` and nothing is saved:

```json
{ "error": "Not enough income. Available balance is ৳1,000.00 but this change needs ৳1,000.01. Expenses cannot exceed income, so record the income first." }
```

It applies to every path that changes the ledger, for `admin` as well as `accountant`: `POST /entries`, `POST /transactions`, `PATCH /transactions/:id` (raising an expense, lowering or re-typing income), `POST /transactions/:id/void` (voiding income that has already been spent, including linked salary, advance, loan, repayment and rent entries), `POST /transactions/:id/restore` (restoring an expense) and `POST /admin/import/commit` (the whole import is rolled back). Spending exactly the available balance is allowed. Writes that do not lower the balance are never blocked by this rule, so data that was already negative before the rule existed keeps working.

`POST /admin/restore-sqlite`, `POST /admin/restore` and `POST /admin/wipe` replace the whole ledger and are not checked by this rule.

---

## 5. Endpoint reference

### 5.1 System and live updates

| Method and path | Access | Description |
| --- | --- | --- |
| `GET /status` | Any user | `{ "maintenance": { "on": false } }` or `{ "maintenance": { "on": true, "reason", "since" } }`. |
| `GET /events` | Any user | Server-sent events stream. Each message is `data: {"type","payload","timestamp"}` announcing that a data area changed; clients then re-fetch. `type` is one of `transactions`, `employees`, `salaries`, `advances`, `loans`, `rent`, `locks`, `heads`, `departments`, `fundSources`, `users`, `activity`. `payload` is usually absent. A `: ping` comment is sent every 25 s. The stream closes when the session ends. Max 6 per user (`429`). |

### 5.2 Auth and profile

| Method and path | Access | Description |
| --- | --- | --- |
| `GET /auth/setup-status` | Public | `{ "needsSetup": boolean }`. |
| `POST /auth/setup` | Public (first run only) | Body `{ username, displayName, password }`. Creates the first admin, signs in, returns `{ user }` (status `200`). `400` on invalid input, `403` if already set up. |
| `POST /auth/login` | Public | Body `{ username, password, device? }` (username is trimmed, lower-cased, spaces become `_`; `device` is optional, see 7.5). Returns `{ user }` and sets the cookie. `400` missing fields, `401` wrong credentials (message shows attempts left), `403` account disabled, `429` locked out (`Retry-After` header in seconds; the body may also carry `retryAfter`), `500` unexpected error. |
| `POST /auth/father-login` | Public | Alternate sign-in used by the web app's hidden "Father Mode" screen. Body `{ username, password, theme? }`. The credentials are fixed on the server and are not stored in the database or documented here. Success returns `{ user }` (an `AppUser` with `role: "admin"` and `isFather: true`) and sets the same `pace_it_session` cookie. `400` missing fields, `401` wrong credentials, `429` locked out after repeated failures (15 min, per IP, `Retry-After`). A Father session is kept in server memory (it ends when the server restarts), is not written to the security log or activity log, cannot change its password (`400`), and confirms destructive actions with the Father password. **Not needed by a normal mobile client; use `POST /auth/login`.** |
| `POST /auth/logout` | Public | Ends the current session. `{ ok: true }`. |
| `POST /auth/logout-all` | Any user | Ends every session of the caller. |
| `GET /auth/me` | Any user | `{ user }` (an `AppUser`). |
| `PUT /auth/preferences` | Any user | Body `{ theme }` where `theme` is `light`, `dark`, `cream-blue`, `midnight-blue`, `obsidian-amber` or `mulberry`. Any other value is saved as `light`. Returns `{ ok, user }`. |
| `PUT /auth/profile` | Any user | Body any of `{ username, displayName, phoneNumber, email, photoUrl }` (`theme` is **not** accepted here; use `PUT /auth/preferences`). Changing `username` also requires `currentPassword` (`403` if missing or wrong). `photoUrl` must be a `data:image/jpeg\|png\|webp;base64,...` URL up to 600,000 characters. Returns `{ ok, user }`. |
| `POST /auth/change-password` | Any user | Body `{ currentPassword, password }`. `400` if `currentPassword` is empty or the new password breaks the password rules, `403` if `currentPassword` is wrong. Other sessions are signed out. `{ ok: true }`. |
| `GET /auth/avatars` | Any user | Map of display name to photo URL. |

### 5.3 Master data (direction-specific lists)

All master-data reads require a signed-in session. Writes are Admin-only. The web entry form must use these endpoints to populate its pickers; do not hard-code the available channel, category, method, bank, branch, office/project, or payee choices.

| Method and path | Access | Description |
| --- | --- | --- |
| `GET /heads` | Any user | Returns all `LedgerHead` records, including inactive items. Filter by `active` in clients before offering a value. |
| `POST /heads` | Admin | Body `{ kind, name, description?, active? }`. Supported `kind`: `income`, `expense`, `bank`, `branch`, `category`, `payee`, `source`, `income_category`, `income_method`, `expense_method`. Creates/upserts by kind and name. |
| `PATCH /heads/:id` | Admin | Body `{ name?, description? }`. Renames/updates descriptive text. |
| `DELETE /heads/:id` | Admin | Deletes a master-list item. `{ ok: true }`; `400` if it cannot be deleted (for example, because it is still referenced). |
| `GET /departments` | Any user | Returns Office / Project records (`DepartmentRecord`). |
| `POST /departments` | Admin | Body `{ name, description?, active? }`. Creates or upserts a department. |
| `PATCH /departments/:id` | Admin | Body `{ name?, description?, active? }`. |
| `DELETE /departments/:id` | Admin | Deletes a department. `{ ok: true }`; `400` if it cannot be deleted. |
| `GET /fund-sources` | Any user | Returns `FundSource` records with aggregate income, spending, balance, and transaction count. |
| `POST /fund-sources` | Admin | Body `{ name }`. Creates a fund source (`201`). |
| `PATCH /fund-sources/:id` | Admin | Body `{ name?, active? }`. |

#### Master-list meaning in the current UI

| Admin workspace | API storage | Meaning / use |
| --- | --- | --- |
| Income → Income Channel | `kind: "income"` | How/where money entered, e.g. `Bank`, `Cash`. |
| Income → Income Category | `kind: "income_category"` | What the income represents, e.g. service revenue or installation charges. |
| Income → Income Method | `kind: "income_method"` | How it was received, e.g. bank transfer, cheque, ATM, cash. |
| Income → Received From suggestions | `kind: "source"` | Suggested senders. General Income also accepts a one-off typed sender; this list is suggestion data, not a restriction. |
| Expense → Office / Project | `/departments` | The office/project that owns the cost, e.g. EDC Project. |
| Expense → Expense Category | `kind: "category"` | Operational expense category, e.g. Electricity, Fuel, Equipment. |
| Expense → Expense Method | `kind: "expense_method"` | How the expense was paid. |
| Expense → Paid To / Vendor | `kind: "payee"` plus `/employees` | Configured vendor/payee suggestions come from `kind: "payee"`; employee choices come from `GET /employees`. Both may be selected by the Expense form. |
| Expense → Finance Cost Center | `kind: "expense"` | Finance cost-center list used by Finance areas; it is not the Office / Project list for general expenses. |
| Shared → Banks | `kind: "bank"` | Bank names used when Income Channel is a bank channel. |
| Shared → Branches | `kind: "branch"` | Bank branch names used when Income Channel is a bank channel. |

`department` is managed by `/departments`, not `/heads`. The `expense` head kind is kept separate for Finance cost-center/reporting usage; general Expense entries select their Office / Project from `/departments`.

#### Server-enforced picker rules

`POST /entries`, `POST /transactions`, and `PATCH /transactions/:id` validate configured values. Matching is case-insensitive and ignores surrounding spaces. Inactive records do not count as selectable values.

| Field | Required list / rule |
| --- | --- |
| Entry `channel` | Active heads with `kind: "income"`. |
| Entry `incomeCategory` | Active heads with `kind: "income_category"`. Required for general Income. |
| Entry `method` | Active heads with `kind: "income_method"` for Income; `kind: "expense_method"` for Expense. |
| Entry `bankName` / `bankBranch` | Active `bank` / `branch` heads. Required for a bank channel (`Bank`, `Bank - ...`, etc.). |
| Entry `personName` for Income | Required. May be typed as a one-off sender or selected from Received From suggestions. It is saved as the transaction counterparty. |
| Entry `department` | Active records from `GET /departments`; used as Office / Project. |
| Entry `category` | Active heads with `kind: "category"`; finance-only system categories are excluded from generic Expense entry. |
| Entry `personName` for Expense | A configured `payee` head or an employee name. |
| Direct transaction `head` | Income: active `income` heads. Expense: active `expense` heads or active departments. |
| Direct transaction `subCategory` | Income: `income_category`; Expense: `category`. |
| Direct transaction `paymentMethod` | Direction-specific `income_method` or `expense_method`. |
| Direct transaction `counterparty` | For Income, the actual sender can be a one-off typed name. For Expense, use a configured payee, employee, or rent-item name. |

`GET /transactions/facets` is for filtering existing transactions only. It is **not** the source for entry-form pickers; use `/heads`, `/departments`, and `/employees`.

### 5.4 Transactions

Voiding is a soft delete: voided entries leave all totals and lists and appear in the Voided Bin until restored.

| Method and path | Access | Description |
| --- | --- | --- |
| `GET /transactions` | Any user | Cursor-paginated list. See query parameters below. |
| `GET /transactions/summary` | Any user | Query `from`, `to` (both required, else `400`), `label?` (max 80, default `from – to`). Returns a `PeriodSummary`: income, expense, closing balance, totals by head, and the period's transactions. `openingBalancePaisa` is always `0`: no balance is carried between periods. |
| `GET /transactions/employee-stats` | Any user | Query `from?`, `to?`. Array of `EmployeeSpendStat` (salary, operational spend, loans, `spendLevel`). |
| `GET /transactions/facets` | Any user | `{ departments: string[], paymentMethods: string[] }` used in filters. |
| `GET /transactions/employee-activity` | Any user | Query `from`, `to` (required). Array of employee IDs with activity in the range. |
| `GET /transactions/export.csv` | Any user | See [Exports](#55-exports). |
| `GET /transactions/export.xlsx` | Any user | See [Exports](#55-exports). |
| `GET /transactions/:id` | Any user | One `LedgerTransaction`, including `editHistory`. `404` if missing. |
| `POST /transactions` | Editor | Create. Body below (pick-list rules in 5.3 apply). `201`, returns the transaction. `403` for a locked period. |
| `PATCH /transactions/:id` | Editor | Edit. Same body plus a mandatory `reason` (3 to 300 characters) for the audit log. An accountant changing the amount flags the entry for admin review. |
| `POST /transactions/:id/verify` | Admin | Body `{ status?: "verified"\|"flagged", note? }` (default `verified`). Returns the transaction. |
| `POST /transactions/:id/void` | Editor | Body `{ reason }` (at least 4 characters). `{ ok: true }`. Refused if voiding income would leave the ledger below zero. Linked salary, advance, loan, repayment and rent entries can only be voided by an admin. |
| `POST /transactions/:id/restore` | Admin | Restores a voided entry. `{ ok: true }`. Linked entries must be restored through their related record; restoring an expense that income no longer covers is refused. |

#### `POST /entries` — operational Income and Expense

This is the step-by-step New Entry endpoint. It creates **general operational Income or Expense only**. Salary, Salary Advance, Employee Loan, Loan Repayment, and Rent are finance-specific categories and are not valid generic Expense categories. The server rejects Finance-only Expense categories; those must use the dedicated Finance write operations when those server routes are available.

Common body fields:

| Field | Required | Notes |
| --- | --- | --- |
| `kind` | yes | `"income"` or `"expense"`. |
| `txDate` | yes | Real calendar date in `YYYY-MM-DD`. |
| `amount` or `amountPaisa` | yes | Greater than zero; maximum ৳100,000,000. `amountPaisa` is integer paisa. |
| `fundSourceId` | yes | ID of an active fund source from `GET /fund-sources`. Income is recorded into it and Expense is paid from it. There are no built-in fund sources: an Admin creates them (`POST /fund-sources`, or Admin → Channels & Offices → Fund Sources in the app). |
| `remarks` | no | Maximum 400 characters; stored as transaction purpose. |
| `receipt` | no | `{ data, name }`, base64 file data. The `/entries` body limit is 2 MB. |

Income-specific fields:

| Field | Required | Notes |
| --- | --- | --- |
| `incomeCategory` | yes for general Income | Must match an active `income_category` head. |
| `channel` | yes | Must match an active `income` head. |
| `bankName`, `bankBranch` | for a bank channel | Must match active `bank` and `branch` heads. The channel is treated as a bank channel when its name starts with `Bank`. |
| `personName` | yes for general Income | Actual sender/customer/organization. May be typed as a one-off name; saved as `counterparty`. |
| `method` | yes | Must match an active `income_method` head. |
| `categoryGroup`, `loanId`, `employeeId` | legacy/optional | `categoryGroup: "loan_repayment"` is retained for legacy linked-loan repayment clients. New generic Income should omit it or send `"general"`. |

Expense-specific fields:

| Field | Required | Notes |
| --- | --- | --- |
| `department` | yes | Active Office / Project from `/departments`. |
| `category` | yes | Active `category` head. Finance-only system categories (`Salary`, `Salary Advance`, `Loan`, `Rent`) are rejected by the server for generic Expense. |
| `method` | yes | Active `expense_method` head. |
| `employeeId` or `personName` | one required | Employee selection sends `employeeId`; general operational payee/vendor must match an active `payee` head. |

The validator defaults `monthKey` to the month of `txDate`; older payloads may send `monthKey` as `YYYY-MM`. `rentItemId` is not used for the generic operational Expense flow. The four reserved category labels are exactly `Salary`, `Salary Advance`, `Loan`, and `Rent`; these are excluded from the generic operational picker and refused by the generic `/entries` Expense path. The Expense UI should use configured operational categories such as Electricity, Fuel, Equipment, or other categories maintained by Admin.

**Income example**

```json
{
  "kind": "income",
  "txDate": "2026-12-12",
  "amount": "50000.00",
  "incomeCategory": "Service Revenue",
  "channel": "Bank",
  "bankName": "BRAC Bank",
  "bankBranch": "Zindabazar",
  "personName": "ABC Customer Ltd",
  "method": "Bank Transfer",
  "remarks": "Invoice INV-2026-015"
}
```

**Expense example**

```json
{
  "kind": "expense",
  "txDate": "2026-12-12",
  "amount": "12500.00",
  "department": "EDC Project",
  "category": "Electricity",
  "personName": "BPDB",
  "method": "Bank Transfer",
  "remarks": "Monthly electricity bill"
}
```

For general Income, the sender (`personName`) is stored as `counterparty`; the bank is not used as the sender. Bank and branch details are recorded in `notes` as `Bank: <bankName> | Branch: <bankBranch>`. The entry is recorded against the `fundSourceId` you send (it must exist and be active, otherwise `400`). `POST /entries` does not accept a `referenceNo`; use `POST /transactions` when that field must be controlled directly.

`201` returns the created `LedgerTransaction`. Locked-period writes return `403`; validation or insufficient balance returns `400`.

**Receipt size:** `POST /entries` has the default 2 MB JSON limit. Since base64 expands a file, keep an attached receipt to roughly 1.4 MB or less (preferably around 1 MB).

#### Direct transaction create/edit

Use `POST /transactions` when the client must control the fund source, reference number, counterparty phone, purpose, notes, and other ledger fields. `PATCH /transactions/:id` uses the same transaction fields and also requires `reason` (3–300 characters) for the audit log.

| Field | Required | Notes |
| --- | --- | --- |
| `kind` | yes | `income` or `expense`. |
| `txDate` | yes | `YYYY-MM-DD`. |
| `amountPaisa` or `amount` | yes | Greater than zero; maximum 10,000,000,000 paisa. |
| `department` | Expense | Required for Expense; active department. Income has no department. |
| `head` | Income: yes; Expense: optional | Income channel. Expense head defaults to the supplied `department` when omitted. |
| `subCategory` | yes | Direction-specific category (Income category or Expense category). |
| `paymentMethod` | yes | Direction-specific configured method. |
| `counterparty` | yes | Actual sender for Income; payee/vendor for Expense. Income permits a one-off typed sender. |
| `fundSourceId` | yes | Existing fund-source ID. |
| `purpose` | no | Maximum 400 characters. |
| `referenceNo` | no | Maximum 80 characters. |
| `counterpartyPhone` | no | Maximum 40 characters. |
| `notes` | no | Maximum 1,000 characters. For bank Income, use `Bank: <name> | Branch: <branch>` so the server can validate bank metadata. |
| `employeeId`, `employeeName`, `fundedByTxId` | no | Optional employee/linkage metadata. |
| `categoryGroup` | no | Defaults to `general`; allowed values are `general`, `salary`, `salary_advance`, `loan_issue`, `loan_repayment`, `rent`. Use special groups only for linked Finance workflows supported by the deployed backend. |
| `reason` | PATCH only | Required for normal edits; 3–300 characters. |
| `receipt` | no | `{ data, name }`. |

`PATCH /transactions/:id` preserves the existing value when a field is unchanged and still validates modified master-list fields. Accountant amount changes are flagged for Admin review.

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


### 5.5 Exports

Both exports are streamed from a read-only snapshot. They accept the same filters as `GET /transactions` (`from`, `to`, `kind`, `head`, `department`, `paymentMethod`, `employeeId`, `fundSourceId`, `auditFilter`, `search`, `sort`) plus `label` (max 80, used in the file name).

| Method and path | Access | Description |
| --- | --- | --- |
| `GET /transactions/export.csv` | Any user | Invalid filters give `400` JSON. UTF-8 CSV, `Content-Disposition: attachment; filename="Pace-IT-<label>.csv"`. Text cells are escaped against spreadsheet formula injection. |
| `GET /transactions/export.xlsx` | Any user | XLSX with one `Transactions` sheet. With `report=statement` and required `from` and `to`, it instead returns the statement workbook (summary plus itemized ledger, sorted oldest to newest, and the sign-off when the range is exactly one locked month). |

### 5.6 Receipts

| Method and path | Access | Description |
| --- | --- | --- |
| `GET /receipts/:sha` | Any user | Returns the file bytes (`application/pdf`, `image/png`, `image/webp` or `image/jpeg`, detected from the content) with a sandboxing `Content-Security-Policy` and `Cache-Control: private, max-age=86400`. `404` if unknown. |

Receipts are uploaded inline as `receipt: { data, name }` on supported transaction/entry writes. The server checks the real file signature (JPG, PNG, WebP or PDF, under 10 MB), stores it once by SHA-256, and returns the hash as `receiptSha` on the record. The same file uploaded twice is stored once. For `/entries`, the smaller 2 MB JSON request limit is the practical constraint.

### 5.7 Employees

| Method and path | Access | Description |
| --- | --- | --- |
| `GET /employees` | Any user | List of `Employee` (includes the personal and bank fields listed in section 6, so treat the response as sensitive). |
| `GET /employees/:id` | Any user | One `Employee`. `404` `Employee not found.` if the id is unknown. |
| `POST /employees` | Admin | Body `{ name, role, department?, branch?, phone?, email?, joinedDate?, notes?, code?, monthlySalaryPaisa\|monthlySalary?, photoUrl? }`. `name` at least 2 characters and `role` are required. A code like `EMP-004` is generated if `code` is empty. Further optional fields: `loanLimitPaisa\|loanLimit`, `nidNumber`, `passportNumber`, `tinNumber` (max 40 each), `dateOfBirth` (`YYYY-MM-DD`), `bloodGroup` (16), `fatherName`, `motherName` (100), `presentAddress`, `permanentAddress` (250), `emergencyContactName` (100), `emergencyContactPhone` (40), `emergencyContactRelation` (60), `bankName` (100), `bankAccountNo` (60), `bkashNagadNo` (40). `201`. |
| `PATCH /employees/:id` | Admin | Partial update route. **Current source caveat:** the checked-out validator still normalizes omitted `phone`, `email`, and several optional profile fields to empty strings, so partial requests can erase existing values. Merge the employee PATCH fix described in section 9 before relying on omission-preserving updates. The intended fixed contract is: omitted fields stay unchanged; explicitly supplied empty strings clear optional text fields. |
| `GET /employees/:id/documents` | Any user | The employee's document vault: array of `EmployeeDocument`, newest first. `404` if the employee does not exist. |
| `POST /employees/:id/documents` | Admin | Stores a document in the vault. Body `{ category, title, fileData, fileName?, notes? }`. `category` is one of `photo`, `nid_front`, `nid_back`, `passport`, `cv`, `contract`, `certificate`, `other`. `title` is required (max 120). `fileData` is the file as base64 (a `data:...;base64,` prefix is allowed); the same checks as receipts apply (real JPG, PNG, WebP or PDF signature, under 10 MB, stored once by SHA-256). `fileName` max 120, `notes` max 300. `201` returns the `EmployeeDocument`. `400` invalid input, `404` unknown employee. |
| `DELETE /employees/:id/documents/:docId` | Admin | Removes the document record from the vault. `{ ok: true }`. `404` if the employee or document is unknown. |
| `GET /employees/:id/documents/:docId/file` | Any user | Returns the file bytes (`application/pdf`, `image/png`, `image/webp` or `image/jpeg`, detected from content) with `Content-Disposition: inline`, a sandboxing `Content-Security-Policy` and `Cache-Control: private, max-age=86400`. `404` `Document file not found.` |

### 5.8 Salary and advances

The API router currently exposes read endpoints only for these records. `POST /entries` is for general operational Income/Expense and rejects Finance-only Expense categories. Do not document or call an unregistered write endpoint as if it were supported.

| Method and path | Access | Description |
| --- | --- | --- |
| `GET /salaries` | Any user | List of `SalaryPayment`. Optional query `monthKey` (`YYYY-MM`). |
| `GET /salaries/:id/slip` | Any user | The payment slip (`PaymentSlip`) for one salary payment. If no slip exists yet it is generated on this first call (even for a read-only role). `404` if the salary payment is not found. |
| `GET /advances` | Any user | List of `EmployeeAdvance`. |

### 5.9 Loans

The API router currently exposes a read endpoint for loans; loan issue/repayment mutations are not registered in this server snapshot.

| Method and path | Access | Description |
| --- | --- | --- |
| `GET /loans` | Any user | List of `EmployeeLoan`, each with its `repayments`. |

### 5.10 Rent

Rent-item administration is implemented. Rent-payment listing is implemented, but rent-payment create/delete routes are not registered in this server snapshot.

| Method and path | Access | Description |
| --- | --- | --- |
| `GET /rent-items` | Any user | List of `RentItem` (rent obligations). |
| `POST /rent-items` | Admin | Body `{ name, department, category?: "regular"\|"urgent", monthlyAmountPaisa\|monthlyAmount?, urgentAmountPaisa\|urgentAmount?, notes?, sl? }`. At least one amount above 0. `201`. |
| `PATCH /rent-items/:id` | Admin | Same fields, all optional, plus `active`. |
| `DELETE /rent-items/:id` | Admin | `{ ok: true }`. |
| `GET /rent-payments` | Any user | List of `RentPayment`. Optional query `monthKey`. |

### 5.11 Period locks, audit and activity

| Method and path | Access | Description |
| --- | --- | --- |
| `GET /locks` | Any user | List of `PeriodLock` (a signed-off month with its opening, income, expense and closing figures). |
| `POST /locks` | Admin | Body `{ periodKey: "YYYY-MM", note? }`. Locks the month; returns the `PeriodLock` (status `200`). `400` if the month is already locked or `periodKey` is malformed. Writes dated in a locked month are refused until unlocked. |
| `POST /locks/:periodKey/unlock` | Admin, *password* | Body `{ password, reason }` (`reason` 4 to 300 characters). `{ ok: true }`. |
| `GET /audit` | Admin | Latest 400 `AuditChainEntry` records (the hash-chained audit log). |
| `GET /audit/verify` | Admin | Recomputes the chain. Returns `ChainVerificationResult`: `ok`, `totalEntries`, `checkedAt`, `brokenLinks[]`, `stateMismatches[]`. |
| `GET /activity` | Admin | Latest 120 `ActivityEvent` items. |

### 5.12 Administration

All Admin only.

| Method and path | Description |
| --- | --- |
| `GET /admin/users` | List of `AdminUserSummary` (includes `disabled`, `txCount`). |
| `POST /admin/users` | Body `{ username, displayName?, password, role? }`. Username rules in section 4; `role` must be one of the seven roles (default `user`, otherwise `400` `Unknown role.`). `201`, returns an `AdminUserSummary`. |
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

`id`, `username`, `displayName`, `role` (one of the seven roles), `theme?` (`light`, `dark`, `cream-blue`, `midnight-blue`, `obsidian-amber` or `mulberry`), `phoneNumber?`, `email?`, `photoUrl?`, `disabled?`, `createdAt?`, `isFather?` (only on a Father Mode session; a normal client never sees it).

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

`id`, `code`, `name`, `role`, `department`, `branch`, `phone`, `email?`, `photoUrl?`, `monthlySalaryPaisa`, `loanLimitPaisa`, `joinedDate`, `active`, `notes?`, `createdAt`, `updatedAt`, plus the optional personal and bank fields `nidNumber?`, `passportNumber?`, `tinNumber?`, `dateOfBirth?`, `bloodGroup?`, `fatherName?`, `motherName?`, `presentAddress?`, `permanentAddress?`, `emergencyContactName?`, `emergencyContactPhone?`, `emergencyContactRelation?`, `bankName?`, `bankAccountNo?`, `bkashNagadNo?`, and `documentCount?` (number of vault documents).

### EmployeeDocument

`id`, `employeeId`, `category` (`photo` \| `nid_front` \| `nid_back` \| `passport` \| `cv` \| `contract` \| `certificate` \| `other`), `title`, `fileSha`, `fileName`, `mimeType`, `size` (bytes), `notes`, `uploadedById`, `uploadedByName`, `createdAt`. Download the file with `GET /employees/:id/documents/:docId/file`.

### SalaryPayment

`id`, `employeeId`, `employeeName`, `monthKey`, `paidDate`, `baseSalaryPaisa`, `bonusPaisa`, `loanDeductionPaisa`, `advanceDeductionPaisa`, `otherDeductionPaisa`, `netPaidPaisa`, `paymentMethod`, `referenceNo`, `department`, `head`, `fundSourceId`, `notes?`, receipt fields, `linkedTxId?`, `linkedVoucherNo?`, `paidById`, `paidByName`, `createdAt`, `slipNo?` (set once a payment slip exists).

### EmployeeAdvance

`id`, `advanceNo`, `employeeId`, `employeeName`, `monthKey`, `issuedDate`, `principalPaisa`, `remainingPaisa`, `department`, `purpose`, `fundSourceId`, `fundSourceName`, `linkedTxId`, `linkedVoucherNo`, `status` (`active`/`settled`), `createdAt`, `repayments[]` (`{ id, advanceId, salaryPaymentId, paidDate, amountPaisa, createdAt }`).

### EmployeeLoan and LoanRepayment

`EmployeeLoan`: `id`, `loanNo`, `employeeId`, `employeeName`, `issuedDate`, `principalPaisa`, `remainingPaisa`, `monthlyInstallmentPaisa`, `paymentMethod`, `referenceNo?`, `department`, `head`, `fundSourceId`, `purpose`, `status` (`active`/`settled`), receipt fields, `linkedTxId?`, `linkedVoucherNo?`, `issuedById`, `issuedByName`, `createdAt`, `settledAt?`, `repayments: LoanRepayment[]`.

`LoanRepayment`: `id`, `loanId`, `paidDate`, `amountPaisa`, `source` (`cash` \| `salary_deduction` \| `historical`), `fundSourceId?`, `fundSourceName?`, `department?`, `paymentMethod`, `referenceNo?`, `note?`, `salaryPaymentId?`, receipt fields, `linkedTxId?`, `linkedVoucherNo?`, `recordedById`, `recordedByName`, `createdAt`.

### RentItem and RentPayment

`RentItem`: `id`, `sl`, `name`, `category` (`regular`/`urgent`), `monthlyAmountPaisa`, `urgentAmountPaisa`, `department`, `notes?`, `active`, `sortOrder`, `createdAt`, `updatedAt`.

`RentPayment`: `id`, `rentItemId`, `rentItemName`, `monthKey`, `paidDate`, `amountPaisa`, `department`, `fundSourceId`, `fundSourceName?`, `paymentMethod`, `referenceNo?`, `notes?`, receipt fields, `linkedTxId?`, `linkedVoucherNo?`, `paidById`, `paidByName`, `createdAt`.

### PaymentSlip

`id`, `salaryPaymentId`, `slipNo`, `employeeId`, `monthKey`, `status` (`issued`/`void`), `revision`, `contentSha`, `issuedByName`, `createdAt`, `updatedAt`, `voidedAt`, `voidReason`, and `data` (`PaymentSlipData`):

| Field | Type |
| --- | --- |
| `employee` | `{ id, code, name, role, department, branch, phone, joinedDate }` |
| `monthKey`, `paidDate` | string (`YYYY-MM`, `YYYY-MM-DD`) |
| `paymentMethod`, `referenceNo`, `voucherNo`, `head`, `department`, `fundSourceName`, `notes`, `paidByName` | string |
| `baseSalaryPaisa`, `bonusPaisa`, `loanDeductionPaisa`, `advanceDeductionPaisa`, `otherDeductionPaisa`, `netPaidPaisa` | number (paisa) |
| `installmentNo` | number: 1 for the first payment of the month, 2 for the second, ... |
| `monthPaidToDatePaisa`, `balanceAfterPaisa` | number (paisa) |

### EmployeeSpendStat

`employee` (an `Employee`), `salaryPaisa`, `operationalTakenPaisa`, `loanIssuedPaisa`, `activeLoanPaisa`, `totalTakenPaisa`, `txCount`, `avgOperationalPaisa`, `spendLevel` (`high` \| `normal` \| `low`).

### Master data

`LedgerHead`: `id`, `kind` (`income`, `expense`, `bank`, `branch`, `category`, `payee`, `source`, `income_category`, `income_method`, or `expense_method`), `name`, `description?`, `active`, `sortOrder`.
`DepartmentRecord`: `id`, `name`, `description?`, `active`, `sortOrder`.
`FundSource`: `id`, `name`, `active`, `incomePaisa`, `spentPaisa`, `balancePaisa`, `transactionCount`, `createdAt`, `updatedAt`.

### PeriodSummary

`from`, `to`, `label`, `openingBalancePaisa` (always `0`), `periodIncomePaisa`, `totalAvailablePaisa`, `periodExpensePaisa`, `closingBalancePaisa`, `incomeByHead[]` and `expenseByHead[]` (`{ head, totalPaisa, count, editedCount }`), `periodTransactions[]`, plus `periodTransactionCount`, `periodExpenseCount`, `incomeCount`, `expenseCount` from the API.

### PeriodLock

`id`, `periodKey`, `label`, `openingPaisa`, `incomePaisa`, `expensePaisa`, `closingPaisa`, `lockedAt`, `lockedById`, `lockedByName`, `note?`.

### AuditChainEntry

`seq`, `at`, `actorId`, `actorName`, `actorRole`, `eventType`, `entryId`, `voucherNo`, `reason`, `diff[]` (`{ field, from, to }`), `amountDeltaPaisa`, `prevHash`, `entryHash`. Each entry's hash covers the previous one (the first links to `GENESIS_PACE_IT_LEDGER`), so edits to history are detectable by `GET /audit/verify`.

### ActivityEvent, SecurityEvent, AdminUserSummary

`ActivityEvent`: `id`, `at`, `by`, `action`, `voucherNo?`, `head?`, `amountPaisa?`, `detail?`.
`SecurityEvent`: `id`, `at`, `type`, `username`, `ip`, `detail`, `meta?` (`browser`, `os`, `device`, `ua`, `deviceId`, `screen`, `tz`, `lang`, `host`, `mac`, `newDevice`).
`AdminUserSummary`: `AppUser` fields plus `disabled: boolean`, `createdAt`, `txCount?`.

---

## 7. Android app guide

The API is plain JSON over HTTPS with a session cookie, so a native Android client needs no special SDK. The web-account theme endpoint (`PUT /auth/preferences`) controls the server-stored website preference; the Android wrapper’s local appearance preference is device-local and should not be synchronized through this API. The examples use Kotlin, OkHttp and Retrofit (any HTTP stack works).

### 7.1 Connecting

- Use the server's public **HTTPS** address as the base URL, for example `https://ledger.example.com/api/`. For local testing over plain HTTP, allow cleartext only for that host in `res/xml/network_security_config.xml`; the emulator reaches the host machine at `http://10.0.2.2:3000/api/`.
- Over HTTPS the server sets the cookie as `Secure; SameSite=None; Partitioned`; OkHttp handles these attributes and ignores the ones it does not know. Over plain HTTP the cookie is `SameSite=Lax`.
- The server must know it sits behind HTTPS (reverse proxy header `X-Forwarded-Proto: https`, or `PACE_HTTPS=1`) or it will issue a non-`Secure` cookie. See `DEPLOY.md`.

### 7.2 Session cookie

Sign in once and keep the `pace_it_session` cookie; it is valid for 30 days, but a session that makes **no request for 12 hours** is ended (`401`), so a user who opens the app the next morning may have to sign in again. Every request, including the `GET /auth/me` check on app start, counts as activity. Use a persistent `CookieJar` so the user stays signed in after the app restarts. Store it in `EncryptedSharedPreferences` or DataStore, not in plain preferences.

```kotlin
class PersistentCookieJar(private val store: SecureStore) : CookieJar {
    private val cache = mutableMapOf<String, List<Cookie>>()
    override fun saveFromResponse(url: HttpUrl, cookies: List<Cookie>) {
        cache[url.host] = cookies
        store.put("cookies:" + url.host, cookies.joinToString("\n") { it.toString() })
    }
    override fun loadForRequest(url: HttpUrl): List<Cookie> {
        val cookies = cache[url.host] ?: store.get("cookies:" + url.host).orEmpty().lines()
            .filter { it.isNotBlank() }.mapNotNull { Cookie.parse(url, it) }
        return cookies.filter { it.expiresAt > System.currentTimeMillis() }
    }
}

val client = OkHttpClient.Builder()
    .cookieJar(PersistentCookieJar(secureStore))
    .addInterceptor { chain ->
        chain.proceed(chain.request().newBuilder()
            .header("X-Device-Id", deviceId)      // optional, see 7.5
            .build())
    }
    .build()
```

Do **not** add an `Origin` or `Sec-Fetch-Site` header. Native HTTP clients send none, so the cross-site protection in section 2 never blocks them.

### 7.3 Typical flow

1. `GET /auth/setup-status` is only needed on a brand-new server. Normally go straight to the login screen.
2. `POST /auth/login` with `{ "username", "password" }`. Save the returned `user` (role decides which buttons to show) and keep the cookie.
3. On app start call `GET /auth/me`. `200` means the stored session is still good; `401` means show the login screen.
4. Load pick lists from `GET /heads`, `/departments`, `/employees`, and (where required) `/fund-sources`, `/rent-items`, and `/loans`. The Income and Expense wizard is direction-specific; follow the list matrix in 5.3. `/transactions/facets` is for filters only.
5. List data with `GET /transactions` (cursor paging, 7.6). Create general operational entries with `POST /entries`, or use `POST /transactions` when the client needs to set the fund source/reference metadata directly. Finance write API gaps are listed in section 9.
6. Open `GET /events` as a server-sent-events stream and re-fetch the named area whenever an event arrives (7.7).
7. Sign out with `POST /auth/logout` and clear the cookie jar.

### 7.4 Roles

`GET /auth/me` returns `user.role`. `admin` and `accountant` can write; `admin` can also use every endpoint marked Admin. Every other role is read-only, so hide write buttons for them. The server enforces this regardless (`403`).

### 7.5 Optional headers and login fields

- `X-Device-Id`: a stable per-install ID (8 to 64 letters, digits or `-`, for example a random UUID saved on first launch). The security log uses it to flag a login from a new device.
- `POST /auth/login` also accepts a `device` object with `screen`, `tz` (IANA time zone) and `lang`, which are shown in the security log. Everything else about the device is read from `User-Agent`, so set a recognizable one such as `PaceIT-Android/1.0`.

### 7.6 Paging, money and dates

- `GET /transactions` returns `{ items, nextCursor, hasMore, ... }`. To load more, repeat the call with the **same filters and sort** and `cursor=<nextCursor>` until `hasMore` is `false`. Page size is 1 to 100.
- Money is always an integer in **paisa**. Use `Long` in Kotlin and divide by 100 only for display. Send `amountPaisa` (preferred) or a decimal string in `amount`.
- Dates are `YYYY-MM-DD` and months `YYYY-MM`. The server works in Bangladesh time (Asia/Dhaka); use that zone when you build "today".
- Timestamps such as `createdAt` are ISO 8601 in UTC.

### 7.7 Live updates (server-sent events)

```kotlin
val request = Request.Builder().url(baseUrl + "events").header("Accept", "text/event-stream").build()
val source = EventSources.createFactory(client).newEventSource(request, object : EventSourceListener() {
    override fun onEvent(es: EventSource, id: String?, type: String?, data: String) {
        val area = JSONObject(data).getString("type")   // transactions, employees, salaries, loans, ...
        refresh(area)
    }
    override fun onFailure(es: EventSource, t: Throwable?, response: Response?) {
        if (response?.code == 401) signOut() else reconnectWithBackoff()
    }
})
```

Use `com.squareup.okhttp3:okhttp-sse` and an OkHttpClient with `readTimeout(0)` for this one stream (the server sends a `: ping` comment every 25 seconds). Each user may hold 6 streams at once (`429` beyond that), so close the stream when the app goes to the background and reopen it on resume. Events only say that an area changed; fetch the data again.

### 7.8 Files: receipts, vault documents, exports

- **Upload** receipts and employee documents as base64 inside the JSON body (`receipt: { data, name }`, or `fileData` for the vault). Maximum 10 MB per file; compress camera photos before encoding. Only JPG, PNG, WebP and PDF are accepted (receipts and vault alike), checked by file signature, not by name. `POST /entries` accepts a request body of only 2 MB, so keep receipts sent with it to about 1 MB.
- **Download** with the same cookie-carrying client: `GET /receipts/:sha`, `GET /employees/:id/documents/:docId/file`, `GET /transactions/export.csv`, `GET /transactions/export.xlsx`, `GET /admin/backup/sqlite`. If you use Coil or Glide for images, give them the same `OkHttpClient`; the file URLs are not public and need the cookie. Do not hand them to the system `DownloadManager`, which does not send your cookie.

### 7.9 Error handling

Every error body is `{ "error": "message" }`; show the message to the user. React to status codes as follows.

| Status | What the app should do |
| --- | --- |
| `401` | Session ended or expired. Clear the cookie jar and show the login screen. |
| `403` | Not allowed (read-only role, wrong admin password, locked period). Show the message. |
| `429` | Too many attempts. Read `Retry-After` (seconds) and disable the button until then. |
| `503` | `maintenance: true` in the body. A restore or wipe is running; retry after `Retry-After` seconds. Reads still work. |
| `400` | Validation failed or the balance rule refused the change. Show the message. |

### 7.10 Retrofit sketch

```kotlin
interface LedgerApi {
    @POST("auth/login") suspend fun login(@Body body: LoginRequest): UserEnvelope
    @GET("auth/me") suspend fun me(): UserEnvelope
    @POST("auth/logout") suspend fun logout(): Ok

    @GET("transactions") suspend fun transactions(
        @Query("from") from: String? = null, @Query("to") to: String? = null,
        @Query("kind") kind: String? = null, @Query("search") search: String? = null,
        @Query("sort") sort: String? = null, @Query("limit") limit: Int = 50,
        @Query("cursor") cursor: String? = null,
    ): TransactionPage

    @GET("transactions/{id}") suspend fun transaction(@Path("id") id: String): LedgerTransaction
    @GET("heads") suspend fun heads(): List<LedgerHead>
    @GET("departments") suspend fun departments(): List<DepartmentRecord>
    @GET("fund-sources") suspend fun fundSources(): List<FundSource>
    @GET("transactions/summary") suspend fun summary(@Query("from") from: String, @Query("to") to: String): PeriodSummary
    @POST("entries") suspend fun createEntry(@Body body: EntryRequest): LedgerTransaction
    @PATCH("transactions/{id}") suspend fun editTransaction(@Path("id") id: String, @Body body: TransactionEdit): LedgerTransaction
    @POST("transactions/{id}/void") suspend fun voidTransaction(@Path("id") id: String, @Body body: ReasonRequest): Ok

    @GET("employees") suspend fun employees(): List<Employee>
    @GET("employees/{id}/documents") suspend fun employeeDocuments(@Path("id") id: String): List<EmployeeDocument>
    @GET("salaries") suspend fun salaries(@Query("monthKey") monthKey: String? = null): List<SalaryPayment>
    @GET("loans") suspend fun loans(): List<EmployeeLoan>
    @GET("rent-payments") suspend fun rentPayments(): List<RentPayment>
}

data class LoginRequest(val username: String, val password: String)
data class UserEnvelope(val user: AppUser)
data class Ok(val ok: Boolean)
data class ReasonRequest(val reason: String)
data class Receipt(val data: String, val name: String)   // data = base64 of the file
data class EntryRequest(
    val kind: String, val txDate: String, val amountPaisa: Long, val remarks: String? = null,
    // Income: incomeCategory, channel, bankName/bankBranch when channel is Bank, personName = actual sender.
    val incomeCategory: String? = null, val channel: String? = null,
    val bankName: String? = null, val bankBranch: String? = null, val method: String? = null,
    // Expense: department = Office/Project, category = operational Expense category.
    val department: String? = null, val category: String? = null,
    val employeeId: String? = null, val personName: String? = null,
    // Legacy linked Finance fields; generic operational entries should not set a special categoryGroup.
    val categoryGroup: String? = null, val loanId: String? = null, val rentItemId: String? = null,
    val monthKey: String? = null, val receipt: Receipt? = null,
)
data class TransactionEdit(
    val kind: String, val txDate: String, val amountPaisa: Long, val department: String? = null, val head: String,
    val subCategory: String, val paymentMethod: String, val counterparty: String, val fundSourceId: String,
    val reason: String,   // required on edit, 3 to 300 characters
    val referenceNo: String? = null, val purpose: String? = null, val notes: String? = null, val receipt: Receipt? = null,
)
data class TransactionPage(
    val items: List<LedgerTransaction>, val nextCursor: String?, val hasMore: Boolean, val limit: Int,
    val totalCount: Long, val incomePaisa: Long, val expensePaisa: Long, val netPaisa: Long,
)
```

The data classes follow the shapes in section 6; mark every field marked `?` there as nullable with a default so older servers do not break parsing. Configure your JSON library (Moshi, kotlinx.serialization) to ignore unknown keys, so adding a field on the server never crashes the app.

### 7.11 Screens and the endpoints behind them

| Screen | Endpoints |
| --- | --- |
| Login | `POST /auth/login`, `GET /auth/me`, `POST /auth/logout` |
| Dashboard | `GET /transactions/summary`, `GET /fund-sources`, `GET /locks` |
| Daily ledger | `GET /transactions`, `GET /transactions/facets`, `GET /transactions/:id`, `GET /receipts/:sha`, export endpoints |
| New entry | `POST /entries`, `GET /heads` (all kinds), `/departments`, `/employees`, `/rent-items`, `/loans` (the pick-lists in 5.3 are enforced); `GET /fund-sources` (the entry form must let the user pick an active fund source) |
| Edit, void, verify | `PATCH /transactions/:id`, `POST /transactions/:id/void`, `/verify`, `/restore` |
| Employees | `GET /employees`, `/employees/:id`, `/employees/:id/documents`, `POST`/`PATCH /employees`, `GET /transactions/employee-stats`, `/transactions/employee-activity` |
| Salary | `GET /salaries`, `/salaries/:id/slip`, `/advances` (read APIs only in current router) |
| Loans | `GET /loans` (read API only in current router) |
| Rent | `GET /rent-items`, `/rent-payments`, admin `POST`/`PATCH`/`DELETE /rent-items`; rent-payment writes are not currently registered |
| Audit | `GET /audit`, `/audit/verify`, `/activity`, `/locks`, `POST /locks` |
| Profile | `GET /auth/me`, `PUT /auth/profile`, `PUT /auth/preferences`, `POST /auth/change-password`, `POST /auth/logout-all` |
| Admin | `/admin/users*`, `/admin/bin`, `/admin/security-events`, backup, import, restore, wipe |

---

## 8. Complete endpoint index

Every route in `server/api.ts`, in source order, generated from the router. Paths are relative to `/api`. Anything not listed here returns `404 { "error": "Not found." }`.

| # | Method | Path (under `/api`) | Access | Section |
| --- | --- | --- | --- | --- |
| 1 | `GET` | `/events` | Any user | [5.1](#51-system-and-live-updates) |
| 2 | `GET` | `/status` | Any user | [5.1](#51-system-and-live-updates) |
| 3 | `GET` | `/auth/setup-status` | Public | [5.2](#52-auth-and-profile) |
| 4 | `POST` | `/auth/setup` | Public | [5.2](#52-auth-and-profile) |
| 5 | `POST` | `/auth/login` | Public | [5.2](#52-auth-and-profile) |
| 6 | `POST` | `/auth/father-login` | Public | [5.2](#52-auth-and-profile) |
| 7 | `GET` | `/auth/me` | Any user | [5.2](#52-auth-and-profile) |
| 8 | `PUT` | `/auth/preferences` | Any user | [5.2](#52-auth-and-profile) |
| 9 | `PUT` | `/auth/profile` | Any user | [5.2](#52-auth-and-profile) |
| 10 | `POST` | `/auth/logout` | Public | [5.2](#52-auth-and-profile) |
| 11 | `POST` | `/auth/logout-all` | Any user | [5.2](#52-auth-and-profile) |
| 12 | `POST` | `/auth/change-password` | Any user | [5.2](#52-auth-and-profile) |
| 13 | `GET` | `/auth/avatars` | Any user | [5.2](#52-auth-and-profile) |
| 14 | `GET` | `/heads` | Any user | [5.3](#53-master-data-direction-specific-lists) |
| 15 | `POST` | `/heads` | Admin | [5.3](#53-master-data-direction-specific-lists) |
| 16 | `PATCH` | `/heads/:id` | Admin | [5.3](#53-master-data-direction-specific-lists) |
| 17 | `DELETE` | `/heads/:id` | Admin | [5.3](#53-master-data-direction-specific-lists) |
| 18 | `GET` | `/departments` | Any user | [5.3](#53-master-data-direction-specific-lists) |
| 19 | `POST` | `/departments` | Admin | [5.3](#53-master-data-direction-specific-lists) |
| 20 | `PATCH` | `/departments/:id` | Admin | [5.3](#53-master-data-direction-specific-lists) |
| 21 | `DELETE` | `/departments/:id` | Admin | [5.3](#53-master-data-direction-specific-lists) |
| 22 | `GET` | `/fund-sources` | Any user | [5.3](#53-master-data-direction-specific-lists) |
| 23 | `POST` | `/fund-sources` | Admin | [5.3](#53-master-data-direction-specific-lists) |
| 24 | `PATCH` | `/fund-sources/:id` | Admin | [5.3](#53-master-data-direction-specific-lists) |
| 25 | `GET` | `/transactions` | Any user | [5.4](#54-transactions) |
| 26 | `GET` | `/transactions/summary` | Any user | [5.4](#54-transactions) |
| 27 | `GET` | `/transactions/employee-stats` | Any user | [5.4](#54-transactions) |
| 28 | `GET` | `/transactions/facets` | Any user | [5.4](#54-transactions) |
| 29 | `GET` | `/transactions/employee-activity` | Any user | [5.4](#54-transactions) |
| 30 | `GET` | `/transactions/export.csv` | Any user | [5.5](#55-exports) |
| 31 | `GET` | `/transactions/export.xlsx` | Any user | [5.5](#55-exports) |
| 32 | `GET` | `/transactions/:id` | Any user | [5.4](#54-transactions) |
| 33 | `POST` | `/transactions` | Editor | [5.4](#54-transactions) |
| 34 | `POST` | `/entries` | Editor | [5.4](#54-transactions) |
| 35 | `PATCH` | `/transactions/:id` | Editor | [5.4](#54-transactions) |
| 36 | `POST` | `/transactions/:id/verify` | Admin | [5.4](#54-transactions) |
| 37 | `POST` | `/transactions/:id/void` | Editor | [5.4](#54-transactions) |
| 38 | `POST` | `/transactions/:id/restore` | Admin | [5.4](#54-transactions) |
| 39 | `GET` | `/receipts/:sha` | Any user | [5.6](#56-receipts) |
| 40 | `GET` | `/employees` | Any user | [5.7](#57-employees) |
| 41 | `GET` | `/employees/:id` | Any user | [5.7](#57-employees) |
| 42 | `POST` | `/employees` | Admin | [5.7](#57-employees) |
| 43 | `PATCH` | `/employees/:id` | Admin | [5.7](#57-employees) |
| 44 | `GET` | `/employees/:id/documents` | Any user | [5.7](#57-employees) |
| 45 | `POST` | `/employees/:id/documents` | Admin | [5.7](#57-employees) |
| 46 | `DELETE` | `/employees/:id/documents/:docId` | Admin | [5.7](#57-employees) |
| 47 | `GET` | `/employees/:id/documents/:docId/file` | Any user | [5.7](#57-employees) |
| 48 | `GET` | `/advances` | Any user | [5.8](#58-salary-and-advances) |
| 49 | `GET` | `/salaries` | Any user | [5.8](#58-salary-and-advances) |
| 50 | `GET` | `/salaries/:id/slip` | Any user | [5.8](#58-salary-and-advances) |
| 51 | `GET` | `/loans` | Any user | [5.9](#59-loans) |
| 52 | `GET` | `/rent-items` | Any user | [5.10](#510-rent) |
| 53 | `POST` | `/rent-items` | Admin | [5.10](#510-rent) |
| 54 | `PATCH` | `/rent-items/:id` | Admin | [5.10](#510-rent) |
| 55 | `DELETE` | `/rent-items/:id` | Admin | [5.10](#510-rent) |
| 56 | `GET` | `/rent-payments` | Any user | [5.10](#510-rent) |
| 57 | `GET` | `/locks` | Any user | [5.11](#511-period-locks-audit-and-activity) |
| 58 | `POST` | `/locks` | Admin | [5.11](#511-period-locks-audit-and-activity) |
| 59 | `POST` | `/locks/:periodKey/unlock` | Admin | [5.11](#511-period-locks-audit-and-activity) |
| 60 | `GET` | `/audit` | Admin | [5.11](#511-period-locks-audit-and-activity) |
| 61 | `GET` | `/audit/verify` | Admin | [5.11](#511-period-locks-audit-and-activity) |
| 62 | `GET` | `/activity` | Admin | [5.11](#511-period-locks-audit-and-activity) |
| 63 | `GET` | `/admin/users` | Admin | [5.12](#512-administration) |
| 64 | `POST` | `/admin/users` | Admin | [5.12](#512-administration) |
| 65 | `PATCH` | `/admin/users/:id` | Admin | [5.12](#512-administration) |
| 66 | `PATCH` | `/admin/users/:id/disabled` | Admin | [5.12](#512-administration) |
| 67 | `POST` | `/admin/users/:id/reset-password` | Admin | [5.12](#512-administration) |
| 68 | `GET` | `/admin/bin` | Admin | [5.12](#512-administration) |
| 69 | `GET` | `/admin/security-events` | Admin | [5.12](#512-administration) |
| 70 | `GET` | `/admin/backup` | Admin | [5.13](#513-backup-restore-and-wipe) |
| 71 | `GET` | `/admin/backup/sqlite` | Admin | [5.13](#513-backup-restore-and-wipe) |
| 72 | `POST` | `/admin/import/preview` | Admin | [5.14](#514-excel-import) |
| 73 | `POST` | `/admin/import/validate` | Admin | [5.14](#514-excel-import) |
| 74 | `POST` | `/admin/import/commit` | Admin | [5.14](#514-excel-import) |
| 75 | `POST` | `/admin/restore-sqlite` | Admin | [5.13](#513-backup-restore-and-wipe) |
| 76 | `POST` | `/admin/restore` | Admin | [5.13](#513-backup-restore-and-wipe) |
| 77 | `POST` | `/admin/wipe` | Admin | [5.13](#513-backup-restore-and-wipe) |

Total: 77 endpoints. The details for each are in the section named in the last column. The endpoint count is derived from the route registrations in `server/api.ts`; it is not a promise that all client-side helper calls are backed by server routes. See section 9.

---

## 9. Known frontend/server mismatches

The API endpoint index above is generated from the routes registered in `server/api.ts`. A request to a path/method not registered there returns `404 { "error": "Not found." }`.

During this documentation pass, the following helpers were found in `src/utils/cloud.ts`, but the corresponding write routes are **not** present in `server/api.ts` in this source snapshot:

| Client helper intent | Client request | Current server status |
| --- | --- | --- |
| Create Salary Advance | `POST /advances` | Not registered; will return `404`. |
| Delete Salary Advance | `DELETE /advances/:id` | Not registered; will return `404`. |
| Pay Salary | `POST /salaries/pay` | Not registered; will return `404`. |
| Delete Salary Payment | `DELETE /salaries/:id` | Not registered; will return `404`. |
| Issue Employee Loan | `POST /loans` | Not registered; will return `404`. |
| Delete Employee Loan | `DELETE /loans/:id` | Not registered; will return `404`. |
| Record Loan Repayment | `POST /loans/:id/repay` | Not registered; will return `404`. |
| Delete Loan Repayment | `DELETE /loans/:id/repayments/:repaymentId` | Not registered; will return `404`. |
| Record Rent Payment | `POST /rent-payments` | Not registered; will return `404`. |
| Delete Rent Payment | `DELETE /rent-payments/:id` | Not registered; will return `404`. |

The read routes (`GET /salaries`, `GET /advances`, `GET /loans`, `GET /rent-payments`) are registered. Rent-item CRUD is also registered. This discrepancy should be resolved in code before treating the Salary, Advances, Loans, and Rent payment write workflows as supported integrations.

### Employee partial-update preservation (patch required)

The current source snapshot still calls `validateEmployeeInput(req.body, true)` directly for `PATCH /employees/:id`. That validator currently turns omitted `phone` and `email` into empty strings (and does the same for some other optional text fields). Therefore, a partial update such as a photo-only or loan-limit-only edit can overwrite existing contact details.

A separate employee contact-persistence patch was prepared to introduce `employeePatchFromRequest()`: omitted keys are removed from the update object, while an explicitly supplied empty string continues to mean “clear this field.” Until that helper and its route usage are merged, clients should send a complete employee profile with every PATCH request to avoid clearing omitted fields.

**Patch compatibility warning:** that employee fix was prepared against an earlier source snapshot. When merging it into a checkout that already includes the direction-specific Income/Expense master-list changes, merge only `employeePatchFromRequest()` and its use in `PATCH /employees/:id`. Do **not** replace the whole `server/api.ts` or `server/validation.ts` from the older patch wholesale, because doing so can revert `income_category`, `income_method`, `expense_method`, and the current `/entries` contract.

