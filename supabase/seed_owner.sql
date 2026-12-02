-- 1) Supabase Dashboard > Authentication > Users > Add user (owner, strong password).
-- 2) Turn off "Allow new users to sign up" under Authentication > Providers > Email.
-- 3) Run once, replacing the email:
insert into profiles(id, full_name, role)
select id, 'Owner', 'admin' from auth.users where email = 'OWNER_EMAIL_HERE';
