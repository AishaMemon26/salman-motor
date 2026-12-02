\set ON_ERROR_STOP 0
insert into auth.users(email) values ('admin@t'),('manager@t'),('reception@t'),('accountant@t'),('mechanic@t'),('sales@t');
insert into profiles(id, full_name, role) select id, split_part(email,'@',1), split_part(email,'@',1) from auth.users;
update business_settings set business_name='Test Motors', invoice_prefix='INV' where id=1;
create table results(n serial, label text, ok boolean, detail text); create table ctx(k text primary key, v text);
create function chk(l text, c boolean, d text default null) returns void language plpgsql as $$ begin insert into results(label,ok,detail) values (l, coalesce(c,false), d); end $$;
create function put(k_ text, v_ text) returns void language sql as $$ insert into ctx values (k_, v_) on conflict (k) do update set v = v_ $$;
create function get(k_ text) returns text language sql as $$ select v from ctx where k = k_ $$;
create function act(p text) returns void language plpgsql as $$ begin perform set_config('request.jwt.claim.sub', (select id::text from auth.users where email = p||'@t'), false); end $$;
create function errs(q text) returns text language plpgsql as $$ begin execute q; return null; exception when others then return sqlerrm; end $$;
grant all on all tables in schema public to authenticated; grant all on all sequences in schema public to authenticated; grant execute on all functions in schema public to authenticated; grant select on auth.users to authenticated;
set role authenticated;

select act('reception');
do $$ declare c uuid; v uuid; j uuid; j2 uuid; begin
 insert into customers(name,mobile) values ('Ravi','9876543210') returning id into c;
 insert into vehicles(customer_id,reg_no,brand,model) values (c,'GJ09AB1234','Maruti','Swift') returning id into v;
 j := create_job_card(c, v, 'Brake noise'); j2 := create_job_card(c, v, 'Second job');
 perform put('c',c::text); perform put('v',v::text); perform put('j',j::text); perform put('j2',j2::text);
 perform chk('job number format JOB/FY/00001', (select job_no from job_cards where id=j) ~ '^JOB/20[0-9]{2}-[0-9]{2}/00001$', (select job_no from job_cards where id=j));
 perform chk('duplicate vehicle reg blocked', errs(format('insert into vehicles(customer_id,reg_no) values (%L,''gj09ab1234'')',c)) like '%duplicate%');
end $$;

select act('accountant');
do $$ declare p uuid; begin
 insert into parts(sku,name,purchase_price,selling_price,gst_percent,hsn,stock,min_stock) values ('BP-1','Brake pad',300,500,18,'8708',99,2) returning id into p;
 perform put('p',p::text);
 perform chk('new part stock forced to zero', (select stock from parts where id=p)=0);
 perform adjust_stock(p, 10, 'opening', null);
 perform chk('opening stock 10', (select stock from parts where id=p)=10);
 perform chk('direct stock edit blocked', errs(format('update parts set stock = 50 where id = %L', p)) like '%only change through stock movements%');
 perform chk('adjust below zero blocked', errs(format('select adjust_stock(%L,-20,''adjustment'',''x'')',p)) like '%below zero%');
end $$;

select act('mechanic');
do $$ declare p uuid := get('p')::uuid; j uuid := get('j')::uuid; r uuid; begin
 perform use_part(j,p,3); perform chk('use 3 parts, stock 7', (select stock from parts where id=p)=7);
 perform chk('overuse blocked', errs(format('select use_part(%L,%L,20)',j,p)) like '%in stock%');
 select id into r from job_card_parts where job_card_id=j; perform remove_part(r); perform chk('return part restores stock to 10', (select stock from parts where id=p)=10);
 perform use_part(j,p,2); perform chk('use 2, stock 8', (select stock from parts where id=p)=8);
 insert into job_card_labour(job_card_id,description,amount,created_by) values (j,'Brake service',1000, auth.uid());
 update job_cards set status='Ready for Delivery' where id=j;
 perform chk('completed_at set on Ready', (select completed_at is not null from job_cards where id=j));
 perform chk('status history recorded', (select count(*) from job_status_history where job_card_id=j)=1);
 perform chk('mechanic cannot hand over', errs(format('select complete_delivery(%L,''X'',''{}'',''{}'',null,''p'')',j)) like '%not allowed%');
