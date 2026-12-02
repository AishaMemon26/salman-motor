import { useEffect, useState } from 'react'
import { supabase } from './supabase'

const inr = n => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(n || 0)
const dmy = d => d ? new Date(d).toLocaleDateString('en-GB') : ''
const one = x => Array.isArray(x) ? x[0] : x
const RC = ['Pending', 'Documents submitted', 'Applied', 'Completed']

function NewSale({ onDone, onCancel }) {
  const [cars, setCars] = useState([]), [car, setCar] = useState(''), [q, setQ] = useState(''), [cs, setCs] = useState([]), [c, setC] = useState(null), [err, setErr] = useState('')
  const [f, setF] = useState({ selling: '', negotiated: '', discount: 0, additional: 0, delivery: '' }), [sch, setSch] = useState([])
  useEffect(() => { supabase.from('car_stock').select('id,reg_no,brand,model,selling_price').eq('status', 'Available').then(r => setCars(r.data || [])) }, [])
  useEffect(() => {
    const t = q.trim().replace(/[%,()]/g, ''); if (t.length < 2) { setCs([]); return }
    const h = setTimeout(() => supabase.from('customers').select('id,name,mobile').or(`name.ilike.%${t}%,mobile.ilike.%${t}%`).limit(8).then(r => setCs(r.data || [])), 250); return () => clearTimeout(h)
  }, [q])
  const pick = id => { setCar(id); const x = cars.find(k => k.id === id); if (x) setF(p => ({ ...p, selling: x.selling_price || '', negotiated: p.negotiated || x.selling_price || '' })) }
  const set = k => e => setF({ ...f, [k]: e.target.value })
  async function go(e) {
    e.preventDefault(); setErr('')
    const { data, error } = await supabase.rpc('create_car_sale', { p_car: car, p_customer: c.id, p_selling: Number(f.selling || f.negotiated), p_negotiated: Number(f.negotiated), p_discount: Number(f.discount || 0), p_additional: Number(f.additional || 0), p_delivery: f.delivery || null, p_schedule: sch.filter(s => s.due_date && s.amount).map(s => ({ due_date: s.due_date, amount: Number(s.amount), note: s.note })) })
    if (error) setErr(error.message); else onDone(data)
  }
  return (<form className="panel form" onSubmit={go}><h3>New car sale</h3>
    <label>Car (Available only)<select value={car} onChange={e => pick(e.target.value)} required><option value="">Select car</option>{cars.map(k => <option key={k.id} value={k.id}>{k.reg_no} {k.brand} {k.model}</option>)}</select></label>
    {!c ? <><label>Find buyer<input value={q} onChange={e => setQ(e.target.value)} placeholder="Name or mobile (add new buyers in Customers first)" /></label>{cs.map(x => <button type="button" className="ghost" key={x.id} onClick={() => setC(x)}>{x.name} ({x.mobile})</button>)}</>
      : <p><b>{c.name}</b> ({c.mobile}) <button type="button" className="ghost" onClick={() => setC(null)}>Change</button></p>}
    {[['selling', 'Listed selling price'], ['negotiated', 'Negotiated price'], ['discount', 'Discount'], ['additional', 'Additional charges']].map(([k, l]) => <label key={k}>{l}<input type="number" min="0" value={f[k]} onChange={set(k)} required={k === 'negotiated'} /></label>)}
    <label>Expected delivery date<input type="date" value={f.delivery} onChange={set('delivery')} /></label>
    <b>Payment schedule (optional)</b>{sch.map((s, n) => <div className="row" key={n}><input type="date" value={s.due_date || ''} onChange={e => setSch(sch.map((x, i) => i === n ? { ...x, due_date: e.target.value } : x))} /><input type="number" placeholder="Amount" value={s.amount || ''} onChange={e => setSch(sch.map((x, i) => i === n ? { ...x, amount: e.target.value } : x))} style={{ width: 120 }} /><input placeholder="Note" value={s.note || ''} onChange={e => setSch(sch.map((x, i) => i === n ? { ...x, note: e.target.value } : x))} /><button type="button" className="ghost" onClick={() => setSch(sch.filter((_, i) => i !== n))}>Remove</button></div>)}
    <button type="button" className="ghost" onClick={() => setSch([...sch, {}])}>Add installment</button>
    {err && <p className="err">{err}</p>}<div className="row"><button disabled={!c || !car}>Create sale</button><button type="button" className="ghost" onClick={onCancel}>Cancel</button></div></form>)
}

