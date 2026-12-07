import { useLayoutEffect, useMemo, useRef, useState } from 'react'

export interface Series {
  id: string
  label: string
  color: string
  values: ArrayLike<number>
  dashed?: boolean
  width?: number
  /** shown in legend/tooltip but drawn lighter */
  muted?: boolean
}

interface Props {
  times: ArrayLike<number>
  series: Series[]
  format: (v: number) => string
  axisFormat?: (v: number) => string
  /** sample index of the playhead; null hides it */
  playhead: number | null
  onScrub?: (index: number) => void
  refLines?: { value: number; label: string }[]
  yMinSpan?: number
  zeroBased?: boolean
  /** custom x-axis ticks (in `times` units); default: hour/day ticks */
  xTicks?: { value: number; label: string }[]
  /** tooltip heading for an x value; default: "Day n, hh:mm" */
  tipLabel?: (t: number) => string
  /** shade the area under the first series */
  area?: boolean
  /** tooltip value for a specific series (falls back to `format`) */
  formatSeries?: (v: number, id: string) => string | undefined
}

const M = { top: 10, right: 14, bottom: 22, left: 40 }

function niceStep(span: number, target: number) {
  const raw = span / Math.max(1, target)
  const mag = Math.pow(10, Math.floor(Math.log10(raw)))
  const n = raw / mag
  return (n < 1.5 ? 1 : n < 3 ? 2 : n < 7 ? 5 : 10) * mag
}

