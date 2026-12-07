import { useEffect, useRef, useState, type ReactNode } from 'react'

/** Compact numeric input with unit suffix; drag the label horizontally to scrub. */
export function NumberField({
  label,
  value,
  onChange,
  unit,
  step = 1,
  min,
  max,
  precision,
  hint,
}: {
  label: string
  value: number
  onChange: (v: number) => void
  unit?: string
  step?: number
  min?: number
  max?: number
  precision?: number
  hint?: string
}) {
  const digits = precision ?? (step < 0.01 ? 3 : step < 0.1 ? 2 : step < 1 ? 1 : 0)
  const fmt = (v: number) => (Number.isFinite(v) ? v.toFixed(digits) : '')
  const [text, setText] = useState(fmt(value))
  const [focused, setFocused] = useState(false)
  useEffect(() => {
    if (!focused) setText(fmt(value))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, focused])

  const clamp = (v: number) => Math.max(min ?? -Infinity, Math.min(max ?? Infinity, v))
  const commit = (raw: string) => {
    const v = parseFloat(raw.replace(',', '.'))
    if (Number.isFinite(v)) {
      const c = clamp(v)
      if (c !== value) onChange(c)
      setText(fmt(c))
    } else setText(fmt(value))
  }

  // Scrub on label drag.
  const scrub = useRef<{ x: number; v: number } | null>(null)
  const onLabelDown = (e: React.PointerEvent) => {
    scrub.current = { x: e.clientX, v: value }
    ;(e.target as HTMLElement).setPointerCapture(e.pointerId)
  }
  const onLabelMove = (e: React.PointerEvent) => {
    if (!scrub.current) return
    const dx = e.clientX - scrub.current.x
    const steps = Math.round(dx / 6)
    const v = clamp(+(scrub.current.v + steps * step).toFixed(6))
    if (v !== value) onChange(v)
  }
  const onLabelUp = () => (scrub.current = null)

  return (
    <label className="field" title={hint}>
      <span className="field__label field__label--scrub" onPointerDown={onLabelDown} onPointerMove={onLabelMove} onPointerUp={onLabelUp}>
        {label}
      </span>
      <span className="field__input">
        <input
          inputMode="decimal"
          value={text}
          onFocus={(e) => {
            setFocused(true)
            e.target.select()
          }}
          onBlur={(e) => {
            setFocused(false)
            commit(e.target.value)
          }}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
            if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
              e.preventDefault()
              const mult = e.shiftKey ? 10 : 1
              const v = clamp(+(value + (e.key === 'ArrowUp' ? 1 : -1) * step * mult).toFixed(6))
              onChange(v)
              setText(fmt(v))
            }
          }}
        />
        {unit && <span className="field__unit">{unit}</span>}
      </span>
    </label>
  )
}

export function TextField({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  const [text, setText] = useState(value)
  useEffect(() => setText(value), [value])
  return (
    <label className="field">
      <span className="field__label">{label}</span>
      <span className="field__input field__input--text">
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          onBlur={() => text.trim() && text !== value && onChange(text.trim())}
          onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
        />
      </span>
    </label>
  )
}

export function SelectField<T extends string | number>({
  label,
  value,
  options,
  onChange,
}: {
  label: string
  value: T
  options: { value: T; label: string }[]
  onChange: (v: T) => void
}) {
  return (
    <label className="field">
      <span className="field__label">{label}</span>
      <span className="field__input field__input--select">
        <select
          value={String(value)}
          onChange={(e) => {
            const opt = options.find((o) => String(o.value) === e.target.value)
            if (opt) onChange(opt.value)
          }}
        >
          {options.map((o) => (
            <option key={String(o.value)} value={String(o.value)}>
              {o.label}
            </option>
          ))}
        </select>
      </span>
    </label>
  )
}

export function Segmented<T extends string>({
  value,
  options,
  onChange,
  size = 'md',
}: {
  value: T
  options: { value: T; label: ReactNode; title?: string }[]
  onChange: (v: T) => void
  size?: 'sm' | 'md'
}) {
  return (
    <div className={`segmented segmented--${size}`} role="tablist">
      {options.map((o) => (
        <button
          key={o.value}
          role="tab"
          aria-selected={o.value === value}
          title={o.title}
          className={o.value === value ? 'is-active' : ''}
          onClick={() => onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

export function Section({ title, children, actions }: { title: string; children: ReactNode; actions?: ReactNode }) {
  return (
    <section className="section">
      <header className="section__header">
        <h3>{title}</h3>
        {actions}
      </header>
      <div className="section__body">{children}</div>
    </section>
  )
}

export function Stat({ label, value, unit, sub, tone }: { label: string; value: string; unit?: string; sub?: ReactNode; tone?: 'warn' }) {
  return (
    <div className={`stat ${tone ? `stat--${tone}` : ''}`}>
      <div className="stat__label">{label}</div>
      <div className="stat__value">
        {value}
        {unit && <span className="stat__unit">{unit}</span>}
      </div>
      {sub && <div className="stat__sub">{sub}</div>}
    </div>
  )
}

export function IconButton({
  icon,
  label,
  onClick,
  active,
  disabled,
  shortcut,
  variant,
}: {
  icon: ReactNode
  label: string
  onClick?: () => void
  active?: boolean
  disabled?: boolean
  shortcut?: string
  variant?: 'ghost' | 'tool'
}) {
  return (
    <button
      className={`icon-btn ${variant ? `icon-btn--${variant}` : ''} ${active ? 'is-active' : ''}`}
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      data-tip={shortcut ? `${label}  ${shortcut}` : label}
    >
      {icon}
    </button>
  )
}
