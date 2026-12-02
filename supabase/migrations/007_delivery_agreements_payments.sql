-- Phase 8: delivery, agreements, payments (refunds, receipts). Made by TAQVION.
alter table payments add column receipt_no text unique;
create table refunds (
  id uuid primary key default gen_random_uuid(), invoice_id uuid not null references invoices(id),
  amount numeric(12,2) not null check (amount > 0), mode text not null, reference text, reason text not null,
  status text not null default 'pending' check (status in ('pending','approved','rejected')),
  requested_by uuid references profiles(id), decided_by uuid references profiles(id), decided_at timestamptz, created_at timestamptz default now()
);
create unique index refund_no_dupes on refunds (invoice_id, mode, reference) where reference is not null;

-- Net paid = verified payments minus approved refunds. Every payment rule below uses this one definition.
create or replace function net_paid(p_invoice uuid) returns numeric language sql stable as $$
  select coalesce((select sum(amount) from payments where invoice_id = p_invoice and verified), 0)
       - coalesce((select sum(amount) from refunds where invoice_id = p_invoice and status = 'approved'), 0) $$;
create view invoice_net_paid with (security_invoker = true) as select id as invoice_id, net_paid(id) as net_paid from invoices;

create or replace function refresh_invoice_status() returns trigger language plpgsql security definer set search_path=public as $$
declare t numeric; v numeric;
begin
  select total into t from invoices where id = new.invoice_id; v := net_paid(new.invoice_id);
  update invoices set status = case when v >= t then 'paid' when v > 0 then 'partial' else 'unpaid' end where id = new.invoice_id and status <> 'cancelled';
  return new;
end $$;
create trigger trg_refund_status after insert or update on refunds for each row execute function refresh_invoice_status();

create or replace function guard_delivery() returns trigger language plpgsql security definer set search_path=public as $$
declare due numeric; paid numeric; minpct numeric;
begin
  if new.status = 'Delivered' and old.status is distinct from 'Delivered' then
    select coalesce(sum(total),0), coalesce(sum(net_paid(id)),0) into due, paid from invoices where job_card_id = new.id and status <> 'cancelled' and kind in ('gst','non_gst');
    select delivery_min_paid_percent into minpct from business_settings where id = 1;
    if new.credit_exception_by is null and (due = 0 or paid < due * minpct / 100) then
      raise exception 'Delivery blocked: verified payment required or authorize a credit exception';
    end if;
    new.delivered_at = now();
  end if; return new;
end $$;

create or replace function cancel_invoice(p_id uuid, p_reason text) returns void language plpgsql security definer set search_path=public as $$
declare i invoices; r invoice_items;
begin
  if not has_role('admin','manager') then raise exception 'Only the owner or manager can cancel documents'; end if;
  if coalesce(p_reason,'') = '' then raise exception 'Enter a reason'; end if;
  select * into i from invoices where id = p_id for update;
  if i.id is null or i.status = 'cancelled' then raise exception 'Document not found or already cancelled'; end if;
  if net_paid(p_id) > 0 then raise exception 'Verified payments exist. Refund them first or issue a credit note'; end if;
  for r in select * from invoice_items where invoice_id = p_id and stock_deducted loop
    insert into stock_moves(part_id, qty, reason, created_by) values (r.part_id, r.qty, 'Invoice cancelled ' || i.invoice_no, auth.uid());
  end loop;
  update invoices set status = 'cancelled', cancel_reason = p_reason where id = p_id;
end $$;

create or replace function complete_car_sale(p_sale uuid, p_exception text default null) returns void
language plpgsql security definer set search_path=public as $$
declare s car_sales; v_tot numeric; v_paid numeric;
begin
  if not has_role('admin','manager','sales','accountant') then raise exception 'Not allowed'; end if;
  select * into s from car_sales where id = p_sale for update;
  if s.id is null or s.status <> 'booked' then raise exception 'Open sale not found'; end if;
  if s.invoice_id is null then raise exception 'Create the sale invoice first'; end if;
  select total into v_tot from invoices where id = s.invoice_id; v_paid := net_paid(s.invoice_id);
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
    if net_paid(s.invoice_id) > 0 then raise exception 'Net verified payments exist. Refund them first in Payments, then cancel'; end if;
    perform cancel_invoice(s.invoice_id, 'Car sale cancelled: ' || p_reason);
  end if;
  perform set_config('app.car_flow','on',true);
  update car_stock set status = 'Available' where id = s.car_id;
  update car_sales set status = 'cancelled', exception_reason = p_reason where id = p_sale;
  perform set_config('app.car_flow','off',true);
