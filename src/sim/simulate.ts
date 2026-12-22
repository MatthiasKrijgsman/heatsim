import type { Airco, BatterySettings, Boundary, Charger, HotWaterTank, House, Stove } from '../model/types'
import {
  AIR_WH_PER_M3K,
  ROOM_UNIT_FAN,
  UFH_LOOP_DT,
  airConductance,
  airToAirCOP,
  boilerEfficiency,
  cycling,
  floorSurfaceTemp,
  flowTemperature,
  radiatorOutput,
  sourceCapacity,
  sourceUse,
  ufhCoefficients,
  ufhSteadyOutput,
  ufhWaterTemp,
  type UfhCoefficients,
} from './physics'
import { GLASS_FRACTION, planAzimuth, planeIrradiance, pvPower, shadedIrradiance, type WindowShade } from './solar'
import { pvLayout, roofGeometry } from '../model/roofGeometry'
import { eavesFor, roofShapes } from '../model/roof'
import { HEAT_SOURCES, isElectricRadiator, usesHeatPump } from '../model/defaults'
import { levelElevation, pointOnWall } from '../model/geometry'
import { scenarioClimate, type Climate } from './climate'
import { isCheapHour, makePrices, type Prices } from './prices'
import { skylineAt, skylineFactor, type Skyline } from './shade'
import { scenarioSoil } from './climate'
import { soilContacts, soilTemperature, type SoilContact } from './ground'
import type { Room, ZoneModel } from './zones'

/**
 * Lumped-capacitance (RC) thermal network: one node per room, coupled to the
 * outside air (walls, windows, doors, roof, overhanging floors, ventilation),
 * the ground (ground floors) and neighbouring rooms (interior walls and doors,
 * ceilings/floors between storeys). Basements reach the soil through extra nodes
 * that store heat (ground.ts). Integrated with explicit Euler steps.
 * Rooms also gain heat from people/appliances and from sun through windows.
 * Stoves, air conditioners, the hot water tank and the car charger are
 * simulated in the same loop, so they share the sun, the prices and the rooms.
 */

export interface RoomLoss {
  walls: number
  windows: number
  doors: number
  roof: number
  floor: number
  /** through walls, floors and ceilings shared with neighbours or unheated spaces */
  adjacent: number
  /** uncontrolled air leakage */
  infiltration: number
  /** ventilation system, after heat recovery */
  ventilation: number
  /** heat the ventilation system's exchanger keeps in (not part of the total) */
  recovered: number
  /** W to neighbouring rooms kept at different setpoints (negative = net gain) */
  neighbors: number
  total: number
  /** W/K to outside air + ground */
  ua: number
  /** radiator capacity at the steady-state flow temperature and setpoint, W */
  radiatorCapacity: number
  /** underfloor heating capacity at the steady-state flow temperature and setpoint, W */
  ufhCapacity: number
}

export interface ScenarioResult {
  heating: boolean
  /** hours */
  times: Float32Array
  outside: Float32Array
  /** [room][sample] °C */
  rooms: Float32Array[]
  /** area-weighted average temperature of the heated rooms */
  average: Float32Array
  /** delivered heat, W */
  heat: Float32Array
  /** electricity for heating, hot water, cooling and fans, W */
  input: Float32Array
  /** gas for heating and hot water, W */
  gas: Float32Array
  /** heat taken out of the rooms by cooling, W */
  cooling: Float32Array
  /** car charging, W */
  ev: Float32Array
  /** hot water tank temperature, °C (empty without a tank) */
  tank: Float32Array
  /** electricity price, €/kWh */
  price: Float32Array
  /** per device: heat or cold it gives the room, or power it draws, W */
  devices: Record<string, Float32Array>
  use: EnergyUse
  flowTemp: Float32Array
  /** per radiator delivered output, W */
  radiators: Record<string, Float32Array>
  /** solar gains through all windows, W */
  solar: Float32Array
  /** thermostat setpoint over time (schedule applied to the house setpoint) */
  setpoint: Float32Array
  /** PV output over time, W */
  pv: Float32Array
  /** PV energy over the run and where it went, kWh */
  pvEnergy: number
  pvHousehold: number
  pvHeating: number
  pvExport: number
  /** electricity used by the heating (heat pump + fans) over the run, kWh */
  heatingElec: number
  /** PV energy per array id over the run, kWh */
  pvByArray: Record<string, number>
  /** energy into and out of the battery over the run, kWh */
  batteryCharged: number
  batteryDischarged: number
  /** battery power over time (+ discharging, − charging), W, and state of charge (0–1) */
  battery: Float32Array
  batterySoc: Float32Array
  /** per room index with underfloor heating: heat from the water into the floor, W */
  ufh: Record<number, Float32Array>
  /** per room index with underfloor heating: floor surface temperature, °C */
  floorTemp: Record<number, Float32Array>
  /** warmest floor surface reached, and in which room (−1 if none) */
  maxFloorTemp: number
  maxFloorRoom: number
  solarEnergy: number
  /** ventilation fan electricity over the run, kWh */
  fanEnergy: number
  /** warmest room temperature reached */
  maxTemp: number
  /** room index of maxTemp */
  maxTempRoom: number
  energyDelivered: number
  /** heating, hot water, cooling and fans at full price, € */
  cost: number
  /** what the meters would charge over the run, everything included, € */
  bill: number
  minTemp: number
  finalAverage: number
  /** hours during which any room was more than 1 K below its own setpoint */
  hoursUnderheated: number
  /** largest shortfall of any room below its own setpoint, K */
  maxDeficit: number
  /** first time (h) the average drops below 16 °C, or null */
  hoursTo16: number | null
}

/** A one-click repair offered with a warning. */
export type Fix =
  | { kind: 'sizeRadiators'; room: string; factor: number; label: string }
  | { kind: 'addSource'; label: string }
  | { kind: 'sizeSource'; watts: number; label: string }
  | { kind: 'unheated'; room: string; label: string }
  | { kind: 'select'; target: { kind: 'device' | 'roofWindow' | 'dormer' | 'room'; id: string }; label: string }

export interface Warning {
  level: 'info' | 'warn'
  text: string
  fix?: Fix
}

export interface SimulationResult {
  zones: ZoneModel
  on: ScenarioResult | null
  off: ScenarioResult | null
  losses: RoomLoss[]
  lossTotals: RoomLoss
  /** temperature each room is held at in `losses`; for unheated rooms the one they settle at, °C */
  designTemps: number[]
  /** whole-house heat loss coefficient, W/K (excluding ground) */
  hlc: number
  /** average solar gain per room / per window over the run, W */
  solarByRoom: number[]
  solarByWindow: Record<string, number>
  /** constant fan power of the ventilation system, W */
  fanPower: number
  /** installed PV peak power, kWp */
  pvKwp: number
  prices: Prices
  warnings: Warning[]
  sampleCount: number
}

const SAMPLE_SECONDS = 600
/** per-room/per-window solar averages from the latest run (identical in both scenarios) */
let lastSolar: { byRoom: number[]; byWindow: Record<string, number> } = { byRoom: [], byWindow: {} }

export interface Network {
  rooms: Room[]
  C: Float64Array // J/K
  Hout: Float64Array // W/K to outside air
  /** W/K to each fixed-temperature boundary */
  Hground: Float64Array
  Hneighbour: Float64Array
  Hunheated: Float64Array
  /** basement floors and walls in the ground: one soil node each */
  soil: SoilContact[]
  /** split of each room's conductance by building element, for the loss breakdown (W/K per boundary) */
  parts: Parts[]
  gains: Float64Array // W
  links: { a: number; b: number; ua: number }[]
  /** warm air rising from room `low` to room `high`, W/K */
  stacks: { low: number; high: number; ua: number }[]
  /** air a room gets when its windows are thrown open, W/K */
  openAir: Float64Array
  /** windows that can let sun in */
  windows: { id: string; room: number; aperture: number; facing: number; shade: WindowShade; tilt: number; screen: boolean; sky: Skyline | null }[]
  /** underfloor heating loops: one screed node per room */
  ufh: { room: number; c: UfhCoefficients }[]
  fan: number
  /** PV arrays: peak power, panel tilt (rad) and compass facing (rad) */
  pv: { id: string; kwp: number; tilt: number; facing: number; losses: number; sky: Skyline | null }[]
  /** air conditioners and stoves with the room they stand in */
  aircos: { d: Airco; room: number }[]
  stoves: { d: Stove; room: number }[]
  /** the first hot water system, and the room its tank warms (−1: none) */
  tank: { d: HotWaterTank; room: number } | null
  chargers: Charger[]
  /** water in radiators and loops plus any buffer tank, litres */
  litres: number
  prices: Prices
  /** household electricity use apart from heating, W (average; it follows a daily rhythm) */
  householdW: number
}

