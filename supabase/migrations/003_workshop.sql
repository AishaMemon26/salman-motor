-- Phase 4: workshop job cards. Made by TAQVION.
alter table job_cards
  add column odometer_in int, add column repair_instructions text,
  add column approval_status text not null default 'pending' check (approval_status in ('pending','approved','rejected')),
  add column approval_note text, add column approved_at timestamptz;

create table job_card_parts (
  id uuid primary key default gen_random_uuid(),
  job_card_id uuid not null references job_cards(id) on delete cascade,
  part_id uuid not null references parts(id),
  qty numeric(10,2) not null check (qty > 0), rate numeric(12,2) not null,
  created_by uuid references profiles(id), created_at timestamptz default now()
);
create table job_card_labour (
  id uuid primary key default gen_random_uuid(),
  job_card_id uuid not null references job_cards(id) on delete cascade,
  description text not null, amount numeric(12,2) not null check (amount >= 0),
  created_by uuid references profiles(id), created_at timestamptz default now()
);
create table job_card_photos (
  id uuid primary key default gen_random_uuid(),
  job_card_id uuid not null references job_cards(id) on delete cascade,
  kind text not null check (kind in ('intake','damage','final')), path text unique not null, file_name text,
  uploaded_by uuid references profiles(id), created_at timestamptz default now()
);
create table job_status_history (
  id bigserial primary key, job_card_id uuid not null references job_cards(id) on delete cascade,
  from_status text, to_status text not null, changed_by uuid, at timestamptz default now()
);

create or replace function fy_label() returns text language sql stable as $$
  select case when extract(month from (now() at time zone 'Asia/Kolkata')) >= coalesce((select fy_start_month from business_settings where id=1),4)
    then to_char(now() at time zone 'Asia/Kolkata','YYYY') || '-' || to_char((now() at time zone 'Asia/Kolkata') + interval '1 year','YY')
    else to_char((now() at time zone 'Asia/Kolkata') - interval '1 year','YYYY') || '-' || to_char(now() at time zone 'Asia/Kolkata','YY') end $$;

create or replace function create_job_card(p_customer uuid, p_vehicle uuid, p_complaint text) returns uuid
language plpgsql security definer set search_path=public as $$
declare v_id uuid;
begin
  if not has_role('admin','manager','reception') then raise exception 'You are not allowed to create job cards'; end if;
  insert into job_cards(job_no, customer_id, vehicle_id, complaint, created_by)
  values (next_doc_no('JOB', fy_label()), p_customer, p_vehicle, p_complaint, auth.uid()) returning id into v_id;
  return v_id;
end $$;

-- Atomic parts usage: locks the part row, checks stock, records usage and deducts stock
create or replace function use_part(p_job uuid, p_part uuid, p_qty numeric) returns void
language plpgsql security definer set search_path=public as $$
declare v_rate numeric; v_stock numeric; v_status text;
begin
  if not has_role('admin','manager','mechanic','accountant') then raise exception 'You are not allowed to use parts'; end if;
  if p_qty is null or p_qty <= 0 then raise exception 'Quantity must be greater than zero'; end if;
  select status into v_status from job_cards where id = p_job;
  if v_status is null then raise exception 'Job card not found'; end if;
  if v_status = 'Delivered' then raise exception 'This job is delivered and locked'; end if;
  select selling_price, stock into v_rate, v_stock from parts where id = p_part for update;
  if v_stock is null then raise exception 'Part not found'; end if;
  if v_stock < p_qty then raise exception 'Only % in stock', v_stock; end if;
  insert into job_card_parts(job_card_id, part_id, qty, rate, created_by) values (p_job, p_part, p_qty, coalesce(v_rate,0), auth.uid());
  insert into stock_moves(part_id, qty, reason, job_card_id, created_by) values (p_part, -p_qty, 'Used in job card', p_job, auth.uid());
end $$;

create or replace function remove_part(p_row uuid) returns void
language plpgsql security definer set search_path=public as $$
declare r job_card_parts; v_status text;
begin
  if not has_role('admin','manager','mechanic','accountant') then raise exception 'You are not allowed to change parts'; end if;
  select * into r from job_card_parts where id = p_row for update;
  if r.id is null then raise exception 'Row not found'; end if;
  select status into v_status from job_cards where id = r.job_card_id;
  if v_status = 'Delivered' then raise exception 'This job is delivered and locked'; end if;
  insert into stock_moves(part_id, qty, reason, job_card_id, created_by) values (r.part_id, r.qty, 'Returned from job card', r.job_card_id, auth.uid());
  delete from job_card_parts where id = p_row;
end $$;

-- Status history and timestamps (before the delivery gate trigger runs separately)
create or replace function track_job() returns trigger language plpgsql security definer set search_path=public as $$
begin
  if new.status is distinct from old.status then
    insert into job_status_history(job_card_id, from_status, to_status, changed_by) values (new.id, old.status, new.status, auth.uid());
    if new.status = 'Ready for Delivery' then new.completed_at = now(); end if;
  end if;
  if new.approval_status = 'approved' and old.approval_status <> 'approved' then new.approved_at = now(); end if;
  return new;
end $$;
create trigger trg_track_job before update on job_cards for each row execute function track_job();

do $$ declare t text; begin
  foreach t in array array['job_card_parts','job_card_labour','job_card_photos','job_status_history'] loop
    execute format('alter table %I enable row level security', t);
  end loop;
  foreach t in array array['job_card_parts','job_card_labour','job_card_photos'] loop
    execute format('create trigger trg_audit_%1$s after insert or update or delete on %1$s for each row execute function audit()', t);
  end loop; end $$;

create policy read_mechanics on profiles for select using (app_role() is not null and role = 'mechanic');
create policy read_jparts on job_card_parts for select using (app_role() is not null);
create policy read_labour on job_card_labour for select using (app_role() is not null);
create policy write_labour on job_card_labour for all using (has_role('admin','manager','mechanic')) with check (has_role('admin','manager','mechanic'));
create policy read_jphotos on job_card_photos for select using (app_role() is not null);
create policy add_jphotos on job_card_photos for insert with check (has_role('admin','manager','reception','mechanic'));
create policy del_jphotos on job_card_photos for delete using (has_role('admin','manager'));
create policy read_hist on job_status_history for select using (app_role() is not null);

insert into storage.buckets (id, name, public) values ('job-photos','job-photos', false) on conflict do nothing;
create policy jphotos_read on storage.objects for select using (bucket_id = 'job-photos' and app_role() is not null);
create policy jphotos_up on storage.objects for insert with check (bucket_id = 'job-photos' and has_role('admin','manager','reception','mechanic'));
create policy jphotos_del on storage.objects for delete using (bucket_id = 'job-photos' and has_role('admin','manager'));
