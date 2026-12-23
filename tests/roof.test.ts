import { describe, expect, it } from 'vitest'
import { emptyHouse, makeWall } from '../src/model/defaults'
import { transformHouse } from '../src/model/edit'
import { makeRoofSection, roofShapes } from '../src/model/roof'
import { dormerGeometry, roofGeometry, roofWindowFits, type V3 } from '../src/model/roofGeometry'
import { taveernelaan7 } from '../src/model/taveernelaan'
import type { House, RoofSection } from '../src/model/types'
import { detectZones } from '../src/sim/zones'

/** One room of 8 × 6 m between the outer wall faces, 2.5 m high, under one roof. */
function shed(roof: Partial<RoofSection>): House {
  const h = emptyHouse()
  const l = h.levels[0]
  l.height = 2.5
  const c = [{ x: 0.1, y: 0.1 }, { x: 7.9, y: 0.1 }, { x: 7.9, y: 5.9 }, { x: 0.1, y: 5.9 }]
  h.walls = c.map((a, i) => makeWall(l.id, a, c[(i + 1) % 4], h.building, { thickness: 0.2 }))
  h.roofs = [{ ...makeRoofSection(l.id, c[0], c[2], h.building.roof), type: 'gable', pitch: 45, eaves: 0, insulation: 'slope', ...roof }]
  return h
}
const area = (p: V3[]) => {
  let a = [0, 0, 0]
  for (let i = 1; i < p.length - 1; i++) {
    const [u, v] = [p[i], p[i + 1]].map((q) => q.map((x, k) => x - p[0][k]))
    a = [a[0] + u[1] * v[2] - u[2] * v[1], a[1] + u[2] * v[0] - u[0] * v[2], a[2] + u[0] * v[1] - u[1] * v[0]]
  }
  return Math.hypot(...a) / 2
}
const surface = (h: House) => roofGeometry(roofShapes(h)[0]).faces.reduce((a, f) => a + area(f.poly), 0)
const wallArea = (h: House) => detectZones(h).rooms[0].exterior.reduce((a, c) => a + c.area, 0)

describe('roof shapes', () => {
  it('a flat top and sloped ends still cover the whole house once', () => {
    // Every slope is 45°, so slopes are √2 times their plan area and a flat top is just that.
    expect(surface(shed({ halfHip: { a: 0.5, b: 1 } }))).toBeCloseTo(48 * Math.SQRT2, 4)
    expect(surface(shed({ type: 'hip', flatTop: 2 }))).toBeCloseTo((48 - 2 * 4) * Math.SQRT2 + 8, 4)
    const [a, b] = roofGeometry(roofShapes(shed({ halfHip: { a: 0.5 } }))[0]).ends
    expect(a.area).toBeCloseTo(9 - 2.25, 4)
    expect(b.area).toBeCloseTo(9, 4)
  })
  it('copes with cuts that leave nothing of a slope', () => {
    for (const cut of [{ flatTop: 4, halfHip: { a: 0.2, b: 0.2 } }, { flatTop: 6 }, { type: 'hip' as const, flatTop: 6 }, { halfHip: { a: 1, b: 1 }, flatTop: 3, drop: 2 }])
      expect(roofGeometry(roofShapes(shed(cut))[0]).faces.length).toBeGreaterThan(0)
  })
  it('a lowered roof cuts walls off and slopes the ceiling', () => {
    const plain = detectZones(shed({})).rooms[0]
    const low = detectZones(shed({ drop: 1.5 })).rooms[0]
    // Low walls of 1 m, and between the inner faces the slope adds 0.2 to 3 m.
    expect(low.volume / low.area).toBeCloseTo(1 + 1.6, 1)
    expect(plain.volume).toBeGreaterThan(low.volume)
    expect(low.roofFactor).toBeCloseTo(Math.SQRT2, 2)
    // Everything that closes the room stays the same but for 1.5 m of wall all around (walls are measured at their middle, where a slope is a bit higher).
    const all = (h: House) => wallArea(h) + detectZones(h).rooms[0].gables.reduce((a, g) => a + g.area, 0)
    const around = wallArea(shed({})) / 2.5
    expect(Math.abs(all(shed({})) - all(shed({ drop: 1.5 })) - 1.5 * around)).toBeLessThan(2)
    // With an insulated ceiling the room ends at 2.5 m, flat in the middle.
    const flat = detectZones(shed({ drop: 1.5, insulation: 'ceiling' })).rooms[0]
    expect(flat.volume).toBeLessThan(low.volume)
    expect(flat.volume / flat.area).toBeLessThan(2.5)
    expect(flat.roofFactor).toBeGreaterThan(1.05)
    expect(flat.roofFactor).toBeLessThan(1.35)
  })
})

describe('Taveernelaan 7', () => {
  const h = taveernelaan7()
  const zones = detectZones(h)
  const on = (level: number) => zones.rooms.filter((r) => r.levelIndex === level)
  const room = (level: number, name: string) => on(level).find((r) => r.name === name)!

  it('has every room of the plans, closed and named, and no devices', () => {
    expect(zones.rooms.every((r) => r.tagId)).toBe(true)
    expect(zones.rooms.length).toBe(h.roomTags.length)
    expect([h.radiators, h.heatSources, h.devices, h.pvArrays].every((l) => l.length === 0)).toBe(true)
  })
  it('has the sizes on the plans', () => {
    // Inside measures printed on the plans.
    const sizes: [number, string, number][] = [
      [0, 'Fitness', 6.93 * 4.53],
      [0, 'Wijnkelder', 3.9 * 5.08],
      [1, 'Woonkamer', 5.27 * 5.6],
      [1, 'Garage', 5.83 * 8.98],
      [2, 'Slaapkamer 1', 5.28 * 3.69],
      [2, 'Slaapkamer 4', 3.93 * 4],
    ]
    for (const [level, name, m2] of sizes) expect(Math.abs(room(level, name).area / m2 - 1), name).toBeLessThan(0.05)
  })
  it('joins basement and hall by the stairs behind their own door', () => {
    const names = (r: { neighbors: { room: number; stack?: number }[] }) => r.neighbors.filter((n) => n.stack).map((n) => zones.rooms[n.room].name)
    expect(names(room(0, 'Kelder'))).toEqual(['Keldertrap'])
    expect(names(room(1, 'Keldertrap'))).toEqual(['Kelder'])
  })
  it('has windows and dormers that fit their slopes and light a room', () => {
    const faces = new Map(roofShapes(h).map((s) => [s.id, roofGeometry(s).faces]))
    for (const w of h.roofWindows) expect(roofWindowFits(w, faces.get(w.roofId)![w.face])).toBe(true)
    for (const d of h.dormers) expect(dormerGeometry(d, faces.get(d.roofId)![d.face])!.fits).toBe(true)
    expect(zones.rooms.flatMap((r) => r.roofGlass).length).toBe(h.roofWindows.length + h.dormers.length)
  })
  it('stays the same house when mirrored', () => {
    const m = detectZones(transformHouse(h, (cx, cy) => ({ kind: 'mirror', axis: 'x', cx, cy })))
    const sum = (z: typeof zones) => z.rooms.reduce((a, r) => a + r.volume, 0)
    expect(Math.abs(sum(m) / sum(zones) - 1)).toBeLessThan(0.02)
  })
})
