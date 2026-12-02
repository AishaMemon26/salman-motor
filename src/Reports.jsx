import { useEffect, useState } from 'react'
import { supabase } from './supabase'
import { inr, dmy, presets, istStart, istEnd, downloadCsv, fetchAll } from './util'

function useData(fn, deps) {
  const [d, setD] = useState(null), [err, setErr] = useState('')
  useEffect(() => { setD(null); setErr(''); fn().then(setD).catch(e => setErr(e.message || String(e))) }, deps)
  return [d, err]
}
const Wait = ({ d, err, children }) => err ? <p className="err">{err}</p> : !d ? <p className="muted">Loading...</p> : children
const Exp = ({ onCsv, disabled }) => <div className="row noprint"><button className="ghost" onClick={onCsv} disabled={disabled}>Export Excel (CSV)</button><button className="ghost" onClick={() => window.print()}>Print or save as PDF</button></div>
const Stat = ({ l, v }) => <div className="panel"><div className="muted">{l}</div><div className="num">{v}</div></div>
const range = (q, f, t) => q.gte('created_at', istStart(f)).lte('created_at', istEnd(t))

function Summary({ from, to }) {
  const [s, err] = useData(async () => { const r = await supabase.rpc('report_summary', { p_from: from, p_to: to }); if (r.error) throw r.error; return r.data }, [from, to])
  return (<Wait d={s} err={err}>{s && <div><div className="grid">
    <Stat l="Net sales (excl. GST)" v={inr(s.net_sales_taxable)} /><Stat l="Net sales (incl. GST)" v={inr(s.net_sales_total)} /><Stat l="Repair income" v={inr(s.repair_income)} /><Stat l="Spare parts sales" v={inr(s.parts_sales)} /><Stat l="Labour and service income" v={inr(s.labour_income)} />
    <Stat l="Car sales (net price)" v={inr(s.car_sales_net)} /><Stat l="GST collected" v={inr(s.cgst + s.sgst + s.igst)} /><Stat l="Credit notes" v={inr(s.credit_total)} /><Stat l="Vendor purchases (excl. GST)" v={inr(s.purchases)} /><Stat l="Cost of cars sold" v={inr(s.car_cost_sold)} />
    <Stat l="Expenses" v={inr(s.expenses)} /><Stat l="Profit estimate" v={inr(s.net_profit)} /></div>
    <p className="muted">Profit estimate = net sales excluding GST, minus vendor purchases, minus purchase price and costs of cars sold in the period, minus recorded expenses. It is a simple management view, not an accounting statement. Please have your accountant confirm the method.</p></div>}</Wait>)
}

function Sales({ from, to }) {
  const [g, setG] = useState('day')
  const [d, err] = useData(async () => { const r = await supabase.rpc('report_series', { p_from: from, p_to: to, p_group: g }); if (r.error) throw r.error; return r.data }, [from, to, g])
  return (<div><div className="row"><select value={g} onChange={e => setG(e.target.value)}>{['day', 'week', 'month', 'year'].map(x => <option key={x}>{x}</option>)}</select>{d && <Exp onCsv={() => downloadCsv('sales.csv', [['period', 'Period'], ['gst', 'GST sales'], ['non_gst', 'Non-GST sales'], ['credit', 'Credit notes'], ['net', 'Net']], d)} />}</div>
    <Wait d={d} err={err}><table><thead><tr><th>Period starting</th><th>GST sales</th><th>Non-GST sales</th><th>Credit notes</th><th>Net</th></tr></thead><tbody>{(d || []).map(x => <tr key={x.period}><td>{dmy(x.period)}</td><td>{inr(x.gst)}</td><td>{inr(x.non_gst)}</td><td>{inr(x.credit)}</td><td>{inr(x.net)}</td></tr>)}
      {d && !d.length && <tr><td colSpan="5" className="muted">No sales in this period.</td></tr>}</tbody></table></Wait></div>)
}