type Element = 'walls' | 'windows' | 'doors' | 'roof' | 'floor'
type Parts = Record<Element, Record<'outside' | 'ground' | 'neighbour' | 'unheated', number>>

const emptyParts = (): Parts => {
  const z = () => ({ outside: 0, ground: 0, neighbour: 0, unheated: 0 })
  return { walls: z(), windows: z(), doors: z(), roof: z(), floor: z() }
}

/** Share of the light a window loses when it looks into a light well. */
const LIGHT_WELL_LOSS = 0.6
/** Cool air below warm air hardly moves: share of the rising-air exchange left. */
const STILL_AIR = 0.08

export function buildNetwork(house: House, rooms: Room[]): Network {
  const b = house.building
  const n = rooms.length
  const C = new Float64Array(n)
  const Hout = new Float64Array(n)
  const Hground = new Float64Array(n)
  const Hneighbour = new Float64Array(n)
  const Hunheated = new Float64Array(n)
  const gains = new Float64Array(n)
  const links: Network['links'] = []
  const windows: Network['windows'] = []
  const parts: Parts[] = []
  const roofs = roofShapes(house)
  const openings = new Map(house.openings.map((o) => [o.id, o]))
  const wallsById = new Map(house.walls.map((w) => [w.id, w]))
  const levelHeight = new Map(house.levels.map((l) => [l.id, l.height]))
  const basements = new Set(house.levels.filter((l) => l.basement).map((l) => l.id))
  const openAir = new Float64Array(n)
  const stacks: Network['stacks'] = []
  const screens = b.summer.autoScreens
  let fan = 0
  rooms.forEach((r, i) => {
    C[i] = b.thermalMass * 1000 * r.area + r.volume * AIR_WH_PER_M3K * 3600
    const p = emptyParts()
    for (const c of r.exterior) {
      const el: Element = c.kind === 'wall' ? 'walls' : c.kind === 'window' ? 'windows' : 'doors'
      // Walls in the ground are handled with their soil, in `soil`.
      if (c.boundary !== 'ground') p[el][c.boundary] += c.area * c.uValue
      const o = openings.get(c.id)
      if (o && c.kind !== 'wall' && c.boundary === 'outside' && c.outward && o.gValue > 0) {
        // Shade from the window's own overhang, or the roof's eaves on the top floor.
        const wall = wallsById.get(c.wallId)
        const h = levelHeight.get(r.levelId) ?? 2.7
        let overhang = o.overhang
        let gap = o.overhangGap
        const roof = wall && eavesFor(roofs, wall)
        if (roof && wall) {
          const eavesGap = Math.max(0, h - (o.sill + o.height))
          if (roof.eaves + wall.thickness / 2 > overhang) {
            overhang = roof.eaves + wall.thickness / 2
            gap = eavesGap
          }
        }
        windows.push({
          id: c.id,
          room: i,
          aperture: c.area * GLASS_FRACTION * o.gValue,
          facing: planAzimuth(c.outward, house.simulation.northAngle),
          shade: { overhang, gap, height: o.height, shading: 1 - (1 - o.shading) * (1 - LIGHT_WELL_LOSS * (c.sunk ?? 0)) },
          tilt: Math.PI / 2,
          screen: c.kind === 'window' && (screens || !!o.autoScreen),
          sky: wall ? skylineAt(house, pointOnWall(wall, o.offset), levelElevation(house.levels, r.levelId) + o.sill + o.height / 2) : null,
        })
      }
    }
    // Ceiling: the roof (or the dwelling/loft above on the top floor).
    if (r.isTop && b.roofBoundary !== 'outside') {
      const rb = b.roofBoundary
      p.roof[rb] += (rb === 'neighbour' ? b.interFloorU : b.roofU) * r.roofArea
    } else {
      // Under the building's own roof sections (sloped area, gable walls) or a flat roof.
      p.roof.outside += b.roofU * Math.max(0, r.roofArea * r.roofFactor - r.roofCut) + r.dormerUA
      for (const g of r.gables) p.walls[g.boundary] += g.area * g.uValue
    }
    for (const g of r.roofGlass) {
      if (r.isTop && b.roofBoundary !== 'outside') break
      p.windows.outside += g.area * g.uValue
      windows.push({
        id: g.id,
        room: i,
        aperture: g.area * GLASS_FRACTION * g.gValue,
        facing: g.outward.x || g.outward.y ? planAzimuth(g.outward, house.simulation.northAngle) : 0,
        shade: { overhang: 0, gap: 0, height: 1, shading: g.shading },
        tilt: g.tilt,
        screen: screens || g.autoScreen,
        sky: skylineAt(house, { x: g.at[0], y: g.at[1] }, g.at[2]),
      })
    }
    // Floor: ground (or the space below) on the lowest floor, outside air under overhangs.
    if (r.groundArea > 0 && !basements.has(r.levelId)) {
      const fb = b.floorBoundary
      p.floor[fb] += (fb === 'neighbour' ? b.interFloorU : b.floorU) * r.groundArea
    }
    p.floor.outside += b.floorU * r.exposedFloorArea
    parts.push(p)

    const air = airConductance(b, r.volume, r.vent, r.leak)
    const sum = (k: 'outside' | 'ground' | 'neighbour' | 'unheated') => Object.values(p).reduce((a, e) => a + e[k], 0)
    Hout[i] = sum('outside') + air.infiltration + air.ventilation
    Hground[i] = sum('ground')
    Hneighbour[i] = sum('neighbour')
    Hunheated[i] = sum('unheated')
    gains[i] = b.internalGains * r.area * r.gainFactor
    const flow = (r.vent?.rate ?? b.ventilation.rate) * r.volume
    if (r.vent?.heatRecovery) fan += ROOM_UNIT_FAN * flow
    else if (b.ventilation.type !== 'natural') fan += b.ventilation.specificFanPower * flow
    // A window open on a latch or wider: about 4 air changes an hour with enough glass, less with little.
    const glass = r.exterior.reduce((a, c) => a + (c.kind === 'window' && c.boundary === 'outside' ? c.area : 0), 0) + r.roofGlass.reduce((a, g) => a + g.area, 0)
    openAir[i] = AIR_WH_PER_M3K * r.volume * 4 * Math.min(1, glass / Math.max(1, r.area * 0.08))
    for (const nb of r.neighbors) if (nb.stack && nb.below) stacks.push({ low: nb.room, high: i, ua: nb.stack })
    for (const nb of r.neighbors) if (nb.room > i && nb.ua > 0) links.push({ a: i, b: nb.room, ua: nb.ua })
  })
  const ufh = rooms.flatMap((r, i) => (r.ufh ? [{ room: i, c: ufhCoefficients(r.ufh, r.area) }] : []))
  const pv: Network['pv'] = []
  for (const a of house.pvArrays ?? []) {
    const sh = roofs.find((r) => r.id === a.roofId)
    const f = sh && roofGeometry(sh).faces[a.face]
    if (!f) continue
    const l = pvLayout(a, f)
    pv.push({ id: a.id, kwp: l.kwp, tilt: l.tilt, facing: planAzimuth(l.facing, house.simulation.northAngle), losses: a.losses,
      sky: skylineAt(house, { x: l.modules[0]?.center[0] ?? 0, y: l.modules[0]?.center[2] ?? 0 }, l.modules[0]?.center[1] ?? 0) })
  }
  const deviceRoom = new Map(rooms.flatMap((r, i) => r.deviceIds.map((id) => [id, i] as const)))
  const inRoom = (id: string) => deviceRoom.get(id) ?? -1
  const devices = house.devices ?? []
  const aircos = devices.flatMap((d) => (d.kind === 'airco' && inRoom(d.id) >= 0 ? [{ d, room: inRoom(d.id) }] : []))
  const stoves = devices.flatMap((d) => (d.kind === 'stove' && inRoom(d.id) >= 0 ? [{ d, room: inRoom(d.id) }] : []))
  const tankDevice = devices.find((d) => d.kind === 'tank')
  const src = house.heatSources[0]
  // Panel radiators hold roughly 5 litres per kW of rated output, underfloor pipes 0.8 litres per m².
  const wet = house.radiators.filter((r) => !isElectricRadiator(r)).reduce((a, r) => a + r.ratedOutput * 0.005, 0)
  const litres = 15 + wet + ufh.reduce((a, u) => a + u.c.area * 0.8, 0) + (src?.bufferLitres ?? 0)
  const householdW = (Math.max(0, house.simulation.householdKwh) * 1000) / 8760
  return { rooms, C, Hout, Hground, Hneighbour, Hunheated, soil: soilContacts(house, rooms), parts, gains, links, stacks, openAir, windows, ufh, fan, pv, aircos, stoves,
    tank: tankDevice ? { d: tankDevice, room: inRoom(tankDevice.id) } : null,
    chargers: devices.filter((d) => d.kind === 'charger'),
    litres,
    prices: makePrices(house.simulation),
    householdW,
  }
}

