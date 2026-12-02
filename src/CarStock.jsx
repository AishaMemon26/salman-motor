import { useEffect, useState } from 'react'
import { supabase } from './supabase'

const inr = n => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(n || 0)
const dmy = d => d ? new Date(d).toLocaleDateString('en-GB') : ''
const one = x => Array.isArray(x) ? x[0] : x
const days = d => d ? Math.floor((new Date(d) - new Date(new Date().toDateString())) / 86400000) : null
const alertOf = d => { const n = days(d); return n === null ? '' : n < 0 ? 'expired' : n <= 30 ? `in ${n} days` : '' }
const ageOf = c => Math.max(0, Math.floor((Date.now() - new Date(c.purchased_on || c.created_at)) / 86400000))
const DOCS = ['Photo', 'RC', 'Insurance', 'Inspection report', 'Ownership transfer', 'Other']
const CB = { reg_no: '', brand: '', model: '', variant: '', year: '', chassis_no: '', engine_no: '', odometer: '', colour: '', fuel: '', inspection_notes: '', insurance_expiry: '', puc_expiry: '', selling_price: '', seller_name: '', seller_mobile: '', seller_address: '', seller_id_proof: '', purchase_price: '', purchase_date: new Date().toISOString().slice(0, 10), transfer_note: '' }

function PurchaseForm({ onSaved, onCancel }) {
  const [f, setF] = useState(CB), [err, setErr] = useState('')
  const set = k => e => setF({ ...f, [k]: e.target.value })
  async function save(e) {
    e.preventDefault(); setErr('')
    const car = Object.fromEntries(['reg_no', 'brand', 'model', 'variant', 'year', 'chassis_no', 'engine_no', 'odometer', 'colour', 'fuel', 'inspection_notes', 'insurance_expiry', 'puc_expiry', 'selling_price'].map(k => [k, f[k]]))
    const seller = Object.fromEntries(['seller_name', 'seller_mobile', 'seller_address', 'seller_id_proof', 'purchase_price', 'purchase_date', 'transfer_note'].map(k => [k, f[k]]))
    const { data, error } = await supabase.rpc('create_car_purchase', { p_car: car, p_seller: seller })
    if (error) setErr(error.code === '23505' ? 'A car with this registration or chassis number already exists.' : error.message); else onSaved(data)
  }
  const L = (k, l, type = 'text', req = false) => <label key={k}>{l}<input type={type} value={f[k]} onChange={set(k)} required={req} /></label>
  return (<form className="panel form" onSubmit={save}><h3>Record car purchase</h3>
    <b>Vehicle</b>{[['reg_no', 'Registration no', 'text', true], ['brand', 'Brand', 'text', true], ['model', 'Model', 'text', true], ['variant', 'Variant'], ['year', 'Year', 'number'], ['chassis_no', 'Chassis no'], ['engine_no', 'Engine no'], ['odometer', 'Odometer (km)', 'number'], ['colour', 'Colour'], ['fuel', 'Fuel']].map(a => L(...a))}
    <label>Inspection report notes<textarea rows={3} value={f.inspection_notes} onChange={set('inspection_notes')} /></label>
    {L('insurance_expiry', 'Insurance expiry', 'date')}{L('puc_expiry', 'PUC expiry', 'date')}{L('selling_price', 'Planned selling price', 'number')}
    <b>Seller and purchase</b>{[['seller_name', 'Seller name', 'text', true], ['seller_mobile', 'Seller mobile'], ['seller_address', 'Seller address'], ['seller_id_proof', 'Seller ID proof type and number'], ['purchase_price', 'Purchase price', 'number', true], ['purchase_date', 'Purchase date', 'date'], ['transfer_note', 'Ownership transfer details']].map(a => L(...a))}
    <p className="muted">Upload RC, insurance and photos on the next screen. Payments to the seller are recorded there.</p>
    {err && <p className="err">{err}</p>}<div className="row"><button>Save purchase</button><button type="button" className="ghost" onClick={onCancel}>Cancel</button></div></form>)
}

