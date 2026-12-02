-- Phase 5: GST / non-GST billing, estimates, payments. Made by TAQVION.
alter table customers add column gstin text;
alter table business_settings add column payment_modes text[] default array['Cash','UPI','Bank Transfer','Card'];
alter table invoices
  add column bill_name text, add column bill_address text, add column bill_gstin text, add column bill_mobile text,
  add column tax_mode text not null default 'gst' check (tax_mode in ('gst','none')),
  add column supply_type text not null default 'intra' check (supply_type in ('intra','inter')),
  add column revision int not null default 1, add column revises_id uuid references invoices(id), add column parent_id uuid references invoices(id),
  add column approval_status text not null default 'pending' check (approval_status in ('pending','approved','rejected')),
  add column notes text, add column due_date date, add column cancel_reason text;
alter table invoice_items add column taxable numeric(12,2) not null default 0, add column stock_deducted boolean not null default false;

-- All billing writes go through the functions below, never directly from the browser
drop policy write_invoices on invoices; drop policy write_items on invoice_items;
drop policy write_payments on payments; drop policy verify_payments on payments;

create or replace function create_invoice(p_kind text, p_customer uuid, p_job uuid, p_items jsonb, p_discount numeric default 0,
  p_supply text default 'intra', p_tax_mode text default 'gst', p_notes text default null, p_due date default null,
  p_parent uuid default null, p_revises uuid default null) returns uuid
language plpgsql security definer set search_path=public as $$
declare c customers; it jsonb; v_id uuid; v_no text; v_rev int := 1; mode text; gross numeric := 0; disc numeric; f numeric;
  ti numeric; t numeric; v_taxable numeric := 0; v_tax numeric := 0; v_sgst numeric := 0; v_cgst numeric := 0; v_igst numeric := 0;
  old invoices; pfx text; v_part uuid; v_ded boolean; v_stock numeric; q numeric;
begin
  if p_kind not in ('gst','non_gst','estimate','credit_note','debit_note') then raise exception 'Invalid document type'; end if;
  if p_kind = 'estimate' then if not has_role('admin','manager','accountant','reception') then raise exception 'Not allowed'; end if;
  elsif not has_role('admin','manager','accountant') then raise exception 'You are not allowed to create this document'; end if;
  if p_supply not in ('intra','inter') then raise exception 'Invalid supply type'; end if;
  select * into c from customers where id = p_customer; if c.id is null then raise exception 'Customer not found'; end if;
  if p_items is null or jsonb_array_length(p_items) = 0 then raise exception 'Add at least one line item'; end if;
  if p_kind = 'credit_note' and p_parent is null then raise exception 'A credit note needs the original invoice'; end if;
  mode := case p_kind when 'gst' then 'gst' when 'non_gst' then 'none' else p_tax_mode end;
  for it in select * from jsonb_array_elements(p_items) loop
    if coalesce((it->>'qty')::numeric,0) <= 0 or coalesce((it->>'rate')::numeric,-1) < 0 or coalesce(it->>'description','') = '' then raise exception 'Each line needs a description, quantity above zero and a rate'; end if;
    gross := gross + (it->>'qty')::numeric * (it->>'rate')::numeric;
  end loop;
  disc := least(greatest(coalesce(p_discount,0),0), gross);
  f := case when gross = 0 then 1 else (gross - disc) / gross end;
  if p_revises is not null then
    select * into old from invoices where id = p_revises for update;
    if old.id is null or old.kind <> 'estimate' or old.approval_status = 'approved' or old.status = 'cancelled' then raise exception 'Only an open estimate can be revised'; end if;
    v_rev := old.revision + 1; v_no := regexp_replace(old.invoice_no, '-R\d+$', '') || '-R' || v_rev;
  else
    select coalesce(nullif(invoice_prefix,''),'INV') into pfx from business_settings where id = 1;
    v_no := next_doc_no(case p_kind when 'gst' then pfx when 'non_gst' then 'NGB' when 'estimate' then 'EST' when 'credit_note' then 'CN' else 'DN' end, fy_label());
  end if;
  insert into invoices(invoice_no, kind, customer_id, job_card_id, bill_name, bill_address, bill_gstin, bill_mobile, tax_mode, supply_type, discount, revision, revises_id, parent_id, notes, due_date, created_by)
  values (v_no, p_kind, c.id, p_job, c.name, c.address, c.gstin, c.mobile, mode, p_supply, disc, v_rev, p_revises, p_parent, p_notes, p_due, auth.uid()) returning id into v_id;
  for it in select * from jsonb_array_elements(p_items) loop
    q := (it->>'qty')::numeric; ti := round(q * (it->>'rate')::numeric * f, 2);
    t := case when mode = 'gst' then round(ti * coalesce((it->>'gst_percent')::numeric,0) / 100, 2) else 0 end;
    v_part := nullif(it->>'part_id','')::uuid; v_ded := coalesce((it->>'deduct')::boolean,false) and v_part is not null and p_kind in ('gst','non_gst');
    if v_ded then
      select stock into v_stock from parts where id = v_part for update;
      if v_stock is null or v_stock < q then raise exception 'Not enough stock for %', it->>'description'; end if;
      insert into stock_moves(part_id, qty, reason, created_by) values (v_part, -q, 'Counter sale ' || v_no, auth.uid());
    end if;
    insert into invoice_items(invoice_id, description, hsn_sac, qty, rate, gst_percent, part_id, taxable, stock_deducted)
    values (v_id, it->>'description', nullif(it->>'hsn_sac',''), q, (it->>'rate')::numeric, case when mode='gst' then coalesce((it->>'gst_percent')::numeric,0) else 0 end, v_part, ti, v_ded);
    v_taxable := v_taxable + ti; v_tax := v_tax + t;
  end loop;
  if p_supply = 'intra' then v_sgst := round(v_tax / 2, 2); v_cgst := v_tax - v_sgst; else v_igst := v_tax; end if;
  update invoices set taxable = v_taxable, cgst = v_cgst, sgst = v_sgst, igst = v_igst, total = v_taxable + v_tax where id = v_id;
  if p_revises is not null then update invoices set status = 'cancelled', cancel_reason = 'Revised as ' || v_no where id = p_revises; end if;
  return v_id;
