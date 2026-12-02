import { useEffect, useState } from 'react'
import { supabase } from './supabase'

const KIND = { gst: 'GST tax invoice', non_gst: 'Non-GST bill', estimate: 'Estimate', credit_note: 'Credit note', debit_note: 'Debit note' }
const inr = n => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(n || 0)
const dmy = d => d ? new Date(d).toLocaleDateString('en-GB') : ''
const blankLine = { description: '', hsn_sac: '', qty: 1, rate: '', gst_percent: 0, part_id: null, deduct: false }

function calc(items, discount, mode) {
  const gross = items.reduce((s, i) => s + (Number(i.qty) || 0) * (Number(i.rate) || 0), 0)
  const disc = Math.min(Math.max(Number(discount) || 0, 0), gross), f = gross ? (gross - disc) / gross : 1
  let taxable = 0, tax = 0
  items.forEach(i => { const ti = (Number(i.qty) || 0) * (Number(i.rate) || 0) * f; taxable += ti; if (mode === 'gst') tax += ti * (Number(i.gst_percent) || 0) / 100 })
  return { gross, disc, taxable, tax, total: taxable + tax }
}

function Form({ init, onDone, onCancel }) {
  const [f, setF] = useState({ kind: 'gst', customer: null, job: '', items: [{ ...blankLine }], discount: 0, supply: 'intra', tax_mode: 'gst', notes: '', due: '', parent_id: null, revises_id: null, ...init })
  const [q, setQ] = useState(''), [cs, setCs] = useState([]), [jobs, setJobs] = useState([]), [cat, setCat] = useState([]), [err, setErr] = useState('')
  const lockedKind = !!(init?.parent_id || init?.revises_id)
  const mode = f.kind === 'gst' ? 'gst' : f.kind === 'non_gst' ? 'none' : f.tax_mode
  const tot = calc(f.items, f.discount, mode)
  useEffect(() => { supabase.from('parts').select('id,name,sku,hsn,gst_percent,selling_price,stock').order('name').limit(1000).then(r => setCat(r.data || [])) }, [])
  useEffect(() => { if (f.customer) supabase.from('job_cards').select('id,job_no').eq('customer_id', f.customer.id).order('created_at', { ascending: false }).then(r => setJobs(r.data || [])) }, [f.customer])
  useEffect(() => {
    const t = q.trim().replace(/[%,()]/g, ''); if (t.length < 2) { setCs([]); return }
    const h = setTimeout(() => supabase.from('customers').select('id,name,mobile').or(`name.ilike.%${t}%,mobile.ilike.%${t}%`).limit(8).then(r => setCs(r.data || [])), 250)
    return () => clearTimeout(h)
  }, [q])
  const setItem = (i, k, v) => setF({ ...f, items: f.items.map((x, n) => n === i ? { ...x, [k]: v } : x) })
  async function fromJob() {
    const [p, l] = await Promise.all([supabase.from('job_card_parts').select('qty,rate,part_id,parts(name,hsn,gst_percent)').eq('job_card_id', f.job), supabase.from('job_card_labour').select('description,amount').eq('job_card_id', f.job)])
    const rows = [...(p.data || []).map(x => ({ description: x.parts?.name, hsn_sac: x.parts?.hsn || '', qty: x.qty, rate: x.rate, gst_percent: x.parts?.gst_percent || 0, part_id: x.part_id, deduct: false })),
      ...(l.data || []).map(x => ({ description: x.description, hsn_sac: '', qty: 1, rate: x.amount, gst_percent: 0, part_id: null, deduct: false }))]
    setF({ ...f, items: rows.length ? rows : f.items })
  }
  function addPart(id) {
    const p = cat.find(x => x.id === id); if (!p) return
    setF({ ...f, items: [...f.items.filter(x => x.description || x.rate), { description: p.name, hsn_sac: p.hsn || '', qty: 1, rate: p.selling_price || 0, gst_percent: p.gst_percent || 0, part_id: p.id, deduct: true }] })
  }
  async function submit(e) {
    e.preventDefault(); setErr('')
    const items = f.items.map(i => ({ description: i.description, hsn_sac: i.hsn_sac || null, qty: Number(i.qty), rate: Number(i.rate), gst_percent: Number(i.gst_percent || 0), part_id: i.part_id, deduct: !!i.deduct }))
    const { data, error } = await supabase.rpc('create_invoice', { p_kind: f.kind, p_customer: f.customer.id, p_job: f.job || null, p_items: items, p_discount: Number(f.discount || 0), p_supply: f.supply, p_tax_mode: f.tax_mode, p_notes: f.notes || null, p_due: f.due || null, p_parent: f.parent_id, p_revises: f.revises_id })
    if (error) setErr(error.message); else onDone(data)
  }
  const set = k => e => setF({ ...f, [k]: e.target.value })
  return (<form className="panel form wide" onSubmit={submit}><h3>New {KIND[f.kind]}</h3>
    <label>Document type<select value={f.kind} onChange={set('kind')} disabled={lockedKind}>{(lockedKind ? Object.keys(KIND) : ['gst', 'non_gst', 'estimate']).map(k => <option key={k} value={k}>{KIND[k]}</option>)}</select></label>
    {!f.customer ? <><label>Find customer<input value={q} onChange={e => setQ(e.target.value)} placeholder="Name or mobile" /></label>{cs.map(x => <button type="button" className="ghost" key={x.id} onClick={() => setF({ ...f, customer: x })}>{x.name} ({x.mobile})</button>)}</>
      : <p><b>{f.customer.name}</b> {!lockedKind && <button type="button" className="ghost" onClick={() => setF({ ...f, customer: null, job: '' })}>Change</button>}</p>}
    {f.customer && <div className="row"><select value={f.job} onChange={set('job')} disabled={lockedKind}><option value="">No job card</option>{jobs.map(j => <option key={j.id} value={j.id}>{j.job_no}</option>)}</select>
      <button type="button" className="ghost" disabled={!f.job} onClick={fromJob}>Load parts and labour from job</button></div>}
    <div className="scroll"><table><thead><tr><th>Description</th><th>HSN/SAC</th><th>Qty</th><th>Rate</th>{mode === 'gst' && <th>GST %</th>}<th></th></tr></thead><tbody>
      {f.items.map((i, n) => <tr key={n}><td><input value={i.description} onChange={e => setItem(n, 'description', e.target.value)} required /></td><td><input value={i.hsn_sac || ''} onChange={e => setItem(n, 'hsn_sac', e.target.value)} style={{ width: 90 }} /></td>
        <td><input type="number" min="0.01" step="0.01" value={i.qty} onChange={e => setItem(n, 'qty', e.target.value)} style={{ width: 70 }} required /></td>
        <td><input type="number" min="0" step="0.01" value={i.rate} onChange={e => setItem(n, 'rate', e.target.value)} style={{ width: 100 }} required /></td>
        {mode === 'gst' && <td><input type="number" min="0" step="0.01" value={i.gst_percent} onChange={e => setItem(n, 'gst_percent', e.target.value)} style={{ width: 70 }} /></td>}
        <td><button type="button" className="ghost" onClick={() => setF({ ...f, items: f.items.filter((_, k) => k !== n) })} disabled={f.items.length === 1}>Remove</button></td></tr>)}</tbody></table></div>
    <div className="row"><button type="button" className="ghost" onClick={() => setF({ ...f, items: [...f.items, { ...blankLine }] })}>Add line</button>
      <select value="" onChange={e => addPart(e.target.value)}><option value="">Add part from stock (deducts stock)</option>{cat.map(c => <option key={c.id} value={c.id}>{c.name} ({c.sku}) stock {c.stock}</option>)}</select></div>
    <div className="row">{!['gst', 'non_gst'].includes(f.kind) && <label>Tax<select value={f.tax_mode} onChange={set('tax_mode')}><option value="gst">With GST</option><option value="none">Without GST</option></select></label>}
      {mode === 'gst' && <label>Supply<select value={f.supply} onChange={set('supply')}><option value="intra">Same state (CGST + SGST)</option><option value="inter">Other state (IGST)</option></select></label>}
      <label>Discount (INR)<input type="number" min="0" value={f.discount} onChange={set('discount')} /></label>
      {f.kind !== 'estimate' && <label>Due date<input type="date" value={f.due} onChange={set('due')} /></label>}</div>
    <label>Notes<input value={f.notes} onChange={set('notes')} /></label>
    <p><b>Preview total: {inr(tot.total)}</b> <span className="muted">(taxable {inr(tot.taxable)}, tax {inr(tot.tax)}). The server calculates the final figures.</span></p>
    {err && <p className="err">{err}</p>}
    <div className="row"><button disabled={!f.customer}>Create {KIND[f.kind]}</button><button type="button" className="ghost" onClick={onCancel}>Cancel</button></div></form>)
}