end $$;

select act('reception');
do $$ declare j uuid := get('j')::uuid; begin
 perform chk('delivery blocked with no invoice', errs(format('select complete_delivery(%L,''Ravi'',''{}'',''{}'',null,''s.png'')',j)) like '%Delivery blocked%');
 perform chk('reception cannot create GST invoice', errs(format('select create_invoice(''gst'',%L,%L,''[{"description":"x","qty":1,"rate":10}]''::jsonb)',get('c'),j)) like '%not allowed%');
end $$;

select act('accountant');
do $$ declare c uuid := get('c')::uuid; j uuid := get('j')::uuid; p uuid := get('p')::uuid; inv uuid; i invoices; begin
 inv := create_invoice('gst', c, j, jsonb_build_array(jsonb_build_object('description','Brake pad','qty',2,'rate',500,'gst_percent',18,'part_id',p),jsonb_build_object('description','Brake service','qty',1,'rate',1000,'gst_percent',18)), 100, 'intra','gst',null,null,null,null);
 select * into i from invoices where id=inv; perform put('inv',inv::text);
 perform chk('GST taxable 1900', i.taxable=1900, i.taxable::text); perform chk('CGST 171', i.cgst=171); perform chk('SGST 171', i.sgst=171); perform chk('IGST 0', i.igst=0); perform chk('total 2242', i.total=2242, i.total::text);
 perform chk('invoice number format', i.invoice_no ~ '^INV/20[0-9]{2}-[0-9]{2}/00001$', i.invoice_no);
 perform chk('job-linked invoice does not deduct stock again', (select stock from parts where id=p)=8);
end $$;

do $$ declare e uuid; begin e := create_invoice('estimate', get('c')::uuid, null, jsonb_build_array(jsonb_build_object('description','x','qty',1,'rate',1900,'gst_percent',18)),0,'inter','gst',null,null,null,null); perform chk('inter-state uses IGST only', (select igst=342 and cgst=0 and sgst=0 and total=2242 from invoices where id=e)); end $$;

select act('reception');
do $$ declare inv uuid := get('inv')::uuid; j uuid := get('j')::uuid; p1 uuid; p2 uuid; d uuid; begin
 p1 := record_payment(inv, 1000, 'UPI', 'UTR1');
 perform chk('unverified payment leaves invoice unpaid', (select status from invoices where id=inv)='unpaid');
 perform chk('duplicate payment reference blocked', errs(format('select record_payment(%L,100,''UPI'',''UTR1'')',inv)) like '%duplicate%');
 perform chk('overpayment blocked', errs(format('select record_payment(%L,5000,''Cash'',null)',inv)) like '%exceeds%');
 perform chk('reception cannot verify', errs(format('select verify_payment(%L)',p1)) like '%accounts staff%');
 perform chk('delivery still blocked, payment unverified', errs(format('select complete_delivery(%L,''Ravi'',''{}'',''{}'',null,''s.png'')',j)) like '%Delivery blocked%');
 perform put('p1',p1::text);
end $$;
select act('accountant'); select verify_payment(get('p1')::uuid);
do $$ begin perform chk('verified part payment gives partial', (select status from invoices where id=get('inv')::uuid)='partial'); end $$;
select act('reception');
do $$ declare inv uuid := get('inv')::uuid; j uuid := get('j')::uuid; p2 uuid; d uuid; begin
 perform chk('delivery blocked at 1000 of 2242', errs(format('select complete_delivery(%L,''Ravi'',''{}'',''{}'',null,''s.png'')',j)) like '%Delivery blocked%');
 p2 := record_payment(inv, 1242, 'Cash', null); perform put('p2',p2::text);
