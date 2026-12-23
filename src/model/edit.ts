import type { Device, House, ObjectKind, Selection, Vec2, Wall } from './types'
import { uid } from './geometry'
import { normRect, roofShapes } from './roof'
import { facePoint, faceCoords, roofGeometry, type RoofFace, type V3 } from './roofGeometry'

/**
 * Moving, copying, turning and mirroring several objects at once. Everything
 * here is a pure function from one house to the next.
 */

/** Object kinds that can be part of a multi-selection. */
export const GROUPABLE: ReadonlySet<ObjectKind> = new Set<ObjectKind>(['wall', 'radiator', 'heatSource', 'device', 'stairwell', 'obstacle'])

/** A move, quarter turn or mirror image in the plan. */
export type PlanTransform =
  | { kind: 'move'; dx: number; dy: number }
  /** a quarter turn, clockwise on screen */
  | { kind: 'rotate'; cx: number; cy: number }
  /** mirrored left to right (x) or front to back (y) */
  | { kind: 'mirror'; axis: 'x' | 'y'; cx: number; cy: number }

export function mapPoint(t: PlanTransform, p: Vec2): Vec2 {
  if (t.kind === 'move') return { x: p.x + t.dx, y: p.y + t.dy }
  if (t.kind === 'rotate') return { x: t.cx - (p.y - t.cy), y: t.cy + (p.x - t.cx) }
  return t.axis === 'x' ? { x: 2 * t.cx - p.x, y: p.y } : { x: p.x, y: 2 * t.cy - p.y }
}

function mapAngle(t: PlanTransform, angle: number): number {
  if (t.kind === 'move') return angle
  if (t.kind === 'rotate') return angle + Math.PI / 2
  return t.axis === 'x' ? Math.PI - angle : -angle
}

function mapRect<T extends { x0: number; y0: number; x1: number; y1: number }>(t: PlanTransform, r: T): T {
  const a = mapPoint(t, { x: r.x0, y: r.y0 })
  const b = mapPoint(t, { x: r.x1, y: r.y1 })
  return { ...r, ...normRect({ x0: a.x, y0: a.y, x1: b.x, y1: b.y }) }
}

const idsOf = (sels: Selection[], kind: ObjectKind) => new Set(sels.filter((s) => s.kind === kind).map((s) => s.id))

/** Bounding box of a group of objects, or null when there is nothing to measure. */
export function groupBounds(h: House, sels: Selection[]): { x0: number; y0: number; x1: number; y1: number } | null {
  const pts: Vec2[] = []
  const walls = idsOf(sels, 'wall')
  for (const w of h.walls) if (walls.has(w.id)) pts.push(w.a, w.b)
  const at = (kind: ObjectKind, items: { id: string; position: Vec2 }[]) => {
    const ids = idsOf(sels, kind)
    for (const o of items) if (ids.has(o.id)) pts.push(o.position)
  }
  at('radiator', h.radiators)
  at('heatSource', h.heatSources)
  at('device', h.devices)
  at('obstacle', h.obstacles)
  const stairs = idsOf(sels, 'stairwell')
  for (const s of h.stairwells) if (stairs.has(s.id)) pts.push({ x: s.x0, y: s.y0 }, { x: s.x1, y: s.y1 })
  if (!pts.length) return null
  return {
    x0: Math.min(...pts.map((p) => p.x)),
    y0: Math.min(...pts.map((p) => p.y)),
    x1: Math.max(...pts.map((p) => p.x)),
    y1: Math.max(...pts.map((p) => p.y)),
  }
}

/** Room names travel along when at least three walls around them do. */
function tagsInside(h: House, sels: Selection[]): Set<string> {
  const ids = idsOf(sels, 'wall')
  const walls = h.walls.filter((w) => ids.has(w.id))
  const out = new Set<string>()
  if (walls.length < 3) return out
  const xs = walls.flatMap((w) => [w.a.x, w.b.x])
  const ys = walls.flatMap((w) => [w.a.y, w.b.y])
  const levels = new Set(walls.map((w) => w.levelId))
  for (const t of h.roomTags)
    if (levels.has(t.levelId) && t.position.x > Math.min(...xs) && t.position.x < Math.max(...xs) && t.position.y > Math.min(...ys) && t.position.y < Math.max(...ys)) out.add(t.id)
  return out
}

