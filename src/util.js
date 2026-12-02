export const inr = n => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(n || 0)
export const dmy = d => d ? new Date(d).toLocaleDateString('en-GB') : ''
export const dt = d => d ? new Date(d).toLocaleString('en-GB', { dateStyle: 'short', timeStyle: 'short' }) : ''
export const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
export function presets() {
  const n = new Date(), t = iso(n), w = new Date(n); w.setDate(n.getDate() - ((n.getDay() + 6) % 7))
  return { today: [t, t], week: [iso(w), t], month: [iso(new Date(n.getFullYear(), n.getMonth(), 1)), t], 'last month': [iso(new Date(n.getFullYear(), n.getMonth() - 1, 1)), iso(new Date(n.getFullYear(), n.getMonth(), 0))], year: [iso(new Date(n.getFullYear(), 0, 1)), t] }
}
export const istStart = d => d + 'T00:00:00+05:30'
export const istEnd = d => d + 'T23:59:59.999+05:30'
// Excel opens this file directly. The BOM keeps rupee signs and names readable.
export function downloadCsv(name, cols, rows) {
  const esc = v => `"${String(v ?? '').replace(/"/g, '""')}"`
  const body = [cols.map(c => esc(c[1])).join(','), ...rows.map(r => cols.map(c => esc(typeof c[0] === 'function' ? c[0](r) : r[c[0]])).join(','))].join('\n')
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['\ufeff' + body], { type: 'text/csv;charset=utf-8' })); a.download = name; a.click()
}
export async function fetchAll(make) {
  let out = [], from = 0
  for (;;) { const { data, error } = await make(from, from + 999); if (error) throw error; out = out.concat(data || []); if (!data || data.length < 1000) break; from += 1000 }
  return out
}
