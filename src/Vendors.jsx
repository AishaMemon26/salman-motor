import { useEffect, useState } from 'react'
import { supabase } from './supabase'

const inr = n => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(n || 0)
const dmy = d => d ? new Date(d).toLocaleDateString('en-GB') : ''
const blank = { description: '', qty: 1, rate: '', gst_percent: 0, part_id: null }

function VendorForm({ initial, onSaved, onCancel }) {
  const [f, setF] = useState({ name: '', contact: '', address: '', gstin: '', ...initial }), [err, setErr] = useState('')
  const set = k => e => setF({ ...f, [k]: e.target.value })
  async function save(e) {
    e.preventDefault()
    const row = { name: f.name, contact: f.contact || null, address: f.address || null, gstin: f.gstin ? f.gstin.toUpperCase() : null }
    const { data, error } = initial?.id ? await supabase.from('vendors').update(row).eq('id', initial.id).select().single() : await supabase.from('vendors').insert(row).select().single()
    if (error) setErr(error.message); else onSaved(data)
  }
  return (<form className="panel form" onSubmit={save}><h3>{initial?.id ? 'Edit vendor' : 'New vendor'}</h3>
    {[['name', 'Company name'], ['contact', 'Contact person and phone'], ['address', 'Address'], ['gstin', 'GSTIN']].map(([k, l]) => <label key={k}>{l}<input value={f[k] || ''} onChange={set(k)} required={k === 'name'} maxLength={k === 'gstin' ? 15 : undefined} /></label>)}
    {err && <p className="err">{err}</p>}<div className="row"><button>Save vendor</button><button type="button" className="ghost" onClick={onCancel}>Cancel</button></div></form>)
}

function PurchaseForm({ type, vendor, pos, onDone, onCancel }) {
  const [items, setItems] = useState([{ ...blank }]), [cat, setCat] = useState([]), [billNo, setBillNo] = useState(''), [date, setDate] = useState(new Date().toISOString().slice(0, 10)), [po, setPo] = useState(''), [notes, setNotes] = useState(''), [err, setErr] = useState('')
  useEffect(() => { supabase.from('parts').select('id,name,sku,hsn,gst_percent,purchase_price').order('name').limit(1000).then(r => setCat(r.data || [])) }, [])
  const setI = (n, k, v) => setItems(items.map((x, i) => i === n ? { ...x, [k]: v } : x))
  const addPart = id => { const p = cat.find(c => c.id === id); if (p) setItems([...items.filter(x => x.description || x.rate), { description: p.name, qty: 1, rate: p.purchase_price || '', gst_percent: p.gst_percent || 0, part_id: p.id }]) }
  async function loadPo(id) {
    setPo(id); if (!id) return
    const { data } = await supabase.from('purchase_order_items').select('*').eq('po_id', id)
    if (data?.length) setItems(data.map(x => ({ description: x.description, qty: x.qty, rate: x.rate, gst_percent: x.gst_percent, part_id: x.part_id })))
  }
  const total = items.reduce((s, i) => { const t = (Number(i.qty) || 0) * (Number(i.rate) || 0); return s + t + t * (Number(i.gst_percent) || 0) / 100 }, 0)
  async function submit(e) {
    e.preventDefault(); setErr('')
    const p_items = items.map(i => ({ description: i.description, qty: Number(i.qty), rate: Number(i.rate), gst_percent: Number(i.gst_percent || 0), part_id: i.part_id }))
    const r = type === 'po' ? await supabase.rpc('create_po', { p_vendor: vendor.id, p_items, p_notes: notes || null })
      : await supabase.rpc('create_purchase_bill', { p_vendor: vendor.id, p_bill_no: billNo, p_date: date, p_po: po || null, p_items, p_notes: notes || null })
    if (r.error) setErr(r.error.code === '23505' ? 'This vendor bill number is already recorded.' : r.error.message); else onDone()
  }
  return (<form className="panel form wide" onSubmit={submit}><h3>{type === 'po' ? 'New purchase order' : 'New purchase bill'} for {vendor.name}</h3>
    {type === 'bill' && <div className="row"><label>Vendor bill number<input value={billNo} onChange={e => setBillNo(e.target.value)} required /></label><label>Bill date<input type="date" value={date} onChange={e => setDate(e.target.value)} /></label>
      <label>From purchase order<select value={po} onChange={e => loadPo(e.target.value)}><option value="">None</option>{pos.filter(x => ['draft', 'sent'].includes(x.status)).map(x => <option key={x.id} value={x.id}>{x.po_no}</option>)}</select></label></div>}
    <div className="scroll"><table><thead><tr><th>Description</th><th>Qty</th><th>Rate</th><th>GST %</th><th></th></tr></thead><tbody>
      {items.map((i, n) => <tr key={n}><td><input value={i.description} onChange={e => setI(n, 'description', e.target.value)} required /></td>
        <td><input type="number" min="0.01" step="0.01" value={i.qty} onChange={e => setI(n, 'qty', e.target.value)} style={{ width: 80 }} required /></td>
        <td><input type="number" min="0" step="0.01" value={i.rate} onChange={e => setI(n, 'rate', e.target.value)} style={{ width: 100 }} required /></td>
        <td><input type="number" min="0" step="0.01" value={i.gst_percent} onChange={e => setI(n, 'gst_percent', e.target.value)} style={{ width: 70 }} /></td>
        <td><button type="button" className="ghost" disabled={items.length === 1} onClick={() => setItems(items.filter((_, k) => k !== n))}>Remove</button></td></tr>)}</tbody></table></div>
    <div className="row"><button type="button" className="ghost" onClick={() => setItems([...items, { ...blank }])}>Add line</button>
      <select value="" onChange={e => addPart(e.target.value)}><option value="">Add part from catalogue</option>{cat.map(c => <option key={c.id} value={c.id}>{c.name} ({c.sku})</option>)}</select></div>
    <label>Notes<input value={notes} onChange={e => setNotes(e.target.value)} /></label>
    <p><b>Total including GST: {inr(total)}</b></p>{type === 'bill' && <p className="muted">Saving the bill adds stock for catalogue parts and updates their last purchase price.</p>}
    {err && <p className="err">{err}</p>}<div className="row"><button>Save</button><button type="button" className="ghost" onClick={onCancel}>Cancel</button></div></form>)
}