end $$;

create or replace function request_refund(p_invoice uuid, p_amount numeric, p_mode text, p_ref text, p_reason text) returns uuid
language plpgsql security definer set search_path=public as $$
declare i invoices; v_pending numeric; v_id uuid;
begin
  if not has_role('admin','manager','accountant') then raise exception 'You are not allowed to request refunds'; end if;
  if coalesce(p_reason,'') = '' then raise exception 'Enter a reason'; end if;
  select * into i from invoices where id = p_invoice for update;
  if i.id is null or i.kind not in ('gst','non_gst','debit_note') or i.status = 'cancelled' then raise exception 'Refunds cannot be made on this document'; end if;
  select coalesce(sum(amount),0) into v_pending from refunds where invoice_id = p_invoice and status = 'pending';
  if p_amount is null or p_amount <= 0 or p_amount > net_paid(p_invoice) - v_pending then raise exception 'Refund is more than the verified amount paid (available: %)', net_paid(p_invoice) - v_pending; end if;
  insert into refunds(invoice_id, amount, mode, reference, reason, requested_by) values (p_invoice, p_amount, p_mode, nullif(p_ref,''), p_reason, auth.uid()) returning id into v_id;
  return v_id;
end $$;

create or replace function decide_refund(p_id uuid, p_approve boolean) returns void language plpgsql security definer set search_path=public as $$
declare r refunds;
begin
  if not has_role('admin','manager') then raise exception 'Only the owner or manager can approve refunds'; end if;
  select * into r from refunds where id = p_id for update;
  if r.id is null or r.status <> 'pending' then raise exception 'Pending refund not found'; end if;
  if p_approve and r.amount > net_paid(r.invoice_id) then raise exception 'Refund is more than the net amount paid'; end if;
  update refunds set status = case when p_approve then 'approved' else 'rejected' end, decided_by = auth.uid(), decided_at = now() where id = p_id;
end $$;

create or replace function ensure_receipt(p_payment uuid) returns text language plpgsql security definer set search_path=public as $$
declare p payments;
begin
  if not has_role('admin','manager','accountant','reception') then raise exception 'Not allowed'; end if;
  select * into p from payments where id = p_payment for update;
  if p.id is null or not p.verified then raise exception 'Receipts are issued for verified payments only'; end if;
  if p.receipt_no is null then update payments set receipt_no = next_doc_no('RCP', fy_label()) where id = p_payment returning receipt_no into p.receipt_no; end if;
  return p.receipt_no;
end $$;

-- Delivery
create table deliveries (
  id uuid primary key default gen_random_uuid(), receipt_no text unique not null, job_card_id uuid unique not null references job_cards(id),
  received_by_name text not null, final_check jsonb not null default '{}', handover_check jsonb not null default '{}', notes text, signature_path text not null,
  delivered_by uuid references profiles(id), delivered_at timestamptz not null default now()
);
create or replace function authorize_credit_exception(p_job uuid, p_reason text) returns void language plpgsql security definer set search_path=public as $$
begin
  if not has_role('admin','manager') then raise exception 'Only the owner or manager can authorize a credit exception'; end if;
  if coalesce(p_reason,'') = '' then raise exception 'Enter a reason'; end if;
  update job_cards set credit_exception_by = auth.uid(), credit_exception_reason = p_reason where id = p_job and status <> 'Delivered';
