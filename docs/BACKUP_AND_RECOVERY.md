# Backup and recovery

## What protects your data
1. **Supabase backups (your real protection).** Check Project Settings > Database > Backups. Daily backups and point-in-time recovery depend on your Supabase plan. For a live business, use a plan that includes them, and decide how many days you must be able to go back.
2. **Admin > Backup > Export data** downloads the main business tables as one JSON file. Do it weekly and after big days (month end, year end). Store it in two private places (for example an encrypted drive and a private cloud folder). It does not include uploaded photos and documents or login accounts.
3. **Uploaded files** (customer documents, photos, signatures, agreements) live in Supabase Storage. Backups of the database do not always include them. Periodically download the buckets with the Supabase CLI or dashboard, or ask Supabase support about storage backup for your plan.
4. **Code and settings.** Keep the code in a private Git repository. Keep migration files unchanged.

## Routine
- Daily: nothing manual if Supabase backups are on.
- Weekly: Export data, store two copies.
- Monthly: confirm backups exist in the dashboard. Every quarter, do a restore test on a SEPARATE test project, never on live.
- Month end: export the GST, outstanding and profit reports as CSV and keep them with your accountant's records.

## If something goes wrong
- **A wrong entry:** do not delete. Cancel the document or issue a credit note, so the audit trail stays complete. Admin > Audit log shows who changed what and when.
- **Data lost or corrupted:** stop staff from using the app. In Supabase, restore from a backup or point in time into a NEW project first, check it, then switch the app's two environment variables to it.
- **Staff account misuse or a lost phone:** Staff > Deactivate (blocks access at once). Then Admin > Security > Sign out of all devices if needed.
- **Owner password lost:** use Forgot password on the sign in page. Keep the owner email account itself secured with two step verification.
- **Suspected key leak:** in Supabase rotate the API keys, update the two environment variables, redeploy, and redeploy the function.

## Restoring from the JSON export
The export is for reference and emergency rebuilds, not one click restore. Restoring from it needs a developer to load the tables in the order of the migrations, with triggers handled carefully. Prefer Supabase backups for real recovery.