function ReturnForm({ bill, onDone, onCancel }) {
  const [lines, setLines] = useState([]), [err, setErr] = useState('')
  useEffect(() => { supabase.from('purchase_bill_items').select('*').eq('bill_id', bill.id).not('part_id', 'is', null).then(r => setLines((r.data || []).map(x => ({ ...x, ret: 0 })))) }, [bill.id])
  async function go(e) {
    e.preventDefault(); const items = lines.filter(l => Number(l.ret) > 0).map(l => ({ part_id: l.part_id, qty: Number(l.ret), description: l.description }))
    if (!items.length) return setErr('Enter a return quantity.')
    const { error } = await supabase.rpc('create_purchase_return', { p_bill: bill.id, p_items: items }); if (error) setErr(error.message); else onDone()
  }
  return (<form className="panel form wide" onSubmit={go}><h3>Return against bill {bill.vendor_bill_no}</h3>
    <table><thead><tr><th>Item</th><th>Billed</th><th>Return qty</th></tr></thead><tbody>{lines.map((l, n) => <tr key={l.id}><td>{l.description}</td><td>{l.qty}</td>
      <td><input type="number" min="0" max={l.qty} step="0.01" value={l.ret} onChange={e => setLines(lines.map((x, i) => i === n ? { ...x, ret: e.target.value } : x))} style={{ width: 90 }} /></td></tr>)}</tbody></table>
    {err && <p className="err">{err}</p>}<div className="row"><button>Create return and reduce stock</button><button type="button" className="ghost" onClick={onCancel}>Cancel</button></div></form>)
}

