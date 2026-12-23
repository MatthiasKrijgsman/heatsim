import type { Boundary, House, Opening, RoomType, RoomVentilation, UnderfloorSettings, Vec2 } from '../model/types'
import { OPEN_DIVISION_U, ROOM_TYPES } from '../model/defaults'
import { basementDepth, distToSegmentSq, leftNormal, openingSpan, pointOnWall, wallLength } from '../model/geometry'
import { roofLookup, roofShapes } from '../model/roof'
import { floorBelowU } from './ground'
import { dormerGeometry, faceOutward, facePoint, roofGeometry } from '../model/roofGeometry'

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
  /** walls: metres of wall along the floor (a half-sunken wall counts it on its part in the soil) */
  length?: number
  /** windows and doors: share below garden level, looking into a light well */
  sunk?: number
  /** glass: solar energy transmittance and plan-space direction the glass faces (towards outside) */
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
  /** W/K of warm air rising through a stairwell or open ceiling between the two (`below`: the other room is the lower one) */
  stack?: number
  below?: boolean
}

/** Glass above the walls: roof windows, dormer fronts and glass roofs. */
export interface RoofGlass {
  id: string
  area: number
  uValue: number
  gValue: number
  /** from horizontal, radians */
  tilt: number
  outward: Vec2
  /** world position of its centre: plan x, plan y, height */
  at: [number, number, number]
  shading: number
  autoScreen: boolean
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
  /** walls with this room on one side */
  wallIds: string[]
  radiatorIds: string[]
  deviceIds: string[]
  type?: RoomType
  /** false: left to float, not judged on comfort */
  heated: boolean
  /** multiplies the house's internal gains */
  gainFactor: number
  comfortHours?: boolean[]
  vent?: RoomVentilation
  glassRoof: boolean
  roofGlass: RoofGlass[]
  /** roof surface replaced by windows and dormers, m² */
  roofCut: number
  /** share of the house's draughts that gets in: none through walls in the ground */
  leak: number
  /** walls and roof of dormers, W/K */
  dormerUA: number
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
      // Slivers can sit so close together that they would share a key.
      let key = `room_${levelIdx}_${Math.round(label.x * 2)}_${Math.round(label.y * 2)}`
      while (rooms.some((r) => r.key === key)) key += '_'
      rooms.push({
        index: id - 1,
        levelId: level.id,
        levelIndex: levelIdx,
        key,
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
        wallIds: [],
        radiatorIds: [],
        deviceIds: [],
        heated: true,
        gainFactor: 1,
        glassRoof: false,
        roofGlass: [],
        roofCut: 0,
        leak: 1,
        dormerUA: 0,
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
    const type = tag.type && ROOM_TYPES[tag.type]
    if (tag.setpoint !== undefined) room.setpoint = tag.setpoint
    else if (type?.setpoint !== undefined) room.setpoint = type.setpoint
    room.type = tag.type
    room.heated = tag.heated ?? type?.heated ?? true
    room.gainFactor = type?.gains ?? 1
    room.comfortHours = tag.comfortHours
    room.vent = tag.vent
    room.glassRoof = !!tag.glassRoof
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
  // A wall against soil is covered up to garden level; what sticks out above it faces outside air.
  const levelIndex = new Map(levels.map((l, i) => [l.id, i]))
  const shapes = roofShapes(house)
  const roofAt = roofLookup(house, shapes)
  const soilHeights = new Map(levels.map((l) => [l.id, l.basement ? basementDepth(l) : l.height]))

  for (const w of walls) {
    const L = wallLength(w)
    const h = heights.get(w.levelId)
    if (L < 1e-6 || h === undefined) continue
    const soilH = w.exposure === 'ground' ? soilHeights.get(w.levelId)! : 0
    const n = leftNormal(w.a, w.b)
    const probe = Math.max(w.thickness / 2, cell * 0.75) + cell * 1.5
    const sides = (p: Vec2): [number, number] => [
      zoneAt(model, w.levelId, { x: p.x + n.x * probe, y: p.y + n.y * probe }),
      zoneAt(model, w.levelId, { x: p.x - n.x * probe, y: p.y - n.y * probe }),
    ]
    // Under a roof that starts below the ceiling, walls stop at the slope.
    const heightAt = (p: Vec2) => (roofAt && !soilH ? Math.min(h, roofAt(levelIndex.get(w.levelId)!, p)?.height ?? h) : h)
    const samples = Math.max(2, Math.ceil(L / (cell * 0.5)))
    const dl = L / samples
    for (let k = 0; k < samples; k++) {
      const at = pointOnWall(w, ((k + 0.5) / samples) * L)
      const [za, zb] = sides(at)
      if (za < 0 || zb < 0 || za === zb) continue
      for (const z of [za, zb]) if (z >= 1 && !rooms[z - 1].wallIds.includes(w.id)) rooms[z - 1].wallIds.push(w.id)
      const wallH = heightAt(at)
      const area = dl * wallH
      if (za === OUTSIDE || zb === OUTSIDE) {
        const room = (za === OUTSIDE ? zb : za) - 1
        const put = (key: string, boundary: Boundary, height: number, length: number) => {
          const c = ext.get(key) ?? { room, id: w.id, wallId: w.id, kind: 'wall' as const, area: 0, length: 0, uValue: w.open ? 6 : w.uValue, boundary }
          c.area += dl * height
          c.length! += length
          ext.set(key, c)
        }
        put(`${room}|${w.id}`, w.exposure, soilH || wallH, dl)
        if (soilH && h - soilH > 0.01) put(`${room}|${w.id}|above`, 'outside', h - soilH, 0)
      } else link(za - 1, zb - 1, area, area * (w.open ? OPEN_DIVISION_U : w.uValue), false)
    }

    // Openings replace part of the wall they sit in.
    for (const o of openingsByWall.get(w.id) ?? []) {
      const span = openingSpan(w, o)
      const [za, zb] = sides(pointOnWall(w, span.center))
      if (za < 0 || zb < 0 || za === zb) continue
      const oh = Math.max(0, Math.min(o.height, heightAt(pointOnWall(w, span.center)) - o.sill))
      const area = (span.end - span.start) * oh
      if (area <= 0) continue
      if (za === OUTSIDE || zb === OUTSIDE) {
        const room = (za === OUTSIDE ? zb : za) - 1
        const sunk = soilH ? Math.max(0, Math.min(o.sill + oh, soilH) - o.sill) / oh : 0
        const cut = (key: string, a: number) => {
          const c = ext.get(key)
          if (c) c.area = Math.max(0, c.area - a)
        }
        cut(`${room}|${w.id}`, soilH ? area * sunk : area)
        if (soilH) cut(`${room}|${w.id}|above`, area * (1 - sunk))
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
          // Glass needs daylight, so below garden level it opens into a light well.
          boundary: soilH ? 'outside' : w.exposure,
          sunk,
        })
      } else link(za - 1, zb - 1, 0, area * (o.uValue - w.uValue), false)
    }
  }
  for (const { room, ...c } of ext.values()) rooms[room].exterior.push(c)
  for (const r of rooms) {
    if (!levels[r.levelIndex].basement) continue
    const face = (soil: boolean) => r.exterior.reduce((a, c) => a + ((c.boundary === 'ground') === soil ? c.area : 0), 0)
    const air = face(false)
    r.leak = air > 0 ? air / (air + face(true)) : 0
  }

