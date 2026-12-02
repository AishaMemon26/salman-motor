-- Phase 7: car purchase, car stock, car sales. Made by TAQVION.
alter table car_stock add column colour text, add column fuel text, add column inspection_notes text, add column insurance_expiry date, add column puc_expiry date;
create unique index car_reg_unique on car_stock (upper(reg_no)) where reg_no is not null and reg_no <> '';
create unique index car_chassis_unique on car_stock (upper(chassis_no)) where chassis_no is not null and chassis_no <> '';

-- Reserved and Sold status, and purchase price, change only through the functions below
create or replace function guard_car() returns trigger language plpgsql as $$
begin
  if coalesce(current_setting('app.car_flow', true),'off') <> 'on' then
    if tg_op = 'INSERT' and new.status in ('Reserved','Sold') then raise exception 'Reserved and Sold are set by the sales process'; end if;
    if tg_op = 'UPDATE' then
      if new.status is distinct from old.status and (new.status in ('Reserved','Sold') or old.status in ('Reserved','Sold')) then raise exception 'Reserved and Sold are set by the sales process'; end if;
      if new.purchase_price is distinct from old.purchase_price then raise exception 'Purchase price is fixed by the purchase record'; end if;
    end if;
  end if; return new;
end $$;
create trigger trg_guard_car before insert or update on car_stock for each row execute function guard_car();

create table car_purchases (
  id uuid primary key default gen_random_uuid(), car_id uuid unique not null references car_stock(id) on delete cascade,
  seller_name text not null, seller_mobile text, seller_address text, seller_id_proof text,
  purchase_price numeric(12,2) not null check (purchase_price >= 0), purchase_date date not null default current_date, transfer_note text,
  created_by uuid references profiles(id), created_at timestamptz default now()
);
create table car_purchase_payments (
  id uuid primary key default gen_random_uuid(), purchase_id uuid not null references car_purchases(id) on delete cascade,
  amount numeric(12,2) not null check (amount > 0), mode text not null, reference text, paid_on date not null default current_date,
  created_by uuid references profiles(id), created_at timestamptz default now()
);
create unique index car_pay_no_dupes on car_purchase_payments (purchase_id, mode, reference) where reference is not null;
create table car_documents (
  id uuid primary key default gen_random_uuid(), car_id uuid not null references car_stock(id) on delete cascade,
  doc_type text not null, file_name text not null, path text unique not null, uploaded_by uuid references profiles(id), created_at timestamptz default now()
);
create table car_expenses (
  id uuid primary key default gen_random_uuid(), car_id uuid not null references car_stock(id) on delete cascade,
  description text not null, amount numeric(12,2) not null check (amount >= 0), spent_on date not null default current_date,
  created_by uuid references profiles(id), created_at timestamptz default now()
);
create table car_sales (
  id uuid primary key default gen_random_uuid(), sale_no text unique not null, car_id uuid not null references car_stock(id), customer_id uuid not null references customers(id),
  selling_price numeric(12,2) not null, negotiated_price numeric(12,2) not null check (negotiated_price >= 0), discount numeric(12,2) not null default 0, additional_charges numeric(12,2) not null default 0,
  invoice_id uuid references invoices(id), delivery_date date,
  rc_transfer_status text not null default 'Pending' check (rc_transfer_status in ('Pending','Documents submitted','Applied','Completed')), rc_transfer_note text, insurance_note text,
  status text not null default 'booked' check (status in ('booked','sold','cancelled')), exception_reason text,
  created_by uuid references profiles(id), created_at timestamptz default now()
);
create unique index one_active_sale_per_car on car_sales (car_id) where status in ('booked','sold');
create table sale_installments (
  id uuid primary key default gen_random_uuid(), sale_id uuid not null references car_sales(id) on delete cascade,
  due_date date not null, amount numeric(12,2) not null check (amount > 0), note text
);

do $$ declare t text; begin
  foreach t in array array['car_purchases','car_purchase_payments','car_documents','car_expenses','car_sales','sale_installments'] loop
    execute format('alter table %I enable row level security', t);
    execute format('create policy read_%1$s on %1$s for select using (has_role(''admin'',''manager'',''accountant'',''sales''))', t);
    execute format('create trigger trg_audit_%1$s after insert or update or delete on %1$s for each row execute function audit()', t);
  end loop; end $$;
create policy add_car_docs on car_documents for insert with check (has_role('admin','manager','sales'));
create policy del_car_docs on car_documents for delete using (has_role('admin','manager'));
create policy write_car_exp on car_expenses for all using (has_role('admin','manager','accountant','sales')) with check (has_role('admin','manager','accountant','sales'));

