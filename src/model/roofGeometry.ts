import type { Dormer, PvArray, RoofEndKey, RoofWindow, Vec2 } from './types'
import { MANSARD_STEEP, roofPlanes, type RoofPlane, type RoofShape } from './roof'

/**
 * Explicit geometry of a roof section: its faces (for drawing, placing PV
 * and computing panel orientation) and the walls that close it (gable
 * triangles, a shed roof's tall wall). World coordinates: [x, y, z] with y up
 * and z = plan y.
 */

export type V3 = [number, number, number]

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
const mul = (a: V3, s: number): V3 => [a[0] * s, a[1] * s, a[2] * s]
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const norm = (a: V3): V3 => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1
  return [a[0] / l, a[1] / l, a[2] / l]
}

export interface RoofFace {
  index: number
  /** polygon in world space (convex, counter-clockwise seen from above the face) */
  poly: V3[]
  /** first eaves corner; u runs along the eaves, v up the slope */
  origin: V3
  uDir: V3
  vDir: V3
  normal: V3
  /** polygon in face coordinates */
  poly2: [number, number][]
  width: number
  height: number
  /** slope angle, radians (0 for flat) */
  tilt: number
  flat: boolean
}

export interface RoofEnd {
  key: RoofEndKey
  poly: V3[]
  /** m² */
  area: number
}

export interface RoofGeometry {
  faces: RoofFace[]
  ends: RoofEnd[]
  /** extra closed surfaces (edges of a flat roof slab), drawn but not used for PV */
  trim: V3[][]
}

function face(index: number, poly: V3[], flat = false): RoofFace {
  const origin = poly[0]
  const uDir = norm(sub(poly[1], poly[0]))
  let normal = norm(cross(sub(poly[1], poly[0]), sub(poly[poly.length - 1], poly[0])))
  if (normal[1] < 0) normal = mul(normal, -1)
  let vDir = norm(cross(normal, uDir))
  // v should point from the eaves into the face.
  const far = poly.reduce((best, p) => (dot(sub(p, origin), vDir) ** 2 > dot(sub(best, origin), vDir) ** 2 ? p : best), poly[0])
  if (dot(sub(far, origin), vDir) < 0) vDir = mul(vDir, -1)
  const poly2 = poly.map((p) => [dot(sub(p, origin), uDir), dot(sub(p, origin), vDir)] as [number, number])
  const us = poly2.map((p) => p[0])
  const vs = poly2.map((p) => p[1])
  return {
    index,
    poly,
    origin,
    uDir,
    vDir,
    normal,
    poly2,
    width: Math.max(...us) - Math.min(0, ...us),
    height: Math.max(...vs),
    tilt: flat ? 0 : Math.acos(Math.min(1, Math.max(-1, normal[1]))),
    flat,
  }
}

function polyArea(poly: V3[]): number {
  let a: V3 = [0, 0, 0]
  for (let i = 1; i < poly.length - 1; i++) a = add(a, cross(sub(poly[i], poly[0]), sub(poly[i + 1], poly[0])))
  return Math.hypot(a[0], a[1], a[2]) / 2
}

/** Part of a convex polygon where `side` is not negative. */
function clip<P extends number[]>(poly: P[], side: (p: P) => number): P[] {
  const out: P[] = []
  poly.forEach((p, i) => {
    const q = poly[(i + 1) % poly.length]
    const sp = side(p)
    const sq = side(q)
    if (sp >= -1e-9) out.push(p)
    if ((sp > 1e-9 && sq < -1e-9) || (sp < -1e-9 && sq > 1e-9)) out.push(p.map((x, k) => x + ((q[k] - x) * sp) / (sp - sq)) as P)
  })
  return out
}

export function roofGeometry(r: RoofShape): RoofGeometry {
  const g = r.flatTop > 0 || r.halfHip.a > 0 || r.halfHip.b > 0 ? cutGeometry(r) : plainGeometry(r)
  if (!r.drop) return g
  // The floor's own walls close the roof up to their top.
  const top = r.baseY + r.drop
  return { ...g, ends: g.ends.map((e) => ({ ...e, poly: clip(e.poly, (p) => p[1] - top) })).flatMap((e) => (e.poly.length < 3 ? [] : [{ ...e, area: polyArea(e.poly) }])) }
}

