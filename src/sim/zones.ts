import type { House, Vec2 } from '../model/types'
import { distToSegmentSq, leftNormal, wallLength } from '../model/geometry'

/**
 * Room detection. Walls are rasterised onto a fine grid; everything reachable
 * from the grid border is "outside", every other enclosed region is a room.
 * Wall surfaces are then sampled on both faces to find which zones they
 * separate, giving the areas that feed the thermal network.
 */

export const OUTSIDE = 0
export const WALL = -1
export const VOID = -2

export interface ZoneGrid {
  x0: number
  y0: number
  cell: number
  nx: number
  ny: number
  /** per cell: WALL, VOID, OUTSIDE or room index + 1 */
  zone: Int32Array
}

export interface WallContact {
  wallId: string
  area: number
  uValue: number
}

export interface RoomNeighbor {
  /** index into rooms[] */
  room: number
  area: number
  /** W/K */
  ua: number
}

export interface Room {
  index: number
  /** stable-ish key: tag id when tagged, otherwise derived from position */
  key: string
  name: string
  tagId?: string
  setpoint: number
  area: number
  volume: number
  label: Vec2
  exterior: WallContact[]
  neighbors: RoomNeighbor[]
  radiatorIds: string[]
}

export interface ZoneModel {
  grid: ZoneGrid | null
  rooms: Room[]
}

const MAX_CELLS = 450_000

export function zoneAt(grid: ZoneGrid, p: Vec2): number {
  const i = Math.floor((p.x - grid.x0) / grid.cell)
  const j = Math.floor((p.y - grid.y0) / grid.cell)
  if (i < 0 || j < 0 || i >= grid.nx || j >= grid.ny) return OUTSIDE
  return grid.zone[j * grid.nx + i]
}

/** Room index (0-based) at a plan point, or -1. */
export function roomIndexAt(model: ZoneModel, p: Vec2): number {
  if (!model.grid) return -1
  const z = zoneAt(model.grid, p)
  return z >= 1 ? z - 1 : -1
}