function Sale({ id, onBack }) {
  const [d, setD] = useState(null), [msg, setMsg] = useState(''), [inv, setInv] = useState({ kind: 'non_gst', gst: 0, hsn: '', supply: 'intra' }), [pay, setPay] = useState({ amount: '', mode: '', ref: '' }), [ex, setEx] = useState(''), [reason, setReason] = useState(''), [tr, setTr] = useState({})
  async function load() {
    const { data: s } = await supabase.from('car_sales').select('*, customers(name,mobile), car_stock(reg_no,brand,model,variant,year,chassis_no), sale_installments(*)').eq('id', id).single()
    const [pu, ex2, iv, pays, st] = await Promise.all([supabase.from('car_purchases').select('purchase_price').eq('car_id', s.car_id).maybeSingle(), supabase.from('car_expenses').select('amount').eq('car_id', s.car_id),
      s.invoice_id ? supabase.from('invoices').select('invoice_no,total,status,kind').eq('id', s.invoice_id).single() : { data: null }, s.invoice_id ? supabase.from('payments').select('*').eq('invoice_id', s.invoice_id).order('created_at') : { data: [] }, supabase.from('business_settings').select('payment_modes').eq('id', 1).single()])
    const np = s.invoice_id ? await supabase.from('invoice_net_paid').select('net_paid').eq('invoice_id', s.invoice_id).maybeSingle() : { data: null }
    setD({ s, net: np.data?.net_paid, cost: Number(pu.data?.purchase_price || 0) + (ex2.data || []).reduce((a, x) => a + Number(x.amount), 0), iv: iv.data, pays: pays.data || [], modes: st.data?.payment_modes?.length ? st.data.payment_modes : ['Cash', 'UPI', 'Bank Transfer', 'Card'] })
    setTr({ rc: s.rc_transfer_status, rc_note: s.rc_transfer_note || '', ins: s.insurance_note || '', delivery: s.delivery_date || '' })
  }
  useEffect(() => { load() }, [id])
  if (!d) return <p className="muted">Loading...</p>
  const { s, cost, iv, pays, modes } = d, car = s.car_stock, paid = d.net != null ? Number(d.net) : pays.filter(p => p.verified).reduce((a, p) => a + Number(p.amount), 0), net = s.negotiated_price - s.discount
  const rpc = async (n, a) => { const { error } = await supabase.rpc(n, a); setMsg(error ? error.message : ''); if (!error) load(); return error }
  const open = s.status === 'booked'
  return (<div><button className="ghost" onClick={onBack}>Back to sales</button>
    <div className="panel"><h2>{s.sale_no} ({s.status})</h2><p>{car.reg_no} {car.brand} {car.model} {car.variant} {car.year} | VIN {car.chassis_no || 'n/a'}</p><p>Buyer: {s.customers.name} ({s.customers.mobile})</p>
      <p>Listed {inr(s.selling_price)} | Negotiated {inr(s.negotiated_price)} | Discount {inr(s.discount)} | Additional charges {inr(s.additional_charges)}</p>
      <p>Profit estimate: <b>{inr(net - cost)}</b> <span className="muted">(net price minus purchase price and recorded costs, additional charges excluded)</span></p>
      {s.exception_reason && <p className="err">Note: {s.exception_reason}</p>}</div>
    {msg && <p className="err">{msg}</p>}
    <h3>Sale invoice</h3>
    {!s.invoice_id ? (open && <div className="panel form"><label>Type<select value={inv.kind} onChange={e => setInv({ ...inv, kind: e.target.value })}><option value="non_gst">Non-GST bill</option><option value="gst">GST invoice</option></select></label>
      {inv.kind === 'gst' && <><label>GST % (confirm with your accountant)<input type="number" min="0" value={inv.gst} onChange={e => setInv({ ...inv, gst: e.target.value })} /></label><label>HSN<input value={inv.hsn} onChange={e => setInv({ ...inv, hsn: e.target.value })} /></label>
        <label>Supply<select value={inv.supply} onChange={e => setInv({ ...inv, supply: e.target.value })}><option value="intra">Same state</option><option value="inter">Other state</option></select></label></>}
      <button onClick={() => rpc('create_sale_invoice', { p_sale: id, p_kind: inv.kind, p_gst: inv.kind === 'gst' ? Number(inv.gst) : 0, p_hsn: inv.hsn || null, p_supply: inv.supply })}>Create sale invoice</button></div>)
      : <div className="panel"><p>Invoice <b>{iv?.invoice_no}</b> | Total {inr(iv?.total)} | Verified paid {inr(paid)} | Balance {inr((iv?.total || 0) - paid)} ({iv?.status}). Print it from Billing.</p>
        <table><tbody>{pays.map(p => <tr key={p.id}><td>{dmy(p.created_at)}</td><td>{p.mode} {p.reference}</td><td>{inr(p.amount)}</td><td>{p.verified ? 'Verified' : 'Awaiting verification'}</td><td>{!p.verified && <button className="ghost" onClick={() => rpc('verify_payment', { p_id: p.id })}>Verify</button>}</td></tr>)}</tbody></table>
        {open && iv?.status !== 'paid' && <div className="row"><input type="number" min="0.01" step="0.01" placeholder="Amount" value={pay.amount} onChange={e => setPay({ ...pay, amount: e.target.value })} style={{ width: 120 }} /><select value={pay.mode} onChange={e => setPay({ ...pay, mode: e.target.value })}><option value="">Mode</option>{modes.map(m => <option key={m}>{m}</option>)}</select>
          <input placeholder="Reference" value={pay.ref} onChange={e => setPay({ ...pay, ref: e.target.value })} /><button disabled={!pay.amount || !pay.mode} onClick={async () => { if (!await rpc('record_payment', { p_invoice: s.invoice_id, p_amount: Number(pay.amount), p_mode: pay.mode, p_ref: pay.ref })) setPay({ amount: '', mode: '', ref: '' }) }}>Record payment</button></div>}</div>}
    {s.sale_installments?.length > 0 && <><h3>Payment schedule</h3><table><tbody>{s.sale_installments.sort((a, b) => a.due_date.localeCompare(b.due_date)).map(i => <tr key={i.id}><td>{dmy(i.due_date)}</td><td>{inr(i.amount)}</td><td>{i.note}</td></tr>)}</tbody></table></>}
    <h3>RC transfer, insurance and delivery</h3>
    <div className="panel form"><label>RC transfer status<select value={tr.rc} onChange={e => setTr({ ...tr, rc: e.target.value })} disabled={!open && s.status !== 'sold'}>{RC.map(x => <option key={x}>{x}</option>)}</select></label>
      <label>RC transfer note<input value={tr.rc_note} onChange={e => setTr({ ...tr, rc_note: e.target.value })} /></label><label>Insurance note<input value={tr.ins} onChange={e => setTr({ ...tr, ins: e.target.value })} /></label>
      <label>Delivery date<input type="date" value={tr.delivery} onChange={e => setTr({ ...tr, delivery: e.target.value })} /></label>
      <button disabled={s.status === 'cancelled'} onClick={() => rpc('update_sale_tracking', { p_sale: id, p_rc: tr.rc, p_rc_note: tr.rc_note, p_ins_note: tr.ins, p_delivery: tr.delivery || null })}>Save tracking</button></div>
    {open && <div className="panel form"><h3>Complete or cancel</h3><p className="muted">Completing marks the car Sold. It needs verified full payment, or an owner or manager credit exception with a reason.</p>
      <label>Credit exception reason (owner or manager only, leave empty if fully paid)<input value={ex} onChange={e => setEx(e.target.value)} /></label><button onClick={() => rpc('complete_car_sale', { p_sale: id, p_exception: ex || null })}>Complete sale</button>
      <label>Reason to cancel<input value={reason} onChange={e => setReason(e.target.value)} /></label><button className="ghost" disabled={!reason} onClick={() => rpc('cancel_car_sale', { p_sale: id, p_reason: reason })}>Cancel sale</button></div>}
    <p className="muted">The buyer agreement and delivery acknowledgment arrive in Phase 8.</p></div>)
}