/** Power flows of one moment, W, by what they are for. The same shape holds totals, in J or kWh. */
export interface EnergyUse {
  /** electricity for heating the rooms: heat pump, electric heaters, air conditioners */
  heatElec: number
  heatGas: number
  heatDistrict: number
  /** wood or pellets */
  fuel: number
  dhwElec: number
  dhwGas: number
  dhwDistrict: number
  coolElec: number
  fans: number
  ev: number
  household: number
  /** heat made by the main heat pump, for rooms and hot water, and the electricity it took */
  hpHeat: number
  hpElec: number
  /** heat from the taps, and heat taken out by cooling */
  hotWater: number
  cooled: number
  /** heat the solar collectors put in the tank */
  collector: number
}

export const USE_KEYS = [
  'heatElec', 'heatGas', 'heatDistrict', 'fuel', 'dhwElec', 'dhwGas', 'dhwDistrict', 'coolElec', 'fans', 'ev', 'household', 'hpHeat', 'hpElec', 'hotWater', 'cooled', 'collector',
] as const satisfies readonly (keyof EnergyUse)[]

export const emptyUse = (): EnergyUse => Object.fromEntries(USE_KEYS.map((k) => [k, 0])) as unknown as EnergyUse

export const addUse = (a: EnergyUse, b: EnergyUse, f: number) => {
  for (const k of USE_KEYS) a[k] += b[k] * f
}

/** State of the network at one integration step, handed to recorders. */
export interface StepView {
  /** hours since the start of the recorded period (negative during spin-up) */
  hour: number
  dt: number
  tOut: number
  comfort: boolean
  /** setback applied to every room's setpoint right now, K */
  drop: number
  T: Float64Array
  Ts: Float64Array
  /** heat into the rooms from every heating device, W */
  delivered: number
  use: EnergyUse
  /** heat pump starts per hour */
  starts: number
  flow: number
  solar: number
  /** PV output, W (all arrays) and per array (index into the network's pv list) */
  pv: number
  pvByArray: Float64Array
  /** all electricity except the household's, W */
  heatingElec: number
  tank: number
  /** buying and selling electricity, buying gas right now, €/kWh */
  priceElec: number
  priceFeedIn: number
  priceGas: number
  priceDistrict: number
  priceFuel: number
  /** the cheapest quarter / dearest half of the day, for price-driven batteries */
  cheap: boolean
  dear: boolean
  /** shortfall below each room's own setpoint during its comfort hours, K */
  deficit: Float64Array
  /** per-window solar gain this step, W */
  winQ: Float64Array
  radOut: Float64Array
  ufhOut: Float64Array
  aircoOut: Float64Array
  stoveOut: Float64Array
}

export interface Recorder {
  /** called at every sample time, before the step's update */
  sample?(v: StepView): void
  /** called after every step's update */
  step(v: StepView): void
}

export interface IntegrateOptions {
  climate: Climate
  /** first hour simulated (negative = spin-up that recorders can ignore) */
  startHour: number
  /** last hour simulated */
  endHour: number
  sampleSeconds: number
  /** cap on the integration step, s */
  maxDt: number
}

/** Litres-weighted share of a day's hot water used in each hour: morning showers, evening dishes. */
const TAP_PROFILE = normalise([0.2, 0.1, 0.1, 0.1, 0.2, 1, 4, 8, 6, 3, 2, 2, 2.5, 2, 1.5, 1.5, 2, 4, 6, 5, 4, 3.5, 2.5, 1])
/** Household electricity over the day, relative to its average. */
const HOUSE_PROFILE = normalise([0.6, 0.5, 0.5, 0.5, 0.5, 0.6, 0.8, 1.1, 1.1, 1, 0.95, 1, 1.1, 1, 0.95, 0.95, 1.1, 1.5, 1.8, 1.7, 1.6, 1.5, 1.2, 0.85])

function normalise(p: number[]): number[] {
  const mean = p.reduce((a, b) => a + b, 0) / p.length
  return p.map((x) => x / mean)
}

/** A combi boiler wastes some gas heating pipes and water that never reaches the tap. */
const COMBI_EFFICIENCY = 0.72
const COLD_WATER = 10
/** Below this the tank is always reheated, whatever the timing setting. */
const TANK_MINIMUM = 43

/** Hours from `hour` until the next comfort hour, at most 12. */
function hoursToComfort(comfort: boolean[], hour: number): number {
  const h = Math.floor(hour)
  for (let k = 1; k <= 12; k++) if (comfort[(((h + k) % 24) + 24) % 24]) return h + k - hour
  return Infinity
}

