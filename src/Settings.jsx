import { useEffect, useState } from 'react'
import { supabase } from './supabase'
const FIELDS = [['business_name', 'Business name'], ['address', 'Address'], ['phone', 'Phone'], ['email', 'Email'], ['gstin', 'GSTIN'], ['state_code', 'GST state code'], ['invoice_prefix', 'GST invoice prefix'], ['fy_start_month', 'Financial year start month (1 to 12)'], ['delivery_min_paid_percent', 'Minimum verified payment % before delivery'], ['payment_modes', 'Payment modes (comma separated)']]
export default function Settings() {
  const [f, setF] = useState(null), [msg, setMsg] = useState('')
  useEffect(() => { supabase.from('business_settings').select('*').eq('id', 1).single().then(r => setF({ ...r.data, payment_modes: (r.data?.payment_modes || []).join(', ') })) }, [])
  if (!f) return <p className="muted">Loading...</p>
  async function save(e) {
    e.preventDefault(); const row = {}
    FIELDS.forEach(([k]) => { row[k] = f[k] === '' ? null : f[k] })
    row.payment_modes = String(f.payment_modes || '').split(',').map(s => s.trim()).filter(Boolean)
    const { error } = await supabase.from('business_settings').update(row).eq('id', 1)
    setMsg(error ? error.message : 'Saved.')
  }
  return (<form className="panel form" onSubmit={save}><h2>Settings</h2><p className="muted">Only the owner can change these. Nothing here is pre-filled, enter your own business details.</p>
    {FIELDS.map(([k, l]) => <label key={k}>{l}<input value={f[k] ?? ''} onChange={e => setF({ ...f, [k]: e.target.value })} /></label>)}
    {msg && <p className={msg === 'Saved.' ? 'muted' : 'err'}>{msg}</p>}<button>Save settings</button></form>)
}
