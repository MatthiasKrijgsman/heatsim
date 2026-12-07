import type { SimulationSettings } from './types'

/**
 * Natural gas is billed per m³ but the simulation works in kWh of fuel
 * energy. These convert using the calorific value from the settings.
 */

type GasSettings = Pick<SimulationSettings, 'gasKwhPerM3' | 'gasPricePerM3' | 'gasCo2PerM3'>

export function gasM3(kwh: number, s: GasSettings): number {
  return kwh / Math.max(0.1, s.gasKwhPerM3)
}

export function gasPricePerKwh(s: GasSettings): number {
  return s.gasPricePerM3 / Math.max(0.1, s.gasKwhPerM3)
}

export function gasCo2PerKwh(s: GasSettings): number {
  return s.gasCo2PerM3 / Math.max(0.1, s.gasKwhPerM3)
}

/** "1,234 m³" with sensible precision. */
export function fmtM3(m3: number): string {
  if (!Number.isFinite(m3)) return '—'
  if (m3 >= 100) return `${Math.round(m3).toLocaleString()} m³`
  if (m3 >= 10) return `${m3.toFixed(1)} m³`
  return `${m3.toFixed(2)} m³`
}