end $$;
select act('accountant'); select verify_payment(get('p2')::uuid);
select act('reception');
do $$ declare inv uuid := get('inv')::uuid; j uuid := get('j')::uuid; d uuid; begin
 perform chk('fully verified gives paid', (select status from invoices where id=inv)='paid');
 d := complete_delivery(j,'Ravi','{"clean":true}','{"keys":true}','ok','delivery/s.png');
 perform chk('delivery completes and job Delivered', (select status from job_cards where id=j)='Delivered');
 perform chk('delivery receipt number', (select receipt_no from deliveries where id=d) ~ '^DLV/');
 perform chk('second delivery of same job blocked', errs(format('select complete_delivery(%L,''Ravi'',''{}'',''{}'',null,''s.png'')',j)) is not null);
end $$;

select act('mechanic');
do $$ begin perform chk('delivered job locked for parts', errs(format('select use_part(%L,%L,1)',get('j'),get('p'))) like '%locked%'); end $$;
select act('accountant');
do $$ declare inv uuid := get('inv')::uuid; r uuid; begin
 perform chk('accountant can request refund', request_refund(inv,500,'UPI','R1','Part returned') is not null);
 select id into r from refunds where invoice_id=inv; perform put('r',r::text);
 perform chk('accountant cannot approve refund', errs(format('select decide_refund(%L,true)',r)) like '%owner or manager%');
 perform chk('refund above net paid blocked', errs(format('select request_refund(%L,5000,''UPI'',''R2'',''x'')',inv)) like '%more than%');
end $$;
select act('admin'); select decide_refund(get('r')::uuid, true);
do $$ declare inv uuid := get('inv')::uuid; begin
 perform chk('net paid after refund 1742', net_paid(inv)=1742, net_paid(inv)::text);
 perform chk('invoice back to partial after refund', (select status from invoices where id=inv)='partial');
end $$;

select act('mechanic'); update job_cards set status='Ready for Delivery' where id=get('j2')::uuid;
select act('reception');
do $$ declare j2 uuid := get('j2')::uuid; begin
 perform chk('reception cannot authorize exception', errs(format('select authorize_credit_exception(%L,''x'')',j2)) like '%owner or manager%');
 perform chk('job 2 blocked, no invoice', errs(format('select complete_delivery(%L,''Ravi'',''{}'',''{}'',null,''s2.png'')',j2)) like '%Delivery blocked%');
end $$;
select act('admin'); select authorize_credit_exception(get('j2')::uuid,'Trusted customer');
select act('reception');
do $$ begin perform complete_delivery(get('j2')::uuid,'Ravi','{}','{}',null,'s2.png'); perform chk('delivery with owner credit exception works', (select status from job_cards where id=get('j2')::uuid)='Delivered'); end $$;

select act('accountant');
do $$ declare c uuid := get('c')::uuid; p uuid := get('p')::uuid; n uuid; begin
 n := create_invoice('non_gst', c, null, jsonb_build_array(jsonb_build_object('description','Brake pad counter','qty',2,'rate',500,'part_id',p,'deduct',true)),0,'intra','gst',null,null,null,null);
 perform put('n',n::text); perform chk('counter sale deducts stock to 6', (select stock from parts where id=p)=6);
 perform chk('non-GST has no tax', (select total=1000 and cgst=0 from invoices where id=n));
 perform chk('accountant cannot cancel', errs(format('select cancel_invoice(%L,''x'')',n)) like '%owner or manager%');
end $$;
select act('admin'); select cancel_invoice(get('n')::uuid,'Test cancel');
do $$ begin perform chk('cancel restores stock to 8', (select stock from parts where id=get('p')::uuid)=8); end $$;