end $$;
create or replace function complete_delivery(p_job uuid, p_received_by text, p_final jsonb, p_handover jsonb, p_notes text, p_sig text) returns uuid
language plpgsql security definer set search_path=public as $$
declare j job_cards; v_id uuid;
begin
  if not has_role('admin','manager','reception') then raise exception 'You are not allowed to hand over vehicles'; end if;
  select * into j from job_cards where id = p_job for update;
  if j.id is null then raise exception 'Job card not found'; end if;
  if j.status <> 'Ready for Delivery' then raise exception 'The job must be Ready for Delivery first'; end if;
  if coalesce(p_received_by,'') = '' or coalesce(p_sig,'') = '' then raise exception 'Receiver name and customer signature are required'; end if;
  update job_cards set status = 'Delivered' where id = p_job;
  insert into deliveries(receipt_no, job_card_id, received_by_name, final_check, handover_check, notes, signature_path, delivered_by)
  values (next_doc_no('DLV', fy_label()), p_job, p_received_by, coalesce(p_final,'{}'), coalesce(p_handover,'{}'), nullif(p_notes,''), p_sig, auth.uid()) returning id into v_id;
  return v_id;
end $$;

-- Agreements: owner-approved templates, immutable rendered copies, signatures, signed history
create table agreement_templates (
  id uuid primary key default gen_random_uuid(), kind text unique not null, title text not null, body text not null,
  version int not null default 1, approved boolean not null default false, approved_by uuid references profiles(id), approved_at timestamptz, active boolean not null default true
);
create table agreements (
  id uuid primary key default gen_random_uuid(), agreement_no text unique not null, kind text not null, template_version int not null,
  customer_id uuid references customers(id), job_card_id uuid references job_cards(id), car_sale_id uuid references car_sales(id), car_id uuid references car_stock(id),
  party_name text, body text not null, status text not null default 'draft' check (status in ('draft','signed','cancelled')),
  signer_name text, signature_path text, business_signer text, signed_at timestamptz, cancel_reason text, created_by uuid references profiles(id), created_at timestamptz default now()
);
create table agreement_files (
  id uuid primary key default gen_random_uuid(), agreement_id uuid not null references agreements(id) on delete cascade,
  file_name text not null, path text unique not null, kind text not null default 'signed_scan', uploaded_by uuid references profiles(id), created_at timestamptz default now()
);
insert into agreement_templates(kind, title, body) values
('repair_authorization','Vehicle repair authorization', $t$VEHICLE REPAIR AUTHORIZATION
Agreement no: {{agreement_no}}    Date: {{date}}

Customer: {{customer_name}} ({{customer_mobile}})
Vehicle: {{vehicle}}    Registration: {{reg_no}}
Job card: {{job_no}}    Estimated amount: {{amount}}

I authorize {{business_name}} to inspect and repair the vehicle above as described in the job card.

[OWNER: add your terms and conditions here, then approve this template.]$t$),
('estimate_approval','Repair estimate approval', $t$REPAIR ESTIMATE APPROVAL
Agreement no: {{agreement_no}}    Date: {{date}}

Customer: {{customer_name}} ({{customer_mobile}})
Vehicle: {{vehicle}}    Registration: {{reg_no}}    Job card: {{job_no}}
Estimate amount: {{amount}}

I have reviewed and approve the estimate above.

[OWNER: add your terms here, then approve this template.]$t$),
('terms','Customer terms and conditions', $t$CUSTOMER TERMS AND CONDITIONS
Agreement no: {{agreement_no}}    Date: {{date}}
Customer: {{customer_name}} ({{customer_mobile}})

[OWNER: write your terms and conditions here, then approve this template.]$t$),
('vehicle_purchase','Vehicle purchase agreement', $t$VEHICLE PURCHASE AGREEMENT
Agreement no: {{agreement_no}}    Date: {{date}}

Seller: {{seller_name}} ({{seller_mobile}}), {{seller_address}}
Vehicle: {{vehicle}}    Registration: {{reg_no}}    Chassis: {{chassis_no}}    Engine: {{engine_no}}
Purchase price: {{purchase_price}}
Buyer: {{business_name}}

[OWNER: add your purchase terms here, then approve this template.]$t$),
('vehicle_sale','Vehicle sale agreement', $t$VEHICLE SALE AGREEMENT
Agreement no: {{agreement_no}}    Date: {{date}}

Seller: {{business_name}}
Buyer: {{customer_name}} ({{customer_mobile}}), {{customer_address}}
Vehicle: {{vehicle}}    Registration: {{reg_no}}    Chassis: {{chassis_no}}
Sale reference: {{sale_no}}    Net sale price: {{amount}}

[OWNER: add your sale terms here, then approve this template.]$t$),
('delivery_ack','Delivery acknowledgment', $t$DELIVERY ACKNOWLEDGMENT
Agreement no: {{agreement_no}}    Date: {{date}}

I, {{customer_name}}, acknowledge receiving the vehicle {{vehicle}} (registration {{reg_no}}) from {{business_name}} against job card {{job_no}}.

[OWNER: add any further wording here, then approve this template.]$t$),
('payment_ack','Payment acknowledgment', $t$PAYMENT ACKNOWLEDGMENT
Agreement no: {{agreement_no}}    Date: {{date}}

Received from {{customer_name}} the amount of {{amount}} by {{payment_mode}}, reference {{reference}}.
Received by: {{business_name}}

[OWNER: add any further wording here, then approve this template.]$t$);

