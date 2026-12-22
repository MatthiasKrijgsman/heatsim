import type { BuildingSettings, HeatSource, Radiator, RoomVentilation, UnderfloorSettings } from '../model/types'
import { FLOOR_COVERINGS, isElectricRadiator, usesHeatPump } from '../model/defaults'

/** Volumetric heat capacity of air in Wh/(m³·K). */
export const AIR_WH_PER_M3K = 0.34

/** Radiator exponent (EN 442 typical panel radiator). */
const RADIATOR_N = 1.3
/** Fans make output almost proportional to the temperature difference. */
const FAN_RADIATOR_N = 1.05

/**
 * Radiator heat output (W) for a given flow temperature and room temperature.
 * Uses the arithmetic mean water temperature: Q = Qnom · (ΔT / 50)^n.
 */
export function radiatorOutput(r: Radiator, flowTemp: number, systemDeltaT: number, roomTemp: number): number {
  if (isElectricRadiator(r)) return r.ratedOutput
  const mean = flowTemp - systemDeltaT / 2
  const dT = mean - roomTemp
  if (dT <= 0) return 0
  return r.ratedOutput * Math.pow(dT / 50, r.kind === 'fan' ? FAN_RADIATOR_N : RADIATOR_N)
}

/** Flow temperature from the heat source's control strategy. */
export function flowTemperature(src: HeatSource, outsideTemp: number, setpoint: number): number {
  if (src.flowControl === 'fixed') return src.flowTemp
  // Linear heating curve: setpoint at outside = setpoint, flowTemp at design outside temp.
  const span = setpoint - src.designOutsideTemp
  const f = span > 0 ? (setpoint - outsideTemp) / span : 1
  const flow = setpoint + (src.flowTemp - setpoint) * Math.max(0, Math.min(1.15, f))
  return Math.max(setpoint + src.systemDeltaT, flow)
}

/** Heat pump COP from a fraction of the Carnot limit with realistic approach temperatures. */
/** Water returning from a ground loop stays near this temperature all year, °C. */
export const GROUND_LOOP_TEMP = 9

export function heatPumpCOP(src: HeatSource, flowTemp: number, outsideTemp: number): number {
  const source = src.type === 'groundhp' ? GROUND_LOOP_TEMP : outsideTemp
  const tCond = flowTemp + 3 + 273.15
  const tEvap = source - 6 + 273.15
  const carnot = tCond / Math.max(5, tCond - tEvap)
  return Math.max(1, Math.min(7, carnot * src.carnotEfficiency))
}

/** Heat pump capacity falls as outside temperature drops (rated at A7). */
export function heatPumpCapacity(src: HeatSource, outsideTemp: number): number {
  if (src.type === 'groundhp') return src.capacity
  const factor = Math.max(0.55, Math.min(1.15, 1 + 0.018 * (outsideTemp - 7)))
  return src.capacity * factor
}

/** Gas boiler efficiency: condensing gains below ~55 °C return temperature. */
export function boilerEfficiency(src: HeatSource, returnTemp: number): number {
  const base = src.boilerEfficiency
  const condensing = Math.min(0.99, base + 0.1)
  if (returnTemp <= 30) return condensing
  if (returnTemp >= 57) return base
  const f = (returnTemp - 30) / 27
  return condensing + (base - condensing) * f
}

export function sourceCapacity(src: HeatSource, outsideTemp: number): number {
  if (src.type === 'hybrid') return heatPumpCapacity(src, outsideTemp) + src.boilerCapacity
  return usesHeatPump(src.type) ? heatPumpCapacity(src, outsideTemp) : src.capacity
}

/** Energy a heat source takes in at one moment, W per carrier, and how much of the heat its heat pump made. */
export interface SourceUse {
  elec: number
  gas: number
  district: number
  /** heat from the heat pump, W */
  hpHeat: number
  /** compressor electricity, W (part of elec) */
  hpElec: number
}