insert into storage.buckets (id, name, public) values ('car-docs','car-docs', false) on conflict do nothing;
create policy cardocs_read on storage.objects for select using (bucket_id = 'car-docs' and has_role('admin','manager','accountant','sales'));
create policy cardocs_up on storage.objects for insert with check (bucket_id = 'car-docs' and has_role('admin','manager','sales'));
create policy cardocs_del on storage.objects for delete using (bucket_id = 'car-docs' and has_role('admin','manager'));

create or replace function create_car_purchase(p_car jsonb, p_seller jsonb) returns uuid
language plpgsql security definer set search_path=public as $$
declare v_car uuid; v_price numeric := (p_seller->>'purchase_price')::numeric;
begin
  if not has_role('admin','manager','sales') then raise exception 'You are not allowed to record car purchases'; end if;
  if coalesce(p_seller->>'seller_name','') = '' then raise exception 'Enter the seller name'; end if;
  if v_price is null or v_price < 0 then raise exception 'Enter the purchase price'; end if;
  insert into car_stock(reg_no, brand, model, variant, year, chassis_no, engine_no, odometer, colour, fuel, inspection_notes, insurance_expiry, puc_expiry, selling_price, purchase_price, purchased_on, status)
  values (upper(nullif(p_car->>'reg_no','')), p_car->>'brand', p_car->>'model', nullif(p_car->>'variant',''), nullif(p_car->>'year','')::int, upper(nullif(p_car->>'chassis_no','')), nullif(p_car->>'engine_no',''),
    nullif(p_car->>'odometer','')::int, nullif(p_car->>'colour',''), nullif(p_car->>'fuel',''), nullif(p_car->>'inspection_notes',''), nullif(p_car->>'insurance_expiry','')::date, nullif(p_car->>'puc_expiry','')::date,
    nullif(p_car->>'selling_price','')::numeric, v_price, coalesce(nullif(p_seller->>'purchase_date','')::date, current_date), 'Under Inspection') returning id into v_car;
  insert into car_purchases(car_id, seller_name, seller_mobile, seller_address, seller_id_proof, purchase_price, purchase_date, transfer_note, created_by)
  values (v_car, p_seller->>'seller_name', nullif(p_seller->>'seller_mobile',''), nullif(p_seller->>'seller_address',''), nullif(p_seller->>'seller_id_proof',''), v_price,
    coalesce(nullif(p_seller->>'purchase_date','')::date, current_date), nullif(p_seller->>'transfer_note',''), auth.uid());
  return v_car;
end $$;

create or replace function record_car_purchase_payment(p_purchase uuid, p_amount numeric, p_mode text, p_ref text, p_date date default current_date) returns uuid
language plpgsql security definer set search_path=public as $$
declare pr car_purchases; v_paid numeric; v_id uuid;
begin
  if not has_role('admin','manager','accountant') then raise exception 'You are not allowed to record purchase payments'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'Amount must be above zero'; end if;
  select * into pr from car_purchases where id = p_purchase for update; if pr.id is null then raise exception 'Purchase not found'; end if;
  select coalesce(sum(amount),0) into v_paid from car_purchase_payments where purchase_id = p_purchase;
  if v_paid + p_amount > pr.purchase_price then raise exception 'Payment is more than the balance of %', pr.purchase_price - v_paid; end if;
  insert into car_purchase_payments(purchase_id, amount, mode, reference, paid_on, created_by) values (p_purchase, p_amount, p_mode, nullif(p_ref,''), coalesce(p_date,current_date), auth.uid()) returning id into v_id;
  return v_id;
end $$;

create or replace function create_car_sale(p_car uuid, p_customer uuid, p_selling numeric, p_negotiated numeric, p_discount numeric, p_additional numeric, p_delivery date, p_schedule jsonb default '[]') returns uuid
language plpgsql security definer set search_path=public as $$
declare v_status text; v_id uuid; it jsonb;
begin
  if not has_role('admin','manager','sales') then raise exception 'You are not allowed to create car sales'; end if;
  if p_negotiated is null or p_negotiated < 0 or coalesce(p_discount,0) < 0 or coalesce(p_discount,0) > p_negotiated then raise exception 'Check the negotiated price and discount'; end if;
  select status into v_status from car_stock where id = p_car for update;
  if v_status is distinct from 'Available' then raise exception 'Only Available cars can be sold (current status: %)', coalesce(v_status,'not found'); end if;
  insert into car_sales(sale_no, car_id, customer_id, selling_price, negotiated_price, discount, additional_charges, delivery_date, created_by)
  values (next_doc_no('SALE', fy_label()), p_car, p_customer, coalesce(p_selling,p_negotiated), p_negotiated, coalesce(p_discount,0), coalesce(p_additional,0), p_delivery, auth.uid()) returning id into v_id;
  for it in select * from jsonb_array_elements(coalesce(p_schedule,'[]'::jsonb)) loop
    insert into sale_installments(sale_id, due_date, amount, note) values (v_id, (it->>'due_date')::date, (it->>'amount')::numeric, nullif(it->>'note',''));
  end loop;
  perform set_config('app.car_flow','on',true); update car_stock set status = 'Reserved' where id = p_car; perform set_config('app.car_flow','off',true);
  return v_id;
