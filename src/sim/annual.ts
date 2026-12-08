import type { House } from '../model/types'
import { annualClimate } from './climate'
import { gasCo2PerKwh, gasPricePerKwh } from '../model/gas'
import { buildNetwork, createPvLedger, emptyPvTotals, integrate, steadyLosses } from './simulate'
import { detectZones } from './zones'

/**
 * A full year (1 Jan – 31 Dec) of the same thermal network, driven by a
 * synthetic climate year from the chosen climate profile. Results are
 * aggregated to months, days and an hourly load-duration curve.
 */

export interface MonthStats {
  /** heat delivered by the heating system, kWh */
  heat: number
  /** electricity or gas into the heat source, kWh */
  input: number
  /** ventilation fans, kWh */
  fan: number
  /** solar gains through windows, kWh */
  solar: number
  cost: number
  co2: number
  /** mean outside / area-weighted indoor temperature, °C */
  outside: number
  indoor: number
  /** PV generation and where it went, kWh */
  pv: number
  pvHousehold: number
  pvHeating: number
  pvExport: number
  /** electricity used by the heating (heat pump + fans), kWh */
  heatingElec: number
  batteryCharged: number
  batteryDischarged: number
  /** hours with any room above 25 °C */
  overheat: number
  /** comfort hours with any room more than 1 K below its setpoint */
  underheated: number
}

export interface AnnualResult {
  sourceType: 'heatpump' | 'gasboiler' | null
  monthly: MonthStats[]
  daily: {
    outside: Float32Array
    indoor: Float32Array
    /** heat delivered per day, kWh */
    heat: Float32Array
    /** solar gains per day, kWh */
    solar: Float32Array
  }
  /** hourly heating load (W), sorted from highest to lowest */
  loadDuration: Float32Array
  totals: {
    heat: number
    input: number
    fan: number
    solar: number
    cost: number
    co2: number
    /** seasonal COP (heat pump) or seasonal efficiency (boiler) */
    seasonal: number
    /** highest hourly heating load, W, and the outside temperature at that hour */
    peakLoad: number
    peakOutside: number
    floorArea: number
    overheat: number
    underheated: number
    minIndoor: number
    /** hours the heating ran at all */
    heatingHours: number
    pv: number
    pvHousehold: number
    pvHeating: number
    pvExport: number
    heatingElec: number
    pvKwp: number
    /** € saved by PV: avoided purchases at the electricity price plus export at the feed-in price */
    pvSavings: number
    /** battery: energy delivered per year, kWh; equivalent full cycles; € it adds to the PV savings */
    batteryDischarged: number
    batteryCycles: number
    batteryGain: number
  }
  /** PV energy per array id over the year, kWh */
  pvByArray: Record<string, number>
  ms: number
}

const DAYS_IN_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
const MONTH_OF_DAY = new Uint8Array(365)
{
  let d = 0
  DAYS_IN_MONTH.forEach((len, m) => {
    for (let k = 0; k < len; k++) MONTH_OF_DAY[d++] = m
  })
}
const HOURS = 8760

