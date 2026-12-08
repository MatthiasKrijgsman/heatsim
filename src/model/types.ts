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

/** What lies on the far side of an exterior surface. */
export type Boundary = 'outside' | 'neighbour' | 'unheated'

export interface Wall {
  id: string
  levelId: string
  /** for walls on the edge of the building: outside air, a heated neighbour (party wall) or an unheated space */
  exposure: Boundary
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
  /** windows: total solar energy transmittance of the glazing (0–1) */
  gValue: number
  /** windows: depth of a horizontal overhang (canopy, balcony, brise-soleil) above the window, metres */
  overhang: number
  /** windows: height of that overhang above the top of the window, metres */
  overhangGap: number
  /** windows: share of sunlight blocked by blinds, screens or nearby obstructions (0–1) */
  shading: number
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
  /** mixing valve: highest water temperature sent into underfloor loops (°C) */
  ufhMaxFlow: number
}

export type FloorCovering = 'tile' | 'wood' | 'carpet'

/** Underfloor heating in one room: pipes in a screed (wet) or in panels under the floor (dry). */
export interface UnderfloorSettings {
  enabled: boolean
  /** pipe spacing, mm (closer = more output per m²) */
  pipeSpacing: number
  covering: FloorCovering
  /** share of the floor area with pipes (0–1) */
  coverage: number
  /** wet: pipes in ~65 mm screed (slow, lots of storage); dry: low-mass panels (fast) */
  system: 'wet' | 'dry'
}

/** A named anchor point. The room on its level that contains it takes its name and overrides. */
export interface RoomTag {
  id: string
  levelId: string
  position: Vec2
  name: string
  /** optional per-room setpoint override (°C) */
  setpoint?: number
  /** optional underfloor heating in this room */
  ufh?: UnderfloorSettings
}

export type VentilationType = 'natural' | 'exhaust' | 'balanced'

export interface VentilationSettings {
  /** natural: trickle vents/grilles; exhaust: mechanical extract; balanced: supply + extract with heat recovery */
  type: VentilationType
  /** designed ventilation rate, air changes per hour */
  rate: number
  /** balanced only: share of extract-air heat returned to the supply air (0–1) */
  heatRecovery: number
  /** fan electricity per unit of airflow, W per m³/h (mechanical systems) */
  specificFanPower: number
}

export type RoofType = 'flat' | 'gable' | 'hip' | 'shed'

export interface RoofSettings {
  type: RoofType
  /** degrees */
  pitch: number
  /** direction of the ridge in plan: along x, along y, or along the longer side */
  ridge: 'auto' | 'x' | 'y'
  /** how far the roof sticks out past the walls, metres (also shades top-floor windows) */
  eaves: number
  /** slope: rooms go up into the roof (heated attic); ceiling: insulated top-floor ceiling with a cold loft */
  insulation: 'slope' | 'ceiling'
}

/**
 * One rectangular piece of roof, drawn on top of a floor. Overlapping
 * sections make L-shapes and combined roofs; floor areas without a section
 * above them have a flat roof.
 */
export interface RoofSection {
  id: string
  /** the floor this roof sits on (its base is the top of that floor's walls) */
  levelId: string
  /** rectangle on the wall centre lines, plan coordinates */
  x0: number
  y0: number
  x1: number
  y1: number
  type: RoofType
  /** degrees */
  pitch: number
  ridge: 'auto' | 'x' | 'y'
  /** overhang past the walls, metres (also shades windows below) */
  eaves: number
  /** slope: heated attic under this roof; ceiling: insulated ceiling with a cold loft */
  insulation: 'slope' | 'ceiling'
  /** settings for the walls closing the roof: gable triangles at either end (a, b) and a shed roof's tall wall (high) */
  ends?: Partial<Record<RoofEndKey, RoofEndWall>>
}

/** a: gable end at the start of the ridge, b: at its end, high: the tall wall under a shed roof's high side */
export type RoofEndKey = 'a' | 'b' | 'high'

export interface RoofEndWall {
  exposure: Boundary
  /** W/(m²·K); when unset the gable matches the average outer wall of the floor below */
  uValue?: number
}

/** Home battery storing solar power for later use in the house and by the heat pump. */
export interface BatterySettings {
  enabled: boolean
  /** usable capacity, kWh */
  capacityKwh: number
  /** maximum charge/discharge power, kW */
  powerKw: number
  /** round-trip efficiency (0–1) */
  efficiency: number
  /** share of capacity kept in reserve and never discharged (0–1) */
  reserve: number
}