/** Move, turn or mirror the selected objects. */
export function transformGroup(h: House, sels: Selection[], t: PlanTransform): House {
  const walls = idsOf(sels, 'wall')
  const radiators = idsOf(sels, 'radiator')
  const sources = idsOf(sels, 'heatSource')
  const devices = idsOf(sels, 'device')
  const stairs = idsOf(sels, 'stairwell')
  const obstacles = idsOf(sels, 'obstacle')
  const tags = tagsInside(h, sels)
  const at = <T extends { id: string; position: Vec2 }>(ids: Set<string>, items: T[]): T[] =>
    ids.size ? items.map((o) => (ids.has(o.id) ? { ...o, position: mapPoint(t, o.position) } : o)) : items
  return {
    ...h,
    walls: h.walls.map((w) => (walls.has(w.id) ? { ...w, a: mapPoint(t, w.a), b: mapPoint(t, w.b) } : w)),
    radiators: h.radiators.map((r) => (radiators.has(r.id) ? { ...r, position: mapPoint(t, r.position), angle: mapAngle(t, r.angle) } : r)),
    heatSources: at(sources, h.heatSources),
    devices: at(devices, h.devices),
    obstacles: h.obstacles.map((o) =>
      obstacles.has(o.id) ? { ...o, position: mapPoint(t, o.position), ...(t.kind === 'rotate' ? { width: o.depth, depth: o.width } : {}) } : o,
    ),
    stairwells: h.stairwells.map((s) => (stairs.has(s.id) ? mapRect(t, s) : s)),
    roomTags: at(tags, h.roomTags),
  }
}

/** Devices a house has only one of: hot water has a single tank in the model. */
const single = (d: Device) => d.kind === 'tank'

/** Copy the selected objects, with windows, doors and room names. The heat source stays unique. */
export function duplicateGroup(h: House, sels: Selection[], dx: number, dy: number): { house: House; sels: Selection[] } {
  const created: Selection[] = []
  const move = (p: Vec2) => ({ x: p.x + dx, y: p.y + dy })
  const copy = <T extends { id: string }>(kind: ObjectKind, items: T[], prefix: string, place: (o: T) => T, skip?: (o: T) => boolean): T[] => {
    const ids = idsOf(sels, kind)
    const extra = items.filter((o) => ids.has(o.id) && !skip?.(o)).map((o) => ({ ...place(o), id: uid(prefix) }))
    created.push(...extra.map((o) => ({ kind, id: o.id })))
    return extra.length ? [...items, ...extra] : items
  }
  const wallMap = new Map<string, string>()
  const wallIds = idsOf(sels, 'wall')
  const walls: Wall[] = h.walls
    .filter((w) => wallIds.has(w.id))
    .map((w) => {
      const id = uid('w')
      wallMap.set(w.id, id)
      created.push({ kind: 'wall', id })
      return { ...w, id, a: move(w.a), b: move(w.b) }
    })
  const tags = tagsInside(h, sels)
  const house: House = {
    ...h,
    walls: [...h.walls, ...walls],
    openings: [...h.openings, ...h.openings.filter((o) => wallMap.has(o.wallId)).map((o) => ({ ...o, id: uid('o'), wallId: wallMap.get(o.wallId)! }))],
    radiators: copy('radiator', h.radiators, 'r', (r) => ({ ...r, position: move(r.position) })),
    devices: copy('device', h.devices, 'd', (d) => ({ ...d, position: move(d.position) }), single),
    obstacles: copy('obstacle', h.obstacles, 'b', (o) => ({ ...o, position: move(o.position) })),
    stairwells: copy('stairwell', h.stairwells, 's', (s) => ({ ...s, x0: s.x0 + dx, x1: s.x1 + dx, y0: s.y0 + dy, y1: s.y1 + dy })),
    roomTags: [...h.roomTags, ...h.roomTags.filter((t) => tags.has(t.id)).map((t) => ({ ...t, id: uid('t'), position: move(t.position) }))],
  }
  return { house, sels: created }
}

/** Everything on a floor that can be selected together. */
export function floorSelection(h: House, levelId: string): Selection[] {
  const on = (kind: ObjectKind, items: { id: string; levelId: string }[]) => items.filter((o) => o.levelId === levelId).map((o) => ({ kind, id: o.id }))
  return [
    ...on('wall', h.walls),
    ...on('radiator', h.radiators),
    ...on('heatSource', h.heatSources),
    ...on('device', h.devices),
    ...on('stairwell', h.stairwells),
  ]
}

