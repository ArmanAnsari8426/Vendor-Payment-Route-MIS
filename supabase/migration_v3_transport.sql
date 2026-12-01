-- Transport / Vendor Payment MIS module. Apply to the EXISTING MIS project.
-- Additive migration: creates new tables only; does not alter or delete existing MIS rows.
create extension if not exists pgcrypto;

create table if not exists public.transport_vendors (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  company_id uuid not null references public.companies(id),
  vendor_name text not null,
  vehicle_registration text not null default '',
  vendor_key text not null,
  created_at timestamptz not null default now(),
  unique(workspace_id, company_id, vendor_key)
);

create table if not exists public.transport_route_trips (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  company_id uuid not null references public.companies(id),
  vendor_id uuid references public.transport_vendors(id) on delete set null,
  month_key text not null,
  trip_date date,
  trip_id text not null,
  office text,
  trip_direction text,
  shift text,
  cab_type text,
  landmark text,
  billing_zone text,
  slab_rate numeric(14,2),
  tds_amount numeric(14,2),
  vehicle_registration text,
  vendor_name text,
  planned_emp_count integer,
  travelled_emp_count integer,
  source_file text,
  source_row integer,
  created_at timestamptz not null default now(),
  unique(workspace_id, company_id, month_key, trip_id)
);

create table if not exists public.transport_vendor_monthly_payments (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  company_id uuid not null references public.companies(id),
  vendor_id uuid not null references public.transport_vendors(id) on delete cascade,
  month_key text not null,
  trip_count integer not null default 0,
  slab_amount numeric(14,2) not null default 0,
  tds_amount numeric(14,2) not null default 0,
  payable_after_tds numeric(14,2) not null default 0,
  penalty_amount numeric(14,2) not null default 0,
  advance_amount numeric(14,2) not null default 0,
  net_paid_amount numeric(14,2) not null default 0,
  actual_paid_amount numeric(14,2) not null default 0,
  pending_amount numeric(14,2) not null default 0,
  payment_status text not null default 'Unconfirmed',
  source_file text,
  created_at timestamptz not null default now(),
  unique(workspace_id, company_id, vendor_id, month_key)
);

create table if not exists public.transport_import_batches (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  company_id uuid not null references public.companies(id),
  created_by uuid not null default auth.uid() references auth.users(id),
  file_name text not null,
  month_key text not null,
  route_rows integer not null default 0,
  payment_rows integer not null default 0,
  routes_inserted integer not null default 0,
  routes_duplicate integer not null default 0,
  payments_inserted integer not null default 0,
  payments_duplicate integer not null default 0,
  status text not null default 'processing' check (status in ('processing','completed','failed')),
  error_message text,
  created_at timestamptz not null default now()
);

alter table public.transport_vendor_monthly_payments
  add column if not exists actual_paid_amount numeric(14,2) not null default 0,
  add column if not exists pending_amount numeric(14,2) not null default 0;

create index if not exists transport_vendors_workspace_company_idx on public.transport_vendors(workspace_id, company_id, vendor_name);
create index if not exists transport_routes_vendor_month_idx on public.transport_route_trips(workspace_id, vendor_id, month_key, trip_date);
create index if not exists transport_routes_company_month_idx on public.transport_route_trips(workspace_id, company_id, month_key);
create index if not exists transport_payments_vendor_month_idx on public.transport_vendor_monthly_payments(workspace_id, vendor_id, month_key);
create index if not exists transport_batches_workspace_created_idx on public.transport_import_batches(workspace_id, created_at desc);

alter table public.transport_vendors enable row level security;
alter table public.transport_route_trips enable row level security;
alter table public.transport_vendor_monthly_payments enable row level security;
alter table public.transport_import_batches enable row level security;