function Tax({ from, to, gst }) {
  const [d, err] = useData(() => fetchAll((a, b) => range(supabase.from('invoices').select('invoice_no,kind,created_at,bill_name,bill_gstin,supply_type,taxable,cgst,sgst,igst,total').neq('status', 'cancelled').eq('tax_mode', gst ? 'gst' : 'none').in('kind', gst ? ['gst', 'credit_note', 'debit_note'] : ['non_gst', 'credit_note', 'debit_note']).order('created_at'), from, to).range(a, b)), [from, to, gst])
  const sign = r => r.kind === 'credit_note' ? -1 : 1, sum = k => (d || []).reduce((s, r) => s + sign(r) * Number(r[k]), 0)
  const cols = [['invoice_no', 'Number'], [r => r.kind, 'Type'], [r => dmy(r.created_at), 'Date'], ['bill_name', 'Customer'], ['bill_gstin', 'GSTIN'], ['supply_type', 'Supply'], ['taxable', 'Taxable'], ['cgst', 'CGST'], ['sgst', 'SGST'], ['igst', 'IGST'], ['total', 'Total']]
  return (<Wait d={d} err={err}>{d && <div><Exp onCsv={() => downloadCsv(gst ? 'gst-report.csv' : 'non-gst-report.csv', cols, d)} disabled={!d.length} />
    <div className="grid"><Stat l="Taxable value (net of credit notes)" v={inr(sum('taxable'))} />{gst && <><Stat l="CGST" v={inr(sum('cgst'))} /><Stat l="SGST" v={inr(sum('sgst'))} /><Stat l="IGST" v={inr(sum('igst'))} /></>}<Stat l="Total" v={inr(sum('total'))} /></div>
    <div className="scroll"><table><thead><tr><th>Number</th><th>Type</th><th>Date</th><th>Customer</th>{gst && <th>GSTIN</th>}<th>Taxable</th>{gst && <th>Tax</th>}<th>Total</th></tr></thead><tbody>{d.map(r => <tr key={r.invoice_no}><td>{r.invoice_no}</td><td>{r.kind}</td><td>{dmy(r.created_at)}</td><td>{r.bill_name}</td>{gst && <td>{r.bill_gstin}</td>}<td>{inr(r.taxable)}</td>{gst && <td>{inr(Number(r.cgst) + Number(r.sgst) + Number(r.igst))}</td>}<td>{inr(r.total)}</td></tr>)}
      {!d.length && <tr><td colSpan="8" className="muted">No documents in this period.</td></tr>}</tbody></table></div>
    {gst && <p className="muted">This is a working summary of your invoices. Filing returns must be validated by a qualified accountant.</p>}</div>}</Wait>)
}

function Outstanding() {
  const [d, err] = useData(async () => { const [a, b] = await Promise.all([supabase.rpc('report_customer_outstanding'), supabase.rpc('report_vendor_outstanding')]); if (a.error) throw a.error; if (b.error) throw b.error; return { c: a.data, v: b.data } }, [])
  return (<Wait d={d} err={err}>{d && <div className="grid2"><div><h3>Customers owe you {inr(d.c.reduce((s, x) => s + Number(x.balance), 0))}</h3><Exp onCsv={() => downloadCsv('customer-outstanding.csv', [['name', 'Customer'], ['mobile', 'Mobile'], ['balance', 'Outstanding']], d.c)} disabled={!d.c.length} />
    <table><tbody>{d.c.map(x => <tr key={x.customer_id}><td>{x.name}</td><td>{x.mobile}</td><td>{inr(x.balance)}</td></tr>)}{!d.c.length && <tr><td className="muted">Nothing outstanding.</td></tr>}</tbody></table></div>
    <div><h3>You owe vendors {inr(d.v.reduce((s, x) => s + Number(x.balance), 0))}</h3><Exp onCsv={() => downloadCsv('vendor-outstanding.csv', [['name', 'Vendor'], ['balance', 'Outstanding']], d.v)} disabled={!d.v.length} />
      <table><tbody>{d.v.map(x => <tr key={x.vendor_id}><td>{x.name}</td><td>{inr(x.balance)}</td></tr>)}{!d.v.length && <tr><td className="muted">Nothing outstanding.</td></tr>}</tbody></table></div></div>}</Wait>)
}

