import type { BuildingSettings, HeatSource, Radiator } from '../model/types'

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