export function runAnnual(house: House): AnnualResult | null {
  const started = typeof performance !== 'undefined' ? performance.now() : Date.now()
  const zones = detectZones(house)
  const rooms = zones.rooms
  if (!rooms.length) return null
  const s = house.simulation
  const src = house.heatSources[0]
  const net = buildNetwork(house, rooms)
  const { losses } = steadyLosses(house, net)
  const climate = annualClimate(s)
  const n = rooms.length
  const totalArea = rooms.reduce((a, r) => a + r.area, 0) || 1

  const hourlyHeat = new Float64Array(HOURS) // J
  const hourlyOut = new Float64Array(HOURS) // °C·s
  const hourlyDt = new Float64Array(HOURS)
  const dayOut = new Float64Array(365)
  const dayIn = new Float64Array(365)
  const dayDt = new Float64Array(365)
  const dayHeat = new Float64Array(365)
  const daySolar = new Float64Array(365)
  const mHeat = new Float64Array(12)
  const mInput = new Float64Array(12)
  const mSolar = new Float64Array(12)
  const mOver = new Float64Array(12)
  const mPv = Array.from({ length: 12 }, emptyPvTotals)
  const ledger = createPvLedger(house.battery, net.householdW)
  // The same year without a battery, to show what the battery adds.
  const plain = createPvLedger(null, net.householdW)
  const plainAcc = emptyPvTotals()
  const pvArr = new Float64Array(net.pv.length)
  const mUnder = new Float64Array(12)
  let minIndoor = Infinity

  integrate(
    house,
    net,
    true,
    losses,
    // One week of late-December weather first so the thermal mass settles.
    { climate, startHour: -168, endHour: HOURS - 1e-6, sampleSeconds: 3600, maxDt: 120 },
    {
      sample(v) {
        if (v.hour < 0 || v.hour >= HOURS) return
        const m = MONTH_OF_DAY[Math.min(364, Math.floor(v.hour / 24))]
        let over = false
        let under = false
        for (let i = 0; i < n; i++) {
          const t = v.T[i]
          if (t > 25) over = true
          if (v.comfort && t < rooms[i].setpoint - 1) under = true
          if (t < minIndoor) minIndoor = t
        }
        if (over) mOver[m]++
        if (under) mUnder[m]++
      },
      step(v) {
        // The battery runs through the spin-up week too, so it starts the year settled.
        const counting = v.hour >= 0 && v.hour < HOURS
        const mm = counting ? MONTH_OF_DAY[Math.min(364, Math.floor(v.hour / 24))] : 0
        ledger.step(v, counting ? mPv[mm] : null)
        plain.step(v, counting ? plainAcc : null)
        if (!counting) return
        const h = Math.floor(v.hour)
        const d = Math.min(364, Math.floor(h / 24))
        const m = MONTH_OF_DAY[d]
        const heatJ = v.delivered * v.dt
        hourlyHeat[h] += heatJ
        hourlyOut[h] += v.tOut * v.dt
        hourlyDt[h] += v.dt
        let avg = 0
        for (let i = 0; i < n; i++) avg += v.T[i] * rooms[i].area
        dayIn[d] += (avg / totalArea) * v.dt
        dayOut[d] += v.tOut * v.dt
        dayDt[d] += v.dt
        dayHeat[d] += heatJ
        daySolar[d] += v.solar * v.dt
        mHeat[m] += heatJ
        mInput[m] += v.input * v.dt
        mSolar[m] += v.solar * v.dt
        for (let k = 0; k < pvArr.length; k++) pvArr[k] += v.pvByArray[k] * v.dt
      },
    },
  )

  const kwh = (j: number) => j / 3.6e6
  const price = src?.type === 'gasboiler' ? gasPricePerKwh(s) : s.electricityPrice
  const co2f = src?.type === 'gasboiler' ? gasCo2PerKwh(s) : s.electricityCo2
  const fanPerHourKwh = net.fan / 1000

  const monthly: MonthStats[] = DAYS_IN_MONTH.map((days, m) => {
    let out = 0
    let inn = 0
    let secs = 0
    for (let d = 0; d < 365; d++) {
      if (MONTH_OF_DAY[d] !== m) continue
      out += dayOut[d]
      inn += dayIn[d]
      secs += dayDt[d]
    }
    const input = kwh(mInput[m])
    const fan = fanPerHourKwh * days * 24
    return {
      heat: kwh(mHeat[m]),
      input,
      fan,
      solar: kwh(mSolar[m]),
      cost: input * price + fan * s.electricityPrice,
      co2: input * co2f + fan * s.electricityCo2,
      outside: secs ? out / secs : 0,
      indoor: secs ? inn / secs : 0,
      pv: kwh(mPv[m].energy),
      pvHousehold: kwh(mPv[m].household),
      pvHeating: kwh(mPv[m].heating),
      pvExport: kwh(mPv[m].export),
      heatingElec: kwh(mPv[m].heatingElec),
      batteryCharged: kwh(mPv[m].charged),
      batteryDischarged: kwh(mPv[m].discharged),
      overheat: mOver[m],
      underheated: mUnder[m],
    }
  })

  let peakLoad = 0
  let peakOutside = 0
  let heatingHours = 0
  const loads = new Float32Array(HOURS)
  for (let h = 0; h < HOURS; h++) {
    const w = hourlyDt[h] ? hourlyHeat[h] / hourlyDt[h] : 0
    loads[h] = w
    if (w > 1) heatingHours++
    if (w > peakLoad) {
      peakLoad = w
      peakOutside = hourlyDt[h] ? hourlyOut[h] / hourlyDt[h] : 0
    }
  }
  loads.sort().reverse()

  const sum = (k: keyof MonthStats) => monthly.reduce((a, x) => a + x[k], 0)
  const heat = sum('heat')
  const input = sum('input')
  const daily = {
    outside: Float32Array.from(dayOut, (v, d) => (dayDt[d] ? v / dayDt[d] : 0)),
    indoor: Float32Array.from(dayIn, (v, d) => (dayDt[d] ? v / dayDt[d] : 0)),
    heat: Float32Array.from(dayHeat, kwh),
    solar: Float32Array.from(daySolar, kwh),
  }
  const ended = typeof performance !== 'undefined' ? performance.now() : Date.now()
  return {
    sourceType: src?.type ?? null,
    monthly,
    daily,
    loadDuration: loads,
    pvByArray: Object.fromEntries(net.pv.map((p, k) => [p.id, kwh(pvArr[k])])),
    totals: {
      heat,
      input,
      fan: sum('fan'),
      solar: sum('solar'),
      cost: sum('cost'),
      co2: sum('co2'),
      seasonal: input > 0 ? heat / input : 0,
      peakLoad,
      peakOutside,
      floorArea: totalArea,
      overheat: sum('overheat'),
      underheated: sum('underheated'),
      minIndoor,
      heatingHours,
      pv: sum('pv'),
      pvHousehold: sum('pvHousehold'),
      pvHeating: sum('pvHeating'),
      pvExport: sum('pvExport'),
      heatingElec: sum('heatingElec'),
      pvKwp: net.pv.reduce((a, p) => a + p.kwp, 0),
      pvSavings: (sum('pvHousehold') + sum('pvHeating')) * s.electricityPrice + sum('pvExport') * s.feedInPrice,
      batteryDischarged: sum('batteryDischarged'),
      batteryCycles: house.battery.enabled
        ? sum('batteryDischarged') / Math.max(0.1, house.battery.capacityKwh * (1 - house.battery.reserve))
        : 0,
      batteryGain:
        (sum('pvHousehold') + sum('pvHeating')) * s.electricityPrice +
        sum('pvExport') * s.feedInPrice -
        (kwh(plainAcc.household + plainAcc.heating) * s.electricityPrice + kwh(plainAcc.export) * s.feedInPrice),
    },
    ms: ended - started,
  }
}