/** Gable and hip roofs with a flat top or sloped-back ends: every face is the part of the plan where its slope is the lowest. */
function cutGeometry(r: RoofShape): RoofGeometry {
  const e = r.eaves
  const planes = roofPlanes(r)
  const [u0, u1, v0, v1] = r.ridgeAlongX ? [r.x0, r.x1, r.y0, r.y1] : [r.y0, r.y1, r.x0, r.x1]
  const W = (u: number, v: number, h: number): V3 => (r.ridgeAlongX ? [u, r.baseY + h, v] : [v, r.baseY + h, u])
  const h = (p: RoofPlane, [u, v]: number[]) => p.a * u + p.b * v + p.c
  const plan: [number, number][] = [[u0 - e, v0 - e], [u1 + e, v0 - e], [u1 + e, v1 + e], [u0 - e, v1 + e]]
  const faces: RoofFace[] = []
  for (const p of planes) {
    const part = planes.reduce((poly, q) => (q === p ? poly : clip(poly, (x) => h(q, x) - h(p, x))), plan)
    // A slope can disappear, such as a sloped end that would start above the flat top.
    if (part.length < 3 || polyArea(part.map(([u, v]) => [u, 0, v])) < 1e-6) continue
    // The first edge has to be the eaves.
    const mid = part.map((x, k) => h(p, x) + h(p, part[(k + 1) % part.length]))
    const start = mid.indexOf(Math.min(...mid))
    faces.push(face(faces.length, [...part.slice(start), ...part.slice(0, start)].map(([u, v]) => W(u, v, h(p, [u, v]))), !p.a && !p.b))
  }
  const ends: RoofEnd[] = []
  if (r.type === 'gable')
    for (const [key, u] of [['a', u0], ['b', u1]] as const) {
      const tall: [number, number][] = [[v0, 0], [v1, 0], [v1, r.rise + 1], [v0, r.rise + 1]]
      const poly = planes.reduce((q, p) => clip(q, ([v, y]) => h(p, [u, v]) - y), tall).map(([v, y]) => W(u, v, y))
      if (poly.length > 2) ends.push({ key, poly, area: polyArea(poly) })
    }
  return { faces, ends, trim: [] }
}

