import { useEffect, useState } from 'react'
import { supabase } from './supabase'
import SignaturePad from './SignaturePad'

// Default checklists, edit these lists to match your workshop
const FINAL = ['Repair work verified', 'Vehicle cleaned', 'Test drive done', 'Warning lights checked', 'Customer informed of work done']
const HAND = ['Keys handed over', 'Service documents handed over', 'Bills handed over', 'Replaced parts returned if asked', 'Personal belongings returned']
const inr = n => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(n || 0)
const dmy = d => d ? new Date(d).toLocaleString('en-GB', { dateStyle: 'short', timeStyle: 'short' }) : ''
const late = d => d && new Date(d) < new Date()

function Receipt({ id, onBack }) {
  const [d, setD] = useState(null)
  useEffect(() => { (async () => {
    const [a, s] = await Promise.all([supabase.from('deliveries').select('*, job_cards(job_no, customers(name,mobile), vehicles(reg_no,brand,model))').eq('id', id).single(), supabase.from('business_settings').select('*').eq('id', 1).single()])
    const sig = await supabase.storage.from('signatures').createSignedUrl(a.data.signature_path, 3600); setD({ r: a.data, biz: s.data || {}, sig: sig.data?.signedUrl })
  })() }, [id])
  if (!d) return <p className="muted">Loading...</p>
  const { r, biz } = d, j = r.job_cards
  const tick = o => Object.entries(o || {}).map(([k, v]) => <div key={k}>{v ? '[x]' : '[ ]'} {k}</div>)
  return (<div><div className="row noprint"><button className="ghost" onClick={onBack}>Back</button><button onClick={() => window.print()}>Print or save as PDF</button></div>
    <div className="panel doc fmt-a4"><div className="docHead"><div><h2>{biz.business_name || 'Business name not set'}</h2><div>{biz.address}</div><div>{biz.phone}</div></div><div className="right"><h3>DELIVERY RECEIPT</h3><div>No: {r.receipt_no}</div><div>{dmy(r.delivered_at)}</div></div></div>
      <p>Job {j.job_no} | {j.vehicles?.reg_no} {j.vehicles?.brand} {j.vehicles?.model}<br />Customer: {j.customers?.name} ({j.customers?.mobile})<br />Received by: <b>{r.received_by_name}</b></p>
      <div className="grid"><div><b>Final inspection</b>{tick(r.final_check)}</div><div><b>Keys and documents</b>{tick(r.handover_check)}</div></div>
      {r.notes && <p>Notes: {r.notes}</p>}{d.sig && <div><div>Customer signature</div><img src={d.sig} alt="Customer signature" style={{ maxWidth: 260, border: '1px solid var(--line)' }} /></div>}<div className="tag">Made by TAQVION</div></div></div>)
}

