# Setup and deployment (Salman Motors ERP, made by TAQVION)

## 1. Supabase project
1. Create a project at supabase.com. Choose a region close to Gujarat (for example Mumbai) and a strong database password. Store it in a password manager.
2. SQL Editor: run these files in order, each once, and stop if any shows an error:
   `supabase/migrations/001_core_schema.sql` through `008_reports_staff_security.sql`.
3. Authentication > Providers > Email: turn OFF "Allow new users to sign up". Keep "Confirm email" as you prefer.
4. Authentication > Users > Add user: create the owner account (real email, strong unique password).
5. SQL Editor: edit `supabase/seed_owner.sql` with that email and run it. This makes the owner the only admin.
6. Authentication > URL Configuration: set Site URL to your live app address and add it to Redirect URLs (needed for password reset emails).
7. Storage: the migrations create the private buckets (customer-docs, job-photos, car-docs, signatures, agreement-files). Confirm none is public.
8. Staff function: install the Supabase CLI, run `supabase login`, `supabase link --project-ref YOUR_REF`, then `supabase functions deploy admin-users`. Supabase supplies the keys to the function. Never put the service role key in the app or in `.env`.

## 2. Run locally
```
cp .env.example .env     # fill VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY (Project Settings > API)
npm install
npm run dev
```
## 3. Production deploy
The app builds to static files: `npm run build` creates `dist/`. Any static host works.
- **Vercel:** import the repository. Framework Vite. Add the two VITE_ variables in Project Settings > Environment Variables. `vercel.json` already holds the routing and security headers.
- **Netlify:** same two variables. `netlify.toml` is included.
- After the first deploy, open the live address, sign in as the owner, and finish the first-run checklist below.
- If you use a custom domain, update the Site URL and Redirect URLs in step 1.6 and the `connect-src` list only if you move away from supabase.co addresses.

## 4. First-run checklist (owner)
1. Settings: business name, address, phone, GSTIN, GST state code, invoice prefix, financial year start month, delivery payment percentage, payment modes.
2. Agreements > Templates: add your own terms to each template, have them reviewed, then approve. Nothing can be generated until you approve.
3. Staff > Add staff for each employee with the right role. Ask them to use Forgot password to set their own password.
4. Edit the default checklists if needed: `src/Workshop.jsx` (inspection, accessories) and `src/Delivery.jsx` (final inspection, keys and documents).
5. Ask your accountant to confirm GST rates, HSN/SAC codes, the used-car tax treatment, and the report formulas before relying on them.
6. Add the business logo: not built yet (see the known gaps in docs/TESTING_REPORT.md).

## 5. Demo data
`supabase/demo_data.sql` adds clearly marked DEMO rows for practice on a TEST project. `supabase/demo_cleanup.sql` removes them. Do not run either on your live project unless you accept DEMO rows appearing in live lists.

## 6. Updating later
Back up first (docs/BACKUP_AND_RECOVERY.md). New database changes arrive as a new numbered migration file: run it once in the SQL editor, then deploy the new app version.
