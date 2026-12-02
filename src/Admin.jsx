import { useEffect, useState } from 'react'
import { supabase } from './supabase'
import { dt, iso, istStart, istEnd, fetchAll } from './util'

const TABLES = ['customers', 'vehicles', 'job_cards', 'job_card_parts', 'job_card_labour', 'invoices', 'invoice_items', 'payments', 'refunds', 'parts', 'stock_moves', 'vendors', 'purchase_orders', 'purchase_order_items', 'purchase_bills', 'purchase_bill_items', 'vendor_payments', 'car_stock', 'car_purchases', 'car_purchase_payments', 'car_sales', 'sale_installments', 'car_expenses', 'deliveries', 'agreements', 'expenses', 'attendance', 'business_settings', 'profiles']
const AUDITED = ['customers', 'vehicles', 'job_cards', 'invoices', 'invoice_items', 'payments', 'refunds', 'parts', 'vendors', 'purchase_bills', 'vendor_payments', 'car_stock', 'car_purchases', 'car_sales', 'deliveries', 'agreements', 'expenses', 'business_settings', 'profiles']
const MATRIX = [
  ['Customers', 'All staff', 'Owner, manager, reception, sales'], ['Vehicles', 'All staff', 'Owner, manager, reception'], ['Job cards', 'All staff', 'Create: owner, manager, reception. Update: also mechanic'],
  ['Invoices and estimates', 'Owner, manager, reception, accountant, sales', 'Invoices: owner, manager, accountant. Estimates: also reception'], ['Customer payments', 'Owner, manager, accountant, reception', 'Record: all four. Verify: owner, manager, accountant'],
  ['Refunds', 'Owner, manager, accountant, reception', 'Request: owner, manager, accountant. Approve: owner, manager'], ['Spare parts', 'All staff', 'Edit and adjust: owner, manager, accountant. Use in job: also mechanic'],
  ['Vendors and purchasing', 'Owner, manager, accountant', 'Owner, manager, accountant'], ['Car stock and purchases', 'Owner, manager, accountant, sales', 'Owner, manager, sales. Seller payments: owner, manager, accountant'],
  ['Car sales', 'Owner, manager, accountant, sales', 'Create: owner, manager, sales. Invoice: owner, manager, accountant'], ['Delivery', 'All staff', 'Hand over: owner, manager, reception. Credit exception: owner, manager'],
  ['Agreements', 'Owner, manager, reception, sales, accountant', 'Create and sign: owner, manager, reception, sales. Templates: owner only'], ['Reports and expenses', 'Owner, manager, accountant', 'Owner, manager, accountant'],
  ['Staff and attendance', 'Owner, manager', 'Accounts: owner only. Attendance marking: owner, manager'], ['Audit log, backup, settings', 'Owner', 'Owner']]

function Audit() {
  const [t, setT] = useState(''), [a, setA] = useState(''), [from, setFrom] = useState(iso(new Date(Date.now() - 7 * 864e5))), [to, setTo] = useState(iso(new Date())), [rows, setRows] = useState([]), [names, setNames] = useState({}), [more, setMore] = useState(false), [err, setErr] = useState('')
  async function load(reset) {
    let q = supabase.from('audit_log').select('*').gte('at', istStart(from)).lte('at', istEnd(to)).order('at', { ascending: false }).limit(200); if (t) q = q.eq('table_name', t); if (a) q = q.eq('action', a)
    if (!reset && rows.length) q = q.lt('at', rows[rows.length - 1].at)
    const { data, error } = await q; if (error) return setErr(error.message); setErr(''); setRows(reset ? data : [...rows, ...data]); setMore(data.length === 200)
    const p = await supabase.from('profiles').select('id,full_name'); setNames(Object.fromEntries((p.data || []).map(x => [x.id, x.full_name])))
  }
  useEffect(() => { load(true) }, [t, a, from, to])
  return (<div><div className="row"><select value={t} onChange={e => setT(e.target.value)}><option value="">All tables</option>{AUDITED.map(x => <option key={x}>{x}</option>)}</select><select value={a} onChange={e => setA(e.target.value)}><option value="">All actions</option>{['INSERT', 'UPDATE', 'DELETE'].map(x => <option key={x}>{x}</option>)}</select>
    <input type="date" value={from} onChange={e => setFrom(e.target.value)} /><input type="date" value={to} onChange={e => setTo(e.target.value)} /></div>{err && <p className="err">{err}</p>}
    <table><thead><tr><th>When</th><th>Who</th><th>Table</th><th>Action</th><th>Change</th></tr></thead><tbody>{rows.map(r => <tr key={r.id}><td>{dt(r.at)}</td><td>{names[r.actor] || (r.actor ? 'Unknown' : 'System')}</td><td>{r.table_name}</td><td>{r.action}</td>
      <td><details><summary>View</summary><pre className="agr">{JSON.stringify({ before: r.old_row, after: r.new_row }, null, 1)}</pre></details></td></tr>)}{!rows.length && <tr><td colSpan="5" className="muted">No entries for these filters.</td></tr>}</tbody></table>
    {more && <button className="ghost" onClick={() => load(false)}>Load more</button>}</div>)
}