/**
 * Energy input to deliver `heat` W. A hybrid runs its heat pump while that is
 * the cheaper half (or while it is warm enough outside) and lets the boiler
 * make the rest. Prices are €/kWh.
 */
export function sourceUse(src: HeatSource, heat: number, flowTemp: number, outsideTemp: number, elecPrice: number, gasPrice: number): SourceUse {
  const use: SourceUse = { elec: 0, gas: 0, district: 0, hpHeat: 0, hpElec: 0 }
  if (heat <= 0) return use
  if (src.type === 'district') use.district = heat
  else if (src.type === 'electric') use.elec = heat
  else if (src.type === 'gasboiler') use.gas = heat / boilerEfficiency(src, flowTemp - src.systemDeltaT)
  else {
    const cop = heatPumpCOP(src, flowTemp, outsideTemp)
    let hp = heat
    if (src.type === 'hybrid') {
      const eff = boilerEfficiency(src, flowTemp - src.systemDeltaT)
      const pumpRuns = src.hybridMode === 'temperature' ? outsideTemp >= src.bivalentTemp : elecPrice / cop <= gasPrice / eff
      hp = pumpRuns ? Math.min(heat, heatPumpCapacity(src, outsideTemp)) : 0
      use.gas = (heat - hp) / eff
    }
    use.hpHeat = hp
    use.hpElec = hp / cop
    use.elec = use.hpElec
  }
  return use
}

/** Lowest output a heat pump can modulate down to, as a share of its capacity. */
const MIN_MODULATION = 0.3
/** Each start costs about this many seconds of running at minimum output. */
const START_LOSS_SECONDS = 90

/**
 * A heat pump asked for less than its minimum output switches on and off.
 * More water in the system means longer runs. Returns starts per hour and
 * the factor by which the electricity use goes up.
 */
export function cycling(capacity: number, load: number, litres: number): { starts: number; factor: number } {
  const min = capacity * MIN_MODULATION
  if (load <= 0 || load >= min) return { starts: 0, factor: 1 }
  const swing = Math.max(20, litres) * 4186 * 5 // J stored over a 5 K swing
  const starts = Math.min(6, ((load * (1 - load / min)) / swing) * 3600)
  return { starts, factor: Math.min(1.3, 1 + (starts * START_LOSS_SECONDS * min) / (load * 3600)) }
}

/** COP of an air conditioner (air to air), heating or cooling a room at `tRoom`. */
export function airToAirCOP(eff: number, tRoom: number, tOut: number, cooling: boolean): number {
  // The coils run warmer and colder than the air they exchange with.
  const hot = (cooling ? tOut + 10 : tRoom + 15) + 273.15
  const cold = (cooling ? tRoom - 12 : tOut - 6) + 273.15
  const carnot = (cooling ? cold : hot) / Math.max(12, hot - cold)
  return Math.max(1, Math.min(8, carnot * eff))
}

/** Outside temperature at hour `h`: coldest around 04:00, warmest around 16:00. */
export function outsideTemperature(mean: number, swing: number, hour: number): number {
  return mean - swing * Math.cos((2 * Math.PI * (hour - 4)) / 24)
}

/**
 * Air-exchange conductances for a room of `volume` m³, in W/K.
 * Infiltration is uncontrolled leakage. The ventilation system's designed
 * airflow loses heat too, minus what a balanced system's heat exchanger
 * recovers from the extract air. `leak` is the share of the usual draughts that
 * reaches the room: walls in the ground let none through.
 */
export function airConductance(b: BuildingSettings, volume: number, own?: RoomVentilation, leak = 1): { infiltration: number; ventilation: number; recovered: number } {
  const infiltration = AIR_WH_PER_M3K * b.infiltration * volume * leak
  const gross = AIR_WH_PER_M3K * (own?.rate ?? b.ventilation.rate) * volume
  const eta = own?.heatRecovery ? Math.min(0.98, own.heatRecovery) : b.ventilation.type === 'balanced' ? Math.max(0, Math.min(0.98, b.ventilation.heatRecovery)) : 0
  return { infiltration, ventilation: gross * (1 - eta), recovered: gross * eta }
}

