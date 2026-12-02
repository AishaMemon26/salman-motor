import { useEffect, useState } from 'react'
import { supabase } from './supabase'
import { inr, iso, presets } from './util'

const count = q => q.then(r => r.error ? null : r.count)
export default function Dashboard({ uid }) {
  const P = presets(), [p, setP] = useState('month'), [s, setS] = useState(null), [series, setSeries] = useState([]), [c, setC] = useState({}), [att, setAtt] = useState(null), [msg, setMsg] = useState('')
  const [from, to] = P[p]
  useEffect(() => {
    supabase.rpc('report_summary', { p_from: from, p_to: to }).then(r => setS(r.error ? 'na' : r.data))
    supabase.rpc('report_series', { p_from: from, p_to: to, p_group: p === 'year' ? 'month' : 'day' }).then(r => setSeries(r.data || []))
  }, [p])
  const loadAtt = () => supabase.from('attendance').select('*').eq('user_id', uid).eq('work_date', iso(new Date())).maybeSingle().then(r => setAtt(r.data))
  useEffect(() => {
    (async () => {
      const t0 = new Date(); t0.setHours(0, 0, 0, 0); const t1 = new Date(t0); t1.setDate(t1.getDate() + 1); const h = { count: 'exact', head: true }
      const jobs = () => supabase.from('job_cards').select('id', h)
      const parts = await supabase.from('parts').select('stock,min_stock').limit(5000)
      setC({
        booked: await count(jobs().gte('created_at', t0.toISOString()).lt('created_at', t1.toISOString())),
        deliveriesToday: await count(supabase.from('deliveries').select('id', h).gte('delivered_at', t0.toISOString()).lt('delivered_at', t1.toISOString())),
        dueToday: await count(jobs().neq('status', 'Delivered').gte('expected_delivery', t0.toISOString()).lt('expected_delivery', t1.toISOString())),
        underRepair: await count(jobs().not('status', 'in', '("Ready for Delivery","Delivered")')),
        ready: await count(jobs().eq('status', 'Ready for Delivery')),
        done: await count(jobs().gte('completed_at', from + 'T00:00:00+05:30').lte('completed_at', to + 'T23:59:59+05:30')),
        low: parts.error ? null : (parts.data || []).filter(x => Number(x.min_stock) > 0 && Number(x.stock) <= Number(x.min_stock)).length,
        cars: await count(supabase.from('car_stock').select('id', h).eq('status', 'Available')) })
    })(); loadAtt()
  }, [p])
  const fin = s && s !== 'na', v = k => fin ? inr(s[k]) : 'n/a', max = Math.max(1, ...series.map(x => Number(x.net)))
  const Card = ({ l, v, note }) => <div className="panel"><div className="muted">{l}</div><div className="num">{v ?? 'n/a'}</div>{note && <div className="muted">{note}</div>}</div>
  const att_ = async n => { const { error } = await supabase.rpc(n); setMsg(error ? error.message : ''); loadAtt() }
  return (<div><h2>Dashboard</h2>
    <div className="row">{Object.keys(P).map(k => <button key={k} className={k === p ? '' : 'ghost'} onClick={() => setP(k)}>{k}</button>)}</div>
    <div className="panel row"><b>Attendance today:</b> {att?.check_in ? `in ${new Date(att.check_in).toLocaleTimeString('en-GB', { timeStyle: 'short' })}` : 'not checked in'}{att?.check_out ? `, out ${new Date(att.check_out).toLocaleTimeString('en-GB', { timeStyle: 'short' })}` : ''}
      <button disabled={!!att?.check_in} onClick={() => att_('check_in')}>Check in</button><button className="ghost" disabled={!att?.check_in || !!att?.check_out} onClick={() => att_('check_out')}>Check out</button>{msg && <span className="err">{msg}</span>}</div>
    {s === 'na' && <p className="muted">Financial figures are shown to the owner, manager and accountant.</p>}
    <div className="grid"><Card l="Revenue (excl. GST)" v={v('net_sales_taxable')} /><Card l="Expenses and purchases" v={fin ? inr(s.purchases + s.expenses + s.car_cost_sold) : 'n/a'} /><Card l="Profit estimate" v={v('net_profit')} note="See Reports for how it is worked out" />
      <Card l="Pending payments (all time)" v={v('pending_payments')} /><Card l="GST sales" v={v('gst_total')} /><Card l="Non-GST sales" v={v('non_gst_total')} />
      <Card l="Customer outstanding" v={v('customer_outstanding')} /><Card l="Vendor outstanding" v={v('vendor_outstanding')} /></div>
    <h3>Workshop</h3><div className="grid"><Card l="Bookings today" v={c.booked} /><Card l="Due for delivery today" v={c.dueToday} /><Card l="Delivered today" v={c.deliveriesToday} /><Card l="Under repair" v={c.underRepair} />
      <Card l="Ready for delivery" v={c.ready} /><Card l="Jobs completed in period" v={c.done} /><Card l="Parts at or below minimum" v={c.low} /><Card l="Cars available for sale" v={c.cars} /></div>
    {fin && series.length > 0 && <><h3>Sales trend ({p === 'year' ? 'monthly' : 'daily'}, net incl. GST)</h3><div className="panel">{series.map(x => <div className="bar" key={x.period}><span>{x.period}</span><i style={{ width: Math.max(1, 100 * Number(x.net) / max) + '%' }} /><b>{inr(x.net)}</b></div>)}</div></>}
  </div>)
}