function Backup() {
  const [msg, setMsg] = useState(''), [busy, setBusy] = useState(false)
  async function run() {
    setBusy(true); const out = { exported_at: new Date().toISOString(), tables: {} }
    try { for (const t of TABLES) { setMsg(`Reading ${t}...`); out.tables[t] = await fetchAll((a, b) => supabase.from(t).select('*').range(a, b)) }
      const x = document.createElement('a'); x.href = URL.createObjectURL(new Blob([JSON.stringify(out)], { type: 'application/json' })); x.download = `salman-motors-export-${iso(new Date())}.json`; x.click(); setMsg('Export downloaded.')
    } catch (e) { setMsg('Export stopped: ' + (e.message || e)) } setBusy(false)
  }
  return (<div className="panel"><h3>Data export</h3><p>Downloads the main business tables as one JSON file. Keep it somewhere safe and private.</p><p className="muted">This is a convenience copy. It does not include uploaded photos and documents, or login accounts. Your real protection is Supabase's own backups: check your plan's backup and point-in-time recovery options in the Supabase dashboard, and test a restore.</p>
    <button onClick={run} disabled={busy}>Export data</button><p>{msg}</p></div>)
}

function Security() {
  return (<div className="panel"><h3>Security</h3><button onClick={async () => { await supabase.auth.signOut({ scope: 'global' }) }}>Sign out of all devices</button>
    <ul><li>Staff are signed out automatically after 30 minutes without activity.</li><li>Passwords are never stored in this app. Staff reset their own password from the sign in page using an emailed link.</li><li>The service role key lives only inside the admin-users function on Supabase, never in the browser.</li>
      <li>Every table has Row Level Security. Permissions are enforced in the database, so hiding a menu item is only a convenience.</li><li>Check in the Supabase dashboard (Authentication, Providers, Email) that new sign ups stay turned off.</li><li>Deactivating a staff member blocks their access straight away and bans their login.</li></ul></div>)
}

export default function Admin() {
  const [tab, setTab] = useState('audit')
  return (<div><h2>Admin</h2><div className="row">{[['audit', 'Audit log'], ['perm', 'Permissions'], ['backup', 'Backup'], ['sec', 'Security']].map(([k, l]) => <button key={k} className={tab === k ? '' : 'ghost'} onClick={() => setTab(k)}>{l}</button>)}</div>
    {tab === 'audit' && <Audit />}{tab === 'backup' && <Backup />}{tab === 'sec' && <Security />}
    {tab === 'perm' && <><p className="muted">Who can do what, as enforced in the database. This table reflects the current rules.</p><div className="scroll"><table><thead><tr><th>Area</th><th>Can view</th><th>Can change</th></tr></thead><tbody>{MATRIX.map(r => <tr key={r[0]}><td>{r[0]}</td><td>{r[1]}</td><td>{r[2]}</td></tr>)}</tbody></table></div></>}</div>)
}