/** Fans of a single-room heat recovery unit, W per m³/h. */
export const ROOM_UNIT_FAN = 0.25

/** Fan electricity for the whole ventilation system, W. */
export function fanPower(b: BuildingSettings, totalVolume: number): number {
  if (b.ventilation.type === 'natural') return 0
  return b.ventilation.specificFanPower * b.ventilation.rate * totalVolume
}

/** Flow–return difference of an underfloor loop, K. */
export const UFH_LOOP_DT = 5
/** Combined convective + radiative heat transfer coefficient of a heated floor surface, W/(m²·K) (EN 1264). */
export const FLOOR_SURFACE_H = 10.8
/** Warm walls and ceilings pass on less heat than a warm floor, W/(m²·K) (EN 1264-5). */
export const SURFACE_H = { floor: 10.8, wall: 8, ceiling: 6.5 } as const

/** Water-to-screed conductance per m² of covered floor by pipe spacing (mm), W/(m²·K). */
const PIPE_K: [number, number][] = [
  [100, 9],
  [150, 7],
  [200, 5.5],
  [300, 4],
]

export interface UfhCoefficients {
  /** floor area with pipes, m² */
  area: number
  /** water → screed, W/K */
  kWater: number
  /** screed → room (through the floor covering and surface), W/K */
  kRoom: number
  /** screed heat capacity, J/K */
  capacity: number
  /** floor covering resistance, m²K/W */
  coveringR: number
  /** surface to room, W/(m²·K) */
  surfaceH: number
  surface: 'floor' | 'wall' | 'ceiling'
}

/**
 * Underfloor heating as a two-step path: warm water heats the screed, the
 * screed heats the room through the floor covering. The screed's heat
 * capacity is what makes underfloor heating slow to respond — and keeps
 * giving off heat after the water stops.
 */
export function ufhCoefficients(u: UnderfloorSettings, roomArea: number): UfhCoefficients {
  const area = roomArea * Math.max(0.1, Math.min(1, u.coverage))
  let k = PIPE_K[PIPE_K.length - 1][1]
  for (let i = 0; i < PIPE_K.length; i++) {
    const [sp, kv] = PIPE_K[i]
    if (u.pipeSpacing <= sp) {
      if (i === 0) k = kv
      else {
        const [sp0, k0] = PIPE_K[i - 1]
        k = k0 + ((kv - k0) * (u.pipeSpacing - sp0)) / (sp - sp0)
      }
      break
    }
  }
  const surface = u.surface ?? 'floor'
  // Walls and ceilings are plastered over; floors get a covering.
  const coveringR = surface === 'floor' ? (FLOOR_COVERINGS.find((c) => c.value === u.covering)?.resistance ?? 0.02) : 0.02
  const h = 1 / (1 / SURFACE_H[surface] + coveringR)
  const perM2 = u.system === 'dry' ? 35_000 : surface === 'floor' ? 130_000 : 60_000
  return { area, kWater: k * area, kRoom: h * area, capacity: perM2 * area, coveringR, surfaceH: SURFACE_H[surface], surface }
}

/** Mean water temperature in the underfloor loops for a given boiler/heat-pump flow temperature. */
export function ufhWaterTemp(src: HeatSource, flow: number): number {
  return Math.min(flow, src.ufhMaxFlow) - UFH_LOOP_DT / 2
}

/** Steady-state underfloor output (W) at mean water temperature `tw` and room temperature `tr`. */
export function ufhSteadyOutput(c: UfhCoefficients, tw: number, tr: number): number {
  if (tw <= tr) return 0
  return (tw - tr) / (1 / c.kWater + 1 / c.kRoom)
}

/** Floor surface temperature when the screed sits at `ts` in a room at `tr`. */
export function floorSurfaceTemp(c: UfhCoefficients, ts: number, tr: number): number {
  const q = (c.kRoom * (ts - tr)) / c.area // W/m² leaving the surface
  return tr + q / c.surfaceH
}
