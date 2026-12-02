-- Phase 9: reports, expenses, staff, attendance, security. Made by TAQVION.
alter table profiles add column phone text, add column joined_on date, add column notes text;

create or replace function guard_profiles() returns trigger language plpgsql as $$
begin
  if tg_op = 'UPDATE' and new.role = 'admin' and old.role <> 'admin' then raise exception 'Admin accounts are created only in the Supabase dashboard'; end if;
  if old.role = 'admin' and old.active and (tg_op = 'DELETE' or new.role <> 'admin' or not new.active) then
    if not exists (select 1 from profiles where role = 'admin' and active and id <> old.id) then raise exception 'At least one active admin must remain'; end if;
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;
create trigger trg_guard_profiles before update or delete on profiles for each row execute function guard_profiles();
create trigger trg_audit_profiles after insert or update or delete on profiles for each row execute function audit();

create table expenses (
  id uuid primary key default gen_random_uuid(), spent_on date not null default current_date, category text not null, description text,
  amount numeric(12,2) not null check (amount > 0), mode text, created_by uuid references profiles(id), created_at timestamptz default now()
);
alter table expenses enable row level security;
create policy expenses_all on expenses for all using (has_role('admin','manager','accountant')) with check (has_role('admin','manager','accountant'));
create trigger trg_audit_expenses after insert or update or delete on expenses for each row execute function audit();

create table attendance (
  id uuid primary key default gen_random_uuid(), user_id uuid not null references profiles(id),
  work_date date not null default ((now() at time zone 'Asia/Kolkata')::date),
  status text not null default 'present' check (status in ('present','absent','half_day','leave')),
  check_in timestamptz, check_out timestamptz, note text, marked_by uuid references profiles(id), unique (user_id, work_date)
);
alter table attendance enable row level security;
create policy read_attendance on attendance for select using (user_id = auth.uid() or has_role('admin','manager'));
create trigger trg_audit_attendance after insert or update or delete on attendance for each row execute function audit();

create or replace function check_in() returns void language plpgsql security definer set search_path=public as $$
begin
  if app_role() is null then raise exception 'Not allowed'; end if;
  insert into attendance(user_id, check_in, status) values (auth.uid(), now(), 'present')
  on conflict (user_id, work_date) do update set check_in = coalesce(attendance.check_in, now()), status = case when attendance.status in ('absent','leave') then 'present' else attendance.status end;
end $$;
create or replace function check_out() returns void language plpgsql security definer set search_path=public as $$
begin
  if app_role() is null then raise exception 'Not allowed'; end if;
  update attendance set check_out = now() where user_id = auth.uid() and work_date = (now() at time zone 'Asia/Kolkata')::date and check_in is not null;
  if not found then raise exception 'Check in first'; end if;
end $$;
create or replace function mark_attendance(p_user uuid, p_date date, p_status text, p_note text) returns void language plpgsql security definer set search_path=public as $$
begin
  if not has_role('admin','manager') then raise exception 'Not allowed'; end if;
  insert into attendance(user_id, work_date, status, note, marked_by) values (p_user, p_date, p_status, nullif(p_note,''), auth.uid())
  on conflict (user_id, work_date) do update set status = p_status, note = nullif(p_note,''), marked_by = auth.uid();
end $$;

