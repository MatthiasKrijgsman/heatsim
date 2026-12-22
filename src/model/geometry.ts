import type { Level, Opening, Vec2, Wall } from './types'

let counter = 0
export function uid(prefix: string): string {
  counter = (counter + 1) % 1e6
  return `${prefix}_${Date.now().toString(36)}${counter.toString(36)}${Math.random().toString(36).slice(2, 6)}`
}

export const sub = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x - b.x, y: a.y - b.y })
export const add = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x + b.x, y: a.y + b.y })
export const scale = (a: Vec2, s: number): Vec2 => ({ x: a.x * s, y: a.y * s })
export const dot = (a: Vec2, b: Vec2) => a.x * b.x + a.y * b.y
export const len = (a: Vec2) => Math.hypot(a.x, a.y)
export const dist = (a: Vec2, b: Vec2) => Math.hypot(a.x - b.x, a.y - b.y)
export const eq = (a: Vec2, b: Vec2, eps = 1e-6) => Math.abs(a.x - b.x) < eps && Math.abs(a.y - b.y) < eps

export function wallLength(w: Wall) {
  return dist(w.a, w.b)
}

/** Closest point on segment ab to p, with the segment parameter t∈[0,1]. */
export function projectOnSegment(p: Vec2, a: Vec2, b: Vec2): { point: Vec2; t: number; distance: number } {
  const ab = sub(b, a)
  const l2 = dot(ab, ab)
  const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, dot(sub(p, a), ab) / l2))
  const point = add(a, scale(ab, t))
  return { point, t, distance: dist(p, point) }
}

export function distToSegmentSq(px: number, py: number, ax: number, ay: number, bx: number, by: number) {
  const abx = bx - ax
  const aby = by - ay
  const l2 = abx * abx + aby * aby
  let t = l2 === 0 ? 0 : ((px - ax) * abx + (py - ay) * aby) / l2
  t = t < 0 ? 0 : t > 1 ? 1 : t
  const dx = ax + abx * t - px
  const dy = ay + aby * t - py
  return dx * dx + dy * dy
}

export function snapToGrid(p: Vec2, step: number): Vec2 {
  return { x: Math.round(p.x / step) * step, y: Math.round(p.y / step) * step }
}

export interface SnapResult {
  point: Vec2
  kind: 'endpoint' | 'wall' | 'grid' | 'free'
}

/**
 * Snap a cursor position for wall drawing: existing endpoints win, then
 * positions on existing walls (T-junctions), then the grid.
 */
export function snapPoint(p: Vec2, walls: Wall[], grid: number, opts: { free?: boolean; from?: Vec2 } = {}): SnapResult {
  const endpointRadius = 0.3
  let best: Vec2 | null = null
  let bestD = endpointRadius
  for (const w of walls) {
    for (const e of [w.a, w.b]) {
      const d = dist(p, e)
      if (d < bestD) {
        bestD = d
        best = e
      }
    }
  }
  if (best) return { point: { ...best }, kind: 'endpoint' }

  if (!opts.free) {
    // Orthogonal lock relative to the previous point when close to an axis.
    let q = snapToGrid(p, grid)
    if (opts.from) {
      const dx = Math.abs(p.x - opts.from.x)
      const dy = Math.abs(p.y - opts.from.y)
      if (dx < 0.25 && dy > dx) q = { x: opts.from.x, y: q.y }
      else if (dy < 0.25 && dx > dy) q = { x: q.x, y: opts.from.y }
    }
    // Prefer snapping onto a wall line when the grid point is not already on it.
    for (const w of walls) {
      const pr = projectOnSegment(p, w.a, w.b)
      if (pr.distance < 0.2 && pr.t > 0.01 && pr.t < 0.99) {
        const onGrid = projectOnSegment(q, w.a, w.b)
        return { point: onGrid.distance < 1e-6 ? q : roundVec(pr.point), kind: 'wall' }
      }
    }
    return { point: q, kind: 'grid' }
  }
  return { point: roundVec(p), kind: 'free' }
}