function Inventory() {
  const [d, err] = useData(() => fetchAll((a, b) => supabase.from('parts').select('sku,name,category,stock,min_stock,purchase_price,selling_price').order('name').range(a, b)), [])
  const by = {}; (d || []).forEach(p => { const k = p.category || 'Uncategorised'; by[k] = by[k] || { n: 0, cost: 0, sell: 0 }; by[k].n += 1; by[k].cost += p.stock * (p.purchase_price || 0); by[k].sell += p.stock * (p.selling_price || 0) })
  const low = (d || []).filter(p => Number(p.min_stock) > 0 && Number(p.stock) <= Number(p.min_stock))
  return (<Wait d={d} err={err}>{d && <div><Exp onCsv={() => downloadCsv('inventory-valuation.csv', [['sku', 'SKU'], ['name', 'Item'], ['category', 'Category'], ['stock', 'Stock'], ['purchase_price', 'Purchase price'], [p => p.stock * (p.purchase_price || 0), 'Value at cost'], [p => p.stock * (p.selling_price || 0), 'Value at selling']], d)} />
    <div className="grid"><Stat l="Stock value at cost" v={inr(Object.values(by).reduce((s, x) => s + x.cost, 0))} /><Stat l="Stock value at selling price" v={inr(Object.values(by).reduce((s, x) => s + x.sell, 0))} /><Stat l="Low stock items" v={low.length} /></div>
    <table><thead><tr><th>Category</th><th>Items</th><th>At cost</th><th>At selling</th></tr></thead><tbody>{Object.entries(by).map(([k, x]) => <tr key={k}><td>{k}</td><td>{x.n}</td><td>{inr(x.cost)}</td><td>{inr(x.sell)}</td></tr>)}</tbody></table>
    <h3>Low stock</h3><table><tbody>{low.map(p => <tr key={p.sku}><td>{p.sku}</td><td>{p.name}</td><td>{p.stock} (min {p.min_stock})</td></tr>)}{!low.length && <tr><td className="muted">No items at or below their minimum.</td></tr>}</tbody></table></div>}</Wait>)
}

function Cars({ from, to }) {
  const [d, err] = useData(async () => {
    const s = await fetchAll((a, b) => supabase.from('car_sales').select('sale_no,car_id,negotiated_price,discount,delivery_date,car_stock(reg_no,brand,model)').eq('status', 'sold').gte('delivery_date', from).lte('delivery_date', to).range(a, b)), ids = s.map(x => x.car_id)
    const pu = ids.length ? (await supabase.from('car_purchases').select('car_id,purchase_price').in('car_id', ids)).data || [] : [], ex = ids.length ? (await supabase.from('car_expenses').select('car_id,amount').in('car_id', ids)).data || [] : []
    const bought = (await supabase.from('car_purchases').select('purchase_price').gte('purchase_date', from).lte('purchase_date', to)).data || []
    return { rows: s.map(x => { const cost = Number(pu.find(p => p.car_id === x.car_id)?.purchase_price || 0), costs = ex.filter(e => e.car_id === x.car_id).reduce((t, e) => t + Number(e.amount), 0), net = x.negotiated_price - x.discount; return { ...x, reg: x.car_stock?.reg_no, car: `${x.car_stock?.brand} ${x.car_stock?.model}`, net, cost, costs, profit: net - cost - costs } }), bought }
  }, [from, to])
  return (<Wait d={d} err={err}>{d && <div><div className="grid"><Stat l="Cars sold" v={d.rows.length} /><Stat l="Profit on cars sold" v={inr(d.rows.reduce((s, r) => s + r.profit, 0))} /><Stat l="Cars purchased in period" v={d.bought.length} /><Stat l="Purchase value in period" v={inr(d.bought.reduce((s, r) => s + Number(r.purchase_price), 0))} /></div>
    <Exp onCsv={() => downloadCsv('car-profit.csv', [['sale_no', 'Sale'], ['reg', 'Registration'], ['car', 'Car'], ['net', 'Net price'], ['cost', 'Purchase price'], ['costs', 'Other costs'], ['profit', 'Profit']], d.rows)} disabled={!d.rows.length} />
    <table><thead><tr><th>Sale</th><th>Car</th><th>Net price</th><th>Purchase</th><th>Costs</th><th>Profit</th></tr></thead><tbody>{d.rows.map(r => <tr key={r.sale_no}><td>{r.sale_no}</td><td>{r.reg} {r.car}</td><td>{inr(r.net)}</td><td>{inr(r.cost)}</td><td>{inr(r.costs)}</td><td>{inr(r.profit)}</td></tr>)}{!d.rows.length && <tr><td colSpan="6" className="muted">No cars sold in this period.</td></tr>}</tbody></table></div>}</Wait>)
}