-- Reports. Dates are Indian calendar dates. All figures exclude cancelled documents.
create or replace function report_summary(p_from date, p_to date) returns jsonb language plpgsql security definer set search_path=public as $$
declare a record; v_parts numeric; v_labour numeric; v_repair numeric; v_car_net numeric; v_car_cost numeric; v_purch numeric; v_exp numeric; v_pending numeric; v_cust numeric; v_vend numeric; v_net_tax numeric; v_net_tot numeric;
begin
  if not has_role('admin','manager','accountant') then raise exception 'Not allowed'; end if;
  select coalesce(sum(taxable) filter (where kind='gst'),0) gst_taxable, coalesce(sum(total) filter (where kind='gst'),0) gst_total,
    coalesce(sum(cgst) filter (where kind='gst'),0) cgst, coalesce(sum(sgst) filter (where kind='gst'),0) sgst, coalesce(sum(igst) filter (where kind='gst'),0) igst,
    coalesce(sum(total) filter (where kind='non_gst'),0) non_gst_total, coalesce(sum(total) filter (where kind='credit_note'),0) credit_total, coalesce(sum(taxable) filter (where kind='credit_note'),0) credit_taxable,
    coalesce(sum(total) filter (where kind='debit_note'),0) debit_total, coalesce(sum(taxable) filter (where kind='debit_note'),0) debit_taxable
  into a from invoices where status <> 'cancelled' and (created_at at time zone 'Asia/Kolkata')::date between p_from and p_to;
  select coalesce(sum(it.taxable) filter (where it.part_id is not null),0), coalesce(sum(it.taxable) filter (where it.part_id is null and i.job_card_id is not null),0)
  into v_parts, v_labour from invoice_items it join invoices i on i.id = it.invoice_id where i.status <> 'cancelled' and i.kind in ('gst','non_gst') and (i.created_at at time zone 'Asia/Kolkata')::date between p_from and p_to;
  select coalesce(sum(taxable),0) into v_repair from invoices where status <> 'cancelled' and kind in ('gst','non_gst') and job_card_id is not null and (created_at at time zone 'Asia/Kolkata')::date between p_from and p_to;
  select coalesce(sum(s.negotiated_price - s.discount),0), coalesce(sum(coalesce(pu.purchase_price,0) + coalesce((select sum(e.amount) from car_expenses e where e.car_id = s.car_id),0)),0)
  into v_car_net, v_car_cost from car_sales s left join car_purchases pu on pu.car_id = s.car_id where s.status = 'sold' and s.delivery_date between p_from and p_to;
  select coalesce(sum(case when kind = 'bill' then taxable else -taxable end),0) into v_purch from purchase_bills where bill_date between p_from and p_to;
  select coalesce(sum(amount),0) into v_exp from expenses where spent_on between p_from and p_to;
  select coalesce(sum(total - net_paid(id)),0) into v_pending from invoices where kind in ('gst','non_gst','debit_note') and status in ('unpaid','partial');
  select coalesce(sum(greatest(bal,0)),0) into v_cust from (select customer_id, sum(case when kind in ('gst','non_gst','debit_note') then total - net_paid(id) when kind = 'credit_note' then -total else 0 end) bal from invoices where status <> 'cancelled' group by customer_id) x;
  select coalesce(sum(bal),0) into v_vend from (select vendor_id, sum(case when kind = 'bill' then total else -total end) - coalesce((select sum(p.amount) from vendor_payments p where p.vendor_id = b.vendor_id),0) bal from purchase_bills b group by vendor_id) x where bal > 0;
  v_net_tax := a.gst_taxable + a.non_gst_total + a.debit_taxable - a.credit_taxable; v_net_tot := a.gst_total + a.non_gst_total + a.debit_total - a.credit_total;
  return jsonb_build_object('gst_total', a.gst_total, 'gst_taxable', a.gst_taxable, 'cgst', a.cgst, 'sgst', a.sgst, 'igst', a.igst, 'non_gst_total', a.non_gst_total, 'credit_total', a.credit_total, 'debit_total', a.debit_total,
    'net_sales_taxable', v_net_tax, 'net_sales_total', v_net_tot, 'parts_sales', v_parts, 'labour_income', v_labour, 'repair_income', v_repair, 'car_sales_net', v_car_net, 'car_cost_sold', v_car_cost,
    'purchases', v_purch, 'expenses', v_exp, 'net_profit', v_net_tax - v_purch - v_car_cost - v_exp, 'pending_payments', v_pending, 'customer_outstanding', v_cust, 'vendor_outstanding', v_vend);
end $$;

create or replace function report_series(p_from date, p_to date, p_group text) returns table(period date, gst numeric, non_gst numeric, credit numeric, net numeric)
language plpgsql security definer set search_path=public as $$
begin
  if not has_role('admin','manager','accountant') then raise exception 'Not allowed'; end if;
  if p_group not in ('day','week','month','year') then raise exception 'Invalid grouping'; end if;
  return query select date_trunc(p_group, created_at at time zone 'Asia/Kolkata')::date,
    coalesce(sum(total) filter (where kind = 'gst'),0), coalesce(sum(total) filter (where kind = 'non_gst'),0), coalesce(sum(total) filter (where kind = 'credit_note'),0),
    coalesce(sum(total) filter (where kind in ('gst','non_gst','debit_note')),0) - coalesce(sum(total) filter (where kind = 'credit_note'),0)
  from invoices where status <> 'cancelled' and kind in ('gst','non_gst','credit_note','debit_note') and (created_at at time zone 'Asia/Kolkata')::date between p_from and p_to group by 1 order by 1;
end $$;

create or replace function report_customer_outstanding() returns table(customer_id uuid, name text, mobile text, balance numeric) language plpgsql security definer set search_path=public as $$
begin
  if not has_role('admin','manager','accountant') then raise exception 'Not allowed'; end if;
  return query select c.id, c.name, c.mobile, x.bal from (select i.customer_id cid, sum(case when i.kind in ('gst','non_gst','debit_note') then i.total - net_paid(i.id) when i.kind = 'credit_note' then -i.total else 0 end) bal from invoices i where i.status <> 'cancelled' group by i.customer_id) x
    join customers c on c.id = x.cid where x.bal > 0 order by x.bal desc;
end $$;

create or replace function report_vendor_outstanding() returns table(vendor_id uuid, name text, balance numeric) language plpgsql security definer set search_path=public as $$
begin
  if not has_role('admin','manager','accountant') then raise exception 'Not allowed'; end if;
  return query select v.id, v.name, x.bal from (select b.vendor_id vid, sum(case when b.kind = 'bill' then b.total else -b.total end) - coalesce((select sum(p.amount) from vendor_payments p where p.vendor_id = b.vendor_id),0) bal from purchase_bills b group by b.vendor_id) x
    join vendors v on v.id = x.vid where x.bal > 0 order by x.bal desc;
end $$;
