import { useEffect, useRef, useState } from 'react'
import JsBarcode from 'jsbarcode'
import { supabase } from './supabase'

const inr = n => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(n || 0)
const dmy = d => new Date(d).toLocaleString('en-GB', { dateStyle: 'short', timeStyle: 'short' })
const PB = { sku: '', barcode: '', name: '', category: '', brand: '', part_no: '', compatible_models: '', purchase_price: '', selling_price: '', gst_percent: 0, hsn: '', min_stock: 0, vendor_id: '', opening: '' }
const num = ['purchase_price', 'selling_price', 'gst_percent', 'min_stock']

function Label({ value, name, price, w, h }) {
  const ref = useRef()
  useEffect(() => { try { JsBarcode(ref.current, value, { format: 'CODE128', height: 28, width: 1.3, displayValue: true, fontSize: 9, margin: 0 }) } catch { /* invalid value */ } }, [value])
  return <div className="label" style={{ width: w + 'mm', height: h + 'mm' }}><div className="ln">{name}</div><svg ref={ref} /><div>{price}</div></div>
}

function Labels({ parts, onBack }) {
  const [w, setW] = useState(50), [h, setH] = useState(30), [copies, setCopies] = useState(1)
  return (<div><div className="row noprint"><button className="ghost" onClick={onBack}>Back</button>
    <label>Width mm<input type="number" value={w} onChange={e => setW(e.target.value)} style={{ width: 80 }} /></label>
    <label>Height mm<input type="number" value={h} onChange={e => setH(e.target.value)} style={{ width: 80 }} /></label>
    <label>Copies each<input type="number" min="1" value={copies} onChange={e => setCopies(Math.max(1, Number(e.target.value)))} style={{ width: 80 }} /></label>
    <button onClick={() => window.print()}>Print labels</button></div>
    <p className="muted noprint">Code 128 barcodes use the part barcode, or the SKU when no barcode is set. Choose your printer's label size in the print dialog.</p>
    <style>{`@media print{@page{size:auto;margin:3mm}}`}</style>
    <div className="labels">{parts.flatMap(p => Array.from({ length: copies }, (_, n) => <Label key={p.id + n} value={p.barcode || p.sku} name={p.name} price={inr(p.selling_price)} w={w} h={h} />))}</div></div>)
}

function PartForm({ initial, vendors, onSaved, onCancel }) {
  const [f, setF] = useState({ ...PB, ...initial, opening: '' }), [err, setErr] = useState('')
  const set = k => e => setF({ ...f, [k]: e.target.value })
  async function save(e) {
    e.preventDefault(); setErr('')
    const row = { sku: f.sku.trim(), barcode: f.barcode || null, name: f.name, category: f.category || null, brand: f.brand || null, part_no: f.part_no || null, compatible_models: f.compatible_models || null, hsn: f.hsn || null, vendor_id: f.vendor_id || null }
    num.forEach(k => { row[k] = f[k] === '' || f[k] == null ? null : Number(f[k]) })
    const { data, error } = initial?.id ? await supabase.from('parts').update(row).eq('id', initial.id).select().single() : await supabase.from('parts').insert(row).select().single()
    if (error) return setErr(error.code === '23505' ? 'This SKU or barcode already exists.' : error.message)
    if (!initial?.id && Number(f.opening) > 0) { const r = await supabase.rpc('adjust_stock', { p_part: data.id, p_qty: Number(f.opening), p_kind: 'opening', p_reason: 'Opening stock' }); if (r.error) return setErr('Part saved but opening stock failed: ' + r.error.message) }
    onSaved(data)
  }
  const text = [['sku', 'SKU'], ['barcode', 'Barcode'], ['name', 'Item name'], ['category', 'Category'], ['brand', 'Brand'], ['part_no', 'Part number'], ['compatible_models', 'Compatible vehicle models'], ['hsn', 'HSN']]
  return (<form className="panel form" onSubmit={save}><h3>{initial?.id ? 'Edit part' : 'New part'}</h3>
    {text.map(([k, l]) => <label key={k}>{l}<input value={f[k] ?? ''} onChange={set(k)} required={k === 'sku' || k === 'name'} /></label>)}
    {[['purchase_price', 'Purchase price'], ['selling_price', 'Selling price'], ['gst_percent', 'GST %'], ['min_stock', 'Minimum stock alert']].map(([k, l]) => <label key={k}>{l}<input type="number" min="0" step="0.01" value={f[k] ?? ''} onChange={set(k)} /></label>)}
    <label>Supplier<select value={f.vendor_id || ''} onChange={set('vendor_id')}><option value="">None</option>{vendors.map(v => <option key={v.id} value={v.id}>{v.name}</option>)}</select></label>
    {!initial?.id && <label>Opening stock<input type="number" min="0" step="0.01" value={f.opening} onChange={set('opening')} /></label>}
    {err && <p className="err">{err}</p>}<div className="row"><button>Save part</button><button type="button" className="ghost" onClick={onCancel}>Cancel</button></div></form>)
}

