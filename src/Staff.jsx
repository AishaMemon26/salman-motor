import { useEffect, useState } from 'react'
import { supabase } from './supabase'
import { dt, dmy, iso, presets, istStart, istEnd, fetchAll } from './util'

const ROLES = ['manager', 'reception', 'accountant', 'mechanic', 'sales']
async function callAdmin(body) {
  const { data, error } = await supabase.functions.invoke('admin-users', { body })
  if (error) { let m = error.message; try { m = (await error.context.json()).error || m } catch { /* keep message */ } throw new Error(m) }
  if (data?.error) throw new Error(data.error); return data
}

function People() {
  const [rows, setRows] = useState([]), [emails, setEmails] = useState({}), [msg, setMsg] = useState(''), [f, setF] = useState({ full_name: '', email: '', password: '', role: 'reception', phone: '' }), [ed, setEd] = useState(null)
  async function load() {
    const { data, error } = await supabase.from('profiles').select('*').order('full_name'); if (error) return setMsg(error.message); setRows(data)
    try { const r = await callAdmin({ action: 'list' }); setEmails(Object.fromEntries(r.users.map(u => [u.id, u]))) } catch { /* only the owner sees emails */ }
  }
  useEffect(() => { load() }, [])
  const act = async (fn, ok) => { try { await fn(); setMsg(ok || ''); load() } catch (e) { setMsg(e.message) } }
  return (<div>{msg && <p className="err">{msg}</p>}
    <form className="panel form" onSubmit={e => { e.preventDefault(); act(async () => { await callAdmin({ action: 'create', ...f }); setF({ full_name: '', email: '', password: '', role: 'reception', phone: '' }) }, 'Staff account created.') }}>
      <h3>Add staff (owner only)</h3><label>Name<input value={f.full_name} onChange={e => setF({ ...f, full_name: e.target.value })} required /></label><label>Email<input type="email" value={f.email} onChange={e => setF({ ...f, email: e.target.value })} required /></label>
      <label>Temporary password (10+ characters)<input type="password" minLength={10} value={f.password} onChange={e => setF({ ...f, password: e.target.value })} required /></label>
      <label>Role<select value={f.role} onChange={e => setF({ ...f, role: e.target.value })}>{ROLES.map(r => <option key={r}>{r}</option>)}</select></label><label>Phone<input value={f.phone} onChange={e => setF({ ...f, phone: e.target.value })} /></label><button>Create account</button>
      <p className="muted">Admin accounts cannot be created here. Staff can use Forgot password on the sign in page to set their own password.</p></form>
    {ed && <form className="panel form" onSubmit={e => { e.preventDefault(); act(async () => { const { error } = await supabase.from('profiles').update({ full_name: ed.full_name, phone: ed.phone || null, role: ed.role, notes: ed.notes || null }).eq('id', ed.id); if (error) throw error; setEd(null) }, 'Saved.') }}>
      <h3>Edit {ed.full_name}</h3><label>Name<input value={ed.full_name} onChange={e => setEd({ ...ed, full_name: e.target.value })} /></label><label>Phone<input value={ed.phone || ''} onChange={e => setEd({ ...ed, phone: e.target.value })} /></label>
      <label>Role<select value={ed.role} onChange={e => setEd({ ...ed, role: e.target.value })} disabled={ed.role === 'admin'}>{ed.role === 'admin' && <option>admin</option>}{ROLES.map(r => <option key={r}>{r}</option>)}</select></label><label>Notes<input value={ed.notes || ''} onChange={e => setEd({ ...ed, notes: e.target.value })} /></label>
      <div className="row"><button>Save</button><button type="button" className="ghost" onClick={() => setEd(null)}>Cancel</button></div></form>}
    <table><thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Status</th><th>Last sign in</th><th></th></tr></thead><tbody>{rows.map(r => <tr key={r.id}><td>{r.full_name}</td><td>{emails[r.id]?.email}</td><td>{r.role}</td><td>{r.active ? 'Active' : 'Deactivated'}</td><td>{dt(emails[r.id]?.last_sign_in_at)}</td>
      <td className="row"><button className="ghost" onClick={() => setEd(r)}>Edit</button>{r.role !== 'admin' && <><button className="ghost" onClick={() => act(() => callAdmin({ action: 'set_active', id: r.id, active: !r.active }), r.active ? 'Deactivated.' : 'Reactivated.')}>{r.active ? 'Deactivate' : 'Reactivate'}</button>
        <button className="ghost" onClick={() => { const p = prompt('New password for ' + r.full_name + ' (10+ characters)'); if (p) act(() => callAdmin({ action: 'reset_password', id: r.id, password: p }), 'Password changed.') }}>Set password</button></>}</td></tr>)}</tbody></table></div>)
}

