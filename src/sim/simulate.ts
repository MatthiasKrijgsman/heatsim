import type { House } from '../model/types'
import {
  AIR_WH_PER_M3K,
  airConductance,
  fanPower,
  floorSurfaceTemp,
  flowTemperature,
  radiatorOutput,
  sourceCapacity,
  sourceInput,
  ufhCoefficients,
  ufhSteadyOutput,
  ufhWaterTemp,
  type UfhCoefficients,
} from './physics'
import { GLASS_FRACTION, planAzimuth, planeIrradiance, pvPower, shadedIrradiance, type WindowShade } from './solar'
import { pvLayout, roofGeometry } from '../model/roofGeometry'
import { eavesFor, roofShapes } from '../model/roof'
import type { BatterySettings, Boundary } from '../model/types'
import { scenarioClimate, type Climate } from './climate'
import { gasPricePerKwh } from '../model/gas'
import type { Room, ZoneModel } from './zones'

/**
 * Lumped-capacitance (RC) thermal network: one node per room, coupled to the
 * outside air (walls, windows, doors, roof, overhanging floors, ventilation),
 * the ground (ground floors) and neighbouring rooms (interior walls and doors,
 * ceilings/floors between storeys). Integrated with explicit Euler steps.
 * Rooms also gain heat from people/appliances and from sun through windows.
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
  /** area-weighted average indoor temperature */
  average: Float32Array
  /** delivered heat, W */
  heat: Float32Array
  /** energy input (electric or gas), W */
  input: Float32Array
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
  energyInput: number
  cost: number
  /** seasonal COP (heat pump) or efficiency (boiler) */
  efficiency: number
  minTemp: number
  finalAverage: number
  /** hours during which any room was more than 1 K below its own setpoint */
  hoursUnderheated: number
  /** largest shortfall of any room below its own setpoint, K */
  maxDeficit: number
  /** first time (h) the average drops below 16 °C, or null */
  hoursTo16: number | null
}

export interface Warning {
  level: 'info' | 'warn'
  text: string
}

export interface SimulationResult {
  zones: ZoneModel
  on: ScenarioResult | null
  off: ScenarioResult | null
  losses: RoomLoss[]
  lossTotals: RoomLoss
  /** whole-house heat loss coefficient, W/K (excluding ground) */
  hlc: number
  /** average solar gain per room / per window over the run, W */
  solarByRoom: number[]
  solarByWindow: Record<string, number>
  /** constant fan power of the ventilation system, W */
  fanPower: number
  /** installed PV peak power, kWp */
  pvKwp: number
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
  /** split of each room's conductance by building element, for the loss breakdown (W/K per boundary) */
  parts: Parts[]
  gains: Float64Array // W
  links: { a: number; b: number; ua: number }[]
  /** windows that can let sun in */
  windows: { id: string; room: number; aperture: number; facing: number; shade: WindowShade }[]
  /** underfloor heating loops: one screed node per room */
  ufh: { room: number; c: UfhCoefficients }[]
  fan: number
  /** PV arrays: peak power, panel tilt (rad) and compass facing (rad) */
  pv: { id: string; kwp: number; tilt: number; facing: number; losses: number }[]
  /** household electricity use apart from heating, W (constant) */
  householdW: number
}

type Element = 'walls' | 'windows' | 'doors' | 'roof' | 'floor'
type Parts = Record<Element, Record<'outside' | 'ground' | 'neighbour' | 'unheated', number>>