function plainGeometry(r: RoofShape): RoofGeometry {
  const e = r.eaves
  const t = Math.tan(r.pitch)
  const [u0, u1, v0, v1] = r.ridgeAlongX ? [r.x0, r.x1, r.y0, r.y1] : [r.y0, r.y1, r.x0, r.x1]
  const W = (u: number, v: number, h: number): V3 => (r.ridgeAlongX ? [u, r.baseY + h, v] : [v, r.baseY + h, u])
  const low = -e * t
  const faces: RoofFace[] = []
  const ends: RoofEnd[] = []
  const trim: V3[][] = []
  const end = (key: RoofEndKey, poly: V3[]) => ends.push({ key, poly, area: polyArea(poly) })

  if (r.type === 'flat') {
    const th = 0.22
    const A = W(u0 - e, v0 - e, th), B = W(u1 + e, v0 - e, th), C = W(u1 + e, v1 + e, th), D = W(u0 - e, v1 + e, th)
    const a = W(u0 - e, v0 - e, 0), b = W(u1 + e, v0 - e, 0), c = W(u1 + e, v1 + e, 0), d = W(u0 - e, v1 + e, 0)
    faces.push(face(0, [A, B, C, D], true))
    trim.push([a, b, B, A], [b, c, C, B], [c, d, D, C], [d, a, A, D])
  } else if (r.type === 'gable') {
    const vc = (v0 + v1) / 2
    faces.push(face(0, [W(u0 - e, v0 - e, low), W(u1 + e, v0 - e, low), W(u1 + e, vc, r.rise), W(u0 - e, vc, r.rise)]))
    faces.push(face(1, [W(u1 + e, v1 + e, low), W(u0 - e, v1 + e, low), W(u0 - e, vc, r.rise), W(u1 + e, vc, r.rise)]))
    end('a', [W(u0, v0, 0), W(u0, v1, 0), W(u0, vc, r.rise)])
    end('b', [W(u1, v1, 0), W(u1, v0, 0), W(u1, vc, r.rise)])
  } else if (r.type === 'mansard') {
    // Two slopes per side: steep to the break, then shallow to the ridge.
    const es = Math.min(e, 0.12)
    const lowS = -es * Math.tan(MANSARD_STEEP)
    const vc = (v0 + v1) / 2
    const b = r.breakIn
    const h = r.breakRise
    faces.push(face(0, [W(u0 - es, v0 - es, lowS), W(u1 + es, v0 - es, lowS), W(u1 + es, v0 + b, h), W(u0 - es, v0 + b, h)]))
    faces.push(face(1, [W(u1 + es, v1 + es, lowS), W(u0 - es, v1 + es, lowS), W(u0 - es, v1 - b, h), W(u1 + es, v1 - b, h)]))
    faces.push(face(2, [W(u0 - es, v0 + b, h), W(u1 + es, v0 + b, h), W(u1 + es, vc, r.rise), W(u0 - es, vc, r.rise)]))
    faces.push(face(3, [W(u1 + es, v1 - b, h), W(u0 - es, v1 - b, h), W(u0 - es, vc, r.rise), W(u1 + es, vc, r.rise)]))
    end('a', [W(u0, v0, 0), W(u0, v1, 0), W(u0, v1 - b, h), W(u0, vc, r.rise), W(u0, v0 + b, h)])
    end('b', [W(u1, v1, 0), W(u1, v0, 0), W(u1, v0 + b, h), W(u1, vc, r.rise), W(u1, v1 - b, h)])
  } else if (r.type === 'shed') {
    const high = r.rise + e * t
    faces.push(face(0, [W(u0 - e, v0 - e, low), W(u1 + e, v0 - e, low), W(u1 + e, v1 + e, high), W(u0 - e, v1 + e, high)]))
    end('a', [W(u0, v0, 0), W(u0, v1, 0), W(u0, v1, r.rise)])
    end('b', [W(u1, v1, 0), W(u1, v0, 0), W(u1, v1, r.rise)])
    end('high', [W(u0, v1, 0), W(u1, v1, 0), W(u1, v1, r.rise), W(u0, v1, r.rise)])
  } else {
    // Hip: ridge along the longer side, inset by half the shorter side at both ends.
    const du = u1 - u0
    const dv = v1 - v0
    const half = Math.min(du, dv) / 2
    const c00 = W(u0 - e, v0 - e, low), c10 = W(u1 + e, v0 - e, low), c11 = W(u1 + e, v1 + e, low), c01 = W(u0 - e, v1 + e, low)
    if (du >= dv) {
      const vc = (v0 + v1) / 2
      const ra = W(u0 + half, vc, r.rise), rb = W(u1 - half, vc, r.rise)
      faces.push(face(0, [c00, c10, rb, ra]), face(1, [c11, c01, ra, rb]), face(2, [c10, c11, rb]), face(3, [c01, c00, ra]))
    } else {
      const uc = (u0 + u1) / 2
      const ra = W(uc, v0 + half, r.rise), rb = W(uc, v1 - half, r.rise)
      faces.push(face(0, [c10, c11, rb, ra]), face(1, [c01, c00, ra, rb]), face(2, [c00, c10, ra]), face(3, [c11, c01, rb]))
    }
  }
  return { faces, ends, trim }
}

/* ---------------- PV ---------------- */

/** A typical ~430 Wp module (portrait size), metres. */
export const MODULE = { long: 1.722, short: 1.134, thick: 0.035, gap: 0.02 }

export interface PvModule {
  center: V3
  /** right, up (along the module), normal */
  basis: [V3, V3, V3]
  w: number
  h: number
}

export interface PvLayout {
  modules: PvModule[]
  /** footprint of the array in face coordinates (after clamping) */
  u: number
  v: number
  du: number
  dv: number
  kwp: number
  /** panel tilt from horizontal, radians */
  tilt: number
  /** plan direction the panels face (horizontal part of their normal), unit */
  facing: Vec2
  /** every module lies within the face */
  fits: boolean
}