end $$;

create or replace function record_payment(p_invoice uuid, p_amount numeric, p_mode text, p_ref text) returns uuid
language plpgsql security definer set search_path=public as $$
declare i invoices; v_sum numeric; v_id uuid;
begin
  if not has_role('admin','manager','accountant','reception') then raise exception 'You are not allowed to record payments'; end if;
  select * into i from invoices where id = p_invoice for update;
  if i.id is null or i.kind not in ('gst','non_gst','debit_note') or i.status = 'cancelled' then raise exception 'Payments cannot be added to this document'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'Amount must be above zero'; end if;
  select coalesce(sum(amount),0) into v_sum from payments where invoice_id = p_invoice;
  if v_sum + p_amount > i.total then raise exception 'Payment exceeds the balance of %', i.total - v_sum; end if;
  insert into payments(invoice_id, amount, mode, reference, created_by) values (p_invoice, p_amount, p_mode, nullif(p_ref,''), auth.uid()) returning id into v_id;
  return v_id;
end $$;

create or replace function verify_payment(p_id uuid) returns void language plpgsql security definer set search_path=public as $$
begin
  if not has_role('admin','manager','accountant') then raise exception 'Only accounts staff can verify payments'; end if;
  update payments set verified = true, verified_by = auth.uid(), verified_at = now() where id = p_id and not verified;
end $$;

create or replace function refresh_invoice_status() returns trigger language plpgsql security definer set search_path=public as $$
declare t numeric; v numeric;
begin
  select total into t from invoices where id = new.invoice_id;
  select coalesce(sum(amount),0) into v from payments where invoice_id = new.invoice_id and verified;
  update invoices set status = case when v >= t then 'paid' when v > 0 then 'partial' else 'unpaid' end where id = new.invoice_id and status <> 'cancelled';
  return new;
end $$;
create trigger trg_pay_status after insert or update on payments for each row execute function refresh_invoice_status();

create or replace function cancel_invoice(p_id uuid, p_reason text) returns void language plpgsql security definer set search_path=public as $$
declare i invoices; r invoice_items;
begin
  if not has_role('admin','manager') then raise exception 'Only the owner or manager can cancel documents'; end if;
  if coalesce(p_reason,'') = '' then raise exception 'Enter a reason'; end if;
  select * into i from invoices where id = p_id for update;
  if i.id is null or i.status = 'cancelled' then raise exception 'Document not found or already cancelled'; end if;
  if exists (select 1 from payments where invoice_id = p_id and verified) then raise exception 'Verified payments exist. Issue a credit note instead'; end if;
  for r in select * from invoice_items where invoice_id = p_id and stock_deducted loop
    insert into stock_moves(part_id, qty, reason, created_by) values (r.part_id, r.qty, 'Invoice cancelled ' || i.invoice_no, auth.uid());
  end loop;
  update invoices set status = 'cancelled', cancel_reason = p_reason where id = p_id;
end $$;

create or replace function set_estimate_status(p_id uuid, p_status text) returns void language plpgsql security definer set search_path=public as $$
declare i invoices;
begin
  if not has_role('admin','manager','accountant','reception') then raise exception 'Not allowed'; end if;
  if p_status not in ('approved','rejected') then raise exception 'Invalid status'; end if;
  select * into i from invoices where id = p_id for update;
  if i.id is null or i.kind <> 'estimate' or i.status = 'cancelled' then raise exception 'Open estimate not found'; end if;
  update invoices set approval_status = p_status where id = p_id;
  if p_status = 'approved' and i.job_card_id is not null then update job_cards set approval_status = 'approved', approval_note = 'Estimate ' || i.invoice_no || ' approved' where id = i.job_card_id; end if;
end $$;