export default function CarSales() {
  const [rows, setRows] = useState([]), [cost, setCost] = useState({}), [mode, setMode] = useState('list'), [sel, setSel] = useState(null), [q, setQ] = useState(''), [err, setErr] = useState('')
  useEffect(() => {
    (async () => {
      const [a, p, x] = await Promise.all([supabase.from('car_sales').select('*, customers(name), car_stock(reg_no,brand,model)').order('created_at', { ascending: false }).limit(500), supabase.from('car_purchases').select('car_id,purchase_price'), supabase.from('car_expenses').select('car_id,amount')])
      if (a.error) return setErr(a.error.message); setErr(''); setRows(a.data); const m = {}
      ;(p.data || []).forEach(r => { m[r.car_id] = (m[r.car_id] || 0) + Number(r.purchase_price) }); (x.data || []).forEach(r => { m[r.car_id] = (m[r.car_id] || 0) + Number(r.amount) }); setCost(m)
    })()
  }, [mode])
  const t = q.trim().toLowerCase(), shown = rows.filter(r => !t || [r.sale_no, r.customers?.name, r.car_stock?.reg_no].some(v => v?.toLowerCase().includes(t))), profit = r => r.negotiated_price - r.discount - (cost[r.car_id] || 0)
  function exportCsv() {
    const esc = v => `"${String(v ?? '').replace(/"/g, '""')}"`, l = ['sale_no,date,car,buyer,net_price,cost,profit,status', ...shown.map(r => [r.sale_no, dmy(r.created_at), r.car_stock?.reg_no, r.customers?.name, r.negotiated_price - r.discount, cost[r.car_id] || 0, profit(r), r.status].map(esc).join(','))]
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([l.join('\n')], { type: 'text/csv' })); a.download = 'car-sales.csv'; a.click()
  }
  if (mode === 'new') return <NewSale onCancel={() => setMode('list')} onDone={id => { setSel(id); setMode('sale') }} />
  if (mode === 'sale') return <Sale id={sel} onBack={() => setMode('list')} />
  return (<div><h2>Car sales</h2><div className="row"><input placeholder="Search sale number, buyer or registration" value={q} onChange={e => setQ(e.target.value)} style={{ flex: 1 }} /><button onClick={() => setMode('new')}>New sale</button><button className="ghost" onClick={exportCsv} disabled={!shown.length}>Export CSV</button></div>
    {err && <p className="err">{err}</p>}
    <div className="scroll"><table><thead><tr><th>Sale</th><th>Date</th><th>Car</th><th>Buyer</th><th>Net price</th><th>Profit</th><th>Status</th></tr></thead><tbody>
      {shown.map(r => <tr key={r.id} className="click" onClick={() => { setSel(r.id); setMode('sale') }}><td>{r.sale_no}</td><td>{dmy(r.created_at)}</td><td>{r.car_stock?.reg_no} {r.car_stock?.model}</td><td>{r.customers?.name}</td><td>{inr(r.negotiated_price - r.discount)}</td><td>{r.status === 'cancelled' ? '' : inr(profit(r))}</td><td>{r.status}</td></tr>)}
      {!shown.length && <tr><td colSpan="7" className="muted">No sales yet. Make a car Available in Car Stock, then create a sale.</td></tr>}</tbody></table></div></div>)
}
