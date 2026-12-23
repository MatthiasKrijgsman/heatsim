import { beforeEach, describe, expect, it } from 'vitest'
import { sampleHouse } from '../src/model/defaults'
import { addAddon } from '../src/model/addons'
import { duplicateGroup, floorSelection, transformHouse } from '../src/model/edit'
import { ERAS, STARTER_SHAPES, starterHouse, type StarterShape } from '../src/model/starters'
import { runAnnual } from '../src/sim/annual'
import { simulate } from '../src/sim/simulate'
import { applyFix, sizeHeating } from '../src/sim/sizing'
import { availableUpgrades } from '../src/sim/upgrades'
import { detectZones } from '../src/sim/zones'
import { normalize, useStore } from '../src/store/useStore'

const rooms = (h: ReturnType<typeof sampleHouse>) => detectZones(h).rooms
const store = () => useStore.getState()
beforeEach(() => store().loadHouse(structuredClone(sampleHouse())))

describe('starter houses', () => {
  for (const shape of Object.keys(STARTER_SHAPES) as StarterShape[])
    it(`${shape}: every room is closed, named and warm enough`, () => {
      for (const era of [ERAS[0], ERAS[3], ERAS[5]]) {
        const { width, depth } = STARTER_SHAPES[shape]
        const h = sizeHeating(starterHouse({ shape, era: era.id, width, depth }))
        const rs = rooms(h)
        expect(rs.length).toBe(shape === 'apartment' ? 5 : 8)
        expect(rs.every((r) => r.tagId)).toBe(true)
        expect(rs.flatMap((r) => r.radiatorIds).length).toBe(h.radiators.length)
        const s = simulate(h, detectZones(h))
        expect(s.warnings.filter((w) => w.level === 'warn').map((w) => w.text)).toEqual([])
        expect(s.on!.hoursUnderheated).toBeLessThan(16)
      }
    })
  it('older houses use more gas, in the range Dutch homes do', () => {
    const gas = ['old', '1975', '1992', '2006'].map((era) => {
      const t = runAnnual(sizeHeating(starterHouse({ shape: 'terraced', era, width: 5.4, depth: 9 })))!.totals
      return (t.heatGas + t.dhwGas) / 9.77
    })
    for (let i = 1; i < gas.length; i++) expect(gas[i]).toBeLessThan(gas[i - 1])
    expect(gas[0]).toBeGreaterThan(1100)
    expect(gas[0]).toBeLessThan(3000)
    expect(gas[3]).toBeGreaterThan(400)
    expect(gas[3]).toBeLessThan(1200)
  })
})

describe('upgrade advice', () => {
  it('a heat pump saves money without leaving the rooms much colder', () => {
    const h = sizeHeating(starterHouse({ shape: 'terraced', era: '1975', width: 5.4, depth: 9 }))
    const base = runAnnual(h)!.totals
    for (const id of ['hybrid', 'heatpump']) {
      const t = runAnnual(availableUpgrades(h).find((u) => u.id === id)!.apply(h))!.totals
      expect(t.bill).toBeLessThan(base.bill)
      expect(t.underheated - base.underheated).toBeLessThan(400)
      expect(t.heat).toBeGreaterThan(base.heat * 0.9)
    }
  })
})

describe('editing several things at once', () => {
  it('mirroring twice gives the same house back', () => {
    const h = sampleHouse()
    const m = (x: typeof h) => transformHouse(x, (cx, cy) => ({ kind: 'mirror', axis: 'x', cx, cy }))
    const twice = m(m(h))
    twice.walls.forEach((w, i) => expect(w.a.x).toBeCloseTo(h.walls[i].a.x, 6))
    expect(twice.pvArrays[0].u).toBeCloseTo(h.pvArrays[0].u, 1)
    expect(twice.pvArrays[0].face).toBe(h.pvArrays[0].face)
  })
  it('four quarter turns end where they started, panels included', () => {
    const h = sampleHouse()
    let x = h
    for (let i = 0; i < 4; i++) {
      x = transformHouse(x, (cx, cy) => ({ kind: 'rotate', cx, cy }))
      expect(rooms(x).length).toBe(6)
      expect(rooms(x).map((r) => r.name).sort()).toEqual(rooms(h).map((r) => r.name).sort())
    }
    x.walls.forEach((w, i) => expect(w.b.y).toBeCloseTo(h.walls[i].b.y, 6))
    expect(x.pvArrays[0].v).toBeCloseTo(h.pvArrays[0].v, 1)
  })
  it('duplicating a floor copies windows and room names, never the hot water tank', () => {
    const h = sampleHouse()
    const { house } = duplicateGroup(h, floorSelection(h, h.levels[1].id), 20, 0)
    expect(rooms(house).length).toBe(9)
    expect(house.devices.length).toBe(1)
    expect(house.openings.length).toBeGreaterThan(h.openings.length)
  })
  it('a garage against the house shares its wall', () => {
    const h = sampleHouse()
    const g = addAddon(h, h.levels[0].id, { x: 5, y: -2 }, { x: 8, y: 4 }, 'garage')
    expect(g.walls.length - h.walls.length).toBe(3)
    const r = rooms(g).find((x) => x.name === 'Garage')!
    expect(r.heated).toBe(false)
    expect(r.neighbors.length).toBeGreaterThan(0)
  })
})

