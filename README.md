# Pace IT Ledger

Internal finance, employee payroll, loan, and daily expense management application for Pace IT.

## Technology

React 19, Vite, Tailwind CSS 4, Express, TypeScript, and Node.js built-in SQLite (`node:sqlite`). Use Node.js 22.13 or later (earlier 22.x releases need the `--experimental-sqlite` flag, which the npm scripts do not pass).

## Run locally

```bash
npm ci
npm run build
npm start
```

`npm start` refuses to run until `npm run build` has produced `dist/`. The server listens on `0.0.0.0:3000` by default.

On the very first start there are no accounts. The login screen shows a setup form that creates the first Finance Admin. After that, setup is locked and further accounts are created in **Admin Control Panel → Accounts**.

Development mode: `npm run dev`. Type-check: `npm run lint` (runs `tsc --noEmit`, not a linter). Automated tests: `npm test` (runs everything in `tests/`: entry flow, roles, Excel import, ledger rules, balance rule, scalability).

### Configuration

All settings are environment variables; none are required.

| Variable | Purpose | Default |
| --- | --- | --- |
| `PACE_DATA_DIR` | Folder holding `pace_it_ledger.sqlite`, `pace_it_secret.key` and optional `certs/`. | `./data` |
| `PORT` / `HOST` | Listen port and address. | `3000` / `0.0.0.0` |
| `PACE_TRUST_PROXY` | Number of reverse proxies in front (or an IP/CIDR list) so the real client IP is used. Leave unset without a proxy. | unset |
| `PACE_TRUSTED_HOSTS` | Comma-separated extra hostnames accepted in the `Origin` header of write requests (needed when the proxy rewrites the host). | unset |
| `SSL_CERT` / `SSL_KEY` | HTTPS certificate and key. If `certs/cert.pem` and `certs/key.pem` exist inside `PACE_DATA_DIR`, HTTPS turns on automatically. | see left |
| `PACE_HTTPS` / `COOKIE_SECURE` | Set to `1` to force secure cookies (HTTPS is also detected from `X-Forwarded-Proto: https`). | auto |
| `PACE_CSP` | `on`, `report` (report-only) or `off` for the Content-Security-Policy header. | `on` |
| `NODE_ENV` / `DISABLE_HMR` | `development` (or `npm run dev`) serves through Vite; `DISABLE_HMR=true` turns off hot reload. | production |

Do not put `.env` files in the project expecting them to be loaded: the app does not read them. Set variables in the shell or service definition.

## Upgrade an existing installation

1. Stop the current application and make a separate backup before upgrading.
2. Extract the updated project into a new directory.
3. Copy the existing `data` directory (or your configured `PACE_DATA_DIR`) into the new project. Preserve both `pace_it_ledger.sqlite` and `pace_it_secret.key`.
4. Run `npm ci`, `npm run build`, then `npm start`. Startup applies additive, versioned SQLite migrations. It does not recreate the user's database.
5. Open **Audit & Locks** and select **Verify Cryptographic Chain Now** before resuming normal work.

The source delivery archive intentionally excludes the database, WAL/SHM sidecars, receipts, and audit-signing secret. Never overwrite the real `data` directory with a synthetic test database.

## API reference

Every registered HTTP endpoint, with request fields, response shapes, access levels and limits, is documented in [API.md](API.md). Recent contract changes and known client/server gaps are summarized in [API_CHANGELOG.md](API_CHANGELOG.md).

## Roles and permissions

Only two roles can change data. Every other role is strictly read-only, however it is titled.

| Role | Can do |
| --- | --- |
| Finance Admin (`admin`) | Everything: enter, edit and void entries, verify/flag, restore voided entries, master data (heads, departments, funding sources, employees, rent items), period locks, user and role management, backup, restore and wipe. |
| Accountant (`accountant`) | Enter, edit and void ledger entries. Cannot touch backups, restore, user management, locks, verification, or master data. The older dedicated Salary, Advance, Loan Repayment and Rent Payment mutation endpoints used by legacy helpers are not registered; use the New Entry wizard for linked Salary, Salary Advance, Employee Loan and Rent workflows, and its Income → Loan Repayment path for repayments. |
| General Manager, CEO, CTO, Visitor, User | View only. No entry, edit, void or payment buttons, and the server rejects the same calls with 403. |

Notes:

- Enforcement is on the server (`editorMiddleware` / `adminMiddleware` in `server/api.ts`); hiding buttons in the UI is only a convenience. The role is read from the database on every request, so a role change by an administrator applies on the person's very next action. Open browsers also pick it up through the live-update stream.
- An administrator can change anyone's role in **Admin Control Panel → Accounts**. An accountant moved to any read-only role immediately loses all write power. You cannot remove your own admin role, and at least one active administrator must remain.
- History is never lost: every accountant entry, edit and void is recorded in the audit chain with the actor and role, edits keep their before/after history, voided entries stay in the Voided Bin, and role changes are written to the security log (old role -> new role).
- Accountants' entries are not stamped as verified by an administrator, and an accountant's amount edit flags the entry for administrator review.
- An unknown or corrupted role value is treated as read-only.
- Accounts that had the old `user` role (labelled "Accounts Manager") are now read-only. Promote the people who do data entry to **Accountant** after upgrading.

## Amount and balance rules

These are enforced on the server for every role, **including the Finance Admin**, so they cannot be bypassed from the UI or by calling the API directly.

- **No negative values.** No money field accepts a negative amount (entries, salary, bonus, deductions, advances, loans, installments, repayments, rent, employee salary). A negative or invalid optional value is rejected with an error, never quietly turned into 0. The database also refuses negative money values as a last backstop.
- **Expenses cannot exceed available funds.** The balance is all active income credits (General Income, Loan Repayments and linked Expense Returns) minus all active expenses, across all dates. A change that would take it below zero is refused with "Not enough income. Available balance is ৳X…" and nothing is saved. Spending exactly the balance is allowed.
- **It covers every route**: new entries (including salary, advance, loan, rent and returns), editing an expense upward or reducing/re-typing a credit, voiding income or an expense return that has already been spent, restoring an expense from the Voided Bin, and Excel import (the whole import is rolled back).
- Only changes that lower the balance are checked, so older data that was already negative does not block unrelated work.
- Restoring a backup and wiping the database replace the whole ledger and are not checked. The one-time `scripts/migrate-excel.ts` utility writes directly to the database and is also not checked.
- The entry form shows the available balance warning on the amount step; the server remains the authority.
- Periods carry no opening balance: each month's summary starts at zero. The balance rule above is on the whole ledger, not per month.

## Entering data

Income and Expense use **separate, direction-specific master lists** in Admin → Channels & Offices. Each question appears on its own, and a final review screen asks the user to check the entry before saving. An expense larger than the available balance is stopped on the amount step.

**Income has three entry types:**

- **General Income:** choose the receiving channel (Bank, Cash, or Mobile Banking). For Bank, select the bank, branch and banking method; for Mobile Banking, select the provider (such as bKash, Nagad or Rocket). Then enter **Received From**, choose the receiving fund source, optional remarks and amount. Cash does not need a separate method. The sender is saved as the counterparty; the bank or wallet provider is not used as the sender.
- **Loan Repayment:** choose the employee, then select the exact outstanding loan for that employee, then enter optional remarks and the repayment amount. The repayment is linked to that loan and reduces its outstanding balance. It is not automatically applied to the employee's oldest loan.
- **Expense Return:** find the original expense that the money is being returned against, enter the amount being returned, then choose how it was received (Bank, Cash or Mobile Banking) and the relevant bank/branch/method or wallet provider. Record who returned it, the receiving fund source and optional remarks (remarks come just before the amount). Partial returns are supported; the total returned cannot exceed the original expense. The original expense and its return entries remain linked. **Expense Return is counted in the existing Income total and channel breakdown**, while its original-expense link and special type remain on the transaction for audit and partial-return validation.

**Expense:** choose Office / Project → operational expense category → Paid To (employee or configured payee/vendor) → expense method → fund source → remarks and amount.

Finance-linked categories **Salary, Salary Advance, Loan and Rent** are not ordinary operational expenses. The New Entry wizard routes them to their linked Salary, Advance, Employee Loan and Rent records. Loan repayments are recorded from the Income → Loan Repayment path; the older dedicated mutation endpoints used by legacy helpers are not registered.

There are no built-in fund sources. An admin adds them under Admin → Channels & Offices → Fund Sources, and every entry (`POST /entries`, `POST /transactions`) must name an active one via `fundSourceId`. Loan Repayment normally uses the fund source associated with the selected loan; if that source is no longer active, the form asks for an active fund source. Until a fund source exists, the New Entry form tells the user to ask an admin.

## Importing from Excel