function Detail({ p, onBack, onEdit }) {
  const [part, setPart] = useState(p), [moves, setMoves] = useState([]), [adj, setAdj] = useState({ kind: 'adjustment', qty: '', reason: '' }), [msg, setMsg] = useState('')
  async function load() {
    const [a, b] = await Promise.all([supabase.from('parts').select('*').eq('id', p.id).single(), supabase.from('stock_moves').select('*').eq('part_id', p.id).order('created_at', { ascending: false }).limit(100)])
    if (a.data) setPart(a.data); setMoves(b.data || [])
  }
  useEffect(() => { load() }, [p.id])
  async function go(e) {
    e.preventDefault()
    const { error } = await supabase.rpc('adjust_stock', { p_part: p.id, p_qty: Number(adj.qty), p_kind: adj.kind, p_reason: adj.reason })
    setMsg(error ? error.message : 'Stock updated.'); if (!error) { setAdj({ kind: 'adjustment', qty: '', reason: '' }); load() }
  }
  return (<div><button className="ghost" onClick={onBack}>Back to parts</button>
    <div className="panel"><h2>{part.name}</h2><p className="muted">SKU {part.sku} | {part.brand} | {part.category} | Part no {part.part_no} | HSN {part.hsn}</p>
      <p>Stock <b>{part.stock}</b> (alert at {part.min_stock}) | Purchase {inr(part.purchase_price)} | Selling {inr(part.selling_price)} | GST {part.gst_percent}%</p>
      <p>Fits: {part.compatible_models || 'not recorded'}</p><button onClick={onEdit}>Edit part</button></div>
    <form className="panel form" onSubmit={go}><h3>Stock adjustment</h3>
      <label>Type<select value={adj.kind} onChange={e => setAdj({ ...adj, kind: e.target.value })}><option value="adjustment">Correction (use minus to reduce)</option><option value="damaged">Damaged (reduces stock)</option><option value="returned_in">Returned by customer (adds stock)</option></select></label>
      <label>Quantity<input type="number" step="0.01" value={adj.qty} onChange={e => setAdj({ ...adj, qty: e.target.value })} required /></label>
      <label>Reason<input value={adj.reason} onChange={e => setAdj({ ...adj, reason: e.target.value })} required /></label>
      {msg && <p className={msg === 'Stock updated.' ? 'muted' : 'err'}>{msg}</p>}<button>Apply adjustment</button></form>
    <h3>Stock history</h3><table><thead><tr><th>Date</th><th>Type</th><th>Qty</th><th>Reason</th></tr></thead><tbody>
      {moves.map(m => <tr key={m.id}><td>{dmy(m.created_at)}</td><td>{m.kind}</td><td>{m.qty}</td><td>{m.reason}</td></tr>)}{!moves.length && <tr><td colSpan="4" className="muted">No movements yet.</td></tr>}</tbody></table></div>)
}

