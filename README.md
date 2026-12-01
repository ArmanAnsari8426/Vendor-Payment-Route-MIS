# Private Company MIS - Vendor Payment & Route MIS

Next.js 15 + React 19 + Supabase based private MIS. The project includes the existing company finance ledger and the Transport / Vendor Payment MIS for one or more seven-company workspaces.

## Latest project status

- The original MIS remains available.
- The `/transport` module is active for company-wise vendor, route and monthly payment analysis.
- Multiple `.xlsx` workbooks can be selected together and approved in one batch.
- Transport workbooks and MIS ledger workbooks are auto-detected.
- Company/month reconciliation is available at company and vendor level.
- Driver names, vehicle registrations, MIS ledger allocations and admin review overrides are supported.
- Large company datasets are loaded with paginated Supabase reads and cached in the current browser session.
- Duplicate Trip IDs and duplicate vendor-month records are blocked or skipped.

## Main modules

### Existing Finance MIS

- Private Supabase email/password authentication.
- Separate company accounts and workspace-scoped data.
- Transaction entry, search, date filters, party ledger and monthly reports.
- Original MIS Excel import using `Sheet3`.
- Source-company mapping and duplicate-protection.
- Staff can view and add; admin controls remain enforced by Supabase RLS.

### Transport / Vendor MIS (`/transport`)

- Separate data for TELUS, SOUTHSQ, CRYSTAL, TP, KNACK, SKYSUN and CORONIS.
- Company selector with URL support for `?company=KNACK&vendor=<vendor-id>`.
- Smart multi-file workbook uploader.
- Transport preview for month, vendor count, route count, slab billing, TDS, payable, advance and payment values.
- Vendor directory with search by vendor name, driver name or vehicle registration.
- Vendor profiles with monthly reconciliation, route trips and MIS ledger matches.
- Month and All-month views.
- Vehicle registration, driver name and route trip details.
- Reconciliation statuses: Paid, Partially Paid, Pending, Mismatch, Advance and Allocation Review Required.
- Paginated vendor, trip and MIS ledger views for large datasets.
- Vendor/transaction CSV export support.
- Import batch history and row-level import counts.

## Smart Excel uploader

The uploader accepts:

1. Transport workbook:
   - `Final Payment`
   - `Route List`
2. MIS ledger workbook:
   - `Sheet3` or another supported MIS ledger sheet

For each transport file, the preview shows:

- Detected/selected company.
- Editable month (`YYYY-MM`).
- Existing and new vendors.
- Existing vehicles and duplicate Trip IDs.
- Existing vendor-month summaries.
- Route count and vendor count.
- Slab amount, payable-after-TDS, advance and marked-paid/pending totals.
- Parse warnings and duplicate/conflict warnings.

The importer supports intra-batch duplicate protection as well as database unique-key protection.

### Transport workbook matching

- Vendor names are normalized for grouping.
- Route and payment rows are matched primarily by vehicle registration.
- If registration matching is unavailable, vendor-name matching is used.
- Original vendor name and vehicle registration are preserved in route rows.
- Driver name is stored when `Driver Name`/similar columns are present.
- Route duplicate key: workspace + company + month + Trip ID.
- Vendor-month duplicate key: workspace + company + vendor + month.
- Re-uploading normally skips existing rows and does not overwrite imported data.

### Admin replace mode

Admins can enable **Replace existing month data** in the preview.

When enabled:

- Existing trips and payment summaries for that company/month are deleted.
- The selected workbook is imported as the replacement dataset.
- This operation is restricted to admins.
- Existing MIS transaction allocations and unrelated ledger records are not treated as transport trip/payment rows.

Use replace mode only after verifying the workbook preview. It is intended for correcting an already imported month, not routine re-uploads.

## Payment and reconciliation interpretation

The source status is interpreted as follows:

- `Paid` (case-insensitive): marked paid.
- Blank or any other status: pending/unconfirmed.
- The app preserves the original status text.
- Bank settlement cannot be independently verified because the source workbook does not contain a bank transaction reference or bank settlement date.
- An Excel marked-paid amount without a matching MIS payment is flagged as a mismatch. Counted-paid totals deduplicate Excel and MIS amounts and are not proof of bank settlement.

The reconciliation compares:

- Excel slab totals and route trip totals.
- Excel and MIS advance values.
- Excel marked-paid values.
- MIS paid/credit transactions matched to vendors and months.
- Admin-confirmed or ignored allocations.
- TDS, penalty and pending/partially paid differences.

MIS matching uses vendor names, vehicle registration, last four registration digits, driver names, route dates and month references. Ambiguous matches are placed in the review queue instead of being silently confirmed.

