import type { PriceData, SimulationSettings } from '../model/types'
import { gasPricePerKwh } from '../model/gas'

/** What energy costs, hour by hour through the year. */
export interface Prices {
  /** buying electricity, €/kWh */
  elec(day: number, hour: number): number
  /** buying gas, €/kWh of fuel */
  gas(day: number): number
  /** selling electricity, €/kWh */
  feedIn(day: number, hour: number): number
  /** all 24 purchase prices of a day */
  dayPrices(day: number): Float64Array
  /** prices change within a day, so shifting use makes sense */
  varies: boolean
}

const HOURS = 8760

/** Day/night meters: off-peak from 23:00 to 07:00 and all weekend. The year is taken to start on a Friday, like 2027. */
const isOffPeak = (day: number, hour: number) => hour < 7 || hour >= 23 || (day + 4) % 7 >= 5

export function makePrices(s: SimulationSettings): Prices {
  const t = s.tariff
  const spot = t.mode === 'market' && t.data?.elec?.length === HOURS ? t.data.elec : null
  const gasSpot = t.mode === 'market' && t.data?.gas?.length === 365 ? t.data.gas : null
  const elec = spot
    ? (d: number, h: number) => (spot[d * 24 + h] + t.elecSurcharge) * (1 + t.vat)
    : t.mode === 'daynight'
      ? (d: number, h: number) => (isOffPeak(d, h) ? t.offPeakPrice : s.electricityPrice)
      : () => s.electricityPrice
  const cache = new Map<number, Float64Array>()
  return {
    elec,
    gas: gasSpot ? (d) => ((gasSpot[d] + t.gasSurcharge) * (1 + t.vat)) / Math.max(0.1, s.gasKwhPerM3) : () => gasPricePerKwh(s),
    feedIn: spot ? (d, h) => spot[d * 24 + h] - t.exportFee : () => s.feedInPrice,
    dayPrices(day) {
      let p = cache.get(day)
      if (!p) {
        p = Float64Array.from({ length: 24 }, (_, h) => elec(day, h))
        cache.set(day, p)
      }
      return p
    },
    varies: !!spot || t.mode === 'daynight',
  }
}

/** Is `hour` among the `n` cheapest of the given hours of the day? Ties go to the earliest hour. */
export function isCheapHour(prices: Float64Array, hour: number, n: number, hours?: number[]): boolean {
  let rank = 0
  const p = prices[hour]
  for (const h of hours ?? ALL_HOURS) if (prices[h] < p || (prices[h] === p && h < hour)) rank++
  return rank < n
}
const ALL_HOURS = Array.from({ length: 24 }, (_, h) => h)

/* ---------------- loading a year of prices ---------------- */

const DAY_MS = 86_400_000

/** Offset of Dutch clock time from UTC at a moment, hours (summer time runs from the last Sunday of March to that of October). */
function dutchOffset(ms: number): number {
  const y = new Date(ms).getUTCFullYear()
  const lastSunday = (month: number) => {
    const end = Date.UTC(y, month + 1, 0, 1)
    return end - new Date(end).getUTCDay() * DAY_MS
  }
  return ms >= lastSunday(2) && ms < lastSunday(9) ? 2 : 1
}

/** Hour index 0–8759 of a moment in a year by Dutch clock time, or −1 outside it and on 29 February. */
function hourOfYear(ms: number, year: number): number {
  const local = new Date(ms + dutchOffset(ms) * 3_600_000)
  if (local.getUTCFullYear() !== year) return -1
  const m = local.getUTCMonth()
  if (m === 1 && local.getUTCDate() === 29) return -1
  const day = Math.round((Date.UTC(2023, m, local.getUTCDate()) - Date.UTC(2023, 0, 1)) / DAY_MS)
  return day * 24 + local.getUTCHours()
}

