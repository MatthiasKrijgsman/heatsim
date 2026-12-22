import { useEffect, useMemo, useRef, useState } from 'react'
import { Plus, Search } from 'lucide-react'
import { create } from 'zustand'
import { useStore } from '../store/useStore'
import { ADD_GROUPS, ADD_ITEMS, activeAddItem, runAddItem, type AddItem } from './addItems'

export const useAddMenu = create<{ open: boolean }>(() => ({ open: false }))

/** The toolbar's Add button. While something is being placed it shows what. */
export function AddButton() {
  const open = useAddMenu((s) => s.open)
  const tool = useStore((s) => s.tool)
  const variant = useStore((s) => s.variant)
  const core = tool === 'select' || tool === 'wall' || tool === 'room' || tool === 'window' || (tool === 'door' && !variant)
  const item = core ? undefined : activeAddItem(tool, variant)
  return (
    <button
      className={`add-btn ${open || item ? 'is-active' : ''}`}
      onClick={() => useAddMenu.setState({ open: !open })}
      aria-haspopup="dialog"
      aria-expanded={open}
      aria-label={item ? `Adding: ${item.label}` : 'Add a device or part of the house'}
      data-tip={open ? undefined : item ? `Adding: ${item.label}` : 'Add devices, roof, stairs and more  E'}
    >
      {item?.icon ?? <Plus size={17} />}
      <small>Add</small>
    </button>
  )
}

/** Searchable list of everything that can be added, grouped by purpose. */
export function AddMenu() {
  const open = useAddMenu((s) => s.open)
  return open ? <Menu /> : null
}

function Menu() {
  const house = useStore((s) => s.house)
  const [query, setQuery] = useState('')
  const [index, setIndex] = useState(0)
  const ref = useRef<HTMLDivElement>(null)
  const close = () => useAddMenu.setState({ open: false })
  const found = useMemo(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean)
    const hit = (i: AddItem) => words.every((w) => `${i.label} ${i.hint} ${i.group} ${i.words ?? ''}`.toLowerCase().includes(w))
    return ADD_GROUPS.flatMap((g) => ADD_ITEMS.filter((i) => i.group === g && hit(i)))
  }, [query])
  const blocked = (i: AddItem) => i.blocked?.(house) ?? null

  useEffect(() => {
    const away = (e: PointerEvent) => {
      const t = e.target as HTMLElement
      if (!ref.current?.contains(t) && !t.closest('.add-btn')) close()
    }
    window.addEventListener('pointerdown', away, true)
    return () => window.removeEventListener('pointerdown', away, true)
  }, [])
  useEffect(() => {
    ref.current?.querySelector('.add-item.is-focus')?.scrollIntoView({ block: 'nearest' })
  }, [index])

  const choose = (i: AddItem) => {
    if (blocked(i)) return
    close()
    runAddItem(i)
  }
  return (
    <div className="add-menu" ref={ref} role="dialog" aria-label="Add">
      <label className="add-menu__search">
        <Search size={14} />
        <input
          autoFocus
          value={query}
          placeholder="Search: heat pump, dormer, battery…"
          onChange={(e) => {
            setQuery(e.target.value)
            setIndex(0)
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.stopPropagation()
              close()
            } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault()
              setIndex((i) => Math.max(0, Math.min(found.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1))))
            } else if (e.key === 'Enter' && found[index]) {
              e.preventDefault()
              choose(found[index])
            }
          }}
        />
      </label>
      <div className="add-menu__list">
        {found.length === 0 && <p className="muted pad">Nothing found for “{query}”.</p>}
        {ADD_GROUPS.map((g) => {
          const items = found.filter((i) => i.group === g)
          if (!items.length) return null
          return (
            <section key={g}>
              <h3>{g}</h3>
              <div className="add-menu__grid">
                {items.map((i) => {
                  const why = blocked(i)
                  return (
                    <button
                      key={i.id}
                      className={`add-item ${query && found[index] === i ? 'is-focus' : ''}`}
                      aria-disabled={!!why}
                      onClick={() => choose(i)}
                    >
                      <span className="add-item__icon">{i.icon}</span>
                      <span className="add-item__text">
                        <strong>{i.label}</strong>
                        <span>{why ?? i.hint}</span>
                      </span>
                      {i.key && <kbd>{i.key}</kbd>}
                    </button>
                  )
                })}
              </div>
            </section>
          )
        })}
      </div>
    </div>
  )
}