function Delivery({ from, to }) {
  const [d, err] = useData(() => fetchAll((a, b) => supabase.from('deliveries').select('delivered_at,job_cards(job_no,created_at,expected_delivery)').gte('delivered_at', istStart(from)).lte('delivered_at', istEnd(to)).range(a, b)), [from, to])
  const rows = (d || []).map(x => { const j = x.job_cards, exp = j?.expected_delivery ? new Date(j.expected_delivery) : null, got = new Date(x.delivered_at); return { job: j?.job_no, turn: (got - new Date(j?.created_at)) / 86400000, late: exp ? Math.max(0, (got - exp) / 86400000) : null, onTime: exp ? got <= exp : null } })
  const timed = rows.filter(r => r.onTime !== null)
  return (<Wait d={d} err={err}>{d && <div><div className="grid"><Stat l="Vehicles delivered" v={rows.length} /><Stat l="On time" v={timed.length ? Math.round(100 * timed.filter(r => r.onTime).length / timed.length) + '%' : 'n/a'} /><Stat l="Average turnaround" v={rows.length ? (rows.reduce((s, r) => s + r.turn, 0) / rows.length).toFixed(1) + ' days' : 'n/a'} />
    <Stat l="Average delay when late" v={timed.some(r => !r.onTime) ? (timed.filter(r => !r.onTime).reduce((s, r) => s + r.late, 0) / timed.filter(r => !r.onTime).length).toFixed(1) + ' days' : 'none'} /></div>
    <Exp onCsv={() => downloadCsv('delivery-performance.csv', [['job', 'Job'], [r => r.turn.toFixed(1), 'Turnaround days'], [r => r.onTime === null ? '' : r.onTime ? 'yes' : 'no', 'On time']], rows)} disabled={!rows.length} />
    <p className="muted">On time is judged against the expected delivery date on each job card. Jobs without one are left out of that figure.</p></div>}</Wait>)
}

