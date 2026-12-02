import { useEffect, useRef, useState } from 'react'
import { supabase } from './supabase'
import Dashboard from './Dashboard'
import Customers from './Customers'
import Workshop from './Workshop'
import Billing from './Billing'
import Settings from './Settings'
import Inventory from './Inventory'
import Vendors from './Vendors'
import CarStock from './CarStock'
import CarSales from './CarSales'
import Delivery from './Delivery'
import Agreements from './Agreements'
import Payments from './Payments'
import Reports from './Reports'
import Staff from './Staff'
import Admin from './Admin'

const IDLE_MINUTES = 30
const PAGES = { Dashboard, Customers, Workshop, Billing, Delivery, 'Car Sales': CarSales, 'Car Stock': CarStock, 'Spare Parts': Inventory, Vendors, Agreements, Payments, Reports, Staff, Admin, Settings }
const ORDER = Object.keys(PAGES)
const LABEL = { Billing: 'Billing and estimates' }
const ACCESS = {
  admin: ORDER, manager: ORDER.filter(m => m !== 'Admin' && m !== 'Settings'),
  reception: ['Dashboard', 'Customers', 'Workshop', 'Billing', 'Delivery', 'Agreements', 'Payments'],
  accountant: ['Dashboard', 'Customers', 'Billing', 'Car Sales', 'Spare Parts', 'Vendors', 'Payments', 'Reports'],
  mechanic: ['Dashboard', 'Workshop', 'Spare Parts'], sales: ['Dashboard', 'Customers', 'Billing', 'Car Stock', 'Car Sales', 'Agreements'] }
const Tagline = () => <div className="tag">Made by TAQVION</div>

function Login() {
  const [email, setEmail] = useState(''), [password, setPassword] = useState(''), [err, setErr] = useState(''), [info, setInfo] = useState('')
  async function submit(e) { e.preventDefault(); setErr(''); setInfo(''); const { error } = await supabase.auth.signInWithPassword({ email, password }); if (error) setErr('Sign in failed. Check your email and password.') }
  async function forgot() { if (!email) return setErr('Enter your email first.'); setErr(''); await supabase.auth.resetPasswordForEmail(email, { redirectTo: window.location.origin }); setInfo('If this email belongs to a staff account, a reset link has been sent.') }
  return (<div className="login"><form onSubmit={submit} className="panel"><h1>Salman Motors</h1><p className="muted">Sign in with the account your owner created for you.</p>
    <label>Email<input type="email" value={email} onChange={e => setEmail(e.target.value)} required /></label><label>Password<input type="password" value={password} onChange={e => setPassword(e.target.value)} required /></label>
    {err && <p className="err">{err}</p>}{info && <p className="muted">{info}</p>}<button>Sign in</button><button type="button" className="ghost" onClick={forgot}>Forgot password</button><Tagline /></form></div>)
}

function SetPassword({ onDone }) {
  const [p, setP] = useState(''), [err, setErr] = useState('')
  async function save(e) { e.preventDefault(); if (p.length < 10) return setErr('Use at least 10 characters.'); const { error } = await supabase.auth.updateUser({ password: p }); if (error) setErr(error.message); else onDone() }
  return (<div className="login"><form onSubmit={save} className="panel"><h1>Set a new password</h1><label>New password<input type="password" value={p} onChange={e => setP(e.target.value)} required /></label>{err && <p className="err">{err}</p>}<button>Save password</button><Tagline /></form></div>)
}

export default function App() {
  const [session, setSession] = useState(null), [profile, setProfile] = useState(null), [ready, setReady] = useState(false), [page, setPage] = useState('Dashboard'), [recovery, setRecovery] = useState(false), timer = useRef()
  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => { setSession(data.session); setReady(true) })
    const { data: sub } = supabase.auth.onAuthStateChange((e, s) => { if (e === 'PASSWORD_RECOVERY') setRecovery(true); setSession(s) })
    return () => sub.subscription.unsubscribe()
  }, [])
  useEffect(() => {
    if (!session) { setProfile(null); return }
    supabase.from('profiles').select('id,full_name,role,active').eq('id', session.user.id).single().then(({ data }) => { if (!data || !data.active) { supabase.auth.signOut(); return } setProfile(data) })
  }, [session])
  useEffect(() => {
    if (!session) return
    const reset = () => { clearTimeout(timer.current); timer.current = setTimeout(() => supabase.auth.signOut(), IDLE_MINUTES * 60000) }
    const ev = ['mousemove', 'keydown', 'click', 'touchstart']; ev.forEach(x => window.addEventListener(x, reset)); reset()
    return () => { ev.forEach(x => window.removeEventListener(x, reset)); clearTimeout(timer.current) }
  }, [session])
  if (!ready) return null
  if (recovery && session) return <SetPassword onDone={() => setRecovery(false)} />
  if (!session || !profile) return <Login />
  const allowed = ACCESS[profile.role] || ['Dashboard'], Page = PAGES[allowed.includes(page) ? page : 'Dashboard']
  return (<div className="shell"><aside><div className="brand">Salman Motors</div>
    <nav>{allowed.map(m => <button key={m} className={m === page ? 'on' : ''} onClick={() => setPage(m)}>{LABEL[m] || m}</button>)}<button disabled title="Not built yet">WhatsApp (soon)</button></nav>
    <div className="foot"><div>{profile.full_name} ({profile.role})</div><button onClick={() => supabase.auth.signOut()}>Sign out</button><Tagline /></div></aside>
    <main><Page uid={profile.id} /></main></div>)
}