function View({ id, onBack, onOpen, onNew }) {
  const [d, setD] = useState(null), [fmt, setFmt] = useState('a4'), [pay, setPay] = useState({ amount: '', mode: '', ref: '' }), [msg, setMsg] = useState(''), [reason, setReason] = useState('')
  async function load() {
    const [a, b, p, s] = await Promise.all([supabase.from('invoices').select('*, customers(whatsapp,email), job_cards(job_no, vehicles(reg_no,brand,model))').eq('id', id).single(),
      supabase.from('invoice_items').select('*').eq('invoice_id', id), supabase.from('payments').select('*').eq('invoice_id', id).order('created_at'), supabase.from('business_settings').select('*').eq('id', 1).single()])
    const np = await supabase.from('invoice_net_paid').select('net_paid').eq('invoice_id', id).maybeSingle()
    setD({ inv: a.data, items: b.data || [], pays: p.data || [], biz: s.data || {}, net: np.data?.net_paid })
  }
  useEffect(() => { load() }, [id])
  if (!d || !d.inv) return <p className="muted">Loading...</p>
  const { inv, items, pays, biz, net } = d, modes = biz.payment_modes?.length ? biz.payment_modes : ['Cash', 'UPI', 'Bank Transfer', 'Card']
  const paid = net != null ? Number(net) : pays.filter(p => p.verified).reduce((s, p) => s + Number(p.amount), 0), balance = inv.total - paid
  const billable = ['gst', 'non_gst', 'debit_note'].includes(inv.kind), cancelled = inv.status === 'cancelled'
  const run = async p => { const { data, error } = await p; setMsg(error ? error.message : ''); if (!error) { if (typeof data === 'string' && data.length === 36 && !p.__stay) return data; load() } }
  const rpc = (n, a) => supabase.rpc(n, a).then(r => { setMsg(r.error ? r.error.message : ''); if (!r.error) load(); return r })
  const toLines = () => items.map(i => ({ description: i.description, hsn_sac: i.hsn_sac || '', qty: i.qty, rate: i.rate, gst_percent: i.gst_percent, part_id: null, deduct: false }))
  const base = { customer: { id: inv.customer_id, name: inv.bill_name }, job: inv.job_card_id || '', items: toLines(), supply: inv.supply_type, tax_mode: inv.tax_mode }
  const num = '91' + String(inv.customers?.whatsapp || inv.bill_mobile || '').replace(/\D/g, '').slice(-10)
  const text = `${KIND[inv.kind]} ${inv.invoice_no} from ${biz.business_name || 'Salman Motors'}. Total ${inr(inv.total)}${billable ? `, balance ${inr(balance)}` : ''}.`
  const title = { gst: 'TAX INVOICE', non_gst: 'BILL / RECEIPT', estimate: 'ESTIMATE', credit_note: 'CREDIT NOTE', debit_note: 'DEBIT NOTE' }[inv.kind]
  return (<div>
    <style>{`@media print{@page{size:${fmt === 'a4' ? 'A4' : fmt === 'a5' ? 'A5' : '80mm auto'};margin:8mm}}`}</style>
    <div className="row noprint"><button className="ghost" onClick={onBack}>Back</button>
      <select value={fmt} onChange={e => setFmt(e.target.value)}><option value="a4">A4</option><option value="a5">A5</option><option value="thermal">Thermal 80mm</option></select>
      <button onClick={() => window.print()}>Print or save as PDF</button>
      <a className="ghost lnk" href={`https://wa.me/${num}?text=${encodeURIComponent(text)}`} target="_blank" rel="noreferrer">Open WhatsApp message</a>
      {inv.customers?.email && <a className="ghost lnk" href={`mailto:${inv.customers.email}?subject=${encodeURIComponent(title + ' ' + inv.invoice_no)}&body=${encodeURIComponent(text)}`}>Email</a>}</div>
    <p className="muted noprint">WhatsApp opens a prefilled message for you to send. Attach the PDF from the print dialog. Nothing is recorded as sent.</p>
    {msg && <p className="err noprint">{msg}</p>}
    <div className={`panel doc fmt-${fmt}`}>
      <div className="docHead"><div><h2>{biz.business_name || 'Business name not set'}</h2><div>{biz.address}</div><div>{biz.phone} {biz.email}</div>{biz.gstin && <div>GSTIN {biz.gstin}</div>}</div>
        <div className="right"><h3>{title}</h3><div>No: {inv.invoice_no}</div><div>Date: {dmy(inv.created_at)}</div>{inv.due_date && <div>Due: {dmy(inv.due_date)}</div>}{inv.kind === 'estimate' && <div>Approval: {inv.approval_status}</div>}</div></div>
      <p><b>{inv.bill_name}</b><br />{inv.bill_address}<br />{inv.bill_mobile}{inv.bill_gstin && <><br />GSTIN {inv.bill_gstin}</>}</p>
      {inv.job_cards && <p>Job {inv.job_cards.job_no} | {inv.job_cards.vehicles?.reg_no} {inv.job_cards.vehicles?.brand} {inv.job_cards.vehicles?.model}</p>}
      <table><thead><tr><th>Item</th><th>HSN/SAC</th><th>Qty</th><th>Rate</th><th>Taxable</th>{inv.tax_mode === 'gst' && <th>GST %</th>}</tr></thead><tbody>
        {items.map(i => <tr key={i.id}><td>{i.description}</td><td>{i.hsn_sac}</td><td>{i.qty}</td><td>{inr(i.rate)}</td><td>{inr(i.taxable)}</td>{inv.tax_mode === 'gst' && <td>{i.gst_percent}</td>}</tr>)}</tbody></table>
      <div className="right">{Number(inv.discount) > 0 && <div>Discount {inr(inv.discount)}</div>}<div>Taxable value {inr(inv.taxable)}</div>
        {inv.tax_mode === 'gst' && (inv.supply_type === 'intra' ? <><div>CGST {inr(inv.cgst)}</div><div>SGST {inr(inv.sgst)}</div></> : <div>IGST {inr(inv.igst)}</div>)}
        <h3>Total {inr(inv.total)}</h3>{billable && <><div>Net paid (verified, after refunds) {inr(paid)}</div><div><b>Balance {inr(balance)}</b> ({inv.status})</div></>}</div>
      {inv.notes && <p>{inv.notes}</p>}{cancelled && <p className="err">Cancelled: {inv.cancel_reason}</p>}
      {billable && pays.length > 0 && <table><tbody>{pays.map(p => <tr key={p.id}><td>{dmy(p.created_at)}</td><td>{p.mode} {p.reference}</td><td>{inr(p.amount)}</td><td>{p.verified ? 'Verified' : 'Awaiting verification'}</td>
        <td className="noprint">{!p.verified && <button className="ghost" onClick={() => rpc('verify_payment', { p_id: p.id })}>Verify</button>}</td></tr>)}</tbody></table>}
      <div className="tag">Made by TAQVION</div></div>
    {billable && !cancelled && balance > 0 && <div className="row noprint"><input type="number" min="0.01" step="0.01" placeholder="Amount" value={pay.amount} onChange={e => setPay({ ...pay, amount: e.target.value })} style={{ width: 120 }} />
      <select value={pay.mode} onChange={e => setPay({ ...pay, mode: e.target.value })}><option value="">Mode</option>{modes.map(m => <option key={m}>{m}</option>)}</select>
      <input placeholder="Reference (UTR, last 4 digits)" value={pay.ref} onChange={e => setPay({ ...pay, ref: e.target.value })} />
      <button disabled={!pay.amount || !pay.mode} onClick={async () => { const r = await rpc('record_payment', { p_invoice: id, p_amount: Number(pay.amount), p_mode: pay.mode, p_ref: pay.ref }); if (!r.error) setPay({ amount: '', mode: '', ref: '' }) }}>Record payment</button></div>}
    {inv.kind === 'estimate' && !cancelled && <div className="row noprint">
      {inv.approval_status === 'pending' && <><button onClick={() => rpc('set_estimate_status', { p_id: id, p_status: 'approved' })}>Mark approved</button><button className="ghost" onClick={() => rpc('set_estimate_status', { p_id: id, p_status: 'rejected' })}>Mark rejected</button>
        <button className="ghost" onClick={() => onNew({ ...base, kind: 'estimate', revises_id: id, notes: inv.notes || '' })}>Revise estimate</button></>}
      {inv.approval_status === 'approved' && <><button onClick={() => onNew({ ...base, kind: 'gst', tax_mode: 'gst', parent_id: id })}>Convert to GST invoice</button><button className="ghost" onClick={() => onNew({ ...base, kind: 'non_gst', parent_id: id })}>Convert to non-GST bill</button></>}</div>}
    {['gst', 'non_gst'].includes(inv.kind) && !cancelled && <div className="row noprint"><button className="ghost" onClick={() => onNew({ ...base, kind: 'credit_note', parent_id: id })}>Issue credit note</button><button className="ghost" onClick={() => onNew({ ...base, kind: 'debit_note', parent_id: id })}>Issue debit note</button></div>}
    {!cancelled && <div className="row noprint"><input placeholder="Reason to cancel" value={reason} onChange={e => setReason(e.target.value)} /><button className="ghost" disabled={!reason} onClick={() => rpc('cancel_invoice', { p_id: id, p_reason: reason })}>Cancel document</button></div>}
    <p className="muted noprint">Estimate revisions: each revision is a new numbered document (suffix R2, R3) and the earlier one is kept as cancelled for history.</p>
  </div>)
}