create or replace function save_template(p_kind text, p_title text, p_body text) returns void language plpgsql security definer set search_path=public as $$
begin
  if not has_role('admin') then raise exception 'Only the owner can edit templates'; end if;
  update agreement_templates set title = p_title, body = p_body, version = version + 1, approved = false, approved_by = null, approved_at = null where kind = p_kind;
end $$;
create or replace function approve_template(p_kind text) returns void language plpgsql security definer set search_path=public as $$
begin
  if not has_role('admin') then raise exception 'Only the owner can approve templates'; end if;
  update agreement_templates set approved = true, approved_by = auth.uid(), approved_at = now() where kind = p_kind;
end $$;

create or replace function create_agreement(p_kind text, p_customer uuid, p_job uuid, p_sale uuid, p_car uuid, p_extra jsonb default '{}') returns uuid
language plpgsql security definer set search_path=public as $$
declare t agreement_templates; ctx jsonb; v_no text; v_id uuid; c customers; b business_settings; j job_cards; veh vehicles; sl car_sales; cs car_stock; pu car_purchases; v_body text; kv record; v_party text; v_est numeric;
begin
  if not has_role('admin','manager','reception','sales','accountant') then raise exception 'Not allowed'; end if;
  select * into t from agreement_templates where kind = p_kind;
  if t.id is null or not t.approved or not t.active then raise exception 'This template is not approved yet. The owner must approve it under Templates'; end if;
  select * into b from business_settings where id = 1;
  v_no := next_doc_no('AGR', fy_label());
  ctx := coalesce(p_extra,'{}'::jsonb) || jsonb_build_object('agreement_no', v_no, 'date', to_char(now() at time zone 'Asia/Kolkata','DD/MM/YYYY'), 'business_name', coalesce(b.business_name,''), 'business_address', coalesce(b.address,''), 'business_gstin', coalesce(b.gstin,''));
  if p_customer is not null then
    select * into c from customers where id = p_customer; if c.id is null then raise exception 'Customer not found'; end if;
    ctx := ctx || jsonb_build_object('customer_name', c.name, 'customer_mobile', c.mobile, 'customer_address', coalesce(c.address,'')); v_party := c.name;
  end if;
  if p_job is not null then
    select * into j from job_cards where id = p_job; if j.id is null then raise exception 'Job card not found'; end if;
    select * into veh from vehicles where id = j.vehicle_id;
    select coalesce(sum(qty * rate),0) into v_est from job_card_parts where job_card_id = p_job;
    v_est := v_est + coalesce((select sum(amount) from job_card_labour where job_card_id = p_job),0);
    ctx := ctx || jsonb_build_object('job_no', j.job_no, 'reg_no', coalesce(veh.reg_no,''), 'vehicle', concat_ws(' ', veh.brand, veh.model, veh.variant, veh.mfg_year::text), 'amount', to_char(v_est,'FM999999990.00'));
  end if;
  if p_sale is not null then
    select * into sl from car_sales where id = p_sale; if sl.id is null or sl.customer_id is distinct from p_customer then raise exception 'Sale not found for this customer'; end if;
    select * into cs from car_stock where id = sl.car_id;
    ctx := ctx || jsonb_build_object('sale_no', sl.sale_no, 'reg_no', coalesce(cs.reg_no,''), 'chassis_no', coalesce(cs.chassis_no,''), 'vehicle', concat_ws(' ', cs.brand, cs.model, cs.variant, cs.year::text), 'amount', to_char(sl.negotiated_price - sl.discount,'FM999999990.00'));
  end if;
  if p_car is not null then
    select * into cs from car_stock where id = p_car; select * into pu from car_purchases where car_id = p_car; if cs.id is null or pu.id is null then raise exception 'Purchased car not found'; end if;
    ctx := ctx || jsonb_build_object('seller_name', pu.seller_name, 'seller_mobile', coalesce(pu.seller_mobile,''), 'seller_address', coalesce(pu.seller_address,''), 'purchase_price', to_char(pu.purchase_price,'FM999999990.00'),
      'reg_no', coalesce(cs.reg_no,''), 'chassis_no', coalesce(cs.chassis_no,''), 'engine_no', coalesce(cs.engine_no,''), 'vehicle', concat_ws(' ', cs.brand, cs.model, cs.variant, cs.year::text)); v_party := pu.seller_name;
  end if;
  v_body := t.body;
  for kv in select key, value from jsonb_each_text(ctx) loop v_body := replace(v_body, '{{' || kv.key || '}}', coalesce(kv.value,'')); end loop;
  insert into agreements(agreement_no, kind, template_version, customer_id, job_card_id, car_sale_id, car_id, party_name, body, created_by)
  values (v_no, p_kind, t.version, p_customer, p_job, p_sale, p_car, v_party, v_body, auth.uid()) returning id into v_id;
  return v_id;