/** Shared time-stepping loop for every run (48 h scenarios and the annual simulation). */
export function integrate(house: House, net: Network, heating: boolean, losses: RoomLoss[], opts: IntegrateOptions, rec: Recorder) {
  const s = house.simulation
  const summer = house.building.summer
  const src = house.heatSources[0]
  const n = net.rooms.length
  const radRoom = new Map<string, number>()
  net.rooms.forEach((r, i) => r.radiatorIds.forEach((id) => radRoom.set(id, i)))
  const activeRads = house.radiators.filter((r) => radRoom.has(r.id))
  const radIdx = activeRads.map((r) => radRoom.get(r.id)!)
  const electric = activeRads.map(isElectricRadiator)

  // Stable step: well below the fastest time constant.
  let minTau = Infinity
  for (let i = 0; i < n; i++) {
    let h = net.Hout[i] + net.Hground[i] + net.Hneighbour[i] + net.Hunheated[i] + (summer.openWindows ? net.openAir[i] : 0)
    for (const l of net.links) if (l.a === i || l.b === i) h += l.ua
    for (const l of net.stacks) if (l.low === i || l.high === i) h += l.ua
    for (const u of net.ufh) if (u.room === i) h += u.c.kRoom
    for (const g of net.soil) if (g.room === i) h += g.kRoom
    // Air conditioners act over a 1 K band, like a conductance.
    for (const a of net.aircos) if (a.room === i) h += Math.max(a.d.coolW, a.d.heatW)
    minTau = Math.min(minTau, net.C[i] / Math.max(h, 1e-6))
  }
  for (const u of net.ufh) minTau = Math.min(minTau, u.c.capacity / (u.c.kWater + u.c.kRoom))
  for (const g of net.soil) minTau = Math.min(minTau, g.capacity / (g.kRoom + g.kDeep))
  const dt = Math.max(5, Math.min(opts.maxDt, minTau * 0.2))

  // Screed starts where it would sit while carrying its share of the room's steady heat loss.
  const Ts = new Float64Array(net.ufh.length)
  const T = new Float64Array(n)
  // Unheated rooms and soil react over days to weeks, so they start where the first day's weather would leave them.
  const { climate } = opts
  let firstDay = 0
  for (let h = 0; h < 24; h++) firstDay += climate.outside(opts.startHour + h) / 24
  const season = climate.season(opts.startHour)
  T.set(settledTemps(net, { outside: firstDay, ground: climate.ground(opts.startHour), neighbour: s.neighbourTemp, unheated: s.unheatedTemp, yearMean: climate.yearMean, season }, true))
  const Tg = Float64Array.from(net.soil, (g) => (g.kRoom * T[g.room] + g.kDeep * soilTemperature(climate.yearMean, season, g.swing)) / (g.kRoom + g.kDeep))
  net.ufh.forEach((u, k) => {
    const l = losses[u.room]
    const share = l.ufhCapacity + l.radiatorCapacity > 0 ? l.ufhCapacity / (l.ufhCapacity + l.radiatorCapacity) : 0
    Ts[k] = T[u.room] + Math.min(l.total * share, l.ufhCapacity) / u.c.kRoom
  })
  const Q = new Float64Array(n)
  const spNow = new Float64Array(n)
  const windowOpen = new Uint8Array(n)
  const screenDown = new Uint8Array(n)
  const radOut = new Float64Array(activeRads.length)
  const ufhOut = new Float64Array(net.ufh.length)
  const winQ = new Float64Array(net.windows.length)
  const aircoOut = new Float64Array(net.aircos.length)
  const stoveOut = new Float64Array(net.stoves.length)
  const use = emptyUse()
  const sched = s.schedule
  const comfortOf = net.rooms.map((r) => r.comfortHours ?? (sched.enabled ? sched.comfortHours : null))
  const { prices } = net

  // Hot water tank: one mixed volume of water.
  const tank = net.tank && net.tank.d.source !== 'combi' ? net.tank : null
  const tapWh = net.tank ? net.tank.d.people * net.tank.d.litresPerPerson * 1.163 * (40 - COLD_WATER) : 0 // per day
  const tankC = tank ? Math.max(20, tank.d.litres) * 4186 : 1
  const tankUA = tank ? 0.9 + 0.004 * tank.d.litres : 0
  let tankT = tank ? tank.d.temp - 3 : 0
  let tankHeating = false

  // Cars: energy still to charge, J.
  const carNeed = net.chargers.map(() => 0)
  const plugged = net.chargers.map((c) => {
    const hours: number[] = []
    for (let h = c.arrives; h !== c.leaves && hours.length < 24; h = (h + 1) % 24) hours.push(h)
    return hours.length ? hours : [c.arrives]
  })

  const view: StepView = {
    hour: 0, dt, tOut: 0, comfort: true, drop: 0, T, Ts, delivered: 0, use, starts: 0, flow: 0, solar: 0, pv: 0,
    pvByArray: new Float64Array(net.pv.length), heatingElec: 0, tank: 0, priceElec: 0, priceFeedIn: 0, priceGas: 0,
    priceDistrict: s.districtPrice / 277.78, priceFuel: 0, cheap: false, dear: true, deficit: new Float64Array(n), winQ, radOut, ufhOut, aircoOut, stoveOut,
  }

  const t0 = opts.startHour * 3600
  const t1 = opts.endHour * 3600
  let nextSampleAt = 0
  let lastHour = NaN
  let day = 0
  let clock = 0
  for (let t = t0; t <= t1 + 1e-9; t += dt) {
    const hour = t / 3600
    const tOut = climate.outside(hour)
    const tGround = climate.ground(hour)
    const whole = Math.floor(hour)
    if (whole !== lastHour) {
      // Things that change by the clock: prices, and cars coming home.
      lastHour = whole
      day = climate.day(hour)
      clock = ((whole % 24) + 24) % 24
      view.priceElec = prices.elec(day, clock)
      view.priceFeedIn = prices.feedIn(day, clock)
      view.priceGas = prices.gas(day)
      const p = prices.dayPrices(day)
      view.cheap = prices.varies && isCheapHour(p, clock, 5)
      view.dear = !prices.varies || !isCheapHour(p, clock, 12)
      net.chargers.forEach((c, k) => {
        if (clock === c.arrives) carNeed[k] = Math.min(carNeed[k] + (c.kmPerDay * c.consumption * 3.6e6) / 100, 75 * 3.6e6)
      })
    }
    Q.fill(0)
    for (const k of USE_KEYS) use[k] = 0

    // Warm rooms: people open windows when it is cooler outside, and screens come down in the sun.
    for (let i = 0; i < n; i++) {
      const cooled = net.aircos.some((a) => a.room === i && a.d.cools)
      if (summer.openWindows && net.openAir[i] > 0) {
        if (windowOpen[i]) windowOpen[i] = T[i] > summer.comfortMax - 1 && tOut < T[i] - 0.5 ? 1 : 0
        else windowOpen[i] = T[i] > summer.comfortMax && tOut < T[i] - 1.5 && !(cooled && T[i] > summer.coolSetpoint) ? 1 : 0
      }
      if (screenDown[i]) screenDown[i] = T[i] > summer.comfortMax - 1.5 ? 1 : 0
      else screenDown[i] = T[i] > summer.comfortMax - 0.5 ? 1 : 0
    }

    // Sun through the glazing.
    let solar = 0
    const sun = climate.sun(hour)
    if (sun.ghi > 0) {
      for (let k = 0; k < net.windows.length; k++) {
        const w = net.windows[k]
        const lit = w.sky ? { ...sun, dni: sun.dni * skylineFactor(w.sky, sun, day) } : sun
        let irr =
          w.tilt > 1.5
            ? shadedIrradiance(lit, w.facing, w.shade, s.horizonAngle)
            : planeIrradiance(lit, w.tilt, w.facing, s.horizonAngle) * (1 - w.shade.shading)
        if (w.screen && screenDown[w.room] && irr > 120) irr *= 0.2
        const q = w.aperture * irr
        Q[w.room] += q
        winQ[k] = q
        solar += q
      }
    } else winQ.fill(0)

    // PV on the roof.
    let pv = 0
    for (let k = 0; k < net.pv.length; k++) {
      const a = net.pv[k]
      let w = 0
      if (sun.ghi > 0) {
        const lit = a.sky ? { ...sun, dni: sun.dni * skylineFactor(a.sky, sun, day) } : sun
        w = pvPower(a.kwp, planeIrradiance(lit, a.tilt, a.facing, s.horizonAngle), tOut, a.losses)
      }
      view.pvByArray[k] = w
      pv += w
    }
    use.household = net.householdW * HOUSE_PROFILE[clock]
    use.fans = net.fan
    /** solar power nobody has claimed yet this step, W */
    let spare = pv - use.household - use.fans

    // Thermostat schedule: setpoints drop by the setback outside comfort hours.
    const comfort = !sched.enabled || sched.comfortHours[clock] !== false
    const drop = comfort ? 0 : sched.setback
    for (let i = 0; i < n; i++) {
      const own = comfortOf[i]
      const now = !own || own[clock] !== false
      const r = net.rooms[i]
      view.deficit[i] = now && r.heated ? Math.max(0, r.setpoint - T[i]) : 0
      let low = now ? 0 : sched.setback
      if (low && own && sched.preheat) {
        // Smart thermostat: start just early enough to be warm when comfort hours begin.
        const wait = hoursToComfort(own, ((hour % 24) + 24) % 24)
        const l = losses[i]
        const spareW = Math.max(150, l.radiatorCapacity + l.ufhCapacity - net.Hout[i] * Math.max(0, T[i] - tOut))
        const lead = ((net.C[i] * Math.max(0, r.setpoint - 0.2 - T[i])) / spareW / 3600) * 1.15 + (l.radiatorCapacity === 0 && l.ufhCapacity > 0 ? 1.5 : 0)
        if (wait <= lead) low = 0
      }
      spNow[i] = r.heated ? r.setpoint - low : -50
    }

    let delivered = 0
    let flow = 0
    let starts = 0
    let sourceLeft = src ? sourceCapacity(src, tOut) : 0
    /** what a hybrid compares with gas: solar power that would otherwise be sold is cheap */
    const hpPrice = () => (spare > 300 ? Math.min(view.priceElec, Math.max(0, view.priceFeedIn)) : view.priceElec)
    if (heating) {
      // Hot water first: it takes priority over the rooms.
      if (net.tank) {
        const tap = (tapWh / 24) * TAP_PROFILE[clock] // W
        use.hotWater = tap
        if (!tank) use.dhwGas = tap / COMBI_EFFICIENCY
        else {
          const d = tank.d
          let into = 0
          if (d.collectorArea > 0 && sun.ghi > 0 && tankT < 85) {
            const poa = planeIrradiance(sun, (d.collectorTilt * Math.PI) / 180, (d.collectorFacing * Math.PI) / 180, s.horizonAngle)
            const gain = d.collectorArea * (0.75 * poa - 4 * (tankT + 5 - tOut))
            if (gain > 0) {
              use.collector = gain
              into += gain
            }
          }
          const good =
            d.timing === 'anytime' || (d.timing === 'solar' ? spare > 600 || (tankHeating && spare > 0) : isCheapHour(prices.dayPrices(day), clock, 5))
          // Wait for a good moment unless the water is getting too cool to shower.
          const start = d.timing === 'anytime' ? d.temp - 6 : good ? d.temp - 2 : Math.min(d.temp - 6, TANK_MINIMUM)
          const stop = good ? d.temp : Math.min(d.temp, TANK_MINIMUM + 5)
          if (tankT < start) tankHeating = true
          else if (tankT >= stop) tankHeating = false
          if (tankHeating) {
            if (d.source === 'electric') {
              use.dhwElec = 2000
              into += 2000
            } else if (d.source === 'heatpump') {
              // Its own small heat pump works on ventilation air at about 15 °C.
              const cop = Math.min(4.5, ((tankT + 8 + 273.15) / Math.max(15, tankT + 8 - 9)) * 0.42)
              use.dhwElec = 1500 / cop
              into += 1500
            } else if (src) {
              const heat = Math.min(sourceLeft, src.type === 'hybrid' ? src.boilerCapacity : 12000)
              const hot = tankT + 7
              if (src.type === 'hybrid') use.dhwGas = heat / boilerEfficiency(src, hot - 5) // hybrids leave hot water to the boiler
              else {
                const u = sourceUse(src, heat, hot, tOut, hpPrice(), view.priceGas)
                use.dhwElec = u.elec
                use.dhwGas = u.gas
                use.dhwDistrict = u.district
                use.hpHeat += u.hpHeat
                use.hpElec += u.hpElec
              }
              sourceLeft -= heat
              into += heat
            }
          }
          const loss = tankUA * (tankT - (tank.room >= 0 ? T[tank.room] : 15))
          if (tank.room >= 0) Q[tank.room] += loss
          tankT += ((into - tap - loss) * dt) / tankC
          tankT = Math.max(COLD_WATER, tankT)
        }
      }

      // Stoves burn at their own pace; the thermostat works around them.
      view.priceFuel = 0
      for (let k = 0; k < net.stoves.length; k++) {
        const { d, room } = net.stoves[k]
        const lit = (d.from <= d.to ? clock >= d.from && clock < d.to : clock >= d.from || clock < d.to) && tOut < d.below && T[room] < net.rooms[room].setpoint + 3
        stoveOut[k] = lit ? d.power : 0
        if (!lit) continue
        Q[room] += d.power
        delivered += d.power
        const fuel = d.power / Math.max(0.2, d.efficiency)
        view.priceFuel = (view.priceFuel * use.fuel + (d.fuelPrice / FUEL_KWH_PER_KG[d.fuel]) * fuel) / (use.fuel + fuel)
        use.fuel += fuel
      }

      // Air conditioners: heat a little ahead of the radiators, cool above their own thermostat.
      for (let k = 0; k < net.aircos.length; k++) {
        const { d, room } = net.aircos[k]
        const warm = d.heats ? Math.max(0, Math.min(1, spNow[room] + 0.9 - T[room])) : 0
        const cold = d.cools && !windowOpen[room] ? Math.max(0, Math.min(1, T[room] - summer.coolSetpoint + 0.5)) : 0
        if (warm > 0) {
          const q = warm * d.heatW * Math.max(0.5, Math.min(1, 1 + 0.02 * (tOut - 7)))
          aircoOut[k] = q
          Q[room] += q
          delivered += q
          use.heatElec += q / airToAirCOP(d.carnotEfficiency, T[room], tOut, false)
        } else {
          const q = cold * d.coolW
          aircoOut[k] = -q
          Q[room] -= q
          use.cooled += q
          use.coolElec += q / airToAirCOP(d.carnotEfficiency, T[room], tOut, true)
        }
      }

      // Electric heaters, then TRVs on radiators and room thermostats on floor, wall and ceiling loops.
      if (src) flow = flowTemperature(src, tOut, s.setpoint)
      let demand = 0
      for (let k = 0; k < activeRads.length; k++) {
        const i = radIdx[k]
        const valve = Math.max(0, Math.min(1, spNow[i] + 0.5 - T[i]))
        if (electric[k]) {
          radOut[k] = activeRads[k].ratedOutput * valve
          Q[i] += radOut[k]
          delivered += radOut[k]
          use.heatElec += radOut[k]
          continue
        }
        radOut[k] = src && valve > 0 ? radiatorOutput(activeRads[k], flow, src.systemDeltaT, T[i]) * valve : 0
        demand += radOut[k]
      }
      const canCool = !!src?.cooling && usesHeatPump(src.type)
      let drawn = 0
      const tw = src ? ufhWaterTemp(src, flow) : 0
      for (let k = 0; k < net.ufh.length; k++) {
        ufhOut[k] = 0
        if (!src) continue
        const u = net.ufh[k]
        const valve = Math.max(0, Math.min(1, spNow[u.room] + 0.5 - T[u.room]))
        if (valve > 0) {
          ufhOut[k] = Math.max(0, u.c.kWater * (tw - Ts[k])) * valve
          demand += ufhOut[k]
        } else if (canCool && T[u.room] > summer.coolSetpoint - 0.5) {
          // 18 °C water: cool enough to help, warm enough to keep the floor dry.
          const q = Math.max(0, u.c.kWater * (Ts[k] - 18 - UFH_LOOP_DT / 2)) * Math.min(1, T[u.room] - summer.coolSetpoint + 0.5)
          ufhOut[k] = -q
          drawn += q
        }
      }
      const f = demand > sourceLeft ? Math.max(0, sourceLeft) / demand : 1
      let wet = 0
      for (let k = 0; k < activeRads.length; k++) {
        if (electric[k]) continue
        radOut[k] *= f
        Q[radIdx[k]] += radOut[k]
        wet += radOut[k]
      }
      for (let k = 0; k < ufhOut.length; k++) {
        if (ufhOut[k] <= 0) continue
        ufhOut[k] *= f
        wet += ufhOut[k]
      }
      delivered += wet
      if (src && wet > 0) {
        const u = sourceUse(src, wet, flow, tOut, hpPrice(), view.priceGas)
        if (u.hpHeat > 0) {
          const c = cycling(src.capacity, u.hpHeat, net.litres)
          starts = c.starts
          u.elec *= c.factor
          u.hpElec *= c.factor
        }
        use.heatElec += u.elec
        use.heatGas += u.gas
        use.heatDistrict += u.district
        use.hpHeat += u.hpHeat
        use.hpElec += u.hpElec
      }
      if (src && drawn > 0) {
        use.cooled += drawn
        // Ground water only has to be pumped around; an air heat pump has to run its compressor.
        use.coolElec += src.type === 'groundhp' ? drawn / 20 : drawn / Math.min(7, Math.max(2, (287 / Math.max(15, tOut + 10 - 14)) * src.carnotEfficiency))
      }
    } else {
      radOut.fill(0)
      ufhOut.fill(0)
      aircoOut.fill(0)
      stoveOut.fill(0)
    }

    // Cars charge while plugged in: at once, on spare sun, or in the cheapest hours, but always in time.
    const others = use.heatElec + use.dhwElec + use.coolElec + use.fans
    spare = pv - use.household - others
    for (let k = 0; k < net.chargers.length; k++) {
      if (carNeed[k] <= 0) continue
      const c = net.chargers[k]
      const hours = plugged[k]
      const at = hours.indexOf(clock)
      if (at < 0) continue
      const max = c.powerKw * 1000
      const left = hours.length - at - (hour - whole) // hours until it leaves
      let w = max
      if (c.timing === 'solar') w = Math.max(0, Math.min(max, spare))
      else if (c.timing === 'cheap') w = isCheapHour(prices.dayPrices(day), clock, Math.ceil(carNeed[k] / 3.6e6 / c.powerKw), hours.slice(at)) ? max : 0
      if (carNeed[k] / max >= (left - 0.5) * 3600) w = max
      w = Math.min(w, carNeed[k] / dt)
      carNeed[k] -= w * dt
      use.ev += w
      spare -= w
    }

    view.hour = hour
    view.tOut = tOut
    view.comfort = comfort
    view.drop = drop
    view.delivered = delivered
    view.flow = flow
    view.starts = starts
    view.solar = solar
    view.pv = pv
    view.tank = tankT
    view.heatingElec = others + use.ev
    if (t >= nextSampleAt - 1e-9 && t >= 0) {
      rec.sample?.(view)
      nextSampleAt += opts.sampleSeconds
    }

    // Heat balance per room.
    for (let i = 0; i < n; i++) {
      Q[i] +=
        net.gains[i] -
        (net.Hout[i] + (windowOpen[i] ? net.openAir[i] : 0)) * (T[i] - tOut) -
        net.Hground[i] * (T[i] - tGround) -
        net.Hneighbour[i] * (T[i] - s.neighbourTemp) -
        net.Hunheated[i] * (T[i] - s.unheatedTemp)
    }
    for (const l of net.links) {
      const q = l.ua * (T[l.a] - T[l.b])
      Q[l.a] -= q
      Q[l.b] += q
    }
    for (const l of net.stacks) {
      // Warm air rises freely; cool air below warm air stays where it is.
      const d = T[l.low] - T[l.high]
      const q = l.ua * d * (d > 0 ? 1 : STILL_AIR)
      Q[l.low] -= q
      Q[l.high] += q
    }
    // Soil around a basement: takes heat from the room and passes it on slowly.
    if (net.soil.length) {
      const seasonNow = climate.season(hour)
      for (let k = 0; k < net.soil.length; k++) {
        const g = net.soil[k]
        const q = g.kRoom * (T[g.room] - Tg[k])
        Q[g.room] -= q
        Tg[k] += ((q - g.kDeep * (Tg[k] - soilTemperature(climate.yearMean, seasonNow, g.swing))) * dt) / g.capacity
      }
    }
    // Screed: gains from the water, gives heat to the room.
    for (let k = 0; k < net.ufh.length; k++) {
      const u = net.ufh[k]
      const toRoom = u.c.kRoom * (Ts[k] - T[u.room])
      Q[u.room] += toRoom
      Ts[k] += ((ufhOut[k] - toRoom) * dt) / u.c.capacity
    }
    for (let i = 0; i < n; i++) T[i] += (Q[i] * dt) / net.C[i]
    rec.step(view)
  }
}

