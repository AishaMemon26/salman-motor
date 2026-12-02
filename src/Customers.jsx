import { useEffect, useState } from 'react'
import { supabase } from './supabase'

const CB = { name: '', mobile: '', whatsapp: '', email: '', address: '', gstin: '', id_proof_type: '' }
const VB = { reg_no: '', brand: '', model: '', variant: '', mfg_year: '', fuel: '', colour: '', vin: '', engine_no: '', odometer: '' }
const inr = n => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(n || 0)
const dmy = d => new Date(d).toLocaleDateString('en-GB')
const clean = o => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, v === '' ? null : v]))

function CustomerForm({ initial, onSaved, onCancel }) {
  const [f, setF] = useState({ ...CB, ...initial }), [err, setErr] = useState(''), [busy, setBusy] = useState(false)
  const set = k => e => setF({ ...f, [k]: e.target.value })
  async function save(e) {
    e.preventDefault(); setErr('')
    if (!/^[6-9]\d{9}$/.test(f.mobile)) return setErr('Enter a valid 10 digit Indian mobile number.')
    if (f.whatsapp && !/^[6-9]\d{9}$/.test(f.whatsapp)) return setErr('WhatsApp number must be 10 digits.')
    setBusy(true)
    const { data: dup } = await supabase.from('customers').select('id,name').eq('mobile', f.mobile)
    if (dup?.some(d => d.id !== initial?.id) && !confirm('Another customer already uses this mobile number. Save anyway?')) return setBusy(false)
    const row = clean({ name: f.name, mobile: f.mobile, whatsapp: f.whatsapp, email: f.email, address: f.address, gstin: f.gstin?.toUpperCase(), id_proof_type: f.id_proof_type })
    const q = initial?.id ? supabase.from('customers').update(row).eq('id', initial.id).select().single()
      : supabase.from('customers').insert({ ...row, created_by: (await supabase.auth.getUser()).data.user.id }).select().single()
    const { data, error } = await q
    setBusy(false)
    if (error) return setErr(error.message)
    onSaved(data)
  }
  return (<form className="panel form" onSubmit={save}>
    <h3>{initial?.id ? 'Edit customer' : 'New customer'}</h3>
    <label>Name<input value={f.name} onChange={set('name')} required /></label>
    <label>Mobile<input value={f.mobile} onChange={set('mobile')} inputMode="numeric" maxLength={10} required /></label>
    <label>WhatsApp<input value={f.whatsapp || ''} onChange={set('whatsapp')} inputMode="numeric" maxLength={10} /></label>
    <label>Email<input type="email" value={f.email || ''} onChange={set('email')} /></label>
    <label>Address<input value={f.address || ''} onChange={set('address')} /></label>
    <label>GSTIN (optional)<input value={f.gstin || ''} onChange={set('gstin')} maxLength={15} /></label>
    <label>ID proof type<input value={f.id_proof_type || ''} onChange={set('id_proof_type')} placeholder="Aadhaar, PAN, Driving licence" /></label>
    {err && <p className="err">{err}</p>}
    <div className="row"><button disabled={busy}>Save customer</button><button type="button" className="ghost" onClick={onCancel}>Cancel</button></div>
  </form>)
}

function VehicleForm({ customerId, initial, onSaved, onCancel }) {
  const [f, setF] = useState({ ...VB, ...initial }), [err, setErr] = useState('')
  const set = k => e => setF({ ...f, [k]: e.target.value })
  async function save(e) {
    e.preventDefault(); setErr('')
    const row = clean({ ...f, reg_no: f.reg_no.replace(/\s/g, '').toUpperCase(), vin: f.vin?.toUpperCase(), mfg_year: f.mfg_year || null, odometer: f.odometer || null })
    const q = initial?.id ? supabase.from('vehicles').update(row).eq('id', initial.id) : supabase.from('vehicles').insert({ ...row, customer_id: customerId })
    const { error } = await q
    if (error) return setErr(error.code === '23505' ? 'This registration number or VIN already exists.' : error.message)
    onSaved()
  }
  const fields = [['reg_no', 'Registration no'], ['brand', 'Brand'], ['model', 'Model'], ['variant', 'Variant'], ['mfg_year', 'Year'], ['fuel', 'Fuel'], ['colour', 'Colour'], ['vin', 'VIN / chassis'], ['engine_no', 'Engine no'], ['odometer', 'Odometer (km)']]
  return (<form className="panel form" onSubmit={save}><h4>{initial?.id ? 'Edit vehicle' : 'Add vehicle'}</h4>
    {fields.map(([k, l]) => <label key={k}>{l}<input value={f[k] ?? ''} onChange={set(k)} required={k === 'reg_no'} /></label>)}
    {err && <p className="err">{err}</p>}<div className="row"><button>Save vehicle</button><button type="button" className="ghost" onClick={onCancel}>Cancel</button></div></form>)
}

