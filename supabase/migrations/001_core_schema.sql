-- SALMAN MOTORS ERP, Phase 2 core schema. Made by TAQVION.
create extension if not exists pgcrypto;

create table profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text not null,
  role text not null check (role in ('admin','manager','reception','accountant','mechanic','sales')),
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create or replace function app_role() returns text language sql stable security definer set search_path=public as
$$ select role from profiles where id = auth.uid() and active $$;
create or replace function has_role(variadic r text[]) returns boolean language sql stable security definer set search_path=public as
$$ select coalesce(app_role() = any(r), false) $$;

create table business_settings (
  id int primary key default 1 check (id = 1),
  business_name text, address text, phone text, email text, gstin text, state_code text,
  logo_path text, invoice_prefix text default 'INV', fy_start_month int default 4,
  delivery_min_paid_percent numeric default 100, currency text default 'INR', date_format text default 'DD/MM/YYYY',
  updated_at timestamptz default now()
);
insert into business_settings(id) values (1);

create table doc_counters (key text primary key, last int not null default 0);
create or replace function next_doc_no(p_prefix text, p_fy text) returns text language plpgsql security definer set search_path=public as $$
declare n int;
begin
  insert into doc_counters(key,last) values (p_prefix||'/'||p_fy,1)
  on conflict (key) do update set last = doc_counters.last + 1 returning last into n;
  return p_prefix||'/'||p_fy||'/'||lpad(n::text,5,'0');
end $$;

create table customers (
  id uuid primary key default gen_random_uuid(),
  customer_code text unique not null default ('C'||lpad((floor(random()*9000000)+1000000)::text,7,'0')),
  name text not null, mobile text not null, whatsapp text, email text, address text,
  id_proof_type text, id_proof_path text, created_by uuid references profiles(id), created_at timestamptz default now()
);
create index on customers(mobile);

create table vehicles (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid references customers(id),
  reg_no text, brand text, model text, variant text, mfg_year int, fuel text, colour text,
  vin text unique, engine_no text, odometer int, created_at timestamptz default now()
);
create index on vehicles(reg_no);

create table job_cards (
  id uuid primary key default gen_random_uuid(),
  job_no text unique not null,
  customer_id uuid not null references customers(id),
  vehicle_id uuid not null references vehicles(id),
  status text not null default 'Received' check (status in ('Received','Inspection','Estimate Pending','Customer Approval','In Progress','Waiting for Parts','Quality Check','Ready for Delivery','Delivered')),
  complaint text, inspection jsonb default '{}', fuel_level text, accessories jsonb default '{}',
  mechanic_id uuid references profiles(id), expected_delivery timestamptz, completed_at timestamptz, delivered_at timestamptz,
  credit_exception_by uuid references profiles(id), credit_exception_reason text,
  created_by uuid references profiles(id), created_at timestamptz default now()
);

create table invoices (
  id uuid primary key default gen_random_uuid(),
  invoice_no text unique not null,
  kind text not null check (kind in ('gst','non_gst','estimate','credit_note','debit_note')),
  customer_id uuid not null references customers(id),
  job_card_id uuid references job_cards(id),
  taxable numeric(12,2) not null default 0, cgst numeric(12,2) default 0, sgst numeric(12,2) default 0, igst numeric(12,2) default 0,
  discount numeric(12,2) default 0, total numeric(12,2) not null default 0,
  status text not null default 'unpaid' check (status in ('unpaid','partial','paid','cancelled')),
  created_by uuid references profiles(id), created_at timestamptz default now()
);
create table invoice_items (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid not null references invoices(id) on delete cascade,
  description text not null, hsn_sac text, qty numeric(10,2) not null check (qty > 0), rate numeric(12,2) not null,
  gst_percent numeric(5,2) default 0, part_id uuid
);

create table payments (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid not null references invoices(id),
  amount numeric(12,2) not null check (amount > 0),
  mode text not null, reference text,
  verified boolean not null default false, verified_by uuid references profiles(id), verified_at timestamptz,
  created_by uuid references profiles(id), created_at timestamptz default now()
);
create unique index payments_no_dupes on payments(invoice_id, mode, reference) where reference is not null;

create table vendors (
  id uuid primary key default gen_random_uuid(),
  name text not null, contact text, address text, gstin text, created_at timestamptz default now()
);
create table parts (
  id uuid primary key default gen_random_uuid(),
  sku text unique not null, barcode text unique, name text not null, category text, brand text, part_no text,
  purchase_price numeric(12,2), selling_price numeric(12,2), gst_percent numeric(5,2) default 0, hsn text,
  stock numeric(12,2) not null default 0 check (stock >= 0), min_stock numeric(12,2) default 0,
  vendor_id uuid references vendors(id)
);
create table stock_moves (
  id uuid primary key default gen_random_uuid(),
  part_id uuid not null references parts(id), qty numeric(12,2) not null, reason text not null,
  job_card_id uuid references job_cards(id), created_by uuid references profiles(id), created_at timestamptz default now()
);
create or replace function apply_stock_move() returns trigger language plpgsql security definer set search_path=public as $$
begin update parts set stock = stock + new.qty where id = new.part_id; return new; end $$;
create trigger trg_stock after insert on stock_moves for each row execute function apply_stock_move();

