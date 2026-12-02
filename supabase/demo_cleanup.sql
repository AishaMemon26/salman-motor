-- Removes only rows created by demo_data.sql. Does not touch real records.
-- If you also created job cards or invoices for DEMO customers while testing, delete those first in the app (cancel them) or extend this script.
delete from stock_moves where part_id in (select id from parts where sku like 'DEMO-%');
delete from parts where sku like 'DEMO-%';
delete from vehicles where reg_no like 'DEMO%';
delete from vendors where name like 'DEMO %';
delete from customers where name like 'DEMO %';
