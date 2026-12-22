import type { House, Level, SoilType } from '../model/types'
import { SOILS } from '../model/defaults'
import { basementDepth } from '../model/geometry'
import type { Room } from './zones'

/**
 * Heat loss to soil, after EN ISO 13370. The soil around a basement is itself
 * insulation: the deeper a wall goes and the larger the floor, the longer the
 * way for heat to reach the garden. The standard gives that as an effective
 * U-value between the room and the yearly mean outside temperature, plus how
 * much of the outside summer-winter swing still gets through (`swing`).
 *
 * In the simulation every soil surface is a chain: room → structure → half a
 * metre of soil with its heat storage → the rest of the soil → a slowly moving
 * soil temperature (`soilTemperature`). In steady state the chain has exactly
 * the effective U-value.
 */

export interface SoilContact {
  /** index into rooms[] */
  room: number
  element: 'walls' | 'floor'
  /** wall id, for walls */
  wallId?: string
  area: number
  /** W/(m²·K) of wall or floor and soil together */
  uValue: number
  /** the season's effect on this surface: share of the outside yearly swing its soil temperature follows */
  swing: number
  /** W/K between room and the soil node, and from there to the soil temperature */
  kRoom: number
  kDeep: number
  /** heat stored in the soil node, J/K */
  capacity: number
}

/** Thickness of soil that takes part in storing heat over days, m. */
const SOIL_LAYER = 0.5
const ISO_SWING = 0.37

/** Wall against soil from the surface down to `z` metres. `dt` is the floor's equivalent thickness, if there is one. */
export function soilWall(uWall: number, z: number, soil: SoilType, dt = Infinity): { uValue: number; swing: number } {
  const { lambda, penetration } = SOILS[soil]
  const dw = lambda / uWall
  const d = Math.min(dt, dw)
  const uValue = ((2 * lambda) / (Math.PI * z)) * (1 + (0.5 * d) / (d + z)) * Math.log(z / dw + 1)
  const periodic = ((ISO_SWING * 2 * lambda) / z) * (1 - Math.exp(-z / penetration)) * Math.log(penetration / dw + 1)
  return { uValue, swing: Math.min(1, periodic / uValue) }
}

/** Basement floor `z` metres deep. `b` is the floor's characteristic width: area over half the exposed perimeter. */
export function soilFloor(dt: number, z: number, b: number, soil: SoilType): { uValue: number; swing: number } {
  const { lambda, penetration } = SOILS[soil]
  const d = dt + z / 2
  const uValue = d < b ? ((2 * lambda) / (Math.PI * b + d)) * Math.log((Math.PI * b) / d + 1) : lambda / (0.457 * b + d)
  // Per m² of floor, perimeter over area is 2/b.
  const periodic = ISO_SWING * lambda * (2 / b) * Math.exp(-z / penetration) * Math.log(penetration / dt + 1)
  return { uValue, swing: Math.min(1, periodic / uValue) }
}

/** Soil temperature behind a surface: the yearly mean, plus what is left of the season's swing. */
export const soilTemperature = (yearMean: number, seasonAir: number, swing: number) => yearMean + swing * (seasonAir - yearMean)

function contact(room: number, element: SoilContact['element'], area: number, uOwn: number, s: { uValue: number; swing: number }, soil: SoilType, wallId?: string): SoilContact {
  const { lambda, capacity } = SOILS[soil]
  const own = 1 / uOwn
  const total = Math.max(1 / s.uValue, own + 0.02)
  // The storing layer sits against the wall, but never further out than halfway through the soil's resistance.
  const inner = own + Math.min(SOIL_LAYER / 2 / lambda, (total - own) / 2)
  return { room, element, wallId, area, uValue: 1 / total, swing: s.swing, kRoom: area / inner, kDeep: area / (total - inner), capacity: capacity * SOIL_LAYER * area }
}

/** Insulation of a basement's floor slab: its own, or the same as the house's ground floor. */
export const basementFloorU = (house: House, level: Level) => level.floorU ?? house.building.floorU
/** Between a level and the level below it. */
export const floorBelowU = (house: House, below: Level) => (below.basement && below.ceilingU) || house.building.interFloorU

/** Every surface of the house that lies against soil, except ground floors at garden level. */
export function soilContacts(house: House, rooms: Room[]): SoilContact[] {
  const soil = house.building.soil
  const walls = new Map(house.walls.map((w) => [w.id, w]))
  const out: SoilContact[] = []
  for (const level of house.levels) {
    const mine = rooms.filter((r) => r.levelId === level.id)
    let dt = Infinity
    if (level.basement) {
      // The floor is one slab for the whole basement: its size and edge decide how well the soil insulates it.
      let edge = 0
      let sunk = 0
      let thick = 0
      let area = 0
      for (const r of mine) {
        area += r.groundArea
        for (const c of r.exterior) {
          if (c.kind !== 'wall' || !c.length || c.boundary === 'neighbour') continue
          edge += c.length
          thick += c.length * (walls.get(c.wallId)?.thickness ?? 0.3)
          if (c.boundary === 'ground') sunk += c.length * basementDepth(level)
        }
      }
      if (area > 0) {
        const u = basementFloorU(house, level)
        dt = (edge ? thick / edge : 0.3) + SOILS[soil].lambda / u
        const f = soilFloor(dt, edge ? sunk / edge : basementDepth(level), area / (0.5 * Math.max(edge, 0.1)), soil)
        for (const r of mine) if (r.groundArea > 0) out.push(contact(r.index, 'floor', r.groundArea, u, f, soil))
      }
    }
    const z = level.basement ? basementDepth(level) : level.height
    for (const r of mine)
      for (const c of r.exterior)
        if (c.boundary === 'ground' && c.area > 0) out.push(contact(r.index, 'walls', c.area, c.uValue, soilWall(c.uValue, z, soil, dt), soil, c.wallId))
  }
  return out
}