/** Energy in a kilogram of dry firewood and of wood pellets, kWh. */
export const FUEL_KWH_PER_KG = { wood: 4.1, pellet: 4.8 } as const
/** kg CO₂ per kWh of wood fuel: harvest, drying and transport only. */
export const WOOD_CO2 = 0.03

/** Accumulators for the electricity ledger: energy in J, money in €. */
export interface PvTotals {
  /** PV generated */
  energy: number
  /** household and car use covered by solar power (directly or via the battery) */
  household: number
  /** heating, hot water, cooling and fans covered by solar power (directly or via the battery) */
  heating: number
  export: number
  /** electricity bought from the grid */
  import: number
  /** electricity used by heating, hot water, cooling and fans in total */
  heatingElec: number
  /** into / out of the battery */
  charged: number
  discharged: number
  /** heating, hot water, cooling and fans at full price, as if nothing came from the roof */
  cost: number
  /** what the meters charge: electricity bought minus sold, gas, heat network and stove fuel */
  bill: number
  /** all electricity used, bought at full price (the bill without panels or battery) */
  gross: number
  /** electricity bought minus electricity sold */
  elecBill: number
}

export const emptyPvTotals = (): PvTotals => ({
  energy: 0, household: 0, heating: 0, export: 0, import: 0, heatingElec: 0, charged: 0, discharged: 0, cost: 0, bill: 0, gross: 0, elecBill: 0,
})

