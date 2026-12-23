import { create } from 'zustand'
import type { House } from '../model/types'
import { uid } from '../model/geometry'
import { INDEX_KEY, describe, docKey, erase, read, readDoc, readIndex, rememberCurrent, savedIds, variantsKey, write, type HouseMeta } from './houseStorage'
import { HOUSE_VERSION, normalize, startId, useStore } from './useStore'

/** A house that was just deleted, kept until the browser is closed so that it can be put back. */
interface Deleted {
  meta: HouseMeta
  doc: string
  variants: string | null
}

interface LibraryState {
  /** the house being edited; it saves itself after every edit */
  currentId: string
  houses: HouseMeta[]
  /** `failed`: the last save did not fit in the browser's storage */
  status: 'saved' | 'saving' | 'failed'
  deleted: Deleted | null

  /** Save the open house now. False when it did not fit. */
  save: () => boolean
  /** Edit another saved house. */
  open: (id: string) => boolean
  /** Add a house and start editing it. False when the open house would be lost by leaving it. */
  add: (house: House) => boolean
  rename: (id: string, name: string) => void
  duplicate: (id: string) => boolean
  remove: (id: string) => void
  restore: () => void
  forgetDeleted: () => void
  /** Save a house to a file. */
  download: (id: string) => void
}

/** "Sample house", then "Sample house 2", "Sample house 3"… */
export function freeName(name: string, taken: string[]): string {
  const used = new Set(taken.map((n) => n.toLowerCase()))
  if (!used.has(name.toLowerCase())) return name
  const stem = name.replace(/ \d{1,3}$/, '')
  let n = 2
  while (used.has(`${stem} ${n}`.toLowerCase())) n++
  return `${stem} ${n}`
}

/** The index brought in line with the houses that are really there. */
function readHouses(): HouseMeta[] {
  const ids = new Set(savedIds())
  const known = readIndex().filter((m) => ids.has(m.id))
  for (const m of known) ids.delete(m.id)
  const found = [...ids].flatMap((id) => {
    const doc = readDoc(id)
    if (!doc) return []
    try {
      return [describe(id, normalize(doc), Date.now(), Date.now())]
    } catch {
      return []
    }
  })
  if (found.length) write(INDEX_KEY, JSON.stringify([...known, ...found]))
  return [...known, ...found]
}

/** The open house as it was last read from or written to storage. */
let stored: House = useStore.getState().house
/** The open house as it was last saved to a file: leaving it then loses nothing either. */
let exported: House | null = null
let timer: ReturnType<typeof setTimeout> | undefined

