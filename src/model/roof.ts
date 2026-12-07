import type { House, RoofType, Wall } from './types'
import { levelElevation } from './geometry'

/**
 * The pitched (or flat) roof over the top floor, derived from the top floor's
 * footprint (bounding box of its walls). Used both for drawing the roof and
 * for the heat-loss areas it adds.
 */
export interface RoofShape {
  levelId: string
  type: RoofType
  /** outer footprint of the walls (without eaves), plan coordinates */
  x0: number
  x1: number
  y0: number
  y1: number
  eaves: number
  /** world Y where the roof starts (top of the top floor's walls) */
  baseY: number
  pitch: number
  ridgeAlongX: boolean
  /** width across the ridge, length along it (footprint, no eaves) */
  span: number
  length: number
  /** ridge height above the eaves line, metres */
  rise: number
  /** sloped area / plan area */
  slopeFactor: number
  /** average extra room height gained under the slopes (heated attic), metres */
  avgExtraHeight: number
  /** gable triangles (gable), side triangles + tall wall (shed): extra exterior wall area, m² */
  endWallArea: number
}

export function roofShape(house: House): RoofShape | null {
  const b = house.building
  if (b.roofBoundary !== 'outside' || !house.levels.length) return null
  const top = house.levels[house.levels.length - 1]
  const walls = house.walls.filter((w) => w.levelId === top.id)
  if (!walls.length) return null
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  for (const w of walls) {
    const h = w.thickness / 2
    x0 = Math.min(x0, w.a.x - h, w.b.x - h)
    x1 = Math.max(x1, w.a.x + h, w.b.x + h)
    y0 = Math.min(y0, w.a.y - h, w.b.y - h)
    y1 = Math.max(y1, w.a.y + h, w.b.y + h)
  }
  const r = b.roof
  const dx = x1 - x0
  const dy = y1 - y0
  const ridgeAlongX = r.ridge === 'x' ? true : r.ridge === 'y' ? false : dx >= dy
  const span = ridgeAlongX ? dy : dx
  const length = ridgeAlongX ? dx : dy
  const pitch = r.type === 'flat' ? 0 : Math.max(0, Math.min(70, r.pitch)) * (Math.PI / 180)
  const t = Math.tan(pitch)
  let rise = 0
  let avgExtraHeight = 0
  let endWallArea = 0
  if (r.type === 'gable') {
    rise = (span / 2) * t
    avgExtraHeight = rise / 2
    endWallArea = span * rise // two triangles
  } else if (r.type === 'shed') {
    rise = span * t
    avgExtraHeight = rise / 2
    endWallArea = span * rise + length * rise // two triangles + the tall wall
  } else if (r.type === 'hip') {
    const short = Math.min(dx, dy)
    const long = Math.max(dx, dy)
    rise = (short / 2) * t
    avgExtraHeight = (rise * (3 * long - short)) / (6 * long)
  }
  return {
    levelId: top.id,
    type: r.type,
    x0,
    x1,
    y0,
    y1,
    eaves: Math.max(0, r.eaves),
    baseY: levelElevation(house.levels, top.id) + top.height,
    pitch,
    ridgeAlongX,
    span,
    length,
    rise,
    slopeFactor: 1 / Math.cos(pitch),
    avgExtraHeight,
    endWallArea,
  }
}

/** Does the roof's eaves line run along this wall (so it shades the wall's windows)? */
export function eavesAlongWall(roof: RoofShape, wall: Wall): boolean {
  if (roof.eaves <= 0 || wall.levelId !== roof.levelId) return false
  if (roof.type === 'flat' || roof.type === 'hip') return true
  const dx = Math.abs(wall.b.x - wall.a.x)
  const dy = Math.abs(wall.b.y - wall.a.y)
  const alongX = dx >= dy
  return alongX === roof.ridgeAlongX
}
