import type { House, Opening } from '../model/types'
import { DEFAULT_BATTERY, HEAT_SOURCES, VENTILATION_PRESETS, isElectricRadiator, makeHeatSource, usesGas } from '../model/defaults'
import { runAnnual, type AnnualTotals } from './annual'
import { floorBelowU } from './ground'
import { detectZones } from './zones'

/** A common improvement: how it changes the house, and a rough price to start from. */
export interface Upgrade {
  id: string
  label: string
  detail: string
  /** guide price for this house, €; the user can change it */
  cost: number
  apply: (h: House) => House
}

const outsideArea = (h: House) => {
  let wall = 0
  let glass = 0
  let roof = 0
  let floor = 0
  let cellarCeiling = 0
  const cellars = new Set(h.levels.filter((l) => l.basement).map((l) => l.id))
  const rooms = detectZones(h).rooms
  for (const r of rooms) {
    for (const c of r.exterior) if (c.boundary === 'outside') c.kind === 'wall' ? (wall += c.area) : c.kind === 'window' && (glass += c.area)
    roof += r.roofArea * r.roofFactor
    if (!cellars.has(r.levelId)) floor += r.groundArea
    // Only a cellar that is left cold has anything to gain from a warmer ceiling.
    else if (!r.heated) cellarCeiling += r.neighbors.reduce((a, n) => a + (n.vertical && n.ua > 0 && rooms[n.room].heated ? n.area : 0), 0)
  }
  return { wall, glass, roof, floor, cellarCeiling }
}
const round = (v: number) => Math.max(100, Math.round(v / 100) * 100)