function Handover({ id, onBack, onDone }) {
  const [d, setD] = useState(null), [fin, setFin] = useState({}), [hand, setHand] = useState({}), [by, setBy] = useState(''), [notes, setNotes] = useState(''), [sig, setSig] = useState(null), [reason, setReason] = useState(''), [msg, setMsg] = useState(''), [urls, setUrls] = useState([]), [busy, setBusy] = useState(false)
  async function load() {
    const [a, i, s, p] = await Promise.all([supabase.from('job_cards').select('*, customers(name,mobile), vehicles(reg_no,brand,model)').eq('id', id).single(), supabase.from('invoices').select('id,invoice_no,total,status').eq('job_card_id', id).in('kind', ['gst', 'non_gst']).neq('status', 'cancelled'),
      supabase.from('business_settings').select('delivery_min_paid_percent').eq('id', 1).single(), supabase.from('job_card_photos').select('*').eq('job_card_id', id).eq('kind', 'final')])
    const ids = (i.data || []).map(x => x.id), n = ids.length ? (await supabase.from('invoice_net_paid').select('invoice_id,net_paid').in('invoice_id', ids)).data || [] : []
    setD({ j: a.data, inv: i.data || [], net: n, pct: Number(s.data?.delivery_min_paid_percent ?? 100) })
    if (p.data?.length) { const { data } = await supabase.storage.from('job-photos').createSignedUrls(p.data.map(x => x.path), 3600); setUrls((data || []).map(x => x.signedUrl)) } else setUrls([])
  }
  useEffect(() => { load() }, [id])
  if (!d) return <p className="muted">Loading...</p>
  const { j, inv, net, pct } = d, due = inv.reduce((s, x) => s + Number(x.total), 0), paid = net.reduce((s, x) => s + Number(x.net_paid), 0), payOk = due > 0 && paid >= due * pct / 100, cleared = payOk || !!j.credit_exception_by
  async function photo(e) {
    const f = e.target.files[0]; if (!f) return; const path = `${id}/${Date.now()}_${f.name.replace(/[^\w.-]/g, '_')}`
    const up = await supabase.storage.from('job-photos').upload(path, f); if (up.error) return setMsg(up.error.message)
    const ins = await supabase.from('job_card_photos').insert({ job_card_id: id, kind: 'final', path, file_name: f.name, uploaded_by: (await supabase.auth.getUser()).data.user.id })
    if (ins.error) { await supabase.storage.from('job-photos').remove([path]); return setMsg(ins.error.message) } e.target.value = ''; load()
  }
  async function complete() {
    setBusy(true); setMsg(''); const path = `delivery/${id}/${Date.now()}.png`
    const up = await supabase.storage.from('signatures').upload(path, sig, { contentType: 'image/png' }); if (up.error) { setBusy(false); return setMsg(up.error.message) }
    const { data, error } = await supabase.rpc('complete_delivery', { p_job: id, p_received_by: by, p_final: fin, p_handover: hand, p_notes: notes, p_sig: path })
    if (error) { await supabase.storage.from('signatures').remove([path]); setBusy(false); return setMsg(error.message) } onDone(data)
  }
  const Chk = ({ items, v, set }) => <div className="checks">{items.map(i => <label className="chk" key={i}><input type="checkbox" checked={!!v[i]} onChange={e => set({ ...v, [i]: e.target.checked })} />{i}</label>)}</div>
  return (<div><button className="ghost" onClick={onBack}>Back to delivery</button>
    <div className="panel"><h2>Hand over {j.job_no}</h2><p>{j.vehicles?.reg_no} {j.vehicles?.brand} {j.vehicles?.model} | {j.customers?.name} ({j.customers?.mobile})</p><p>Expected {dmy(j.expected_delivery)}</p></div>
    <div className="panel"><h3>Payment check</h3>{inv.map(x => <div key={x.id}>{x.invoice_no}: {inr(x.total)} ({x.status})</div>)}{!inv.length && <p className="err">No invoice for this job yet. Create it in Billing.</p>}
      <p>Total {inr(due)} | Net verified paid {inr(paid)} | Required {pct}% = {inr(due * pct / 100)}</p>
      {payOk ? <p>Payment requirement met.</p> : j.credit_exception_by ? <p className="err">Credit exception authorized: {j.credit_exception_reason}</p>
        : <div className="row"><span className="err">Payment is not verified in full.</span><input placeholder="Credit exception reason (owner or manager only)" value={reason} onChange={e => setReason(e.target.value)} style={{ flex: 1 }} />
          <button className="ghost" disabled={!reason} onClick={async () => { const { error } = await supabase.rpc('authorize_credit_exception', { p_job: id, p_reason: reason }); setMsg(error ? error.message : ''); if (!error) load() }}>Authorize exception</button></div>}</div>
    {msg && <p className="err">{msg}</p>}
    <div className="panel form"><h3>Final inspection</h3><Chk items={FINAL} v={fin} set={setFin} /><h3>Keys and documents</h3><Chk items={HAND} v={hand} set={setHand} />
      <h3>Vehicle condition photos</h3><input type="file" accept="image/*" onChange={photo} /><div className="photos">{urls.map(u => <img key={u} src={u} alt="Final" />)}</div>
      <label>Received by (name)<input value={by} onChange={e => setBy(e.target.value)} /></label><label>Notes<input value={notes} onChange={e => setNotes(e.target.value)} /></label>
      <b>Customer signature</b><SignaturePad onChange={setSig} />
      <button disabled={!cleared || !by || !sig || busy} onClick={complete}>Complete delivery</button>{!cleared && <p className="muted">Delivery stays locked until payment is verified or an exception is authorized.</p>}</div></div>)
}

