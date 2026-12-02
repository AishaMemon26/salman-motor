import { useEffect, useState } from 'react'
import { supabase } from './supabase'

// Checklists are defaults you can edit here to match your workshop's own form
const INSPECT = ['Engine', 'Brakes', 'Suspension', 'Lights', 'Battery', 'AC', 'Tyres', 'Wipers', 'Horn', 'Warning lights']
const ACCESS = ['Spare wheel', 'Jack and tools', 'Floor mats', 'Stereo', 'Documents', 'Spare key']
const STATUSES = ['Received', 'Inspection', 'Estimate Pending', 'Customer Approval', 'In Progress', 'Waiting for Parts', 'Quality Check', 'Ready for Delivery', 'Delivered']
const FUEL = ['Empty', '1/4', '1/2', '3/4', 'Full']
const inr = n => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(n || 0)
const dmy = d => d ? new Date(d).toLocaleString('en-GB', { dateStyle: 'short', timeStyle: 'short' }) : ''
const uid = async () => (await supabase.auth.getUser()).data.user.id

function NewJob({ onCreated, onCancel }) {
  const [q, setQ] = useState(''), [cs, setCs] = useState([]), [c, setC] = useState(null), [vs, setVs] = useState([]), [v, setV] = useState(''), [complaint, setComplaint] = useState(''), [err, setErr] = useState('')
  useEffect(() => {
    const t = q.trim().replace(/[%,()]/g, ''); if (t.length < 2) { setCs([]); return }
    const h = setTimeout(() => supabase.from('customers').select('id,name,mobile').or(`name.ilike.%${t}%,mobile.ilike.%${t}%`).limit(8).then(r => setCs(r.data || [])), 250)
    return () => clearTimeout(h)
  }, [q])
  useEffect(() => { if (c) supabase.from('vehicles').select('id,reg_no,brand,model').eq('customer_id', c.id).then(r => { setVs(r.data || []); setV(r.data?.[0]?.id || '') }) }, [c])
  async function go(e) {
    e.preventDefault(); setErr('')
    const { data, error } = await supabase.rpc('create_job_card', { p_customer: c.id, p_vehicle: v, p_complaint: complaint })
    if (error) setErr(error.message); else onCreated(data)
  }
  return (<form className="panel form" onSubmit={go}><h3>New job card</h3>
    {!c ? <><label>Find customer<input value={q} onChange={e => setQ(e.target.value)} placeholder="Name or mobile" /></label>
      {cs.map(x => <button type="button" className="ghost" key={x.id} onClick={() => setC(x)}>{x.name} ({x.mobile})</button>)}</>
      : <><p><b>{c.name}</b> ({c.mobile}) <button type="button" className="ghost" onClick={() => setC(null)}>Change</button></p>
        {vs.length ? <label>Vehicle<select value={v} onChange={e => setV(e.target.value)}>{vs.map(x => <option key={x.id} value={x.id}>{x.reg_no} {x.brand} {x.model}</option>)}</select></label>
          : <p className="err">This customer has no vehicle. Add one in Customers first.</p>}
        <label>Customer complaint<textarea value={complaint} onChange={e => setComplaint(e.target.value)} rows={3} /></label></>}
    {err && <p className="err">{err}</p>}
    <div className="row"><button disabled={!c || !v}>Create job card</button><button type="button" className="ghost" onClick={onCancel}>Cancel</button></div></form>)
}

function Check({ items, value, onChange, locked }) {
  return <div className="checks">{items.map(i => <label key={i} className="chk"><input type="checkbox" disabled={locked} checked={!!value?.[i]} onChange={e => onChange({ ...value, [i]: e.target.checked })} />{i}</label>)}</div>
}

