-- Phase 6: spare parts inventory, vendors, purchasing. Made by TAQVION.
alter table parts add column compatible_models text;
alter table stock_moves add column kind text not null default 'other';

-- Stock can only change through stock_moves, never by editing the part row
create or replace function apply_stock_move() returns trigger language plpgsql security definer set search_path=public as $$
begin
  perform set_config('app.stock_move','on',true);
  update parts set stock = stock + new.qty where id = new.part_id;
  perform set_config('app.stock_move','off',true);
  return new;
end $$;
create or replace function guard_stock_update() returns trigger language plpgsql as $$
begin
  if new.stock is distinct from old.stock and coalesce(current_setting('app.stock_move', true),'off') <> 'on' then
    raise exception 'Stock can only change through stock movements';
  end if; return new;
end $$;
create trigger trg_guard_stock before update on parts for each row execute function guard_stock_update();
create or replace function zero_new_stock() returns trigger language plpgsql as $$ begin new.stock := 0; return new; end $$;
create trigger trg_zero_stock before insert on parts for each row execute function zero_new_stock();

create or replace function adjust_stock(p_part uuid, p_qty numeric, p_kind text, p_reason text) returns void
language plpgsql security definer set search_path=public as $$
declare v_stock numeric; q numeric := p_qty;
begin
  if not has_role('admin','manager','accountant') then raise exception 'You are not allowed to adjust stock'; end if;
  if p_kind not in ('opening','adjustment','damaged','returned_in') then raise exception 'Invalid stock movement type'; end if;
  if q is null or q = 0 then raise exception 'Enter a quantity'; end if;
  if p_kind = 'damaged' then q := -abs(q); elsif p_kind in ('opening','returned_in') then q := abs(q); end if;
  if p_kind <> 'opening' and coalesce(p_reason,'') = '' then raise exception 'A reason is required'; end if;
  select stock into v_stock from parts where id = p_part for update;
  if v_stock is null then raise exception 'Part not found'; end if;
  if v_stock + q < 0 then raise exception 'Stock cannot go below zero (current %)', v_stock; end if;
  insert into stock_moves(part_id, qty, reason, kind, created_by) values (p_part, q, coalesce(nullif(p_reason,''),'Opening stock'), p_kind, auth.uid());
end $$;

create table purchase_orders (
  id uuid primary key default gen_random_uuid(), po_no text unique not null, vendor_id uuid not null references vendors(id),
  status text not null default 'draft' check (status in ('draft','sent','received','cancelled')), notes text,
  created_by uuid references profiles(id), created_at timestamptz default now()
);
create table purchase_order_items (
  id uuid primary key default gen_random_uuid(), po_id uuid not null references purchase_orders(id) on delete cascade,
  part_id uuid references parts(id), description text not null, qty numeric(12,2) not null check (qty > 0),
  rate numeric(12,2) not null check (rate >= 0), gst_percent numeric(5,2) default 0
);
create table purchase_bills (
  id uuid primary key default gen_random_uuid(), vendor_id uuid not null references vendors(id),
  kind text not null default 'bill' check (kind in ('bill','return')), vendor_bill_no text, bill_date date not null default current_date,
  po_id uuid references purchase_orders(id), parent_id uuid references purchase_bills(id),
  taxable numeric(12,2) not null default 0, gst numeric(12,2) not null default 0, total numeric(12,2) not null default 0,
  status text not null default 'unpaid' check (status in ('unpaid','partial','paid')), notes text,
  created_by uuid references profiles(id), created_at timestamptz default now()
);
create unique index purchase_bill_no_unique on purchase_bills (vendor_id, lower(vendor_bill_no)) where kind = 'bill' and vendor_bill_no is not null;
create table purchase_bill_items (
  id uuid primary key default gen_random_uuid(), bill_id uuid not null references purchase_bills(id) on delete cascade,
  part_id uuid references parts(id), description text not null, qty numeric(12,2) not null check (qty > 0),
  rate numeric(12,2) not null check (rate >= 0), gst_percent numeric(5,2) default 0, taxable numeric(12,2) not null default 0
);
create table vendor_payments (
  id uuid primary key default gen_random_uuid(), vendor_id uuid not null references vendors(id), bill_id uuid references purchase_bills(id),
  amount numeric(12,2) not null check (amount > 0), mode text not null, reference text, paid_on date not null default current_date,
  created_by uuid references profiles(id), created_at timestamptz default now()
);
create unique index vendor_pay_no_dupes on vendor_payments (vendor_id, mode, reference) where reference is not null;