  // Vertical contacts between stacked levels; roof-exposed cells are matched to the roof section above them.
  const cellArea = cell * cell
  /** room → Σ area × (slope factor − 1) over the cells under a slope */
  const sloped = new Map<number, number>()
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
      else if (below[k] === OUTSIDE || below[k] === VOID) {
        // Beside a smaller basement the floor lies on soil, not above air.
        if (levels[li - 1].basement) room.groundArea += cellArea
        else room.exposedFloorArea += cellArea
      }
      else if (below[k] >= 1) link(z - 1, below[k] - 1, cellArea, cellArea * floorBelowU(house, levels[li - 1]), true)
      if (!above || above[k] === OUTSIDE || above[k] === VOID) {
        room.roofArea += cellArea
        if (levelShapes.length || roofAt) {
          const i = k % nx
          const px = minX + (i + 0.5) * cell
          const py = minY + ((k - i) / nx + 0.5) * cell
          let hit = levelShapes.find(({ sh }) => px >= sh.x0 && px <= sh.x1 && py >= sh.y0 && py <= sh.y1)
          const over = roofAt?.(li, { x: px, y: py })
          if (over) {
            // The ceiling follows the slope: all the way up, or until a flat ceiling at the floor's own height.
            const sh = shapes[over.index]
            hit = { sh, si: over.index }
            const open = sh.insulation === 'slope' && sh.type !== 'flat'
            room.volume += cellArea * ((open ? over.height : Math.min(level.height, over.height)) - level.height)
            if (open || over.height < level.height) bump(sloped, z - 1, cellArea * (over.factor - 1))
          }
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

  // Stairwells and open ceilings: warm air from the lower room rises into the upper one.
  for (const s of house.stairwells ?? []) {
    const li = levels.findIndex((l) => l.id === s.levelId)
    const upper = levels[li + 1]
    if (li < 0 || !upper) continue
    const pairs = new Map<string, { a: number; b: number; cells: number }>()
    for (let y = s.y0 + cell / 2; y < s.y1; y += cell)
      for (let x = s.x0 + cell / 2; x < s.x1; x += cell) {
        const a = zoneAt(model, s.levelId, { x, y })
        const b = zoneAt(model, upper.id, { x, y })
        if (a < 1 || b < 1) continue
        const p = pairs.get(`${a}|${b}`) ?? { a: a - 1, b: b - 1, cells: 0 }
        p.cells++
        pairs.set(`${a}|${b}`, p)
      }
    for (const p of pairs.values()) {
      const area = p.cells * cellArea
      const stack = area * STACK_UA
      rooms[p.a].neighbors.push({ room: p.b, area, ua: 0, vertical: true, stack, below: false })
      rooms[p.b].neighbors.push({ room: p.a, area, ua: 0, vertical: true, stack, below: true })
      if (s.kind === 'open') rooms[p.b].area = Math.max(0.5, rooms[p.b].area - area)
    }
  }

  for (const d of house.devices ?? []) {
    const z = zoneAt(model, d.levelId, d.position)
    if (z >= 1) rooms[z - 1].deviceIds.push(d.id)
  }

  for (const r of house.radiators) {
    const z = zoneAt(model, r.levelId, r.position)
    if (z >= 1) rooms[z - 1].radiatorIds.push(r.id)
  }

  // Rooms that go up into a heated sloped roof section: more volume, more roof surface, gable walls.
  // Roof area not under any section stays a flat roof (factor 1).
  shapes.forEach((sh, si) => {
    if (sh.type === 'flat' || sh.insulation !== 'slope') return
    const byRoom = covered[si]
    const total = [...byRoom.values()].reduce((a, v) => a + v, 0)
    if (!total) return
    const avgU = exteriorWallU(rooms, sh.levelId, house.building.newWallU)
    // (With a roof lookup, volume and surface were added up cell by cell above.)
    if (!roofAt)
      for (const [ri, area] of byRoom) {
        rooms[ri].volume += area * sh.avgExtraHeight
        bump(sloped, ri, area * (sh.slopeFactor - 1))
      }
    // Each end wall goes to the rooms along that end, with its own boundary and U-value.
    const section = house.roofs.find((x) => x.id === sh.id)
    for (const end of roofGeometry(sh).ends) {
      const cfg = section?.ends?.[end.key]
      // An end inside another section, as where two wings meet, is no outside wall.
      const middle = end.poly.reduce((a, p) => ({ x: a.x + p[0] / end.poly.length, y: a.y + p[2] / end.poly.length }), { x: 0, y: 0 })
      if (roofAt && roofAt(levelIndex.get(sh.levelId)!, middle)?.index !== si) continue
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

  // Roof windows and dormers belong to the room under them, where the roof itself is the insulated shell.
  const geos = new Map(shapes.map((sh) => [sh.id, { sh, geo: roofGeometry(sh) }]))
  const under = (roofId: string, x: number, y: number) => {
    const g = geos.get(roofId)
    if (!g || (g.sh.type !== 'flat' && g.sh.insulation !== 'slope')) return null
    const z = zoneAt(model, g.sh.levelId, { x, y })
    return z >= 1 ? rooms[z - 1] : null
  }
  /** The same where roofs can start below the ceiling: the first room down from the roof whose ceiling is the slope itself. */
  const underSlope = (roofId: string, x: number, y: number) => {
    const g = geos.get(roofId)
    if (!g || !roofAt) return under(roofId, x, y)
    for (let li = levelIndex.get(g.sh.levelId)!; li >= 0; li--) {
      const z = zoneAt(model, levels[li].id, { x, y })
      if (z < 1) continue
      const over = roofAt(li, { x, y })
      return over && shapes[over.index].id === roofId && (g.sh.insulation === 'slope' || g.sh.type === 'flat' || over.height < levels[li].height) ? rooms[z - 1] : null
    }
    return null
  }
  for (const w of house.roofWindows ?? []) {
    const f = geos.get(w.roofId)?.geo.faces[w.face]
    if (!f) continue
    const c = facePoint(f, w.u + w.width / 2, w.v + w.height / 2)
    const room = underSlope(w.roofId, c[0], c[2])
    if (!room) continue
    const area = w.width * w.height
    room.roofCut += area
    room.roofGlass.push({ id: w.id, area, uValue: w.uValue, gValue: w.gValue, tilt: f.tilt, outward: faceOutward(f), at: [c[0], c[2], c[1]], shading: w.shading, autoScreen: !!w.autoScreen })
  }
  for (const d of house.dormers ?? []) {
    const f = geos.get(d.roofId)?.geo.faces[d.face]
    const g = f && dormerGeometry(d, f)
    if (!f || !g) continue
    const c = facePoint(f, d.u + d.width / 2, d.v + (g.cutArea / d.width) / 2)
    // A dormer in front of a low wall opens into the room behind that wall.
    const back = facePoint(f, d.u + d.width / 2, d.v + (g.cutArea / d.width) * 0.9)
    const room = underSlope(d.roofId, c[0], c[2]) ?? (roofAt ? underSlope(d.roofId, back[0], back[2]) : null)
    if (!room) continue
    const glass = g.frontArea * d.glazing
    room.volume += g.volume
    room.roofCut += g.cutArea
    room.dormerUA += (g.frontArea - glass + g.cheekArea + g.roofArea) * d.uValue
    room.roofGlass.push({ id: d.id, area: glass, uValue: d.windowU, gValue: d.gValue, tilt: Math.PI / 2, outward: g.outward, at: [c[0], c[2], c[1]], shading: 0, autoScreen: false })
  }
  for (const r of rooms) {
    if (!r.glassRoof || r.roofArea <= 0) continue
    const top = levels.slice(0, r.levelIndex + 1).reduce((a, l) => a + l.height, 0)
    r.roofGlass.push({ id: `${r.key}:glassroof`, area: r.roofArea, uValue: 1.6, gValue: 0.45, tilt: 0.17, outward: { x: 0, y: 0 }, at: [r.label.x, r.label.y, top], shading: 0, autoScreen: false })
    r.roofCut += r.roofArea * r.roofFactor
  }

  return model
}

/** Heat carried by warm air rising through one square metre of open ceiling, W/K. */
const STACK_UA = 60
