export function fmtW(w: number): string {
  if (!Number.isFinite(w)) return '—'
  if (Math.abs(w) >= 10000) return `${(w / 1000).toFixed(1)} kW`
  if (Math.abs(w) >= 1000) return `${(w / 1000).toFixed(2)} kW`
  return `${Math.round(w)} W`
}

/** "Day 2 · 14:30" for an hour offset from the start (midnight). */
export function fmtTime(hours: number): string {
  const day = Math.floor(hours / 24) + 1
  const h = Math.floor(hours % 24)
  const m = Math.round((hours - Math.floor(hours)) * 60) % 60
  return `Day ${day} · ${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`
}

export function fmtHours(h: number): string {
  if (h < 1) return `${Math.round(h * 60)} min`
  if (h < 48) return `${h.toFixed(1)} h`
  return `${(h / 24).toFixed(1)} d`
}