const emptyParts = (): Parts => {
  const z = () => ({ outside: 0, ground: 0, neighbour: 0, unheated: 0 })
  return { walls: z(), windows: z(), doors: z(), roof: z(), floor: z() }
}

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
  rooms.forEach((r, i) => {
    C[i] = b.thermalMass * 1000 * r.area + r.volume * AIR_WH_PER_M3K * 3600
    const p = emptyParts()
    for (const c of r.exterior) {
      const el: Element = c.kind === 'wall' ? 'walls' : c.kind === 'window' ? 'windows' : 'doors'
      p[el][c.boundary] += c.area * c.uValue
      const o = openings.get(c.id)
      if (o && c.kind === 'window' && c.boundary === 'outside' && c.outward && o.gValue > 0) {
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
          shade: { overhang, gap, height: o.height, shading: o.shading },
        })
      }
    }
    // Ceiling: the roof (or the dwelling/loft above on the top floor).
    if (r.isTop && b.roofBoundary !== 'outside') {
      const rb = b.roofBoundary
      p.roof[rb] += (rb === 'neighbour' ? b.interFloorU : b.roofU) * r.roofArea
    } else {
      // Under the building's own roof sections (sloped area, gable walls) or a flat roof.
      p.roof.outside += b.roofU * r.roofArea * r.roofFactor
      for (const g of r.gables) p.walls[g.boundary] += g.area * g.uValue
    }
    // Floor: ground (or the space below) on the lowest floor, outside air under overhangs.
    if (r.groundArea > 0) {
      const fb = b.floorBoundary
      p.floor[fb] += (fb === 'neighbour' ? b.interFloorU : b.floorU) * r.groundArea
    }
    p.floor.outside += b.floorU * r.exposedFloorArea
    parts.push(p)

    const air = airConductance(b, r.volume)
    const sum = (k: 'outside' | 'ground' | 'neighbour' | 'unheated') => Object.values(p).reduce((a, e) => a + e[k], 0)
    Hout[i] = sum('outside') + air.infiltration + air.ventilation
    Hground[i] = sum('ground')
    Hneighbour[i] = sum('neighbour')
    Hunheated[i] = sum('unheated')
    gains[i] = b.internalGains * r.area
    for (const nb of r.neighbors) if (nb.room > i && nb.ua > 0) links.push({ a: i, b: nb.room, ua: nb.ua })
  })
  const fan = fanPower(b, rooms.reduce((a, r) => a + r.volume, 0))
  const ufh = rooms.flatMap((r, i) => (r.ufh ? [{ room: i, c: ufhCoefficients(r.ufh, r.area) }] : []))
  const pv: Network['pv'] = []
  for (const a of house.pvArrays ?? []) {
    const sh = roofs.find((r) => r.id === a.roofId)
    const f = sh && roofGeometry(sh).faces[a.face]
    if (!f) continue
    const l = pvLayout(a, f)
    pv.push({ id: a.id, kwp: l.kwp, tilt: l.tilt, facing: planAzimuth(l.facing, house.simulation.northAngle), losses: a.losses })
  }
  const householdW = (Math.max(0, house.simulation.householdKwh) * 1000) / 8760
  return { rooms, C, Hout, Hground, Hneighbour, Hunheated, parts, gains, links, windows, ufh, fan, pv, householdW }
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
  delivered: number
  input: number
  flow: number
  solar: number
  /** PV output, W (all arrays) and per array (index into the network's pv list) */
  pv: number
  pvByArray: Float64Array
  /** electricity the heating uses right now (heat pump + ventilation fans), W */
  heatingElec: number
  /** per-window solar gain this step, W */
  winQ: Float64Array
  radOut: Float64Array
  ufhOut: Float64Array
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

