-- Phase 3: customer documents, private storage, vehicle uniqueness. Made by TAQVION.
create table customer_documents (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references customers(id) on delete cascade,
  doc_type text not null, file_name text not null, path text not null unique,
  uploaded_by uuid references profiles(id), created_at timestamptz default now()
);
alter table customer_documents enable row level security;
create policy read_cdocs on customer_documents for select using (app_role() is not null);
create policy write_cdocs on customer_documents for insert with check (has_role('admin','manager','reception','sales'));
create policy delete_cdocs on customer_documents for delete using (has_role('admin','manager'));
create trigger trg_audit_customer_documents after insert or update or delete on customer_documents for each row execute function audit();

-- One registration number per vehicle record (ownership change = update customer_id)
create unique index vehicles_reg_unique on vehicles (upper(reg_no)) where reg_no is not null and reg_no <> '';

-- Private bucket for customer files
insert into storage.buckets (id, name, public) values ('customer-docs','customer-docs', false) on conflict do nothing;
create policy cdocs_read on storage.objects for select using (bucket_id = 'customer-docs' and app_role() is not null);
create policy cdocs_upload on storage.objects for insert with check (bucket_id = 'customer-docs' and has_role('admin','manager','reception','sales'));
create policy cdocs_delete on storage.objects for delete using (bucket_id = 'customer-docs' and has_role('admin','manager'));
