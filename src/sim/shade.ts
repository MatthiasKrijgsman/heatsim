import type { House, Obstacle, Vec2 } from '../model/types'
import { groundElevation } from '../model/geometry'
import { planDirection, type SunState } from './solar'

/**
 * Shade from trees and neighbouring buildings. For every window and solar
 * array the skyline is worked out once: how high the obstacles reach in each
 * compass direction. A step of the simulation then only looks up the sun's
 * direction.
 */

const BINS = 72

export interface Skyline {
  /** altitude below which buildings block the sun, radians, per direction */
  building: Float32Array
  /** the same for tree crowns, which let part of the light through */
  tree: Float32Array
}

/** Distance along a ray to a rectangle or circle centred on the obstacle, or null when it misses. */
function hitDistance(o: Obstacle, p: Vec2, d: Vec2): number | null {
  const rx = p.x - o.position.x
  const ry = p.y - o.position.y
  if (o.kind === 'tree') {
    const r = o.width / 2
    const b = rx * d.x + ry * d.y
    const c = rx * rx + ry * ry - r * r
    const disc = b * b - c
    if (disc < 0) return null
    const far = -b + Math.sqrt(disc)
    return far < 0 ? null : Math.max(0, -b) // tallest at its middle
  }
  let t0 = 0
  let t1 = Infinity
  for (const [pos, dir, half] of [
    [rx, d.x, o.width / 2],
    [ry, d.y, o.depth / 2],
  ]) {
    if (Math.abs(dir) < 1e-9) {
      if (Math.abs(pos) > half) return null
      continue
    }
    const a = (-half - pos) / dir
    const b = (half - pos) / dir
    t0 = Math.max(t0, Math.min(a, b))
    t1 = Math.min(t1, Math.max(a, b))
  }
  return t1 >= t0 ? t0 : null
}

/** Skyline seen from a point (plan position and height above the lowest floor), or null when nothing is in the way. */
export function skylineAt(house: House, p: Vec2, height: number): Skyline | null {
  if (!house.obstacles?.length) return null
  const ground = groundElevation(house.levels)
  const building = new Float32Array(BINS)
  const tree = new Float32Array(BINS)
  let any = false
  for (let k = 0; k < BINS; k++) {
    const d = planDirection(((k + 0.5) / BINS) * 2 * Math.PI, house.simulation.northAngle)
    for (const o of house.obstacles) {
      const top = ground + o.height - height
      if (top <= 0) continue
      const dist = hitDistance(o, p, d)
      if (dist === null) continue
      const alt = Math.atan2(top, Math.max(0.1, dist))
      const target = o.kind === 'tree' ? tree : building
      if (alt > target[k]) target[k] = alt
      any = true
    }
  }
  return any ? { building, tree } : null
}

/** Share of direct sunlight that gets past the skyline. */
export function skylineFactor(sky: Skyline | null, sun: SunState, day: number): number {
  if (!sky || sun.altitude <= 0) return 1
  const k = Math.min(BINS - 1, Math.floor((sun.azimuth / (2 * Math.PI)) * BINS))
  if (sun.altitude < sky.building[k]) return 0
  // Crowns are dense from mid-April to early November and mostly bare in winter.
  if (sun.altitude < sky.tree[k]) return day > 105 && day < 310 ? 0.25 : 0.65
  return 1
}