/**
 * Tracks where electricity comes from and goes, step by step. Solar power
 * first covers what the house uses, the surplus charges the battery (if any),
 * and only then is it sold. When demand exceeds solar output the battery
 * discharges, down to its reserve. A price-driven battery also charges from
 * the grid in the cheapest hours and holds its energy for the dear ones.
 */
export function createPvLedger(battery: BatterySettings | null) {
  const cap = battery?.enabled ? Math.max(0, battery.capacityKwh) * 3.6e6 : 0 // J
  const floor = cap * Math.max(0, Math.min(0.9, battery?.reserve ?? 0))
  const maxW = battery?.enabled ? Math.max(0, battery.powerKw) * 1000 : 0
  const oneWay = Math.sqrt(Math.max(0.5, Math.min(1, battery?.efficiency ?? 1))) // split round-trip loss over charge and discharge
  const byPrice = battery?.strategy === 'price'
  let soc = floor + (cap - floor) / 2 // start half full
  return {
    /** state of charge, 0–1 of capacity */
    soc: () => (cap ? soc / cap : 0),
    /** battery power this step: + discharging, − charging (W) */
    step(v: StepView, acc: PvTotals | null): number {
      const house = v.use.household + v.use.ev
      const own = v.heatingElec - v.use.ev
      const demand = house + own
      const direct = Math.min(v.pv, demand)
      let surplus = v.pv - direct
      let deficit = demand - direct
      let charge = 0
      let discharge = 0
      let fromGrid = 0
      if (cap > 0) {
        charge = Math.min(surplus, maxW, (cap - soc) / (oneWay * v.dt))
        surplus -= charge
        if (byPrice && v.cheap) fromGrid = Math.max(0, Math.min(maxW - charge, (cap - soc) / (oneWay * v.dt) - charge))
        soc += (charge + fromGrid) * oneWay * v.dt
        if (!byPrice || v.dear || v.pv > demand) discharge = Math.max(0, Math.min(deficit, maxW, ((soc - floor) * oneWay) / v.dt))
        soc -= (discharge / oneWay) * v.dt
        deficit -= discharge
      }
      if (acc) {
        const k = v.dt / 3.6e6 // W → kWh over this step
        const covered = direct + discharge
        const household = Math.min(covered, house)
        const bought = deficit + fromGrid
        const other = (v.use.heatGas + v.use.dhwGas) * v.priceGas + (v.use.heatDistrict + v.use.dhwDistrict) * v.priceDistrict + v.use.fuel * v.priceFuel
        const elec = bought * v.priceElec - surplus * v.priceFeedIn
        acc.energy += v.pv * v.dt
        acc.household += household * v.dt
        acc.heating += (covered - household) * v.dt
        acc.export += surplus * v.dt
        acc.import += bought * v.dt
        acc.heatingElec += own * v.dt
        acc.charged += (charge + fromGrid) * v.dt
        acc.discharged += discharge * v.dt
        acc.cost += (own * v.priceElec + other) * k
        acc.elecBill += elec * k
        acc.bill += (elec + other) * k
        acc.gross += demand * v.priceElec * k
      }
      return discharge - charge - fromGrid
    },
  }
}

/** Floor area per room, 0 for unheated rooms (unless the whole house is unheated). */
export function livedInArea(rooms: Room[]): number[] {
  const any = rooms.some((r) => r.heated)
  return rooms.map((r) => (r.heated || !any ? r.area : 0))
}

function runScenario(house: House, net: Network, heating: boolean, losses: RoomLoss[]): ScenarioResult {
  const s = house.simulation
  const n = net.rooms.length
  const radRoom = new Map<string, number>()
  net.rooms.forEach((r, i) => r.radiatorIds.forEach((id) => radRoom.set(id, i)))
  const activeRads = house.radiators.filter((r) => radRoom.has(r.id))
  const series = () => new Float32Array(samples)
  const totalSeconds = s.durationHours * 3600
  const samples = Math.floor(totalSeconds / SAMPLE_SECONDS) + 1
  const times = new Float32Array(samples)
  const outside = new Float32Array(samples)
  const roomSeries = Array.from({ length: n }, () => new Float32Array(samples))
  const average = new Float32Array(samples)
  const heatS = new Float32Array(samples)
  const inputS = series()
  const gasS = series()
  const coolS = series()
  const evS = series()
  const tankS = net.tank && net.tank.d.source !== 'combi' ? series() : new Float32Array(0)
  const priceS = series()
  const deviceS: Record<string, Float32Array> = {}
  for (const a of [...net.aircos, ...net.stoves]) deviceS[a.d.id] = series()
  const use = emptyUse()
  const flowS = new Float32Array(samples)
  const solarS = new Float32Array(samples)
  const setpointS = new Float32Array(samples)
  const pvS = new Float32Array(samples)
  const pvAcc = emptyPvTotals()
  const ledger = createPvLedger(house.battery)
  const batteryS = new Float32Array(samples)
  const socS = new Float32Array(samples)
  let batteryNow = 0
  const pvArr = new Float64Array(net.pv.length)
  const ufhS: Record<number, Float32Array> = {}
  const floorS: Record<number, Float32Array> = {}
  for (const u of net.ufh) {
    ufhS[u.room] = new Float32Array(samples)
    floorS[u.room] = new Float32Array(samples)
  }
  const radS: Record<string, Float32Array> = {}
  for (const r of activeRads) radS[r.id] = new Float32Array(samples)
  // Averages are about the rooms people heat; a cold cellar or garage would drag them down.
  const lived = livedInArea(net.rooms)
  const totalArea = lived.reduce((a, b) => a + b, 0) || 1

  const solarRoom = new Float64Array(n) // J
  const solarWin = new Float64Array(net.windows.length) // J
  let solarEnergy = 0
  let energyDelivered = 0
  let minTemp = Infinity
  let maxTemp = -Infinity
  let maxTempRoom = 0
  let maxFloorTemp = -Infinity
  let maxFloorRoom = -1
  let hoursUnder = 0
  let maxDeficit = 0
  let hoursTo16: number | null = null
  let sample = 0

  integrate(
    house,
    net,
    heating,
    losses,
    { climate: scenarioClimate(s), startHour: 0, endHour: s.durationHours, sampleSeconds: SAMPLE_SECONDS, maxDt: 60 },
    {
      sample(v) {
        if (sample >= samples) return
        times[sample] = v.hour
        outside[sample] = v.tOut
        let avg = 0
        let deficit = 0
        for (let i = 0; i < n; i++) {
          roomSeries[i][sample] = v.T[i]
          avg += v.T[i] * lived[i]
          deficit = Math.max(deficit, v.deficit[i])
        }
        maxDeficit = Math.max(maxDeficit, deficit)
        average[sample] = avg / totalArea
        heatS[sample] = v.delivered
        inputS[sample] = v.heatingElec - v.use.ev
        gasS[sample] = v.use.heatGas + v.use.dhwGas
        coolS[sample] = v.use.cooled
        evS[sample] = v.use.ev
        if (tankS.length) tankS[sample] = v.tank
        priceS[sample] = v.priceElec
        net.aircos.forEach((a, k) => (deviceS[a.d.id][sample] = v.aircoOut[k]))
        net.stoves.forEach((a, k) => (deviceS[a.d.id][sample] = v.stoveOut[k]))
        flowS[sample] = v.flow
        solarS[sample] = v.solar
        setpointS[sample] = s.setpoint - v.drop
        pvS[sample] = v.pv
        batteryS[sample] = batteryNow
        socS[sample] = ledger.soc()
        net.ufh.forEach((u, k) => {
          ufhS[u.room][sample] = v.ufhOut[k]
          floorS[u.room][sample] = floorSurfaceTemp(u.c, v.Ts[k], v.T[u.room])
        })
        activeRads.forEach((r, k) => (radS[r.id][sample] = v.radOut[k]))
        if (sample > 0) {
          if (deficit > 1) hoursUnder += SAMPLE_SECONDS / 3600
          if (hoursTo16 === null && average[sample] < 16) hoursTo16 = v.hour
        }
        sample++
      },
      step(v) {
        batteryNow = ledger.step(v, pvAcc)
        for (let k = 0; k < pvArr.length; k++) pvArr[k] += v.pvByArray[k] * v.dt
        energyDelivered += v.delivered * v.dt
        addUse(use, v.use, v.dt)
        solarEnergy += v.solar * v.dt
        for (let k = 0; k < net.windows.length; k++) {
          const q = v.winQ[k] * v.dt
          solarWin[k] += q
          solarRoom[net.windows[k].room] += q
        }
        for (let i = 0; i < n; i++) {
          if (lived[i] && v.T[i] < minTemp) minTemp = v.T[i]
          if (v.T[i] > maxTemp) {
            maxTemp = v.T[i]
            maxTempRoom = i
          }
        }
        net.ufh.forEach((u, k) => {
          const surface = floorSurfaceTemp(u.c, v.Ts[k], v.T[u.room])
          if (surface > maxFloorTemp) {
            maxFloorTemp = surface
            maxFloorRoom = u.room
          }
        })
      },
    },
  )

  const kwh = (j: number) => j / 3.6e6
  for (const k of USE_KEYS) use[k] = kwh(use[k])
  const secs = Math.max(1, totalSeconds)
  lastSolar = {
    byRoom: Array.from(solarRoom, (j) => j / secs),
    byWindow: Object.fromEntries(net.windows.map((w, k) => [w.id, solarWin[k] / secs])),
  }
  return {
    heating,
    times,
    outside,
    rooms: roomSeries,
    average,
    heat: heatS,
    input: inputS,
    gas: gasS,
    cooling: coolS,
    ev: evS,
    tank: tankS,
    price: priceS,
    devices: deviceS,
    use,
    flowTemp: flowS,
    radiators: radS,
    solar: solarS,
    setpoint: setpointS,
    pv: pvS,
    pvEnergy: pvAcc.energy / 3.6e6,
    pvHousehold: pvAcc.household / 3.6e6,
    pvHeating: pvAcc.heating / 3.6e6,
    pvExport: pvAcc.export / 3.6e6,
    heatingElec: pvAcc.heatingElec / 3.6e6,
    batteryCharged: pvAcc.charged / 3.6e6,
    batteryDischarged: pvAcc.discharged / 3.6e6,
    battery: batteryS,
    batterySoc: socS,
    pvByArray: Object.fromEntries(net.pv.map((p, k) => [p.id, pvArr[k] / 3.6e6])),
    ufh: ufhS,
    floorTemp: floorS,
    maxFloorTemp,
    maxFloorRoom,
    solarEnergy: kwh(solarEnergy),
    fanEnergy: use.fans,
    maxTemp,
    maxTempRoom,
    energyDelivered: kwh(energyDelivered),
    cost: pvAcc.cost,
    bill: pvAcc.bill,
    minTemp: Number.isFinite(minTemp) ? minTemp : NaN,
    finalAverage: average[samples - 1],
    hoursUnderheated: hoursUnder,
    maxDeficit,
    hoursTo16,
  }
}