select act('accountant');
do $$ declare v uuid; b uuid; rt uuid; p uuid := get('p')::uuid; pay uuid; begin
 insert into vendors(name,gstin) values ('Auto Parts Co','24AAAAA0000A1Z5') returning id into v;
 b := create_purchase_bill(v,'B-100',current_date,null,jsonb_build_array(jsonb_build_object('description','Brake pad','qty',5,'rate',310,'gst_percent',18,'part_id',p)));
 perform chk('purchase bill adds stock to 13', (select stock from parts where id=p)=13); perform chk('purchase price updated', (select purchase_price from parts where id=p)=310);
 perform chk('bill total 1829', (select total from purchase_bills where id=b)=1829, (select total::text from purchase_bills where id=b));
 perform chk('duplicate vendor bill number blocked', errs(format('select create_purchase_bill(%L,''b-100'',current_date,null,''[{"description":"x","qty":1,"rate":1}]''::jsonb)',v)) like '%duplicate%');
 rt := create_purchase_return(b, jsonb_build_array(jsonb_build_object('part_id',p,'qty',2,'description','Brake pad')));
 perform chk('return reduces stock to 11', (select stock from parts where id=p)=11);
 perform chk('return above billed quantity blocked', errs(format('select create_purchase_return(%L,%L::jsonb)',b,jsonb_build_array(jsonb_build_object('part_id',p,'qty',4,'description','x'))::text)) like '%left on the bill%');
 perform chk('vendor overpayment blocked', errs(format('select record_vendor_payment(%L,%L,5000,''Cash'',null)',v,b)) like '%more than%');
 pay := record_vendor_payment(v,b,500,'UPI','V1'); perform chk('vendor part payment gives partial', (select status from purchase_bills where id=b)='partial');
 perform put('v',v::text);
end $$;

select act('sales');
do $$ declare car uuid; s uuid; begin
 car := create_car_purchase('{"reg_no":"gj01xx9999","brand":"Hyundai","model":"i20","year":"2019","selling_price":"500000"}','{"seller_name":"Seller One","purchase_price":"400000"}');
 perform put('car',car::text);
 perform chk('car registration stored upper case', (select reg_no from car_stock where id=car)='GJ01XX9999');
 perform chk('duplicate car registration blocked', errs('select create_car_purchase(''{"reg_no":"GJ01XX9999","brand":"a","model":"b"}'',''{"seller_name":"x","purchase_price":"1"}'')') like '%duplicate%');
 perform chk('selling a car before Available blocked', errs(format('select create_car_sale(%L,%L,500000,480000,0,0,null)',car,get('c'))) like '%Only Available%');
 update car_stock set status='Available' where id=car;
 perform chk('direct Sold status blocked', errs(format('update car_stock set status=''Sold'' where id=%L',car)) like '%sales process%');
 perform chk('direct purchase price edit blocked', errs(format('update car_stock set purchase_price=1 where id=%L',car)) like '%fixed by the purchase%');
 s := create_car_sale(car, get('c')::uuid, 500000, 480000, 5000, 2000, null, '[]'); perform put('s',s::text);
 perform chk('sale reserves car', (select status from car_stock where id=car)='Reserved');
 perform chk('second sale of same car blocked', errs(format('select create_car_sale(%L,%L,1,1,0,0,null)',car,get('c'))) like '%Only Available%');
end $$;
select act('accountant');
do $$ declare s uuid := get('s')::uuid; i uuid; begin
 i := create_sale_invoice(s,'non_gst',0,null,'intra'); perform chk('sale invoice total 477000', (select total from invoices where id=i)=477000, (select total::text from invoices where id=i));
 perform chk('second sale invoice blocked', errs(format('select create_sale_invoice(%L,''non_gst'',0,null,''intra'')',s)) like '%already has%');
 insert into car_expenses(car_id,description,amount) values (get('car')::uuid,'Polish',20000);
end $$;
select act('sales');
do $$ begin perform chk('sale cannot complete unpaid', errs(format('select complete_car_sale(%L,null)',get('s'))) like '%Cannot complete%');
 perform chk('sales role cannot authorize credit exception', errs(format('select complete_car_sale(%L,''x'')',get('s'))) like '%Cannot complete%'); end $$;
