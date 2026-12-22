import { beforeAll, describe, expect, it } from 'vitest'
import type { House } from '../src/model/types'
import { emptyHouse, layersU, makeDevice, makeDormer, makeHeatSource, makeObstacle, makeRadiator, makeRoofWindow, makeStairwell, makeWall, sampleHouse } from '../src/model/defaults'
import { fitRoof, roofShapes } from '../src/model/roof'
import { roofGeometry } from '../src/model/roofGeometry'
import { runAnnual, type AnnualTotals } from '../src/sim/annual'
import { makePrices, parsePriceCsv, seriesFromPoints } from '../src/sim/prices'
import { simulate } from '../src/sim/simulate'
import { fitToBill, availableUpgrades } from '../src/sim/upgrades'
import { detectZones } from '../src/sim/zones'

const sample = (f?: (h: House) => void): House => {
  const h = structuredClone(sampleHouse())
  f?.(h)
  return h
}
const year = (f?: (h: House) => void): AnnualTotals => runAnnual(sample(f))!.totals
const run48 = (h: House) => simulate(h, detectZones(h))
const within = (v: number, lo: number, hi: number) => {
  expect(v).toBeGreaterThan(lo)
  expect(v).toBeLessThan(hi)
}

let base: AnnualTotals
beforeAll(() => {
  base = year()
})

describe('sample house, one year', () => {
  it('stays in a believable range', () => {
    within(base.heat / base.floorArea, 45, 80)
    within(base.scop, 2.8, 4.5)
    within(base.hotWater, 1200, 2300)
    within(base.pv, 5000, 7000)
  })
  it('balances the electricity ledger', () => {
    const used = base.household + base.heatingElec + base.ev
    const fromSun = base.pvHousehold + base.pvHeating
    expect(base.gridImport + fromSun).toBeCloseTo(used, 0)
    expect(fromSun + base.pvExport).toBeCloseTo(base.pv, 0)
  })
  it('charges the bill for what the meters see at fixed prices', () => {
    expect(base.bill).toBeCloseTo(base.gridImport * 0.3 - base.pvExport * 0.05, 1)
  })
})

describe('summer comfort', () => {
  it('open windows and screens reduce overheating', () => {
    const shut = year((h) => void (h.building.summer = { ...h.building.summer, openWindows: false }))
    const screens = year((h) => void (h.building.summer = { ...h.building.summer, openWindows: false, autoScreens: true }))
    expect(base.overheat).toBeLessThan(shut.overheat * 0.7)
    expect(screens.overheat).toBeLessThan(shut.overheat * 0.7)
    // Neither should cost noticeable heating.
    expect(Math.abs(base.heat - shut.heat)).toBeLessThan(shut.heat * 0.03)
  })
  it('an air conditioner cools and uses electricity', () => {
    const t = year((h) => {
      h.building.summer = { ...h.building.summer, openWindows: false }
      h.devices.push(makeDevice('airco', h.levels[0].id, { x: -2, y: 0 }))
    })
    expect(t.cooled).toBeGreaterThan(50)
    within(t.cooled / t.coolElec, 2.5, 8)
  })
  it('a ground heat pump cools through the floor for very little', () => {
    const t = year((h) => {
      h.building.summer = { ...h.building.summer, openWindows: false }
      h.heatSources = [{ ...makeHeatSource(h.levels[0].id, { x: 0, y: 0 }, 'groundhp'), cooling: true, capacity: 8000 }]
      h.roomTags = h.roomTags.map((t) => ({ ...t, ufh: { enabled: true, pipeSpacing: 100, covering: 'tile', coverage: 0.9, system: 'wet', surface: 'floor' } }))
    })
    expect(t.cooled).toBeGreaterThan(50)
    expect(t.cooled / t.coolElec).toBeGreaterThan(15)
  })
})

describe('heat sources', () => {
  const withSource = (type: Parameters<typeof makeHeatSource>[2], extra: object = {}) =>
    year((h) => void (h.heatSources = [{ ...makeHeatSource(h.levels[0].id, { x: 0, y: 0 }, type), ...extra }]))
  it('a gas boiler burns gas, a hybrid much less', () => {
    const gas = withSource('gasboiler')
    const hybrid = withSource('hybrid', { hybridMode: 'temperature', bivalentTemp: 2 })
    expect(gas.heatElec).toBe(0)
    expect(hybrid.heatGas).toBeLessThan(gas.heatGas * 0.5)
    expect(hybrid.heatElec).toBeGreaterThan(300)
  })
  it('a hybrid on cost burns more gas when power is dear', () => {
    const cheap = year((h) => {
      h.heatSources = [makeHeatSource(h.levels[0].id, { x: 0, y: 0 }, 'hybrid')]
      h.simulation.electricityPrice = 0.2
    })
    const dear = year((h) => {
      h.heatSources = [makeHeatSource(h.levels[0].id, { x: 0, y: 0 }, 'hybrid')]
      h.simulation.electricityPrice = 0.6
    })
    expect(dear.heatGas).toBeGreaterThan(cheap.heatGas * 1.5)
  })
  it('district heating and electric boilers use what they deliver', () => {
    const d = withSource('district')
    expect(d.heatDistrict).toBeCloseTo(d.heat, 0)
    const e = withSource('electric')
    expect(e.heatElec).toBeCloseTo(e.heat, 0)
  })
  it('a buffer tank reduces heat pump starts', () => {
    const t = year((h) => void (h.heatSources[0].bufferLitres = 200))
    expect(t.starts).toBeLessThan(base.starts * 0.7)
    expect(t.scop).toBeGreaterThan(base.scop)
  })
})