/** The upgrades that would still change something about this house. */
export function availableUpgrades(h: House): Upgrade[] {
  const a = outsideArea(h)
  const b = h.building
  const out: Upgrade[] = []
  const outer = h.walls.filter((w) => w.exposure === 'outside' && !w.open && w.uValue < 6)
  const poor = (o: Opening) => o.kind === 'window' && o.uValue > 1.4
  if (h.openings.some(poor))
    out.push({
      id: 'glazing', label: 'Triple glazing', detail: 'Every window to U 0.8', cost: round(a.glass * 650),
      apply: (x) => ({ ...x, openings: x.openings.map((o) => (poor(o) ? { ...o, uValue: 0.8, gValue: Math.min(o.gValue, 0.5) } : o)) }),
    })
  const ext = new Set(detectZones(h).rooms.flatMap((r) => r.exterior.filter((c) => c.kind === 'wall' && c.boundary === 'outside').map((c) => c.wallId)))
  const thin = outer.filter((w) => ext.has(w.id) && w.uValue > 0.3)
  if (thin.length)
    out.push({
      id: 'walls', label: 'Insulate outer walls', detail: 'Adds about 10 cm of insulation', cost: round(a.wall * 130),
      apply: (x) => ({ ...x, walls: x.walls.map((w) => (thin.some((t) => t.id === w.id) ? { ...w, layers: undefined, uValue: Math.round((1 / (1 / w.uValue + 0.1 / 0.035)) * 100) / 100 } : w)) }),
    })
  if (b.roofBoundary === 'outside' && b.roofU > 0.2)
    out.push({ id: 'roof', label: 'Insulate the roof', detail: 'To U 0.15', cost: round(a.roof * 90), apply: (x) => ({ ...x, building: { ...x.building, roofU: 0.15 } }) })
  if (b.floorBoundary !== 'neighbour' && b.floorU > 0.25 && a.floor > 1)
    out.push({ id: 'floor', label: 'Insulate the ground floor', detail: 'To U 0.2', cost: round(a.floor * 45), apply: (x) => ({ ...x, building: { ...x.building, floorU: 0.2 } }) })
  const cellar = h.levels.find((l) => l.basement)
  if (cellar && a.cellarCeiling > 1 && floorBelowU(h, cellar) > 0.35)
    out.push({ id: 'cellar', label: 'Insulate the basement ceiling', detail: 'To U 0.25, from below', cost: round(a.cellarCeiling * 40), apply: (x) => ({ ...x, levels: x.levels.map((l) => (l.basement ? { ...l, ceilingU: 0.25 } : l)) }) })
  if (b.infiltration > 0.15)
    out.push({ id: 'draught', label: 'Seal draughts', detail: 'Halves the air leakage', cost: 600, apply: (x) => ({ ...x, building: { ...x.building, infiltration: Math.round((x.building.infiltration / 2) * 100) / 100 } }) })
  if (b.ventilation.type !== 'balanced')
    out.push({ id: 'hrv', label: 'Ventilation with heat recovery', detail: 'Balanced, 85% recovered', cost: 7500, apply: (x) => ({ ...x, building: { ...x.building, ventilation: { type: 'balanced', ...VENTILATION_PRESETS.balanced } } }) })
  const src = h.heatSources[0]
  const swap = (type: 'hybrid' | 'heatpump') => (x: House): House => ({
    ...x,
    heatSources: x.heatSources.map((s, i) => {
      if (i) return s
      const next = { ...makeHeatSource(s.levelId, s.position, type), id: s.id, ufhMaxFlow: s.ufhMaxFlow }
      // Keep the old way of control and water as warm as the unit can make: the saving
      // should come from the heat pump, not from radiators that leave the rooms colder.
      return { ...next, flowControl: s.flowControl, designOutsideTemp: s.designOutsideTemp, flowTemp: Math.min(55, s.flowTemp), capacity: type === 'heatpump' ? 9000 : next.capacity }
    }),
    devices: x.devices.map((d) => (type === 'heatpump' && d.kind === 'tank' && d.source === 'combi' ? { ...d, source: 'main' as const } : d)),
  })
  if (src && usesGas(src.type)) {
    if (src.type === 'gasboiler') out.push({ id: 'hybrid', label: HEAT_SOURCES.hybrid.label, detail: 'Beside the existing boiler', cost: 6000, apply: swap('hybrid') })
    out.push({ id: 'heatpump', label: 'All-electric heat pump', detail: 'Replaces the boiler, 9 kW', cost: 14000, apply: swap('heatpump') })
  }
  if (src && h.radiators.some((r) => r.kind === 'panel') && src.type !== 'gasboiler' && src.flowTemp > 45)
    out.push({
      id: 'fanrads', label: 'Fan radiators, cooler water', detail: 'Flow temperature down 10 °C', cost: round(h.radiators.filter((r) => !isElectricRadiator(r)).length * 700),
      apply: (x) => ({
        ...x,
        radiators: x.radiators.map((r) => (r.kind === 'panel' ? { ...r, kind: 'fan' as const, ratedOutput: Math.round(r.ratedOutput * 1.6) } : r)),
        heatSources: x.heatSources.map((s, i) => (i ? s : { ...s, flowTemp: s.flowTemp - 10 })),
      }),
    })
  if (h.simulation.schedule.enabled && !h.simulation.schedule.preheat)
    out.push({ id: 'smart', label: 'Smart thermostat', detail: 'Warm on time after the night', cost: 250, apply: (x) => ({ ...x, simulation: { ...x.simulation, schedule: { ...x.simulation.schedule, preheat: true } } }) })
  if (!b.summer.autoScreens)
    out.push({ id: 'screens', label: 'Automatic outside screens', detail: 'On every window', cost: round(a.glass * 280), apply: (x) => ({ ...x, building: { ...x.building, summer: { ...x.building.summer, autoScreens: true } } }) })
  if (h.pvArrays.length && !h.battery.enabled)
    out.push({ id: 'battery', label: 'Home battery', detail: '10 kWh', cost: 5500, apply: (x) => ({ ...x, battery: { ...DEFAULT_BATTERY, enabled: true, strategy: x.simulation.tariff.mode === 'fixed' ? 'solar' : 'price' } }) })
  return out
}

