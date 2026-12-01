-- Phase 2 Transport MIS Upgrade — Additive Migration
-- Safe to run on an existing MIS project that already has schema.sql, migration_v2.sql, and migration_v3_transport.sql.
-- Does not drop, truncate, or alter existing transaction, vendor, route, or payment rows.

create extension if not exists pgcrypto;

-- 1. Optional driver_name columns for workbooks that separate Driver Name from Vendor Name
alter table public.transport_vendors
  add column if not exists driver_name text;

alter table public.transport_route_trips
  add column if not exists driver_name text;

-- 2. Admin-verified manual allocation / review resolution overrides for MIS transactions
create table if not exists public.transport_payment_allocations (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  company_id uuid not null references public.companies(id) on delete cascade,
  transaction_id uuid not null references public.transactions(id) on delete cascade,
  vendor_id uuid references public.transport_vendors(id) on delete set null,
  month_key text,
  allocation_status text not null default 'confirmed' check (allocation_status in ('confirmed', 'ignored')),
  notes text,
  updated_by uuid not null default auth.uid() references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(workspace_id, transaction_id)
);

create index if not exists transport_allocations_company_idx
  on public.transport_payment_allocations(workspace_id, company_id, vendor_id, month_key);

alter table public.transport_payment_allocations enable row level security;

drop policy if exists "transport members read allocations" on public.transport_payment_allocations;
create policy "transport members read allocations"
  on public.transport_payment_allocations
  for select
  using (public.is_workspace_member(workspace_id));

drop policy if exists "transport admins manage allocations" on public.transport_payment_allocations;
create policy "transport admins manage allocations"
  on public.transport_payment_allocations
  for all
  using (public.is_workspace_admin(workspace_id))
  with check (
    public.is_workspace_admin(workspace_id)
    and updated_by = auth.uid()
    and exists (
      select 1 from public.companies c
      where c.id = transport_payment_allocations.company_id
        and c.workspace_id = transport_payment_allocations.workspace_id
    )
    and (
      transport_payment_allocations.vendor_id is null
      or exists (
        select 1 from public.transport_vendors v
        where v.id = transport_payment_allocations.vendor_id
          and v.workspace_id = transport_payment_allocations.workspace_id
          and v.company_id = transport_payment_allocations.company_id
      )
    )
  );

grant select, insert, update, delete on public.transport_payment_allocations to authenticated;