function Detail({ id, onBack }) {
  const [c, setC] = useState(null), [docs, setDocs] = useState([]), [urls, setUrls] = useState({}), [exp, setExp] = useState([]), [pays, setPays] = useState([]), [sale, setSale] = useState(null), [modes, setModes] = useState(['Cash', 'UPI', 'Bank Transfer', 'Card'])
  const [e, setE] = useState({}), [dt, setDt] = useState('Photo'), [ex, setEx] = useState({ description: '', amount: '' }), [pay, setPay] = useState({ amount: '', mode: '', ref: '' }), [msg, setMsg] = useState('')
  async function load() {
    const [a, d, x, s, sl, st] = await Promise.all([supabase.from('car_stock').select('*, car_purchases(*)').eq('id', id).single(), supabase.from('car_documents').select('*').eq('car_id', id).order('created_at', { ascending: false }),
      supabase.from('car_expenses').select('*').eq('car_id', id).order('spent_on'), supabase.from('car_purchases').select('id').eq('car_id', id).maybeSingle(),
      supabase.from('car_sales').select('*').eq('car_id', id).neq('status', 'cancelled').maybeSingle(), supabase.from('business_settings').select('payment_modes').eq('id', 1).single()])
    setC(a.data); setE(a.data || {}); setDocs(d.data || []); setExp(x.data || []); setSale(sl.data); if (st.data?.payment_modes?.length) setModes(st.data.payment_modes)
    if (s.data) { const { data } = await supabase.from('car_purchase_payments').select('*').eq('purchase_id', s.data.id).order('paid_on'); setPays(data || []) } else setPays([])
    if (d.data?.length) { const { data } = await supabase.storage.from('car-docs').createSignedUrls(d.data.map(y => y.path), 3600); setUrls(Object.fromEntries((data || []).map(y => [y.path, y.signedUrl]))) }
  }
  useEffect(() => { load() }, [id])
  if (!c) return <p className="muted">Loading...</p>
  const pu = one(c.car_purchases), paid = pays.reduce((s, p) => s + Number(p.amount), 0), exps = exp.reduce((s, x) => s + Number(x.amount), 0)
  const managed = ['Reserved', 'Sold'].includes(c.status), set = k => ev => setE({ ...e, [k]: ev.target.value })
  const run = async p => { const { error } = await p; setMsg(error ? error.message : ''); if (!error) load(); return error }
  const save = () => run(supabase.from('car_stock').update({ selling_price: e.selling_price || null, status: e.status, insurance_expiry: e.insurance_expiry || null, puc_expiry: e.puc_expiry || null, inspection_notes: e.inspection_notes || null, odometer: e.odometer || null, colour: e.colour || null, fuel: e.fuel || null }).eq('id', id))
  async function upload(ev) {
    const file = ev.target.files[0]; if (!file) return
    if (file.size > 10 * 1024 * 1024) return setMsg('File must be under 10 MB.')
    const path = `${id}/${Date.now()}_${file.name.replace(/[^\w.-]/g, '_')}`, up = await supabase.storage.from('car-docs').upload(path, file); if (up.error) return setMsg(up.error.message)
    const ins = await supabase.from('car_documents').insert({ car_id: id, doc_type: dt, file_name: file.name, path, uploaded_by: (await supabase.auth.getUser()).data.user.id })
    if (ins.error) { await supabase.storage.from('car-docs').remove([path]); return setMsg(ins.error.message) } ev.target.value = ''; load()
  }
  const open = async path => { const { data, error } = await supabase.storage.from('car-docs').createSignedUrl(path, 60); if (error) setMsg(error.message); else window.open(data.signedUrl, '_blank') }
  return (<div><button className="ghost" onClick={onBack}>Back to car stock</button>
    <div className="panel"><h2>{c.reg_no} {c.brand} {c.model} {c.variant}</h2><p className="muted">{c.year} | VIN {c.chassis_no || 'n/a'} | Engine {c.engine_no || 'n/a'} | Status {c.status} | In stock {ageOf(c)} days</p>
      {pu && <p>Seller {pu.seller_name} {pu.seller_mobile} | Bought {dmy(pu.purchase_date)} for <b>{inr(pu.purchase_price)}</b> | Paid {inr(paid)} | Balance {inr(pu.purchase_price - paid)}</p>}
      {pu?.transfer_note && <p>Ownership transfer: {pu.transfer_note}</p>}</div>
    {msg && <p className="err">{msg}</p>}
    <div className="panel form"><h3>Details</h3>
      <label>Selling price<input type="number" value={e.selling_price ?? ''} onChange={set('selling_price')} /></label>
      <label>Status<select value={e.status} onChange={set('status')} disabled={managed}>{managed ? <option>{c.status}</option> : ['Under Inspection', 'Available'].map(s => <option key={s}>{s}</option>)}</select></label>
      {managed && <p className="muted">Reserved and Sold are managed from Car Sales.</p>}
      <label>Odometer<input type="number" value={e.odometer ?? ''} onChange={set('odometer')} /></label><label>Colour<input value={e.colour || ''} onChange={set('colour')} /></label><label>Fuel<input value={e.fuel || ''} onChange={set('fuel')} /></label>
      <label>Insurance expiry {alertOf(c.insurance_expiry) && <span className="err">({alertOf(c.insurance_expiry)})</span>}<input type="date" value={e.insurance_expiry || ''} onChange={set('insurance_expiry')} /></label>
      <label>PUC expiry {alertOf(c.puc_expiry) && <span className="err">({alertOf(c.puc_expiry)})</span>}<input type="date" value={e.puc_expiry || ''} onChange={set('puc_expiry')} /></label>
      <label>Inspection report notes<textarea rows={3} value={e.inspection_notes || ''} onChange={set('inspection_notes')} /></label><button onClick={save}>Save details</button></div>
    {pu && <><h3>Payments to seller</h3><table><tbody>{pays.map(p => <tr key={p.id}><td>{dmy(p.paid_on)}</td><td>{p.mode} {p.reference}</td><td>{inr(p.amount)}</td></tr>)}{!pays.length && <tr><td className="muted">No payments recorded.</td></tr>}</tbody></table>
      <div className="row"><input type="number" min="0.01" step="0.01" placeholder="Amount" value={pay.amount} onChange={ev => setPay({ ...pay, amount: ev.target.value })} style={{ width: 120 }} />
        <select value={pay.mode} onChange={ev => setPay({ ...pay, mode: ev.target.value })}><option value="">Mode</option>{modes.map(m => <option key={m}>{m}</option>)}</select><input placeholder="Reference" value={pay.ref} onChange={ev => setPay({ ...pay, ref: ev.target.value })} />
        <button disabled={!pay.amount || !pay.mode} onClick={async () => { if (!await run(supabase.rpc('record_car_purchase_payment', { p_purchase: pu.id, p_amount: Number(pay.amount), p_mode: pay.mode, p_ref: pay.ref }))) setPay({ amount: '', mode: '', ref: '' }) }}>Record payment</button></div></>}
    <h3>Reconditioning and other costs</h3><table><tbody>{exp.map(x => <tr key={x.id}><td>{dmy(x.spent_on)}</td><td>{x.description}</td><td>{inr(x.amount)}</td></tr>)}{!exp.length && <tr><td className="muted">No costs added.</td></tr>}</tbody></table>
    <div className="row"><input placeholder="Description" value={ex.description} onChange={ev => setEx({ ...ex, description: ev.target.value })} /><input type="number" min="0" placeholder="Amount" value={ex.amount} onChange={ev => setEx({ ...ex, amount: ev.target.value })} style={{ width: 110 }} />
      <button disabled={!ex.description || ex.amount === ''} onClick={async () => { if (!await run(supabase.from('car_expenses').insert({ car_id: id, description: ex.description, amount: Number(ex.amount), created_by: (await supabase.auth.getUser()).data.user.id }))) setEx({ description: '', amount: '' }) }}>Add cost</button></div>
    <div className="panel">Total cost so far: <b>{inr((pu?.purchase_price || 0) + exps)}</b> (purchase {inr(pu?.purchase_price)} plus costs {inr(exps)}){sale && sale.status === 'sold' && <> | Profit on sale: <b>{inr(sale.negotiated_price - sale.discount - (pu?.purchase_price || 0) - exps)}</b></>}</div>
    <h3>Documents and photos</h3><div className="row"><select value={dt} onChange={ev => setDt(ev.target.value)}>{DOCS.map(d => <option key={d}>{d}</option>)}</select><input type="file" onChange={upload} /></div>
    <div className="photos">{docs.filter(d => d.doc_type === 'Photo').map(d => <figure key={d.id}>{urls[d.path] && <img src={urls[d.path]} alt={d.file_name} />}</figure>)}</div>
    <table><tbody>{docs.filter(d => d.doc_type !== 'Photo').map(d => <tr key={d.id}><td>{d.doc_type}</td><td>{d.file_name}</td><td>{dmy(d.created_at)}</td><td><button className="ghost" onClick={() => open(d.path)}>Open</button></td></tr>)}</tbody></table></div>)
}