/** Average timestamped values into slots of a year; short gaps take the value before them. */
function toSeries(points: { slot: number; value: number }[], length: number, what: string): number[] {
  const sum = new Float64Array(length)
  const n = new Float64Array(length)
  for (const p of points) {
    if (p.slot < 0 || p.slot >= length || !Number.isFinite(p.value)) continue
    sum[p.slot] += p.value
    n[p.slot]++
  }
  const filled = n.reduce((a, c) => a + (c > 0 ? 1 : 0), 0)
  if (filled < length * 0.95) throw new Error(`Only ${Math.round((filled / length) * 100)}% of the year has ${what} prices. A full year is needed`)
  const out = new Array<number>(length)
  let last = 0
  for (let i = 0; i < length; i++)
    if (n[i]) {
      last = sum[i] / n[i]
      break
    }
  for (let i = 0; i < length; i++) {
    if (n[i]) last = sum[i] / n[i]
    out[i] = Math.round(last * 1e5) / 1e5
  }
  return out
}

export function seriesFromPoints(points: { ms: number; value: number }[], year: number, kind: 'elec' | 'gas'): number[] {
  return kind === 'elec'
    ? toSeries(points.map((p) => ({ slot: hourOfYear(p.ms, year), value: p.value })), HOURS, 'electricity')
    : toSeries(points.map((p) => {
        const h = hourOfYear(p.ms, year)
        return { slot: h < 0 ? -1 : Math.floor(h / 24), value: p.value }
      }), 365, 'gas')
}

/** Parse a number written the Dutch (1.234,56) or the English way (1,234.56). */
function parseNumber(raw: string): number {
  let t = raw.replace(/[€\s"]/g, '')
  if (/,\d+$/.test(t)) t = t.replace(/\./g, '').replace(',', '.')
  else t = t.replace(/,/g, '')
  return t === '' ? NaN : Number(t)
}

/** Timestamp in ms from ISO or Dutch notation. Times without a zone are Dutch clock time. */
function parseTime(raw: string): number {
  const t = raw.replace(/"/g, '').trim()
  if (/(Z|[+-]\d{2}:?\d{2})$/.test(t) && t.includes(':')) return Date.parse(t)
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ](\d{1,2}):(\d{2}))?/.exec(t)
  let [y, mo, d, h, mi] = m ? [+m[1], +m[2], +m[3], +(m[4] ?? 0), +(m[5] ?? 0)] : [0, 0, 0, 0, 0]
  if (!m) {
    m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})(?:[T ,]+(\d{1,2}):(\d{2}))?/.exec(t)
    if (!m) return NaN
    ;[d, mo, y, h, mi] = [+m[1], +m[2], +m[3], +(m[4] ?? 0), +(m[5] ?? 0)]
  }
  const guess = Date.UTC(y, mo - 1, d, h, mi)
  return guess - dutchOffset(guess - 3_600_000) * 3_600_000
}

/**
 * Prices from a CSV file: a date/time in the first column and a price in
 * another. Hourly or quarter-hourly rows are electricity, daily rows are gas.
 * €/MWh is recognised by its size or the header and converted.
 */