drop policy if exists "transport members read vendors" on public.transport_vendors;
create policy "transport members read vendors" on public.transport_vendors for select using (public.is_workspace_member(workspace_id));
drop policy if exists "transport admins manage vendors" on public.transport_vendors;
create policy "transport admins manage vendors" on public.transport_vendors for all using (public.is_workspace_admin(workspace_id)) with check (public.is_workspace_admin(workspace_id));
drop policy if exists "transport members insert vendors" on public.transport_vendors;
create policy "transport members insert vendors" on public.transport_vendors for insert with check (public.is_workspace_member(workspace_id) and exists (select 1 from public.companies c where c.id=transport_vendors.company_id and c.workspace_id=transport_vendors.workspace_id));
drop policy if exists "transport members read routes" on public.transport_route_trips;
create policy "transport members read routes" on public.transport_route_trips for select using (public.is_workspace_member(workspace_id));
drop policy if exists "transport members insert routes" on public.transport_route_trips;
create policy "transport members insert routes" on public.transport_route_trips for insert with check (public.is_workspace_member(workspace_id) and exists (select 1 from public.companies c where c.id=transport_route_trips.company_id and c.workspace_id=transport_route_trips.workspace_id) and (transport_route_trips.vendor_id is null or exists (select 1 from public.transport_vendors v where v.id=transport_route_trips.vendor_id and v.workspace_id=transport_route_trips.workspace_id and v.company_id=transport_route_trips.company_id)));
drop policy if exists "transport admins manage routes" on public.transport_route_trips;
create policy "transport admins manage routes" on public.transport_route_trips for update using (public.is_workspace_admin(workspace_id)) with check (public.is_workspace_admin(workspace_id));
drop policy if exists "transport admins delete routes" on public.transport_route_trips;
create policy "transport admins delete routes" on public.transport_route_trips for delete using (public.is_workspace_admin(workspace_id));
drop policy if exists "transport members read payments" on public.transport_vendor_monthly_payments;
create policy "transport members read payments" on public.transport_vendor_monthly_payments for select using (public.is_workspace_member(workspace_id));
drop policy if exists "transport members insert payments" on public.transport_vendor_monthly_payments;
create policy "transport members insert payments" on public.transport_vendor_monthly_payments for insert with check (public.is_workspace_member(workspace_id) and exists (select 1 from public.companies c where c.id=transport_vendor_monthly_payments.company_id and c.workspace_id=transport_vendor_monthly_payments.workspace_id) and exists (select 1 from public.transport_vendors v where v.id=transport_vendor_monthly_payments.vendor_id and v.workspace_id=transport_vendor_monthly_payments.workspace_id and v.company_id=transport_vendor_monthly_payments.company_id));
drop policy if exists "transport admins manage payments" on public.transport_vendor_monthly_payments;
create policy "transport admins manage payments" on public.transport_vendor_monthly_payments for update using (public.is_workspace_admin(workspace_id)) with check (public.is_workspace_admin(workspace_id));
drop policy if exists "transport admins delete payments" on public.transport_vendor_monthly_payments;
create policy "transport admins delete payments" on public.transport_vendor_monthly_payments for delete using (public.is_workspace_admin(workspace_id));
drop policy if exists "transport members read batches" on public.transport_import_batches;
create policy "transport members read batches" on public.transport_import_batches for select using (public.is_workspace_member(workspace_id));
drop policy if exists "transport members create batches" on public.transport_import_batches;
create policy "transport members create batches" on public.transport_import_batches for insert with check (public.is_workspace_member(workspace_id) and created_by=auth.uid() and exists (select 1 from public.companies c where c.id=transport_import_batches.company_id and c.workspace_id=transport_import_batches.workspace_id));
drop policy if exists "transport creators update batches" on public.transport_import_batches;
create policy "transport creators update batches" on public.transport_import_batches for update using (created_by=auth.uid() and public.is_workspace_member(workspace_id)) with check (created_by=auth.uid() and public.is_workspace_member(workspace_id) and exists (select 1 from public.companies c where c.id=transport_import_batches.company_id and c.workspace_id=transport_import_batches.workspace_id));

-- Table privileges are granted to authenticated users; RLS above decides which rows/actions are allowed.
grant select, insert, update, delete on public.transport_vendors to authenticated;
grant select, insert, update, delete on public.transport_route_trips to authenticated;
grant select, insert, update, delete on public.transport_vendor_monthly_payments to authenticated;
grant select, insert, update on public.transport_import_batches to authenticated;
drop policy if exists "transport admins manage batches" on public.transport_import_batches;
create policy "transport admins manage batches" on public.transport_import_batches for all using (public.is_workspace_admin(workspace_id)) with check (public.is_workspace_admin(workspace_id));
grant select, insert, update, delete on public.transport_import_batches to authenticated;