function VendorDetail({ v, onBack, onEdit }) {
  const [bills, setBills] = useState([]), [pays, setPays] = useState([]), [pos, setPos] = useState([]), [modes, setModes] = useState(['Cash', 'UPI', 'Bank Transfer', 'Card']), [view, setView] = useState('main'), [ret, setRet] = useState(null), [poView, setPoView] = useState(null)
  const [pay, setPay] = useState({ bill: '', amount: '', mode: '', ref: '' }), [msg, setMsg] = useState('')
  async function load() {
    const [a, b, c, s] = await Promise.all([supabase.from('purchase_bills').select('*').eq('vendor_id', v.id).order('bill_date'), supabase.from('vendor_payments').select('*').eq('vendor_id', v.id).order('paid_on'),
      supabase.from('purchase_orders').select('*').eq('vendor_id', v.id).order('created_at', { ascending: false }), supabase.from('business_settings').select('payment_modes').eq('id', 1).single()])
    setBills(a.data || []); setPays(b.data || []); setPos(c.data || []); if (s.data?.payment_modes?.length) setModes(s.data.payment_modes)
  }
  useEffect(() => { load() }, [v.id])
  if (view === 'po' || view === 'bill') return <PurchaseForm type={view} vendor={v} pos={pos} onCancel={() => setView('main')} onDone={() => { setView('main'); load() }} />
  if (view === 'ret') return <ReturnForm bill={ret} onCancel={() => setView('main')} onDone={() => { setView('main'); load() }} />
  const ledger = [...bills.map(b => ({ d: b.bill_date, t: b.kind === 'bill' ? 'Purchase ' + (b.vendor_bill_no || '') : 'Return', cr: b.kind === 'bill' ? b.total : 0, dr: b.kind === 'return' ? b.total : 0 })),
    ...pays.map(p => ({ d: p.paid_on, t: `Payment ${p.mode} ${p.reference || ''}`, cr: 0, dr: p.amount }))].sort((a, b) => a.d.localeCompare(b.d))
  let run = 0; const rows = ledger.map(l => ({ ...l, bal: (run += Number(l.cr) - Number(l.dr)) })), outstanding = run
  async function doPay(e) {
    e.preventDefault(); const { error } = await supabase.rpc('record_vendor_payment', { p_vendor: v.id, p_bill: pay.bill || null, p_amount: Number(pay.amount), p_mode: pay.mode, p_ref: pay.ref })
    setMsg(error ? (error.code === '23505' ? 'This payment reference is already recorded.' : error.message) : ''); if (!error) { setPay({ bill: '', amount: '', mode: '', ref: '' }); load() }
  }
  const rpc = async (n, a) => { const { error } = await supabase.rpc(n, a); setMsg(error ? error.message : ''); if (!error) load() }
  const openBills = bills.filter(b => b.kind === 'bill' && b.status !== 'paid')
  return (<div><button className="ghost noprint" onClick={onBack}>Back to vendors</button>
    <div className="panel"><h2>{v.name}</h2><p className="muted">{v.contact} | {v.address} | GSTIN {v.gstin || 'not recorded'}</p><p>Outstanding: <b>{inr(outstanding)}</b></p>
      <div className="row"><button onClick={onEdit}>Edit vendor</button><button className="ghost" onClick={() => setView('po')}>New purchase order</button><button className="ghost" onClick={() => setView('bill')}>New purchase bill</button></div></div>
    {msg && <p className="err">{msg}</p>}
    <h3>Record payment</h3><form className="row" onSubmit={doPay}><select value={pay.bill} onChange={e => setPay({ ...pay, bill: e.target.value })}><option value="">On account (no bill)</option>{openBills.map(b => <option key={b.id} value={b.id}>{b.vendor_bill_no} ({inr(b.total)})</option>)}</select>
      <input type="number" min="0.01" step="0.01" placeholder="Amount" value={pay.amount} onChange={e => setPay({ ...pay, amount: e.target.value })} style={{ width: 120 }} required />
      <select value={pay.mode} onChange={e => setPay({ ...pay, mode: e.target.value })} required><option value="">Mode</option>{modes.map(m => <option key={m}>{m}</option>)}</select>
      <input placeholder="Reference" value={pay.ref} onChange={e => setPay({ ...pay, ref: e.target.value })} /><button>Record payment</button></form>
    <h3>Purchase bills</h3><table><tbody>{bills.filter(b => b.kind === 'bill').map(b => <tr key={b.id}><td>{b.vendor_bill_no}</td><td>{dmy(b.bill_date)}</td><td>{inr(b.total)}</td><td>{b.status}</td><td><button className="ghost" onClick={() => { setRet(b); setView('ret') }}>Return items</button></td></tr>)}
      {!bills.some(b => b.kind === 'bill') && <tr><td className="muted">No purchase bills yet.</td></tr>}</tbody></table>
    <h3>Purchase orders</h3><table><tbody>{pos.map(p => <tr key={p.id}><td>{p.po_no}</td><td>{dmy(p.created_at)}</td><td>{p.status}</td><td className="row">
      <button className="ghost" onClick={async () => { const { data } = await supabase.from('purchase_order_items').select('*').eq('po_id', p.id); setPoView({ ...p, items: data || [] }) }}>View</button>
      {p.status === 'draft' && <button className="ghost" onClick={() => rpc('set_po_status', { p_id: p.id, p_status: 'sent' })}>Mark sent</button>}
      {['draft', 'sent'].includes(p.status) && <button className="ghost" onClick={() => rpc('set_po_status', { p_id: p.id, p_status: 'cancelled' })}>Cancel</button>}</td></tr>)}
      {!pos.length && <tr><td className="muted">No purchase orders yet.</td></tr>}</tbody></table>
    {poView && <div className="panel"><h3>{poView.po_no} to {v.name}</h3><table><tbody>{poView.items.map(i => <tr key={i.id}><td>{i.description}</td><td>{i.qty}</td><td>{inr(i.rate)}</td><td>GST {i.gst_percent}%</td></tr>)}</tbody></table>
      <div className="row noprint"><button onClick={() => window.print()}>Print</button><button className="ghost" onClick={() => setPoView(null)}>Close</button></div><div className="tag">Made by TAQVION</div></div>}
    <h3>Vendor ledger</h3><table><thead><tr><th>Date</th><th>Entry</th><th>We owe</th><th>Paid or returned</th><th>Balance</th></tr></thead><tbody>
      {rows.map((r, n) => <tr key={n}><td>{dmy(r.d)}</td><td>{r.t}</td><td>{r.cr ? inr(r.cr) : ''}</td><td>{r.dr ? inr(r.dr) : ''}</td><td>{inr(r.bal)}</td></tr>)}{!rows.length && <tr><td colSpan="5" className="muted">No entries yet.</td></tr>}</tbody></table></div>)
}

