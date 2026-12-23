import type { House, RoofSection, RoofSettings, Vec2, Wall } from './types'
import { levelElevation, projectOnSegment, uid } from './geometry'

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
  /** world Y where the roof starts (top of the floor's walls, less the drop) */
  baseY: number
  /** how far that is below the top of the walls, metres */
  drop: number
  /** width of the flat top, metres (0 = a ridge) */
  flatTop: number
  /** share of the rise that slopes back at the start and end of the ridge */
  halfHip: { a: number; b: number }
  pitch: number
  ridgeAlongX: boolean
  /** width across the ridge, length along it (footprint, no eaves) */
  span: number
  length: number
  /** ridge height above the eaves line, metres */
  rise: number
  /** mansard: height and inset of the break between the steep and the shallow slope, metres */
  breakRise: number
  breakIn: number
  /** sloped area / plan area */
  slopeFactor: number
  /** average extra room height gained under the slopes (heated attic), metres */
  avgExtraHeight: number
  /** gable triangles (gable), side triangles + tall wall (shed): extra exterior wall area, m² */
  endWallArea: number
}

/** Slope of a mansard roof's lower part, radians. */
export const MANSARD_STEEP = (70 * Math.PI) / 180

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
  let slopeFactor = 1 / Math.cos(pitch)
  let breakRise = 0
  let breakIn = 0
  if (s.type === 'gable') {
    rise = (span / 2) * t
    avgExtraHeight = rise / 2
    endWallArea = span * rise // two triangles
  } else if (s.type === 'shed') {
    rise = span * t
    avgExtraHeight = rise / 2
    endWallArea = span * rise + length * rise // two triangles + the tall wall
  } else if (s.type === 'mansard') {
    // Steep lower slopes up to a break, then the set pitch up to the ridge.
    const steep = Math.tan(MANSARD_STEEP)
    breakRise = Math.min(2.3, span * 0.3 * steep)
    breakIn = breakRise / steep
    const inner = span / 2 - breakIn
    rise = breakRise + inner * t
    const section = 2 * (breakIn * breakRise * 0.5 + inner * breakRise + inner * inner * t * 0.5)
    avgExtraHeight = section / span
    endWallArea = 2 * section
    slopeFactor = (2 * (breakIn / Math.cos(MANSARD_STEEP) + inner / Math.cos(pitch))) / span
  } else if (s.type === 'hip') {
    const short = Math.min(dx, dy)
    const long = Math.max(dx, dy)
    rise = (short / 2) * t
    avgExtraHeight = (rise * (3 * long - short)) / (6 * long)
  }
  const flatTop = s.type === 'gable' || s.type === 'hip' ? Math.max(0, Math.min(s.type === 'hip' ? Math.min(dx, dy) : span, s.flatTop ?? 0)) : 0
  const cut = (f?: number) => (s.type === 'gable' ? Math.max(0, Math.min(1, f ?? 0)) : 0)
  const halfHip = { a: cut(s.halfHip?.a), b: cut(s.halfHip?.b) }
  const drop = Math.max(0, s.drop ?? 0)
  const shape: RoofShape = {
    id: s.id,
    levelId: s.levelId,
    type: s.type,
    x0,
    x1,
    y0,
    y1,
    eaves: Math.max(0, s.eaves),
    insulation: s.insulation,
    baseY: levelElevation(house.levels, s.levelId) + level.height - drop,
    drop,
    flatTop,
    halfHip,
    pitch,
    ridgeAlongX,
    span,
    length,
    rise,
    breakRise,
    breakIn,
    slopeFactor,
    avgExtraHeight,
    endWallArea,
  }
  if (flatTop > 0) shape.rise -= (flatTop / 2) * t
  if (flatTop > 0 || halfHip.a > 0 || halfHip.b > 0) {
    // No simple formula for these: average over a grid of points.
    const n = 40
    let sum = 0
    let surface = 0
    for (let i = 0; i < n; i++)
      for (let j = 0; j < n; j++) {
        const at = roofSurfaceAt(shape, { x: x0 + ((i + 0.5) / n) * dx, y: y0 + ((j + 0.5) / n) * dy })
        sum += at.height
        surface += at.factor
      }
    shape.avgExtraHeight = sum / (n * n)
    shape.slopeFactor = surface / (n * n)
  }
  return shape
}

