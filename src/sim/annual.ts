import type { House, HeatSourceType } from '../model/types'
import { annualClimate } from './climate'
import { gasCo2PerKwh } from '../model/gas'
import { addUse, buildNetwork, createPvLedger, emptyPvTotals, emptyUse, integrate, steadyLosses, USE_KEYS, WOOD_CO2, type EnergyUse, type PvTotals } from './simulate'
import { detectZones } from './zones'

/**
 * A full year (1 Jan – 31 Dec) of the same thermal network, driven by a
 * synthetic climate year from the chosen climate profile. Results are
 * aggregated to months, days and an hourly load-duration curve.
 */

/** Energy in kWh, money in €. */
export interface MonthStats extends EnergyUse {
  /** heat into the rooms from every heating device */
  heat: number
  /** solar gains through windows */
  solar: number
  /** heating, hot water, cooling and fans at full price */
  cost: number
  /** what the meters charge, household and car included */
  bill: number
  co2: number
  /** mean outside / area-weighted indoor temperature, °C */
  outside: number
  indoor: number
  /** PV generation and where it went */
  pv: number
  pvHousehold: number
  pvHeating: number
  pvExport: number
  gridImport: number
  /** electricity used by heating, hot water, cooling and fans */
  heatingElec: number
  batteryCharged: number
  batteryDischarged: number
  /** hours with any lived-in room above 25 °C */
  overheat: number
  /** comfort hours with any room more than 1 K below its setpoint */
  underheated: number
}

export interface AnnualTotals extends Omit<MonthStats, 'outside' | 'indoor'> {
  /** heat per kWh of electricity from the main heat pump, rooms and hot water together (0 = none) */
  scop: number
  /** highest hourly heating load, W, and the outside temperature at that hour */
  peakLoad: number
  peakOutside: number
  /** highest hourly power bought from the grid, W */
  peakGrid: number
  floorArea: number
  minIndoor: number
  /** hours the heating ran at all */
  heatingHours: number
  /** heat pump starts over the year */
  starts: number
  pvKwp: number
  /** € the panels (and battery) take off the electricity bill */
  pvSavings: number
  batteryCycles: number
  /** € the battery adds per year compared with the same house without it */
  batteryGain: number
}