export const useLibrary = create<LibraryState>()((set, get) => {
  /** Change the index as it is now, also when another tab has changed it. */
  const index = (fn: (houses: HouseMeta[]) => HouseMeta[]) => {
    const houses = fn(readHouses())
    write(INDEX_KEY, JSON.stringify(houses))
    set({ houses })
  }
  const put = (meta: HouseMeta) => index((all) => [...all.filter((m) => m.id !== meta.id), meta])

  const switchTo = (id: string, house: House) => {
    clearTimeout(timer)
    stored = house
    exported = null
    rememberCurrent(id)
    set({ currentId: id, status: 'saved' })
    useStore.getState().openHouse(house)
  }
  /** False when the open house has changes that can't be saved. */
  const canLeave = () => {
    const house = useStore.getState().house
    return house === stored || house === exported || get().save()
  }

  const show = (id: string): boolean => {
    const doc = readDoc(id)
    if (!doc) return false
    switchTo(id, normalize(doc))
    return true
  }

  return {
    currentId: startId,
    houses: readHouses(),
    status: 'saved',
    deleted: null,

    save: () => {
      clearTimeout(timer)
      const { currentId: id, houses } = get()
      const house = useStore.getState().house
      const known = houses.find((m) => m.id === id)
      if (house === stored && known) return true
      if (!write(docKey(id), JSON.stringify(house))) {
        set({ status: 'failed' })
        return false
      }
      stored = house
      rememberCurrent(id)
      const now = Date.now()
      put(describe(id, house, known?.created ?? now, now))
      set({ status: 'saved' })
      return true
    },
    open: (id) => {
      if (id === get().currentId) return true
      return canLeave() && show(id)
    },
    add: (input) => {
      if (!canLeave()) return false
      const house = normalize(input)
      switchTo(uid('h'), { ...house, name: freeName(house.name, get().houses.map((m) => m.name)) })
      get().save()
      return true
    },
    rename: (id, name) => {
      if (id === get().currentId) {
        useStore.getState().rename(name)
        get().save()
        return
      }
      const doc = readDoc(id)
      if (doc && write(docKey(id), JSON.stringify({ ...doc, name }))) index((all) => all.map((m) => (m.id === id ? { ...m, name } : m)))
    },
    duplicate: (id) => {
      if (id === get().currentId && !get().save()) return false
      const doc = readDoc(id)
      const meta = get().houses.find((m) => m.id === id)
      if (!doc || !meta) return false
      const copy = uid('h')
      const name = freeName(`${meta.name.replace(/ copy( \d+)?$/, '')} copy`, get().houses.map((m) => m.name))
      if (!write(docKey(copy), JSON.stringify({ ...doc, name }))) return false
      const variants = read(variantsKey(id))
      if (variants && !write(variantsKey(copy), variants)) {
        erase(docKey(copy))
        return false
      }
      const now = Date.now()
      put({ ...meta, id: copy, name, created: now, updated: now })
      return true
    },
    remove: (id) => {
      const current = id === get().currentId
      if (current) get().save()
      const meta = get().houses.find((m) => m.id === id)
      const doc = read(docKey(id))
      if (!meta || doc === null) return
      // Something has to be open: the house edited last takes its place.
      if (current && !byDate(get().houses).some((m) => m.id !== id && show(m.id))) return
      const variants = read(variantsKey(id))
      erase(docKey(id))
      erase(variantsKey(id))
      index((all) => all.filter((m) => m.id !== id))
      set({ deleted: { meta, doc, variants } })
    },
    restore: () => {
      const d = get().deleted
      if (!d || !write(docKey(d.meta.id), d.doc)) return
      if (d.variants) write(variantsKey(d.meta.id), d.variants)
      put(d.meta)
      set({ deleted: null })
    },
    forgetDeleted: () => set({ deleted: null }),
    download: (id) => {
      const current = id === get().currentId
      const house = current ? useStore.getState().house : readDoc(id)
      if (!house) return
      const a = document.createElement('a')
      a.href = URL.createObjectURL(new Blob([JSON.stringify(house, null, 2)], { type: 'application/json' }))
      a.download = `${house.name.replace(/[^\w-]+/g, '_') || 'house'}.heatsim.json`
      a.click()
      URL.revokeObjectURL(a.href)
      if (current) exported = house
    },
  }
})

export const byDate = (houses: HouseMeta[]) => [...houses].sort((a, b) => b.updated - a.updated)

/** Read a HeatSim file; throws a message for the user when it isn't one. */
export function parseHouseFile(text: string): House {
  let h: House | null = null
  try {
    h = JSON.parse(text) as House
  } catch {
    /* reported below */
  }
  const v = h?.version ?? 1
  if (!h || typeof h !== 'object' || !Array.isArray(h.walls) || !Number.isInteger(v) || v < 1) throw new Error('this is not a HeatSim file')
  if (v > HOUSE_VERSION) throw new Error(`it was saved by a newer version of HeatSim (format ${v}; this app reads up to ${HOUSE_VERSION})`)
  return normalize(h)
}

// Save the open house shortly after every edit.
useStore.subscribe((s, prev) => {
  if (s.house === prev.house) return
  clearTimeout(timer)
  const status = useLibrary.getState().status
  if (s.house === stored) {
    if (status !== 'saved') useLibrary.setState({ status: 'saved' })
    return
  }
  if (status === 'saved') useLibrary.setState({ status: 'saving' })
  timer = setTimeout(() => useLibrary.getState().save(), 300)
})

if (savedIds().includes(startId)) rememberCurrent(startId)

if (typeof window !== 'undefined') {
  // Closing the page right after an edit must not lose it.
  window.addEventListener('pagehide', () => {
    if (useStore.getState().house !== stored) useLibrary.getState().save()
  })
  // Another tab saved something.
  window.addEventListener('storage', (e) => {
    if (e.key === INDEX_KEY || e.key === null) useLibrary.setState({ houses: readHouses() })
    // The same house is open in both: follow, so that this tab won't write its older version back.
    if (e.key === docKey(useLibrary.getState().currentId) && e.newValue && useStore.getState().house === stored) {
      const doc = readDoc(useLibrary.getState().currentId)
      if (!doc) return
      stored = normalize(doc)
      useStore.getState().openHouse(stored, true)
    }
  })
}
