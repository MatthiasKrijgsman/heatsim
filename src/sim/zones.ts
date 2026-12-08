import type { Boundary, House, Opening, UnderfloorSettings, Vec2 } from '../model/types'
import { distToSegmentSq, leftNormal, openingSpan, pointOnWall, wallLength } from '../model/geometry'
import { roofShapes } from '../model/roof'
import { roofGeometry } from '../model/roofGeometry'

/**
 * Room detection. Each level's walls are rasterised onto a fine grid (shared
 * by all levels so floors line up cell for cell). Everything reachable from
 * the grid border is "outside"; every other enclosed region is a room.
 *
 * From the grids we derive the areas that feed the thermal network:
 * - wall faces (sampled on both sides) → exterior walls / room-to-room walls
 * - windows and doors → replace part of those wall areas
 * - stacked cells → ceilings/floors between rooms, roofs, ground floors
 */

export const OUTSIDE = 0
export const WALL = -1
export const VOID = -2

export interface GridDims {
  x0: number
  y0: number
  cell: number
  nx: number
  ny: number
}

export type ContactKind = 'wall' | 'window' | 'door'

export interface Contact {
  /** wall or opening id */
  id: string
  kind: ContactKind
  area: number
  uValue: number
  /** what's on the other side: outside air, a heated neighbour or an unheated space */
  boundary: Boundary
  /** the wall this surface belongs to */
  wallId: string
  /** windows: solar energy transmittance and plan-space direction the glass faces (towards outside) */
  gValue?: number
  outward?: Vec2
}

export interface RoomNeighbor {
  /** index into rooms[] */
  room: number
  area: number
  /** W/K */
  ua: number
  vertical: boolean
}

export interface Room {
  index: number
  levelId: string
  levelIndex: number
  /** stable-ish key: tag id when tagged, otherwise derived from position */
  key: string
  name: string
  tagId?: string
  setpoint: number
  area: number
  height: number
  volume: number
  label: Vec2
  /** surfaces to outside air through the walls */
  exterior: Contact[]
  /** m² of ceiling with no room above (roof) */
  roofArea: number
  /** m² of floor on the ground */
  groundArea: number
  /** m² of floor above outside air (overhangs on upper levels) */
  exposedFloorArea: number
  /** roof surface per m² of roofArea (sloped roofs over a heated attic are larger than the plan) */
  roofFactor: number
  /** gable/shed end walls under a heated sloped roof that close this room, each with its own boundary */
  gables: { area: number; uValue: number; boundary: Boundary }[]
  /** rooms on the top floor (their ceiling is the building's roof or the dwelling above) */
  isTop: boolean
  /** underfloor heating, when enabled for this room */
  ufh?: UnderfloorSettings
  neighbors: RoomNeighbor[]
  radiatorIds: string[]
}

export interface ZoneModel {
  grid: GridDims | null
  /** per level: WALL, VOID, OUTSIDE or global room index + 1 */
  levels: Record<string, Int32Array>
  rooms: Room[]
}

const MAX_CELLS = 400_000

function cellOf(grid: GridDims, p: Vec2): number {
  const i = Math.floor((p.x - grid.x0) / grid.cell)
  const j = Math.floor((p.y - grid.y0) / grid.cell)
  if (i < 0 || j < 0 || i >= grid.nx || j >= grid.ny) return -1
  return j * grid.nx + i
}

/** Area-weighted U-value of the walls on a level that actually face outside (what a gable "matches"). */
export function exteriorWallU(rooms: Room[], levelId: string, fallback: number): number {
  let ua = 0
  let a = 0
  for (const r of rooms) {
    if (r.levelId !== levelId) continue
    for (const c of r.exterior) {
      if (c.kind !== 'wall' || c.boundary !== 'outside') continue
      ua += c.area * c.uValue
      a += c.area
    }
  }
  return a > 0 ? ua / a : fallback
}

export function zoneAt(model: ZoneModel, levelId: string, p: Vec2): number {
  const zone = model.levels[levelId]
  if (!model.grid || !zone) return OUTSIDE
  const k = cellOf(model.grid, p)
  return k < 0 ? OUTSIDE : zone[k]
}

/** Room index (0-based) at a plan point on a level, or -1. */
export function roomIndexAt(model: ZoneModel, levelId: string, p: Vec2): number {
  const z = zoneAt(model, levelId, p)
  return z >= 1 ? z - 1 : -1
}