do $$ declare t text; begin
  foreach t in array array['purchase_orders','purchase_order_items','purchase_bills','purchase_bill_items','vendor_payments'] loop
    execute format('alter table %I enable row level security', t);
    execute format('create policy read_%1$s on %1$s for select using (has_role(''admin'',''manager'',''accountant''))', t);
    execute format('create trigger trg_audit_%1$s after insert or update or delete on %1$s for each row execute function audit()', t);
  end loop; end $$;

create or replace function create_po(p_vendor uuid, p_items jsonb, p_notes text default null) returns uuid
language plpgsql security definer set search_path=public as $$
declare v_id uuid; it jsonb;
begin
  if not has_role('admin','manager','accountant') then raise exception 'Not allowed'; end if;
  if p_items is null or jsonb_array_length(p_items) = 0 then raise exception 'Add at least one item'; end if;
  insert into purchase_orders(po_no, vendor_id, notes, created_by) values (next_doc_no('PO', fy_label()), p_vendor, p_notes, auth.uid()) returning id into v_id;
  for it in select * from jsonb_array_elements(p_items) loop
    if coalesce((it->>'qty')::numeric,0) <= 0 or coalesce((it->>'rate')::numeric,-1) < 0 or coalesce(it->>'description','') = '' then raise exception 'Each line needs a description, quantity and rate'; end if;
    insert into purchase_order_items(po_id, part_id, description, qty, rate, gst_percent)
    values (v_id, nullif(it->>'part_id','')::uuid, it->>'description', (it->>'qty')::numeric, (it->>'rate')::numeric, coalesce((it->>'gst_percent')::numeric,0));
  end loop;
  return v_id;
end $$;

create or replace function set_po_status(p_id uuid, p_status text) returns void language plpgsql security definer set search_path=public as $$
begin
  if not has_role('admin','manager','accountant') then raise exception 'Not allowed'; end if;
  if p_status not in ('sent','cancelled') then raise exception 'Invalid status'; end if;
  update purchase_orders set status = p_status where id = p_id and status in ('draft','sent');
end $$;

-- Receiving a purchase bill adds stock and records the latest purchase price
create or replace function create_purchase_bill(p_vendor uuid, p_bill_no text, p_date date, p_po uuid, p_items jsonb, p_notes text default null) returns uuid
language plpgsql security definer set search_path=public as $$
declare v_id uuid; it jsonb; q numeric; r numeric; g numeric; ti numeric; v_tax numeric := 0; v_gst numeric := 0; v_part uuid;
begin
  if not has_role('admin','manager','accountant') then raise exception 'Not allowed'; end if;
  if coalesce(p_bill_no,'') = '' then raise exception 'Enter the vendor bill number'; end if;
  if p_items is null or jsonb_array_length(p_items) = 0 then raise exception 'Add at least one item'; end if;
  insert into purchase_bills(vendor_id, kind, vendor_bill_no, bill_date, po_id, notes, created_by)
  values (p_vendor, 'bill', p_bill_no, coalesce(p_date, current_date), p_po, p_notes, auth.uid()) returning id into v_id;
  for it in select * from jsonb_array_elements(p_items) loop
    q := (it->>'qty')::numeric; r := (it->>'rate')::numeric; g := coalesce((it->>'gst_percent')::numeric,0); v_part := nullif(it->>'part_id','')::uuid;
    if coalesce(q,0) <= 0 or coalesce(r,-1) < 0 or coalesce(it->>'description','') = '' then raise exception 'Each line needs a description, quantity and rate'; end if;
    ti := round(q * r, 2); v_tax := v_tax + ti; v_gst := v_gst + round(ti * g / 100, 2);
    insert into purchase_bill_items(bill_id, part_id, description, qty, rate, gst_percent, taxable) values (v_id, v_part, it->>'description', q, r, g, ti);
    if v_part is not null then
      insert into stock_moves(part_id, qty, reason, kind, created_by) values (v_part, q, 'Purchase bill ' || p_bill_no, 'purchase', auth.uid());
      update parts set purchase_price = r where id = v_part;
    end if;
  end loop;
  update purchase_bills set taxable = v_tax, gst = v_gst, total = v_tax + v_gst where id = v_id;
  if p_po is not null then update purchase_orders set status = 'received' where id = p_po and vendor_id = p_vendor; end if;
  return v_id;
end $$;

