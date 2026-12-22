import type { SimulationSettings } from '../model/types'
import { outsideTemperature } from './physics'
import { startDayOfYear, sunPosition, type SunState } from './solar'
import { summarizeWeather, weatherClimate } from './weather'

/** Weather the thermal network is driven by, as functions of hours since the run started. */
export interface Climate {
  outside(hour: number): number
  /** soil just under a ground floor */
  ground(hour: number): number
  /** mean outside temperature over the year, which deep soil settles at */
  yearMean: number
  /** outside temperature averaged over the weeks before, which moves the soil around a basement */
  season(hour: number): number
  sun(hour: number): SunState
  /** day of the year (0 = 1 January), for leaves on trees and dated prices */
  day(hour: number): number
}

/** The short run: one repeating design day from the Climate tab settings, or a stretch of the loaded weather. */
/** Shallow ground follows this share of the outside summer-winter swing. */
export const SHALLOW_SWING = 0.45
/** Soil around a building runs this far behind the weather, days (EN ISO 13370). */
export const SOIL_LAG = 30

/** Soil in the short run: the chosen climate's yearly mean, with the season implied by the ground temperature setting. */
export function scenarioSoil(s: SimulationSettings): { yearMean: number; season: number } {
  const yearMean = s.climateSource === 'weather' && s.weather ? summarizeWeather(s.weather).mean : climateProfile(s.climateProfile).temp.reduce((a, b) => a + b, 0) / 12 + s.climateOffset
  return { yearMean, season: yearMean + (s.groundTemp - yearMean) / SHALLOW_SWING }
}

export function scenarioClimate(s: SimulationSettings): Climate {
  if (s.scenarioWeather && s.weather) return weatherClimate(s.weather, Math.max(0, Math.min(364, Math.round(s.scenarioStartDay))) * 24)
  const doy0 = startDayOfYear(s.month)
  const soil = scenarioSoil(s)
  return {
    outside: (h) => outsideTemperature(s.outsideMean, s.outsideSwing, h),
    ground: () => s.groundTemp,
    yearMean: soil.yearMean,
    season: () => soil.season,
    day: (h) => (doy0 - 1 + Math.floor(h / 24)) % 365,
    sun: (h) => sunPosition(s.latitude, doy0 + Math.floor(h / 24), ((h % 24) + 24) % 24, s.cloudCover),
  }
}

export interface ClimateProfile {
  id: string
  name: string
  latitude: number
  /** monthly mean air temperature, °C */
  temp: number[]
  /** monthly half day–night range, K */
  swing: number[]
  /** monthly mean cloud cover, 0–1 */
  cloud: number[]
}

/** Approximate 1991–2020 climate normals; good enough for annual energy estimates, not for design loads. */
export const CLIMATE_PROFILES: ClimateProfile[] = [
  {
    id: 'debilt',
    name: 'Netherlands (De Bilt)',
    latitude: 52.1,
    temp: [3.6, 3.9, 6.5, 9.8, 13.4, 16.2, 18.4, 18.0, 14.9, 11.0, 7.0, 4.2],
    swing: [2.4, 2.9, 3.6, 4.5, 4.9, 4.8, 4.8, 4.7, 4.3, 3.6, 2.7, 2.3],
    cloud: [0.78, 0.72, 0.66, 0.6, 0.58, 0.6, 0.6, 0.6, 0.62, 0.68, 0.78, 0.8],
  },
  {
    id: 'london',
    name: 'United Kingdom (London)',
    latitude: 51.5,
    temp: [5.2, 5.3, 7.6, 9.9, 13.3, 16.4, 18.7, 18.4, 15.7, 12.0, 8.0, 5.5],
    swing: [2.3, 2.7, 3.4, 4.2, 4.6, 4.8, 4.9, 4.7, 4.2, 3.4, 2.6, 2.2],
    cloud: [0.76, 0.72, 0.68, 0.62, 0.6, 0.6, 0.6, 0.6, 0.64, 0.7, 0.76, 0.78],
  },
  {
    id: 'paris',
    name: 'France (Paris)',
    latitude: 48.9,
    temp: [5.0, 5.6, 8.8, 11.5, 15.2, 18.3, 20.5, 20.3, 16.9, 13.0, 8.3, 5.5],
    swing: [2.4, 2.9, 3.8, 4.6, 4.9, 5.1, 5.3, 5.1, 4.6, 3.8, 2.7, 2.3],
    cloud: [0.74, 0.7, 0.64, 0.6, 0.58, 0.55, 0.5, 0.52, 0.56, 0.64, 0.74, 0.76],
  },
  {
    id: 'berlin',
    name: 'Germany (Berlin)',
    latitude: 52.5,
    temp: [0.6, 1.4, 4.8, 9.4, 14.2, 17.4, 19.6, 19.1, 14.9, 9.9, 5.0, 1.9],
    swing: [2.3, 2.9, 3.9, 5.0, 5.5, 5.5, 5.5, 5.5, 5.0, 3.9, 2.5, 2.1],
    cloud: [0.78, 0.72, 0.64, 0.58, 0.56, 0.56, 0.56, 0.54, 0.6, 0.68, 0.78, 0.8],
  },
  {
    id: 'stockholm',
    name: 'Sweden (Stockholm)',
    latitude: 59.3,
    temp: [-1.6, -1.9, 1.0, 5.6, 11.0, 15.6, 18.5, 17.3, 12.9, 7.6, 3.0, 0.1],
    swing: [1.9, 2.4, 3.5, 4.6, 5.0, 5.0, 4.9, 4.6, 4.0, 3.0, 2.0, 1.7],
    cloud: [0.8, 0.74, 0.64, 0.58, 0.54, 0.56, 0.56, 0.58, 0.64, 0.72, 0.82, 0.84],
  },
]