/** Shared time-stepping loop for every run (48 h scenarios and the annual simulation). */
export function integrate(house: House, net: Network, heating: boolean, losses: RoomLoss[], opts: IntegrateOptions, rec: Recorder) {
  const s = house.simulation
  const src = house.heatSources[0]
  const n = net.rooms.length
  const radRoom = new Map<string, number>()
  net.rooms.forEach((r, i) => r.radiatorIds.forEach((id) => radRoom.set(id, i)))
  const activeRads = house.radiators.filter((r) => radRoom.has(r.id))
  const radIdx = activeRads.map((r) => radRoom.get(r.id)!)

  // Stable step: well below the fastest time constant.
  let minTau = Infinity
  for (let i = 0; i < n; i++) {
    let h = net.Hout[i] + net.Hground[i] + net.Hneighbour[i] + net.Hunheated[i]
    for (const l of net.links) if (l.a === i || l.b === i) h += l.ua
    for (const u of net.ufh) if (u.room === i) h += u.c.kRoom
    minTau = Math.min(minTau, net.C[i] / Math.max(h, 1e-6))
  }
  for (const u of net.ufh) minTau = Math.min(minTau, u.c.capacity / (u.c.kWater + u.c.kRoom))
  const dt = Math.max(5, Math.min(opts.maxDt, minTau * 0.2))

  // Screed starts where it would sit while carrying its share of the room's steady heat loss.
  const Ts = new Float64Array(net.ufh.length)
  net.ufh.forEach((u, k) => {
    const l = losses[u.room]
    const share = l.ufhCapacity + l.radiatorCapacity > 0 ? l.ufhCapacity / (l.ufhCapacity + l.radiatorCapacity) : 0
    Ts[k] = net.rooms[u.room].setpoint + Math.min(l.total * share, l.ufhCapacity) / u.c.kRoom
  })
  const T = new Float64Array(n)
  net.rooms.forEach((r, i) => (T[i] = r.setpoint))
  const Q = new Float64Array(n)
  const spNow = new Float64Array(n)
  const radOut = new Float64Array(activeRads.length)
  const ufhOut = new Float64Array(net.ufh.length)
  const winQ = new Float64Array(net.windows.length)
  const sched = s.schedule
  const { climate } = opts
  const view: StepView = { hour: 0, dt, tOut: 0, comfort: true, drop: 0, T, Ts, delivered: 0, input: 0, flow: 0, solar: 0, pv: 0, pvByArray: new Float64Array(net.pv.length), heatingElec: 0, winQ, radOut, ufhOut }

  const t0 = opts.startHour * 3600
  const t1 = opts.endHour * 3600
  let nextSampleAt = 0
  for (let t = t0; t <= t1 + 1e-9; t += dt) {
    const hour = t / 3600
    const tOut = climate.outside(hour)
    const tGround = climate.ground(hour)
    Q.fill(0)

    // Sun through the glazing.
    let solar = 0
    const sun = climate.sun(hour)
    if (sun.ghi > 0) {
      for (let k = 0; k < net.windows.length; k++) {
        const w = net.windows[k]
        const q = w.aperture * shadedIrradiance(sun, w.facing, w.shade, s.horizonAngle)
        Q[w.room] += q
        winQ[k] = q
        solar += q
      }
    } else winQ.fill(0)

    // PV on the roof.
    let pv = 0
    for (let k = 0; k < net.pv.length; k++) {
      const a = net.pv[k]
      const w = sun.ghi > 0 ? pvPower(a.kwp, planeIrradiance(sun, a.tilt, a.facing, s.horizonAngle), tOut, a.losses) : 0
      view.pvByArray[k] = w
      pv += w
    }

    // Thermostat schedule: setpoints drop by the setback outside comfort hours.
    const comfort = !sched.enabled || sched.comfortHours[((Math.floor(hour) % 24) + 24) % 24] !== false
    const drop = comfort ? 0 : sched.setback
    for (let i = 0; i < n; i++) spNow[i] = net.rooms[i].setpoint - drop

    // Heating: TRVs on radiators and room thermostats on underfloor loops.
    let delivered = 0
    let flow = 0
    let input = 0
    if (heating && src && (activeRads.length || net.ufh.length)) {
      flow = flowTemperature(src, tOut, s.setpoint)
      let demand = 0
      for (let k = 0; k < activeRads.length; k++) {
        const i = radIdx[k]
        const valve = Math.max(0, Math.min(1, spNow[i] + 0.5 - T[i]))
        radOut[k] = valve > 0 ? radiatorOutput(activeRads[k], flow, src.systemDeltaT, T[i]) * valve : 0
        demand += radOut[k]
      }
      const tw = ufhWaterTemp(src, flow)
      for (let k = 0; k < net.ufh.length; k++) {
        const u = net.ufh[k]
        const valve = Math.max(0, Math.min(1, spNow[u.room] + 0.5 - T[u.room]))
        ufhOut[k] = Math.max(0, u.c.kWater * (tw - Ts[k])) * valve
        demand += ufhOut[k]
      }
      const cap = sourceCapacity(src, tOut)
      const f = demand > cap ? cap / demand : 1
      for (let k = 0; k < activeRads.length; k++) {
        radOut[k] *= f
        Q[radIdx[k]] += radOut[k]
        delivered += radOut[k]
      }
      for (let k = 0; k < ufhOut.length; k++) {
        ufhOut[k] *= f
        delivered += ufhOut[k]
      }
      input = sourceInput(src, delivered, flow, tOut).input
    } else {
      radOut.fill(0)
      ufhOut.fill(0)
    }

    view.hour = hour
    view.tOut = tOut
    view.comfort = comfort
    view.drop = drop
    view.delivered = delivered
    view.input = input
    view.flow = flow
    view.solar = solar
    view.pv = pv
    view.heatingElec = (src?.type === 'heatpump' ? input : 0) + net.fan
    if (t >= nextSampleAt - 1e-9 && t >= 0) {
      rec.sample?.(view)
      nextSampleAt += opts.sampleSeconds
    }

    // Heat balance per room.
    for (let i = 0; i < n; i++) {
      Q[i] +=
        net.gains[i] -
        net.Hout[i] * (T[i] - tOut) -
        net.Hground[i] * (T[i] - tGround) -
        net.Hneighbour[i] * (T[i] - s.neighbourTemp) -
        net.Hunheated[i] * (T[i] - s.unheatedTemp)
    }
    for (const l of net.links) {
      const q = l.ua * (T[l.a] - T[l.b])
      Q[l.a] -= q
      Q[l.b] += q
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

/** Energy accumulators for the solar/battery ledger, J. */
export interface PvTotals {
  /** PV generated */
  energy: number
  /** household use covered by solar power (directly or via the battery) */
  household: number
  /** heat pump + fan use covered by solar power (directly or via the battery) */
  heating: number
  export: number
  /** electricity used by the heating in total */
  heatingElec: number
  /** into / out of the battery */
  charged: number
  discharged: number
}

export const emptyPvTotals = (): PvTotals => ({ energy: 0, household: 0, heating: 0, export: 0, heatingElec: 0, charged: 0, discharged: 0 })

/**
 * Tracks where solar power goes, step by step: it first covers the house's
 * own demand (household use, then the heat pump and fans), surplus charges
 * the battery (if any), and only then is exported. When demand exceeds
 * solar output the battery discharges, down to its reserve.
 */
export function createPvLedger(battery: BatterySettings | null, householdW: number) {
  const cap = battery?.enabled ? Math.max(0, battery.capacityKwh) * 3.6e6 : 0 // J
  const floor = cap * Math.max(0, Math.min(0.9, battery?.reserve ?? 0))
  const maxW = battery?.enabled ? Math.max(0, battery.powerKw) * 1000 : 0
  const oneWay = Math.sqrt(Math.max(0.5, Math.min(1, battery?.efficiency ?? 1))) // split round-trip loss over charge and discharge
  let soc = floor + (cap - floor) / 2 // start half full
  return {
    /** state of charge, 0–1 of capacity */
    soc: () => (cap ? soc / cap : 0),
    /** battery power this step: + discharging, − charging (W) */
    step(v: StepView, acc: PvTotals | null): number {
      const demand = householdW + v.heatingElec
      const direct = Math.min(v.pv, demand)
      let surplus = v.pv - direct
      let deficit = demand - direct
      let charge = 0
      let discharge = 0
      if (cap > 0) {
        charge = Math.min(surplus, maxW, (cap - soc) / (oneWay * v.dt))
        soc += charge * oneWay * v.dt
        surplus -= charge
        discharge = Math.min(deficit, maxW, ((soc - floor) * oneWay) / v.dt)
        if (discharge > 0) {
          soc -= (discharge / oneWay) * v.dt
          deficit -= discharge
        } else discharge = 0
      }
      if (acc) {
        const covered = direct + discharge
        const household = Math.min(covered, householdW)
        acc.energy += v.pv * v.dt
        acc.household += household * v.dt
        acc.heating += Math.min(covered - household, v.heatingElec) * v.dt
        acc.export += surplus * v.dt
        acc.heatingElec += v.heatingElec * v.dt
        acc.charged += charge * v.dt
        acc.discharged += discharge * v.dt
      }
      return discharge - charge
    },
  }
}

function runScenario(house: House, net: Network, heating: boolean, losses: RoomLoss[]): ScenarioResult {
  const s = house.simulation
  const src = house.heatSources[0]
  const n = net.rooms.length
  const radRoom = new Map<string, number>()
  net.rooms.forEach((r, i) => r.radiatorIds.forEach((id) => radRoom.set(id, i)))
  const activeRads = house.radiators.filter((r) => radRoom.has(r.id))

  const totalSeconds = s.durationHours * 3600
  const samples = Math.floor(totalSeconds / SAMPLE_SECONDS) + 1
  const times = new Float32Array(samples)
  const outside = new Float32Array(samples)
  const roomSeries = Array.from({ length: n }, () => new Float32Array(samples))
  const average = new Float32Array(samples)
  const heatS = new Float32Array(samples)
  const inputS = new Float32Array(samples)
  const flowS = new Float32Array(samples)
  const solarS = new Float32Array(samples)
  const setpointS = new Float32Array(samples)
  const pvS = new Float32Array(samples)
  const pvAcc = emptyPvTotals()
  const ledger = createPvLedger(house.battery, net.householdW)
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
  const totalArea = net.rooms.reduce((a, r) => a + r.area, 0) || 1

  const solarRoom = new Float64Array(n) // J
  const solarWin = new Float64Array(net.windows.length) // J
  let solarEnergy = 0
  let energyDelivered = 0
  let energyInput = 0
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
          avg += v.T[i] * net.rooms[i].area
          // Comfort is judged against the full setpoint, and only during comfort hours.
          if (v.comfort) deficit = Math.max(deficit, net.rooms[i].setpoint - v.T[i])
        }
        maxDeficit = Math.max(maxDeficit, deficit)
        average[sample] = avg / totalArea
        heatS[sample] = v.delivered
        inputS[sample] = v.input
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
        energyInput += v.input * v.dt
        solarEnergy += v.solar * v.dt
        for (let k = 0; k < net.windows.length; k++) {
          const q = v.winQ[k] * v.dt
          solarWin[k] += q
          solarRoom[net.windows[k].room] += q
        }
        for (let i = 0; i < n; i++) {
          if (v.T[i] < minTemp) minTemp = v.T[i]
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
  const inKwh = kwh(energyInput)
  const price = src?.type === 'gasboiler' ? gasPricePerKwh(s) : s.electricityPrice
  const fanKwh = (net.fan * totalSeconds) / 3.6e6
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
    fanEnergy: fanKwh,
    maxTemp,
    maxTempRoom,
    energyDelivered: kwh(energyDelivered),
    energyInput: inKwh,
    cost: inKwh * price + fanKwh * s.electricityPrice,
    efficiency: energyInput > 0 ? energyDelivered / energyInput : 0,
    minTemp: Number.isFinite(minTemp) ? minTemp : NaN,
    finalAverage: average[samples - 1],
    hoursUnderheated: hoursUnder,
    maxDeficit,
    hoursTo16,
  }
}

export function steadyLosses(house: House, net: Network): { losses: RoomLoss[]; totals: RoomLoss; hlc: number } {
  const s = house.simulation
  const b = house.building
  const src = house.heatSources[0]
  const flow = src ? flowTemperature(src, s.outsideMean, s.setpoint) : 0
  const radById = new Map(house.radiators.map((r) => [r.id, r]))
  const losses = net.rooms.map((r, i) => {
    const p = net.parts[i]
    // Temperature difference to each boundary at the design point.
    const dTo: Record<Boundary | 'ground', number> = {
      outside: r.setpoint - s.outsideMean,
      ground: r.setpoint - s.groundTemp,
      neighbour: r.setpoint - s.neighbourTemp,
      unheated: r.setpoint - s.unheatedTemp,
    }
    const dT = dTo.outside
    const elem = (e: keyof typeof p) => p[e].outside * dTo.outside + p[e].ground * dTo.ground
    const walls = elem('walls')
    const windows = elem('windows')
    const doors = elem('doors')
    const roof = elem('roof')
    const floor = elem('floor')
    const adjacent = Object.values(p).reduce((a, e) => a + e.neighbour * dTo.neighbour + e.unheated * dTo.unheated, 0)
    const air = airConductance(b, r.volume)
    const neighbors = r.neighbors.reduce((a, nb) => a + Math.max(0, nb.ua) * (r.setpoint - net.rooms[nb.room].setpoint), 0)
    const radiatorCapacity = src
      ? r.radiatorIds.reduce((a, id) => a + radiatorOutput(radById.get(id)!, flow, src.systemDeltaT, r.setpoint), 0)
      : 0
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
      ua: net.Hout[i] + net.Hground[i] + net.Hneighbour[i] + net.Hunheated[i],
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
  return { losses, totals, hlc }
}

function emptyLoss(): RoomLoss {
  return { walls: 0, windows: 0, doors: 0, roof: 0, floor: 0, adjacent: 0, infiltration: 0, ventilation: 0, recovered: 0, neighbors: 0, total: 0, ua: 0, radiatorCapacity: 0, ufhCapacity: 0 }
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
    return { zones, on: null, off: null, losses: [], lossTotals: empty, hlc: 0, warnings, sampleCount: 0, solarByRoom: [], solarByWindow: {}, fanPower: 0, pvKwp: 0 }
  }
  const net = buildNetwork(house, rooms)
  const { losses, totals, hlc } = steadyLosses(house, net)
  const src = house.heatSources[0]

  if (!src) warnings.push({ level: 'warn', text: 'No heat source — add a heat pump or boiler to heat the house.' })
  const placed = new Set(rooms.flatMap((r) => r.radiatorIds))
  const orphaned = house.radiators.filter((r) => !placed.has(r.id)).length
  if (orphaned) warnings.push({ level: 'warn', text: `${orphaned} radiator${orphaned > 1 ? 's are' : ' is'} not inside a closed room.` })
  rooms.forEach((r, i) => {
    const l = losses[i]
    const capacity = l.radiatorCapacity + l.ufhCapacity
    const what = r.ufh && r.radiatorIds.length ? 'radiators and underfloor heating' : r.ufh ? 'underfloor heating' : 'radiators'
    if (!r.radiatorIds.length && !r.ufh) warnings.push({ level: 'info', text: `${r.name} has no radiator or underfloor heating.` })
    else if (src && capacity < l.total * 0.98)
      warnings.push({
        level: 'warn',
        text: `${r.name}: ${what} deliver ${Math.round(capacity)} W at this flow temperature, room needs ${Math.round(l.total)} W.`,
      })
    const u = net.ufh.find((x) => x.room === i)
    if (u && src) {
      // Floor surface needed if the underfloor loop carries what the radiators don't.
      const need = Math.max(0, Math.min(l.ufhCapacity, l.total - l.radiatorCapacity))
      const surface = r.setpoint + need / u.c.area / 10.8
      const limit = r.setpoint >= 22 ? 33 : 29
      if (surface > limit)
        warnings.push({ level: 'warn', text: `${r.name}: floor surface would need ${surface.toFixed(1)} °C, above the ${limit} °C comfort limit.` })
    }
  })
  if (src && net.ufh.length && flowTemperature(src, house.simulation.outsideMean, house.simulation.setpoint) > src.ufhMaxFlow + 0.5)
    warnings.push({ level: 'info', text: `Underfloor loops are mixed down to ${src.ufhMaxFlow} °C while radiators get hotter water.` })
  if (src) {
    const cap = sourceCapacity(src, house.simulation.outsideMean - house.simulation.outsideSwing)
    if (cap < totals.total) warnings.push({ level: 'warn', text: `Heat source capacity (${(cap / 1000).toFixed(1)} kW) is below the heat loss (${(totals.total / 1000).toFixed(1)} kW).` })
    if (house.heatSources.length > 1) warnings.push({ level: 'info', text: 'Only the first heat source is simulated.' })
  }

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
    hlc,
    warnings,
    sampleCount: on.times.length,
    solarByRoom: solar.byRoom,
    solarByWindow: solar.byWindow,
    fanPower: net.fan,
    pvKwp: net.pv.reduce((a, p) => a + p.kwp, 0),
  }
}
