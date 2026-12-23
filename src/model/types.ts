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
  /** below ground: its floor lies on soil, and so do its walls marked as standing against soil */
  basement?: boolean
  /** basement: how far its floor lies below the garden, metres (at most its height; less leaves it sticking out) */
  depth?: number
  /** basement: U-value of the floor slab without the soil, W/(m²·K) */
  floorU?: number
  /** basement: U-value of the floor between it and the rooms above, W/(m²·K) */
  ceilingU?: number
  /** plan image to trace over (photo or scan of a floor plan) */
  underlay?: Underlay
}

/** A floor-plan image lying under a storey's grid. */
export interface Underlay {
  /** data URL (scaled down on import) */
  src: string
  /** image size, pixels */
  px: number
  py: number
  /** metres per pixel */
  scale: number
  /** plan position of the image centre */
  x: number
  y: number
  opacity: number
  visible: boolean
}

/** One layer of a wall's build-up, from inside to outside. */
export interface WallLayer {
  /** key into MATERIALS */
  material: string
  /** metres */
  thickness: number
}

/** What lies on the far side of an exterior surface. */
export type Boundary = 'outside' | 'neighbour' | 'unheated' | 'ground'

/** Kinds of soil with the thermal properties of EN ISO 13370. */
export type SoilType = 'clay' | 'sand' | 'rock'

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
  /** build-up the U-value and thickness were calculated from, inside to outside */
  layers?: WallLayer[]
  /** not a real wall: splits an open-plan space into two zones that share air freely */
  open?: boolean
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
  /** windows and glass doors: total solar energy transmittance of the glazing (0–1) */
  gValue: number
  /** windows: depth of a horizontal overhang (canopy, balcony, brise-soleil) above the window, metres */
  overhang: number
  /** windows: height of that overhang above the top of the window, metres */
  overhangGap: number
  /** windows: share of sunlight blocked by blinds, screens or nearby obstructions (0–1) */
  shading: number
  /** windows: an outside screen that lowers itself when the sun would overheat the room */
  autoScreen?: boolean
}

/** panel: water radiator; fan: water with fans for low temperatures; electric and infrared: mains-powered. */
export type RadiatorKind = 'panel' | 'fan' | 'electric' | 'infrared'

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
  /** rated output in W at ΔT50 (EN 442); electric kinds: heating power in W */
  ratedOutput: number
  kind: RadiatorKind
}

export type HeatSourceType = 'heatpump' | 'groundhp' | 'hybrid' | 'gasboiler' | 'district' | 'electric'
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
  /** hybrid: output of the boiler half, W */
  boilerCapacity: number
  /** hybrid: run whichever is cheaper right now, or switch at a fixed outside temperature */
  hybridMode: 'cost' | 'temperature'
  /** hybrid, temperature mode: the boiler takes over below this outside temperature (°C) */
  bivalentTemp: number
  /** heat pumps: cool the house through floor, wall or ceiling loops in summer */
  cooling: boolean
  /** water in a buffer tank between heat pump and heating circuit, litres (0 = none) */
  bufferLitres: number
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
  /** which surface carries the pipes */
  surface: 'floor' | 'wall' | 'ceiling'
}

export type RoomType = 'living' | 'kitchen' | 'bedroom' | 'bathroom' | 'office' | 'hall' | 'attic' | 'garage' | 'storage' | 'conservatory'

/** Ventilation of one room when it differs from the house: its own rate, or a wall unit with heat recovery. */
export interface RoomVentilation {
  /** air changes per hour */
  rate: number
  /** single-room heat recovery unit: share of heat returned (0 = none) */
  heatRecovery: number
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
  type?: RoomType
  /** false: the room is left to float (garage, storage) and does not count as too cold */
  heated?: boolean
  /** own comfort hours (24 entries); the house schedule applies when unset */
  comfortHours?: boolean[]
  vent?: RoomVentilation
  /** the room has a glass roof (conservatory) */
  glassRoof?: boolean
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

export type RoofType = 'flat' | 'gable' | 'hip' | 'shed' | 'mansard'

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
  /** how far the roof starts below the top of the floor's walls, metres: rooms under it get low side walls and sloped ceilings */
  drop?: number
  /** gable and hip: width of a flat top where the ridge would be, metres */
  flatTop?: number
  /** gable: share of the height at either end of the ridge that slopes back instead of being wall (0–1) */
  halfHip?: { a?: number; b?: number }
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
  /** solar: store surplus sun only; price: also charge from the grid in the cheapest hours */
  strategy: 'solar' | 'price'
}

/** A window lying in a roof slope. */
export interface RoofWindow {
  id: string
  roofId: string
  face: number
  /** lower-left corner in the face's coordinates, metres */
  u: number
  v: number
  width: number
  height: number
  uValue: number
  gValue: number
  shading: number
  autoScreen?: boolean
}

/** A flat-roofed box on a roof slope with a window in its front. */
export interface Dormer {
  id: string
  roofId: string
  face: number
  /** left end of the front along the eaves, and its distance up the slope, metres */
  u: number
  v: number
  width: number
  /** height of the front wall above the slope, metres */
  height: number
  /** front, sides and roof, W/(m²·K) */
  uValue: number
  /** share of the front that is glass (0–1) */
  glazing: number
  windowU: number
  gValue: number
}

/** An opening in the ceiling to the floor above: warm air rises through it. */
export interface Stairwell {
  id: string
  /** the lower of the two floors it joins */
  levelId: string
  kind: 'stairs' | 'open'
  x0: number
  y0: number
  x1: number
  y1: number
}