function Attendance() {
  const [day, setDay] = useState(iso(new Date())), [staff, setStaff] = useState([]), [rows, setRows] = useState({}), [msg, setMsg] = useState('')
  async function load() { const [a, b] = await Promise.all([supabase.from('profiles').select('id,full_name,role').eq('active', true).order('full_name'), supabase.from('attendance').select('*').eq('work_date', day)]); setStaff(a.data || []); setRows(Object.fromEntries((b.data || []).map(x => [x.user_id, x]))) }
  useEffect(() => { load() }, [day])
  const mark = async (id, status) => { const { error } = await supabase.rpc('mark_attendance', { p_user: id, p_date: day, p_status: status, p_note: rows[id]?.note || '' }); setMsg(error ? error.message : ''); load() }
  const t = d => d ? new Date(d).toLocaleTimeString('en-GB', { timeStyle: 'short' }) : ''
  return (<div><input type="date" value={day} onChange={e => setDay(e.target.value)} />{msg && <p className="err">{msg}</p>}<table><thead><tr><th>Staff</th><th>Role</th><th>In</th><th>Out</th><th>Status</th></tr></thead><tbody>
    {staff.map(s => <tr key={s.id}><td>{s.full_name}</td><td>{s.role}</td><td>{t(rows[s.id]?.check_in)}</td><td>{t(rows[s.id]?.check_out)}</td><td><select value={rows[s.id]?.status || ''} onChange={e => mark(s.id, e.target.value)}><option value="">Not marked</option>{['present', 'half_day', 'leave', 'absent'].map(x => <option key={x}>{x}</option>)}</select></td></tr>)}</tbody></table>
    <p className="muted">Staff check in and out themselves from the Dashboard. Managers can correct the status here.</p></div>)
}

function Work() {
  const P = presets(), [from, setFrom] = useState(P.month[0]), [to, setTo] = useState(P.month[1]), [d, setD] = useState(null), [err, setErr] = useState('')
  useEffect(() => { setD(null); (async () => {
    const [pr, done, open, hist] = await Promise.all([supabase.from('profiles').select('id,full_name,role'),
      fetchAll((a, b) => supabase.from('job_cards').select('mechanic_id').not('mechanic_id', 'is', null).gte('completed_at', istStart(from)).lte('completed_at', istEnd(to)).range(a, b)),
      fetchAll((a, b) => supabase.from('job_cards').select('mechanic_id').not('mechanic_id', 'is', null).not('status', 'in', '("Ready for Delivery","Delivered")').range(a, b)),
      fetchAll((a, b) => supabase.from('job_status_history').select('changed_by').gte('at', istStart(from)).lte('at', istEnd(to)).range(a, b))])
    const n = (arr, k, id) => arr.filter(x => x[k] === id).length
    setD((pr.data || []).map(p => ({ ...p, done: n(done, 'mechanic_id', p.id), open: n(open, 'mechanic_id', p.id), updates: n(hist, 'changed_by', p.id) })).filter(p => p.done || p.open || p.updates))
  })().catch(e => setErr(e.message)) }, [from, to])
  return (<div><div className="row"><input type="date" value={from} onChange={e => setFrom(e.target.value)} /><input type="date" value={to} onChange={e => setTo(e.target.value)} /></div>{err && <p className="err">{err}</p>}
    <table><thead><tr><th>Staff</th><th>Jobs completed</th><th>Open jobs assigned</th><th>Status updates made</th></tr></thead><tbody>{(d || []).map(p => <tr key={p.id}><td>{p.full_name} ({p.role})</td><td>{p.done}</td><td>{p.open}</td><td>{p.updates}</td></tr>)}{d && !d.length && <tr><td colSpan="4" className="muted">No work recorded in this period.</td></tr>}</tbody></table>
    <p className="muted">Completed means a job reached Ready for Delivery in the period.</p></div>)
}

export default function Staff() {
  const [tab, setTab] = useState('people')
  return (<div><h2>Staff</h2><div className="row">{[['people', 'Staff accounts'], ['att', 'Attendance'], ['work', 'Work records']].map(([k, l]) => <button key={k} className={tab === k ? '' : 'ghost'} onClick={() => setTab(k)}>{l}</button>)}</div>
    {tab === 'people' && <People />}{tab === 'att' && <Attendance />}{tab === 'work' && <Work />}</div>)
}
