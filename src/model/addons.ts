import type { House, Opening, RoomTag, Vec2, Wall } from './types'
import { makeOpening, makeWall } from './defaults'
import { dist, uid } from './geometry'
import { normRect } from './roof'

export type AddonKind = 'garage' | 'conservatory'

export const ADDONS: Record<AddonKind, { label: string; hint: string }> = {
  garage: { label: 'Garage', hint: 'Unheated, single-brick walls and a garage door' },
  conservatory: { label: 'Conservatory', hint: 'Glass walls and roof against the house' },
}

/** Parts of the segment a–b that no wall of the floor already covers. */
export function uncovered(a: Vec2, b: Vec2, walls: Wall[]): [Vec2, Vec2][] {
  const L = dist(a, b)
  if (L < 0.01) return []
  const ux = (b.x - a.x) / L
  const uy = (b.y - a.y) / L
  const taken: [number, number][] = []
  for (const w of walls) {
    const s = [w.a, w.b].map((p) => ({ t: (p.x - a.x) * ux + (p.y - a.y) * uy, d: Math.abs((p.x - a.x) * uy - (p.y - a.y) * ux) }))
    if (s[0].d > 0.16 || s[1].d > 0.16) continue
    const from = Math.max(0, Math.min(s[0].t, s[1].t))
    const to = Math.min(L, Math.max(s[0].t, s[1].t))
    if (to - from > 0.02) taken.push([from, to])
  }
  taken.sort((p, q) => p[0] - q[0])
  const at = (t: number): Vec2 => ({ x: a.x + ux * t, y: a.y + uy * t })
  const out: [Vec2, Vec2][] = []
  let pos = 0
  for (const [from, to] of taken) {
    if (from - pos > 0.05) out.push([at(pos), at(from)])
    pos = Math.max(pos, to)
  }
  if (L - pos > 0.05) out.push([at(pos), at(L)])
  return out
}

/** Pull a rectangle that was drawn partly over the house back to the wall it crosses. */
function outsideHouse(r: { x0: number; y0: number; x1: number; y1: number }, walls: Wall[]) {
  const out = { ...r }
  for (const w of walls) {
    const upright = Math.abs(w.a.x - w.b.x) < 0.05
    if (!upright && Math.abs(w.a.y - w.b.y) > 0.05) continue
    const [lo, hi, from, to] = upright ? (['x0', 'x1', 'y0', 'y1'] as const) : (['y0', 'y1', 'x0', 'x1'] as const)
    const at = upright ? w.a.x : w.a.y
    const ends = upright ? [w.a.y, w.b.y] : [w.a.x, w.b.x]
    const shared = Math.min(out[to], Math.max(...ends)) - Math.max(out[from], Math.min(...ends))
    if (at <= out[lo] + 0.05 || at >= out[hi] - 0.05 || shared < (out[to] - out[from]) * 0.5) continue
    // Most of an extension is drawn outside, so the larger part is the one that was meant.
    if (at - out[lo] > out[hi] - at) out[hi] = at
    else out[lo] = at
  }
  return out
}

/** Build a garage or conservatory against the house: walls only where there are none yet, and a room of the right type. */
export function addAddon(h: House, levelId: string, a: Vec2, b: Vec2, kind: AddonKind): House {
  const r = outsideHouse(normRect({ x0: a.x, y0: a.y, x1: b.x, y1: b.y }), h.walls.filter((w) => w.levelId === levelId && !w.open))
  const level = h.levels.find((l) => l.id === levelId)
  if (!level || r.x1 - r.x0 < 1 || r.y1 - r.y0 < 1) return h
  const c = [{ x: r.x0, y: r.y0 }, { x: r.x1, y: r.y0 }, { x: r.x1, y: r.y1 }, { x: r.x0, y: r.y1 }]
  const here = h.walls.filter((w) => w.levelId === levelId && !w.open)
  const glass = kind === 'conservatory'
  const walls = c.flatMap((p, i) =>
    uncovered(p, c[(i + 1) % 4], here).map(([p0, p1]) => makeWall(levelId, p0, p1, h.building, glass ? { thickness: 0.1, uValue: 1.6 } : { thickness: 0.15, uValue: 2.4 })),
  )
  const openings: Opening[] = []
  if (glass) {
    // One wide pane per wall, leaving the frame around it.
    for (const w of walls) {
      const L = dist(w.a, w.b)
      if (L > 0.8) openings.push(makeOpening('window', w.id, L / 2, { width: L - 0.4, height: Math.min(2.1, level.height - 0.3), sill: 0.15 }))
    }
  } else {
    // The garage door goes in the free wall that is closest to a door's size without being too short.
    const door = walls.filter((w) => dist(w.a, w.b) >= 2.8).sort((p, q) => dist(p.a, p.b) - dist(q.a, q.b))[0]
    if (door) openings.push(makeOpening('door', door.id, dist(door.a, door.b) / 2, { width: 2.4, height: 2.1, uValue: 3 }))
  }
  const tag: RoomTag = {
    id: uid('t'),
    levelId,
    position: { x: (r.x0 + r.x1) / 2, y: (r.y0 + r.y1) / 2 },
    name: ADDONS[kind].label,
    type: kind,
    ...(glass ? { glassRoof: true } : {}),
  }
  return { ...h, walls: [...h.walls, ...walls], openings: [...h.openings, ...openings], roomTags: [...h.roomTags, tag] }
}