function Job({ id, onBack }) {
  const [j, setJ] = useState(null), [f, setF] = useState({}), [parts, setParts] = useState([]), [lab, setLab] = useState([]), [ph, setPh] = useState([]), [urls, setUrls] = useState({}), [hist, setHist] = useState([]), [mech, setMech] = useState([]), [cat, setCat] = useState([])
  const [pp, setPp] = useState({ part: '', qty: 1 }), [ln, setLn] = useState({ description: '', amount: '' }), [kind, setKind] = useState('damage'), [msg, setMsg] = useState('')
  async function load() {
    const [a, b, c, d, e, m, p] = await Promise.all([
      supabase.from('job_cards').select('*, customers(name,mobile), vehicles(reg_no,brand,model,variant,mfg_year,fuel,colour,vin)').eq('id', id).single(),
      supabase.from('job_card_parts').select('*, parts(name,sku)').eq('job_card_id', id),
      supabase.from('job_card_labour').select('*').eq('job_card_id', id),
      supabase.from('job_card_photos').select('*').eq('job_card_id', id).order('created_at'),
      supabase.from('job_status_history').select('*').eq('job_card_id', id).order('at'),
      supabase.from('profiles').select('id,full_name').eq('role', 'mechanic').eq('active', true),
      supabase.from('parts').select('id,name,sku,stock,selling_price').order('name').limit(1000)])
    setJ(a.data); setF(a.data || {}); setParts(b.data || []); setLab(c.data || []); setPh(d.data || []); setHist(e.data || []); setMech(m.data || []); setCat(p.data || [])
    if (d.data?.length) { const { data } = await supabase.storage.from('job-photos').createSignedUrls(d.data.map(x => x.path), 3600); setUrls(Object.fromEntries((data || []).map(x => [x.path, x.signedUrl]))) }
  }
  useEffect(() => { load() }, [id])
  if (!j) return <p className="muted">Loading job card...</p>
  const locked = j.status === 'Delivered', set = k => e => setF({ ...f, [k]: e.target.value })
  const est = parts.reduce((s, x) => s + x.qty * x.rate, 0) + lab.reduce((s, x) => s + Number(x.amount), 0)
  const run = async p => { const { error } = await p; setMsg(error ? error.message : ''); if (!error) load() }
  const save = () => run(supabase.from('job_cards').update({ complaint: f.complaint, repair_instructions: f.repair_instructions, fuel_level: f.fuel_level, odometer_in: f.odometer_in || null, inspection: f.inspection, accessories: f.accessories, mechanic_id: f.mechanic_id || null, expected_delivery: f.expected_delivery || null, approval_status: f.approval_status, approval_note: f.approval_note }).eq('id', id))
  async function upload(e) {
    const file = e.target.files[0]; if (!file) return
    if (file.size > 10 * 1024 * 1024) return setMsg('Photo must be under 10 MB.')
    const path = `${id}/${Date.now()}_${file.name.replace(/[^\w.-]/g, '_')}`
    const up = await supabase.storage.from('job-photos').upload(path, file); if (up.error) return setMsg(up.error.message)
    const ins = await supabase.from('job_card_photos').insert({ job_card_id: id, kind, path, file_name: file.name, uploaded_by: await uid() })
    if (ins.error) { await supabase.storage.from('job-photos').remove([path]); return setMsg(ins.error.message) }
    e.target.value = ''; load()
  }
  const v = j.vehicles || {}
  return (<div className="jobcard">
    <div className="row noprint"><button className="ghost" onClick={onBack}>Back to jobs</button><button className="ghost" onClick={() => window.print()}>Print job card</button></div>
    <div className="panel"><h2>{j.job_no}</h2><p>{j.customers?.name} ({j.customers?.mobile})</p>
      <p>{v.reg_no} | {[v.brand, v.model, v.variant, v.mfg_year].filter(Boolean).join(' ')} | {v.fuel} {v.colour} | VIN {v.vin || 'n/a'}</p>
      <p className="muted">Opened {dmy(j.created_at)}{j.completed_at ? ' | Completed ' + dmy(j.completed_at) : ''}</p>
      <label className="noprint">Status<select value={j.status} onChange={e => run(supabase.from('job_cards').update({ status: e.target.value }).eq('id', id))} disabled={locked}>
        {STATUSES.filter(s => s !== 'Delivered' || locked).map(s => <option key={s}>{s}</option>)}</select></label>
      <p className="muted noprint">Delivery is recorded in the Delivery module (Phase 8), after payment checks.</p>
      {locked && <p className="err">Delivered jobs are locked.</p>}</div>
    {msg && <p className="err">{msg}</p>}
    <div className="panel form"><h3>Job details</h3>
      <label>Customer complaint<textarea rows={3} value={f.complaint || ''} onChange={set('complaint')} disabled={locked} /></label>
      <label>Repair instructions<textarea rows={3} value={f.repair_instructions || ''} onChange={set('repair_instructions')} disabled={locked} /></label>
      <label>Odometer in (km)<input value={f.odometer_in ?? ''} onChange={set('odometer_in')} inputMode="numeric" disabled={locked} /></label>
      <label>Fuel level<select value={f.fuel_level || ''} onChange={set('fuel_level')} disabled={locked}><option value="">Select</option>{FUEL.map(x => <option key={x}>{x}</option>)}</select></label>
      <label>Mechanic<select value={f.mechanic_id || ''} onChange={set('mechanic_id')} disabled={locked}><option value="">Unassigned</option>{mech.map(m => <option key={m.id} value={m.id}>{m.full_name}</option>)}</select></label>
      <label>Expected delivery<input type="datetime-local" value={f.expected_delivery ? f.expected_delivery.slice(0, 16) : ''} onChange={set('expected_delivery')} disabled={locked} /></label>
      <b>Inspection checklist</b><Check items={INSPECT} value={f.inspection} onChange={x => setF({ ...f, inspection: x })} locked={locked} />
      <b>Accessories received</b><Check items={ACCESS} value={f.accessories} onChange={x => setF({ ...f, accessories: x })} locked={locked} />
      <b>Customer approval and repair authorization</b>
      <label>Approval<select value={f.approval_status} onChange={set('approval_status')} disabled={locked}><option value="pending">Pending</option><option value="approved">Approved</option><option value="rejected">Rejected</option></select></label>
      <label>Approval note (who approved, how)<input value={f.approval_note || ''} onChange={set('approval_note')} disabled={locked} /></label>
      {j.approved_at && <p className="muted">Approved on {dmy(j.approved_at)}</p>}
      <button className="noprint" onClick={save} disabled={locked}>Save changes</button></div>
    <h3>Spare parts used</h3>
    <table><thead><tr><th>Part</th><th>Qty</th><th>Rate</th><th>Amount</th><th className="noprint"></th></tr></thead><tbody>
      {parts.map(x => <tr key={x.id}><td>{x.parts?.name} ({x.parts?.sku})</td><td>{x.qty}</td><td>{inr(x.rate)}</td><td>{inr(x.qty * x.rate)}</td><td className="noprint"><button className="ghost" disabled={locked} onClick={() => run(supabase.rpc('remove_part', { p_row: x.id }))}>Return to stock</button></td></tr>)}
      {!parts.length && <tr><td colSpan="5" className="muted">No parts used yet.</td></tr>}</tbody></table>
    <div className="row noprint"><select value={pp.part} onChange={e => setPp({ ...pp, part: e.target.value })}><option value="">Select part</option>{cat.map(c => <option key={c.id} value={c.id}>{c.name} ({c.sku}) stock {c.stock}</option>)}</select>
      <input type="number" min="0.01" step="0.01" value={pp.qty} onChange={e => setPp({ ...pp, qty: e.target.value })} style={{ width: 80 }} />
      <button disabled={locked || !pp.part} onClick={() => run(supabase.rpc('use_part', { p_job: id, p_part: pp.part, p_qty: Number(pp.qty) }))}>Use part</button></div>
    <p className="muted noprint">Stock is deducted automatically when you use a part.</p>
    <h3>Labour charges</h3>
    <table><tbody>{lab.map(x => <tr key={x.id}><td>{x.description}</td><td>{inr(x.amount)}</td><td className="noprint"><button className="ghost" disabled={locked} onClick={() => run(supabase.from('job_card_labour').delete().eq('id', x.id))}>Remove</button></td></tr>)}
      {!lab.length && <tr><td className="muted">No labour added yet.</td></tr>}</tbody></table>
    <div className="row noprint"><input placeholder="Work description" value={ln.description} onChange={e => setLn({ ...ln, description: e.target.value })} /><input type="number" min="0" placeholder="Amount" value={ln.amount} onChange={e => setLn({ ...ln, amount: e.target.value })} style={{ width: 110 }} />
      <button disabled={locked || !ln.description || ln.amount === ''} onClick={async () => { await run(supabase.from('job_card_labour').insert({ job_card_id: id, description: ln.description, amount: Number(ln.amount), created_by: await uid() })); setLn({ description: '', amount: '' }) }}>Add labour</button></div>
    <div className="panel"><b>Estimated cost: {inr(est)}</b> <span className="muted">(before GST and discount, taxes arrive with billing in Phase 5)</span></div>
    <h3>Photos</h3>
    <div className="row noprint"><select value={kind} onChange={e => setKind(e.target.value)}><option value="intake">Intake</option><option value="damage">Existing damage</option><option value="final">Final</option></select><input type="file" accept="image/*" onChange={upload} /></div>
    <div className="photos">{ph.map(p => <figure key={p.id}>{urls[p.path] && <img src={urls[p.path]} alt={p.kind} />}<figcaption>{p.kind}</figcaption></figure>)}{!ph.length && <p className="muted">No photos yet.</p>}</div>
    <h3>Status history</h3>
    <table><tbody>{hist.map(h => <tr key={h.id}><td>{dmy(h.at)}</td><td>{h.from_status || 'Start'} to {h.to_status}</td></tr>)}{!hist.length && <tr><td className="muted">No status changes yet.</td></tr>}</tbody></table>
  </div>)
}

