import { useEffect, useState } from 'react'
import { supabase } from './supabase'
import SignaturePad from './SignaturePad'

const KINDS = { repair_authorization: 'Repair authorization', estimate_approval: 'Estimate approval', terms: 'Customer terms and conditions', vehicle_purchase: 'Vehicle purchase agreement', vehicle_sale: 'Vehicle sale agreement', delivery_ack: 'Delivery acknowledgment', payment_ack: 'Payment acknowledgment' }
const NEEDS_JOB = ['repair_authorization', 'estimate_approval', 'delivery_ack', 'payment_ack']
const dmy = d => d ? new Date(d).toLocaleString('en-GB', { dateStyle: 'short', timeStyle: 'short' }) : ''
const HELP = '{{agreement_no}} {{date}} {{business_name}} {{business_address}} {{business_gstin}} {{customer_name}} {{customer_mobile}} {{customer_address}} {{vehicle}} {{reg_no}} {{chassis_no}} {{engine_no}} {{job_no}} {{sale_no}} {{amount}} {{seller_name}} {{seller_mobile}} {{seller_address}} {{purchase_price}} {{payment_mode}} {{reference}}'

function NewAgreement({ onDone, onCancel }) {
  const [kind, setKind] = useState('repair_authorization'), [q, setQ] = useState(''), [cs, setCs] = useState([]), [c, setC] = useState(null), [jobs, setJobs] = useState([]), [job, setJob] = useState(''), [sales, setSales] = useState([]), [sale, setSale] = useState(''), [cars, setCars] = useState([]), [car, setCar] = useState(''), [x, setX] = useState({ amount: '', payment_mode: '', reference: '' }), [err, setErr] = useState('')
  useEffect(() => {
    const t = q.trim().replace(/[%,()]/g, ''); if (t.length < 2) { setCs([]); return }
    const h = setTimeout(() => supabase.from('customers').select('id,name,mobile').or(`name.ilike.%${t}%,mobile.ilike.%${t}%`).limit(8).then(r => setCs(r.data || [])), 250); return () => clearTimeout(h)
  }, [q])
  useEffect(() => { if (!c) return; supabase.from('job_cards').select('id,job_no').eq('customer_id', c.id).order('created_at', { ascending: false }).then(r => setJobs(r.data || [])); supabase.from('car_sales').select('id,sale_no').eq('customer_id', c.id).neq('status', 'cancelled').then(r => setSales(r.data || [])) }, [c])
  useEffect(() => { if (kind === 'vehicle_purchase') supabase.from('car_purchases').select('car_id, car_stock(reg_no,brand,model)').then(r => setCars(r.data || [])) }, [kind])
  const isPurchase = kind === 'vehicle_purchase', isSale = kind === 'vehicle_sale', ready = isPurchase ? !!car : !!c && (!NEEDS_JOB.includes(kind) || kind === 'terms' || !!job) && (!isSale || !!sale)
  async function go(e) {
    e.preventDefault(); setErr('')
    const extra = kind === 'payment_ack' ? Object.fromEntries(Object.entries(x).filter(([, v]) => v)) : {}
    const { data, error } = await supabase.rpc('create_agreement', { p_kind: kind, p_customer: isPurchase ? null : c.id, p_job: NEEDS_JOB.includes(kind) ? job || null : null, p_sale: isSale ? sale : null, p_car: isPurchase ? car : null, p_extra: extra })
    if (error) setErr(error.message); else onDone(data)
  }
  return (<form className="panel form" onSubmit={go}><h3>New agreement</h3>
    <label>Type<select value={kind} onChange={e => { setKind(e.target.value); setJob(''); setSale('') }}>{Object.entries(KINDS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
    {isPurchase ? <label>Purchased car<select value={car} onChange={e => setCar(e.target.value)}><option value="">Select</option>{cars.map(p => <option key={p.car_id} value={p.car_id}>{p.car_stock?.reg_no} {p.car_stock?.brand} {p.car_stock?.model}</option>)}</select></label>
      : !c ? <><label>Find customer<input value={q} onChange={e => setQ(e.target.value)} placeholder="Name or mobile" /></label>{cs.map(k => <button type="button" className="ghost" key={k.id} onClick={() => setC(k)}>{k.name} ({k.mobile})</button>)}</>
        : <><p><b>{c.name}</b> <button type="button" className="ghost" onClick={() => { setC(null); setJob(''); setSale('') }}>Change</button></p>
          {NEEDS_JOB.includes(kind) && kind !== 'terms' && <label>Job card<select value={job} onChange={e => setJob(e.target.value)}><option value="">Select</option>{jobs.map(j => <option key={j.id} value={j.id}>{j.job_no}</option>)}</select></label>}
          {isSale && <label>Car sale<select value={sale} onChange={e => setSale(e.target.value)}><option value="">Select</option>{sales.map(s => <option key={s.id} value={s.id}>{s.sale_no}</option>)}</select></label>}</>}
    {kind === 'payment_ack' && <>{[['amount', 'Amount received'], ['payment_mode', 'Payment mode'], ['reference', 'Reference']].map(([k, l]) => <label key={k}>{l}<input value={x[k]} onChange={e => setX({ ...x, [k]: e.target.value })} /></label>)}</>}
    {err && <p className="err">{err}</p>}<div className="row"><button disabled={!ready}>Create agreement</button><button type="button" className="ghost" onClick={onCancel}>Cancel</button></div></form>)
}

function Agreement({ id, onBack }) {
  const [a, setA] = useState(null), [files, setFiles] = useState([]), [biz, setBiz] = useState({}), [sigUrl, setSigUrl] = useState(''), [sig, setSig] = useState(null), [name, setName] = useState(''), [bsign, setBsign] = useState(''), [reason, setReason] = useState(''), [msg, setMsg] = useState('')
  async function load() {
    const [x, f, s] = await Promise.all([supabase.from('agreements').select('*').eq('id', id).single(), supabase.from('agreement_files').select('*').eq('agreement_id', id).order('created_at'), supabase.from('business_settings').select('*').eq('id', 1).single()])
    setA(x.data); setFiles(f.data || []); setBiz(s.data || {})
    if (x.data?.signature_path) { const u = await supabase.storage.from('signatures').createSignedUrl(x.data.signature_path, 3600); setSigUrl(u.data?.signedUrl || '') }
  }
  useEffect(() => { load() }, [id])
  if (!a) return <p className="muted">Loading...</p>
  async function sign() {
    const path = `agreement/${id}/${Date.now()}.png`, up = await supabase.storage.from('signatures').upload(path, sig, { contentType: 'image/png' }); if (up.error) return setMsg(up.error.message)
    const { error } = await supabase.rpc('sign_agreement', { p_id: id, p_signer: name, p_sig: path, p_business_signer: bsign }); if (error) { await supabase.storage.from('signatures').remove([path]); return setMsg(error.message) } setMsg(''); load()
  }
  async function scan(e) {
    const f = e.target.files[0]; if (!f) return; const path = `${id}/${Date.now()}_${f.name.replace(/[^\w.-]/g, '_')}`
    const up = await supabase.storage.from('agreement-files').upload(path, f); if (up.error) return setMsg(up.error.message)
    const ins = await supabase.from('agreement_files').insert({ agreement_id: id, file_name: f.name, path, uploaded_by: (await supabase.auth.getUser()).data.user.id }); if (ins.error) { await supabase.storage.from('agreement-files').remove([path]); return setMsg(ins.error.message) } e.target.value = ''; load()
  }
  const open = async p => { const { data, error } = await supabase.storage.from('agreement-files').createSignedUrl(p, 60); if (error) setMsg(error.message); else window.open(data.signedUrl, '_blank') }
  return (<div><div className="row noprint"><button className="ghost" onClick={onBack}>Back</button><button onClick={() => window.print()}>Print or save as PDF</button></div>
    {msg && <p className="err noprint">{msg}</p>}
    <div className="panel doc fmt-a4"><div className="docHead"><div><h3>{biz.business_name || 'Business name not set'}</h3><div>{biz.address}</div></div><div className="right"><div>{a.agreement_no}</div><div>{a.status}</div></div></div>
      <pre className="agr">{a.body}</pre>
      {a.status === 'signed' && <div><div>Signed by {a.signer_name} on {dmy(a.signed_at)}{a.business_signer ? `, for ${biz.business_name || 'business'}: ${a.business_signer}` : ''}</div>{sigUrl && <img src={sigUrl} alt="Signature" style={{ maxWidth: 260, border: '1px solid var(--line)' }} />}</div>}
      {a.status === 'cancelled' && <p className="err">Cancelled: {a.cancel_reason}</p>}<div className="tag">Made by TAQVION | Template version {a.template_version}</div></div>
    {a.status === 'draft' && <div className="panel form noprint"><h3>Capture signature</h3><label>Signer name<input value={name} onChange={e => setName(e.target.value)} /></label><label>Signed for the business by (optional)<input value={bsign} onChange={e => setBsign(e.target.value)} /></label>
      <SignaturePad onChange={setSig} /><button disabled={!name || !sig} onClick={sign}>Save signed agreement</button></div>}
    <div className="noprint"><h3>Signed document history</h3><table><tbody>{files.map(f => <tr key={f.id}><td>{f.file_name}</td><td>{dmy(f.created_at)}</td><td><button className="ghost" onClick={() => open(f.path)}>Open</button></td></tr>)}{!files.length && <tr><td className="muted">No scanned copies uploaded.</td></tr>}</tbody></table>
      <input type="file" onChange={scan} />
      {a.status !== 'cancelled' && <div className="row"><input placeholder="Reason to cancel" value={reason} onChange={e => setReason(e.target.value)} /><button className="ghost" disabled={!reason} onClick={async () => { const { error } = await supabase.rpc('cancel_agreement', { p_id: id, p_reason: reason }); setMsg(error ? error.message : ''); if (!error) load() }}>Cancel agreement</button></div>}</div></div>)
}

function Templates() {
  const [rows, setRows] = useState([]), [sel, setSel] = useState(null), [f, setF] = useState({}), [msg, setMsg] = useState('')
  const load = () => supabase.from('agreement_templates').select('*').order('kind').then(r => setRows(r.data || []))
  useEffect(() => { load() }, [])
  const run = async p => { const { error } = await p; setMsg(error ? error.message : 'Done.'); if (!error) { load(); setSel(null) } }
  if (sel) return (<div className="panel form"><h3>{KINDS[sel.kind]}</h3><label>Title<input value={f.title} onChange={e => setF({ ...f, title: e.target.value })} /></label>
    <label>Text<textarea rows={16} value={f.body} onChange={e => setF({ ...f, body: e.target.value })} /></label><p className="muted">Placeholders: {HELP}</p><p className="muted">Saving makes a new version that must be approved again.</p>
    <div className="row"><button onClick={() => run(supabase.rpc('save_template', { p_kind: sel.kind, p_title: f.title, p_body: f.body }))}>Save as new version</button><button className="ghost" onClick={() => setSel(null)}>Cancel</button></div>{msg && <p className="err">{msg}</p>}</div>)
  return (<div><p className="muted">The seeded text only holds the factual fields. Add your own terms, have them reviewed, then approve. Agreements can only be made from approved templates. Only the owner can edit or approve.</p>{msg && <p className="err">{msg}</p>}
    <table><thead><tr><th>Template</th><th>Version</th><th>Status</th><th></th></tr></thead><tbody>{rows.map(t => <tr key={t.id}><td>{KINDS[t.kind] || t.kind}</td><td>{t.version}</td><td>{t.approved ? 'Approved' : 'Not approved'}</td>
      <td className="row"><button className="ghost" onClick={() => { setSel(t); setF({ title: t.title, body: t.body }) }}>Edit</button>{!t.approved && <button onClick={() => run(supabase.rpc('approve_template', { p_kind: t.kind }))}>Approve</button>}</td></tr>)}</tbody></table></div>)
}

export default function Agreements() {
  const [rows, setRows] = useState([]), [tab, setTab] = useState('list'), [mode, setMode] = useState('list'), [sel, setSel] = useState(null), [k, setK] = useState(''), [err, setErr] = useState('')
  useEffect(() => { let q = supabase.from('agreements').select('id,agreement_no,kind,party_name,status,created_at').order('created_at', { ascending: false }).limit(300); if (k) q = q.eq('kind', k); q.then(r => r.error ? setErr(r.error.message) : (setErr(''), setRows(r.data))) }, [k, mode])
  if (mode === 'new') return <NewAgreement onCancel={() => setMode('list')} onDone={id => { setSel(id); setMode('view') }} />
  if (mode === 'view') return <Agreement id={sel} onBack={() => setMode('list')} />
  return (<div><h2>Agreements</h2><div className="row"><button className={tab === 'list' ? '' : 'ghost'} onClick={() => setTab('list')}>Agreements</button><button className={tab === 'tpl' ? '' : 'ghost'} onClick={() => setTab('tpl')}>Templates</button></div>
    {tab === 'tpl' ? <Templates /> : <><div className="row"><select value={k} onChange={e => setK(e.target.value)}><option value="">All types</option>{Object.entries(KINDS).map(([a, b]) => <option key={a} value={a}>{b}</option>)}</select><button onClick={() => setMode('new')}>New agreement</button></div>
      {err && <p className="err">{err}</p>}<div className="scroll"><table><thead><tr><th>No</th><th>Type</th><th>Party</th><th>Date</th><th>Status</th></tr></thead><tbody>
        {rows.map(r => <tr key={r.id} className="click" onClick={() => { setSel(r.id); setMode('view') }}><td>{r.agreement_no}</td><td>{KINDS[r.kind]}</td><td>{r.party_name}</td><td>{dmy(r.created_at)}</td><td>{r.status}</td></tr>)}
        {!rows.length && <tr><td colSpan="5" className="muted">No agreements yet. Approve a template first, then create one.</td></tr>}</tbody></table></div></>}</div>)
}