export default function CarStock() {
  const [rows, setRows] = useState([]), [q, setQ] = useState(''), [st, setSt] = useState(''), [mode, setMode] = useState('list'), [sel, setSel] = useState(null), [err, setErr] = useState('')
  useEffect(() => { supabase.from('car_stock').select('*, car_purchases(purchase_price)').order('created_at', { ascending: false }).limit(1000).then(r => r.error ? setErr(r.error.message) : (setErr(''), setRows(r.data))) }, [mode])
  const t = q.trim().toLowerCase(), shown = rows.filter(r => (!st || r.status === st) && (!t || [r.reg_no, r.brand, r.model, r.chassis_no].some(x => x?.toLowerCase().includes(t))))
  const live = rows.filter(r => r.status !== 'Sold'), pv = live.reduce((s, r) => s + Number(one(r.car_purchases)?.purchase_price || 0), 0), sv = live.reduce((s, r) => s + Number(r.selling_price || 0), 0)
  if (mode === 'new') return <PurchaseForm onCancel={() => setMode('list')} onSaved={id => { setSel(id); setMode('detail') }} />
  if (mode === 'detail') return <Detail id={sel} onBack={() => setMode('list')} />
  return (<div><h2>Car stock</h2>
    <div className="grid"><div className="panel"><div className="muted">Cars in stock</div><div className="num">{live.length}</div></div><div className="panel"><div className="muted">Purchase value</div><div className="num">{inr(pv)}</div></div><div className="panel"><div className="muted">Selling value</div><div className="num">{inr(sv)}</div></div></div>
    <div className="row"><input placeholder="Search registration, brand, model or chassis" value={q} onChange={e => setQ(e.target.value)} style={{ flex: 1 }} />
      <select value={st} onChange={e => setSt(e.target.value)}><option value="">All statuses</option>{['Under Inspection', 'Available', 'Reserved', 'Sold'].map(s => <option key={s}>{s}</option>)}</select><button onClick={() => setMode('new')}>Record purchase</button></div>
    {err && <p className="err">{err}</p>}
    <div className="scroll"><table><thead><tr><th>Reg no</th><th>Car</th><th>Status</th><th>Age</th><th>Purchase</th><th>Selling</th><th>Document alerts</th></tr></thead><tbody>
      {shown.map(r => { const a = [alertOf(r.insurance_expiry) && 'Insurance ' + alertOf(r.insurance_expiry), alertOf(r.puc_expiry) && 'PUC ' + alertOf(r.puc_expiry)].filter(Boolean).join(', ')
        return <tr key={r.id} className="click" onClick={() => { setSel(r.id); setMode('detail') }}><td>{r.reg_no}</td><td>{[r.brand, r.model, r.year].filter(Boolean).join(' ')}</td><td>{r.status}</td><td>{r.status === 'Sold' ? '' : ageOf(r) + ' d'}</td><td>{inr(one(r.car_purchases)?.purchase_price)}</td><td>{inr(r.selling_price)}</td><td className="err">{a}</td></tr> })}
      {!shown.length && <tr><td colSpan="7" className="muted">No cars found. Record your first purchase.</td></tr>}</tbody></table></div></div>)
}
