import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { Series } from './LineChart'

interface Props {
  categories: string[]
  series: Series[]
  format: (v: number) => string
  axisFormat?: (v: number) => string
  /** tooltip value for a specific series (falls back to `format`) */
  formatSeries?: (v: number, id: string) => string | undefined
}

const M = { top: 10, right: 14, bottom: 22, left: 44 }

function niceStep(span: number, target: number) {
  const raw = span / Math.max(1, target)
  const mag = Math.pow(10, Math.floor(Math.log10(raw || 1)))
  const n = raw / mag
  return (n < 1.5 ? 1 : n < 3 ? 2 : n < 7 ? 5 : 10) * mag
}

/** Responsive grouped bar chart with per-category hover tooltip. */
export function BarChart({ categories, series, format, axisFormat = format, formatSeries }: Props) {
  const ref = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ w: 600, h: 180 })
  const [hover, setHover] = useState<number | null>(null)

  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const ro = new ResizeObserver(([e]) => setSize({ w: e.contentRect.width, h: e.contentRect.height }))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const iw = Math.max(10, size.w - M.left - M.right)
  const ih = Math.max(10, size.h - M.top - M.bottom)
  const { y1, ticks } = useMemo(() => {
    let hi = 0
    for (const s of series) for (let i = 0; i < s.values.length; i++) hi = Math.max(hi, s.values[i])
    const step = niceStep(hi || 1, Math.max(2, Math.floor(ih / 34)))
    const y1 = Math.ceil((hi || 1) / step) * step
    const ticks: number[] = []
    for (let v = 0; v <= y1 + step * 0.01; v += step) ticks.push(+v.toFixed(6))
    return { y1, ticks }
  }, [series, ih])

  const y = (v: number) => M.top + ih - (v / (y1 || 1)) * ih
  const band = iw / categories.length
  const groupW = band * 0.72
  const gap = 2
  const barW = Math.max(2, (groupW - gap * (series.length - 1)) / series.length)
  const r = Math.min(4, barW / 2)

  // Bars with rounded tops anchored to the baseline.
  const barPath = (x0: number, v: number) => {
    const top = y(v)
    const base = y(0)
    const h = base - top
    if (h <= 0.5) return ''
    const rr = Math.min(r, h)
    return `M${x0},${base}V${top + rr}Q${x0},${top} ${x0 + rr},${top}H${x0 + barW - rr}Q${x0 + barW},${top} ${x0 + barW},${top + rr}V${base}Z`
  }

  const tipLeft = hover !== null ? M.left + band * (hover + 0.5) : 0
  const tipOnLeft = tipLeft > size.w * 0.6

  return (
    <div
      ref={ref}
      className="chart chart--bars"
      onPointerMove={(e) => {
        const rect = ref.current!.getBoundingClientRect()
        const i = Math.floor((e.clientX - rect.left - M.left) / band)
        setHover(i >= 0 && i < categories.length ? i : null)
      }}
      onPointerLeave={() => setHover(null)}
    >
      <svg width={size.w} height={size.h}>
        {ticks.map((v) => (
          <g key={v}>
            <line x1={M.left} x2={M.left + iw} y1={y(v)} y2={y(v)} className="chart__grid" />
            <text x={M.left - 6} y={y(v)} className="chart__tick" textAnchor="end" dominantBaseline="middle">
              {axisFormat(v)}
            </text>
          </g>
        ))}
        {hover !== null && <rect x={M.left + band * hover} y={M.top} width={band} height={ih} className="chart__band" />}
        {categories.map((c, i) => {
          const gx = M.left + band * i + (band - groupW) / 2
          return (
            <g key={c}>
              {series.map((s, k) => (
                <path key={s.id} d={barPath(gx + k * (barW + gap), s.values[i])} fill={s.color} />
              ))}
              <text x={M.left + band * (i + 0.5)} y={M.top + ih + 15} className="chart__tick" textAnchor="middle">
                {c}
              </text>
            </g>
          )
        })}
      </svg>
      {hover !== null && (
        <div className="chart__tip" style={{ left: tipOnLeft ? tipLeft - band / 2 - 8 : tipLeft + band / 2 + 8, transform: tipOnLeft ? 'translateX(-100%)' : undefined }}>
          <div className="chart__tiptime">{categories[hover]}</div>
          {series.map((s) => (
            <div key={s.id} className="chart__tiprow">
              <span className="chart__tipswatch" style={{ background: s.color }} />
              <span className="chart__tiplabel">{s.label}</span>
              <span className="chart__tipvalue">{formatSeries?.(s.values[hover], s.id) ?? format(s.values[hover])}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