export interface AnnualResult {
  sourceType: HeatSourceType | null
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
  totals: AnnualTotals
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
  const mUse = Array.from({ length: 12 }, emptyUse)
  const hourlyGrid = new Float64Array(HOURS) // J
  let starts = 0
  const mSolar = new Float64Array(12)
  const mOver = new Float64Array(12)
  const mPv: PvTotals[] = Array.from({ length: 12 }, emptyPvTotals)
  const ledger = createPvLedger(house.battery)
  // The same year without a battery, to show what the battery adds.
  const plain = createPvLedger(null)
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
          if (!rooms[i].heated) continue
          if (t > 25) over = true
          if (v.deficit[i] > 1) under = true
          if (t < minIndoor) minIndoor = t
        }
        if (over) mOver[m]++
        if (under) mUnder[m]++
      },
      step(v) {
        // The battery runs through the spin-up week too, so it starts the year settled.
        const counting = v.hour >= 0 && v.hour < HOURS
        const mm = counting ? MONTH_OF_DAY[Math.min(364, Math.floor(v.hour / 24))] : 0
        const stored = ledger.step(v, counting ? mPv[mm] : null)
        plain.step(v, counting ? plainAcc : null)
        if (!counting) return
        const h = Math.floor(v.hour)
        const d = Math.min(364, Math.floor(h / 24))
        const m = MONTH_OF_DAY[d]
        const heatJ = v.delivered * v.dt
        hourlyHeat[h] += heatJ
        hourlyGrid[h] += Math.max(0, v.use.household + v.heatingElec - v.pv - stored) * v.dt
        starts += (v.starts * v.dt) / 3600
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
        addUse(mUse[m], v.use, v.dt)
        mSolar[m] += v.solar * v.dt
        for (let k = 0; k < pvArr.length; k++) pvArr[k] += v.pvByArray[k] * v.dt
      },
    },
  )

  const kwh = (j: number) => j / 3.6e6
  const monthly: MonthStats[] = DAYS_IN_MONTH.map((_, m) => {
    let out = 0
    let inn = 0
    let secs = 0
    for (let d = 0; d < 365; d++) {
      if (MONTH_OF_DAY[d] !== m) continue
      out += dayOut[d]
      inn += dayIn[d]
      secs += dayDt[d]
    }
    const use = { ...mUse[m] }
    for (const k of USE_KEYS) use[k] = kwh(use[k])
    const p = mPv[m]
    return {
      ...use,
      heat: kwh(mHeat[m]),
      solar: kwh(mSolar[m]),
      cost: p.cost,
      bill: p.bill,
      co2:
        (use.heatElec + use.dhwElec + use.coolElec + use.fans) * s.electricityCo2 +
        (use.heatGas + use.dhwGas) * gasCo2PerKwh(s) +
        ((use.heatDistrict + use.dhwDistrict) / 277.78) * s.districtCo2 +
        use.fuel * WOOD_CO2,
      outside: secs ? out / secs : 0,
      indoor: secs ? inn / secs : 0,
      pv: kwh(mPv[m].energy),
      pvHousehold: kwh(mPv[m].household),
      pvHeating: kwh(mPv[m].heating),
      pvExport: kwh(mPv[m].export),
      gridImport: kwh(mPv[m].import),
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
  let peakGrid = 0
  const loads = new Float32Array(HOURS)
  for (let h = 0; h < HOURS; h++) {
    const w = hourlyDt[h] ? hourlyHeat[h] / hourlyDt[h] : 0
    loads[h] = w
    if (w > 1) heatingHours++
    if (hourlyDt[h]) peakGrid = Math.max(peakGrid, hourlyGrid[h] / hourlyDt[h])
    if (w > peakLoad) {
      peakLoad = w
      peakOutside = hourlyDt[h] ? hourlyOut[h] / hourlyDt[h] : 0
    }
  }
  loads.sort().reverse()

  const sum = (k: keyof MonthStats) => monthly.reduce((a, x) => a + x[k], 0)
  const totalUse = Object.fromEntries(USE_KEYS.map((k) => [k, sum(k)])) as unknown as EnergyUse
  const money = (k: 'gross' | 'elecBill') => mPv.reduce((a, p) => a + p[k], 0)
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
      ...totalUse,
      heat: sum('heat'),
      solar: sum('solar'),
      cost: sum('cost'),
      bill: sum('bill'),
      co2: sum('co2'),
      scop: totalUse.hpElec > 0 ? totalUse.hpHeat / totalUse.hpElec : 0,
      peakLoad,
      peakOutside,
      peakGrid,
      floorArea: rooms.reduce((a, r) => a + (r.heated ? r.area : 0), 0) || totalArea,
      overheat: sum('overheat'),
      underheated: sum('underheated'),
      minIndoor,
      heatingHours,
      starts: Math.round(starts),
      pv: sum('pv'),
      pvHousehold: sum('pvHousehold'),
      pvHeating: sum('pvHeating'),
      pvExport: sum('pvExport'),
      gridImport: sum('gridImport'),
      heatingElec: sum('heatingElec'),
      pvKwp: net.pv.reduce((a, p) => a + p.kwp, 0),
      pvSavings: money('gross') - money('elecBill'),
      batteryCharged: sum('batteryCharged'),
      batteryDischarged: sum('batteryDischarged'),
      batteryCycles: house.battery.enabled
        ? sum('batteryDischarged') / Math.max(0.1, house.battery.capacityKwh * (1 - house.battery.reserve))
        : 0,
      batteryGain: plainAcc.elecBill - money('elecBill'),
    },
    ms: ended - started,
  }
}
