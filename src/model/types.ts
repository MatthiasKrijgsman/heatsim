/**
 * Core data model. Everything the user edits lives in `House`, which is what
 * gets persisted, undone/redone and fed into the simulation.
 *
 * Plan coordinates are metres. `Vec2.y` in the plan maps to world Z in 3D;
 * a level's elevation maps to world Y.
 */

export interface Vec2 {
  x: number
  y: number
}

/** A storey. Levels are stacked in array order: index 0 is the ground floor. */
export interface Level {
  id: string
  name: string
  /** floor-to-floor height, metres (also the wall height on this level) */
  height: number
}

export interface Wall {
  id: string
  levelId: string
  a: Vec2
  b: Vec2
  /** metres */
  thickness: number
  /** W/(m²·K) */
  uValue: number
}

export type OpeningKind = 'window' | 'door'

/** A window or door cut into a wall. Lives on its wall and moves with it. */
export interface Opening {
  id: string
  wallId: string
  kind: OpeningKind
  /** distance from wall.a to the opening centre, metres */
  offset: number
  /** metres */
  width: number
  /** metres */
  height: number
  /** bottom of the opening above the floor, metres (0 for doors) */
  sill: number
  /** W/(m²·K) */
  uValue: number
}

export interface Radiator {
  id: string
  levelId: string
  /** centre of the radiator, just in front of the wall face */
  position: Vec2
  /** direction along the wall, radians (plan space) */
  angle: number
  /** metres */
  width: number
  /** metres */
  height: number
  /** rated output in W at ΔT50 (EN 442) */
  ratedOutput: number
}

export type HeatSourceType = 'heatpump' | 'gasboiler'
export type FlowControl = 'fixed' | 'weather'

export interface HeatSource {
  id: string
  levelId: string
  type: HeatSourceType
  position: Vec2
  /** nominal thermal capacity in W */
  capacity: number
  flowControl: FlowControl
  /** flow temperature used in fixed mode, or at design outside temp in weather mode (°C) */
  flowTemp: number
  /** outside temperature at which the weather curve reaches `flowTemp` (°C) */
  designOutsideTemp: number
  /** flow–return temperature difference (K) */
  systemDeltaT: number
  /** heat pump: fraction of Carnot COP achieved (0–1) */
  carnotEfficiency: number
  /** gas boiler: efficiency when not condensing (0–1) */
  boilerEfficiency: number
}

/** A named anchor point. The room on its level that contains it takes its name and overrides. */
export interface RoomTag {
  id: string
  levelId: string
  position: Vec2
  name: string
  /** optional per-room setpoint override (°C) */
  setpoint?: number
}

export interface BuildingSettings {
  /** W/(m²·K) — top of rooms with no room above */
  roofU: number
  /** W/(m²·K) — ground floor to ground, and upper floors overhanging outside air */
  floorU: number
  /** W/(m²·K) — between a room and the room directly above/below it */
  interFloorU: number
  /** air changes per hour (infiltration + ventilation) */
  airChanges: number
  /** effective internal heat capacity, kJ/(m²·K) of floor area (ISO 13790 classes) */
  thermalMass: number
  /** internal heat gains from people/appliances, W/m² */
  internalGains: number
  /** defaults applied to newly drawn walls */
  newWallThickness: number
  newWallU: number
}

export interface SimulationSettings {
  /** daily mean outside temperature, °C */
  outsideMean: number
  /** ± swing around the mean over a day, K */
  outsideSwing: number
  /** ground temperature under the floor, °C */
  groundTemp: number
  /** thermostat setpoint, °C (also the starting indoor temperature) */
  setpoint: number
  /** simulated duration in hours */
  durationHours: number
  /** €/kWh */
  electricityPrice: number
  /** €/kWh (gas, by energy content) */
  gasPrice: number
}

export interface House {
  version: 2
  name: string
  levels: Level[]
  walls: Wall[]
  openings: Opening[]
  radiators: Radiator[]
  heatSources: HeatSource[]
  roomTags: RoomTag[]
  building: BuildingSettings
  simulation: SimulationSettings
}

export type ObjectKind = 'wall' | 'opening' | 'radiator' | 'heatSource' | 'room'

export interface Selection {
  kind: ObjectKind
  /** object id, or for rooms the room key */
  id: string
}
