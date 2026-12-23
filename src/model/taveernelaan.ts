import type { House, Opening, RoofSection, RoomType, Vec2, Wall } from './types'
import { ROOM_TYPES, OPEN_DIVISION_U, VENTILATION_PRESETS, emptyHouse, makeDormer, makeLevel, makeOpening, makeRoofWindow, makeStairwell, makeWall } from './defaults'
import { uid } from './geometry'
import { makeRoofSection, sectionShape } from './roof'
import { faceCoords, roofGeometry } from './roofGeometry'

/**
 * Taveernelaan 7, Bosch en Duin (2004): the shell only, without heating or other devices.
 *
 * Measured from the survey plans (about 50 pixels per metre): coordinates are metres from the top left corner of those
 * plans, on wall centre lines, and `p` moves them to the middle of the scene. Built-in cupboards and chimney
 * shafts are left out. Heights come from the plans where they are given; the roof shape is read from the plans'
 * low-ceiling lines and an aerial photo.
 */

const CENTRE: Vec2 = { x: 11.2, y: 15 }
const p = (x: number, y: number): Vec2 => ({ x: Math.round((x - CENTRE.x) * 1000) / 1000, y: Math.round((y - CENTRE.y) * 1000) / 1000 })

/** Outer walls are 30 cm on the plans. */
const OUTER = 0.3

/** Usual for houses built between 1992 and 2005, as in the starter houses. */
const U = { wall: 0.36, roof: 0.36, floor: 0.36, glass: 1.8, g: 0.63, door: 2, inner: 1.8, basement: 0.5 }

const HEIGHT = { basement: 2.7, ground: 3.15, first: 2.9, attic: 2.5 }

/** A window or door for a wall. They are given by their middle along the wall (plan x or y) and their width. */
type Hole = (w: Wall) => Opening

