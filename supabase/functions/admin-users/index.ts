// Owner-only staff management. Uses the service role key on the server, never in the browser.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type' }
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...cors, 'Content-Type': 'application/json' } })
const ROLES = ['manager', 'reception', 'accountant', 'mechanic', 'sales'] // admin accounts are never created here

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  try {
    const url = Deno.env.get('SUPABASE_URL')!, anon = Deno.env.get('SUPABASE_ANON_KEY')!, service = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
    const caller = createClient(url, anon, { global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } } })
    const { data: { user } } = await caller.auth.getUser()
    if (!user) return json({ error: 'Not signed in' }, 401)
    const admin = createClient(url, service)
    const { data: me } = await admin.from('profiles').select('role,active').eq('id', user.id).single()
    if (!me?.active || me.role !== 'admin') return json({ error: 'Only the owner can manage staff accounts' }, 403)
    const b = await req.json()

    if (b.action === 'list') {
      const { data, error } = await admin.auth.admin.listUsers({ perPage: 1000 })
      if (error) return json({ error: error.message }, 400)
      return json({ users: data.users.map((u) => ({ id: u.id, email: u.email, last_sign_in_at: u.last_sign_in_at })) })
    }
    if (b.action === 'create') {
      const email = String(b.email ?? '').trim().toLowerCase(), password = String(b.password ?? ''), name = String(b.full_name ?? '').trim()
      if (!/^\S+@\S+\.\S+$/.test(email)) return json({ error: 'Enter a valid email' }, 400)
      if (password.length < 10) return json({ error: 'Password must be at least 10 characters' }, 400)
      if (!name) return json({ error: 'Enter the staff name' }, 400)
      if (!ROLES.includes(b.role)) return json({ error: 'Invalid role' }, 400)
      const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true })
      if (error) return json({ error: error.message }, 400)
      const { error: pe } = await admin.from('profiles').insert({ id: data.user.id, full_name: name, role: b.role, phone: b.phone || null, joined_on: new Date().toISOString().slice(0, 10) })
      if (pe) { await admin.auth.admin.deleteUser(data.user.id); return json({ error: pe.message }, 400) }
      return json({ ok: true, id: data.user.id })
    }
    if (b.action === 'set_active') {
      if (b.id === user.id) return json({ error: 'You cannot deactivate your own account' }, 400)
      const { error } = await admin.from('profiles').update({ active: !!b.active }).eq('id', b.id)
      if (error) return json({ error: error.message }, 400)
      const { error: ue } = await admin.auth.admin.updateUserById(b.id, { ban_duration: b.active ? 'none' : '876000h' })
      if (ue) return json({ error: ue.message }, 400)
      return json({ ok: true })
    }
    if (b.action === 'reset_password') {
      const password = String(b.password ?? '')
      if (password.length < 10) return json({ error: 'Password must be at least 10 characters' }, 400)
      const { error } = await admin.auth.admin.updateUserById(b.id, { password })
      if (error) return json({ error: error.message }, 400)
      return json({ ok: true })
    }
    return json({ error: 'Unknown action' }, 400)
  } catch (e) { return json({ error: String((e as Error).message ?? e) }, 500) }
})
