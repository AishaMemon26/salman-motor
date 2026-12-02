import { useEffect, useRef } from 'react'
export default function SignaturePad({ onChange }) {
  const ref = useRef(), drawing = useRef(false)
  useEffect(() => { const x = ref.current.getContext('2d'); x.lineWidth = 2; x.lineCap = 'round'; x.strokeStyle = '#0b1f3a' }, [])
  const pos = e => { const c = ref.current, r = c.getBoundingClientRect(); return [(e.clientX - r.left) * c.width / r.width, (e.clientY - r.top) * c.height / r.height] }
  const down = e => { drawing.current = true; ref.current.setPointerCapture(e.pointerId); const x = ref.current.getContext('2d'); x.beginPath(); x.moveTo(...pos(e)) }
  const move = e => { if (!drawing.current) return; const x = ref.current.getContext('2d'); x.lineTo(...pos(e)); x.stroke() }
  const up = () => { if (!drawing.current) return; drawing.current = false; ref.current.toBlob(b => onChange(b), 'image/png') }
  const clear = () => { const c = ref.current; c.getContext('2d').clearRect(0, 0, c.width, c.height); onChange(null) }
  return (<div className="noprint"><canvas ref={ref} width={500} height={160} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerLeave={up} style={{ border: '1px solid var(--line)', background: '#fff', width: '100%', maxWidth: 500, touchAction: 'none' }} />
    <div><button type="button" className="ghost" onClick={clear}>Clear signature</button></div></div>)
}