export interface UpgradeResult {
  id: string
  totals: AnnualTotals
}

/** Totals for the house as it is and with each upgrade on its own. */
export function runUpgrades(h: House, onResult: (r: UpgradeResult) => void) {
  const base = runAnnual(h)
  if (!base) return
  onResult({ id: 'base', totals: base.totals })
  for (const u of availableUpgrades(h)) {
    const r = runAnnual(u.apply(h))
    if (r) onResult({ id: u.id, totals: r.totals })
  }
}

/* ---------------- matching a real energy bill ---------------- */

export interface BillTarget {
  /** m³ of gas and kWh of electricity bought in a year; null when not known */
  gasM3: number | null
  elecKwh: number | null
}

export interface BillFit {
  /** how much leakier than drawn the house seems (1 = as drawn) */
  factor: number
  /** household electricity that makes the total match, kWh, or null when it was not fitted */
  householdKwh: number | null
  gasM3: number
  elecKwh: number
  /** the fit ran into its limits, so the bill can't be explained by insulation alone */
  limited: boolean
}

/** The same house with every loss through the shell scaled. */
export function scaleLosses(h: House, f: number): House {
  const r2 = (v: number) => Math.round(v * 100) / 100
  return {
    ...h,
    walls: h.walls.map((w) => (w.open ? w : { ...w, layers: f === 1 ? w.layers : undefined, uValue: Math.min(4, r2(w.uValue * f)) })),
    levels: h.levels.map((l) => (l.floorU ? { ...l, floorU: Math.min(4, r2(l.floorU * f)) } : l)),
    building: { ...h.building, roofU: Math.min(4, r2(h.building.roofU * f)), floorU: Math.min(4, r2(h.building.floorU * f)), infiltration: Math.min(3, r2(h.building.infiltration * f)) },
  }
}

const usage = (h: House) => {
  const t = runAnnual(h)?.totals
  return { gas: ((t?.heatGas ?? 0) + (t?.dhwGas ?? 0)) / h.simulation.gasKwhPerM3, elec: t?.gridImport ?? 0 }
}

/**
 * Find how leaky the house must be for a year's meter readings to come out.
 * With a gas reading the gas decides, and household electricity then makes up
 * the rest of the electricity. All-electric houses use the electricity reading.
 */
export function fitToBill(h: House, target: BillTarget): BillFit {
  const byGas = target.gasM3 !== null && usage(h).gas > 1
  const goal = byGas ? target.gasM3! : target.elecKwh
  let lo = 0.35
  let hi = 4
  let limited = false
  let factor = 1
  if (goal !== null) {
    const at = (f: number) => (byGas ? usage(scaleLosses(h, f)).gas : usage(scaleLosses(h, f)).elec)
    if (at(lo) >= goal) [factor, limited] = [lo, true]
    else if (at(hi) <= goal) [factor, limited] = [hi, true]
    else {
      for (let k = 0; k < 9; k++) {
        const mid = Math.sqrt(lo * hi)
        if (at(mid) < goal) lo = mid
        else hi = mid
      }
      factor = Math.round(Math.sqrt(lo * hi) * 100) / 100
    }
  }
  let fitted = scaleLosses(h, factor)
  let householdKwh: number | null = null
  if (byGas && target.elecKwh !== null) {
    let a = 0
    let b = 15000
    const set = (kwh: number): House => ({ ...fitted, simulation: { ...fitted.simulation, householdKwh: kwh } })
    for (let k = 0; k < 9; k++) {
      const mid = (a + b) / 2
      if (usage(set(mid)).elec < target.elecKwh) a = mid
      else b = mid
    }
    householdKwh = Math.round((a + b) / 20) * 10
    fitted = set(householdKwh)
  }
  const u = usage(fitted)
  return { factor, householdKwh, gasM3: u.gas, elecKwh: u.elec, limited }
}