/** Turn or mirror the whole house, roofs and everything on them included. */
export function transformHouse(h: House, make: (cx: number, cy: number) => PlanTransform): House {
  const everything: Selection[] = [
    ...h.levels.flatMap((l) => floorSelection(h, l.id)),
    ...h.obstacles.map((o) => ({ kind: 'obstacle' as const, id: o.id })),
  ]
  const box = groupBounds(h, h.walls.map((w) => ({ kind: 'wall' as const, id: w.id })))
  if (!box) return h
  const t = make((box.x0 + box.x1) / 2, (box.y0 + box.y1) / 2)
  const quarter = t.kind === 'rotate'
  let next: House = {
    ...transformGroup(h, everything, t),
    roomTags: h.roomTags.map((x) => ({ ...x, position: mapPoint(t, x.position) })),
    roofs: h.roofs.map((r) => {
      const turned = mapRect(t, r)
      // A mirror image or a turn can swap which gable is which.
      const along = r.ridge === 'x' || (r.ridge === 'auto' && Math.abs(r.x1 - r.x0) >= Math.abs(r.y1 - r.y0))
      const swap = t.kind === 'mirror' ? (t.axis === 'x') === along : quarter && !along
      return {
        ...turned,
        ridge: quarter && r.ridge !== 'auto' ? (r.ridge === 'x' ? 'y' : 'x') : r.ridge,
        ...(r.halfHip && swap ? { halfHip: { a: r.halfHip.b, b: r.halfHip.a } } : {}),
        ends: r.ends && swap ? { ...r.ends, a: r.ends.b, b: r.ends.a } : r.ends,
      }
    }),
    levels: h.levels.map((l) => (l.underlay ? { ...l, underlay: { ...l.underlay, visible: false } } : l)),
  }
  // Panels, roof windows and dormers: find the face their middle ends up on.
  const before = new Map(roofShapes(h).map((s) => [s.id, roofGeometry(s).faces]))
  const after = new Map(roofShapes(next).map((s) => [s.id, roofGeometry(s).faces]))
  const relocate = <T extends { roofId: string; face: number; u: number; v: number }>(o: T, w: number, d: number): T => {
    const from = before.get(o.roofId)?.[o.face]
    const faces = after.get(o.roofId)
    if (!from || !faces?.length) return o
    const c = facePoint(from, o.u + w / 2, o.v + d / 2)
    const q = mapPoint(t, { x: c[0], y: c[2] })
    const target: V3 = [q.x, c[1], q.y]
    let best: { f: RoofFace; miss: number } | null = null
    for (const f of faces) {
      const [u, v] = faceCoords(f, target)
      const on = facePoint(f, u, v)
      const miss = Math.hypot(on[0] - target[0], on[1] - target[1], on[2] - target[2])
      if (!best || miss < best.miss) best = { f, miss }
    }
    const [u, v] = faceCoords(best!.f, target)
    return { ...o, face: best!.f.index, u: u - w / 2, v: v - d / 2 }
  }
  next = {
    ...next,
    pvArrays: h.pvArrays.map((a) => relocate(a, a.cols * (a.portrait ? 1.154 : 1.742), a.rows * (a.portrait ? 1.742 : 1.154))),
    roofWindows: h.roofWindows.map((w) => relocate(w, w.width, w.height)),
    dormers: h.dormers.map((d) => relocate(d, d.width, 0)),
  }
  return next
}

/** Remove objects and whatever hangs on them. */
export function removeObjects(h: House, sels: Selection[]): House {
  const gone = (kind: ObjectKind) => idsOf(sels, kind)
  const keep = <T extends { id: string }>(items: T[], ids: Set<string>) => (ids.size ? items.filter((o) => !ids.has(o.id)) : items)
  const walls = gone('wall')
  const roofs = gone('roof')
  const openings = gone('opening')
  return {
    ...h,
    walls: keep(h.walls, walls),
    openings: walls.size || openings.size ? h.openings.filter((o) => !openings.has(o.id) && !walls.has(o.wallId)) : h.openings,
    radiators: keep(h.radiators, gone('radiator')),
    heatSources: keep(h.heatSources, gone('heatSource')),
    devices: keep(h.devices, gone('device')),
    stairwells: keep(h.stairwells, gone('stairwell')),
    obstacles: keep(h.obstacles, gone('obstacle')),
    roofs: keep(h.roofs, roofs),
    pvArrays: keep(h.pvArrays, gone('pv')).filter((p) => !roofs.has(p.roofId)),
    roofWindows: keep(h.roofWindows, gone('roofWindow')).filter((p) => !roofs.has(p.roofId)),
    dormers: keep(h.dormers, gone('dormer')).filter((p) => !roofs.has(p.roofId)),
  }
}