export function taveernelaan7(): House {
  const h = emptyHouse()
  h.name = 'Taveernelaan 7'
  h.building = {
    ...h.building,
    roofU: U.roof,
    floorU: U.floor,
    newWallU: U.wall,
    newWallThickness: OUTER,
    infiltration: 0.3,
    ventilation: { type: 'exhaust', ...VENTILATION_PRESETS.exhaust },
    roof: { type: 'hip', pitch: 46, ridge: 'auto', eaves: 0.2, insulation: 'slope' },
  }
  // On the photo the front door side (down on the plans) looks east-north-east.
  h.simulation = { ...h.simulation, northAngle: 110 }

  const basement = { ...makeLevel('Kelder', HEIGHT.basement), basement: true, depth: HEIGHT.basement, floorU: U.floor, ceilingU: 0.6 }
  const ground = makeLevel('Begane grond', HEIGHT.ground)
  const first = makeLevel('Eerste verdieping', HEIGHT.first)
  const attic = makeLevel('Tweede verdieping', HEIGHT.attic)
  h.levels = [basement, ground, first, attic]

  /* ---------------- walls, windows and doors ---------------- */

  const along = (w: Wall, at: number) => {
    const c = p(at, at)
    return Math.abs(w.a.x - w.b.x) > Math.abs(w.a.y - w.b.y) ? Math.abs(c.x - w.a.x) : Math.abs(c.y - w.a.y)
  }
  const win = (at: number, width: number, height = 1.5, sill = 0.8): Hole => (w) =>
    makeOpening('window', w.id, along(w, at), { width, height, sill, uValue: U.glass, gValue: U.g })
  const glassDoor = (at: number, width: number, height = 2.4): Hole => (w) =>
    makeOpening('door', w.id, along(w, at), { width, height, uValue: U.glass, gValue: U.g })
  const outerDoor = (at: number, width: number, height = 2.2): Hole => (w) =>
    makeOpening('door', w.id, along(w, at), { width, height, uValue: U.door })
  const door = (at: number, width = 0.85): Hole => (w) => makeOpening('door', w.id, along(w, at), { width, uValue: 2.5 })

  let levelId = basement.id
  let shell: Partial<Wall> = {}
  const add = (x0: number, y0: number, x1: number, y1: number, o: Partial<Wall>, holes: Hole[]) => {
    const w = makeWall(levelId, p(x0, y0), p(x1, y1), h.building, o)
    h.walls.push(w)
    h.openings.push(...holes.map((f) => f(w)))
  }
  const outer = (x0: number, y0: number, x1: number, y1: number, ...holes: Hole[]) => add(x0, y0, x1, y1, shell, holes)
  const inner = (x0: number, y0: number, x1: number, y1: number, ...holes: Hole[]) => add(x0, y0, x1, y1, { thickness: 0.12, uValue: U.inner }, holes)
  /** Inside wall that carries the floors: as thick as the outer walls. */
  const heavy = (x0: number, y0: number, x1: number, y1: number, ...holes: Hole[]) => add(x0, y0, x1, y1, { thickness: OUTER, uValue: 1.2 }, holes)
  /** A wide opening between two rooms. */
  const open = (x0: number, y0: number, x1: number, y1: number) => add(x0, y0, x1, y1, { thickness: 0.12, uValue: OPEN_DIVISION_U, open: true }, [])
  const room = (name: string, type: RoomType, x: number, y: number) =>
    h.roomTags.push({ id: uid('t'), levelId, position: p(x, y), name, type, ...(ROOM_TYPES[type].setpoint ? { setpoint: ROOM_TYPES[type].setpoint } : {}) })

  // Basement: under the kitchen, family room and hall, up to the wall beside the stairs.
  shell = { exposure: 'ground', uValue: U.basement }
  outer(5.7, 8.12, 16.95, 8.12)
  outer(16.95, 8.12, 16.95, 17.9)
  outer(16.95, 17.9, 9.93, 17.9)
  outer(9.93, 17.9, 9.93, 16.78)
  outer(9.93, 16.78, 5.7, 16.78)
  outer(5.7, 16.78, 5.7, 8.12)
  inner(5.7, 12.83, 12.87, 12.83, door(6.35), door(9.2), door(12.25))
  inner(12.87, 8.12, 12.87, 13.47)
  inner(12.87, 13.47, 16.95, 13.47, door(14.65))
  inner(11.63, 12.83, 11.63, 17.9)
  inner(7.8, 12.83, 7.8, 16.78)
  inner(5.7, 15.42, 6.3, 15.42)
  inner(7.27, 15.42, 7.8, 15.42)
  // Cupboard under the top of the stairs, and the wall beside the stairs.
  inner(15.35, 13.47, 15.35, 14.52, door(13.97, 0.75))
  inner(15.35, 14.52, 16.95, 14.52)
  inner(15.92, 14.52, 15.92, 16.5)
  room('Fitness', 'living', 9.3, 10.5)
  room('Wijnkelder', 'storage', 14.9, 10.8)
  room('Berging', 'storage', 6.7, 14)
  room('Cv-ruimte kelder', 'storage', 9.6, 14.8)
  room('Kelder', 'hall', 13.8, 15.8)
  room('Kelderkast', 'storage', 16.2, 14)

  // Ground floor.
  levelId = ground.id
  shell = {}
  // Orangery and plant room.
  outer(-0.13, 3.93, 9.9, 3.93, glassDoor(3.35, 0.95), glassDoor(5.3, 1.3), glassDoor(7.05, 1.3), glassDoor(8.78, 1.3))
  outer(9.9, 3.93, 9.9, 8.12, glassDoor(5.05, 1.3), glassDoor(7, 1.3))
  outer(-0.13, 8.12, -0.13, 3.93, outerDoor(6.04, 0.9))
  outer(-0.13, 8.12, 6.1, 8.12, win(4.25, 1.1))
  open(6.1, 8.12, 8.52, 8.12)
  inner(2.06, 3.93, 2.06, 8.12)
  inner(1.24, 5.42, 2.06, 5.42)
  inner(1.24, 5.42, 1.24, 6.88, door(6.1, 0.75))
  inner(1.24, 6.88, 2.06, 6.88)
  // Posts of the covered terrace.
  outer(0.05, 0.15, 0.05, 0.5)
  outer(0.05, 3.12, 0.05, 3.93)
  outer(4.15, 0.15, 4.15, 0.2)
  outer(4.15, 3.48, 4.15, 3.93)
  // Garden side of the main house, with the bay of the living room.
  outer(8.52, 8.12, 18.42, 8.12, win(11.35, 1.1), glassDoor(14.3, 1.25))
  open(18.42, 8.12, 20.9, 8.12)
  outer(20.9, 8.12, 22.45, 8.12)
  outer(18.25, 7, 18.25, 8.12, win(7.55, 0.6, 2, 0.4))
  outer(18.25, 7, 21.05, 7, glassDoor(19.65, 2.4))
  outer(21.05, 7, 21.05, 8.12, win(7.55, 0.6, 2, 0.4))
  // Right-hand side and front.
  outer(22.45, 8.12, 22.45, 17.9, win(10.12, 1.05), win(15.92, 1.05))
  outer(22.45, 17.9, 21.45, 17.9)
  outer(21.45, 17.9, 21.45, 18.76)
  outer(21.45, 18.76, 17.23, 18.76, win(19.37, 1.05))
  outer(17.23, 18.76, 17.23, 17.9)
  outer(17.23, 17.9, 9.93, 17.9, win(12.72, 1.05), outerDoor(14.4, 1.05, 2.3), win(16.1, 1.05))
  outer(9.93, 17.9, 9.93, 16.78)
  outer(9.93, 16.78, 5.7, 16.78, win(8.57, 1.1))
  // Kitchen side, and the wall shared with the utility room.
  outer(5.7, 8.12, 5.7, 13.72, glassDoor(10.85, 2.9))
  heavy(5.7, 13.72, 5.7, 16.78, door(14.39))
  outer(5.7, 16.78, 5.7, 18.55)
  // Utility room and garage.
  outer(0.14, 13.72, 5.7, 13.72, win(2.8, 1.1))
  outer(0.14, 18.55, 0.14, 13.72, outerDoor(16.57, 0.95))
  inner(0.14, 18.55, 5.7, 18.55, door(4.4))
  outer(5.7, 18.55, 6.25, 18.55)
  outer(6.25, 18.55, 6.25, 27.76, win(19.7, 0.4, 0.8, 1.3))
  outer(6.25, 27.76, 0.14, 27.76, win(5.4, 0.4, 0.8, 1.3), win(0.98, 0.4, 0.8, 1.3))
  outer(0.14, 27.76, 0.14, 18.55, outerDoor(26, 2.5, 2.4), outerDoor(23.12, 2.5, 2.4), outerDoor(20.25, 2.5, 2.4))
  inner(2.38, 17.53, 3.87, 17.53, door(3.4, 0.75))
  inner(2.38, 17.53, 2.38, 18.55)
  inner(3.87, 17.53, 3.87, 18.55)
  // Kitchen, pantry and family room.
  inner(7.82, 12.83, 9.65, 12.83)
  open(9.65, 12.83, 10.7, 12.83)
  inner(10.7, 12.83, 12.88, 12.83)
  inner(7.82, 12.83, 7.82, 16.78)
  inner(5.7, 14.98, 7.82, 14.98, door(6.78))
  inner(9.93, 16.72, 11.7, 16.72, door(10.6, 1.1))
  inner(11.7, 12.83, 11.7, 17.9, door(16.08))
  // Garden room and living room.
  inner(12.88, 8.12, 12.88, 13.47, door(10.75, 1.5))
  inner(12.88, 13.47, 16.87, 13.47, door(14.35, 1.5))
  heavy(16.87, 8.12, 16.87, 10)
  open(16.87, 10, 16.87, 11.55)
  heavy(16.87, 11.55, 16.87, 13.95)
  inner(16.87, 13.95, 22.45, 13.95)
  // Hall: toilet on the left, the door to the basement at the top left of the stairs.
  inner(13.43, 13.47, 13.43, 14.52, door(13.97, 0.75))
  inner(11.7, 14.52, 13.43, 14.52)
  inner(15.35, 13.47, 15.35, 14.52, door(13.97, 0.75))
  inner(15.35, 14.52, 15.92, 14.52)
  inner(15.92, 14.52, 15.92, 15.4)
  inner(15.92, 15.4, 16.87, 15.4)
  inner(16.87, 13.95, 16.87, 16.4)
  inner(16.87, 16.4, 17.23, 16.4)
  inner(17.23, 16.4, 17.23, 17.9, door(17.1))
  room('Orangerie', 'living', 6, 5.5)
  room('Cv-ruimte', 'storage', 0.7, 4.8)
  room('Toilet cv-ruimte', 'hall', 1.65, 6.15)
  room('Keuken', 'kitchen', 9, 10.5)
  room('Berging', 'storage', 6.8, 15.8)
  room('Familyroom', 'living', 9.5, 14.8)
  room('Kasten', 'storage', 10.8, 17.3)
  room('Tuinkamer', 'living', 14.8, 10.8)
  room('Woonkamer', 'living', 19.6, 11)
  room('Erker', 'living', 19.6, 7.6)
  room('Bureau', 'office', 19.6, 16)
  room('Hal', 'hall', 14.4, 16)
  room('Toilet', 'hall', 12.4, 13.9)
  room('Keldertrap', 'hall', 16.2, 14)
  room('Bijkeuken', 'office', 2.6, 15.6)
  room('Toilet bijkeuken', 'hall', 3.1, 18.05)
  room('Garage', 'garage', 3.2, 23)

  // First floor.
  levelId = first.id
  // Main house.
  outer(9.93, 8.12, 22.45, 8.12, win(11.5, 1.05), win(14.33, 1.05), win(16.13, 0.5), glassDoor(19.6, 1.25, 2.2))
  outer(22.45, 8.12, 22.45, 17.9, win(10.1, 1.05), win(13.02, 0.5), win(15.9, 1.05))
  outer(22.45, 17.9, 21.45, 17.9)
  outer(21.45, 17.9, 21.45, 18.76)
  outer(21.45, 18.76, 17.23, 18.76, win(19.25, 1.05))
  outer(17.23, 18.76, 17.23, 17.9)
  outer(17.23, 17.9, 9.93, 17.9, win(12.57, 1.05), win(14.3, 0.5), win(16.03, 1.05))
  outer(9.93, 17.9, 9.93, 16.78)
  heavy(9.93, 16.78, 9.93, 8.42, door(9.75, 0.8), door(14.34, 0.8), door(15.55, 0.8))
  outer(9.93, 8.42, 9.93, 8.12)
  // Side wing over the kitchen, with walls of 1.5 m.
  outer(5.7, 8.42, 9.93, 8.42)
  outer(5.7, 8.42, 5.7, 13.72)
  heavy(5.7, 13.72, 5.7, 16.78, door(15.55, 0.8))
  outer(5.7, 16.78, 9.93, 16.78)
  inner(5.7, 10.87, 9.93, 10.87, door(7.72))
  inner(8.38, 8.42, 8.38, 10.87, door(9.7, 0.8))
  inner(5.7, 14.97, 9.93, 14.97, door(8.73))
  inner(7.82, 14.97, 7.82, 16.78, door(15.52))
  // Laundry, back stairs and guest room over the garage.
  outer(0.14, 13.72, 5.7, 13.72, win(3.2, 1.05, 1, 0.45))
  outer(0.14, 27.76, 0.14, 13.72)
  inner(0.14, 16.93, 5.7, 16.93, door(3.7))
  outer(5.28, 16.93, 5.28, 18.55)
  inner(4.3, 16.93, 4.3, 18.55, door(17.45, 0.75))
  inner(0.14, 18.55, 5.28, 18.55, door(3.73))
  outer(5.28, 18.55, 6.25, 18.55)
  outer(6.25, 18.55, 6.25, 27.76)
  outer(6.25, 27.76, 0.14, 27.76, win(3.2, 1.05, 1.3, 0.8))
  inner(1.2, 18.55, 1.2, 20.24)
  inner(0.14, 20.24, 3.25, 20.24)
  inner(3.25, 18.55, 3.25, 20.24, door(19.6, 0.75))
  // Bedrooms and landing.
  inner(9.93, 13.45, 16.95, 13.45, door(12.73))
  inner(13.25, 8.12, 13.25, 13.45)
  inner(13.25, 12.4, 14.75, 12.4)
  inner(15.6, 12.4, 16.95, 12.4)
  inner(16.95, 8.12, 16.95, 17.9, door(12.92), door(17.07))
  inner(11.72, 13.45, 11.72, 17.9, door(15.53))
  inner(9.93, 16.25, 11.72, 16.25, door(11.05))
  // Main bedroom suite.
  inner(16.95, 12, 22.45, 12, door(17.6, 0.9))
  inner(18.28, 12, 18.28, 14.37, door(12.95))
  inner(16.95, 14.37, 22.45, 14.37, door(17.6, 0.9))
  inner(18.64, 14.37, 18.64, 18.76, door(16.73))
  inner(20.45, 14.37, 20.45, 15.5)
  inner(18.64, 15.5, 19.45, 15.5)
  inner(20.35, 15.5, 21.35, 15.5)
  room('Slaapkamer 1', 'bedroom', 19.6, 10)
  room('Garderobe', 'hall', 20.4, 13.1)
  room('Gang garderobe', 'hall', 17.6, 13.2)
  room('Gang', 'hall', 17.8, 15.8)
  room('Badkamer', 'bathroom', 20.4, 16.8)
  room('Slaapkamer 2', 'bedroom', 15, 10)
  room('Slaapkamer 3', 'bedroom', 11.5, 10.5)
  room('Slaapkamer 4', 'bedroom', 8, 13)
  room('Overloop', 'hall', 14.3, 16.5)
  room('Tussenhal', 'hall', 10.8, 15)
  room('Toilet verdieping', 'hall', 10.8, 17)
  room('Badkamer 2', 'bathroom', 7.2, 9.6)
  room('Kastenhal', 'hall', 9.1, 9.7)
  room('Gang wasruimte', 'hall', 6.8, 15.9)
  room('Portaal', 'hall', 8.8, 15.9)
  room('Wasruimte', 'hall', 3, 15.3)
  room('Achtertrap', 'hall', 2.5, 17.7)
  room('Toilet logeerkamer', 'hall', 4.8, 17.7)
  room('Logeerkamer', 'bedroom', 3.2, 24)
  room('Badkamer 3', 'bathroom', 2.2, 19.4)
  room('Knieschot', 'storage', 0.7, 19.4)

  // Attic: low walls inside the roof, with the empty space of the eaves behind them.
  levelId = attic.id
  shell = { exposure: 'unheated', thickness: 0.12 }
  outer(11.55, 9.72, 20.9, 9.72)
  outer(20.9, 9.72, 20.9, 16.25)
  outer(20.9, 16.25, 16.95, 16.25)
  outer(16.95, 16.25, 16.95, 16.85)
  outer(16.95, 16.85, 11.72, 16.85)
  outer(11.72, 16.85, 11.72, 13.45)
  outer(11.72, 13.45, 9.95, 13.45)
  outer(9.95, 13.45, 9.95, 13.72)
  outer(9.95, 13.72, 8.1, 13.72)
  outer(8.1, 13.72, 8.1, 11.4)
  outer(8.1, 11.4, 11.55, 11.4)
  outer(11.55, 11.4, 11.55, 9.72)
  heavy(9.95, 11.4, 9.95, 13.45, door(12.65))
  inner(11.72, 13.45, 16.95, 13.45, door(14.35))
  inner(16.95, 13.45, 16.95, 16.25)
  inner(16.95, 14.35, 20.9, 14.35, door(17.6))
  inner(18.85, 12.35, 18.85, 14.35)
  inner(18.85, 12.35, 20.9, 12.35)
  room('Gastenverblijf', 'bedroom', 15, 11.4)
  room('Overloop zolder', 'hall', 12.4, 15.5)
  room('Badkamer gasten', 'bathroom', 18.5, 15.3)
  room('Loze ruimte', 'storage', 19.9, 13.4)
  room('Zolder', 'storage', 9, 12.6)

  /* ---------------- stairs and the open landing ---------------- */

  h.stairwells = [
    makeStairwell(basement.id, 'stairs', p(16, 14.62), p(16.78, 15.32)),
    makeStairwell(ground.id, 'stairs', p(15.98, 15.5), p(16.78, 16.5)),
    makeStairwell(ground.id, 'open', p(12.95, 14.6), p(15.55, 16.1)),
    makeStairwell(ground.id, 'stairs', p(0.4, 17.15), p(2.25, 18.4)),
    makeStairwell(first.id, 'stairs', p(15.75, 13.6), p(16.8, 15.95)),
    makeStairwell(first.id, 'open', p(12.95, 14.6), p(15.55, 16.1)),
  ]

  /* ---------------- roofs ---------------- */

  /** A section over wall centre lines whose eaves lie `eaves` metres above the first floor. */
  const roof = (level: typeof first, x0: number, y0: number, x1: number, y1: number, eavesAt: number, o: Partial<RoofSection>): RoofSection => {
    const top = level === attic ? HEIGHT.first + HEIGHT.attic : level === first ? HEIGHT.first : 0
    const drop = Math.round((top - eavesAt) * 1000) / 1000
    const s: RoofSection = { ...makeRoofSection(level.id, p(x0, y0), p(x1, y1), h.building.roof), ...(drop > 0 ? { drop } : {}), ...o }
    h.roofs.push(s)
    return s
  }
  // Main house: hipped, cut off by a flat zinc top between the two chimneys. The attic has a flat ceiling under it.
  const main = roof(attic, 9.93, 8.12, 22.45, 17.9, 2.6, { flatTop: 2.2, insulation: 'ceiling' })
  // Side wing: hipped, from walls of 1.5 m, running into the main roof.
  const wing = roof(attic, 5.7, 8.42, 17, 16.78, 1.55, { insulation: 'ceiling' })
  // Garage and utility room: a gable from walls of half a metre, sloped back at both ends.
  const garage = roof(first, 0.14, 13.72, 6.25, 27.76, 0.45, { type: 'gable', ridge: 'y', halfHip: { a: 0.67, b: 0.25 } })
  // The ridge that joins the garage to the side wing. Its front slope is one with the wing's.
  roof(first, 3.4, 13.72, 7.5, 16.78, 1.53, { type: 'gable', ridge: 'x', eaves: 0 })
  // Bays at the front (flat) and garden side (the balcony).
  roof(first, 17.23, 18.05, 21.45, 18.76, HEIGHT.first, { type: 'flat', eaves: 0.15 })
  roof(ground, 18.25, 7, 21.05, 7.8, 0, { type: 'flat', eaves: 0.1 })
  // Orangery and covered terrace.
  roof(ground, -0.13, 3.93, 9.9, 8.12, 0, { pitch: 41 })
  roof(ground, 0.05, 0.15, 4.15, 7.4, -0.55, { pitch: 41 })

  /* ---------------- roof windows and dormers ---------------- */

  const faceTowards = (s: RoofSection, dir: Vec2) => {
    const faces = roofGeometry(sectionShape(h, s)!).faces
    return faces.reduce((a, b) => (b.normal[0] * dir.x + b.normal[2] * dir.y > a.normal[0] * dir.x + a.normal[2] * dir.y ? b : a))
  }
  /** Where a plan point lies on a slope: along the eaves, and up the slope. */
  const onFace = (s: RoofSection, dir: Vec2, x: number, y: number) => {
    const face = faceTowards(s, dir)
    const at = p(x, y)
    const h0 = face.origin[1] - ((at.x - face.origin[0]) * face.normal[0] + (at.y - face.origin[2]) * face.normal[2]) / face.normal[1]
    const [u, v] = faceCoords(face, [at.x, h0, at.y])
    return { face: face.index, u, v }
  }
  const LEFT: Vec2 = { x: -1, y: 0 }
  const BACK: Vec2 = { x: 0, y: -1 }
  const FRONT: Vec2 = { x: 0, y: 1 }
  /** Middle of the window on the plan, width along the eaves and length up the slope. */
  const roofWindow = (s: RoofSection, dir: Vec2, x: number, y: number, width: number, height: number) => {
    const { face, u, v } = onFace(s, dir, x, y)
    h.roofWindows.push({ ...makeRoofWindow(s.id, face, u - width / 2, v - height / 2), width, height, uValue: U.glass, gValue: U.g })
  }
  /** Middle of the dormer's front on the plan. */
  const dormer = (s: RoofSection, dir: Vec2, x: number, y: number, width: number, height: number) => {
    const { face, u, v } = onFace(s, dir, x, y)
    h.dormers.push({ ...makeDormer(s.id, face, u - width / 2, v), width, height, uValue: U.wall, glazing: 0.65, windowU: U.glass, gValue: U.g })
  }
  dormer(main, BACK, 16.22, 9.05, 1, 1.2)
  dormer(main, FRONT, 14.32, 17, 1.1, 1.2)
  dormer(wing, LEFT, 5.62, 11.83, 1.15, 1.1)
  dormer(wing, FRONT, 8.53, 16.85, 1.15, 1.1)
  dormer(garage, { x: 1, y: 0 }, 6.1, 23.05, 1, 1.3)
  roofWindow(main, BACK, 13.42, 10.32, 0.9, 0.55)
  roofWindow(wing, LEFT, 6.38, 10.33, 0.5, 0.9)
  roofWindow(garage, LEFT, 1.72, 17.7, 0.55, 0.8)
  roofWindow(garage, LEFT, 1.72, 19.77, 0.5, 0.8)
  roofWindow(garage, LEFT, 2.3, 22, 0.8, 0.8)
  return h
}