function Detail({ c, onBack, onEdit }) {
  const [vehicles, setV] = useState([]), [docs, setD] = useState([]), [jobs, setJ] = useState([]), [inv, setI] = useState([]), [paid, setP] = useState({})
  const [vf, setVf] = useState(null), [docType, setDocType] = useState('ID proof'), [msg, setMsg] = useState('')
  async function load() {
    const [v, d, j, i] = await Promise.all([
      supabase.from('vehicles').select('*').eq('customer_id', c.id),
      supabase.from('customer_documents').select('*').eq('customer_id', c.id).order('created_at', { ascending: false }),
      supabase.from('job_cards').select('id,job_no,status,created_at,vehicle_id').eq('customer_id', c.id).order('created_at', { ascending: false }),
      supabase.from('invoices').select('id,invoice_no,kind,total,status,created_at').eq('customer_id', c.id).neq('status', 'cancelled').order('created_at', { ascending: false })])
    setV(v.data || []); setD(d.data || []); setJ(j.data || []); setI(i.data || [])
    const ids = (i.data || []).map(x => x.id)
    if (ids.length) {
      const { data: p } = await supabase.from('invoice_net_paid').select('invoice_id,net_paid').in('invoice_id', ids)
      const m = {}; (p || []).forEach(x => { m[x.invoice_id] = Number(x.net_paid) }); setP(m)
    }
  }
  useEffect(() => { load() }, [c.id])
  async function upload(e) {
    const file = e.target.files[0]; if (!file) return
    if (file.size > 10 * 1024 * 1024) return setMsg('File must be under 10 MB.')
    setMsg('Uploading...')
    const path = `${c.id}/${Date.now()}_${file.name.replace(/[^\w.-]/g, '_')}`
    const up = await supabase.storage.from('customer-docs').upload(path, file)
    if (up.error) return setMsg('Upload failed: ' + up.error.message)
    const ins = await supabase.from('customer_documents').insert({ customer_id: c.id, doc_type: docType, file_name: file.name, path, uploaded_by: (await supabase.auth.getUser()).data.user.id })
    if (ins.error) { await supabase.storage.from('customer-docs').remove([path]); return setMsg('Could not save record: ' + ins.error.message) }
    setMsg('Uploaded.'); e.target.value = ''; load()
  }
  async function open(path) { const { data, error } = await supabase.storage.from('customer-docs').createSignedUrl(path, 60); if (error) setMsg(error.message); else window.open(data.signedUrl, '_blank') }
  const billed = inv.filter(i => ['gst', 'non_gst', 'debit_note'].includes(i.kind)), credits = inv.filter(i => i.kind === 'credit_note').reduce((s, i) => s + Number(i.total), 0)
  const dues = Math.max(0, billed.reduce((s, i) => s + Math.max(0, Number(i.total) - (paid[i.id] || 0)), 0) - credits)
  return (<div>
    <button className="ghost" onClick={onBack}>Back to customers</button>
    <div className="panel"><h2>{c.name}</h2><p className="muted">{c.customer_code} | {c.mobile}{c.whatsapp ? ' | WhatsApp ' + c.whatsapp : ''}{c.email ? ' | ' + c.email : ''}</p>
      <p>{c.address || 'No address recorded'}</p><p>Pending dues (verified payments only): <b>{inr(dues)}</b></p><button onClick={onEdit}>Edit customer</button></div>
    <h3>Vehicles</h3>
    {vf ? <VehicleForm customerId={c.id} initial={vf.id ? vf : null} onSaved={() => { setVf(null); load() }} onCancel={() => setVf(null)} />
      : <><button onClick={() => setVf({})}>Add vehicle</button>
        <table><thead><tr><th>Reg no</th><th>Vehicle</th><th>Year</th><th>Fuel</th><th></th></tr></thead><tbody>
          {vehicles.map(v => <tr key={v.id}><td>{v.reg_no}</td><td>{[v.brand, v.model, v.variant].filter(Boolean).join(' ')}</td><td>{v.mfg_year}</td><td>{v.fuel}</td><td><button className="ghost" onClick={() => setVf(v)}>Edit</button></td></tr>)}
          {!vehicles.length && <tr><td colSpan="5" className="muted">No vehicles yet. Add the first one.</td></tr>}</tbody></table></>}
    <h3>Documents</h3>
    <div className="row"><select value={docType} onChange={e => setDocType(e.target.value)}>{['ID proof', 'Address proof', 'RC', 'Insurance', 'Agreement', 'Other'].map(t => <option key={t}>{t}</option>)}</select><input type="file" onChange={upload} /></div>
    {msg && <p className="muted">{msg}</p>}
    <table><tbody>{docs.map(d => <tr key={d.id}><td>{d.doc_type}</td><td>{d.file_name}</td><td>{dmy(d.created_at)}</td><td><button className="ghost" onClick={() => open(d.path)}>Open</button></td></tr>)}
      {!docs.length && <tr><td className="muted">No documents uploaded.</td></tr>}</tbody></table>
    <h3>Service history</h3>
    <table><tbody>{jobs.map(j => <tr key={j.id}><td>{j.job_no}</td><td>{vehicles.find(v => v.id === j.vehicle_id)?.reg_no}</td><td>{j.status}</td><td>{dmy(j.created_at)}</td></tr>)}
      {!jobs.length && <tr><td className="muted">No job cards yet. They appear after Phase 4.</td></tr>}</tbody></table>
    <h3>Invoices and payments</h3>
    <table><tbody>{inv.map(i => <tr key={i.id}><td>{i.invoice_no}</td><td>{dmy(i.created_at)}</td><td>{inr(i.total)}</td><td>Paid {inr(paid[i.id] || 0)}</td><td>{i.status}</td></tr>)}
      {!inv.length && <tr><td className="muted">No invoices yet. They appear after Phase 5.</td></tr>}</tbody></table>
  </div>)
}