export function detectZones(house: House): ZoneModel {
  const { walls } = house
  if (walls.length === 0) return { grid: null, rooms: [] }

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
  while (((maxX - minX) / cell) * ((maxY - minY) / cell) > MAX_CELLS) cell *= 1.25
  const nx = Math.ceil((maxX - minX) / cell)
  const ny = Math.ceil((maxY - minY) / cell)
  const zone = new Int32Array(nx * ny).fill(VOID)
  const grid: ZoneGrid = { x0: minX, y0: minY, cell, nx, ny, zone }

  // Rasterise walls. The half-width is padded to a cell so diagonal walls stay watertight.
  for (const w of walls) {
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

  const stack = new Int32Array(nx * ny)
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

  // Outside: flood from the border.
  for (let i = 0; i < nx; i++) {
    if (zone[i] === VOID) fill(i, OUTSIDE)
    const k = (ny - 1) * nx + i
    if (zone[k] === VOID) fill(k, OUTSIDE)
  }
  for (let j = 0; j < ny; j++) {
    const a = j * nx
    const b = j * nx + nx - 1
    if (zone[a] === VOID) fill(a, OUTSIDE)
    if (zone[b] === VOID) fill(b, OUTSIDE)
  }

  // Rooms: every remaining enclosed region larger than a cupboard.
  const minCells = Math.ceil(0.4 / (cell * cell))
  const raw: { id: number; cells: number; sx: number; sy: number }[] = []
  let nextId = 1
  const TMP = -1000
  for (let k = 0; k < zone.length; k++) {
    if (zone[k] !== VOID) continue
    const count = fill(k, TMP)
    if (count < minCells) {
      // too small: treat as solid
      for (let q = 0; q < zone.length; q++) if (zone[q] === TMP) zone[q] = WALL
      continue
    }
    let sx = 0, sy = 0
    for (let q = 0; q < zone.length; q++) {
      if (zone[q] === TMP) {
        zone[q] = nextId
        const i = q % nx
        sx += i
        sy += (q - i) / nx
      }
    }
    raw.push({ id: nextId, cells: count, sx, sy })
    nextId++
  }

  const s = house.simulation
  const h = house.building.wallHeight
  const rooms: Room[] = raw.map((r, index) => {
    // Label point: the room cell closest to the centroid (stays inside L-shapes).
    const cx = r.sx / r.cells
    const cy = r.sy / r.cells
    let best = -1
    let bestD = Infinity
    for (let q = 0; q < zone.length; q++) {
      if (zone[q] !== r.id) continue
      const i = q % nx
      const j = (q - i) / nx
      const d = (i - cx) ** 2 + (j - cy) ** 2
      if (d < bestD) { bestD = d; best = q }
    }
    const bi = best % nx
    const bj = (best - bi) / nx
    const label = { x: minX + (bi + 0.5) * cell, y: minY + (bj + 0.5) * cell }
    const area = r.cells * cell * cell
    return {
      index,
      key: `room_${Math.round(label.x * 2)}_${Math.round(label.y * 2)}`,
      name: `Room ${index + 1}`,
      setpoint: s.setpoint,
      area,
      volume: area * h,
      label,
      exterior: [],
      neighbors: [],
      radiatorIds: [],
    }
  })

  // Room tags give names and overrides; first tag inside a room wins.
  for (const tag of house.roomTags) {
    const z = zoneAt(grid, tag.position)
    if (z < 1) continue
    const room = rooms[z - 1]
    if (room.tagId) continue
    room.tagId = tag.id
    room.key = tag.id
    room.name = tag.name
    if (tag.setpoint !== undefined) room.setpoint = tag.setpoint
  }

  // Untagged rooms are numbered among themselves so names don't jump when tagged rooms change.
  let unnamed = 0
  for (const room of rooms) if (!room.tagId) room.name = `Room ${++unnamed}`

  // Wall contacts: probe both faces along each wall.
  const ext = new Map<string, WallContact>()
  const pair = new Map<string, RoomNeighbor & { other: number }>()
  for (const w of walls) {
    const L = wallLength(w)
    if (L < 1e-6) continue
    const n = leftNormal(w.a, w.b)
    const probe = Math.max(w.thickness / 2, cell * 0.75) + cell * 1.5
    const samples = Math.max(2, Math.ceil(L / (cell * 0.5)))
    const dl = L / samples
    for (let k = 0; k < samples; k++) {
      const t = (k + 0.5) / samples
      const px = w.a.x + (w.b.x - w.a.x) * t
      const py = w.a.y + (w.b.y - w.a.y) * t
      const za = zoneAt(grid, { x: px + n.x * probe, y: py + n.y * probe })
      const zb = zoneAt(grid, { x: px - n.x * probe, y: py - n.y * probe })
      if (za < 0 || zb < 0 || za === zb) continue
      const area = dl * h
      if (za === OUTSIDE || zb === OUTSIDE) {
        const room = (za === OUTSIDE ? zb : za) - 1
        const key = `${room}|${w.id}`
        const c = ext.get(key) ?? { wallId: w.id, area: 0, uValue: w.uValue }
        c.area += area
        ext.set(key, c)
      } else {
        const ra = Math.min(za, zb) - 1
        const rb = Math.max(za, zb) - 1
        const key = `${ra}|${rb}`
        const c = pair.get(key) ?? { room: ra, other: rb, area: 0, ua: 0 }
        c.area += area
        c.ua += area * w.uValue
        pair.set(key, c)
      }
    }
  }
  for (const [key, c] of ext) rooms[Number(key.split('|')[0])].exterior.push(c)
  for (const c of pair.values()) {
    rooms[c.room].neighbors.push({ room: c.other, area: c.area, ua: c.ua })
    rooms[c.other].neighbors.push({ room: c.room, area: c.area, ua: c.ua })
  }

  for (const r of house.radiators) {
    const z = zoneAt(grid, r.position)
    if (z >= 1) rooms[z - 1].radiatorIds.push(r.id)
  }

  return { grid, rooms }
}