## MIS ledger import

The smart uploader can import MIS ledger workbooks as an additional reconciliation source.

- Source companies are detected and mapped to workspace companies.
- Dates, party name, description, cheque number, CR/DR direction and source hash are stored.
- Duplicate source hashes are identified.
- Ledger transactions participate in vendor/month reconciliation.
- Admins can confirm a vendor/month allocation or mark a transaction ignored.

## Phase 2 migration features

Apply `supabase/migration_v4_transport_phase2.sql` after the base transport migration.

Phase 2 adds:

- Optional `driver_name` columns for transport vendors and trips.
- `transport_payment_allocations` for admin/manual reconciliation decisions.
- Confirmed and ignored allocation statuses.
- Vendor/month and transaction allocation overrides.
- RLS policies restricted to workspace admins.

The allocation table:

- Is unique per workspace and MIS transaction.
- Supports vendor and month assignment.
- Stores notes and the admin who updated the record.
- Is not a bank-confirmation record.

## Setup

### 1. Existing project

Do not run `supabase/schema.sql` again. Do not create a new Supabase project. Keep the existing MIS database and existing `migration_v2.sql` installation.

### 2. Dependencies

Use Node.js 20.9 or newer.

```powershell
cd C:\path\to\private-company-mis
npm install
```

### 3. Environment

Keep `.env.local` in the project root:

```env
NEXT_PUBLIC_SUPABASE_URL=https://YOUR_PROJECT_REF.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=YOUR_SUPABASE_PUBLISHABLE_KEY
```

Never add a Supabase `service_role` or secret key to browser code or this file.

### 4. Supabase migrations

Using the existing MIS project:

1. Open Supabase Dashboard -> SQL Editor.
2. Run `supabase/migration_v3_transport.sql` once.
3. Run `supabase/migration_v4_transport_phase2.sql` once.

The migrations are additive. They do not drop or rewrite the existing MIS tables. Do not rerun migrations merely for application code fixes.

### 5. Run locally

```powershell
npm run dev
```

Open `http://localhost:3000/transport`, or sign in through the main MIS and open **Vendor & Route MIS**.

Available scripts:

```powershell
npm run dev
npm run build
npm run typecheck
npm run start
```

## Import workflow

1. Sign in with the existing MIS account.
2. Open `/transport`.
3. Select the active company.
4. Choose one or more `.xlsx` files.
5. Review the detected workbook type, company and month.
6. Confirm source-company mappings for MIS ledger files.
7. Review duplicate counts, warnings and totals.
8. If correcting an existing month, enable replace mode only as an admin.
9. Click **Approve & Import All**.
10. Open the company dashboard or vendor profile to review reconciliation.
11. Use the admin review queue to confirm or ignore ambiguous MIS transactions.

## Security and permissions

- Supabase Auth is required.
- Data is scoped by workspace and company.
- Workspace members can read and insert transport/import data.
- Only admins can update/delete protected route/payment records and use replace mode.
- Admin-only allocation overrides are controlled by RLS.
- Staff can import transport and MIS ledger rows according to migration policies.
- No public sign-up or service-role browser access is enabled by the app.
- Before production deployment, configure environment variables in the hosting provider and keep Supabase RLS enabled.

## Database tables

Base transport migration:

- `transport_vendors`
- `transport_route_trips`
- `transport_vendor_monthly_payments`
- `transport_import_batches`

Phase 2 migration:

- `transport_payment_allocations`

Existing MIS tables used:

- `workspaces`
- `workspace_members`
- `companies`
- `transactions`

## Project structure

- `app/transport/page.tsx` - transport page, authentication, company loading and imports.
- `components/transport/` - dashboard, vendor profile, smart uploader and status UI.
- `lib/transport/excelParser.ts` - Excel parsing and sheet detection.
- `lib/transport/reconciliation.ts` - vendor/month/MIS reconciliation logic.
- `lib/transport/types.ts` - transport and reconciliation types.
- `lib/transport/utils.ts` - normalization and formatting helpers.
- `supabase/migration_v3_transport.sql` - base transport schema.
- `supabase/migration_v4_transport_phase2.sql` - drivers and allocation overrides.

## Operational notes

- Back up the Supabase project before destructive/admin corrections.
- Review vendor names and vehicle registrations after the first import.
- Two people sharing a vendor name or vehicle may be grouped by normalized keys.
- Do not use `Marked Paid`, `Pending` or reconciliation status as proof of bank settlement.
- Keep source workbooks unchanged and preserve import batch/file history.
- Re-uploaded months are skip-only unless replace mode is explicitly selected by an admin.
#   V e n d o r - P a y m e n t - R o u t e - M I S  
 