/** Something outside that casts shade on the house. */
export interface Obstacle {
  id: string
  kind: 'tree' | 'building'
  position: Vec2
  /** metres; a tree uses width as its crown diameter */
  width: number
  depth: number
  height: number
}

export type DeviceKind = 'airco' | 'stove' | 'tank' | 'charger'

interface DeviceBase {
  id: string
  levelId: string
  position: Vec2
}

/** Split air conditioner: an air-to-air heat pump for one room. */
export interface Airco extends DeviceBase {
  kind: 'airco'
  /** cooling and heating output, W */
  coolW: number
  heatW: number
  heats: boolean
  cools: boolean
  /** share of the Carnot COP reached */
  carnotEfficiency: number
}

/** Wood or pellet stove, lit during fixed hours on cold days. */
export interface Stove extends DeviceBase {
  kind: 'stove'
  fuel: 'wood' | 'pellet'
  /** heat into the room, W */
  power: number
  efficiency: number
  from: number
  to: number
  /** only lit when it is colder than this outside, °C */
  below: number
  /** €/kg */
  fuelPrice: number
}

export type HotWaterSource = 'main' | 'heatpump' | 'electric' | 'combi'

/** Hot water for taps and showers. */
export interface HotWaterTank extends DeviceBase {
  kind: 'tank'
  /** main: the house's heat source; heatpump: own heat pump; electric: immersion heater; combi: gas, no storage */
  source: HotWaterSource
  litres: number
  /** storage temperature, °C */
  temp: number
  people: number
  /** litres at 40 °C per person per day */
  litresPerPerson: number
  /** when to heat: any time, when solar power is left over, or in the cheapest hours */
  timing: 'anytime' | 'solar' | 'cheap'
  /** solar collectors feeding the tank, m² (0 = none), and how they lie */
  collectorArea: number
  collectorTilt: number
  /** compass direction, degrees (180 = south) */
  collectorFacing: number
}

/** Charging point for an electric car. */
export interface Charger extends DeviceBase {
  kind: 'charger'
  powerKw: number
  kmPerDay: number
  /** kWh per 100 km */
  consumption: number
  /** hour the car comes home and leaves again */
  arrives: number
  leaves: number
  timing: 'anytime' | 'solar' | 'cheap'
}

export type Device = Airco | Stove | HotWaterTank | Charger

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
  /** what the ground around a basement is made of */
  soil: SoilType
  /** defaults for newly drawn roof sections */
  roof: RoofSettings
  /** uncontrolled air leakage, air changes per hour */
  infiltration: number
  ventilation: VentilationSettings
  /** effective internal heat capacity, kJ/(m²·K) of floor area (ISO 13790 classes) */
  thermalMass: number
  /** what people do when it gets warm */
  summer: SummerSettings
  /** internal heat gains from people/appliances, W/m² */
  internalGains: number
  /** defaults applied to newly drawn walls */
  newWallThickness: number
  newWallU: number
}

export interface SummerSettings {
  /** windows are opened when a room is warm and it is cooler outside */
  openWindows: boolean
  /** every window has an outside screen that lowers itself */
  autoScreens: boolean
  /** room temperature above which windows open and screens lower, °C */
  comfortMax: number
  /** thermostat for air conditioning and floor cooling, °C */
  coolSetpoint: number
}

/** A year of Dutch market prices, before tax and supplier costs. */
export interface PriceData {
  name: string
  source: string
  year: number | null
  /** hourly electricity price, €/kWh (8760 values from 1 January 00:00, clock time) */
  elec?: number[]
  /** daily gas price, €/m³ (365 values) */
  gas?: number[]
}

/** How the electricity and gas bill is calculated. */
export interface TariffSettings {
  /** fixed: one price; daynight: cheaper at night and at weekends; market: the loaded price data */
  mode: 'fixed' | 'daynight' | 'market'
  /** daynight: off-peak electricity price, €/kWh */
  offPeakPrice: number
  data: PriceData | null
  /** market: energy tax and supplier fee on top of the market price, excluding VAT */
  elecSurcharge: number
  gasSurcharge: number
  /** market: supplier's fee kept from every exported kWh, € */
  exportFee: number
  /** VAT, 0–1 */
  vat: number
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
  tariff: TariffSettings
  /** district heating: € and kg CO₂ per GJ */
  districtPrice: number
  districtCo2: number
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
  /** smart thermostat: start early enough to be warm when comfort hours begin */
  preheat: boolean
}

export interface House {
  version: 7
  name: string
  levels: Level[]
  walls: Wall[]
  openings: Opening[]
  radiators: Radiator[]
  heatSources: HeatSource[]
  roomTags: RoomTag[]
  roofs: RoofSection[]
  pvArrays: PvArray[]
  roofWindows: RoofWindow[]
  dormers: Dormer[]
  stairwells: Stairwell[]
  obstacles: Obstacle[]
  devices: Device[]
  battery: BatterySettings
  /** purchase price and subsidy per upgrade, where the user changed them, € */
  upgradeCosts: Record<string, { cost: number; subsidy: number }>
  building: BuildingSettings
  simulation: SimulationSettings
}

export type ObjectKind = 'wall' | 'opening' | 'radiator' | 'heatSource' | 'room' | 'roof' | 'roofEnd' | 'pv' | 'roofWindow' | 'dormer' | 'stairwell' | 'obstacle' | 'device'

export interface Selection {
  kind: ObjectKind
  /** object id, or for rooms the room key */
  id: string
}