export function detectZones(house: House): ZoneModel {
  const { walls, levels } = house
  if (walls.length === 0) return { grid: null, levels: {}, rooms: [] }

  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity, maxT = 0
  for (const w of walls) {
    minX = Math.min(minX, w.a.x, w.b.x)
    minY = Math.min(minY, w.a.y, w.b.y)
    maxX = Math.max(maxX, w.a.x, w.b.x)
    maxY = Math.max(maxY, w.a.y, w.b.y)
    maxT = Math.max(maxT, w.thickness)
  }
  const margin = maxT + 0.5
  minX -= margin; minY -= margin; maxX += margin; maxY += margin

  let cell = 0.1
  while (((maxX - minX) / cell) * ((maxY - minY) / cell) * Math.max(1, levels.length) > MAX_CELLS * 2) cell *= 1.25
  const nx = Math.ceil((maxX - minX) / cell)
  const ny = Math.ceil((maxY - minY) / cell)
  const grid: GridDims = { x0: minX, y0: minY, cell, nx, ny }
  const N = nx * ny
  const stack = new Int32Array(N)
  const minCells = Math.ceil(0.4 / (cell * cell))

  const s = house.simulation
  const rooms: Room[] = []
  const levelZones: Record<string, Int32Array> = {}

  levels.forEach((level, levelIdx) => {
    const zone = new Int32Array(N).fill(VOID)
    levelZones[level.id] = zone

    for (const w of walls) {
      if (w.levelId !== level.id) continue
      // Half-width padded to a cell so diagonal walls stay watertight.
      const r = Math.max(w.thickness / 2, cell * 0.75)
      const r2 = r * r
      const i0 = Math.max(0, Math.floor((Math.min(w.a.x, w.b.x) - r - minX) / cell))
      const i1 = Math.min(nx - 1, Math.ceil((Math.max(w.a.x, w.b.x) + r - minX) / cell))
      const j0 = Math.max(0, Math.floor((Math.min(w.a.y, w.b.y) - r - minY) / cell))
      const j1 = Math.min(ny - 1, Math.ceil((Math.max(w.a.y, w.b.y) + r - minY) / cell))
      for (let j = j0; j <= j1; j++) {
        const py = minY + (j + 0.5) * cell
        for (let i = i0; i <= i1; i++) {
          const px = minX + (i + 0.5) * cell
          if (distToSegmentSq(px, py, w.a.x, w.a.y, w.b.x, w.b.y) <= r2) zone[j * nx + i] = WALL
        }
      }
    }

    const fill = (seed: number, value: number): number => {
      let sp = 0
      let count = 0
      stack[sp++] = seed
      zone[seed] = value
      while (sp > 0) {
        const k = stack[--sp]
        count++
        const i = k % nx
        const j = (k - i) / nx
        if (i > 0 && zone[k - 1] === VOID) { zone[k - 1] = value; stack[sp++] = k - 1 }
        if (i < nx - 1 && zone[k + 1] === VOID) { zone[k + 1] = value; stack[sp++] = k + 1 }
        if (j > 0 && zone[k - nx] === VOID) { zone[k - nx] = value; stack[sp++] = k - nx }
        if (j < ny - 1 && zone[k + nx] === VOID) { zone[k + nx] = value; stack[sp++] = k + nx }
      }
      return count
    }

    for (let i = 0; i < nx; i++) {
      if (zone[i] === VOID) fill(i, OUTSIDE)
      const k = (ny - 1) * nx + i
      if (zone[k] === VOID) fill(k, OUTSIDE)
    }
    for (let j = 0; j < ny; j++) {
      if (zone[j * nx] === VOID) fill(j * nx, OUTSIDE)
      if (zone[j * nx + nx - 1] === VOID) fill(j * nx + nx - 1, OUTSIDE)
    }

    const TMP = -1000
    for (let k = 0; k < N; k++) {
      if (zone[k] !== VOID) continue
      const count = fill(k, TMP)
      if (count < minCells) {
        for (let q = 0; q < N; q++) if (zone[q] === TMP) zone[q] = WALL
        continue
      }
      const id = rooms.length + 1
      let sx = 0, sy = 0
      for (let q = 0; q < N; q++) {
        if (zone[q] === TMP) {
          zone[q] = id
          const i = q % nx
          sx += i
          sy += (q - i) / nx
        }
      }
      // Label point: the room cell closest to the centroid (stays inside L-shapes).
      const cx = sx / count
      const cy = sy / count
      let best = -1
      let bestD = Infinity
      for (let q = 0; q < N; q++) {
        if (zone[q] !== id) continue
        const i = q % nx
        const d = (i - cx) ** 2 + ((q - i) / nx - cy) ** 2
        if (d < bestD) { bestD = d; best = q }
      }
      const bi = best % nx
      const bj = (best - bi) / nx
      const label = { x: minX + (bi + 0.5) * cell, y: minY + (bj + 0.5) * cell }
      const area = count * cell * cell
      rooms.push({
        index: id - 1,
        levelId: level.id,
        levelIndex: levelIdx,
        key: `room_${levelIdx}_${Math.round(label.x * 2)}_${Math.round(label.y * 2)}`,
        name: '',
        setpoint: s.setpoint,
        area,
        height: level.height,
        volume: area * level.height,
        label,
        exterior: [],
        roofArea: 0,
        groundArea: 0,
        exposedFloorArea: 0,
        roofFactor: 1,
        gables: [],
        isTop: levelIdx === levels.length - 1,
        neighbors: [],
        radiatorIds: [],
      })
    }
  })

  const model: ZoneModel = { grid, levels: levelZones, rooms }

  // Room tags give names and overrides; first tag inside a room wins.
  for (const tag of house.roomTags) {
    const z = zoneAt(model, tag.levelId, tag.position)
    if (z < 1) continue
    const room = rooms[z - 1]
    if (room.tagId) continue
    room.tagId = tag.id
    room.key = tag.id
    room.name = tag.name
    if (tag.setpoint !== undefined) room.setpoint = tag.setpoint
    if (tag.ufh?.enabled) room.ufh = tag.ufh
  }
  let unnamed = 0
  for (const room of rooms) if (!room.tagId) room.name = `Room ${++unnamed}`

  // Horizontal contacts: probe both faces along each wall.
  const ext = new Map<string, Contact & { room: number }>()
  const links = new Map<string, RoomNeighbor & { other: number }>()
  const link = (a: number, b: number, area: number, ua: number, vertical: boolean) => {
    const ra = Math.min(a, b)
    const rb = Math.max(a, b)
    const key = `${ra}|${rb}|${vertical ? 'v' : 'h'}`
    const c = links.get(key) ?? { room: ra, other: rb, area: 0, ua: 0, vertical }
    c.area += area
    c.ua += ua
    links.set(key, c)
  }
  const openingsByWall = new Map<string, Opening[]>()
  for (const o of house.openings) {
    const list = openingsByWall.get(o.wallId) ?? []
    list.push(o)
    openingsByWall.set(o.wallId, list)
  }
  const heights = new Map(levels.map((l) => [l.id, l.height]))

  for (const w of walls) {
    const L = wallLength(w)
    const h = heights.get(w.levelId)
    if (L < 1e-6 || h === undefined) continue
    const n = leftNormal(w.a, w.b)
    const probe = Math.max(w.thickness / 2, cell * 0.75) + cell * 1.5
    const sides = (p: Vec2): [number, number] => [
      zoneAt(model, w.levelId, { x: p.x + n.x * probe, y: p.y + n.y * probe }),
      zoneAt(model, w.levelId, { x: p.x - n.x * probe, y: p.y - n.y * probe }),
    ]
    const samples = Math.max(2, Math.ceil(L / (cell * 0.5)))
    const dl = L / samples
    for (let k = 0; k < samples; k++) {
      const [za, zb] = sides(pointOnWall(w, ((k + 0.5) / samples) * L))
      if (za < 0 || zb < 0 || za === zb) continue
      const area = dl * h
      if (za === OUTSIDE || zb === OUTSIDE) {
        const room = (za === OUTSIDE ? zb : za) - 1
        const key = `${room}|${w.id}`
        const c = ext.get(key) ?? { room, id: w.id, wallId: w.id, kind: 'wall' as const, area: 0, uValue: w.uValue, boundary: w.exposure }
        c.area += area
        ext.set(key, c)
      } else link(za - 1, zb - 1, area, area * w.uValue, false)
    }

    // Openings replace part of the wall they sit in.
    for (const o of openingsByWall.get(w.id) ?? []) {
      const span = openingSpan(w, o)
      const [za, zb] = sides(pointOnWall(w, span.center))
      if (za < 0 || zb < 0 || za === zb) continue
      const oh = Math.max(0, Math.min(o.height, h - o.sill))
      const area = (span.end - span.start) * oh
      if (area <= 0) continue
      if (za === OUTSIDE || zb === OUTSIDE) {
        const room = (za === OUTSIDE ? zb : za) - 1
        const wallContact = ext.get(`${room}|${w.id}`)
        if (wallContact) wallContact.area = Math.max(0, wallContact.area - area)
        const outward = za === OUTSIDE ? n : { x: -n.x, y: -n.y }
        ext.set(`${room}|${o.id}`, {
          room,
          id: o.id,
          wallId: w.id,
          kind: o.kind,
          area,
          uValue: o.uValue,
          gValue: o.gValue,
          outward,
          boundary: w.exposure,
        })
      } else link(za - 1, zb - 1, 0, area * (o.uValue - w.uValue), false)
    }
  }
  for (const { room, ...c } of ext.values()) rooms[room].exterior.push(c)

  // Vertical contacts between stacked levels; roof-exposed cells are matched to the roof section above them.
  const cellArea = cell * cell
  const shapes = roofShapes(house)
  /** per section index: room index → covered roof area, m² */
  const covered = shapes.map(() => new Map<number, number>())
  /** per section index: room index → weight of cells near each end wall (to give gables to the rooms at that end) */
  const nearEnd = shapes.map(() => ({ a: new Map<number, number>(), b: new Map<number, number>(), high: new Map<number, number>() }))
  const bump = (m: Map<number, number>, k: number, v: number) => m.set(k, (m.get(k) ?? 0) + v)
  levels.forEach((level, li) => {
    const levelShapes = shapes.map((sh, si) => ({ sh, si })).filter((x) => x.sh.levelId === level.id)
    const zone = levelZones[level.id]
    const below = li > 0 ? levelZones[levels[li - 1].id] : null
    const above = li < levels.length - 1 ? levelZones[levels[li + 1].id] : null
    for (let k = 0; k < N; k++) {
      const z = zone[k]
      if (z < 1) continue
      const room = rooms[z - 1]
      if (!below) room.groundArea += cellArea
      else if (below[k] === OUTSIDE || below[k] === VOID) room.exposedFloorArea += cellArea
      else if (below[k] >= 1) link(z - 1, below[k] - 1, cellArea, cellArea * house.building.interFloorU, true)
      if (!above || above[k] === OUTSIDE || above[k] === VOID) {
        room.roofArea += cellArea
        if (levelShapes.length) {
          const i = k % nx
          const px = minX + (i + 0.5) * cell
          const py = minY + ((k - i) / nx + 0.5) * cell
          const hit = levelShapes.find(({ sh }) => px >= sh.x0 && px <= sh.x1 && py >= sh.y0 && py <= sh.y1)
          if (hit) {
            covered[hit.si].set(z - 1, (covered[hit.si].get(z - 1) ?? 0) + cellArea)
            // Cells within 1.5 m of an end wall belong to that end.
            const sh = hit.sh
            const u = sh.ridgeAlongX ? px : py
            const v = sh.ridgeAlongX ? py : px
            const [u0, u1, v1] = sh.ridgeAlongX ? [sh.x0, sh.x1, sh.y1] : [sh.y0, sh.y1, sh.x1]
            const strip = Math.min(1.5, (u1 - u0) / 2)
            if (u - u0 < strip) bump(nearEnd[hit.si].a, z - 1, cellArea)
            if (u1 - u < strip) bump(nearEnd[hit.si].b, z - 1, cellArea)
            if (v1 - v < Math.min(1.5, sh.span / 2)) bump(nearEnd[hit.si].high, z - 1, cellArea)
          }
        }
      }
    }
  })

  for (const c of links.values()) {
    if (c.ua === 0 && c.area === 0) continue
    rooms[c.room].neighbors.push({ room: c.other, area: c.area, ua: c.ua, vertical: c.vertical })
    rooms[c.other].neighbors.push({ room: c.room, area: c.area, ua: c.ua, vertical: c.vertical })
  }

  for (const r of house.radiators) {
    const z = zoneAt(model, r.levelId, r.position)
    if (z >= 1) rooms[z - 1].radiatorIds.push(r.id)
  }

  // Rooms that go up into a heated sloped roof section: more volume, more roof surface, gable walls.
  // Roof area not under any section stays a flat roof (factor 1).
  const sloped = new Map<number, number>() // room → Σ area × slope factor over covered cells
  shapes.forEach((sh, si) => {
    if (sh.type === 'flat' || sh.insulation !== 'slope') return
    const byRoom = covered[si]
    const total = [...byRoom.values()].reduce((a, v) => a + v, 0)
    if (!total) return
    const avgU = exteriorWallU(rooms, sh.levelId, house.building.newWallU)
    for (const [ri, area] of byRoom) {
      rooms[ri].volume += area * sh.avgExtraHeight
      sloped.set(ri, (sloped.get(ri) ?? 0) + area * (sh.slopeFactor - 1))
    }
    // Each end wall goes to the rooms along that end, with its own boundary and U-value.
    const section = house.roofs.find((x) => x.id === sh.id)
    for (const end of roofGeometry(sh).ends) {
      const cfg = section?.ends?.[end.key]
      const weights = nearEnd[si][end.key].size ? nearEnd[si][end.key] : byRoom
      const wTotal = [...weights.values()].reduce((a, v) => a + v, 0)
      if (!wTotal) continue
      for (const [ri, w] of weights) {
        rooms[ri].gables.push({ area: (end.area * w) / wTotal, uValue: cfg?.uValue ?? avgU, boundary: cfg?.exposure ?? 'outside' })
      }
    }
  })
  for (const [ri, extra] of sloped) {
    const r = rooms[ri]
    if (r.roofArea > 0) r.roofFactor = 1 + extra / r.roofArea
  }

  return model
}
