# Testing report (Salman Motors ERP)

Be clear about what this report is: it covers what I could run in my own environment. It is not a substitute for testing on your live Supabase project, your devices and your printers.

## 1. What was tested and the result
**Database logic, run for real on PostgreSQL 16 with Row Level Security on, acting as each role (owner, manager, reception, accountant, mechanic, sales). All eight migrations ran with no errors, and 88 of 88 checks passed** (`supabase/tests`). Supabase's auth and storage tables were replaced by small stand-ins, so this is a close model of Supabase, not Supabase itself.

| Area | What was checked |
|---|---|
| Numbering | Job, invoice, delivery numbers follow the financial year format; duplicate vehicle registration blocked |
| Stock | New parts start at zero; direct stock edits blocked; opening stock, use in job, return to stock, over-use blocked, counter sale deducts, cancel restores, purchase adds, vendor return reduces, cannot go below zero |
| GST maths | Taxable 1900, CGST 171, SGST 171, total 2242 on a discounted mixed invoice; inter-state gives IGST only; non-GST has no tax |
| Payments | Unverified payment does not count; duplicate reference and overpayment blocked; only accounts staff verify; partial and paid status follow verified money |
| Delivery rule | Blocked with no invoice, with unverified payment, and with partial payment; allowed when fully verified; owner credit exception works; reception cannot authorize one; delivered jobs are locked; mechanics cannot hand over |
| Refunds | Accountant requests, only owner or manager approves, cannot exceed paid amount, net paid and invoice status update |
| Vendors | Duplicate bill number blocked, return limited to billed quantity, overpayment blocked, status follows payments |
| Cars | Duplicate registration blocked; Sold, Reserved and purchase price cannot be edited directly; one active sale per car; sale invoice total; sale cannot complete unpaid; owner exception completes it |
| Agreements | Blocked until the owner approves the template; placeholders filled; sign once; only owner or manager can cancel |
| Reports | Net sales, repair, parts, labour income, car cost, purchases, profit and customer outstanding all matched hand calculations |
| Access control | Mechanic and sales cannot read data outside their role; mechanics denied reports; last admin cannot be removed; nobody can be promoted to admin in the app; audit log records invoices, payments, refunds |

Two of my own test lines were wrong on the first run (a same-statement visibility quirk, and the wrong acting role). The system behaved correctly. I fixed the test lines and re-ran on a clean database: 88 of 88.

**Also checked:** the app compiles for production with no errors; the demo seed adds 2 customers and 60 units of stock and the cleanup removes them to zero.

## 2. What was NOT tested (please do this before going live)
- The migrations and function on a real Supabase project.
- The `admin-users` Edge Function. It has not been run at all, only written.
- The screens in a browser, on desktop, tablet and mobile phones. No click-through testing was done.
- Print layouts (A4, A5, thermal 80mm) on your actual printers, and label printing on your label printer and scanner.
- Password reset emails, the idle sign out, file uploads and the signature pad on real devices.
- Speed with large data, and many users at once.
- Accountant review of GST treatment, HSN/SAC, used-car tax and the profit formula.

## 3. Owner test checklist (about an hour, on a TEST project with demo data)
1. Sign in as owner. Fill Settings. Approve one template. Add a staff user of each role; sign in as each and confirm menus match the guide.
2. Reception: add customer and vehicle, create a job, add photos. Mechanic: use two parts, add labour, mark Ready for Delivery. Check stock went down.
3. Accountant: create a GST invoice from the job; confirm amounts by hand. Record a payment as reception, try Delivery (must be refused), verify it, then complete delivery with a signature. Print the receipt.
4. Refund part of a payment, approve as owner, check the invoice status.
5. Record a purchase bill, a return and a vendor payment; check stock and the vendor ledger.
6. Record a car purchase, make it Available, sell it, invoice it, verify payment, complete the sale; check profit in Reports.
7. Create and sign an agreement; upload a scanned copy.
8. Reports: export a GST report to CSV, open it in Excel; print one to PDF.
9. Repeat steps 2, 3 and 5 on a mobile phone. Install the app from the browser menu.
10. Deactivate a staff user and confirm they are locked out immediately.
11. Run a data export and a restore test on a separate project.

## 4. Coverage of your 17 modules
| Module | Status |
|---|---|
| 1 Dashboard | Built (daily, weekly, monthly, yearly) |
| 2 Customers | Built |
| 3 Job card | Built, checklists are my defaults |
| 4 Estimates and work orders | Built; PDF through browser print; WhatsApp through prefilled link |
| 5 GST and non-GST billing | Built; email through your mail app. Not built: amount in words, round-off, server-sent email |
| 6 WhatsApp | PARTIAL: prefilled links only. No Business API, no message history |
| 7 Delivery | Built |
| 8 Car purchase and sales | Built |
| 9 Car stock | Built (insurance and PUC alerts) |
| 10 Spare parts | Built (Code 128 labels) |
| 11 Vendors | Built |
| 12 Agreements | Built; the legal wording is yours to add and approve |
| 13 Payments | Built; the optional payment gateway is not |
| 14 Staff | Built; permissions are fixed per role, not editable |
| 15 Reports | Built; Excel is a CSV file |
| 16 Admin and security | Built; backup is an export plus Supabase backups |
| 17 Settings | PARTIAL: business details, GSTIN, numbering, financial year, delivery rule, payment modes. Missing: logo upload, printer settings, WhatsApp settings, business hours |

## 5. Known gaps and limits
- No logo on invoices yet, and no logo upload.
- WhatsApp Business API and message history are not built.
- Offline use: the app shell may open offline, but no business data is available offline, on purpose.
- The attachments you mentioned (forms, invoice samples, logo, stock records) never arrived, so layouts are standard ones, not copies of your forms.
- The GST, TDS-style or e-invoice rules beyond basic CGST, SGST and IGST are not covered.
