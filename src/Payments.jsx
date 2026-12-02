import { useEffect, useState } from 'react'
import { supabase } from './supabase'

const inr = n => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(n || 0)
const dmy = d => d ? new Date(d).toLocaleDateString('en-GB') : ''
const BILLABLE = ['gst', 'non_gst', 'debit_note']

function Receipt({ pid, onBack }) {
  const [d, setD] = useState(null), [err, setErr] = useState('')
  useEffect(() => { (async () => {
    const r = await supabase.rpc('ensure_receipt', { p_payment: pid }); if (r.error) return setErr(r.error.message)
    const [p, s] = await Promise.all([supabase.from('payments').select('*, invoices(invoice_no,bill_name,bill_mobile)').eq('id', pid).single(), supabase.from('business_settings').select('*').eq('id', 1).single()]); setD({ p: p.data, biz: s.data || {} })
  })() }, [pid])
  if (err) return <div><button className="ghost" onClick={onBack}>Back</button><p className="err">{err}</p></div>
  if (!d) return <p className="muted">Loading...</p>
  const { p, biz } = d
  return (<div><div className="row noprint"><button className="ghost" onClick={onBack}>Back</button><button onClick={() => window.print()}>Print or save as PDF</button></div>
    <div className="panel doc fmt-a5"><div className="docHead"><div><h2>{biz.business_name || 'Business name not set'}</h2><div>{biz.address}</div></div><div className="right"><h3>PAYMENT RECEIPT</h3><div>No: {p.receipt_no}</div><div>{dmy(p.created_at)}</div></div></div>
      <p>Received from <b>{p.invoices?.bill_name}</b> the sum of <b>{inr(p.amount)}</b> by {p.mode}{p.reference ? `, reference ${p.reference}` : ''}, towards {p.invoices?.invoice_no}.</p><div className="tag">Made by TAQVION</div></div></div>)
}

function Ledger() {
  const [q, setQ] = useState(''), [cs, setCs] = useState([]), [c, setC] = useState(null), [rows, setRows] = useState([])
  useEffect(() => {
    const t = q.trim().replace(/[%,()]/g, ''); if (t.length < 2) { setCs([]); return }
    const h = setTimeout(() => supabase.from('customers').select('id,name,mobile').or(`name.ilike.%${t}%,mobile.ilike.%${t}%`).limit(8).then(r => setCs(r.data || [])), 250); return () => clearTimeout(h)
  }, [q])
  useEffect(() => { if (!c) return; (async () => {
    const { data: inv } = await supabase.from('invoices').select('id,invoice_no,kind,total,created_at').eq('customer_id', c.id).neq('status', 'cancelled'), ids = (inv || []).map(i => i.id); let pays = [], refs = []
    if (ids.length) { pays = (await supabase.from('payments').select('invoice_id,amount,mode,created_at').in('invoice_id', ids).eq('verified', true)).data || []; refs = (await supabase.from('refunds').select('invoice_id,amount,created_at').in('invoice_id', ids).eq('status', 'approved')).data || [] }
    const no = id => inv.find(i => i.id === id)?.invoice_no, e = [
      ...(inv || []).filter(i => BILLABLE.includes(i.kind)).map(i => ({ d: i.created_at, t: i.invoice_no, dr: i.total, cr: 0 })), ...(inv || []).filter(i => i.kind === 'credit_note').map(i => ({ d: i.created_at, t: 'Credit note ' + i.invoice_no, dr: 0, cr: i.total })),
      ...pays.map(p => ({ d: p.created_at, t: `Payment ${p.mode} for ${no(p.invoice_id)}`, dr: 0, cr: p.amount })), ...refs.map(r => ({ d: r.created_at, t: 'Refund on ' + no(r.invoice_id), dr: r.amount, cr: 0 }))].sort((a, b) => a.d.localeCompare(b.d))
    let run = 0; setRows(e.map(x => ({ ...x, bal: (run += Number(x.dr) - Number(x.cr)) })))
  })() }, [c])
  return (<div>{!c ? <><label>Find customer<input value={q} onChange={e => setQ(e.target.value)} placeholder="Name or mobile" /></label>{cs.map(k => <button className="ghost" key={k.id} onClick={() => setC(k)}>{k.name} ({k.mobile})</button>)}</>
    : <><p><b>{c.name}</b> <button className="ghost" onClick={() => setC(null)}>Change</button> Outstanding: <b>{inr(rows.length ? rows[rows.length - 1].bal : 0)}</b></p>
      <table><thead><tr><th>Date</th><th>Entry</th><th>Billed</th><th>Paid or credited</th><th>Balance</th></tr></thead><tbody>{rows.map((r, n) => <tr key={n}><td>{dmy(r.d)}</td><td>{r.t}</td><td>{Number(r.dr) ? inr(r.dr) : ''}</td><td>{Number(r.cr) ? inr(r.cr) : ''}</td><td>{inr(r.bal)}</td></tr>)}{!rows.length && <tr><td colSpan="5" className="muted">No entries.</td></tr>}</tbody></table></>}</div>)
}