interface Surroundings {
  outside: number
  ground: number
  neighbour: number
  unheated: number
  yearMean: number
  season: number
}

/** W/K between two rooms through stairs or an open ceiling: warm air only rises. */
const stackUA = (ua: number, low: number, high: number) => ua * (low > high ? 1 : STILL_AIR)

/** Rooms at their setpoint; unheated ones where heat from the rooms around them balances what they lose. */
function settledTemps(net: Network, at: Surroundings, withGains: boolean): number[] {
  const T = net.rooms.map((r) => r.setpoint)
  const free = net.rooms.flatMap((r, i) => (r.heated ? [] : [i]))
  for (let pass = 0; pass < 60 && free.length; pass++) {
    let change = 0
    for (const i of free) {
      let h = net.Hout[i] + net.Hground[i] + net.Hneighbour[i] + net.Hunheated[i]
      let q = net.Hout[i] * at.outside + net.Hground[i] * at.ground + net.Hneighbour[i] * at.neighbour + net.Hunheated[i] * at.unheated + (withGains ? net.gains[i] : 0)
      const join = (ua: number, t: number) => {
        h += ua
        q += ua * t
      }
      for (const g of net.soil) if (g.room === i) join(g.area * g.uValue, soilTemperature(at.yearMean, at.season, g.swing))
      for (const l of net.links) {
        if (l.a === i) join(l.ua, T[l.b])
        else if (l.b === i) join(l.ua, T[l.a])
      }
      for (const l of net.stacks) {
        if (l.low === i) join(stackUA(l.ua, T[i], T[l.high]), T[l.high])
        else if (l.high === i) join(stackUA(l.ua, T[l.low], T[i]), T[l.low])
      }
      if (h <= 0) continue
      change = Math.max(change, Math.abs(q / h - T[i]))
      T[i] = q / h
    }
    if (change < 0.01) break
  }
  return T
}

export function steadyLosses(house: House, net: Network): { losses: RoomLoss[]; totals: RoomLoss; hlc: number; temps: number[] } {
  const s = house.simulation
  const b = house.building
  const src = house.heatSources[0]
  const flow = src ? flowTemperature(src, s.outsideMean, s.setpoint) : 0
  const radById = new Map(house.radiators.map((r) => [r.id, r]))
  const soil = scenarioSoil(s)
  const temps = settledTemps(net, { outside: s.outsideMean, ground: s.groundTemp, neighbour: s.neighbourTemp, unheated: s.unheatedTemp, ...soil }, false)
  const losses = net.rooms.map((r, i) => {
    const p = net.parts[i]
    const inside = temps[i]
    const toSoil = (e: SoilContact['element']) =>
      net.soil.reduce((a, g) => a + (g.room === i && g.element === e ? g.area * g.uValue * (inside - soilTemperature(soil.yearMean, soil.season, g.swing)) : 0), 0)
    // Temperature difference to each boundary at the design point.
    const dTo: Record<Boundary, number> = {
      outside: inside - s.outsideMean,
      ground: inside - s.groundTemp,
      neighbour: inside - s.neighbourTemp,
      unheated: inside - s.unheatedTemp,
    }
    const dT = dTo.outside
    const elem = (e: keyof typeof p) => p[e].outside * dTo.outside + p[e].ground * dTo.ground
    const walls = elem('walls') + toSoil('walls')
    const windows = elem('windows')
    const doors = elem('doors')
    const roof = elem('roof')
    const floor = elem('floor') + toSoil('floor')
    const adjacent = Object.values(p).reduce((a, e) => a + e.neighbour * dTo.neighbour + e.unheated * dTo.unheated, 0)
    const air = airConductance(b, r.volume, r.vent, r.leak)
    const neighbors = r.neighbors.reduce((a, nb) => {
      const other = temps[nb.room]
      // Air through stairs matters here where it reaches an unheated room, such as an open cellar.
      const stack = nb.stack && !(r.heated && net.rooms[nb.room].heated) ? (nb.below ? stackUA(nb.stack, other, inside) : stackUA(nb.stack, inside, other)) : 0
      return a + (Math.max(0, nb.ua) + stack) * (inside - other)
    }, 0)
    const radiatorCapacity =
      r.radiatorIds.reduce((a, id) => {
        const rad = radById.get(id)!
        return a + (src || isElectricRadiator(rad) ? radiatorOutput(rad, flow, src?.systemDeltaT ?? 0, r.setpoint) : 0)
      }, 0) + net.aircos.reduce((a, x) => a + (x.room === i && x.d.heats ? x.d.heatW * 0.8 : 0), 0)
    const u = net.ufh.find((x) => x.room === i)
    const ufhCapacity = src && u ? ufhSteadyOutput(u.c, ufhWaterTemp(src, flow), r.setpoint) : 0
    return {
      walls,
      windows,
      doors,
      roof,
      floor,
      adjacent,
      infiltration: air.infiltration * dT,
      ventilation: air.ventilation * dT,
      recovered: air.recovered * dT,
      neighbors,
      total: walls + windows + doors + roof + floor + adjacent + (air.infiltration + air.ventilation) * dT + Math.max(0, neighbors),
      ua: net.Hout[i] + net.Hground[i] + net.Hneighbour[i] + net.Hunheated[i] + net.soil.reduce((a, g) => a + (g.room === i ? g.area * g.uValue : 0), 0),
      radiatorCapacity,
      ufhCapacity,
    }
  })
  const totals = losses.reduce(
    (a, l) => {
      const out = { ...a }
      for (const k of Object.keys(a) as (keyof RoomLoss)[]) out[k] = a[k] + l[k]
      return out
    },
    emptyLoss(),
  )
  // Transfers between rooms cancel out for the house as a whole.
  totals.total -= losses.reduce((a, l) => a + Math.max(0, l.neighbors), 0)
  totals.neighbors = 0
  const hlc = net.Hout.reduce((a, h) => a + h, 0)
  return { losses, totals, hlc, temps }
}