function inPoly(poly: [number, number][], u: number, v: number): boolean {
  let inside = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [ui, vi] = poly[i]
    const [uj, vj] = poly[j]
    if (vi > v !== vj > v && u < ((uj - ui) * (v - vi)) / (vj - vi) + ui) inside = !inside
  }
  return inside
}

/** Size of the array's footprint on the face, metres. */
export function pvFootprint(a: Pick<PvArray, 'cols' | 'rows' | 'portrait' | 'flatTilt' | 'flatFacing'>, flat: boolean) {
  const w = a.portrait ? MODULE.short : MODULE.long // along the rows
  const h = a.portrait ? MODULE.long : MODULE.short // up the module
  if (!flat) return { du: a.cols * (w + MODULE.gap), dv: a.rows * (h + MODULE.gap), w, h }
  // Tilted rows on a flat roof, spaced so one row doesn't shade the next too much.
  const t = (a.flatTilt * Math.PI) / 180
  const pitch = h * Math.cos(t) + h * Math.sin(t) * 1.6 + 0.1
  const along = a.cols * (w + MODULE.gap)
  const across = a.rows * pitch
  const alongU = a.flatFacing % 2 === 0 // facing ±v: rows run along u
  return { du: alongU ? along : across, dv: alongU ? across : along, w, h, pitch }
}

export function pvLayout(a: PvArray, f: RoofFace): PvLayout {
  const fp = pvFootprint(a, f.flat)
  const minU = Math.min(...f.poly2.map((p) => p[0]))
  const maxU = Math.max(...f.poly2.map((p) => p[0]))
  const u = Math.max(minU, Math.min(maxU - fp.du, a.u))
  const v = Math.max(0, Math.min(f.height - fp.dv, a.v))
  const at = (pu: number, pv: number, lift: number): V3 => add(add(add(f.origin, mul(f.uDir, pu)), mul(f.vDir, pv)), mul(f.normal, lift))
  const modules: PvModule[] = []
  let fits = true
  let tilt = f.tilt
  let facing: Vec2
  if (!f.flat) {
    for (let r = 0; r < a.rows; r++)
      for (let c = 0; c < a.cols; c++) {
        const cu = u + (c + 0.5) * (fp.w + MODULE.gap)
        const cv = v + (r + 0.5) * (fp.h + MODULE.gap)
        for (const [du, dv] of [[-fp.w / 2, -fp.h / 2], [fp.w / 2, -fp.h / 2], [fp.w / 2, fp.h / 2], [-fp.w / 2, fp.h / 2]])
          if (!inPoly(f.poly2, cu + du, cv + dv)) fits = false
        // Rotation needs a right-handed basis; the module is symmetric, so its third axis may point either way.
        modules.push({ center: at(cu, cv, 0.08), basis: [f.uDir, f.vDir, cross(f.uDir, f.vDir)], w: fp.w, h: fp.h })
      }
    const hz = Math.hypot(f.normal[0], f.normal[2]) || 1
    facing = { x: f.normal[0] / hz, y: f.normal[2] / hz }
  } else {
    // Flat roof: tilted rows facing one of the roof's four edge directions.
    tilt = (a.flatTilt * Math.PI) / 180
    const dirs: V3[] = [mul(f.vDir, -1), f.uDir, f.vDir, mul(f.uDir, -1)] // face toward −v, +u, +v, −u
    const face3 = dirs[((a.flatFacing % 4) + 4) % 4]
    const up: V3 = [0, 1, 0]
    let row = norm(cross(up, face3)) // along the row
    const slope = norm(add(mul(face3, -Math.cos(tilt)), mul(up, Math.sin(tilt)))) // up the panel
    let normal = norm(cross(row, slope))
    // Keep a right-handed basis with the normal pointing up.
    if (normal[1] < 0) {
      row = mul(row, -1)
      normal = mul(normal, -1)
    }
    const pitch = fp.pitch!
    // Footprint corner on the face → first row at the front (the facing side).
    const corner = at(u, v, 0)
    const alongU = a.flatFacing % 2 === 0
    const frontOffset = (k: number) => (alongU ? (a.flatFacing === 0 ? k : fp.dv - k) : a.flatFacing === 1 ? fp.du - k : k)
    for (let r = 0; r < a.rows; r++)
      for (let c = 0; c < a.cols; c++) {
        const alongPos = (c + 0.5) * (fp.w + MODULE.gap)
        const acrossPos = frontOffset(r * pitch + (fp.h * Math.cos(tilt)) / 2)
        const pu = alongU ? alongPos : acrossPos
        const pv = alongU ? acrossPos : alongPos
        const base = add(corner, add(mul(f.uDir, pu), mul(f.vDir, pv)))
        const center = add(base, mul([0, 1, 0], 0.12 + (fp.h * Math.sin(tilt)) / 2))
        modules.push({ center, basis: [row, slope, normal], w: fp.w, h: fp.h })
      }
    facing = { x: face3[0], y: face3[2] }
  }
  const kwp = (a.cols * a.rows * a.moduleWp) / 1000
  return { modules, u, v, du: fp.du, dv: fp.dv, kwp, tilt, facing, fits }
}

