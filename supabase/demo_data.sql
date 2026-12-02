-- DEMO DATA ONLY. Run in the Supabase SQL editor on a test project, never on live records.
-- Everything is marked DEMO so supabase/demo_cleanup.sql can remove it.
insert into customers(name, mobile, address) values ('DEMO Customer One','9000000001','Demo address'),('DEMO Customer Two','9000000002','Demo address');
insert into vehicles(customer_id, reg_no, brand, model, mfg_year, fuel) select id, 'DEMO0001', 'Maruti', 'Swift', 2018, 'Petrol' from customers where name = 'DEMO Customer One';
insert into vehicles(customer_id, reg_no, brand, model, mfg_year, fuel) select id, 'DEMO0002', 'Hyundai', 'i20', 2020, 'Diesel' from customers where name = 'DEMO Customer Two';
insert into vendors(name, contact) values ('DEMO Vendor', 'Demo contact');
insert into parts(sku, name, category, purchase_price, selling_price, gst_percent, min_stock) values ('DEMO-1','DEMO Oil filter','Filters',150,250,18,5),('DEMO-2','DEMO Brake pad','Brakes',300,500,18,4),('DEMO-3','DEMO Engine oil 1L','Oils',350,550,18,10);
insert into stock_moves(part_id, qty, reason, kind) select id, 20, 'Opening stock', 'opening' from parts where sku like 'DEMO-%';