end $$;

-- The sale invoice reuses the billing engine, so numbering, tax and payments behave the same everywhere
create or replace function create_sale_invoice(p_sale uuid, p_kind text, p_gst numeric, p_hsn text, p_supply text) returns uuid
language plpgsql security definer set search_path=public as $$
declare s car_sales; c car_stock; v_items jsonb; v_inv uuid;
begin
  if not has_role('admin','manager','accountant') then raise exception 'Only accounts staff can create the sale invoice'; end if;
  if p_kind not in ('gst','non_gst') then raise exception 'Choose GST or non-GST'; end if;
  select * into s from car_sales where id = p_sale for update;
  if s.id is null or s.status <> 'booked' then raise exception 'Open sale not found'; end if;
  if s.invoice_id is not null then raise exception 'This sale already has an invoice'; end if;
  select * into c from car_stock where id = s.car_id;
  v_items := jsonb_build_array(jsonb_build_object('description', concat_ws(' ', 'Vehicle:', c.brand, c.model, c.variant, c.year::text, 'Reg', c.reg_no, 'Chassis', c.chassis_no), 'hsn_sac', p_hsn, 'qty', 1, 'rate', s.negotiated_price, 'gst_percent', coalesce(p_gst,0)));
  if s.additional_charges > 0 then v_items := v_items || jsonb_build_array(jsonb_build_object('description', 'Additional charges', 'hsn_sac', p_hsn, 'qty', 1, 'rate', s.additional_charges, 'gst_percent', coalesce(p_gst,0))); end if;
  v_inv := create_invoice(p_kind, s.customer_id, null, v_items, s.discount, p_supply, 'gst', 'Car sale ' || s.sale_no, null, null, null);
  update car_sales set invoice_id = v_inv where id = p_sale;
  return v_inv;
end $$;

create or replace function update_sale_tracking(p_sale uuid, p_rc text, p_rc_note text, p_ins_note text, p_delivery date) returns void
language plpgsql security definer set search_path=public as $$
begin
  if not has_role('admin','manager','sales') then raise exception 'Not allowed'; end if;
  update car_sales set rc_transfer_status = p_rc, rc_transfer_note = nullif(p_rc_note,''), insurance_note = nullif(p_ins_note,''), delivery_date = p_delivery where id = p_sale and status <> 'cancelled';
end $$;

create or replace function complete_car_sale(p_sale uuid, p_exception text default null) returns void
language plpgsql security definer set search_path=public as $$
declare s car_sales; v_tot numeric; v_paid numeric;
begin
  if not has_role('admin','manager','sales','accountant') then raise exception 'Not allowed'; end if;
  select * into s from car_sales where id = p_sale for update;
  if s.id is null or s.status <> 'booked' then raise exception 'Open sale not found'; end if;
  if s.invoice_id is null then raise exception 'Create the sale invoice first'; end if;
  select total into v_tot from invoices where id = s.invoice_id;
  select coalesce(sum(amount),0) into v_paid from payments where invoice_id = s.invoice_id and verified;
  if v_paid < v_tot and (coalesce(p_exception,'') = '' or not has_role('admin','manager')) then
    raise exception 'Cannot complete: verified payment is required, or the owner or manager must authorize a credit exception with a reason';
  end if;
  perform set_config('app.car_flow','on',true);
  update car_stock set status = 'Sold' where id = s.car_id;
  update car_sales set status = 'sold', exception_reason = case when v_paid < v_tot then p_exception end, delivery_date = coalesce(delivery_date, current_date) where id = p_sale;
  perform set_config('app.car_flow','off',true);
end $$;

create or replace function cancel_car_sale(p_sale uuid, p_reason text) returns void
language plpgsql security definer set search_path=public as $$
declare s car_sales;
begin
  if not has_role('admin','manager') then raise exception 'Only the owner or manager can cancel a sale'; end if;
  if coalesce(p_reason,'') = '' then raise exception 'Enter a reason'; end if;
  select * into s from car_sales where id = p_sale for update;
  if s.id is null or s.status <> 'booked' then raise exception 'Only an open sale can be cancelled'; end if;
  if s.invoice_id is not null then
    if exists (select 1 from payments where invoice_id = s.invoice_id and verified) then raise exception 'Verified payments exist. Refunds are handled in the payments phase'; end if;
    perform cancel_invoice(s.invoice_id, 'Car sale cancelled: ' || p_reason);
  end if;
  perform set_config('app.car_flow','on',true);
  update car_stock set status = 'Available' where id = s.car_id;
  update car_sales set status = 'cancelled', exception_reason = p_reason where id = p_sale;
  perform set_config('app.car_flow','off',true);
end $$;