export default function Payments() {
  const [tab, setTab] = useState('verify'), [rows, setRows] = useState([]), [msg, setMsg] = useState(''), [rc, setRc] = useState(null), [modes, setModes] = useState(['Cash', 'UPI', 'Bank Transfer', 'Card'])
  const [q, setQ] = useState(''), [found, setFound] = useState([]), [inv, setInv] = useState(null), [rf, setRf] = useState({ amount: '', mode: '', ref: '', reason: '' })
  async function load() {
    setMsg('')
    if (tab === 'verify') { const r = await supabase.from('payments').select('*, invoices(invoice_no,bill_name,total)').eq('verified', false).order('created_at'); setRows(r.data || []) }
    if (tab === 'receipts') { const r = await supabase.from('payments').select('*, invoices(invoice_no,bill_name)').eq('verified', true).order('created_at', { ascending: false }).limit(100); setRows(r.data || []) }
    if (tab === 'outstanding') {
      const { data: i } = await supabase.from('invoices').select('id,invoice_no,kind,bill_name,total,due_date,customers(whatsapp,mobile)').in('kind', BILLABLE).in('status', ['unpaid', 'partial']).order('created_at').limit(500)
      const ids = (i || []).map(x => x.id), n = ids.length ? (await supabase.from('invoice_net_paid').select('invoice_id,net_paid').in('invoice_id', ids)).data || [] : []
      setRows((i || []).map(x => ({ ...x, balance: x.total - Number(n.find(y => y.invoice_id === x.id)?.net_paid || 0) })).filter(x => x.balance > 0))
    }
    if (tab === 'refunds') { const r = await supabase.from('refunds').select('*, invoices(invoice_no,bill_name)').order('created_at', { ascending: false }).limit(200); setRows(r.data || []); const s = await supabase.from('business_settings').select('payment_modes').eq('id', 1).single(); if (s.data?.payment_modes?.length) setModes(s.data.payment_modes) }
  }
  useEffect(() => { load() }, [tab])
  useEffect(() => { const t = q.trim().replace(/[%,()]/g, ''); if (tab !== 'refunds' || t.length < 2) { setFound([]); return }
    const h = setTimeout(() => supabase.from('invoices').select('id,invoice_no,bill_name,total').in('kind', BILLABLE).ilike('invoice_no', `%${t}%`).limit(6).then(r => setFound(r.data || [])), 250); return () => clearTimeout(h) }, [q, tab])
  const rpc = async (n, a) => { const { error } = await supabase.rpc(n, a); setMsg(error ? error.message : ''); if (!error) load(); return error }
  if (rc) return <Receipt pid={rc} onBack={() => setRc(null)} />
  const wa = r => `https://wa.me/91${String(r.customers?.whatsapp || r.customers?.mobile || '').replace(/\D/g, '').slice(-10)}?text=${encodeURIComponent(`Payment reminder: ${r.invoice_no}, balance ${inr(r.balance)}${r.due_date ? ', due ' + dmy(r.due_date) : ''}. Thank you.`)}`
  return (<div><h2>Payments</h2><div className="row">{[['verify', 'Verify'], ['outstanding', 'Outstanding'], ['receipts', 'Receipts'], ['refunds', 'Refunds'], ['ledger', 'Customer ledger']].map(([k, l]) => <button key={k} className={tab === k ? '' : 'ghost'} onClick={() => setTab(k)}>{l}</button>)}</div>
    {msg && <p className="err">{msg}</p>}
    {tab === 'verify' && <><p className="muted">A payment screenshot or invoice does not mean money was received. Verify only after checking your bank or cash.</p><table><tbody>{rows.map(p => <tr key={p.id}><td>{dmy(p.created_at)}</td><td>{p.invoices?.invoice_no}</td><td>{p.invoices?.bill_name}</td><td>{p.mode} {p.reference}</td><td>{inr(p.amount)}</td><td><button onClick={() => rpc('verify_payment', { p_id: p.id })}>Verify</button></td></tr>)}{!rows.length && <tr><td className="muted">Nothing waiting for verification.</td></tr>}</tbody></table></>}
    {tab === 'receipts' && <table><tbody>{rows.map(p => <tr key={p.id}><td>{dmy(p.created_at)}</td><td>{p.invoices?.invoice_no}</td><td>{p.invoices?.bill_name}</td><td>{inr(p.amount)}</td><td>{p.receipt_no || ''}</td><td><button className="ghost" onClick={() => setRc(p.id)}>Receipt</button></td></tr>)}{!rows.length && <tr><td className="muted">No verified payments yet.</td></tr>}</tbody></table>}
    {tab === 'outstanding' && <><p className="muted">Reminders open WhatsApp with a prefilled message. Nothing is marked as sent.</p><table><thead><tr><th>Invoice</th><th>Customer</th><th>Balance</th><th>Due</th><th></th></tr></thead><tbody>{rows.map(r => <tr key={r.id}><td>{r.invoice_no}</td><td>{r.bill_name}</td><td>{inr(r.balance)}</td><td className={r.due_date && new Date(r.due_date) < new Date() ? 'err' : ''}>{dmy(r.due_date)}{r.due_date && new Date(r.due_date) < new Date() ? ' overdue' : ''}</td><td><a className="ghost lnk" href={wa(r)} target="_blank" rel="noreferrer">WhatsApp reminder</a></td></tr>)}{!rows.length && <tr><td colSpan="5" className="muted">No outstanding balances.</td></tr>}</tbody></table></>}
    {tab === 'refunds' && <><div className="panel form"><h3>Request refund</h3>{!inv ? <><label>Find invoice number<input value={q} onChange={e => setQ(e.target.value)} /></label>{found.map(f => <button className="ghost" key={f.id} onClick={() => setInv(f)}>{f.invoice_no} {f.bill_name} {inr(f.total)}</button>)}</>
      : <><p><b>{inv.invoice_no}</b> {inv.bill_name} <button className="ghost" onClick={() => setInv(null)}>Change</button></p><label>Amount<input type="number" min="0.01" step="0.01" value={rf.amount} onChange={e => setRf({ ...rf, amount: e.target.value })} /></label>
        <label>Mode<select value={rf.mode} onChange={e => setRf({ ...rf, mode: e.target.value })}><option value="">Select</option>{modes.map(m => <option key={m}>{m}</option>)}</select></label><label>Reference<input value={rf.ref} onChange={e => setRf({ ...rf, ref: e.target.value })} /></label>
        <label>Reason<input value={rf.reason} onChange={e => setRf({ ...rf, reason: e.target.value })} /></label><button disabled={!rf.amount || !rf.mode || !rf.reason} onClick={async () => { if (!await rpc('request_refund', { p_invoice: inv.id, p_amount: Number(rf.amount), p_mode: rf.mode, p_ref: rf.ref, p_reason: rf.reason })) { setInv(null); setRf({ amount: '', mode: '', ref: '', reason: '' }) } }}>Request refund</button></>}</div>
      <table><tbody>{rows.map(r => <tr key={r.id}><td>{dmy(r.created_at)}</td><td>{r.invoices?.invoice_no}</td><td>{inr(r.amount)}</td><td>{r.reason}</td><td>{r.status}</td><td>{r.status === 'pending' && <><button onClick={() => rpc('decide_refund', { p_id: r.id, p_approve: true })}>Approve</button> <button className="ghost" onClick={() => rpc('decide_refund', { p_id: r.id, p_approve: false })}>Reject</button></>}</td></tr>)}{!rows.length && <tr><td className="muted">No refunds yet.</td></tr>}</tbody></table></>}
    {tab === 'ledger' && <Ledger />}</div>)
}