export default function Delivery() {
  const [jobs, setJobs] = useState([]), [hist, setHist] = useState([]), [tab, setTab] = useState('ready'), [mode, setMode] = useState('list'), [sel, setSel] = useState(null), [err, setErr] = useState('')
  useEffect(() => {
    (async () => {
      const [a, b] = await Promise.all([supabase.from('job_cards').select('id,job_no,status,expected_delivery,customers(name,mobile),vehicles(reg_no,model)').neq('status', 'Delivered').order('expected_delivery', { nullsFirst: false }).limit(300),
        supabase.from('deliveries').select('id,receipt_no,delivered_at,received_by_name,job_cards(job_no,customers(name),vehicles(reg_no))').order('delivered_at', { ascending: false }).limit(300)])
      if (a.error) return setErr(a.error.message); setErr(''); setJobs(a.data); setHist(b.data || [])
    })()
  }, [mode])
  const ready = jobs.filter(j => j.status === 'Ready for Delivery'), over = jobs.filter(j => late(j.expected_delivery))
  if (mode === 'receipt') return <Receipt id={sel} onBack={() => setMode('list')} />
  if (mode === 'handover') return <Handover id={sel} onBack={() => setMode('list')} onDone={id => { setSel(id); setMode('receipt') }} />
  const list = tab === 'ready' ? ready : over
  return (<div><h2>Delivery</h2>{over.length > 0 && <p className="err">{over.length} vehicle(s) are past the expected delivery date.</p>}
    <div className="row">{[['ready', `Ready (${ready.length})`], ['overdue', `Overdue (${over.length})`], ['history', 'Delivery history']].map(([k, l]) => <button key={k} className={tab === k ? '' : 'ghost'} onClick={() => setTab(k)}>{l}</button>)}</div>
    {err && <p className="err">{err}</p>}
    {tab !== 'history' ? <div className="scroll"><table><thead><tr><th>Job</th><th>Customer</th><th>Vehicle</th><th>Status</th><th>Expected</th></tr></thead><tbody>
      {list.map(j => <tr key={j.id} className="click" onClick={() => { if (j.status === 'Ready for Delivery') { setSel(j.id); setMode('handover') } }}><td>{j.job_no}</td><td>{j.customers?.name}</td><td>{j.vehicles?.reg_no} {j.vehicles?.model}</td><td>{j.status}</td><td className={late(j.expected_delivery) ? 'err' : ''}>{dmy(j.expected_delivery)}</td></tr>)}
      {!list.length && <tr><td colSpan="5" className="muted">Nothing here. Move a job to Ready for Delivery in Workshop.</td></tr>}</tbody></table>{tab === 'overdue' && <p className="muted">Only jobs marked Ready for Delivery can be handed over.</p>}</div>
      : <div className="scroll"><table><thead><tr><th>Receipt</th><th>Date</th><th>Job</th><th>Customer</th><th>Vehicle</th><th>Received by</th></tr></thead><tbody>
        {hist.map(h => <tr key={h.id} className="click" onClick={() => { setSel(h.id); setMode('receipt') }}><td>{h.receipt_no}</td><td>{dmy(h.delivered_at)}</td><td>{h.job_cards?.job_no}</td><td>{h.job_cards?.customers?.name}</td><td>{h.job_cards?.vehicles?.reg_no}</td><td>{h.received_by_name}</td></tr>)}
        {!hist.length && <tr><td colSpan="6" className="muted">No deliveries yet.</td></tr>}</tbody></table></div>}</div>)
}