/** A rectangular block of PV modules lying on one face of a roof section. */
export interface PvArray {
  id: string
  roofId: string
  /** which face of the roof section (see roofFaces) */
  face: number
  /** lower-left corner of the array in the face's own coordinates (along the eaves, up the slope), metres */
  u: number
  v: number
  cols: number
  rows: number
  /** module long side up the slope (portrait) or along the eaves (landscape) */
  portrait: boolean
  /** peak power per module, W */
  moduleWp: number
  /** inverter, wiring, soiling and mismatch losses (0–1) */
  losses: number
  /** flat roofs: mounting tilt (degrees) and which roof edge the panels face (0–3) */
  flatTilt: number
  flatFacing: number
}

export interface BuildingSettings {
  /** W/(m²·K) — top of rooms with no room above */
  roofU: number
  /** W/(m²·K) — ground floor to ground, and upper floors overhanging outside air */
  floorU: number
  /** W/(m²·K) — between a room and the room directly above/below it */
  interFloorU: number
  /** what's under the lowest floor: ground, a heated apartment, an unheated space (garage, crawl space) or outside air */
  floorBoundary: 'ground' | Boundary
  /** what's above the top floor: the roof (outside), a heated apartment or an unheated loft */
  roofBoundary: Boundary
  /** defaults for newly drawn roof sections */
  roof: RoofSettings
  /** uncontrolled air leakage, air changes per hour */
  infiltration: number
  ventilation: VentilationSettings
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
  /** €/m³ of natural gas (how gas is billed) */
  gasPricePerM3: number
  /** energy content of the gas, kWh per m³ (upper/gross calorific value, as on the bill) */
  gasKwhPerM3: number
  /** site latitude, degrees north */
  latitude: number
  /** compass rotation of the plan: degrees clockwise from "up" to north */
  northAngle: number
  /** month the run starts in (1–12), sets the sun's path */
  month: number
  /** average cloud cover (0 clear – 1 overcast) */
  cloudCover: number
  /** buildings/trees on the horizon block direct sun below this altitude, degrees */
  horizonAngle: number
  /** temperature assumed in heated neighbouring dwellings, °C */
  neighbourTemp: number
  /** temperature assumed in unheated adjacent spaces (stairwell, garage, loft), °C */
  unheatedTemp: number
  schedule: HeatingSchedule
  /** climate normals used for the annual simulation */
  climateProfile: string
  /** shift applied to the profile's temperatures, K (e.g. +1 for a warmer future year) */
  climateOffset: number
  /** kg CO₂ per kWh of electricity */
  electricityCo2: number
  /** kg CO₂ per m³ of natural gas burned */
  gasCo2PerM3: number
  /** € received per kWh of PV electricity exported to the grid */
  feedInPrice: number
  /** household electricity use apart from heating (lighting, appliances), kWh per year */
  householdKwh: number
  /** what drives the Year view: typical climate profile or loaded real weather */
  climateSource: 'profile' | 'weather'
  /** real hourly weather (imported EPW file or downloaded), if loaded */
  weather: WeatherData | null
  /** drive the short run with the loaded weather instead of the design day */
  scenarioWeather: boolean
  /** day of the year (0 = 1 Jan) the short run starts on when using loaded weather */
  scenarioStartDay: number
}

/** One year of hourly weather (8760 values per series, starting 1 January 00:00). */
export interface WeatherData {
  name: string
  source: 'open-meteo' | 'epw'
  /** calendar year, or null for typical-year files (TMY) */
  year: number | null
  latitude: number
  longitude: number
  /** time zone of the series' clock, hours east of UTC (clock = UTC + timezone) */
  timezone: number
  /** air temperature, °C */
  temp: number[]
  /** global horizontal, direct normal and diffuse horizontal irradiance, W/m² (mean over the hour) */
  ghi: number[]
  dni: number[]
  dhi: number[]
  /** monthly ground temperature, °C, when the source provides it */
  ground?: number[]
}

export interface HeatingSchedule {
  enabled: boolean
  /** 24 entries, one per hour from 00:00: true = comfort (setpoint), false = setback */
  comfortHours: boolean[]
  /** how far the setpoint drops outside comfort hours, K */
  setback: number
}

export interface House {
  version: 5
  name: string
  levels: Level[]
  walls: Wall[]
  openings: Opening[]
  radiators: Radiator[]
  heatSources: HeatSource[]
  roomTags: RoomTag[]
  roofs: RoofSection[]
  pvArrays: PvArray[]
  battery: BatterySettings
  building: BuildingSettings
  simulation: SimulationSettings
}

export type ObjectKind = 'wall' | 'opening' | 'radiator' | 'heatSource' | 'room' | 'roof' | 'roofEnd' | 'pv'

export interface Selection {
  kind: ObjectKind
  /** object id, or for rooms the room key */
  id: string
}