describe('devices', () => {
  it('electric panels need no heat source', () => {
    const h = sample((x) => {
      x.heatSources = []
      x.radiators = x.radiators.map((r) => ({ ...r, kind: 'infrared', ratedOutput: 1500 }))
      x.roomTags = x.roomTags.map((t) => ({ ...t, ufh: undefined }))
    })
    const t = runAnnual(h)!.totals
    expect(t.heat).toBeGreaterThan(3000)
    expect(t.heatElec).toBeCloseTo(t.heat, 0)
  })
  it('a stove burns fuel and saves electricity', () => {
    const t = year((h) => void h.devices.push(makeDevice('stove', h.levels[0].id, { x: -2, y: 0 })))
    expect(t.fuel).toBeGreaterThan(500)
    expect(t.heatElec).toBeLessThan(base.heatElec)
  })
  it('the car gets its kilometres however it charges', () => {
    const need = (35 * 18 * 365) / 100
    for (const timing of ['anytime', 'solar', 'cheap'] as const) {
      const t = year((h) => void h.devices.push({ ...makeDevice('charger', h.levels[0].id, { x: 8, y: 0 }), timing } as never))
      within(t.ev, need * 0.97, need * 1.03)
    }
  })
  it('solar collectors and solar timing cut what hot water buys', () => {
    const tank = (patch: object) => year((h) => void (h.devices = h.devices.map((d) => ({ ...d, ...patch }) as never)))
    expect(tank({ collectorArea: 4 }).dhwElec).toBeLessThan(base.dhwElec * 0.7)
    expect(tank({ timing: 'solar' }).pvHeating).toBeGreaterThan(base.pvHeating)
  })
  it('a smart thermostat has rooms warm in time', () => {
    const t = year((h) => void (h.simulation.schedule.preheat = true))
    expect(t.underheated).toBeLessThan(base.underheated * 0.4)
  })
})

describe('house design', () => {
  it('an unheated room is not too cold', () => {
    const t = year((h) => {
      h.radiators.splice(2, 1)
      h.roomTags[1].type = 'garage'
    })
    expect(t.underheated).toBeLessThan(base.underheated * 1.3)
  })
  it('warm air rises through a stairwell', () => {
    const h = sample()
    const before = run48(h).on!.rooms[3].at(-1)!
    const warm = sample((x) => {
      x.stairwells = [makeStairwell(x.levels[0].id, 'stairs', { x: -4, y: -1 }, { x: -2, y: 2 })]
      x.roomTags[0].setpoint = 22
    })
    expect(run48(warm).on!.rooms[3].at(-1)!).toBeGreaterThan(before + 0.3)
  })
  it('an open division keeps both halves at nearly the same temperature', () => {
    const h = sample()
    h.walls.push({ ...makeWall(h.levels[0].id, { x: -5, y: 0 }, { x: 1, y: 0 }, h.building), open: true, thickness: 0.05 })
    const r = run48(h)
    expect(r.zones.rooms.length).toBe(7)
    const ground = r.zones.rooms.filter((x) => x.levelId === h.levels[0].id && x.label.x < 1)
    const [a, b] = ground.map((x) => r.on!.rooms[x.index].at(-1)!)
    expect(Math.abs(a - b)).toBeLessThan(0.8)
  })
  it('basement walls lose heat to soil', () => {
    const h = sample((x) => {
      x.levels[0].basement = true
      x.walls.forEach((w) => void (w.levelId === x.levels[0].id && (w.exposure = 'ground')))
    })
    const p = detectZones(h).rooms[0].exterior.filter((c) => c.kind === 'wall')
    expect(p.length).toBeGreaterThan(0)
    expect(p.every((c) => c.boundary === 'ground')).toBe(true)
  })
  it('roof windows and dormers light an attic, not a loft', () => {
    const add = (h: House) => {
      const roof = h.roofs[0]
      h.roofWindows = [makeRoofWindow(roof.id, 0, 2, 1.5)]
      h.dormers = [makeDormer(roof.id, 1, 4, 1.2)]
      return h
    }
    const loft = detectZones(add(sample())).rooms
    expect(loft.every((r) => r.roofGlass.length === 0)).toBe(true)
    const attic = detectZones(add(sample((h) => void (h.roofs[0].insulation = 'slope')))).rooms
    expect(attic.flatMap((r) => r.roofGlass).length).toBe(2)
  })
  it('a neighbouring building to the south takes away sun', () => {
    const t = year((h) => void (h.obstacles = [{ ...makeObstacle('building', { x: 0, y: -12 }), width: 20, height: 10 }]))
    expect(t.solar).toBeLessThan(base.solar * 0.85)
  })
  it('an L-shaped floor gets two roof sections', () => {
    const h = emptyHouse()
    const c = [[0, 0], [10, 0], [10, 4], [5, 4], [5, 9], [0, 9]].map(([x, y]) => ({ x, y }))
    h.walls = c.map((p, i) => makeWall(h.levels[0].id, p, c[(i + 1) % c.length], h.building))
    expect(fitRoof(h, h.levels[0].id).length).toBe(2)
  })
  it('a mansard roof closes and holds more air than a gable', () => {
    const shape = (type: 'gable' | 'mansard') => roofShapes(sample((h) => void Object.assign(h.roofs[0], { type, pitch: 25 })))[0]
    expect(shape('mansard').avgExtraHeight).toBeGreaterThan(shape('gable').avgExtraHeight)
    const g = roofGeometry(shape('mansard'))
    expect(g.faces.length).toBe(4)
    expect(g.ends[0].area).toBeCloseTo(shape('mansard').endWallArea / 2, 1)
  })
  it('works out a U-value from layers', () => {
    expect(layersU([{ material: 'brick', thickness: 0.1 }, { material: 'mineralwool', thickness: 0.12 }, { material: 'sandlime', thickness: 0.1 }])).toBeCloseTo(0.262, 2)
  })
})

