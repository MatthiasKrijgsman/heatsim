import type { BuildingSettings, HeatSource, Radiator, UnderfloorSettings } from '../model/types'
import { FLOOR_COVERINGS } from '../model/defaults'

/** Volumetric heat capacity of air in Wh/(m³·K). */
export const AIR_WH_PER_M3K = 0.34

/** Radiator exponent (EN 442 typical panel radiator). */
const RADIATOR_N = 1.3

/**
 * Radiator heat output (W) for a given flow temperature and room temperature.
 * Uses the arithmetic mean water temperature: Q = Qnom · (ΔT / 50)^n.
 */
export function radiatorOutput(r: Radiator, flowTemp: number, systemDeltaT: number, roomTemp: number): number {
  const mean = flowTemp - systemDeltaT / 2
  const dT = mean - roomTemp
  if (dT <= 0) return 0
  return r.ratedOutput * Math.pow(dT / 50, RADIATOR_N)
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
export function heatPumpCOP(src: HeatSource, flowTemp: number, outsideTemp: number): number {
  const tCond = flowTemp + 3 + 273.15
  const tEvap = outsideTemp - 6 + 273.15
  const carnot = tCond / Math.max(5, tCond - tEvap)
  return Math.max(1, Math.min(7, carnot * src.carnotEfficiency))
}

/** Heat pump capacity falls as outside temperature drops (rated at A7). */
export function heatPumpCapacity(src: HeatSource, outsideTemp: number): number {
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
  return src.type === 'heatpump' ? heatPumpCapacity(src, outsideTemp) : src.capacity
}

/** Energy input (W, electric or gas) to deliver `heat` W, and the efficiency/COP used. */
export function sourceInput(src: HeatSource, heat: number, flowTemp: number, outsideTemp: number): { input: number; efficiency: number } {
  if (heat <= 0) return { input: 0, efficiency: 0 }
  if (src.type === 'heatpump') {
    const cop = heatPumpCOP(src, flowTemp, outsideTemp)
    return { input: heat / cop, efficiency: cop }
  }
  const eff = boilerEfficiency(src, flowTemp - src.systemDeltaT)
  return { input: heat / eff, efficiency: eff }
}

/** Outside temperature at hour `h`: coldest around 04:00, warmest around 16:00. */
export function outsideTemperature(mean: number, swing: number, hour: number): number {
  return mean - swing * Math.cos((2 * Math.PI * (hour - 4)) / 24)
}

/**
 * Air-exchange conductances for a room of `volume` m³, in W/K.
 * Infiltration is uncontrolled leakage. The ventilation system's designed
 * airflow loses heat too, minus what a balanced system's heat exchanger
 * recovers from the extract air.
 */
export function airConductance(b: BuildingSettings, volume: number): { infiltration: number; ventilation: number; recovered: number } {
  const infiltration = AIR_WH_PER_M3K * b.infiltration * volume
  const gross = AIR_WH_PER_M3K * b.ventilation.rate * volume
  const eta = b.ventilation.type === 'balanced' ? Math.max(0, Math.min(0.98, b.ventilation.heatRecovery)) : 0
  return { infiltration, ventilation: gross * (1 - eta), recovered: gross * eta }
}

/** Fan electricity for the whole ventilation system, W. */
export function fanPower(b: BuildingSettings, totalVolume: number): number {
  if (b.ventilation.type === 'natural') return 0
  return b.ventilation.specificFanPower * b.ventilation.rate * totalVolume
}

/** Flow–return difference of an underfloor loop, K. */
export const UFH_LOOP_DT = 5
/** Combined convective + radiative heat transfer coefficient of a heated floor surface, W/(m²·K) (EN 1264). */
export const FLOOR_SURFACE_H = 10.8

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
  const coveringR = FLOOR_COVERINGS.find((c) => c.value === u.covering)?.resistance ?? 0.02
  const h = 1 / (1 / FLOOR_SURFACE_H + coveringR)
  const perM2 = u.system === 'dry' ? 35_000 : 130_000
  return { area, kWater: k * area, kRoom: h * area, capacity: perM2 * area, coveringR }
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
  return tr + q / FLOOR_SURFACE_H
}