function roundVec(p: Vec2): Vec2 {
  return { x: Math.round(p.x * 1000) / 1000, y: Math.round(p.y * 1000) / 1000 }
}

export interface WallHit {
  wall: Wall
  point: Vec2
  t: number
  distance: number
  /** +1 when p is on the left side of a→b, −1 on the right */
  side: 1 | -1
}

export function nearestWall(p: Vec2, walls: Wall[], maxDistance = 1): WallHit | null {
  let best: WallHit | null = null
  for (const wall of walls) {
    const pr = projectOnSegment(p, wall.a, wall.b)
    if (pr.distance <= maxDistance && (!best || pr.distance < best.distance)) {
      const ab = sub(wall.b, wall.a)
      const cross = ab.x * (p.y - wall.a.y) - ab.y * (p.x - wall.a.x)
      best = { wall, point: pr.point, t: pr.t, distance: pr.distance, side: cross >= 0 ? 1 : -1 }
    }
  }
  return best
}

/** Unit normal pointing to the left of a→b. */
export function leftNormal(a: Vec2, b: Vec2): Vec2 {
  const d = sub(b, a)
  const l = len(d) || 1
  return { x: -d.y / l, y: d.x / l }
}

/**
 * Where a radiator of `width` sits when attached to `hit`: flush against the
 * wall face on the cursor's side, clamped inside the wall's length.
 */
export function radiatorPlacement(hit: WallHit, width: number) {
  const { wall } = hit
  const L = wallLength(wall)
  const dir = scale(sub(wall.b, wall.a), 1 / (L || 1))
  const margin = Math.min(L / 2, width / 2 + wall.thickness / 2 + 0.05)
  const along = Math.max(margin, Math.min(L - margin, hit.t * L))
  const n = leftNormal(wall.a, wall.b)
  const offset = Math.max(wall.thickness / 2, 0.08) + 0.06
  const position = add(add(wall.a, scale(dir, along)), scale(n, offset * hit.side))
  return { position, angle: Math.atan2(dir.y, dir.x) }
}

export function formatLength(m: number) {
  return `${m.toFixed(2)} m`
}

/** Shallower than this it is a crawl space, not a basement, metres. */
export const MIN_BASEMENT_DEPTH = 0.5

/** How far a basement's floor lies below the garden, metres. */
export const basementDepth = (l: Pick<Level, 'height' | 'depth'>) => Math.min(l.depth ?? l.height, l.height)

/** Height of the ground surface above the lowest floor (basements lie below it). */
export function groundElevation(levels: Level[]): number {
  return levels.reduce((a, l) => a + (l.basement ? basementDepth(l) : 0), 0)
}

/** Height of a level's floor above the lowest floor. */
export function levelElevation(levels: Level[], levelId: string): number {
  let z = 0
  for (const l of levels) {
    if (l.id === levelId) return z
    z += l.height
  }
  return 0
}

export function levelIndex(levels: Level[], levelId: string): number {
  return levels.findIndex((l) => l.id === levelId)
}

/** Clamp an opening's centre so it stays inside its wall (clear of the wall ends). */
export function clampOpeningOffset(wall: Wall, width: number, offset: number): number {
  const L = wallLength(wall)
  const margin = Math.min(L / 2, width / 2 + wall.thickness / 2)
  return Math.max(margin, Math.min(L - margin, offset))
}

/** Start/end of an opening along its wall, metres from wall.a, after clamping. */
export function openingSpan(wall: Wall, o: Opening): { start: number; end: number; center: number } {
  const L = wallLength(wall)
  const width = Math.min(o.width, Math.max(0.1, L - wall.thickness))
  const center = clampOpeningOffset(wall, width, o.offset)
  return { start: center - width / 2, end: center + width / 2, center }
}

/** Point on a wall's centre line at `offset` metres from a. */
export function pointOnWall(wall: Wall, offset: number): Vec2 {
  const L = wallLength(wall) || 1
  return { x: wall.a.x + ((wall.b.x - wall.a.x) * offset) / L, y: wall.a.y + ((wall.b.y - wall.a.y) * offset) / L }
}
