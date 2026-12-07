import type { House, RoofSection, RoofSettings, Vec2, Wall } from './types'
import { levelElevation, uid } from './geometry'

/**
 * Roofs are drawn as rectangular sections, each sitting on a floor. A
 * section's shape (with eaves) is derived here and used both for drawing it
 * and for the heat-loss areas it adds to the rooms underneath.
 */
export interface RoofShape {
  id: string
  levelId: string
  type: RoofSection['type']
  /** outer footprint (wall faces, without eaves), plan coordinates */
  x0: number
  x1: number
  y0: number
  y1: number
  eaves: number
  insulation: RoofSection['insulation']
  /** world Y where the roof starts (top of the floor's walls) */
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

/** Rectangle normalised so x0 < x1 and y0 < y1. */
export function normRect(s: Pick<RoofSection, 'x0' | 'y0' | 'x1' | 'y1'>) {
  return { x0: Math.min(s.x0, s.x1), x1: Math.max(s.x0, s.x1), y0: Math.min(s.y0, s.y1), y1: Math.max(s.y0, s.y1) }
}

export function sectionShape(house: House, s: RoofSection): RoofShape | null {
  const level = house.levels.find((l) => l.id === s.levelId)
  if (!level) return null
  // Sections are drawn on wall centre lines; the roof covers the outer wall faces.
  const walls = house.walls.filter((w) => w.levelId === s.levelId)
  const half = walls.length ? Math.max(...walls.map((w) => w.thickness)) / 2 : house.building.newWallThickness / 2
  const r = normRect(s)
  const x0 = r.x0 - half
  const x1 = r.x1 + half
  const y0 = r.y0 - half
  const y1 = r.y1 + half
  const dx = x1 - x0
  const dy = y1 - y0
  const ridgeAlongX = s.ridge === 'x' ? true : s.ridge === 'y' ? false : dx >= dy
  const span = ridgeAlongX ? dy : dx
  const length = ridgeAlongX ? dx : dy
  const pitch = s.type === 'flat' ? 0 : Math.max(0, Math.min(70, s.pitch)) * (Math.PI / 180)
  const t = Math.tan(pitch)
  let rise = 0
  let avgExtraHeight = 0
  let endWallArea = 0
  if (s.type === 'gable') {
    rise = (span / 2) * t
    avgExtraHeight = rise / 2
    endWallArea = span * rise // two triangles
  } else if (s.type === 'shed') {
    rise = span * t
    avgExtraHeight = rise / 2
    endWallArea = span * rise + length * rise // two triangles + the tall wall
  } else if (s.type === 'hip') {
    const short = Math.min(dx, dy)
    const long = Math.max(dx, dy)
    rise = (short / 2) * t
    avgExtraHeight = (rise * (3 * long - short)) / (6 * long)
  }
  return {
    id: s.id,
    levelId: s.levelId,
    type: s.type,
    x0,
    x1,
    y0,
    y1,
    eaves: Math.max(0, s.eaves),
    insulation: s.insulation,
    baseY: levelElevation(house.levels, s.levelId) + level.height,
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

/** Shapes of all roof sections (none when the top of the building borders another dwelling or loft). */
export function roofShapes(house: House): RoofShape[] {
  if (house.building.roofBoundary !== 'outside') return []
  return (house.roofs ?? []).map((s) => sectionShape(house, s)).filter((x): x is RoofShape => !!x)
}

/** The section covering a plan point on a level (first drawn wins), if any. */
export function shapeAt(shapes: RoofShape[], levelId: string, p: Vec2): RoofShape | undefined {
  return shapes.find((r) => r.levelId === levelId && p.x >= r.x0 && p.x <= r.x1 && p.y >= r.y0 && p.y <= r.y1)
}

/**
 * Does this roof's eaves line run along the wall (so it shades the wall's
 * windows)? The wall must lie on one of the roof's eaves edges: all four for
 * flat and hip roofs, the two sides parallel to the ridge for gable and shed.
 */
export function eavesOverWall(roof: RoofShape, wall: Wall): boolean {
  if (roof.eaves <= 0 || wall.levelId !== roof.levelId) return false
  const dx = Math.abs(wall.b.x - wall.a.x)
  const dy = Math.abs(wall.b.y - wall.a.y)
  const alongX = dx >= dy
  if ((roof.type === 'gable' || roof.type === 'shed') && alongX !== roof.ridgeAlongX) return false
  const tol = wall.thickness / 2 + 0.25
  const mid = { x: (wall.a.x + wall.b.x) / 2, y: (wall.a.y + wall.b.y) / 2 }
  if (alongX) {
    const onEdge = Math.abs(mid.y - roof.y0 - wall.thickness / 2) < tol || Math.abs(mid.y - roof.y1 + wall.thickness / 2) < tol
    return onEdge && mid.x >= roof.x0 - 0.01 && mid.x <= roof.x1 + 0.01
  }
  const onEdge = Math.abs(mid.x - roof.x0 - wall.thickness / 2) < tol || Math.abs(mid.x - roof.x1 + wall.thickness / 2) < tol
  return onEdge && mid.y >= roof.y0 - 0.01 && mid.y <= roof.y1 + 0.01
}

/** The first eaves found over a wall, if any. */
export function eavesFor(shapes: RoofShape[], wall: Wall): RoofShape | undefined {
  return shapes.find((r) => eavesOverWall(r, wall))
}

export function makeRoofSection(levelId: string, a: Vec2, b: Vec2, defaults: RoofSettings): RoofSection {
  const type = defaults.type === 'flat' ? 'gable' : defaults.type
  return {
    id: uid('f'),
    levelId,
    x0: Math.min(a.x, b.x),
    y0: Math.min(a.y, b.y),
    x1: Math.max(a.x, b.x),
    y1: Math.max(a.y, b.y),
    type,
    pitch: defaults.pitch,
    ridge: defaults.ridge,
    eaves: defaults.eaves,
    insulation: defaults.insulation,
  }
}

/** A section over the whole outline of a floor (used for migration and the sample house). */
export function sectionOverLevel(house: Pick<House, 'walls'>, levelId: string, defaults: RoofSettings): RoofSection | null {
  const walls = house.walls.filter((w) => w.levelId === levelId)
  if (!walls.length) return null
  const xs = walls.flatMap((w) => [w.a.x, w.b.x])
  const ys = walls.flatMap((w) => [w.a.y, w.b.y])
  return { ...makeRoofSection(levelId, { x: Math.min(...xs), y: Math.min(...ys) }, { x: Math.max(...xs), y: Math.max(...ys) }, defaults), type: defaults.type }
}
