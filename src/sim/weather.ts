import type { WeatherData } from '../model/types'
import type { Climate } from './climate'
import { SHALLOW_SWING, SOIL_LAG, monthlyAt } from './climate'
import { sunPosition } from './solar'

/**
 * Real hourly weather: imported EnergyPlus (EPW) files or a year of
 * historical data from Open-Meteo. Every series is normalised to 8760
 * hours starting 1 January 00:00 (leap days dropped):
 *   temp[i] = air temperature at clock time i:00
 *   ghi/dni/dhi[i] = mean irradiance over [i:00, i+1:00)
 */

export const HOURS = 8760
const LEAP_DAY_START = 59 * 24 // 29 Feb 00:00 in a leap year

export interface Place {
  name: string
  region: string
  latitude: number
  longitude: number
}

export async function geocode(query: string, signal?: AbortSignal): Promise<Place[]> {
  const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(query)}&count=6&language=en&format=json`
  const res = await fetch(url, { signal })
  if (!res.ok) throw new Error(`Place search failed (${res.status})`)
  const json = (await res.json()) as { results?: { name: string; country?: string; admin1?: string; latitude: number; longitude: number }[] }
  return (json.results ?? []).map((r) => ({
    name: r.name,
    region: [r.admin1, r.country].filter(Boolean).join(', '),
    latitude: r.latitude,
    longitude: r.longitude,
  }))
}

const round1 = (v: number) => Math.round(v * 10) / 10
const dropLeapDay = <T,>(a: T[]) => (a.length >= HOURS + 24 ? [...a.slice(0, LEAP_DAY_START), ...a.slice(LEAP_DAY_START + 24)] : a)

/** Fill nulls by linear interpolation (temperature) or with zero (irradiance). */
function clean(values: (number | null)[], interpolate: boolean): number[] {
  const out = values.map((v) => (v === null || !Number.isFinite(v) ? NaN : v))
  if (!interpolate) return out.map((v) => (Number.isNaN(v) ? 0 : v))
  for (let i = 0; i < out.length; i++) {
    if (!Number.isNaN(out[i])) continue
    let a = i - 1
    while (a >= 0 && Number.isNaN(out[a])) a--
    let b = i + 1
    while (b < out.length && Number.isNaN(out[b])) b++
    const va = a >= 0 ? out[a] : out[b]
    const vb = b < out.length ? out[b] : va
    out[i] = a >= 0 && b < out.length ? va + ((vb - va) * (i - a)) / (b - a) : (va ?? 0)
  }
  return out
}

/** One calendar year of reanalysis-based historical weather from Open-Meteo (free, no key). */
export async function fetchOpenMeteoYear(place: Place, year: number, signal?: AbortSignal): Promise<WeatherData> {
  const url =
    `https://archive-api.open-meteo.com/v1/archive?latitude=${place.latitude.toFixed(4)}&longitude=${place.longitude.toFixed(4)}` +
    `&start_date=${year}-01-01&end_date=${year}-12-31` +
    `&hourly=temperature_2m,shortwave_radiation,direct_normal_irradiance,diffuse_radiation&timezone=GMT`
  const res = await fetch(url, { signal })
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { reason?: string } | null
    throw new Error(body?.reason ?? `Weather download failed (${res.status})`)
  }
  const json = (await res.json()) as {
    latitude: number
    longitude: number
    hourly: {
      temperature_2m: (number | null)[]
      shortwave_radiation: (number | null)[]
      direct_normal_irradiance: (number | null)[]
      diffuse_radiation: (number | null)[]
    }
  }
  const h = json.hourly
  const temp = dropLeapDay(clean(h.temperature_2m, true))
  // Open-Meteo radiation is the mean over the *preceding* hour; shift to [i, i+1).
  const shift = (a: (number | null)[]) => {
    const v = dropLeapDay(clean(a, false))
    return v.map((_, i) => Math.max(0, Math.round(v[(i + 1) % v.length])))
  }
  if (temp.length < HOURS) throw new Error('Incomplete year — pick an earlier year')
  return {
    name: place.region ? `${place.name}, ${place.region}` : place.name,
    source: 'open-meteo',
    year,
    latitude: json.latitude,
    longitude: json.longitude,
    timezone: 0,
    temp: temp.slice(0, HOURS).map(round1),
    ghi: shift(h.shortwave_radiation).slice(0, HOURS),
    dni: shift(h.direct_normal_irradiance).slice(0, HOURS),
    dhi: shift(h.diffuse_radiation).slice(0, HOURS),
  }
}