describe('the store', () => {
  it('a new floor lifts the roof, removing it lowers the roof again', () => {
    const roof = () => store().house.roofs[0]
    const first = roof().levelId
    store().addLevel(true)
    const top = store().house.levels[2].id
    expect(roof().levelId).toBe(top)
    expect(store().house.pvArrays.length).toBe(1)
    store().deleteLevel(top)
    expect(roof().levelId).toBe(first)
  })
  it('a basement goes under the house, in the ground', () => {
    store().addBasement()
    const h = store().house
    expect(h.levels[0].basement).toBe(true)
    expect(rooms(h)[0].exterior.every((c) => c.kind !== 'wall' || c.boundary === 'ground')).toBe(true)
    store().addBasement()
    expect(store().house.levels.length).toBe(3)
  })
  it('shift-click builds a group; delete and undo work on all of it', () => {
    const [a, b] = store().house.walls.slice(-2)
    store().toggleSelect({ kind: 'wall', id: a.id })
    store().toggleSelect({ kind: 'wall', id: b.id })
    expect(store().group.length).toBe(2)
    const n = store().house.walls.length
    store().deleteSelection()
    expect(store().house.walls.length).toBe(n - 2)
    store().undo()
    expect(store().house.walls.length).toBe(n)
  })
  it('deleting a roof takes everything on it along', () => {
    store().select({ kind: 'roof', id: store().house.roofs[0].id })
    store().deleteSelection()
    expect(store().house.pvArrays.length).toBe(0)
  })
  it('opens a version 5 save', () => {
    const h = structuredClone(sampleHouse()) as unknown as Record<string, unknown>
    h.version = 5
    for (const k of ['devices', 'roofWindows', 'dormers', 'stairwells', 'obstacles', 'upgradeCosts']) delete h[k]
    const sim = h.simulation as Record<string, unknown>
    delete sim.tariff
    delete (h.building as Record<string, unknown>).summer
    for (const r of h.radiators as Record<string, unknown>[]) delete r.kind
    const n = normalize(h as never)
    expect(n.version).toBe(7)
    expect(n.radiators[0].kind).toBe('panel')
    expect(runAnnual(n)!.totals.heat).toBeGreaterThan(5000)
  })
  it('warnings can be repaired with one click', () => {
    const h = structuredClone(sampleHouse())
    h.radiators.forEach((r) => (r.ratedOutput = 300))
    let x = h
    for (let k = 0; k < 8; k++) {
      const w = simulate(x, detectZones(x)).warnings.find((q) => q.fix && q.fix.kind !== 'select')
      if (!w) break
      x = applyFix(x, w.fix!)
    }
    expect(simulate(x, detectZones(x)).warnings.filter((w) => w.level === 'warn')).toEqual([])
  })
})

describe('Build and Results', () => {
  beforeEach(() => store().loadHouse(sampleHouse()))
  it('Results drops the tool, the selection and roof editing', () => {
    store().setEditRoof(true)
    store().setTool('pv')
    store().setScreen('results')
    expect(store()).toMatchObject({ screen: 'results', tool: 'select', variant: null, editRoof: false, selection: null, group: [] })
  })
  it('starting to edit goes back to Build and stops playback', () => {
    const edits = [
      () => store().setTool('wall'),
      () => store().select({ kind: 'wall', id: store().house.walls[0].id }),
      () => store().setPanelTab('simulation'),
      () => store().loadHouse(sampleHouse()),
    ]
    for (const edit of edits) {
      store().setScreen('results')
      store().setPlaying(true)
      edit()
      expect(store()).toMatchObject({ screen: 'build', playing: false })
    }
  })
})

describe('extensions and basements', () => {
  it('an extension drawn partly over the house stops at its wall', () => {
    const h = sampleHouse()
    const next = addAddon(h, h.levels[0].id, { x: -8, y: -2 }, { x: -4, y: 2 }, 'conservatory')
    const added = rooms(next).filter((r) => r.levelId === h.levels[0].id)
    expect(added.length).toBe(rooms(h).filter((r) => r.levelId === h.levels[0].id).length + 1)
    expect(added.find((r) => r.type === 'conservatory')!.area).toBeGreaterThan(8)
  })
  it('a basement follows the house itself, unheated and without the conservatory', () => {
    const h = addAddon(sampleHouse(), sampleHouse().levels[0].id, { x: -8, y: -2 }, { x: -5, y: 2 }, 'conservatory')
    store().loadHouse({ ...h, walls: h.walls })
    store().addBasement()
    const level = store().house.levels[0]
    const cellar = rooms(store().house).filter((r) => r.levelId === level.id)
    expect(cellar.map((r) => [r.name, r.heated])).toEqual([['Basement', false]])
  })
})