create or replace function create_purchase_return(p_bill uuid, p_items jsonb, p_notes text default null) returns uuid
language plpgsql security definer set search_path=public as $$
declare b purchase_bills; v_id uuid; it jsonb; q numeric; v_part uuid; v_bought numeric; v_back numeric; v_stock numeric; ti numeric; g numeric; v_tax numeric := 0; v_gst numeric := 0; r numeric;
begin
  if not has_role('admin','manager','accountant') then raise exception 'Not allowed'; end if;
  select * into b from purchase_bills where id = p_bill and kind = 'bill' for update;
  if b.id is null then raise exception 'Purchase bill not found'; end if;
  if p_items is null or jsonb_array_length(p_items) = 0 then raise exception 'Select items to return'; end if;
  insert into purchase_bills(vendor_id, kind, vendor_bill_no, bill_date, parent_id, notes, created_by)
  values (b.vendor_id, 'return', null, current_date, p_bill, p_notes, auth.uid()) returning id into v_id;
  for it in select * from jsonb_array_elements(p_items) loop
    q := (it->>'qty')::numeric; v_part := (it->>'part_id')::uuid;
    if coalesce(q,0) <= 0 or v_part is null then raise exception 'Invalid return line'; end if;
    select coalesce(sum(qty),0), max(rate), max(gst_percent) into v_bought, r, g from purchase_bill_items where bill_id = p_bill and part_id = v_part;
    select coalesce(sum(i.qty),0) into v_back from purchase_bill_items i join purchase_bills x on x.id = i.bill_id where x.parent_id = p_bill and x.kind = 'return' and i.part_id = v_part;
    if q > v_bought - v_back then raise exception 'Return quantity is more than what is left on the bill'; end if;
    select stock into v_stock from parts where id = v_part for update;
    if v_stock < q then raise exception 'Not enough stock to return (have %)', v_stock; end if;
    ti := round(q * r, 2); v_tax := v_tax + ti; v_gst := v_gst + round(ti * coalesce(g,0) / 100, 2);
    insert into purchase_bill_items(bill_id, part_id, description, qty, rate, gst_percent, taxable) values (v_id, v_part, it->>'description', q, r, coalesce(g,0), ti);
    insert into stock_moves(part_id, qty, reason, kind, created_by) values (v_part, -q, 'Purchase return on ' || coalesce(b.vendor_bill_no,''), 'purchase_return', auth.uid());
  end loop;
  update purchase_bills set taxable = v_tax, gst = v_gst, total = v_tax + v_gst, status = 'paid' where id = v_id;
  perform refresh_bill(p_bill);
  return v_id;
end $$;

create or replace function refresh_bill(p_bill uuid) returns void language plpgsql security definer set search_path=public as $$
declare t numeric; ret numeric; paid numeric;
begin
  select total into t from purchase_bills where id = p_bill;
  select coalesce(sum(total),0) into ret from purchase_bills where parent_id = p_bill and kind = 'return';
  select coalesce(sum(amount),0) into paid from vendor_payments where bill_id = p_bill;
  update purchase_bills set status = case when paid >= t - ret then 'paid' when paid > 0 then 'partial' else 'unpaid' end where id = p_bill and kind = 'bill';
end $$;

create or replace function record_vendor_payment(p_vendor uuid, p_bill uuid, p_amount numeric, p_mode text, p_ref text, p_date date default current_date) returns uuid
language plpgsql security definer set search_path=public as $$
declare b purchase_bills; v_id uuid; ret numeric; paid numeric;
begin
  if not has_role('admin','manager','accountant') then raise exception 'You are not allowed to record vendor payments'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'Amount must be above zero'; end if;
  if p_bill is not null then
    select * into b from purchase_bills where id = p_bill and vendor_id = p_vendor and kind = 'bill' for update;
    if b.id is null then raise exception 'Bill not found for this vendor'; end if;
    select coalesce(sum(total),0) into ret from purchase_bills where parent_id = p_bill and kind = 'return';
    select coalesce(sum(amount),0) into paid from vendor_payments where bill_id = p_bill;
    if paid + p_amount > b.total - ret then raise exception 'Payment is more than the bill balance of %', b.total - ret - paid; end if;
  end if;
  insert into vendor_payments(vendor_id, bill_id, amount, mode, reference, paid_on, created_by) values (p_vendor, p_bill, p_amount, p_mode, nullif(p_ref,''), coalesce(p_date, current_date), auth.uid()) returning id into v_id;
  if p_bill is not null then perform refresh_bill(p_bill); end if;
  return v_id;
end $$;
