# Deployment checklist

## 1. Server clock (do before first start)
Audit entries are stamped with the server clock (stored as UTC), so the clock must be correct. Screens and exports display times in Asia/Dhaka regardless of the server's timezone, and month locks follow each entry's own date, not the server time. Setting the server timezone to Asia/Dhaka is still recommended so logs match what users see.

Linux:

    timedatectl set-timezone Asia/Dhaka
    timedatectl set-ntp true
    timedatectl status        # "System clock synchronized: yes"

Windows (admin PowerShell):

    tzutil /s "Bangladesh Standard Time"
    w32tm /config /syncfromflags:manual /manualpeerlist:"pool.ntp.org" /update
    net stop w32time; net start w32time
    w32tm /query /status

If the VPN blocks outbound NTP, point it at the office's internal time source.

## 2. Install, build and first start
Requires Node.js 22.13 or later.

    npm ci
    npm run build
    npm start

The app listens on port 3000 (`PORT`, `HOST` to change). Open it once and create the first Finance Admin on the setup screen. Data is kept in `./data` unless `PACE_DATA_DIR` is set; put it on reliable local storage.

## 3. Reverse proxy
Set PACE_TRUST_PROXY so each user's real IP is used for login lockout and the security log.

    PACE_TRUST_PROXY=1            # one proxy in front (nginx/Caddy)
    PACE_TRUSTED_HOSTS=ledger.example.office

The proxy must send X-Forwarded-For, X-Forwarded-Host and X-Forwarded-Proto. X-Forwarded-Host is used to accept write requests whose Origin matches the public hostname (add that hostname to PACE_TRUSTED_HOSTS if the proxy rewrites Host). X-Forwarded-Proto: https makes session cookies secure.
Without a proxy, leave PACE_TRUST_PROXY unset. To serve HTTPS directly, put `cert.pem` and `key.pem` in `$PACE_DATA_DIR/certs/` (or set SSL_CERT and SSL_KEY).

## 4. Accounts
Create accounts in Admin Control Panel -> Accounts, one per person. Do not share logins.
- Finance Admin: everything, including edits to master data, restore of voided entries, verification, period locks, users, backup/restore and wipe.
- Accountant: enter, edit and void ledger entries; record salary, advance, loan, repayment and rent payments.
- General Manager, CEO, CTO, Visitor, User: view only.
See the Roles section of README.md for the full table.

## 4a. Money rules to know about
The server refuses negative amounts and refuses any expense that income does not cover, for every role including the Finance Admin (README: "Amount and balance rules"). When loading real data, enter or import the income before the expenses it pays for. Backup restore and wipe are the only operations exempt, and `scripts/migrate-excel.ts` writes directly to the database without this check.

## 4b. Verify the install
Before real use, run `npm test` once on the deployed build; it uses a temporary data folder and never touches `PACE_DATA_DIR`.

## 5. Dry run on a staging copy (keep the old process running)
Use a separate data folder and port. The one-time migration script ERASES the target database before loading the workbook, so it must only ever point at staging.

    cp -r ledger ledger-staging && cd ledger-staging
    export PACE_DATA_DIR=$PWD/data-staging PORT=4001
    npm ci && npm run build
    npx tsx scripts/migrate-excel.ts <path-to-real-workbook.xlsx>
    npm start

(Alternatively, start the staging app empty, create the admin, and load the workbook with Admin Control Panel -> Excel Import, which is also the route for later monthly workbooks.)

Check against the workbook: total income, total expense, per-month totals, loan and rent balances, and the Sheet reconciliation. Open Audit & Locks and select "Verify Cryptographic Chain Now".
When the numbers match, back up the staging data, stop the old process, start the new one on the real port, and keep the old data folder untouched for at least a week.

## 6. Backups
Do not copy `pace_it_ledger.sqlite` while the app is running: the live database has write-ahead files and a plain copy can be inconsistent. Instead:
- Regularly use Admin Control Panel -> Database & Backup -> Download Full SQLite Backup (a verified, consistent snapshot that already includes receipts), and copy the file to a second machine; or
- stop the app, copy the whole `PACE_DATA_DIR`, then start it again.

Also keep a copy of `pace_it_secret.key` (inside `PACE_DATA_DIR`) somewhere safe. It is not part of the SQLite backup, and a backup restored without it cannot be used by a different installation. Test a restore on staging occasionally.
