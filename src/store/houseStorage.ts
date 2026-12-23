import type { House, Vec2 } from '../model/types'
import { uid } from '../model/geometry'
import { taveernelaan7 } from '../model/taveernelaan'
import { detectZones } from '../sim/zones'

/**
 * Where the saved houses live in localStorage. Every house has a document of its own; the index holds what
 * the house browser shows, so listing houses doesn't parse them all. The documents are the truth: an index
 * that is lost or behind is rebuilt from them (useLibrary).
 */
const DOC = 'heatsim.houses.'
const VARIANTS = 'heatsim.variants.of.'
export const INDEX_KEY = 'heatsim.houses-index.v1'
const CURRENT_KEY = 'heatsim.current'
/** One house and one list of variants, before there could be several houses. */
const OLD_HOUSE = 'heatsim.house.v1'
const OLD_VARIANTS = 'heatsim.variants.v1'
/** Set once the house that comes with the app was added, so that it stays away after it is deleted. */
const DEFAULT_ADDED = 'heatsim.default-house'
export const DEFAULT_HOUSE = 'taveernelaan-7'

export const docKey = (id: string) => DOC + id
export const variantsKey = (id: string) => VARIANTS + id

/** The lowest floor above ground as a line drawing, in centimetres: [x1, y1, x2, y2, thickness]. */
export interface PlanSketch {
  walls: number[][]
  glass: number[][]
}

/** What the house browser shows of a house. */
export interface HouseMeta {
  id: string
  name: string
  created: number
  /** last edit, ms since 1970 */
  updated: number
  floors: number
  /** m² of all rooms */
  area: number
  plan: PlanSketch
}

/* Storage can be missing, blocked or full. Reading then finds nothing; writing says whether it worked. */

export function read(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

export function write(key: string, value: string): boolean {
  try {
    localStorage.setItem(key, value)
    return true
  } catch {
    return false
  }
}

export function erase(key: string) {
  try {
    localStorage.removeItem(key)
  } catch {
    /* nothing to erase */
  }
}

function keys(): string[] {
  try {
    return Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)!)
  } catch {
    return []
  }
}

/** Ids of all saved houses. */
export const savedIds = () => keys().filter((k) => k.startsWith(DOC)).map((k) => k.slice(DOC.length))

/** A saved house as it was written (not brought up to date yet), or null when it is gone or damaged. */
export function readDoc(id: string): House | null {
  try {
    const h = JSON.parse(read(docKey(id)) ?? 'null') as House | null
    return h && Array.isArray(h.walls) ? h : null
  } catch {
    return null
  }
}

export function readIndex(): HouseMeta[] {
  try {
    const list = JSON.parse(read(INDEX_KEY) ?? '[]') as HouseMeta[]
    return Array.isArray(list) ? list.filter((m) => m && typeof m.id === 'string' && typeof m.name === 'string' && Array.isArray(m.plan?.walls) && Array.isArray(m.plan.glass)) : []
  } catch {
    return []
  }
}

/** Remember which house is open. Every browser tab has its own; a new tab starts with the last one used. */
export function rememberCurrent(id: string) {
  write(CURRENT_KEY, id)
  try {
    sessionStorage.setItem(CURRENT_KEY, id)
  } catch {
    /* only a convenience */
  }
}

/** Move a value to another key, also when there is no room for it twice. */
function move(from: string, to: string): boolean {
  const value = read(from)
  if (value === null) return false
  if (!write(to, value)) {
    erase(from)
    if (!write(to, value)) {
      write(from, value)
      return false
    }
  }
  erase(from)
  return true
}

export const hasSavedHouse = () => savedIds().length > 0 || read(OLD_HOUSE) !== null

/** Put the house that comes with the app among the saved ones, once per browser. */
export function addDefaultHouse() {
  if (read(DEFAULT_ADDED) !== null) return
  // Tried again next time when there is no room now.
  if (read(docKey(DEFAULT_HOUSE)) !== null || write(docKey(DEFAULT_HOUSE), JSON.stringify(taveernelaan7()))) write(DEFAULT_ADDED, '1')
}

/** The house to start with: the one this tab had open, else the last one used or edited. Null when nothing is saved. */
export function readStartHouse(): { id: string; house: House } | null {
  let migrated: string | null = null
  if (read(OLD_HOUSE) !== null) {
    const id = uid('h')
    if (move(OLD_HOUSE, docKey(id))) {
      migrated = id
      move(OLD_VARIANTS, variantsKey(id))
    }
  }
  let mine: string | null = null
  try {
    mine = sessionStorage.getItem(CURRENT_KEY)
  } catch {
    /* fall back to the last one used */
  }
  const recent = readIndex().sort((a, b) => b.updated - a.updated).map((m) => m.id)
  for (const id of [mine, read(CURRENT_KEY), migrated, ...recent, ...savedIds()]) {
    const house = id && readDoc(id)
    if (id && house) return { id, house }
  }
  return null
}

const cm = (v: number) => Math.round(v * 100)

function sketch(h: House): PlanSketch {
  const level = h.levels.find((l) => !l.basement && h.walls.some((w) => w.levelId === l.id)) ?? h.levels[0]
  const mine = new Map(h.walls.filter((w) => w.levelId === level.id && !w.open).map((w) => [w.id, w]))
  const line = (a: Vec2, b: Vec2, t: number) => [cm(a.x), cm(a.y), cm(b.x), cm(b.y), cm(t)]
  const glass = h.openings.flatMap((o) => {
    const w = mine.get(o.wallId)
    if (!w || (o.kind !== 'window' && !o.gValue)) return []
    const len = Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y) || 1
    const at = (d: number): Vec2 => ({ x: w.a.x + ((w.b.x - w.a.x) * d) / len, y: w.a.y + ((w.b.y - w.a.y) * d) / len })
    return [line(at(o.offset - o.width / 2), at(o.offset + o.width / 2), w.thickness)]
  })
  return { walls: [...mine.values()].map((w) => line(w.a, w.b, w.thickness)), glass }
}

export function describe(id: string, h: House, created: number, updated: number): HouseMeta {
  const area = detectZones(h).rooms.reduce((sum, r) => sum + r.area, 0)
  return { id, name: h.name, created, updated, floors: h.levels.length, area: Math.round(area), plan: sketch(h) }
}

/** Browsers give a site about 5 million characters. */
const QUOTA = 5 * 1024 * 1024

/** Share of the browser's storage in use, 0–1. */
export const storageUsed = () => Math.min(1, keys().reduce((sum, k) => sum + k.length + (read(k)?.length ?? 0), 0) / QUOTA)
