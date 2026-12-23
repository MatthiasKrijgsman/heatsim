import type { Boundary, House, Opening, Radiator, RoomType, Vec2, Wall } from './types'
import { DEFAULT_SIMULATION, DEFAULT_UFH, VENTILATION_PRESETS, emptyHouse, makeDevice, makeHeatSource, makeLevel, makeOpening, makeRadiator, makeStairwell, makeWall, ROOM_TYPES } from './defaults'
import { nearestWall, pointOnWall, radiatorPlacement, uid, wallLength } from './geometry'
import { fitRoof } from './roof'

/** Ready-made Dutch houses to start from: a shape, and the insulation that was usual when it was built. */

export type StarterShape = 'terraced' | 'corner' | 'detached' | 'apartment'

export const STARTER_SHAPES: Record<StarterShape, { label: string; hint: string; width: number; depth: number }> = {
  terraced: { label: 'Terraced', hint: 'Neighbours on both sides', width: 5.4, depth: 9 },
  corner: { label: 'Semi-detached', hint: 'Neighbour on one side', width: 6, depth: 9 },
  detached: { label: 'Detached', hint: 'Free on all sides', width: 9, depth: 10 },
  apartment: { label: 'Apartment', hint: 'Neighbours above, below and beside', width: 8, depth: 10 },
}

interface Era {
  id: string
  label: string
  wallU: number
  roofU: number
  floorU: number
  glassU: number
  gValue: number
  doorU: number
  infiltration: number
  ventilation: 'natural' | 'exhaust' | 'balanced'
  source: 'gasboiler' | 'heatpump'
  flowTemp: number
}

/** Typical figures per building period, assuming double glazing and some roof insulation were added to the oldest houses. */
export const ERAS: Era[] = [
  { id: 'old', label: 'Before 1965', wallU: 1.6, roofU: 0.7, floorU: 1.6, glassU: 2.9, gValue: 0.75, doorU: 3, infiltration: 0.6, ventilation: 'natural', source: 'gasboiler', flowTemp: 75 },
  { id: '1965', label: '1965–1974', wallU: 1.4, roofU: 0.7, floorU: 1.4, glassU: 2.9, gValue: 0.75, doorU: 3, infiltration: 0.5, ventilation: 'natural', source: 'gasboiler', flowTemp: 75 },
  { id: '1975', label: '1975–1991', wallU: 0.65, roofU: 0.6, floorU: 0.7, glassU: 2.9, gValue: 0.75, doorU: 3, infiltration: 0.4, ventilation: 'exhaust', source: 'gasboiler', flowTemp: 70 },
  { id: '1992', label: '1992–2005', wallU: 0.36, roofU: 0.36, floorU: 0.36, glassU: 1.8, gValue: 0.63, doorU: 2, infiltration: 0.3, ventilation: 'exhaust', source: 'gasboiler', flowTemp: 65 },
  { id: '2006', label: '2006–2020', wallU: 0.25, roofU: 0.2, floorU: 0.27, glassU: 1.3, gValue: 0.6, doorU: 1.5, infiltration: 0.2, ventilation: 'balanced', source: 'gasboiler', flowTemp: 55 },
  { id: 'new', label: '2021 or later', wallU: 0.2, roofU: 0.15, floorU: 0.25, glassU: 0.9, gValue: 0.5, doorU: 1.2, infiltration: 0.12, ventilation: 'balanced', source: 'heatpump', flowTemp: 40 },
]

export interface StarterOptions {
  shape: StarterShape
  era: string
  width: number
  depth: number
}

interface RoomPlan {
  name: string
  type: RoomType
  at: Vec2
}

export function starterName(shape: StarterShape, era: string): string {
  const built = (ERAS.find((e) => e.id === era) ?? ERAS[3]).label.toLowerCase()
  return shape === 'apartment' ? `Apartment, ${built}` : `${STARTER_SHAPES[shape].label} house, ${built}`
}