export default function Vendors() {
  const [rows, setRows] = useState([]), [bal, setBal] = useState({}), [q, setQ] = useState(''), [mode, setMode] = useState('list'), [sel, setSel] = useState(null), [err, setErr] = useState('')
  async function load() {
    const [a, b, c] = await Promise.all([supabase.from('vendors').select('*').order('name'), supabase.from('purchase_bills').select('vendor_id,kind,total'), supabase.from('vendor_payments').select('vendor_id,amount')])
    if (a.error) return setErr(a.error.message)
    setErr(''); setRows(a.data); const m = {}
    ;(b.data || []).forEach(x => { m[x.vendor_id] = (m[x.vendor_id] || 0) + (x.kind === 'bill' ? 1 : -1) * Number(x.total) }); (c.data || []).forEach(x => { m[x.vendor_id] = (m[x.vendor_id] || 0) - Number(x.amount) }); setBal(m)
  }
  useEffect(() => { load() }, [mode])
  const t = q.trim().toLowerCase(), shown = rows.filter(r => !t || [r.name, r.contact, r.gstin].some(x => x?.toLowerCase().includes(t)))
  function exportCsv() {
    const esc = v => `"${String(v ?? '').replace(/"/g, '""')}"`, lines = ['name,contact,gstin,outstanding', ...shown.map(r => [r.name, r.contact, r.gstin, bal[r.id] || 0].map(esc).join(','))]
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([lines.join('\n')], { type: 'text/csv' })); a.download = 'vendor-outstanding.csv'; a.click()
  }
  if (mode === 'form') return <VendorForm initial={sel} onCancel={() => setMode(sel ? 'detail' : 'list')} onSaved={d => { setSel(d); setMode('detail') }} />
  if (mode === 'detail') return <VendorDetail v={sel} onBack={() => setMode('list')} onEdit={() => setMode('form')} />
  return (<div><h2>Vendors</h2><div className="row"><input placeholder="Search name, contact or GSTIN" value={q} onChange={e => setQ(e.target.value)} style={{ flex: 1 }} />
    <button onClick={() => { setSel(null); setMode('form') }}>New vendor</button><button className="ghost" onClick={exportCsv} disabled={!shown.length}>Export outstanding CSV</button></div>
    {err && <p className="err">{err}</p>}
    <div className="scroll"><table><thead><tr><th>Vendor</th><th>Contact</th><th>GSTIN</th><th>Outstanding</th></tr></thead><tbody>
      {shown.map(r => <tr key={r.id} className="click" onClick={() => { setSel(r); setMode('detail') }}><td>{r.name}</td><td>{r.contact}</td><td>{r.gstin}</td><td>{inr(bal[r.id] || 0)}</td></tr>)}
      {!shown.length && <tr><td colSpan="4" className="muted">No vendors yet. Add your first supplier.</td></tr>}</tbody></table></div></div>)
}