/** Face coordinates of a world point on a face's plane. */
export function faceCoords(f: RoofFace, p: V3): [number, number] {
  const d = sub(p, f.origin)
  return [dot(d, f.uDir), dot(d, f.vDir)]
}

/** World point at face coordinates (u, v), lifted off the surface along its normal. */
export function facePoint(f: RoofFace, u: number, v: number, lift = 0): V3 {
  return add(add(add(f.origin, mul(f.uDir, u)), mul(f.vDir, v)), mul(f.normal, lift))
}

/** Horizontal direction a face looks towards (zero for flat faces). */
export function faceOutward(f: RoofFace): Vec2 {
  const l = Math.hypot(f.normal[0], f.normal[2])
  return l < 1e-6 ? { x: 0, y: 0 } : { x: f.normal[0] / l, y: f.normal[2] / l }
}

/* ---------------- roof windows and dormers ---------------- */

const rectFits = (f: RoofFace, u: number, v: number, w: number, h: number, m = 0.05) =>
  ([[u - m, v - m], [u + w + m, v - m], [u + w + m, v + h + m], [u - m, v + h + m]] as [number, number][]).every(([a, b]) => inPoly(f.poly2, a, b))

export function roofWindowFits(w: Pick<RoofWindow, 'u' | 'v' | 'width' | 'height'>, f: RoofFace): boolean {
  return rectFits(f, w.u, w.v, w.width, w.height)
}

export interface DormerGeometry {
  front: V3[]
  cheeks: [V3[], V3[]]
  roof: V3[]
  /** glass in the front wall, slightly proud of it */
  glass: V3[]
  outward: Vec2
  /** m² */
  frontArea: number
  cheekArea: number
  roofArea: number
  /** roof slope the dormer replaces, m² */
  cutArea: number
  /** extra room volume, m³ */
  volume: number
  fits: boolean
}

export function dormerGeometry(d: Dormer, f: RoofFace): DormerGeometry | null {
  if (f.flat || f.tilt < 0.1) return null
  const up: V3 = [0, d.height, 0]
  const run = d.height / Math.sin(f.tilt) // along the slope until the flat roof meets it
  const depth = d.height / Math.tan(f.tilt)
  const a = facePoint(f, d.u, d.v)
  const b = facePoint(f, d.u + d.width, d.v)
  const c = facePoint(f, d.u + d.width, d.v + run)
  const e = facePoint(f, d.u, d.v + run)
  const A = add(a, up)
  const B = add(b, up)
  const outward = faceOutward(f)
  const o: V3 = [outward.x * 0.03, 0, outward.y * 0.03]
  const g = Math.sqrt(Math.max(0.05, Math.min(0.9, d.glazing)))
  const at = (s: number, h: number): V3 => add(add(a, mul(f.uDir, s * d.width)), add([0, h * d.height, 0], o))
  const m = (1 - g) / 2
  return {
    front: [a, b, B, A],
    cheeks: [[a, A, e], [b, c, B]],
    roof: [A, B, c, e],
    glass: [at(m, m), at(1 - m, m), at(1 - m, 1 - m), at(m, 1 - m)],
    outward,
    frontArea: d.width * d.height,
    cheekArea: depth * d.height,
    roofArea: d.width * depth,
    cutArea: d.width * run,
    volume: (depth * d.height * d.width) / 2,
    fits: rectFits(f, d.u, d.v, d.width, run, 0.02),
  }
}