export default function Inventory() {
  const [rows, setRows] = useState([]), [vendors, setVendors] = useState([]), [q, setQ] = useState(''), [low, setLow] = useState(false), [mode, setMode] = useState('list'), [sel, setSel] = useState(null), [pick, setPick] = useState({}), [err, setErr] = useState('')
  async function load() {
    const [a, b] = await Promise.all([supabase.from('parts').select('*').order('name').limit(2000), supabase.from('vendors').select('id,name').order('name')])
    if (a.error) setErr(a.error.message); else { setErr(''); setRows(a.data) } setVendors(b.data || [])
  }
  useEffect(() => { load() }, [mode])
  const t = q.trim().toLowerCase()
  const shown = rows.filter(r => (!t || [r.name, r.sku, r.barcode, r.part_no, r.brand, r.compatible_models].some(x => x?.toLowerCase().includes(t))) && (!low || Number(r.stock) <= Number(r.min_stock)))
  const lowCount = rows.filter(r => Number(r.stock) <= Number(r.min_stock) && Number(r.min_stock) > 0).length
  const cost = rows.reduce((s, r) => s + r.stock * (r.purchase_price || 0), 0), sell = rows.reduce((s, r) => s + r.stock * (r.selling_price || 0), 0)
  const chosen = rows.filter(r => pick[r.id])
  function exportCsv() {
    const cols = ['sku', 'barcode', 'name', 'brand', 'category', 'part_no', 'hsn', 'gst_percent', 'purchase_price', 'selling_price', 'stock', 'min_stock'], esc = v => `"${String(v ?? '').replace(/"/g, '""')}"`
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([[cols.join(','), ...shown.map(r => cols.map(c => esc(r[c])).join(','))].join('\n')], { type: 'text/csv' })); a.download = 'parts.csv'; a.click()
  }
  if (mode === 'labels') return <Labels parts={chosen} onBack={() => setMode('list')} />
  if (mode === 'form') return <PartForm initial={sel} vendors={vendors} onCancel={() => setMode(sel ? 'detail' : 'list')} onSaved={d => { setSel(d); setMode('detail') }} />
  if (mode === 'detail') return <Detail p={sel} onBack={() => setMode('list')} onEdit={() => setMode('form')} />
  return (<div><h2>Spare parts</h2>
    <div className="grid"><div className="panel"><div className="muted">Stock value at cost</div><div className="num">{inr(cost)}</div></div><div className="panel"><div className="muted">Stock value at selling price</div><div className="num">{inr(sell)}</div></div>
      <div className="panel"><div className="muted">Items at or below minimum</div><div className="num">{lowCount}</div></div></div>
    <div className="row"><input placeholder="Search name, SKU, barcode, part number, brand or vehicle model" value={q} onChange={e => setQ(e.target.value)} style={{ flex: 1 }} />
      <label className="chk"><input type="checkbox" checked={low} onChange={e => setLow(e.target.checked)} />Low stock only</label>
      <button onClick={() => { setSel(null); setMode('form') }}>New part</button><button className="ghost" disabled={!chosen.length} onClick={() => setMode('labels')}>Print labels ({chosen.length})</button><button className="ghost" onClick={exportCsv} disabled={!shown.length}>Export CSV</button></div>
    {err && <p className="err">{err}</p>}
    <div className="scroll"><table><thead><tr><th></th><th>SKU</th><th>Name</th><th>Brand</th><th>Stock</th><th>Min</th><th>Selling</th></tr></thead><tbody>
      {shown.map(r => <tr key={r.id} className="click"><td><input type="checkbox" checked={!!pick[r.id]} onChange={e => setPick({ ...pick, [r.id]: e.target.checked })} /></td>
        {[r.sku, r.name, r.brand, r.stock, r.min_stock, inr(r.selling_price)].map((c, n) => <td key={n} onClick={() => { setSel(r); setMode('detail') }} className={n === 3 && Number(r.stock) <= Number(r.min_stock) && Number(r.min_stock) > 0 ? 'err' : ''}>{c}</td>)}</tr>)}
      {!shown.length && <tr><td colSpan="7" className="muted">No parts found. Add your first part.</td></tr>}</tbody></table></div></div>)
}