create table car_stock (
  id uuid primary key default gen_random_uuid(),
  reg_no text, brand text, model text, variant text, year int, chassis_no text, engine_no text, odometer int,
  purchase_price numeric(12,2), selling_price numeric(12,2),
  status text not null default 'Under Inspection' check (status in ('Under Inspection','Available','Reserved','Sold')),
  purchased_on date, created_at timestamptz default now()
);

-- Delivery gate: no Delivered status without verified payment or an authorized credit exception
create or replace function guard_delivery() returns trigger language plpgsql security definer set search_path=public as $$
declare due numeric; paid numeric; minpct numeric;
begin
  if new.status = 'Delivered' and old.status is distinct from 'Delivered' then
    select coalesce(sum(total),0) into due from invoices where job_card_id = new.id and status <> 'cancelled' and kind in ('gst','non_gst');
    select coalesce(sum(p.amount),0) into paid from payments p join invoices i on i.id = p.invoice_id
      where i.job_card_id = new.id and p.verified;
    select delivery_min_paid_percent into minpct from business_settings where id = 1;
    if new.credit_exception_by is null and (due = 0 or paid < due * minpct / 100) then
      raise exception 'Delivery blocked: verified payment required or authorize a credit exception';
    end if;
    new.delivered_at = now();
  end if;
  return new;
end $$;
create trigger trg_delivery before update on job_cards for each row execute function guard_delivery();

create table audit_log (
  id bigserial primary key, at timestamptz default now(), actor uuid, table_name text, row_id text, action text, old_row jsonb, new_row jsonb
);
create or replace function audit() returns trigger language plpgsql security definer set search_path=public as $$
begin
  insert into audit_log(actor,table_name,row_id,action,old_row,new_row)
  values (auth.uid(), tg_table_name, coalesce((to_jsonb(new)->>'id'),(to_jsonb(old)->>'id')), tg_op,
          case when tg_op <> 'INSERT' then to_jsonb(old) end, case when tg_op <> 'DELETE' then to_jsonb(new) end);
  return coalesce(new, old);
end $$;
do $$ declare t text; begin
  foreach t in array array['customers','vehicles','job_cards','invoices','invoice_items','payments','parts','vendors','car_stock','business_settings'] loop
    execute format('create trigger trg_audit_%1$s after insert or update or delete on %1$s for each row execute function audit()', t);
  end loop; end $$;

do $$ declare t text; begin
  foreach t in array array['profiles','business_settings','customers','vehicles','job_cards','invoices','invoice_items','payments','vendors','parts','stock_moves','car_stock','audit_log','doc_counters'] loop
    execute format('alter table %I enable row level security', t);
  end loop; end $$;

create policy read_profiles on profiles for select using (id = auth.uid() or has_role('admin','manager'));
create policy admin_profiles on profiles for all using (has_role('admin')) with check (has_role('admin'));
create policy read_settings on business_settings for select using (app_role() is not null);
create policy admin_settings on business_settings for update using (has_role('admin')) with check (has_role('admin'));
create policy staff_read_customers on customers for select using (app_role() is not null);
create policy front_write_customers on customers for all using (has_role('admin','manager','reception','sales')) with check (has_role('admin','manager','reception','sales'));
create policy staff_read_vehicles on vehicles for select using (app_role() is not null);
create policy front_write_vehicles on vehicles for all using (has_role('admin','manager','reception')) with check (has_role('admin','manager','reception'));
create policy staff_read_jobs on job_cards for select using (app_role() is not null);
create policy write_jobs on job_cards for all using (has_role('admin','manager','reception','mechanic')) with check (has_role('admin','manager','reception','mechanic'));
create policy read_invoices on invoices for select using (has_role('admin','manager','reception','accountant','sales'));
create policy write_invoices on invoices for all using (has_role('admin','manager','accountant')) with check (has_role('admin','manager','accountant'));
create policy read_items on invoice_items for select using (has_role('admin','manager','reception','accountant','sales'));
create policy write_items on invoice_items for all using (has_role('admin','manager','accountant')) with check (has_role('admin','manager','accountant'));
create policy read_payments on payments for select using (has_role('admin','manager','accountant','reception'));
create policy write_payments on payments for insert with check (has_role('admin','manager','accountant','reception'));
create policy verify_payments on payments for update using (has_role('admin','manager','accountant')) with check (has_role('admin','manager','accountant'));
create policy staff_read_parts on parts for select using (app_role() is not null);
create policy write_parts on parts for all using (has_role('admin','manager','accountant')) with check (has_role('admin','manager','accountant'));
create policy read_moves on stock_moves for select using (app_role() is not null);
create policy write_moves on stock_moves for insert with check (has_role('admin','manager','accountant','mechanic'));
create policy read_vendors on vendors for select using (has_role('admin','manager','accountant'));
create policy write_vendors on vendors for all using (has_role('admin','manager','accountant')) with check (has_role('admin','manager','accountant'));
create policy read_cars on car_stock for select using (app_role() is not null);
create policy write_cars on car_stock for all using (has_role('admin','manager','sales')) with check (has_role('admin','manager','sales'));
create policy read_audit on audit_log for select using (has_role('admin'));