export default function Customers() {
  const [rows, setRows] = useState([]), [q, setQ] = useState(''), [mode, setMode] = useState('list'), [sel, setSel] = useState(null), [err, setErr] = useState('')
  async function load() {
    const t = q.trim().replace(/[%,()]/g, '')
    let ids = null
    if (t) { const { data } = await supabase.from('vehicles').select('customer_id').ilike('reg_no', `%${t}%`); ids = (data || []).map(x => x.customer_id).filter(Boolean) }
    let query = supabase.from('customers').select('*').order('created_at', { ascending: false }).limit(500)
    if (t) query = query.or([`name.ilike.%${t}%`, `mobile.ilike.%${t}%`, `customer_code.ilike.%${t}%`, ids.length ? `id.in.(${ids.join(',')})` : null].filter(Boolean).join(','))
    const { data, error } = await query
    if (error) setErr(error.message); else { setErr(''); setRows(data) }
  }
  useEffect(() => { const h = setTimeout(load, 250); return () => clearTimeout(h) }, [q])
  function exportCsv() {
    const cols = ['customer_code', 'name', 'mobile', 'whatsapp', 'email', 'address', 'created_at']
    const esc = v => `"${String(v ?? '').replace(/"/g, '""')}"`
    const csv = [cols.join(','), ...rows.map(r => cols.map(c => esc(c === 'created_at' ? dmy(r[c]) : r[c])).join(','))].join('\n')
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' })); a.download = 'customers.csv'; a.click()
  }
  if (mode === 'form') return <CustomerForm initial={sel} onCancel={() => setMode(sel ? 'detail' : 'list')} onSaved={d => { setSel(d); setMode('detail'); load() }} />
  if (mode === 'detail') return <Detail c={sel} onBack={() => { setSel(null); setMode('list') }} onEdit={() => setMode('form')} />
  return (<div><h2>Customers</h2>
    <div className="row"><input placeholder="Search name, mobile, customer ID or registration no" value={q} onChange={e => setQ(e.target.value)} style={{ flex: 1 }} />
      <button onClick={() => { setSel(null); setMode('form') }}>New customer</button><button className="ghost" onClick={exportCsv} disabled={!rows.length}>Export CSV</button></div>
    {err && <p className="err">{err}</p>}
    <div className="scroll"><table><thead><tr><th>ID</th><th>Name</th><th>Mobile</th><th>Address</th></tr></thead><tbody>
      {rows.map(r => <tr key={r.id} className="click" onClick={() => { setSel(r); setMode('detail') }}><td>{r.customer_code}</td><td>{r.name}</td><td>{r.mobile}</td><td>{r.address}</td></tr>)}
      {!rows.length && <tr><td colSpan="4" className="muted">{q ? 'No customers match this search.' : 'No customers yet. Add your first customer.'}</td></tr>}</tbody></table></div></div>)
}
