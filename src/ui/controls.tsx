import { Children, isValidElement, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { X } from 'lucide-react'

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

/** Column of KPI groups; every group gets the same number of columns so figures line up. */
export function KpiPanel({ children }: { children: ReactNode }) {
  let cols = 3
  Children.forEach(children, (g) => {
    if (isValidElement<{ children?: ReactNode }>(g)) cols = Math.max(cols, Children.toArray(g.props.children).length)
  })
  return (
    <div className="kpis" style={{ '--cols': cols } as CSSProperties}>
      {children}
    </div>
  )
}

/** A titled row of key figures in the results. */
export function KpiGroup({ title, icon, children }: { title: ReactNode; icon?: ReactNode; children: ReactNode }) {
  return (
    <div className="kpi-group">
      <div className="kpi-group__title">
        {icon}
        {title}
      </div>
      <div className="kpi-group__row">{children}</div>
    </div>
  )
}

/**
 * One key figure. `value` may carry its unit ("3.55 kW"): the last word is shown as the unit
 * unless `unit` is given. Secondary details go in `tip`, shown on hover.
 */
export function Kpi({ label, value, unit, tip, tone }: { label: string; value: string; unit?: string; tip?: string; tone?: 'warn' | 'good' }) {
  let v = value
  let u = unit
  if (u === undefined) {
    const m = /^(.*\d)\s+(\S+)$/.exec(value)
    if (m) [v, u] = [m[1], m[2]]
  }
  return (
    <div className={`kpi ${tone ? `kpi--${tone}` : ''} ${tip ? 'kpi--tip' : ''}`} data-tip={tip}>
      <div className="kpi__value">
        {v}
        {u && <span className="kpi__unit">{u}</span>}
      </div>
      <div className="kpi__label">{label}</div>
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
  caption,
}: {
  icon: ReactNode
  label: string
  onClick?: () => void
  active?: boolean
  disabled?: boolean
  shortcut?: string
  variant?: 'ghost' | 'tool'
  /** short name shown under the icon */
  caption?: string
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
      {caption && <small>{caption}</small>}
    </button>
  )
}

/** A labelled on/off setting. */
export function CheckField({ label, checked, onChange, hint, disabled }: { label: string; checked: boolean; onChange: (v: boolean) => void; hint?: string; disabled?: boolean }) {
  return (
    <label className="field field--check" title={hint}>
      <span className="field__label">{label}</span>
      <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
    </label>
  )
}

/** Settings most people never touch, folded away. */
export function Advanced({ children, label = 'Advanced' }: { children: ReactNode; label?: string }) {
  return (
    <details className="advanced">
      <summary>{label}</summary>
      <div className="advanced__body">{children}</div>
    </details>
  )
}

/** Whole sections of a tab that few people need, folded away at the end. */
export function Fold({ title, hint, children }: { title: string; hint: string; children: ReactNode }) {
  return (
    <details className="fold">
      <summary>
        {title}
        <small>{hint}</small>
      </summary>
      {children}
    </details>
  )
}

/** A name that is edited in place and saved when you leave it (one undo step). */
export function NameInput({ value, onChange, className, label }: { value: string; onChange: (v: string) => void; className?: string; label: string }) {
  const [text, setText] = useState(value)
  useEffect(() => setText(value), [value])
  const cancel = useRef(false)
  return (
    <input
      className={className}
      data-name-input
      value={text}
      spellCheck={false}
      aria-label={label}
      onChange={(e) => setText(e.target.value)}
      onClick={(e) => e.stopPropagation()}
      onBlur={() => {
        const next = text.trim()
        if (!cancel.current && next && next !== value) onChange(next)
        else setText(value)
        cancel.current = false
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') cancel.current = true
        if (e.key === 'Enter' || e.key === 'Escape') (e.target as HTMLInputElement).blur()
      }}
    />
  )
}

/** Panel in the middle of the screen. Escape and a click beside it close it. */
export function Modal({ title, onClose, children, wide, actions }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean; actions?: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  const close = useRef(onClose)
  close.current = onClose
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null
    ref.current?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        // Escape in a name only takes back what was typed.
        if ((e.target as HTMLElement).matches?.('[data-name-input]')) return
        e.stopImmediatePropagation()
        close.current()
      } else if (!(e.target as HTMLElement).closest?.('.modal')) e.stopImmediatePropagation()
    }
    window.addEventListener('keydown', onKey, true)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      before?.focus?.()
    }
  }, [])
  return (
    <div className="modal-back" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal ${wide ? 'modal--wide' : ''}`} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} ref={ref}>
        <header className="modal__head">
          <h2>{title}</h2>
          {actions}
          <button className="icon-btn icon-btn--ghost" onClick={onClose} aria-label="Close">
            <X size={16} />
          </button>
        </header>
        <div className="modal__body">{children}</div>
      </div>
    </div>
  )
}
