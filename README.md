# Salman Motors ERP
Made by TAQVION. React (Vite) PWA frontend, Supabase (Postgres, Auth, Storage, Edge Function) backend.

Start with docs/SETUP_AND_DEPLOYMENT.md.

## Documentation
- docs/SETUP_AND_DEPLOYMENT.md: Supabase setup, deploy, first run checklist
- docs/STAFF_GUIDE.md: day to day use by role
- docs/BACKUP_AND_RECOVERY.md: backups, restore, incidents
- docs/TESTING_REPORT.md: what was tested, results, known gaps, owner test checklist

## Layout
- supabase/migrations: 001 to 008, run in order, once each
- supabase/functions/admin-users: owner-only staff account function
- supabase/seed_owner.sql: makes your first user the owner admin
- supabase/demo_data.sql and demo_cleanup.sql: practice data, kept apart from live records
- supabase/tests: local database tests
- src: the app screens, public: PWA files, vercel.json and netlify.toml: hosting settings

Security: the service role key never goes in the app. Permissions are enforced by Row Level Security in the database.
