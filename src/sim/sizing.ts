import type { House } from '../model/types'
import { isElectricRadiator, makeHeatSource } from '../model/defaults'
import { sourceCapacity } from './physics'
import { buildNetwork, steadyLosses, type Fix } from './simulate'
import { detectZones } from './zones'

/** Outside temperature heating is sized for in the Netherlands, °C. */
const DESIGN_OUTSIDE = -7

/** Extra radiator size in starter houses, so rooms warm up again after a cooler night. */
const REHEAT = 1.4

/** Scale radiators so every heated room (or only `roomKey`) can cover its loss with a small margin. */
export function sizeRadiators(house: House, roomKey?: string, outside = house.simulation.outsideMean, margin = 1.1): House {
  const at: House = { ...house, simulation: { ...house.simulation, outsideMean: outside } }
  const rooms = detectZones(at).rooms
  const { losses } = steadyLosses(at, buildNetwork(at, rooms))
  const factor = new Map<string, number>()
  rooms.forEach((r, i) => {
    if (!r.heated || (roomKey && r.key !== roomKey)) return
    const l = losses[i]
    const need = l.total * margin - l.ufhCapacity
    if (l.radiatorCapacity > 0) for (const id of r.radiatorIds) factor.set(id, need / l.radiatorCapacity)
  })
  if (!factor.size) return house
  return {
    ...house,
    radiators: house.radiators.map((r) => {
      const f = factor.get(r.id)
      if (f === undefined || (roomKey && f <= 1)) return r
      const ratedOutput = Math.max(300, Math.ceil((r.ratedOutput * f) / 50) * 50)
      if (isElectricRadiator(r)) return { ...r, ratedOutput }
      // Bigger radiators get longer, up to what still fits on most walls.
      return { ...r, ratedOutput, width: Math.round(Math.max(0.5, Math.min(2, Math.max(r.width, ratedOutput / 1900))) * 10) / 10 }
    }),
  }
}

/** Enlarge the radiators of every room that still falls short at this outside temperature. */
function growRadiators(house: House, outside: number): House {
  return detectZones(house).rooms.reduce((h, r) => sizeRadiators(h, r.key, outside, REHEAT), house)
}

/** Radiators and heat source sized for a cold winter day (used for starter houses). */
export function sizeHeating(house: House): House {
  // With weather-compensated water, a mild day can ask more of the radiators than a cold one.
  const cold = sizeRadiators(house, undefined, DESIGN_OUTSIDE, REHEAT)
  const h = growRadiators(cold, house.simulation.outsideMean)
  const at: House = { ...h, simulation: { ...h.simulation, outsideMean: DESIGN_OUTSIDE } }
  const { totals } = steadyLosses(at, buildNetwork(at, detectZones(at).rooms))
  return {
    ...h,
    heatSources: h.heatSources.map((s) => {
      if (s.type !== 'heatpump' && s.type !== 'groundhp') return s
      return { ...s, capacity: Math.max(3000, Math.ceil(((s.capacity * totals.total * 1.1) / sourceCapacity(s, DESIGN_OUTSIDE)) / 500) * 500) }
    }),
  }
}

/** Carry out the repair offered with a warning. `select` fixes only open something and leave the house alone. */
export function applyFix(house: House, fix: Fix): House {
  switch (fix.kind) {
    case 'sizeRadiators':
      return sizeRadiators(house, fix.room)
    case 'addSource': {
      const rooms = detectZones(house).rooms
      const room = rooms.find((r) => r.type === 'storage' || r.type === 'garage') ?? rooms[0]
      if (!room) return house
      return { ...house, heatSources: [makeHeatSource(room.levelId, { x: room.label.x + 0.5, y: room.label.y + 0.5 })] }
    }
    case 'sizeSource':
      return { ...house, heatSources: house.heatSources.map((s, i) => (i ? s : { ...s, capacity: Math.max(s.capacity, fix.watts) })) }
    case 'unheated': {
      const room = detectZones(house).rooms.find((r) => r.key === fix.room)
      if (!room) return house
      const tag = room.tagId && house.roomTags.find((t) => t.id === room.tagId)
      return tag
        ? { ...house, roomTags: house.roomTags.map((t) => (t.id === tag.id ? { ...t, heated: false } : t)) }
        : { ...house, roomTags: [...house.roomTags, { id: `t${Date.now().toString(36)}`, levelId: room.levelId, position: { ...room.label }, name: room.name, heated: false }] }
    }
    case 'select':
      return house
  }
}
