import type { BuildingSettings, HeatSource, HeatSourceType, House, Radiator, SimulationSettings, Vec2, Wall } from './types'
import { uid } from './geometry'

export const DEFAULT_BUILDING: BuildingSettings = {
  wallHeight: 2.6,
  roofU: 0.25,
  floorU: 0.3,
  airChanges: 0.6,
  thermalMass: 165,
  internalGains: 3,
  newWallThickness: 0.3,
  newWallU: 0.35,
}

export const DEFAULT_SIMULATION: SimulationSettings = {
  outsideMean: 2,
  outsideSwing: 3,
  groundTemp: 10,
  setpoint: 20,
  durationHours: 48,
  electricityPrice: 0.3,
  gasPrice: 0.12,
}

/** Presets shown in the wall inspector. */
export const WALL_PRESETS: { label: string; uValue: number; thickness: number }[] = [
  { label: 'Solid brick (uninsulated)', uValue: 2.0, thickness: 0.22 },
  { label: 'Cavity, unfilled', uValue: 1.5, thickness: 0.28 },
  { label: 'Cavity, insulated', uValue: 0.55, thickness: 0.3 },
  { label: 'Modern insulated', uValue: 0.25, thickness: 0.35 },
  { label: 'Passive house', uValue: 0.12, thickness: 0.45 },
  { label: 'Interior partition', uValue: 1.8, thickness: 0.12 },
]

export const THERMAL_MASS_PRESETS: { label: string; value: number }[] = [
  { label: 'Very light', value: 80 },
  { label: 'Light', value: 110 },
  { label: 'Medium', value: 165 },
  { label: 'Heavy', value: 260 },
  { label: 'Very heavy', value: 370 },
]

export function makeWall(a: Vec2, b: Vec2, building: BuildingSettings, overrides: Partial<Wall> = {}): Wall {
  return {
    id: uid('w'),
    a: { ...a },
    b: { ...b },
    thickness: building.newWallThickness,
    uValue: building.newWallU,
    ...overrides,
  }
}

export function makeRadiator(position: Vec2, angle: number): Radiator {
  return { id: uid('r'), position, angle, width: 1.0, height: 0.6, ratedOutput: 1500 }
}

export function makeHeatSource(position: Vec2, type: HeatSourceType = 'heatpump'): HeatSource {
  return {
    id: uid('h'),
    type,
    position,
    capacity: type === 'heatpump' ? 6000 : 24000,
    flowControl: 'weather',
    flowTemp: type === 'heatpump' ? 45 : 70,
    designOutsideTemp: -10,
    systemDeltaT: type === 'heatpump' ? 5 : 15,
    carnotEfficiency: 0.5,
    boilerEfficiency: 0.88,
  }
}

/** A small three-room bungalow so the app opens with something to look at. */
export function sampleHouse(): House {
  const building = { ...DEFAULT_BUILDING }
  const p = (x: number, y: number): Vec2 => ({ x: x - 5, y: y - 4 })
  const ext = (a: Vec2, b: Vec2) => makeWall(a, b, building)
  const int = (a: Vec2, b: Vec2) => makeWall(a, b, building, { thickness: 0.12, uValue: 1.8 })
  const walls: Wall[] = [
    ext(p(0, 0), p(10, 0)),
    ext(p(10, 0), p(10, 8)),
    ext(p(10, 8), p(0, 8)),
    ext(p(0, 8), p(0, 0)),
    int(p(6, 0), p(6, 8)),
    int(p(6, 4.5), p(10, 4.5)),
  ]
  const inset = 0.15 + 0.06
  const radiators: Radiator[] = [
    { ...makeRadiator(p(2, inset), 0), width: 1.4, ratedOutput: 2200 },
    { ...makeRadiator(p(3, 8 - inset), 0), width: 1.4, ratedOutput: 2200 },
    { ...makeRadiator(p(8, inset), 0), width: 1.0, ratedOutput: 1500 },
    { ...makeRadiator(p(10 - inset, 6.25), Math.PI / 2), width: 1.0, ratedOutput: 1400 },
  ]
  return {
    version: 1,
    name: 'Sample bungalow',
    walls,
    radiators,
    heatSources: [{ ...makeHeatSource(p(6.6, 7.3), 'heatpump'), flowTemp: 50 }],
    roomTags: [
      { id: uid('t'), position: p(3, 4), name: 'Living room' },
      { id: uid('t'), position: p(8, 2.25), name: 'Bedroom', setpoint: 18 },
      { id: uid('t'), position: p(8, 6.25), name: 'Kitchen' },
    ],
    building,
    simulation: { ...DEFAULT_SIMULATION },
  }
}

export function emptyHouse(): House {
  return {
    version: 1,
    name: 'Untitled house',
    walls: [],
    radiators: [],
    heatSources: [],
    roomTags: [],
    building: { ...DEFAULT_BUILDING },
    simulation: { ...DEFAULT_SIMULATION },
  }
}