export function parsePriceCsv(text: string, kind: 'elec' | 'gas'): { year: number; values: number[] } {
  const lines = text.split(/\r?\n/).filter((l) => l.trim())
  const semi = lines.slice(0, 5).join('').includes(';')
  const tab = !semi && lines.slice(0, 5).join('').includes('\t')
  const split = (l: string) => (semi ? l.split(';') : tab ? l.split('\t') : (l.match(/("[^"]*"|[^,]*)(,|$)/g) ?? []).map((c) => c.replace(/,$/, '')))
  const rows = lines.map(split)
  const data = rows.map((r) => ({ ms: parseTime(r[0] ?? ''), cells: r.slice(1) })).filter((r) => Number.isFinite(r.ms))
  if (data.length < 300) throw new Error('No dated rows found. The first column needs a date or date and time')
  const header = rows.find((r) => !Number.isFinite(parseTime(r[0] ?? '')))?.slice(1) ?? []
  // The price column: named in the header, otherwise the last one that holds numbers.
  const width = Math.max(...data.slice(0, 50).map((r) => r.cells.length))
  const numeric = Array.from({ length: width }, (_, c) => c).filter((c) => data.slice(0, 50).every((r) => Number.isFinite(parseNumber(r.cells[c] ?? ''))))
  const named = numeric.find((c) => /pri[cj]|prijs|eur|€/i.test(header[c] ?? ''))
  const col = named ?? numeric[numeric.length - 1]
  if (col === undefined) throw new Error('No price column found')
  const points = data.map((r) => ({ ms: r.ms, value: parseNumber(r.cells[col] ?? '') }))
  const sizes = points.map((p) => Math.abs(p.value)).sort((a, b) => a - b)
  const perMwh = /mwh/i.test(header[col] ?? '') || sizes[Math.floor(sizes.length / 2)] > 5
  const scale = perMwh ? (kind === 'gas' ? 0.00977 : 0.001) : 1
  // The calendar year most rows belong to.
  const counts = new Map<number, number>()
  for (const p of points) {
    const y = new Date(p.ms + 2 * 3_600_000).getUTCFullYear()
    counts.set(y, (counts.get(y) ?? 0) + 1)
  }
  const year = [...counts].sort((a, b) => b[1] - a[1])[0][0]
  return { year, values: seriesFromPoints(points.map((p) => ({ ...p, value: p.value * scale })), year, kind) }
}

const wait = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const t = setTimeout(resolve, ms)
    signal?.addEventListener('abort', () => {
      clearTimeout(t)
      reject(new DOMException('Aborted', 'AbortError'))
    })
  })

async function getJson(url: string, signal?: AbortSignal): Promise<unknown> {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, { signal })
    if (res.ok) return res.json()
    if (res.status !== 429 || attempt >= 2) throw new Error(`Price download failed (${res.status})`)
    // Too many requests: the service says how long to wait.
    await wait((Number(res.headers.get('Retry-After')) || 30) * 1000, signal)
  }
}

/** The feed refuses more than a month per request, counted from the first day. */
const CHUNK_DAYS = 28

/** A calendar year of Dutch market prices before tax from EnergyZero's public price feed, which browsers may call directly. */
async function fetchYear(year: number, kind: 'elec' | 'gas', signal?: AbortSignal): Promise<number[]> {
  const end = Date.UTC(year + 1, 0, 1)
  const starts: number[] = []
  for (let t = Date.UTC(year, 0, 1) - DAY_MS; t < end; t += CHUNK_DAYS * DAY_MS) starts.push(t)
  const points: { ms: number; value: number }[] = []
  // A few at a time: quick enough, and gentle on a free service.
  for (let i = 0; i < starts.length; i += 4)
    await Promise.all(
      starts.slice(i, i + 4).map(async (t) => {
        const from = new Date(t).toISOString()
        const till = new Date(Math.min(end, t + CHUNK_DAYS * DAY_MS) - 1).toISOString()
        const json = (await getJson(
          `https://api.energyzero.nl/v1/energyprices?fromDate=${from}&tillDate=${till}&interval=4&usageType=${kind === 'gas' ? 3 : 1}&inclBtw=false`,
          signal,
        )) as { Prices?: { price: number; readingDate: string }[] }
        for (const p of json.Prices ?? []) points.push({ ms: Date.parse(p.readingDate), value: p.price })
      }),
    )
  return seriesFromPoints(points, year, kind)
}

/** Hourly day-ahead electricity prices, €/kWh. */
export const fetchElectricityYear = (year: number, signal?: AbortSignal) => fetchYear(year, 'elec', signal)

/** Daily gas prices, €/m³. */
export const fetchGasYear = (year: number, signal?: AbortSignal) => fetchYear(year, 'gas', signal)

/** Average, lowest and highest value per month of a yearly series. */
export function monthlyMeans(values: number[]): number[] {
  const perDay = values.length / 365
  const len = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
  let d = 0
  return len.map((n) => {
    const slice = values.slice(d * perDay, (d + n) * perDay)
    d += n
    return slice.reduce((a, b) => a + b, 0) / Math.max(1, slice.length)
  })
}

export const mergePrices = (old: PriceData | null, next: Partial<PriceData>): PriceData => ({
  name: '',
  source: '',
  year: null,
  ...(old && next.year === old.year ? old : {}),
  ...next,
})