export function climateProfile(id: string): ClimateProfile {
  return CLIMATE_PROFILES.find((p) => p.id === id) ?? CLIMATE_PROFILES[0]
}

const MID_DOY = [15, 46, 74, 105, 135, 166, 196, 227, 258, 288, 319, 349]

/** Smooth (cyclic, linear) interpolation of a monthly value at a day of the year. */
export function monthlyAt(values: number[], doy: number): number {
  const d = ((doy % 365) + 365) % 365
  let i = MID_DOY.findIndex((m) => m > d) - 1
  if (i === -2) i = 11 // after mid-December
  const j = (i + 1) % 12
  const a = i < 0 ? MID_DOY[11] - 365 : MID_DOY[i]
  const b = j === 0 && i === 11 ? MID_DOY[0] + 365 : MID_DOY[j]
  const f = (d - a) / (b - a)
  const vi = values[(i + 12) % 12]
  return vi + (values[j] - vi) * f
}

/** Small deterministic PRNG so the same house always gets the same "weather". */
function mulberry32(seed: number) {
  return () => {
    seed |= 0
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/**
 * A synthetic year: monthly normals interpolated day by day, plus
 * persistent day-to-day weather (cold spells, mild spells, cloudy and
 * sunny days) from a seeded random walk. Hour 0 is 1 January, 00:00;
 * negative hours wrap to late December for spin-up.
 */
export function annualClimate(s: SimulationSettings): Climate {
  if (s.climateSource === 'weather' && s.weather) return weatherClimate(s.weather)
  const p = climateProfile(s.climateProfile)
  const rnd = mulberry32(20240607)
  const gauss = () => {
    const u = Math.max(1e-9, rnd())
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rnd())
  }
  const days = 365
  const mean = new Float32Array(days)
  const swing = new Float32Array(days)
  const cloud = new Float32Array(days)
  let anomaly = 0
  let cloudAnomaly = 0
  for (let d = 0; d < days; d++) {
    // Winter weather varies more than summer weather.
    const winter = 0.5 + 0.5 * Math.cos((2 * Math.PI * (d - 15)) / 365)
    const sigma = 1.6 + 1.6 * winter
    anomaly = 0.75 * anomaly + Math.sqrt(1 - 0.75 ** 2) * sigma * gauss()
    cloudAnomaly = 0.5 * cloudAnomaly + 0.22 * gauss()
    const c = Math.max(0, Math.min(1, monthlyAt(p.cloud, d) + cloudAnomaly))
    cloud[d] = c
    mean[d] = monthlyAt(p.temp, d) + s.climateOffset + anomaly
    // Clear days have bigger day–night swings than overcast days.
    swing[d] = monthlyAt(p.swing, d) * (1.35 - 0.7 * c)
  }
  const annualMean = p.temp.reduce((a, b) => a + b, 0) / 12 + s.climateOffset
  const dayOf = (h: number) => ((Math.floor(h / 24) % days) + days) % days
  // Daily means change smoothly through the day (interpolated noon to noon).
  const meanAt = (h: number) => {
    const x = h / 24 - 0.5
    const d0 = Math.floor(x)
    const f = x - d0
    const a = mean[((d0 % days) + days) % days]
    const b = mean[(((d0 + 1) % days) + days) % days]
    return a + (b - a) * f
  }
  return {
    outside: (h) => {
      const d = dayOf(h)
      return meanAt(h) - swing[d] * Math.cos((2 * Math.PI * (h - 4)) / 24)
    },
    // Shallow ground lags the air by ~6 weeks with a damped amplitude.
    ground: (h) => annualMean + SHALLOW_SWING * (monthlyAt(p.temp, dayOf(h) - 45) + s.climateOffset - annualMean),
    yearMean: annualMean,
    season: (h) => monthlyAt(p.temp, dayOf(h) - SOIL_LAG) + s.climateOffset,
    day: dayOf,
    sun: (h) => {
      const d = dayOf(h)
      return sunPosition(s.latitude, d + 1, ((h % 24) + 24) % 24, cloud[d])
    },
  }
}

/** Typical design-day settings for a month of a profile (fills the 48 h run). */
export function typicalMonth(id: string, month: number, offset: number) {
  const p = climateProfile(id)
  const m = Math.max(1, Math.min(12, Math.round(month))) - 1
  const annualMean = p.temp.reduce((a, b) => a + b, 0) / 12 + offset
  const doy = MID_DOY[m]
  return {
    outsideMean: Math.round((p.temp[m] + offset) * 10) / 10,
    outsideSwing: Math.round(p.swing[m] * 10) / 10,
    cloudCover: p.cloud[m],
    groundTemp: Math.round((annualMean + SHALLOW_SWING * (monthlyAt(p.temp, doy - 45) + offset - annualMean)) * 10) / 10,
    latitude: p.latitude,
  }
}