/** One slope as a plane: height above the eaves line = a·u + b·v + c, with u along the ridge and v across it. */
export interface RoofPlane {
  a: number
  b: number
  c: number
}

/** A roof's slopes. Its surface is the lowest of them at every point. The order is that of the faces in roofGeometry. */
export function roofPlanes(r: RoofShape): RoofPlane[] {
  const t = Math.tan(r.pitch)
  const [u0, u1, v0, v1] = r.ridgeAlongX ? [r.x0, r.x1, r.y0, r.y1] : [r.y0, r.y1, r.x0, r.x1]
  const lowV = (k: number, c = 0): RoofPlane => ({ a: 0, b: k, c: c - k * v0 })
  const highV = (k: number, c = 0): RoofPlane => ({ a: 0, b: -k, c: c + k * v1 })
  const lowU = (k: number, c = 0): RoofPlane => ({ a: k, b: 0, c: c - k * u0 })
  const highU = (k: number, c = 0): RoofPlane => ({ a: -k, b: 0, c: c + k * u1 })
  const top: RoofPlane[] = r.flatTop > 0 ? [{ a: 0, b: 0, c: r.rise }] : []
  switch (r.type) {
    case 'flat':
      return [{ a: 0, b: 0, c: 0 }]
    case 'shed':
      return [lowV(t)]
    case 'mansard': {
      const k = Math.tan(MANSARD_STEEP)
      const c = r.breakRise - r.breakIn * t
      return [lowV(k), highV(k), lowV(t, c), highV(t, c)]
    }
    case 'hip':
      return u1 - u0 >= v1 - v0 ? [lowV(t), highV(t), highU(t), lowU(t), ...top] : [highU(t), lowU(t), lowV(t), highV(t), ...top]
    case 'gable': {
      const full = (r.span / 2) * t
      return [
        lowV(t),
        highV(t),
        ...(r.halfHip.a > 0 ? [lowU(t, full * (1 - r.halfHip.a))] : []),
        ...(r.halfHip.b > 0 ? [highU(t, full * (1 - r.halfHip.b))] : []),
        ...top,
      ]
    }
  }
}

/** Height above the eaves line at a plan point, and the roof surface there per m² of plan. */
export function roofSurfaceAt(r: RoofShape, p: Vec2, planes = roofPlanes(r)): { height: number; factor: number } {
  const [u, v] = r.ridgeAlongX ? [p.x, p.y] : [p.y, p.x]
  let height = Infinity
  let factor = 1
  for (const q of planes) {
    const h = q.a * u + q.b * v + q.c
    if (h >= height) continue
    height = h
    factor = Math.hypot(1, q.a, q.b)
  }
  return { height, factor }
}

export interface RoofAbove {
  /** index into the shapes */
  index: number
  /** metres above the floor */
  height: number
  factor: number
}

/**
 * For houses with a roof that starts below the ceiling: looks up the roof over a point of a floor, the highest
 * where sections overlap. Such a roof can reach down past the floor it belongs to. Null for all other houses,
 * where no roof cuts into a room.
 */