function emptyLoss(): RoomLoss {
  return { walls: 0, windows: 0, doors: 0, roof: 0, floor: 0, adjacent: 0, infiltration: 0, ventilation: 0, recovered: 0, neighbors: 0, total: 0, ua: 0, radiatorCapacity: 0, ufhCapacity: 0 }
}

/** The first roof window or dormer that lies under solar panels, if any. */
function panelsOverlap(house: House): { kind: 'roofWindow' | 'dormer'; id: string } | null {
  if (!house.roofWindows?.length && !house.dormers?.length) return null
  const faces = new Map(roofShapes(house).map((s) => [s.id, roofGeometry(s).faces]))
  for (const a of house.pvArrays) {
    const f = faces.get(a.roofId)?.[a.face]
    if (!f || f.flat) continue
    const p = pvLayout(a, f)
    const hits = (u: number, v: number, w: number, h: number) => u < p.u + p.du - 0.05 && u + w > p.u + 0.05 && v < p.v + p.dv - 0.05 && v + h > p.v + 0.05
    const w = house.roofWindows.find((x) => x.roofId === a.roofId && x.face === a.face && hits(x.u, x.v, x.width, x.height))
    if (w) return { kind: 'roofWindow', id: w.id }
    const d = house.dormers.find((x) => x.roofId === a.roofId && x.face === a.face && hits(x.u, x.v, x.width, x.height / Math.sin(f.tilt)))
    if (d) return { kind: 'dormer', id: d.id }
  }
  return null
}

export function simulate(house: House, zones: ZoneModel): SimulationResult {
  const warnings: Warning[] = []
  const rooms = zones.rooms
  const empty = emptyLoss()
  if (rooms.length === 0) {
    warnings.push({
      level: 'info',
      text: house.walls.length ? 'No closed rooms yet — connect the walls to enclose a space.' : 'Draw walls to enclose a room and start simulating.',
    })
    return { zones, on: null, off: null, losses: [], lossTotals: empty, designTemps: [], hlc: 0, warnings, sampleCount: 0, solarByRoom: [], solarByWindow: {}, fanPower: 0, pvKwp: 0, prices: makePrices(house.simulation) }
  }
  const net = buildNetwork(house, rooms)
  const { losses, totals, hlc, temps } = steadyLosses(house, net)
  const src = house.heatSources[0]

  const wetHeating = house.radiators.some((r) => !isElectricRadiator(r)) || rooms.some((r) => r.ufh)
  const otherHeat = house.radiators.some(isElectricRadiator) || net.aircos.some((a) => a.d.heats) || net.stoves.length > 0
  if (!src && (wetHeating || !otherHeat))
    warnings.push({ level: 'warn', text: 'There is no heat source to heat the house.', fix: { kind: 'addSource', label: 'Add a heat pump' } })
  const placed = new Set(rooms.flatMap((r) => r.radiatorIds))
  const orphaned = house.radiators.filter((r) => !placed.has(r.id)).length
  if (orphaned) warnings.push({ level: 'warn', text: `${orphaned} radiator${orphaned > 1 ? 's are' : ' is'} not inside a closed room.` })
  rooms.forEach((r, i) => {
    const l = losses[i]
    if (!r.heated) return
    const capacity = l.radiatorCapacity + l.ufhCapacity
    const what = r.ufh && r.radiatorIds.length ? 'radiators and underfloor heating' : r.ufh ? 'underfloor heating' : 'heating'
    const stove = net.stoves.some((x) => x.room === i)
    if (capacity === 0 && !stove) {
      if (!r.radiatorIds.length && !r.ufh && r.type !== 'hall') // halls and landings often go without
        warnings.push({ level: 'info', text: `${r.name} has no heating.`, fix: { kind: 'unheated', room: r.key, label: 'Mark as unheated' } })
    } else if (capacity < l.total * 0.98 && !stove) {
      const factor = Math.max(1, (l.total * 1.05 - l.ufhCapacity) / Math.max(1, l.radiatorCapacity))
      warnings.push({
        level: 'warn',
        text: `${r.name}: ${what} can give ${Math.round(capacity)} W, but the room needs ${Math.round(l.total)} W.`,
        ...(l.radiatorCapacity > 0 && r.radiatorIds.length ? { fix: { kind: 'sizeRadiators', room: r.key, factor, label: 'Enlarge radiators' } } : {}),
      })
    }
    const u = net.ufh.find((x) => x.room === i)
    if (u && src && u.c.surface === 'floor') {
      // Floor surface needed if the underfloor loop carries what the radiators don't.
      const need = Math.max(0, Math.min(l.ufhCapacity, l.total - l.radiatorCapacity))
      const surface = r.setpoint + need / u.c.area / u.c.surfaceH
      const limit = r.setpoint >= 22 ? 33 : 29
      if (surface > limit)
        warnings.push({ level: 'warn', text: `${r.name}: the floor would have to be ${surface.toFixed(1)} °C, above the ${limit} °C comfort limit.` })
    }
  })
  if (src) {
    const cap = sourceCapacity(src, house.simulation.outsideMean - house.simulation.outsideSwing)
    if (cap < totals.total && !net.aircos.some((a) => a.d.heats))
      warnings.push({
        level: 'warn',
        text: `The ${HEAT_SOURCES[src.type].label.toLowerCase()} can give ${(cap / 1000).toFixed(1)} kW, but the house loses ${(totals.total / 1000).toFixed(1)} kW.`,
        fix: { kind: 'sizeSource', watts: Math.ceil(((src.capacity * totals.total) / cap) * 1.1 / 500) * 500, label: 'Enlarge heat source' },
      })
  }
  const tank = net.tank?.d
  if (tank && tank.source === 'main' && !src)
    warnings.push({ level: 'warn', text: 'The hot water tank has no heat source to warm it.', fix: { kind: 'select', target: { kind: 'device', id: tank.id }, label: 'Open' } })
  if ((house.devices ?? []).filter((d) => d.kind === 'tank').length > 1) warnings.push({ level: 'info', text: 'Only the first hot water system is simulated.' })
  for (const d of house.devices ?? [])
    if ((d.kind === 'airco' || d.kind === 'stove') && !rooms.some((r) => r.deviceIds.includes(d.id)))
      warnings.push({
        level: 'warn',
        text: `The ${d.kind === 'airco' ? 'air conditioner' : 'stove'} is not inside a closed room.`,
        fix: { kind: 'select', target: { kind: 'device', id: d.id }, label: 'Open' },
      })
  const lit = new Set(rooms.flatMap((r) => r.roofGlass.map((g) => g.id)))
  const dark = [...(house.roofWindows ?? []).map((w) => ({ kind: 'roofWindow' as const, id: w.id })), ...(house.dormers ?? []).map((d) => ({ kind: 'dormer' as const, id: d.id }))].filter((x) => !lit.has(x.id))
  if (dark.length)
    warnings.push({
      level: 'info',
      text: `${dark.length === 1 ? 'A roof window or dormer opens' : `${dark.length} roof windows or dormers open`} into a cold loft, so it does not warm or light a room. Set the roof to be insulated at the slope.`,
      fix: { kind: 'select', target: dark[0], label: 'Open' },
    })
  const covered = panelsOverlap(house)
  if (covered) warnings.push({ level: 'warn', text: 'Solar panels overlap a roof window or dormer.', fix: { kind: 'select', target: covered, label: 'Open' } })
  if (src?.cooling && usesHeatPump(src.type) && !net.ufh.length) warnings.push({ level: 'info', text: 'Cooling with the heat pump needs floor, wall or ceiling loops.' })

  const on = runScenario(house, net, true, losses)
  const solar = lastSolar
  const off = runScenario(house, net, false, losses)
  if (on.maxTemp > house.simulation.setpoint + 4) {
    const r = rooms[on.maxTempRoom]
    warnings.push({ level: 'info', text: `${r.name} warms up to ${on.maxTemp.toFixed(1)} °C — mostly from sun through its windows.` })
  }
  return {
    zones,
    on,
    off,
    losses,
    lossTotals: totals,
    designTemps: temps,
    hlc,
    warnings,
    sampleCount: on.times.length,
    solarByRoom: solar.byRoom,
    solarByWindow: solar.byWindow,
    fanPower: net.fan,
    pvKwp: net.pv.reduce((a, p) => a + p.kwp, 0),
    prices: net.prices,
  }
}