export function starterHouse(o: StarterOptions): House {
  const era = ERAS.find((e) => e.id === o.era) ?? ERAS[3]
  const h = emptyHouse()
  const W = Math.max(4, Math.min(20, o.width))
  const D = Math.max(5, Math.min(20, o.depth))
  const flat = o.shape === 'apartment'
  const thickness = era.wallU > 1 ? 0.27 : era.wallU > 0.5 ? 0.3 : era.wallU > 0.3 ? 0.33 : 0.38
  h.name = starterName(o.shape, era.id)
  h.building = {
    ...h.building,
    roofU: era.roofU,
    floorU: era.floorU,
    infiltration: era.infiltration,
    newWallU: era.wallU,
    newWallThickness: thickness,
    ventilation: { type: era.ventilation, ...VENTILATION_PRESETS[era.ventilation] },
    roof: { type: flat ? 'flat' : 'gable', pitch: 40, ridge: 'x', eaves: 0.3, insulation: 'ceiling' },
    ...(flat ? { floorBoundary: 'neighbour' as const, roofBoundary: 'neighbour' as const } : {}),
  }
  // The street side is at the back of the plan (north), the garden side at the front (south).
  h.simulation = { ...h.simulation, northAngle: 180, schedule: { ...DEFAULT_SIMULATION.schedule, enabled: true, setback: era.source === 'heatpump' ? 1 : 3 } }

  const walls: Wall[] = []
  const openings: Opening[] = []
  const p = (x: number, y: number): Vec2 => ({ x, y })
  const side: Record<StarterShape, [Boundary, Boundary]> = {
    terraced: ['neighbour', 'neighbour'],
    corner: ['neighbour', 'outside'],
    detached: ['outside', 'outside'],
    apartment: ['neighbour', 'neighbour'],
  }
  const [left, right] = side[o.shape]
  const shell = (levelId: string) => {
    const mk = (a: Vec2, b: Vec2, exposure: Boundary) => {
      const w = makeWall(levelId, a, b, h.building, { exposure, ...(exposure === 'neighbour' ? { uValue: 1.2, thickness: 0.25 } : {}) })
      walls.push(w)
      return w
    }
    return { garden: mk(p(0, 0), p(W, 0), 'outside'), right: mk(p(W, 0), p(W, D), right), street: mk(p(W, D), p(0, D), 'outside'), left: mk(p(0, D), p(0, 0), left) }
  }
  const inner = (levelId: string, a: Vec2, b: Vec2, doorAt?: number) => {
    const w = makeWall(levelId, a, b, h.building, { thickness: 0.1, uValue: 1.8 })
    walls.push(w)
    if (doorAt !== undefined) openings.push(makeOpening('door', w.id, doorAt, { uValue: 2.5 }))
    return w
  }
  /** A window in a wall centred at plan coordinate x or y. */
  const win = (w: Wall, at: Vec2, width: number, height = 1.4, sill = 0.8) => {
    if (w.exposure !== 'outside') return
    const L = wallLength(w)
    const offset = ((at.x - w.a.x) * (w.b.x - w.a.x) + (at.y - w.a.y) * (w.b.y - w.a.y)) / L
    openings.push(makeOpening('window', w.id, offset, { width, height, sill, uValue: era.glassU, gValue: era.gValue }))
  }
  const door = (w: Wall, x: number, glass = false) => {
    const L = wallLength(w)
    const offset = Math.abs(x - w.a.x) * (L / Math.abs(w.b.x - w.a.x || 1))
    openings.push(makeOpening('door', w.id, offset, glass ? { width: 1.8, uValue: Math.max(1, era.glassU), gValue: era.gValue } : { width: 0.95, uValue: era.doorU }))
  }

  const rooms: { levelId: string; list: RoomPlan[] }[] = []
  const hallW = Math.min(2.1, W * 0.38)
  if (flat) {
    const l = { ...makeLevel('Apartment'), height: 2.6 }
    h.levels = [l]
    const s = shell(l.id)
    // Living room with open kitchen at the garden side, two bedrooms on the street, hall and bathroom between them.
    const yA = D * 0.52
    const yB = D * 0.66
    const mid = W * 0.5
    inner(l.id, p(0, yA), p(W, yA), W * 0.3)
    inner(l.id, p(0, yB), p(W, yB), W * 0.25)
    inner(l.id, p(W * 0.62, yA), p(W * 0.62, yB), (yB - yA) / 2)
    inner(l.id, p(mid, yB), p(mid, D))
    openings.push(makeOpening('door', walls[walls.length - 3].id, W * 0.56, { uValue: 2.5 }))
    win(s.garden, p(W * 0.28, 0), Math.min(2.4, W * 0.3), 1.6, 0.6)
    door(s.garden, W * 0.74, true)
    win(s.street, p(W * 0.25, D), Math.min(1.8, W * 0.25))
    win(s.street, p(W * 0.75, D), Math.min(1.8, W * 0.25))
    rooms.push({
      levelId: l.id,
      list: [
        { name: 'Living room', type: 'living', at: p(W * 0.4, yA * 0.5) },
        { name: 'Hall', type: 'hall', at: p(W * 0.3, (yA + yB) / 2) },
        { name: 'Bathroom', type: 'bathroom', at: p(W * 0.82, (yA + yB) / 2) },
        { name: 'Main bedroom', type: 'bedroom', at: p(W * 0.25, (yB + D) / 2) },
        { name: 'Bedroom', type: 'bedroom', at: p(W * 0.75, (yB + D) / 2) },
      ],
    })
  } else {
    const g = { ...makeLevel('Ground floor'), height: 2.6 }
    const f = { ...makeLevel('First floor'), height: 2.6 }
    h.levels = [g, f]
    const gs = shell(g.id)
    const fs = shell(f.id)
    const hallD = D * 0.42
    // Ground floor: hall and kitchen at the street, living room across the garden side.
    inner(g.id, p(0, D - hallD), p(W, D - hallD), hallW * 0.5)
    inner(g.id, p(hallW, D - hallD), p(hallW, D), hallD * 0.4)
    openings.push(makeOpening('door', walls[walls.length - 2].id, hallW + (W - hallW) * 0.6, { uValue: 2.5 }))
    win(gs.garden, p(W * 0.3, 0), Math.min(2.4, W * 0.36), 1.6, 0.5)
    door(gs.garden, W * 0.74, true)
    door(gs.street, hallW * 0.5)
    win(gs.street, p((hallW + W) / 2, D), Math.min(2, (W - hallW) * 0.5))
    win(gs.right, p(W, D * 0.25), 1.2)
    win(gs.left, p(0, D * 0.25), 1.2)
    // First floor: two bedrooms at the garden, one at the street with the bathroom, landing in the middle.
    const y1 = D * 0.42
    const y2 = D * 0.62
    const split = W * 0.55
    inner(f.id, p(0, y1), p(W, y1), split * 0.5)
    openings.push(makeOpening('door', walls[walls.length - 1].id, (split + W) / 2, { uValue: 2.5 }))
    inner(f.id, p(split, 0), p(split, y1))
    inner(f.id, p(0, y2), p(W, y2), split * 0.5)
    openings.push(makeOpening('door', walls[walls.length - 1].id, (split + W) / 2, { uValue: 2.5 }))
    inner(f.id, p(split, y2), p(split, D))
    win(fs.garden, p(split / 2, 0), Math.min(1.8, split * 0.55))
    win(fs.garden, p((split + W) / 2, 0), Math.min(1.4, (W - split) * 0.55))
    win(fs.street, p(split / 2, D), Math.min(1.8, split * 0.55))
    win(fs.street, p((split + W) / 2, D), 0.8, 0.8, 1.4)
    win(fs.right, p(W, D * 0.2), 0.9, 1.2, 0.9)
    h.stairwells = [makeStairwell(g.id, 'stairs', p(0.35, Math.max(D - hallD + 0.4, y1 + 0.1)), p(1.25, Math.min(y2 - 0.1, D - hallD + 2.4)))]
    rooms.push(
      {
        levelId: g.id,
        list: [
          { name: 'Living room', type: 'living', at: p(W * 0.5, (D - hallD) / 2) },
          { name: 'Hall', type: 'hall', at: p(hallW / 2, D - hallD / 2) },
          { name: 'Kitchen', type: 'kitchen', at: p((hallW + W) / 2, D - hallD / 2) },
        ],
      },
      {
        levelId: f.id,
        list: [
          { name: 'Main bedroom', type: 'bedroom', at: p(split / 2, y1 / 2) },
          { name: 'Bedroom', type: 'bedroom', at: p((split + W) / 2, y1 / 2) },
          { name: 'Landing', type: 'hall', at: p(W * 0.6, (y1 + y2) / 2) },
          { name: 'Study', type: 'office', at: p(split / 2, (y2 + D) / 2) },
          { name: 'Bathroom', type: 'bathroom', at: p((split + W) / 2, (y2 + D) / 2) },
        ],
      },
    )
  }
  h.walls = walls
  h.openings = openings
  h.roomTags = rooms.flatMap((r) => r.list.map((x) => ({ id: uid('t'), levelId: r.levelId, position: x.at, name: x.name, type: x.type, ...(ROOM_TYPES[x.type].setpoint ? { setpoint: ROOM_TYPES[x.type].setpoint } : {}) })))
  if (!flat) h.roofs = fitRoof(h, h.levels[1].id)

  const low = era.source === 'heatpump'
  if (low) {
    // Floor heating alone rarely gets a bathroom to 22 °C: new homes have an electric towel radiator there.
    h.radiators = rooms.flatMap((r) =>
      r.list
        .filter((x) => x.type === 'bathroom')
        .map((x) => ({ ...makeRadiator(r.levelId, x.at, 0), kind: 'electric' as const, width: 0.5, height: 1.2, ratedOutput: 500, ...radiatorPlacement(nearestWall(x.at, walls.filter((w) => w.levelId === r.levelId), 20)!, 0.5) })),
    )
    h.roomTags = h.roomTags.map((t) => ({ ...t, ufh: { ...DEFAULT_UFH, pipeSpacing: 100, covering: t.type === 'bathroom' ? ('tile' as const) : ('wood' as const) } }))
  } else {
    h.radiators = rooms.flatMap((r) =>
      r.list.filter((x) => x.name !== 'Landing').map((x) => {
        // Under the first window of the room if it has one, else on the nearest wall.
        const own = walls.filter((w) => w.levelId === r.levelId)
        const windows = openings.flatMap((o) => {
          const w = own.find((y) => y.id === o.wallId)
          return w && o.kind === 'window' ? [{ w, at: pointOnWall(w, o.offset) }] : []
        })
        // A window counts for this room when no wall stands between them.
        const target = windows
          .filter((q) => !own.some((w) => w.id !== q.w.id && crosses(x.at, q.at, w.a, w.b)))
          .map((q) => ({ ...q, d: Math.hypot(q.at.x - x.at.x, q.at.y - x.at.y) }))
          .sort((a, b) => a.d - b.d)[0]
        const inside = (from: Vec2): Vec2 => ({ x: from.x + (x.at.x - from.x) * 0.1, y: from.y + (x.at.y - from.y) * 0.1 })
        const near = target ? inside(target.at) : x.at
        const hit = nearestWall(near, own, 20)!
        const base = makeRadiator(r.levelId, x.at, 0)
        const rad: Radiator = { ...base, ...radiatorPlacement(hit, base.width) }
        return rad
      }),
    )
  }
  const spot = flat ? p(W * 0.55, D * 0.6) : p(W - 0.6, D - 0.6)
  // Most boilers here run at one water temperature; only heat pumps follow the weather.
  h.heatSources = [{ ...makeHeatSource(h.levels[0].id, spot, era.source), flowTemp: era.flowTemp, ...(low ? { capacity: 5000 } : { flowControl: 'fixed' as const }) }]
  h.devices = [{ ...makeDevice('tank', h.levels[0].id, { x: spot.x - 0.8, y: spot.y }), ...(low ? { source: 'main', litres: 200 } : { source: 'combi', litres: 0 }) } as never]
  return h
}

/** Do segments p–q and a–b cross? */
function crosses(p: Vec2, q: Vec2, a: Vec2, b: Vec2): boolean {
  const side = (o: Vec2, u: Vec2, v: Vec2) => Math.sign((u.x - o.x) * (v.y - o.y) - (u.y - o.y) * (v.x - o.x))
  return side(p, q, a) !== side(p, q, b) && side(a, b, p) !== side(a, b, q)
}
