import type { SimulationSettings, Vec2 } from '../model/types'

/**
 * Sun position and clear-sky irradiance on vertical glazing.
 *
 * Simple, well-behaved approximations, good enough for hourly heat balances:
 * - declination and hour angle from day-of-year and local solar time
 * - Meinel clear-sky direct normal irradiance with Kasten–Young air mass
 * - cloud cover reduces global irradiance (Kasten–Czeplak) and shifts the
 *   remaining light from direct to diffuse
 * - vertical surfaces see the direct beam by incidence angle, half the sky
 *   diffuse and half the ground-reflected light
 */

const DEG = Math.PI / 180
const MID_MONTH_DOY = [15, 46, 74, 105, 135, 166, 196, 227, 258, 288, 319, 349]
const ALBEDO = 0.2
/** share of a window's area that is glass rather than frame */
export const GLASS_FRACTION = 0.8

export interface SunState {
  /** altitude above the horizon, radians */
  altitude: number
  /** compass azimuth, radians clockwise from north */
  azimuth: number
  /** direct normal irradiance after clouds, W/m² */
  dni: number
  /** diffuse horizontal irradiance after clouds, W/m² */
  dhi: number
  /** global horizontal irradiance after clouds, W/m² */
  ghi: number
}

export function startDayOfYear(month: number): number {
  return MID_MONTH_DOY[Math.max(0, Math.min(11, Math.round(month) - 1))]
}

/** Sun at `hour` hours after midnight of the run's first day (local solar time). */
export function sunAt(s: Pick<SimulationSettings, 'latitude' | 'month' | 'cloudCover'>, hour: number): SunState {
  const doy = startDayOfYear(s.month) + hour / 24
  const decl = 23.44 * DEG * Math.sin((2 * Math.PI * (284 + doy)) / 365)
  const lat = s.latitude * DEG
  const H = 15 * DEG * ((hour % 24) - 12)
  const sinAlt = Math.sin(lat) * Math.sin(decl) + Math.cos(lat) * Math.cos(decl) * Math.cos(H)
  const altitude = Math.asin(Math.max(-1, Math.min(1, sinAlt)))
  const azimuth =
    (Math.atan2(-Math.cos(decl) * Math.sin(H), Math.sin(decl) * Math.cos(lat) - Math.cos(decl) * Math.sin(lat) * Math.cos(H)) + 2 * Math.PI) %
    (2 * Math.PI)
  if (altitude <= 0) return { altitude, azimuth, dni: 0, dhi: 0, ghi: 0 }

  const altDeg = altitude / DEG
  const airMass = 1 / (sinAlt + 0.50572 * Math.pow(altDeg + 6.07995, -1.6364))
  const dniClear = 1353 * Math.pow(0.7, Math.pow(airMass, 0.678))
  const dhiClear = 0.12 * dniClear
  const ghiClear = dniClear * sinAlt + dhiClear

  const c = Math.max(0, Math.min(1, s.cloudCover))
  const ghi = ghiClear * (1 - 0.75 * Math.pow(c, 3.4))
  // Clouds turn direct light into diffuse: fully diffuse when overcast.
  const kdClear = dhiClear / ghiClear
  const kd = kdClear + (1 - kdClear) * Math.pow(c, 1.5)
  const dhi = kd * ghi
  const dni = Math.max(0, (ghi - dhi) / Math.max(0.05, sinAlt))
  return { altitude, azimuth, dni, dhi, ghi }
}

/** Irradiance on a vertical surface whose outward normal faces compass azimuth `facing` (radians). */
export function verticalIrradiance(sun: SunState, facing: number): number {
  if (sun.ghi <= 0) return 0
  const cosInc = Math.cos(sun.altitude) * Math.cos(sun.azimuth - facing)
  return sun.dni * Math.max(0, cosInc) + 0.5 * sun.dhi + 0.5 * ALBEDO * sun.ghi
}

/** Plan-space unit vectors for north and east, given the plan's north rotation. */
export function compassAxes(northAngleDeg: number): { north: Vec2; east: Vec2 } {
  const t = northAngleDeg * DEG
  return { north: { x: Math.sin(t), y: -Math.cos(t) }, east: { x: Math.cos(t), y: Math.sin(t) } }
}

/** Compass azimuth (radians clockwise from north) of a plan-space direction. */
export function planAzimuth(dir: Vec2, northAngleDeg: number): number {
  const { north, east } = compassAxes(northAngleDeg)
  const a = Math.atan2(dir.x * east.x + dir.y * east.y, dir.x * north.x + dir.y * north.y)
  return (a + 2 * Math.PI) % (2 * Math.PI)
}

/** Plan-space horizontal direction towards a compass azimuth. */
export function planDirection(azimuth: number, northAngleDeg: number): Vec2 {
  const { north, east } = compassAxes(northAngleDeg)
  return { x: north.x * Math.cos(azimuth) + east.x * Math.sin(azimuth), y: north.y * Math.cos(azimuth) + east.y * Math.sin(azimuth) }
}

export function compassLabel(azimuth: number): string {
  const names = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW']
  return names[Math.round(((azimuth / DEG) % 360) / 45) % 8]
}