/** Parse an EnergyPlus weather file (EPW), e.g. from climate.onebuilding.org. */
export function parseEPW(text: string, fileName = 'weather.epw'): WeatherData {
  const lines = text.split(/\r?\n/)
  const loc = lines[0]?.split(',') ?? []
  if (loc[0]?.trim().toUpperCase() !== 'LOCATION') throw new Error('Not an EPW file (no LOCATION header)')
  const latitude = parseFloat(loc[6])
  const longitude = parseFloat(loc[7])
  const timezone = parseFloat(loc[8])
  if (![latitude, longitude, timezone].every(Number.isFinite)) throw new Error('EPW header has no valid location')

  let ground: number[] | undefined
  const groundLine = lines.find((l) => l.toUpperCase().startsWith('GROUND TEMPERATURES'))
  if (groundLine) {
    const f = groundLine.split(',')
    if (parseInt(f[1]) > 0) {
      const months = f.slice(6, 18).map(parseFloat)
      if (months.length === 12 && months.every(Number.isFinite)) ground = months
    }
  }

  const rows = lines.filter((l) => /^\s*-?\d{4},\s*\d{1,2},\s*\d{1,2},\s*\d{1,2},/.test(l)).map((l) => l.split(','))
  const kept = rows.filter((f) => !(parseInt(f[1]) === 2 && parseInt(f[2]) === 29))
  if (kept.length < HOURS) throw new Error(`EPW file has ${kept.length} hours of data, expected ${HOURS}`)
  const data = kept.slice(0, HOURS)
  const num = (f: string[], i: number, missing: number) => {
    const v = parseFloat(f[i])
    return Number.isFinite(v) && v < missing ? v : null
  }
  const dry = clean(
    data.map((f) => num(f, 6, 99)),
    true,
  )
  const rad = (i: number) => clean(data.map((f) => num(f, i, 9999)), false).map((v) => Math.max(0, Math.round(v)))
  const years = new Set(data.map((f) => parseInt(f[0])))
  const city = loc[1]?.trim() || fileName.replace(/\.epw$/i, '')
  const country = loc[3]?.trim()
  return {
    name: [city, country].filter(Boolean).join(', '),
    source: 'epw',
    year: years.size === 1 ? [...years][0] : null,
    latitude,
    longitude,
    timezone,
    // EPW values are for the hour *ending* at the stamp: temperature at i:00 is row i−1.
    temp: dry.map((_, i) => round1(dry[(i - 1 + HOURS) % HOURS])),
    ghi: rad(13),
    dni: rad(14),
    dhi: rad(15),
    ground,
  }
}

export interface WeatherSummary {
  mean: number
  min: number
  max: number
  /** heating degree days, base 18 °C */
  hdd: number
  /** annual global horizontal irradiation, kWh/m² */
  ghi: number
  monthly: number[]
}

export function summarizeWeather(w: WeatherData): WeatherSummary {
  let sum = 0
  let min = Infinity
  let max = -Infinity
  let hdd = 0
  let ghi = 0
  const monthly = new Array(12).fill(0)
  const counts = new Array(12).fill(0)
  const starts = [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334, 365]
  for (let d = 0; d < 365; d++) {
    let day = 0
    for (let h = 0; h < 24; h++) {
      const t = w.temp[d * 24 + h]
      day += t
      min = Math.min(min, t)
      max = Math.max(max, t)
      ghi += w.ghi[d * 24 + h]
    }
    day /= 24
    sum += day
    hdd += Math.max(0, 18 - day)
    const m = starts.findIndex((s) => s > d) - 1
    monthly[m] += day
    counts[m]++
  }
  return { mean: sum / 365, min, max, hdd, ghi: ghi / 1000, monthly: monthly.map((v, i) => v / counts[i]) }
}

/** First day of the coldest `days`-day stretch (by mean temperature) in the weather year. */
export function coldestStretch(w: WeatherData, days = 2): number {
  let best = 0
  let bestMean = Infinity
  for (let d = 0; d <= 365 - days; d++) {
    let s = 0
    for (let h = d * 24; h < (d + days) * 24; h++) s += w.temp[h]
    if (s < bestMean) {
      bestMean = s
      best = d
    }
  }
  return best
}

/** Equation of time in hours (sundial vs clock), Spencer/Woolf approximation. */
function equationOfTime(doy: number): number {
  const B = (2 * Math.PI * (doy - 81)) / 364
  return (9.87 * Math.sin(2 * B) - 7.53 * Math.cos(B) - 1.5 * Math.sin(B)) / 60
}

/**
 * A climate driven by the weather data. Hour 0 is 1 January 00:00 plus
 * `startHour`; hours wrap around the year (so spin-up can use late December).
 */
export function weatherClimate(w: WeatherData, startHour = 0): Climate {
  const wrap = (i: number) => ((i % HOURS) + HOURS) % HOURS
  const summary = summarizeWeather(w)
  const ground = w.ground
  const annualMean = summary.mean
  return {
    day: (h) => Math.floor(wrap(Math.floor(h + startHour)) / 24),
    outside: (h) => {
      const x = h + startHour
      const i = Math.floor(x)
      const f = x - i
      const a = w.temp[wrap(i)]
      return a + (w.temp[wrap(i + 1)] - a) * f
    },
    yearMean: annualMean,
    season: (h) => monthlyAt(summary.monthly, wrap(Math.floor(h + startHour)) / 24 - SOIL_LAG),
    ground: (h) => {
      const doy = wrap(Math.floor(h + startHour)) / 24
      return ground ? monthlyAt(ground, doy) : annualMean + SHALLOW_SWING * (monthlyAt(summary.monthly, doy - 45) - annualMean)
    },
    sun: (h) => {
      const x = h + startHour
      const i = wrap(Math.floor(x))
      const doy = Math.floor(i / 24)
      // Clock → local solar time.
      const clock = (((x % 24) + 24) % 24)
      const solar = clock - w.timezone + w.longitude / 15 + equationOfTime(doy + 1)
      const geo = sunPosition(w.latitude, doy + 1, ((solar % 24) + 24) % 24, 0)
      return { altitude: geo.altitude, azimuth: geo.azimuth, ghi: w.ghi[i], dni: w.dni[i], dhi: w.dhi[i] }
    },
  }
}