/** Responsive SVG line chart with crosshair tooltip and click/drag scrubbing of a shared playhead. */
export function LineChart({
  times,
  series,
  format,
  axisFormat = format,
  playhead,
  onScrub,
  refLines = [],
  yMinSpan = 4,
  zeroBased,
  xTicks: customTicks,
  tipLabel = formatClock,
  area,
  formatSeries,
}: Props) {
  const ref = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ w: 600, h: 180 })
  const [hover, setHover] = useState<number | null>(null)
  const dragging = useRef(false)

  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const ro = new ResizeObserver(([e]) => setSize({ w: e.contentRect.width, h: e.contentRect.height }))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const n = times.length
  const t0 = n ? times[0] : 0
  const t1 = n ? times[n - 1] : 1
  const iw = Math.max(10, size.w - M.left - M.right)
  const ih = Math.max(10, size.h - M.top - M.bottom)

  const { y0, y1, yTicks } = useMemo(() => {
    let lo = Infinity, hi = -Infinity
    for (const s of series) for (let i = 0; i < s.values.length; i++) {
      const v = s.values[i]
      if (v < lo) lo = v
      if (v > hi) hi = v
    }
    for (const r of refLines) { lo = Math.min(lo, r.value); hi = Math.max(hi, r.value) }
    if (!Number.isFinite(lo)) {
      lo = 0
      hi = 1
    }
    if (zeroBased) lo = Math.min(0, lo)
    if (hi - lo < yMinSpan) {
      if (zeroBased) hi = lo + yMinSpan
      else {
        const c = (hi + lo) / 2
        lo = c - yMinSpan / 2
        hi = c + yMinSpan / 2
      }
    }
    const step = niceStep(hi - lo, Math.max(2, Math.floor(ih / 34)))
    const y0 = Math.floor(lo / step) * step
    const y1 = Math.ceil(hi / step) * step
    const yTicks: number[] = []
    for (let v = y0; v <= y1 + step * 0.01; v += step) yTicks.push(+v.toFixed(6))
    return { y0, y1, yTicks }
  }, [series, refLines, ih, yMinSpan, zeroBased])

  const x = (t: number) => M.left + ((t - t0) / (t1 - t0 || 1)) * iw
  const y = (v: number) => M.top + ih - ((v - y0) / (y1 - y0 || 1)) * ih

  const xTicks = useMemo(() => {
    const span = t1 - t0
    const step = span <= 24 ? 3 : span <= 72 ? 6 : span <= 168 ? 24 : 48
    const out: number[] = []
    for (let t = Math.ceil(t0 / step) * step; t <= t1 + 1e-6; t += step) out.push(t)
    // keep labels from colliding
    const minGap = 46
    return out.filter((_, i) => i % Math.max(1, Math.ceil(minGap / ((iw * step) / (span || 1)))) === 0)
  }, [t0, t1, iw])

  const paths = useMemo(
    () =>
      series.map((s) => {
        let d = ''
        for (let i = 0; i < s.values.length; i++) d += `${i ? 'L' : 'M'}${x(times[i]).toFixed(1)},${y(s.values[i]).toFixed(1)}`
        return d
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [series, times, iw, ih, y0, y1],
  )

  const indexAt = (clientX: number) => {
    const rect = ref.current!.getBoundingClientRect()
    const f = (clientX - rect.left - M.left) / iw
    return Math.max(0, Math.min(n - 1, Math.round(f * (n - 1))))
  }

  const hi = hover ?? null
  const tipLeft = hi !== null ? x(times[hi]) : 0
  const tipOnLeft = tipLeft > size.w * 0.62

  return (
    <div
      ref={ref}
      className="chart"
      onPointerMove={(e) => {
        if (!n) return
        const i = indexAt(e.clientX)
        setHover(i)
        if (dragging.current) onScrub?.(i)
      }}
      onPointerLeave={() => setHover(null)}
      onPointerDown={(e) => {
        if (!n || !onScrub) return
        dragging.current = true
        ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
        onScrub(indexAt(e.clientX))
      }}
      onPointerUp={() => (dragging.current = false)}
    >
      <svg width={size.w} height={size.h}>
        {yTicks.map((v) => (
          <g key={v}>
            <line x1={M.left} x2={M.left + iw} y1={y(v)} y2={y(v)} className="chart__grid" />
            <text x={M.left - 6} y={y(v)} className="chart__tick" textAnchor="end" dominantBaseline="middle">
              {axisFormat(v)}
            </text>
          </g>
        ))}
        {customTicks
          ? customTicks.map((t) => (
              <g key={t.value}>
                <line x1={x(t.value)} x2={x(t.value)} y1={M.top} y2={M.top + ih} className="chart__day" />
                <text x={x(t.value)} y={M.top + ih + 15} className="chart__tick" textAnchor="start" dx={3}>
                  {t.label}
                </text>
              </g>
            ))
          : xTicks.map((t) => (
              <text key={t} x={x(t)} y={M.top + ih + 15} className="chart__tick" textAnchor="middle">
                {t % 24 === 0 ? `Day ${t / 24 + 1}` : `${String(t % 24).padStart(2, '0')}:00`}
              </text>
            ))}
        {!customTicks &&
          xTicks
            .filter((t) => t % 24 === 0 && t > t0)
            .map((t) => <line key={`d${t}`} x1={x(t)} x2={x(t)} y1={M.top} y2={M.top + ih} className="chart__day" />)}
        {area && series[0] && n > 1 && (
          <path
            d={`${paths[0]}L${x(times[n - 1]).toFixed(1)},${y(Math.max(y0, 0)).toFixed(1)}L${x(times[0]).toFixed(1)},${y(Math.max(y0, 0)).toFixed(1)}Z`}
            fill={series[0].color}
            opacity={0.12}
          />
        )}
        {refLines.map((r) => (
          <g key={r.label}>
            <line x1={M.left} x2={M.left + iw} y1={y(r.value)} y2={y(r.value)} className="chart__ref" />
            <text x={M.left + iw - 2} y={y(r.value) - 4} className="chart__reflabel" textAnchor="end">
              {r.label}
            </text>
          </g>
        ))}
        {series.map((s, i) => (
          <path
            key={s.id}
            d={paths[i]}
            fill="none"
            stroke={s.color}
            strokeWidth={s.width ?? 2}
            strokeDasharray={s.dashed ? '4 3' : undefined}
            strokeLinejoin="round"
            strokeLinecap="round"
            opacity={s.muted ? 0.55 : 1}
          />
        ))}
        {n > 0 && playhead !== null && (
          <g className="chart__playhead">
            <line x1={x(times[playhead])} x2={x(times[playhead])} y1={M.top} y2={M.top + ih} />
            <path d={`M${x(times[playhead]) - 5},${M.top - 1}h10l-5,6z`} />
          </g>
        )}
        {hi !== null && (
          <g>
            <line x1={tipLeft} x2={tipLeft} y1={M.top} y2={M.top + ih} className="chart__crosshair" />
            {series.map((s) => (
              <circle key={s.id} cx={tipLeft} cy={y(s.values[hi])} r={4} fill={s.color} stroke="var(--surface)" strokeWidth={2} />
            ))}
          </g>
        )}
      </svg>
      {hi !== null && (
        <div className="chart__tip" style={{ left: tipOnLeft ? tipLeft - 12 : tipLeft + 12, transform: tipOnLeft ? 'translateX(-100%)' : undefined }}>
          <div className="chart__tiptime">{tipLabel(times[hi])}</div>
          {[...series]
            .sort((a, b) => b.values[hi] - a.values[hi])
            .map((s) => (
              <div key={s.id} className="chart__tiprow">
                <span className={`chart__tipkey ${s.dashed ? 'is-dashed' : ''}`} style={{ borderColor: s.color }} />
                <span className="chart__tiplabel">{s.label}</span>
                <span className="chart__tipvalue">{formatSeries?.(s.values[hi], s.id) ?? format(s.values[hi])}</span>
              </div>
            ))}
        </div>
      )}
    </div>
  )
}

function formatClock(h: number) {
  const day = Math.floor(h / 24) + 1
  const hh = Math.floor(h % 24)
  const mm = Math.round((h % 1) * 60) % 60
  return `Day ${day}, ${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`
}

export function Legend({ series }: { series: Series[] }) {
  return (
    <div className="legend">
      {series.map((s) => (
        <span key={s.id} className="legend__item">
          <span className={`legend__key ${s.dashed ? 'is-dashed' : ''}`} style={{ borderColor: s.color }} />
          {s.label}
        </span>
      ))}
    </div>
  )
}