export function roofLookup(house: Pick<House, 'levels'>, shapes: RoofShape[]): ((level: number, p: Vec2) => RoofAbove | null) | null {
  if (!shapes.some((s) => s.drop > 0)) return null
  const all = shapes.map((shape, index) => ({ shape, index, planes: roofPlanes(shape), level: house.levels.findIndex((l) => l.id === shape.levelId) }))
  const byLevel = house.levels.map((l, i) => ({ floor: levelElevation(house.levels, l.id), list: all.filter((s) => s.level === i || (s.level > i && s.shape.drop > 0)) }))
  const edge = 0.02
  return (level, p) => {
    let best: RoofAbove | null = null
    const { floor, list } = byLevel[level]
    for (const { shape: s, index, planes } of list) {
      if (p.x < s.x0 - edge || p.x > s.x1 + edge || p.y < s.y0 - edge || p.y > s.y1 + edge) continue
      const at = roofSurfaceAt(s, p, planes)
      const height = Math.max(0, s.baseY + at.height - floor)
      if (!best || height > best.height) best = { index, height, factor: at.factor }
    }
    return best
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
  if ((roof.type === 'gable' || roof.type === 'shed' || roof.type === 'mansard') && alongX !== roof.ridgeAlongX) return false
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

/**
 * Roof sections that together cover a floor's outline. Right-angled outlines
 * (L, T and U shapes) are split into overlapping rectangles, so sections of
 * the same pitch meet in proper valleys. Slanted walls are covered by the
 * bounding rectangle.
 */
export function fitRoof(house: House, levelId: string): RoofSection[] {
  const walls = house.walls.filter((w) => w.levelId === levelId && !w.open)
  const defaults = house.building.roof
  const whole = sectionOverLevel(house, levelId, defaults)
  if (!whole) return []
  if (whole.type === 'flat') whole.type = 'gable'
  if (walls.some((w) => Math.abs(w.a.x - w.b.x) > 0.01 && Math.abs(w.a.y - w.b.y) > 0.01)) return [whole]
  const uniq = (v: number[]) => [...new Set(v.map((x) => Math.round(x * 1000) / 1000))].sort((a, b) => a - b)
  const xs = uniq(walls.flatMap((w) => [w.a.x, w.b.x]))
  const ys = uniq(walls.flatMap((w) => [w.a.y, w.b.y]))
  const nx = xs.length - 1
  const ny = ys.length - 1
  if (nx < 1 || ny < 1 || nx * ny > 900) return [whole]
  // Flood the outside through cell borders that carry no wall.
  const blocked = (x0: number, y0: number, x1: number, y1: number) => {
    const mx = (x0 + x1) / 2
    const my = (y0 + y1) / 2
    return walls.some((w) => projectOnSegment({ x: mx, y: my }, w.a, w.b).distance < 0.02)
  }
  const outside = new Uint8Array(nx * ny)
  const stack: [number, number][] = []
  const visit = (i: number, j: number) => {
    if (i >= 0 && j >= 0 && i < nx && j < ny && !outside[j * nx + i]) {
      outside[j * nx + i] = 1
      stack.push([i, j])
    }
  }
  for (let i = 0; i < nx; i++) {
    if (!blocked(xs[i], ys[0], xs[i + 1], ys[0])) visit(i, 0)
    if (!blocked(xs[i], ys[ny], xs[i + 1], ys[ny])) visit(i, ny - 1)
  }
  for (let j = 0; j < ny; j++) {
    if (!blocked(xs[0], ys[j], xs[0], ys[j + 1])) visit(0, j)
    if (!blocked(xs[nx], ys[j], xs[nx], ys[j + 1])) visit(nx - 1, j)
  }
  while (stack.length) {
    const [i, j] = stack.pop()!
    if (!blocked(xs[i], ys[j], xs[i], ys[j + 1])) visit(i - 1, j)
    if (!blocked(xs[i + 1], ys[j], xs[i + 1], ys[j + 1])) visit(i + 1, j)
    if (!blocked(xs[i], ys[j], xs[i + 1], ys[j])) visit(i, j - 1)
    if (!blocked(xs[i], ys[j + 1], xs[i + 1], ys[j + 1])) visit(i, j + 1)
  }
  const inside = (i: number, j: number) => !outside[j * nx + i]
  // Largest rectangles first, until every inside cell is covered.
  const covered = new Uint8Array(nx * ny)
  const out: RoofSection[] = []
  for (;;) {
    let best: { i0: number; j0: number; i1: number; j1: number; score: number } | null = null
    for (let j0 = 0; j0 < ny; j0++)
      for (let i0 = 0; i0 < nx; i0++) {
        let maxI = nx
        for (let j1 = j0; j1 < ny; j1++) {
          let i = i0
          while (i < maxI && inside(i, j1)) i++
          maxI = i
          if (maxI === i0) break
          const area = (xs[maxI] - xs[i0]) * (ys[j1 + 1] - ys[j0])
          let fresh = 0
          for (let b = j0; b <= j1; b++) for (let a = i0; a < maxI; a++) if (!covered[b * nx + a]) fresh++
          if (fresh && (!best || area > best.score)) best = { i0, j0, i1: maxI, j1: j1 + 1, score: area }
        }
      }
    if (!best || out.length > 12) break
    for (let b = best.j0; b < best.j1; b++) for (let a = best.i0; a < best.i1; a++) covered[b * nx + a] = 1
    out.push({
      ...makeRoofSection(levelId, { x: xs[best.i0], y: ys[best.j0] }, { x: xs[best.i1], y: ys[best.j1] }, defaults),
      ridge: 'auto',
    })
  }
  return out.length ? out : [whole]
}
