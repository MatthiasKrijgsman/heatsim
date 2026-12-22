import type {
  BuildingSettings,
  HeatSource,
  HeatSourceType,
  House,
  Level,
  Opening,
  OpeningKind,
  Radiator,
  SimulationSettings,
  SoilType,
  FloorCovering,
  UnderfloorSettings,
  PvArray,
  BatterySettings,
  RoofWindow,
  Dormer,
  Obstacle,
  Stairwell,
  Device,
  DeviceKind,
  RadiatorKind,
  RoomType,
  TariffSettings,
  SummerSettings,
  Vec2,
  Wall,
} from './types'
import { uid } from './geometry'
import { sectionOverLevel } from './roof'

export const DEFAULT_LEVEL_HEIGHT = 2.7

export const DEFAULT_SUMMER: SummerSettings = { openWindows: true, autoScreens: false, comfortMax: 23, coolSetpoint: 24.5 }

/** Surcharges are the Dutch 2026 energy tax for small users plus about 2 cents (power) or 6 cents (gas) for the supplier, before VAT. */
export const DEFAULT_TARIFF: TariffSettings = {
  mode: 'fixed',
  offPeakPrice: 0.26,
  data: null,
  elecSurcharge: 0.112,
  gasSurcharge: 0.661,
  exportFee: 0.01,
  vat: 0.21,
}