function Expenses({ from, to }) {
  const [n, setN] = useState(0), [f, setF] = useState({ category: '', description: '', amount: '', mode: '', spent_on: new Date().toISOString().slice(0, 10) }), [msg, setMsg] = useState('')
  const [d, err] = useData(() => fetchAll((a, b) => supabase.from('expenses').select('*').gte('spent_on', from).lte('spent_on', to).order('spent_on', { ascending: false }).range(a, b)), [from, to, n])
  async function add(e) {
    e.preventDefault(); const { error } = await supabase.from('expenses').insert({ ...f, amount: Number(f.amount), mode: f.mode || null, description: f.description || null, created_by: (await supabase.auth.getUser()).data.user.id })
    setMsg(error ? error.message : ''); if (!error) { setF({ ...f, description: '', amount: '' }); setN(n + 1) }
  }
  return (<div><form className="row noprint" onSubmit={add}><input list="cats" placeholder="Category (rent, salary...)" value={f.category} onChange={e => setF({ ...f, category: e.target.value })} required /><datalist id="cats">{['Rent', 'Salaries', 'Electricity', 'Tools', 'Marketing', 'Transport', 'Other'].map(c => <option key={c} value={c} />)}</datalist>
    <input placeholder="Description" value={f.description} onChange={e => setF({ ...f, description: e.target.value })} /><input type="number" min="0.01" step="0.01" placeholder="Amount" value={f.amount} onChange={e => setF({ ...f, amount: e.target.value })} style={{ width: 120 }} required />
    <input placeholder="Mode" value={f.mode} onChange={e => setF({ ...f, mode: e.target.value })} style={{ width: 100 }} /><input type="date" value={f.spent_on} onChange={e => setF({ ...f, spent_on: e.target.value })} /><button>Add expense</button></form>{msg && <p className="err">{msg}</p>}
    <Wait d={d} err={err}>{d && <><p><b>Total {inr(d.reduce((s, x) => s + Number(x.amount), 0))}</b></p><Exp onCsv={() => downloadCsv('expenses.csv', [[r => dmy(r.spent_on), 'Date'], ['category', 'Category'], ['description', 'Description'], ['amount', 'Amount'], ['mode', 'Mode']], d)} disabled={!d.length} />
      <table><tbody>{d.map(x => <tr key={x.id}><td>{dmy(x.spent_on)}</td><td>{x.category}</td><td>{x.description}</td><td>{inr(x.amount)}</td><td className="noprint"><button className="ghost" onClick={async () => { if (confirm('Delete this expense? The deletion is logged.')) { const { error } = await supabase.from('expenses').delete().eq('id', x.id); setMsg(error ? error.message : ''); setN(n + 1) } }}>Delete</button></td></tr>)}
        {!d.length && <tr><td className="muted">No expenses in this period.</td></tr>}</tbody></table></>}</Wait></div>)
}

const TABS = [['summary', 'Summary'], ['sales', 'Sales'], ['gst', 'GST'], ['nongst', 'Non-GST'], ['outstanding', 'Outstanding'], ['inventory', 'Inventory'], ['cars', 'Car profit'], ['delivery', 'Delivery'], ['expenses', 'Expenses']]
export default function Reports() {
  const P = presets(), [tab, setTab] = useState('summary'), [from, setFrom] = useState(P.month[0]), [to, setTo] = useState(P.month[1]), noRange = ['outstanding', 'inventory'].includes(tab)
  return (<div><h2>Reports</h2><div className="row noprint">{TABS.map(([k, l]) => <button key={k} className={tab === k ? '' : 'ghost'} onClick={() => setTab(k)}>{l}</button>)}</div>
    {!noRange && <div className="row noprint">{Object.entries(P).map(([k, v]) => <button key={k} className="ghost" onClick={() => { setFrom(v[0]); setTo(v[1]) }}>{k}</button>)}<input type="date" value={from} onChange={e => setFrom(e.target.value)} /><input type="date" value={to} onChange={e => setTo(e.target.value)} /></div>}
    {!noRange && <p className="muted">Period: {dmy(from)} to {dmy(to)}</p>}
    {tab === 'summary' && <Summary from={from} to={to} />}{tab === 'sales' && <Sales from={from} to={to} />}{tab === 'gst' && <Tax from={from} to={to} gst />}{tab === 'nongst' && <Tax from={from} to={to} gst={false} />}
    {tab === 'outstanding' && <Outstanding />}{tab === 'inventory' && <Inventory />}{tab === 'cars' && <Cars from={from} to={to} />}{tab === 'delivery' && <Delivery from={from} to={to} />}{tab === 'expenses' && <Expenses from={from} to={to} />}</div>)
}