end $$;

create or replace function sign_agreement(p_id uuid, p_signer text, p_sig text, p_business_signer text) returns void language plpgsql security definer set search_path=public as $$
begin
  if not has_role('admin','manager','reception','sales') then raise exception 'Not allowed'; end if;
  if coalesce(p_signer,'') = '' or coalesce(p_sig,'') = '' then raise exception 'Signer name and signature are required'; end if;
  update agreements set status = 'signed', signer_name = p_signer, signature_path = p_sig, business_signer = nullif(p_business_signer,''), signed_at = now() where id = p_id and status = 'draft';
  if not found then raise exception 'Only a draft agreement can be signed'; end if;
end $$;
create or replace function cancel_agreement(p_id uuid, p_reason text) returns void language plpgsql security definer set search_path=public as $$
begin
  if not has_role('admin','manager') then raise exception 'Only the owner or manager can cancel agreements'; end if;
  if coalesce(p_reason,'') = '' then raise exception 'Enter a reason'; end if;
  update agreements set status = 'cancelled', cancel_reason = p_reason where id = p_id and status <> 'cancelled';
end $$;

do $$ declare t text; begin
  foreach t in array array['refunds','deliveries','agreement_templates','agreements','agreement_files'] loop
    execute format('alter table %I enable row level security', t);
    execute format('create trigger trg_audit_%1$s after insert or update or delete on %1$s for each row execute function audit()', t);
  end loop; end $$;
create policy read_refunds on refunds for select using (has_role('admin','manager','accountant','reception'));
create policy read_deliveries on deliveries for select using (has_role('admin','manager','reception','accountant'));
create policy read_templates on agreement_templates for select using (app_role() is not null);
create policy read_agreements on agreements for select using (has_role('admin','manager','reception','sales','accountant'));
create policy read_agr_files on agreement_files for select using (has_role('admin','manager','reception','sales','accountant'));
create policy add_agr_files on agreement_files for insert with check (has_role('admin','manager','reception','sales'));

insert into storage.buckets (id, name, public) values ('signatures','signatures', false), ('agreement-files','agreement-files', false) on conflict do nothing;
create policy sig_read on storage.objects for select using (bucket_id in ('signatures','agreement-files') and has_role('admin','manager','reception','sales','accountant'));
create policy sig_up on storage.objects for insert with check (bucket_id in ('signatures','agreement-files') and has_role('admin','manager','reception','sales'));
create policy sig_del on storage.objects for delete using (bucket_id in ('signatures','agreement-files') and has_role('admin','manager'));