**Admin Control Panel → Excel Import** (admin only) loads an existing Income & Expense workbook in four steps. Nothing is saved until step 4. The workbook must contain the sheets `Expense`, `salary`, `LONE` and `Rent`.

1. **Upload** the .xlsx. The server only reads it and builds a preview.
2. **Review** the preview. Every record appears in an editable tab (Money in, Money out, Employees, Salaries, Loans, Rent) exactly as it would be saved. Fields the sheet does not contain (category, payment method, who was paid) are suggested and highlighted yellow. Fix any cell in place and tick or untick rows; the checks re-run after each edit.
3. **Checks** (the first tab of the preview) compares the preview with the totals printed in the workbook, projects each fund source's balance, and lists anything that needs a decision.
4. **Confirm** by ticking the acknowledgement and entering your admin password. All records are written in one database transaction, so an error anywhere rolls everything back.

How the workbook is read:

| Sheet | Becomes |
| --- | --- |
| Expense, left block (Date, Manager, Details, amount) | Income entries. Details is the channel (OWNER-CASH, BRAC-BANK-ATM ...). |
| Expense, right block (Date, Department, Details, amount) | Expense entries. Department is the office/head. |
| salary, employee list | Employees with their monthly salary. |
| salary, payment log | Salary payments, each creating its linked ledger entry. |
| LONE | Loans given and loan repayments. |
| Rent | Rent obligations (regular / urgent amounts). The sheet records no rent payments, so none are created. |

Safeguards:

- Salary, advance and loan payments appear twice in this kind of workbook (as free text in the cash book and again on the Salary/Loan sheets). A cash-book row is considered covered only when its date, amount and employee match; a similar amount on a different day is not suppressed. Matching cash-book rows are unticked so the money is counted once. Cash-book rows that look like payroll but match nothing are flagged, with a button to convert them.
- A `Previous Month` income row is treated as the opening balance, not as new current-month income. Prior-dated salary/loan activity is reconciled with a visible system adjustment dated at the previous month-end, and the preview shows the opening-balance check.
- Each loan repayment requires a cash-treatment choice. `Cash received` creates a new income transaction; `Already in cash book` reduces the loan balance without recording another income transaction. The preview shows the effect on the closing balance.
- Exact cross-month payroll/loan duplicates (date + employee + amount) are unticked by default, including historical repayments which have no linked cash transaction. Review the skip reason; an admin can re-enable a row when it is genuinely a separate payment.
- Rows with no date take the date above them and are flagged.
- Salary rows whose Details column names a different person are left unticked, with the reason shown.
- Rent rows match existing rent obligations by name (case-insensitive). Existing items are updated in place with the current workbook amounts and department; their IDs and existing notes are preserved, and no duplicate rent item is created. New names are created as new obligations.
- A locked period, an overpaid salary, or any invalid field blocks the import and names the row. The balance rule also applies: if the import would make total expenses exceed total available funds (income credits, including expense returns), the commit is refused with "Not enough income" and nothing is imported. Fix the figures or import the missing income first. A negative "Previous Month" balance asks who paid it and is recorded as an expense against that person's fund source, not as fake income, and is subject to the same rule.
- Import monthly workbooks in chronological order (oldest first), and review duplicate warnings before each confirmation. The same file cannot be imported twice. Every imported record carries an `[import:...]` tag in its notes (the first 12 characters of the file's SHA-256) and appears in the audit trail under the admin who confirmed.
- Nothing is deleted. Download a backup first anyway.

### Importing several months

Import months **oldest first**. Each workbook's *Previous Month* amount is treated as the opening balance, not income. It should equal the previous month's closing balance. The first month into an empty ledger brings that opening forward as one visible entry. Later months normally need no bridging entry; if the figures disagree, the preview shows a warning with the numbers before it adds one, so a missing or changed month cannot be hidden.

The Salary and Loan sheets are cumulative and often repeat records from earlier months. The importer handles this as follows:

- A salary/loan row that already exists as a linked record is recognised and left unticked.
- A repayment of a loan that came from an earlier workbook attaches to the loan already in the ledger (pick it in the Loans tab if more than one fits). It never creates a second loan.
- A salary/loan row whose cash was already booked as a plain expense in an earlier month's cash book is flagged **Already in ledger**. The default is *Replace it*: the plain entry is voided (kept in the Bin, with a reason and in the audit trail) and the proper salary/loan record is created for the same date and amount. The earlier month's totals do not change, and nothing is counted twice. Choose *Skip* to leave it as a plain expense, or *Add anyway* only for a genuinely separate payment.
- If a linked employee's salary in the workbook differs from the saved record, the preview warns; the saved record is not changed by an import.

## Transaction APIs and exports

`GET /api/transactions` uses cursor/keyset pagination (50 rows by default, 100 maximum). It supports `from`, `to`, `kind` (`income` or `expense`), `head`, `department`, `paymentMethod`, `employeeId`, `fundSourceId`, `auditFilter` (`all`, `edited`, `amount_changed`, `flagged`, `receipt`, `unclassified_dept`, `flagged_or_changed`), `search` (up to 120 characters), and `sort` (`newest`, `oldest`, `amount_desc`, `amount_asc`, `party_asc`, `party_desc`, `department_asc`, `voucher_desc`, `voucher_asc`). All API calls need a signed-in session. Pass the returned `nextCursor` with the same filters to fetch the next page.

Large exports are generated server-side from a separate, read-only SQLite snapshot. `GET /api/transactions/export.csv` streams UTF-8 CSV and `GET /api/transactions/export.xlsx` streams an XLSX workbook. The statement XLSX contains a summary and itemized ledger worksheets; the Statement screen also offers a separate itemized CSV. Exports preserve stable ordering and selected filters without building a complete transaction array in browser memory. CSV text fields are escaped against spreadsheet formula injection. XLSX uses standard ZIP worksheet limits (1,048,576 rows per sheet and under 4 GiB for the classic ZIP workbook container).

## Backup and restore

Use **Admin Control Panel → Database & Backup**, then **Download Full SQLite Backup**, for large databases (Finance Admin only, enforced by the server). SQLite creates a consistent `VACUUM INTO` snapshot in a separate child process, verifies it, and streams the resulting file to the browser. This includes the database's tables, indexes, FTS data, and receipt BLOBs.

SQLite restore streams the uploaded file to disk, checks its schema, SQLite integrity, FTS integrity and audit chain, then swaps the database while retaining the previous database as a `.pre-restore-*` file. The audit-signing key is stored separately and is not inside the SQLite file; restore a backup into the same installation (or preserve and securely transfer that installation's `pace_it_secret.key`). Do not delete the pre-restore file until the restored ledger has been checked.

The JSON backup/restore format (**Download Full JSON Backup (legacy)**) remains available for compatibility with older backups. JSON restore still parses the payload in memory and is limited to 100 MB; use SQLite backup/restore for large ledgers.

## Disposable scalability test

The synthetic load test refuses to run unless `PACE_LOAD_TEST=1`, `PACE_DATA_DIR` points to a new empty directory, and no database already exists there. Never point it at production data.

Always set `PACE_DATA_DIR` for both commands. `load-test:exports` does not check it: with the variable unset it would open the real `./data` database.

PowerShell:

```powershell
$env:PACE_LOAD_TEST = "1"
$env:PACE_DATA_DIR = "$PWD\.ledger-load-test-data"
npm run load-test
# Then, in the same terminal/session and with the same PACE_DATA_DIR:
npm run load-test:exports
```

Bash:

```bash
PACE_LOAD_TEST=1 PACE_DATA_DIR="$PWD/.ledger-load-test-data" npm run load-test
PACE_DATA_DIR="$PWD/.ledger-load-test-data" npm run load-test:exports
```

The default target milestones are 10,000, 100,000, 300,000 and 500,000 synthetic rows. Set `PACE_LOAD_TEST_COUNTS=10000,100000` to run a smaller subset. Each milestone measures first-page and cursor-page queries, date and combined filters, head filter, substring search, date and daily summaries, employee statistics, and transaction CRUD. Query timings include average, median, p95, p99, sample count, throughput and CPU time. The final phase runs four concurrent application-level writers through the normal transaction service (create + edit), verifies their integer-paisa total and audit chain, streams the legacy JSON backup, creates a SQLite-native snapshot, and checks SQLite/FTS integrity. RSS/heap and database/WAL file size are reported. Large CSV/XLSX export measurements run separately to avoid contaminating CRUD timings: after the database load test completes, run `npm run load-test:exports` with the same `PACE_DATA_DIR`. That process opens the completed disposable database read-only and validates exported row counts and bytes.

The synthetic rows are inserted directly to make database-load testing practical; they do not receive individual audit entries. The real audit chain is checked before synthetic insertion and again after the concurrent application-level writes. Synthetic rows themselves deliberately have no audit entries, so the synthetic database is not a valid production ledger and must not be used to exercise restore/audit verification. The resulting data directory is test-only, cannot be used as production ledger data, and should be deleted after testing. `npm run load-test` tests the database service methods directly rather than HTTP/network latency. Small audited SQLite snapshot/restore behavior is covered by the automated test suite; restore of synthetic 500k data is deliberately not attempted because those rows do not have real audit-chain entries.

## Operations notes

- Keep `PACE_DATA_DIR` on reliable local storage with free space for the database, WAL, snapshots, and retained pre-restore files.
- Do not manually copy only the main `.sqlite` file while the app is running; use the SQLite snapshot backup endpoint to capture a consistent database state.
- Normal ledger, dashboard, employee/source history, and deleted-bin requests are bounded. Large CSV/XLSX exports and SQLite backups are streamed with backpressure. Old JSON restore remains a small-backup compatibility path.
- Receipts are stored inside the SQLite file (`receipt_files` table), so a SQLite backup already contains them. Only `pace_it_secret.key` lives outside it.
- Use either `package-lock.json` (`npm ci`) or `bun.lock`, not both. This guide assumes npm.
- The pinned SheetJS package is required by the Excel importer and by the one-time bulk migration utility (`scripts/migrate-excel.ts`); do not remove it. It is pinned to SheetJS's distribution tarball in the lockfile.
- `scripts/migrate-excel.ts <workbook.xlsx>` **erases** all ledger data, locks, audit entries and receipts in the target database before loading the workbook. Run it only against a new or staging `PACE_DATA_DIR`, never against live data. For routine monthly workbooks use the Excel Import wizard instead.


## Expense workflow and configurable categories

The New Expense form starts with an **Expense Category dropdown** populated from the `expense_categories` table. The diagram's initial categories are seeded into the database once (including **Loan**), but the form does not use a fixed frontend category list. Finance Admins can add, rename, archive, and reactivate categories in **Admin → Expense setup → Expense Categories**.

Each category can have its own configurable fields: short text, long text, number, date, month, dropdown, Department, and Employee. Dropdown options and optional category-specific Department choices are stored with the category. Employee fields can depend on a configured Department field, so the employee options are filtered by the selected department. Field values and their labels are snapshotted on each transaction for historical reporting. Custom categories use this configurable form and are stored as general operational expenses.

The diagram's integrated categories keep their accounting behavior while being selected from the same database-backed dropdown:

- **EDC Project** — choose ICT Division, an ICT department and a person listed under it, or choose Reseller and then an admin-managed area and reseller; record Cash, Bank, or Mobile Banking details.
- **Salary** — choose a department, an employee from that department, salary month, and payment channel. The payment remains linked to the employee payroll register.
- **EDC Project → ICT Division** has its own departments, and its own list of people. ICT Division departments, the people under them and resellers are **not employees**: they have no profile, salary, payroll or loans and never appear in the Employees tab. In Admin → Channels & Offices → Expense, choose “ICT Division department” when adding a department; then add people's names directly under that department in the same list. Those people appear only on the ICT Division step, filtered by the chosen ICT department. ICT Division departments are never offered when adding or editing an employee, and the server rejects them there too.
- **Loan** — choose a department, then an employee from that department, enter remarks and amount. The issue is written to the existing Employee Loans register and linked to the expense transaction.
- **Office Pantry Expenses** — choose the office/department; Cash is the only payment channel in the supplied workflow.
- **Electricity** — choose the office and bill month, then the payment channel and its bank/mobile details.
- **Rent** — choose an active Rent item and rent month. If both regular and urgent amounts are configured for the office, choose which type is being paid.
- **Product Purchase** — choose a supplier, add one or more admin-managed products with quantities and unit prices, and enter invoice number/date. The paid-in-full total is calculated from the line items.

Bank payments require a configured bank, branch, and banking method. Mobile Banking payments require a configured provider. Each expense is assigned to one fund source, and the server checks the available balance of that exact source inside the write transaction. Product purchases update inventory quantities atomically; voiding or restoring a purchase reverses or reapplies its stock movements. Product purchase transactions cannot be edited in place—void the incorrect purchase and record the corrected invoice so stock and audit history remain consistent.

Finance Admins maintain categories and custom fields in the Expense Categories panel, and reseller areas, resellers, supplier companies, and inventory products in the same Expense setup panel. Departments/offices, bank branches, banking methods, mobile providers, and Rent items continue to use their existing admin lists. Existing income workflows—including General Income, Loan Repayment, and Expense Return—are unchanged.

