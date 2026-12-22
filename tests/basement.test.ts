import { beforeEach, describe, expect, it } from 'vitest'
import type { House, Level } from '../src/model/types'
import { makeOpening, sampleHouse } from '../src/model/defaults'
import { groundElevation } from '../src/model/geometry'
import { runAnnual } from '../src/sim/annual'
import { soilContacts, soilFloor, soilWall } from '../src/sim/ground'
import { simulate } from '../src/sim/simulate'
import { availableUpgrades } from '../src/sim/upgrades'
import { detectZones } from '../src/sim/zones'
import { normalize, useStore } from '../src/store/useStore'

const store = () => useStore.getState()
/** The sample house with a basement, changed by `f`. */
const cellar = (f?: (h: House, b: Level) => void): House => {
  const h = structuredClone(store().house)
  f?.(h, h.levels[0])
  return h
}
const room = (h: House) => detectZones(h).rooms[0]
const run = (h: House) => simulate(h, detectZones(h))
const heated = (h: House) => void (h.roomTags.find((t) => t.levelId === h.levels[0].id)!.type = 'office')
const area = (h: House, boundary: string) => room(h).exterior.reduce((a, c) => a + (c.boundary === boundary ? c.area : 0), 0)

beforeEach(() => {
  store().loadHouse(structuredClone(sampleHouse()))
  store().addBasement()
})

describe('soil as insulation', () => {
  // Reference: a 2D finite-difference model of the soil around a long basement 8 m wide (sand),
  // heat loss per metre of building for one side, W/(m·K).
  it.each([
    { z: 2.4, wall: 0.5, floor: 0.3, loss: 1.53 },
    { z: 2.4, wall: 2, floor: 3, loss: 3.37 },
    { z: 1.2, wall: 0.5, floor: 0.5, loss: 1.44 },
  ])('matches a detailed soil model: $z m deep, walls U $wall, floor U $floor', ({ z, wall, floor, loss }) => {
    const dt = 0.3 + 2 / floor
    const total = soilWall(wall, z, 'sand', dt).uValue * z + soilFloor(dt, z, 8, 'sand').uValue * 4
    expect(Math.abs(total / loss - 1)).toBeLessThan(0.06)
  })
  it('insulates more the deeper it goes, and lets less of the seasons through', () => {
    const [a, b] = [soilWall(2, 1, 'sand'), soilWall(2, 3, 'sand')]
    expect(b.uValue).toBeLessThan(a.uValue)
    expect(b.uValue * b.swing).toBeLessThan(a.uValue * a.swing)
    expect(soilFloor(1, 3, 5, 'sand').swing).toBeLessThan(soilFloor(1, 1, 5, 'sand').swing)
  })
  it('adds up to the effective U-value from room to soil', () => {
    const h = cellar()
    for (const g of soilContacts(h, detectZones(h).rooms)) expect(1 / (1 / g.kRoom + 1 / g.kDeep)).toBeCloseTo(g.area * g.uValue, 6)
  })
})

describe('basement shape', () => {
  it('a half-sunken basement has soil below garden level and air above', () => {
    const h = cellar((_, b) => void (b.depth = 1.4))
    const whole = area(cellar(), 'ground')
    expect(area(h, 'ground')).toBeCloseTo((whole * 1.4) / 2.4, 4)
    expect(area(h, 'outside')).toBeCloseTo(whole / 2.4, 4)
    expect(groundElevation(h.levels)).toBe(1.4)
    expect(room(cellar()).leak).toBe(0)
    expect(room(h).leak).toBeCloseTo(1 / 2.4, 4)
  })
  it('windows let in daylight, less through a light well', () => {
    const sun = (depth: number) => {
      const h = cellar((x, b) => {
        b.depth = depth
        for (const w of x.walls.filter((q) => q.levelId === b.id)) x.openings.push(makeOpening('window', w.id, 2, { width: 1, height: 0.6, sill: 1.6 }))
      })
      const total = room(h).exterior.reduce((a, c) => a + c.area, 0)
      expect(total).toBeCloseTo(area(cellar(), 'ground'), 4)
      return run(h).solarByRoom[0]
    }
    expect(sun(2.4)).toBeGreaterThan(1)
    expect(sun(1.5)).toBeGreaterThan(sun(2.4) * 1.5)
  })
  it('a wall set to outside is a walk-out side', () => {
    const h = cellar((x, b) => void (x.walls.find((w) => w.levelId === b.id)!.exposure = 'outside'))
    expect(area(h, 'outside')).toBeGreaterThan(15)
  })
  it('new walls in a basement stand in the ground, and a taller basement goes deeper', () => {
    const b = store().house.levels[0]
    store().addWalls([{ ...store().house.walls[0], id: 'new', levelId: b.id, exposure: 'outside' }])
    expect(store().house.walls.find((w) => w.id === 'new')!.exposure).toBe('ground')
    store().updateLevel(b.id, { depth: 2 })
    store().updateLevel(b.id, { height: 3 })
    expect(store().house.levels[0].depth).toBeCloseTo(2.6, 6)
  })
  it('older saves keep their basement in the ground', () => {
    const h = cellar((x, b) => {
      delete b.depth
      delete b.floorU
      x.walls.forEach((w) => void (w.levelId === b.id && (w.exposure = 'outside')))
    }) as unknown as { version: number }
    h.version = 6
    const n = normalize(h as never)
    expect(n.levels[0].depth).toBe(2.4)
    expect(area(n, 'outside')).toBe(0)
  })
})

describe('basement climate', () => {
  it('an unheated basement settles between the soil and the house', () => {
    const h = cellar()
    const r = run(h)
    expect(r.designTemps[0]).toBeGreaterThan(9)
    expect(r.designTemps[0]).toBeLessThan(18)
    // It starts settled, so it hardly moves in two days.
    const t = r.on!.rooms[0]
    expect(Math.abs(t.at(-1)! - t[0])).toBeLessThan(0.7)
    // What it loses comes from the rooms above.
    const above = r.losses.reduce((a, l, i) => a + (i ? l.neighbors : 0), 0)
    expect(above).toBeCloseTo(r.losses[0].total, 0)
  })
  it('costs heat when warm, and an insulated ceiling saves heat when cold', () => {
    const heat = (h: House) => runAnnual(h)!.totals.heat
    const bare = () => cellar((_, b) => void (b.ceilingU = 1.5))
    const cold = heat(bare())
    const upgrade = availableUpgrades(bare()).find((u) => u.id === 'cellar')!
    expect(heat(upgrade.apply(bare()))).toBeLessThan(cold - 200)
    const warm = cellar((x, b) => {
      heated(x)
      b.ceilingU = 1.5
      x.radiators.push({ ...x.radiators[0], id: 'cellar', levelId: x.levels[0].id, position: { x: 0, y: 0 }, ratedOutput: 6000 })
    })
    expect(heat(warm)).toBeGreaterThan(cold)
    expect(availableUpgrades(warm).some((u) => u.id === 'cellar')).toBe(false)
  })
  it('a deep basement needs less heat than one that sticks out', () => {
    const need = (depth: number) => run(cellar((x, b) => { heated(x); b.depth = depth })).losses[0].total
    expect(need(2.4)).toBeLessThan(need(1.2))
  })
})