export default function Workshop() {
  const [rows, setRows] = useState([]), [q, setQ] = useState(''), [st, setSt] = useState(''), [mode, setMode] = useState('list'), [sel, setSel] = useState(null), [err, setErr] = useState('')
  async function load() {
    let query = supabase.from('job_cards').select('id,job_no,status,created_at,expected_delivery,customers(name,mobile),vehicles(reg_no,brand,model)').order('created_at', { ascending: false }).limit(300)
    if (st) query = query.eq('status', st)
    const { data, error } = await query; if (error) setErr(error.message); else { setErr(''); setRows(data) }
  }
  useEffect(() => { load() }, [st, mode])
  const t = q.trim().toLowerCase()
  const shown = rows.filter(r => !t || [r.job_no, r.customers?.name, r.customers?.mobile, r.vehicles?.reg_no].some(x => x?.toLowerCase().includes(t)))
  if (mode === 'new') return <NewJob onCancel={() => setMode('list')} onCreated={id => { setSel(id); setMode('job') }} />
  if (mode === 'job') return <Job id={sel} onBack={() => setMode('list')} />
  return (<div><h2>Workshop</h2>
    <div className="row"><input placeholder="Search job no, customer, mobile or registration" value={q} onChange={e => setQ(e.target.value)} style={{ flex: 1 }} />
      <select value={st} onChange={e => setSt(e.target.value)}><option value="">All statuses</option>{STATUSES.map(s => <option key={s}>{s}</option>)}</select><button onClick={() => setMode('new')}>New job card</button></div>
    {err && <p className="err">{err}</p>}
    <div className="scroll"><table><thead><tr><th>Job</th><th>Customer</th><th>Vehicle</th><th>Status</th><th>Expected</th></tr></thead><tbody>
      {shown.map(r => <tr key={r.id} className="click" onClick={() => { setSel(r.id); setMode('job') }}><td>{r.job_no}</td><td>{r.customers?.name}</td><td>{r.vehicles?.reg_no} {r.vehicles?.model}</td><td>{r.status}</td><td>{dmy(r.expected_delivery)}</td></tr>)}
      {!shown.length && <tr><td colSpan="5" className="muted">No job cards found. Create the first one.</td></tr>}</tbody></table></div></div>)
}