export default function Billing() {
  const [rows, setRows] = useState([]), [q, setQ] = useState(''), [k, setK] = useState(''), [mode, setMode] = useState('list'), [sel, setSel] = useState(null), [init, setInit] = useState(null), [err, setErr] = useState('')
  async function load() {
    let query = supabase.from('invoices').select('id,invoice_no,kind,bill_name,bill_mobile,total,status,approval_status,created_at').order('created_at', { ascending: false }).limit(300)
    if (k) query = query.eq('kind', k)
    const { data, error } = await query; if (error) setErr(error.message); else { setErr(''); setRows(data) }
  }
  useEffect(() => { load() }, [k, mode])
  const t = q.trim().toLowerCase(), shown = rows.filter(r => !t || [r.invoice_no, r.bill_name, r.bill_mobile].some(x => x?.toLowerCase().includes(t)))
  if (mode === 'new') return <Form init={init} onCancel={() => setMode(sel ? 'view' : 'list')} onDone={id => { setSel(id); setMode('view') }} />
  if (mode === 'view') return <View key={sel} id={sel} onBack={() => setMode('list')} onNew={i => { setInit(i); setMode('new') }} />
  return (<div><h2>Billing</h2>
    <div className="row"><input placeholder="Search number, customer or mobile" value={q} onChange={e => setQ(e.target.value)} style={{ flex: 1 }} />
      <select value={k} onChange={e => setK(e.target.value)}><option value="">All documents</option>{Object.entries(KIND).map(([a, b]) => <option key={a} value={a}>{b}</option>)}</select>
      <button onClick={() => { setInit(null); setSel(null); setMode('new') }}>New document</button></div>
    {err && <p className="err">{err}</p>}
    <div className="scroll"><table><thead><tr><th>No</th><th>Type</th><th>Customer</th><th>Date</th><th>Total</th><th>Status</th></tr></thead><tbody>
      {shown.map(r => <tr key={r.id} className="click" onClick={() => { setSel(r.id); setMode('view') }}><td>{r.invoice_no}</td><td>{KIND[r.kind]}</td><td>{r.bill_name}</td><td>{dmy(r.created_at)}</td><td>{inr(r.total)}</td><td>{r.kind === 'estimate' ? r.approval_status : r.status}</td></tr>)}
      {!shown.length && <tr><td colSpan="6" className="muted">No documents yet. Create your first estimate or invoice.</td></tr>}</tbody></table></div></div>)
}