export const DEFAULT_BUILDING: BuildingSettings = {
  roofU: 0.25,
  floorU: 0.3,
  interFloorU: 1.5,
  floorBoundary: 'ground',
  roofBoundary: 'outside',
  soil: 'sand',
  roof: { type: 'flat', pitch: 35, ridge: 'auto', eaves: 0.3, insulation: 'slope' },
  infiltration: 0.3,
  ventilation: { type: 'natural', rate: 0.4, heatRecovery: 0.85, specificFanPower: 0.15 },
  thermalMass: 165,
  summer: DEFAULT_SUMMER,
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
  gasPricePerM3: 1.2,
  gasKwhPerM3: 9.77,
  latitude: 52,
  northAngle: 0,
  month: 1,
  cloudCover: 0.6,
  horizonAngle: 10,
  neighbourTemp: 19,
  unheatedTemp: 10,
  schedule: {
    enabled: false,
    comfortHours: Array.from({ length: 24 }, (_, h) => h >= 7 && h < 23),
    setback: 3,
    preheat: false,
  },
  tariff: DEFAULT_TARIFF,
  districtPrice: 40,
  districtCo2: 25,
  climateProfile: 'debilt',
  climateOffset: 0,
  electricityCo2: 0.3,
  gasCo2PerM3: 1.78,
  feedInPrice: 0.05,
  householdKwh: 2500,
  climateSource: 'profile',
  weather: null,
  scenarioWeather: false,
  scenarioStartDay: 15,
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

export const WINDOW_PRESETS: { label: string; uValue: number; gValue: number }[] = [
  { label: 'Single glazing', uValue: 5.1, gValue: 0.85 },
  { label: 'Double glazing (old)', uValue: 2.9, gValue: 0.75 },
  { label: 'HR++ double glazing', uValue: 1.3, gValue: 0.6 },
  { label: 'Triple glazing', uValue: 0.8, gValue: 0.5 },
  { label: 'Solar control glazing', uValue: 1.1, gValue: 0.35 },
]

export const VENTILATION_PRESETS: Record<'natural' | 'exhaust' | 'balanced', { rate: number; specificFanPower: number; heatRecovery: number }> = {
  natural: { rate: 0.4, specificFanPower: 0, heatRecovery: 0 },
  exhaust: { rate: 0.5, specificFanPower: 0.15, heatRecovery: 0 },
  balanced: { rate: 0.5, specificFanPower: 0.3, heatRecovery: 0.85 },
}

export const DOOR_PRESETS: { label: string; uValue: number; gValue: number }[] = [
  { label: 'Interior door', uValue: 2.5, gValue: 0 },
  { label: 'Wooden door (old)', uValue: 3.0, gValue: 0 },
  { label: 'Insulated door', uValue: 1.4, gValue: 0 },
  { label: 'Passive house door', uValue: 0.8, gValue: 0 },
  { label: 'Glass door, HR++', uValue: 1.5, gValue: 0.5 },
  { label: 'Glass door, triple', uValue: 1.0, gValue: 0.42 },
]

export const DEFAULT_UFH: UnderfloorSettings = { enabled: true, pipeSpacing: 150, covering: 'tile', coverage: 0.9, system: 'wet', surface: 'floor' }

export const FLOOR_COVERINGS: { value: FloorCovering; label: string; resistance: number }[] = [
  { value: 'tile', label: 'Tile / stone', resistance: 0.02 },
  { value: 'wood', label: 'Wood / laminate', resistance: 0.08 },
  { value: 'carpet', label: 'Carpet', resistance: 0.15 },
]

export const DEFAULT_BATTERY: BatterySettings = { enabled: false, capacityKwh: 10, powerKw: 5, efficiency: 0.9, reserve: 0.1, strategy: 'solar' }

export function makePvArray(roofId: string, face: number, u: number, v: number): PvArray {
  return { id: uid('p'), roofId, face, u, v, cols: 6, rows: 2, portrait: true, moduleWp: 430, losses: 0.14, flatTilt: 15, flatFacing: 0 }
}

export const THERMAL_MASS_PRESETS: { label: string; value: number }[] = [
  { label: 'Very light', value: 80 },
  { label: 'Light', value: 110 },
  { label: 'Medium', value: 165 },
  { label: 'Heavy', value: 260 },
  { label: 'Very heavy', value: 370 },
]

export function makeLevel(name: string, height = DEFAULT_LEVEL_HEIGHT): Level {
  return { id: uid('l'), name, height }
}

export function makeWall(levelId: string, a: Vec2, b: Vec2, building: BuildingSettings, overrides: Partial<Wall> = {}): Wall {
  return {
    id: uid('w'),
    levelId,
    a: { ...a },
    b: { ...b },
    exposure: 'outside',
    thickness: building.newWallThickness,
    uValue: building.newWallU,
    ...overrides,
  }
}

export const OPENING_BASE = { overhang: 0, overhangGap: 0.2, shading: 0 }

export function makeOpening(kind: OpeningKind, wallId: string, offset: number, overrides: Partial<Opening> = {}): Opening {
  return kind === 'window'
    ? { ...OPENING_BASE, id: uid('o'), wallId, kind, offset, width: 1.2, height: 1.3, sill: 0.9, uValue: 1.3, gValue: 0.6, ...overrides }
    : { ...OPENING_BASE, id: uid('o'), wallId, kind, offset, width: 0.9, height: 2.1, sill: 0, uValue: 1.4, gValue: 0, ...overrides }
}

export function makeRadiator(levelId: string, position: Vec2, angle: number): Radiator {
  return { id: uid('r'), levelId, position, angle, width: 1.0, height: 0.6, ratedOutput: 1500, kind: 'panel' }
}

export const RADIATOR_KINDS: Record<RadiatorKind, { label: string; hint: string; ratedOutput: number; width: number; height: number }> = {
  panel: { label: 'Panel radiator', hint: 'Standard water radiator', ratedOutput: 1500, width: 1, height: 0.6 },
  fan: { label: 'Fan radiator', hint: 'Low-temperature radiator with small fans', ratedOutput: 3200, width: 1, height: 0.6 },
  electric: { label: 'Electric heater', hint: 'Plug-in or wall-mounted, no pipes', ratedOutput: 1500, width: 0.8, height: 0.45 },
  infrared: { label: 'Infrared panel', hint: 'Flat electric panel, no pipes', ratedOutput: 600, width: 0.6, height: 0.9 },
}

export const isElectricRadiator = (r: Pick<Radiator, 'kind'>) => r.kind === 'electric' || r.kind === 'infrared'

/** What each kind of heat source is called and starts out with. */
export const HEAT_SOURCES: Record<HeatSourceType, { label: string; hint: string; preset: Partial<HeatSource> }> = {
  heatpump: { label: 'Heat pump', hint: 'All-electric, takes heat from outside air', preset: { capacity: 6000, flowTemp: 45, systemDeltaT: 5, carnotEfficiency: 0.5 } },
  groundhp: { label: 'Ground heat pump', hint: 'Takes heat from the ground, can cool for almost nothing', preset: { capacity: 6000, flowTemp: 40, systemDeltaT: 5, carnotEfficiency: 0.52 } },
  hybrid: { label: 'Hybrid heat pump', hint: 'Small heat pump with a gas boiler for cold days', preset: { capacity: 4500, boilerCapacity: 20000, flowTemp: 55, systemDeltaT: 7, carnotEfficiency: 0.47 } },
  gasboiler: { label: 'Gas boiler', hint: 'Condensing boiler', preset: { capacity: 24000, flowTemp: 70, systemDeltaT: 15 } },
  district: { label: 'District heating', hint: 'Heat from a network, billed per GJ', preset: { capacity: 15000, flowTemp: 65, systemDeltaT: 20 } },
  electric: { label: 'Electric boiler', hint: 'Heats water with electricity directly', preset: { capacity: 9000, flowTemp: 55, systemDeltaT: 10 } },
}

export const usesHeatPump = (t: HeatSourceType) => t === 'heatpump' || t === 'groundhp' || t === 'hybrid'
export const usesGas = (t: HeatSourceType) => t === 'gasboiler' || t === 'hybrid'

export function makeHeatSource(levelId: string, position: Vec2, type: HeatSourceType = 'heatpump'): HeatSource {
  return {
    id: uid('h'),
    levelId,
    type,
    position,
    capacity: 6000,
    flowControl: 'weather',
    flowTemp: 45,
    designOutsideTemp: -10,
    systemDeltaT: 5,
    carnotEfficiency: 0.5,
    boilerEfficiency: 0.88,
    ufhMaxFlow: 40,
    boilerCapacity: 20000,
    hybridMode: 'cost',
    bivalentTemp: 4,
    cooling: false,
    bufferLitres: 0,
    ...HEAT_SOURCES[type].preset,
  }
}

export function makeDevice(kind: DeviceKind, levelId: string, position: Vec2): Device {
  const base = { id: uid('d'), levelId, position }
  switch (kind) {
    case 'airco':
      return { ...base, kind, coolW: 3500, heatW: 4000, heats: true, cools: true, carnotEfficiency: 0.42 }
    case 'stove':
      return { ...base, kind, fuel: 'pellet', power: 5000, efficiency: 0.87, from: 18, to: 22, below: 8, fuelPrice: 0.45 }
    case 'tank':
      return {
        ...base, kind, source: 'main', litres: 200, temp: 55, people: 3, litresPerPerson: 50, timing: 'anytime',
        collectorArea: 0, collectorTilt: 40, collectorFacing: 180,
      }
    case 'charger':
      return { ...base, kind, powerKw: 7.4, kmPerDay: 35, consumption: 18, arrives: 18, leaves: 8, timing: 'anytime' }
  }
}

export const DEVICE_LABELS: Record<DeviceKind, string> = { airco: 'Air conditioner', stove: 'Stove', tank: 'Hot water', charger: 'Car charger' }

export function makeRoofWindow(roofId: string, face: number, u: number, v: number): RoofWindow {
  return { id: uid('y'), roofId, face, u, v, width: 0.94, height: 1.4, uValue: 1.3, gValue: 0.6, shading: 0 }
}

export function makeDormer(roofId: string, face: number, u: number, v: number): Dormer {
  return { id: uid('q'), roofId, face, u, v, width: 3, height: 1.6, uValue: 0.25, glazing: 0.6, windowU: 1.3, gValue: 0.6 }
}

export function makeObstacle(kind: Obstacle['kind'], position: Vec2): Obstacle {
  return kind === 'tree'
    ? { id: uid('b'), kind, position, width: 5, depth: 5, height: 9 }
    : { id: uid('b'), kind, position, width: 9, depth: 10, height: 9 }
}

export function makeStairwell(levelId: string, kind: Stairwell['kind'], a: Vec2, b: Vec2): Stairwell {
  return { id: uid('s'), levelId, kind, x0: Math.min(a.x, b.x), y0: Math.min(a.y, b.y), x1: Math.max(a.x, b.x), y1: Math.max(a.y, b.y) }
}

/** U-value used for an open division between two parts of one space: free air exchange, not a wall. */
export const OPEN_DIVISION_U = 40

export interface RoomTypeInfo {
  label: string
  /** °C; undefined follows the thermostat */
  setpoint?: number
  heated: boolean
  /** internal heat, as a multiple of the house figure */
  gains: number
}

export const ROOM_TYPES: Record<RoomType, RoomTypeInfo> = {
  living: { label: 'Living room', heated: true, gains: 1.3 },
  kitchen: { label: 'Kitchen', heated: true, gains: 1.8 },
  bedroom: { label: 'Bedroom', setpoint: 18, heated: true, gains: 0.7 },
  bathroom: { label: 'Bathroom', setpoint: 22, heated: true, gains: 1 },
  office: { label: 'Study', heated: true, gains: 1.3 },
  hall: { label: 'Hall', setpoint: 15, heated: true, gains: 0.3 },
  attic: { label: 'Attic', setpoint: 16, heated: true, gains: 0.3 },
  garage: { label: 'Garage', heated: false, gains: 0 },
  storage: { label: 'Storage', heated: false, gains: 0 },
  conservatory: { label: 'Conservatory', heated: false, gains: 0.2 },
}

/** EN ISO 13370: conductivity W/(m·K), heat capacity J/(m³·K), and how deep the yearly temperature wave reaches, m. */
export const SOILS: Record<SoilType, { label: string; lambda: number; capacity: number; penetration: number }> = {
  clay: { label: 'Clay or silt', lambda: 1.5, capacity: 3e6, penetration: 2.2 },
  sand: { label: 'Sand or gravel', lambda: 2, capacity: 2e6, penetration: 3.2 },
  rock: { label: 'Rock', lambda: 3.5, capacity: 2e6, penetration: 4.2 },
}

/** Thermal conductivity of common building materials, W/(m·K). */
export const MATERIALS: Record<string, { label: string; lambda: number; thickness: number; color: string }> = {
  brick: { label: 'Brick', lambda: 0.8, thickness: 0.1, color: '#c98263' },
  sandlime: { label: 'Sand-lime block', lambda: 1.0, thickness: 0.1, color: '#d5d0c4' },
  concrete: { label: 'Concrete', lambda: 1.8, thickness: 0.15, color: '#a9adb3' },
  aerated: { label: 'Aerated concrete', lambda: 0.16, thickness: 0.15, color: '#d9dde2' },
  timber: { label: 'Timber', lambda: 0.14, thickness: 0.02, color: '#d9b27c' },
  mineralwool: { label: 'Mineral wool', lambda: 0.035, thickness: 0.12, color: '#f0d876' },
  pir: { label: 'PIR board', lambda: 0.023, thickness: 0.1, color: '#f4c95d' },
  eps: { label: 'EPS (foam)', lambda: 0.034, thickness: 0.12, color: '#eef3f8' },
  woodfibre: { label: 'Wood fibre', lambda: 0.04, thickness: 0.1, color: '#b99767' },
  plasterboard: { label: 'Plasterboard', lambda: 0.25, thickness: 0.0125, color: '#eceae6' },
  plaster: { label: 'Plaster', lambda: 0.5, thickness: 0.01, color: '#f3f1ec' },
  cavity: { label: 'Air cavity', lambda: 0.22, thickness: 0.04, color: '#dcecf8' },
}

/** U-value of a build-up, with standard surface resistances for walls (0.13 inside, 0.04 outside). */
export function layersU(layers: { material: string; thickness: number }[]): number {
  const R = layers.reduce((a, l) => a + l.thickness / (MATERIALS[l.material]?.lambda ?? 1), 0.17)
  return Math.round((1 / R) * 1000) / 1000
}

/** A two-storey house so the app opens with something to look at. */
export function sampleHouse(): House {
  const building: BuildingSettings = { ...DEFAULT_BUILDING, roof: { ...DEFAULT_BUILDING.roof, type: 'gable', ridge: 'x', eaves: 0.5, insulation: 'ceiling' } }
  const ground = makeLevel('Ground floor')
  const first = makeLevel('First floor', 2.6)
  const p = (x: number, y: number): Vec2 => ({ x: x - 5, y: y - 4 })
  const walls: Wall[] = []
  const openings: Opening[] = []
  const ext = (level: string, a: Vec2, b: Vec2) => {
    const w = makeWall(level, a, b, building)
    walls.push(w)
    return w
  }
  const int = (level: string, a: Vec2, b: Vec2) => {
    const w = makeWall(level, a, b, building, { thickness: 0.12, uValue: 1.8 })
    walls.push(w)
    return w
  }
  const win = (w: Wall, offset: number, o: Partial<Opening> = {}) => openings.push(makeOpening('window', w.id, offset, o))
  const door = (w: Wall, offset: number, o: Partial<Opening> = {}) => openings.push(makeOpening('door', w.id, offset, o))

  // Ground floor: living room (west), study (south-east), kitchen (north-east).
  const gS = ext(ground.id, p(0, 0), p(10, 0))
  const gE = ext(ground.id, p(10, 0), p(10, 8))
  const gN = ext(ground.id, p(10, 8), p(0, 8))
  const gW = ext(ground.id, p(0, 8), p(0, 0))
  const gMid = int(ground.id, p(6, 0), p(6, 8))
  int(ground.id, p(6, 4.5), p(10, 4.5))
  win(gS, 1.8, { width: 2.0, overhang: 0.8, overhangGap: 0.15 })
  win(gS, 4.4, { width: 1.2 })
  win(gS, 8, { width: 1.4 })
  win(gW, 4, { width: 1.6 })
  win(gN, 6.5, { width: 1.6 })
  win(gE, 6.25, { width: 1.0, sill: 1.1, height: 1.1 })
  door(gN, 2.2, { width: 1.0, uValue: 1.4 })
  door(gMid, 2.25, { uValue: 2.5 })
  door(gMid, 6.5, { uValue: 2.5 })

  // First floor: main bedroom (west), bedroom (south-east), bathroom (north-east).
  const fS = ext(first.id, p(0, 0), p(10, 0))
  const fE = ext(first.id, p(10, 0), p(10, 8))
  const fN = ext(first.id, p(10, 8), p(0, 8))
  const fW = ext(first.id, p(0, 8), p(0, 0))
  const fMid = int(first.id, p(5, 0), p(5, 8))
  int(first.id, p(5, 4.5), p(10, 4.5))
  win(fS, 2.5, { width: 1.6 })
  win(fS, 7.5, { width: 1.2 })
  win(fW, 4, { width: 1.0 })
  win(fN, 2, { width: 0.8, sill: 1.4, height: 0.8 })
  win(fE, 6.25, { width: 0.6, sill: 1.5, height: 0.7 })
  door(fMid, 3.5, { uValue: 2.5 })
  door(fMid, 6.5, { uValue: 2.5 })

  const inset = 0.15 + 0.06
  const radiators: Radiator[] = [
    { ...makeRadiator(ground.id, p(1.8, inset), 0), width: 1.6, ratedOutput: 2400 },
    { ...makeRadiator(ground.id, p(inset, 4), Math.PI / 2), width: 1.4, ratedOutput: 2200 },
    { ...makeRadiator(ground.id, p(8, inset), 0), width: 1.2, ratedOutput: 1800 },
    { ...makeRadiator(first.id, p(2.5, inset), 0), width: 1.6, ratedOutput: 2600 },
    { ...makeRadiator(first.id, p(7.5, inset), 0), width: 1.0, ratedOutput: 1400 },
    { ...makeRadiator(first.id, p(10 - inset, 7.2), Math.PI / 2), width: 1.0, height: 0.9, ratedOutput: 2700 },
  ]
  const mainRoof = sectionOverLevel({ walls }, first.id, building.roof)!
  return {
    version: 7,
    name: 'Sample house',
    levels: [ground, first],
    walls,
    openings,
    radiators,
    heatSources: [{ ...makeHeatSource(ground.id, p(6.6, 7.3), 'heatpump'), capacity: 8000, flowTemp: 55 }],
    roofs: [mainRoof],
    pvArrays: [makePvArray(mainRoof.id, 0, 2.2, 0.6)],
    roofWindows: [],
    dormers: [],
    stairwells: [],
    obstacles: [],
    devices: [makeDevice('tank', first.id, p(9.2, 5))],
    upgradeCosts: {},
    battery: { ...DEFAULT_BATTERY },
    roomTags: [
      { id: uid('t'), levelId: ground.id, position: p(3, 4), name: 'Living room', type: 'living' },
      { id: uid('t'), levelId: ground.id, position: p(8, 2.25), name: 'Study', type: 'office' },
      { id: uid('t'), levelId: ground.id, position: p(8, 6.25), name: 'Kitchen', type: 'kitchen', ufh: { ...DEFAULT_UFH } },
      { id: uid('t'), levelId: first.id, position: p(2.5, 4), name: 'Main bedroom', type: 'bedroom', setpoint: 18 },
      { id: uid('t'), levelId: first.id, position: p(7.5, 2.25), name: 'Bedroom', type: 'bedroom', setpoint: 18 },
      { id: uid('t'), levelId: first.id, position: p(7.5, 6.25), name: 'Bathroom', type: 'bathroom', setpoint: 22, ufh: { ...DEFAULT_UFH, pipeSpacing: 100 } },
    ],
    building,
    // North points down in plan view, so the large living-room windows face south.
    simulation: { ...DEFAULT_SIMULATION, northAngle: 180, schedule: { ...DEFAULT_SIMULATION.schedule, enabled: true } },
  }
}

export function emptyHouse(): House {
  return {
    version: 7,
    name: 'Untitled house',
    levels: [makeLevel('Ground floor')],
    walls: [],
    openings: [],
    radiators: [],
    heatSources: [],
    roomTags: [],
    roofs: [],
    pvArrays: [],
    roofWindows: [],
    dormers: [],
    stairwells: [],
    obstacles: [],
    devices: [],
    upgradeCosts: {},
    battery: { ...DEFAULT_BATTERY },
    building: { ...DEFAULT_BUILDING },
    simulation: { ...DEFAULT_SIMULATION },
  }
}