select act('admin'); select complete_car_sale(get('s')::uuid,'Settled offline');
do $$ begin perform chk('owner exception completes sale, car Sold', (select status from car_stock where id=get('car')::uuid)='Sold' and (select status from car_sales where id=get('s')::uuid)='sold'); end $$;

select act('reception');
do $$ declare a uuid; begin
 perform chk('agreement blocked until template approved', errs(format('select create_agreement(''terms'',%L,null,null,null)',get('c'))) like '%not approved%');
 perform chk('reception cannot approve template', errs('select approve_template(''terms'')') like '%owner can%');
end $$;
select act('admin'); select save_template('terms','Terms','Customer: {{customer_name}} on {{date}} no {{agreement_no}}'); select approve_template('terms');
select act('reception');
do $$ declare a uuid; begin
 a := create_agreement('terms', get('c')::uuid, null,null,null); perform put('a',a::text);
 perform chk('agreement placeholders filled', (select body from agreements where id=a) like 'Customer: Ravi on %' and (select body from agreements where id=a) not like '%{{%', (select body from agreements where id=a));
 perform sign_agreement(a,'Ravi','agreement/sig.png','Staff');
 perform chk('signed status', (select status from agreements where id=a)='signed');
 perform chk('cannot sign twice', errs(format('select sign_agreement(%L,''R'',''p'',null)',a)) like '%draft%');
 perform chk('reception cannot cancel agreement', errs(format('select cancel_agreement(%L,''x'')',a)) like '%owner or manager%');
end $$;

select act('accountant'); insert into expenses(category,amount) values ('Rent',1000);
do $$ declare s jsonb; begin
 s := report_summary(current_date-1, current_date+1);
 perform chk('report net sales excl GST 478900', (s->>'net_sales_taxable')::numeric=478900, s->>'net_sales_taxable');
 perform chk('report repair income 1900', (s->>'repair_income')::numeric=1900); perform chk('report parts sales 950', (s->>'parts_sales')::numeric=950); perform chk('report labour 950', (s->>'labour_income')::numeric=950);
 perform chk('report car cost sold 420000', (s->>'car_cost_sold')::numeric=420000, s->>'car_cost_sold'); perform chk('report purchases 930', (s->>'purchases')::numeric=930, s->>'purchases');
 perform chk('report profit 56970', (s->>'net_profit')::numeric=56970, s->>'net_profit');
 perform chk('report customer outstanding 477500', (select balance from report_customer_outstanding() where customer_id=get('c')::uuid)=477500);
 perform chk('report series returns rows', (select count(*) from report_series(current_date-1,current_date+1,'day'))>=1);
end $$;

select act('mechanic');
do $$ begin
 perform chk('mechanic denied reports', errs('select report_summary(current_date,current_date)') like '%Not allowed%');
 perform chk('mechanic sees no invoices', (select count(*) from invoices)=0); perform chk('mechanic sees no audit log', (select count(*) from audit_log)=0);
 perform chk('mechanic sees no payments', (select count(*) from payments)=0);
end $$;
select act('sales'); do $$ begin perform chk('sales cannot read vendors', (select count(*) from vendors)=0); perform chk('sales cannot read payments', (select count(*) from payments)=0); end $$;
select act('admin');
do $$ begin
 perform chk('last admin cannot be deactivated', errs('update profiles set active=false where role=''admin''') like '%one active admin%');
 perform chk('cannot promote to admin via app', errs('update profiles set role=''admin'' where role=''manager''') like '%Supabase dashboard%');
 perform chk('audit log has invoice entries', (select count(*) from audit_log where table_name='invoices')>0);
 perform chk('audit log has payment entries', (select count(*) from audit_log where table_name='payments')>0);
 perform chk('audit log has refund entries', (select count(*) from audit_log where table_name='refunds')>0);
 perform chk('admin can update profile role', (update profiles set role='reception' where role='manager' returning true) is not null);
end $$;
reset role;
select count(*) filter (where ok) as passed, count(*) filter (where not ok) as failed, count(*) as total from results;
select n, label, detail from results where not ok order by n;