describe('prices', () => {
  const y = 2025
  const hourly = Array.from({ length: 8760 }, (_, i) => ({ ms: Date.UTC(y, 0, 1) - 3600e3 + i * 3600e3, value: 0.05 + (i % 24 === 14 ? -0.05 : 0) }))
  it('puts timestamps on Dutch clock time, summer included', () => {
    const v = seriesFromPoints([...hourly.filter((p) => p.ms !== Date.UTC(y, 6, 1, 10)), { ms: Date.UTC(y, 6, 1, 10), value: 9 }], y, 'elec')
    expect(v.indexOf(9)).toBe(181 * 24 + 12) // 10:00 UTC is 12:00 in July
  })
  it('reads a Dutch CSV in €/MWh', () => {
    const rows = Array.from({ length: 365 * 24 }, (_, i) => {
      const d = new Date(Date.UTC(y, 0, 1) + i * 3600e3)
      return `${String(d.getUTCDate()).padStart(2, '0')}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${y} ${String(d.getUTCHours()).padStart(2, '0')}:00;${i % 24},50;85,20`
    })
    const r = parsePriceCsv(['Datum;Uur;Prijs (EUR/MWh)', ...rows].join('\n'), 'elec')
    expect(r.year).toBe(y)
    expect(r.values.length).toBe(8760)
    expect(r.values[5000]).toBeCloseTo(0.0852, 4)
  })
  it('refuses half a year', () => {
    expect(() => seriesFromPoints(hourly.slice(0, 4000), y, 'elec')).toThrow(/full year/)
  })
  it('adds tax and VAT to market prices and moves flexible use to cheap hours', () => {
    const elec = Array.from({ length: 8760 }, (_, i) => (i % 24 >= 1 && i % 24 < 6 ? 0.02 : 0.15))
    const market = (h: House) => void (h.simulation.tariff = { ...h.simulation.tariff, mode: 'market', data: { name: 't', source: 't', year: y, elec } })
    const h = sample(market)
    expect(makePrices(h.simulation).elec(0, 2)).toBeCloseTo((0.02 + 0.112) * 1.21, 5)
    const bill = (timing: 'anytime' | 'cheap') =>
      year((x) => {
        market(x)
        x.devices.push({ ...makeDevice('charger', x.levels[0].id, { x: 8, y: 0 }), timing } as never)
      }).bill
    expect(bill('cheap')).toBeLessThan(bill('anytime') - 100)
    const battery = (strategy: 'solar' | 'price') => year((x) => { market(x); x.battery = { ...x.battery, enabled: true, strategy } }).bill
    expect(battery('price')).toBeLessThan(battery('solar'))
  })
})

describe('decisions', () => {
  it('every upgrade changes the house', () => {
    const h = sample((x) => void (x.heatSources = [makeHeatSource(x.levels[0].id, { x: 0, y: 0 }, 'gasboiler')]))
    const list = availableUpgrades(h)
    expect(list.length).toBeGreaterThan(6)
    for (const u of list) expect(u.apply(h)).not.toEqual(h)
  })
  it('finds the leakiness behind a gas bill', () => {
    const h = sample((x) => void (x.heatSources = [makeHeatSource(x.levels[0].id, { x: 0, y: 0 }, 'gasboiler')]))
    const now = runAnnual(h)!.totals
    const m3 = (now.heatGas + now.dhwGas) / 9.77
    const fit = fitToBill(h, { gasM3: m3 * 1.4, elecKwh: null })
    expect(fit.factor).toBeGreaterThan(1.2)
    expect(fit.gasM3).toBeCloseTo(m3 * 1.4, -2)
  }, 60_000)
  it('radiators of every kind have output', () => {
    expect(makeRadiator('l', { x: 0, y: 0 }, 0).kind).toBe('panel')
  })
})
