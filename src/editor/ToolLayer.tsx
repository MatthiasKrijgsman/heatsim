import { useEffect, useMemo, useRef, useState } from 'react'
import * as THREE from 'three'
import { useThree } from '@react-three/fiber'
import { create } from 'zustand'
import type { DeviceKind, HeatSourceType, Obstacle, Opening, OpeningKind, Radiator, RadiatorKind, Stairwell, Vec2, Wall } from '../model/types'
import { OPEN_DIVISION_U, RADIATOR_KINDS, makeDevice, makeHeatSource, makeObstacle, makeOpening, makeRadiator, makeStairwell, makeWall } from '../model/defaults'
import { addAddon, type AddonKind } from '../model/addons'
import { transformGroup } from '../model/edit'
import {
  clampOpeningOffset,
  groundElevation,
  dist,
  eq,
  nearestWall,
  pointOnWall,
  radiatorPlacement,
  snapPoint,
  snapToGrid,
  wallLength,
  type SnapResult,
  type WallHit,
} from '../model/geometry'
import { moveJoint, useStore } from '../store/useStore'
import { ACCENT, WARM } from '../ui/colors'
import { DRAG_THRESHOLD, endDrag, useDrag } from './drag'
import { HeatSourceMesh, OpeningMesh, RadiatorMesh } from './Objects'
import { RoofSectionMesh, useRoofHover } from './Roof'
import { DeviceMesh, ObstacleMesh, StairMesh } from './Devices'
import { dormerGeometry, faceCoords, pvLayout, roofGeometry, roofWindowFits } from '../model/roofGeometry'
import { makeRoofSection, normRect, roofShapes, sectionShape } from '../model/roof'
import type { House } from '../model/types'
import { useActiveLevelView, useLevelBelow } from './display'

/** Cursor info shared with the HUD overlay. */
export interface Measure {
  text: string
  position: [number, number, number]
}
export const useToolState = create<{
  cursor: Vec2 | null
  chain: number
  rectStart: boolean
  measure: Measure | null
  /** length being typed while drawing, e.g. "4.2" or "4x3" */
  typed: string
  /** plan tracing: the two points clicked on the image */
  calibration: { a: Vec2; b: Vec2 } | null
}>(() => ({
  typed: '',
  calibration: null,
  cursor: null,
  chain: 0,
  rectStart: false,
  measure: null,
}))

const CLICK_TOLERANCE = 5

/** Tools drawn as a rectangle from corner to corner. */
const RECT_TOOLS = new Set(['room', 'roof', 'stairs', 'addon'])
/** Tools drawn from point to point. */
const LINE_TOOLS = new Set(['wall', 'divider', 'calibrate'])
/** Tools that place one thing where you click. */
const POINT_TOOLS = new Set(['heatSource', 'device', 'obstacle'])

/** Typed sizes: "4.2" (also 4,2) for a length, "4x3" for a rectangle. */
export function parseTyped(t: string): number[] {
  return t.split('x').map((p) => Number(p.replace(',', '.'))).filter((v) => Number.isFinite(v) && v > 0)
}

/** Where the drawing would end with the typed size, keeping the direction of the pointer. */
export function applyTyped(from: Vec2, cursor: Vec2, typed: string, rect: boolean): Vec2 {
  const v = parseTyped(typed)
  if (!v.length) return cursor
  const dx = cursor.x - from.x
  const dy = cursor.y - from.y
  if (rect) {
    const [w, h] = [v[0], v[1] ?? Math.abs(dy)]
    return { x: from.x + (dx < 0 ? -w : w), y: from.y + (dy < 0 ? -h : h) }
  }
  const L = Math.hypot(dx, dy) || 1
  return { x: from.x + ((dx || (dy ? 0 : 1)) / L) * v[0], y: from.y + (dy / L) * v[0] }
}

/** Which floor a stairwell drawn on this floor starts from: up to the next floor, or down from the top one. */
export function stairLevel(levels: { id: string }[], levelId: string): string | null {
  const i = levels.findIndex((l) => l.id === levelId)
  return levels[i + 1] ? levelId : (levels[i - 1]?.id ?? null)
}

/** Air conditioners and car chargers hang on a wall when one is near. */
function devicePoint(kind: DeviceKind, p: Vec2, walls: Wall[]): Vec2 {
  if (kind !== 'airco' && kind !== 'charger') return p
  const hit = nearestWall(p, walls.filter((w) => !w.open), 0.9)
  if (!hit) return p
  const at = radiatorPlacement(hit, 0.9).position
  return at
}

const newRadiator = (levelId: string, variant: string | null): Radiator => {
  const kind = (variant ?? 'panel') as RadiatorKind
  const { width, height, ratedOutput } = RADIATOR_KINDS[kind]
  return { ...makeRadiator(levelId, { x: 0, y: 0 }, 0), kind, width, height, ratedOutput }
}

/** Where an opening of `width` lands on the hovered wall, and whether it collides with another opening. */
export function openingPlacement(hit: WallHit, width: number, openings: Opening[], ignoreId?: string) {
  const wall = hit.wall
  const offset = clampOpeningOffset(wall, width, hit.t * wallLength(wall))
  const fits = wallLength(wall) >= width + wall.thickness
  const clash = openings.some(
    (o) => o.wallId === wall.id && o.id !== ignoreId && Math.abs(o.offset - offset) < (o.width + width) / 2 + 0.05,
  )
  return { wall, offset, valid: fits && !clash }
}

export function ToolLayer() {
  const { gl, camera, raycaster } = useThree()
  const tool = useStore((s) => s.tool)
  const variant = useStore((s) => s.variant)
  const levels = useStore((s) => s.house.levels)
  const typed = useToolState((s) => s.typed)
  const allWalls = useStore((s) => s.house.walls)
  const openings = useStore((s) => s.house.openings)
  const building = useStore((s) => s.house.building)
  const view = useActiveLevelView()
  const editRoof = useStore((s) => s.editRoof)
  const house = useStore((s) => s.house)
  // While editing roofs, the pointer works on the plane at the top of the floor's walls.
  const planeY = editRoof ? view.elevation + view.level.height : tool === 'obstacle' ? groundElevation(levels) : view.elevation
  const below = useLevelBelow()
  const levelId = view.level.id
  const walls = useMemo(() => allWalls.filter((w) => w.levelId === levelId), [allWalls, levelId])
  // Snapping also considers the floor below, so storeys line up.
  const snapWalls = useMemo(
    () => (below ? [...walls, ...allWalls.filter((w) => w.levelId === below.level.id)] : walls),
    [walls, allWalls, below],
  )

  const [cursor, setCursor] = useState<SnapResult | null>(null)
  const [ground, setGround] = useState<Vec2 | null>(null)
  const [chain, setChain] = useState<Vec2[]>([])
  const [rectStart, setRectStart] = useState<Vec2 | null>(null)
  const shift = useRef(false)
  const down = useRef<{ x: number; y: number; button: number } | null>(null)

  // Reset transient tool state when switching tools or levels.
  useEffect(() => {
    setChain([])
    setRectStart(null)
    setCursor(null)
    setGround(null)
    useRoofHover.setState({ hover: null })
    useToolState.setState({ typed: '', calibration: null })
  }, [tool, variant, levelId])

  useEffect(() => {
    const h = editRoof ? planeY + 0.6 : view.elevation + view.displayHeight + 0.3
    const c = cursor?.point
    const last = chain[chain.length - 1]
    let measure: Measure | null = null
    if (c && LINE_TOOLS.has(tool) && last && (typed || dist(last, c) > 0.01)) {
      const e = applyTyped(last, c, typed, false)
      measure = { text: typed ? `${typed} m ↵` : `${dist(last, c).toFixed(2)} m`, position: [(last.x + e.x) / 2, h, (last.y + e.y) / 2] }
    } else if (c && RECT_TOOLS.has(tool) && rectStart) {
      const e = applyTyped(rectStart, c, typed, true)
      measure = {
        text: typed ? `${typed.replace('x', ' × ')} m ↵` : `${Math.abs(c.x - rectStart.x).toFixed(2)} × ${Math.abs(c.y - rectStart.y).toFixed(2)} m`,
        position: [(rectStart.x + e.x) / 2, h, (rectStart.y + e.y) / 2],
      }
    }
    useToolState.setState({ cursor: c ?? ground ?? null, chain: chain.length, rectStart: !!rectStart, measure })
  }, [cursor, ground, chain, rectStart, typed, tool, view.elevation, view.displayHeight, editRoof, planeY])

  // Latest values for the DOM listeners below.
  const live = useRef({ tool, variant, cursor, walls, snapWalls, openings, building, chain, rectStart, levelId, elevation: planeY })
  live.current = { tool, variant, cursor, walls, snapWalls, openings, building, chain, rectStart, levelId, elevation: planeY }

  useEffect(() => {
    const el = gl.domElement
    const ndc = new THREE.Vector2()
    const hit = new THREE.Vector3()
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0)

    const groundAt = (e: PointerEvent | MouseEvent): Vec2 | null => {
      const rect = el.getBoundingClientRect()
      ndc.set(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1)
      raycaster.setFromCamera(ndc, camera)
      plane.constant = -live.current.elevation
      return raycaster.ray.intersectPlane(plane, hit) ? { x: hit.x, y: hit.z } : null
    }

    const snap = (p: Vec2, from?: Vec2, exclude?: (w: Wall) => boolean): SnapResult => {
      const st = useStore.getState()
      const free = shift.current || !st.snap
      const ws = exclude ? live.current.snapWalls.filter((w) => !exclude(w)) : live.current.snapWalls
      return snapPoint(p, ws, st.gridSize, { free, from })
    }

    /** Panels, roof windows and dormers slide over their own roof face: intersect the pointer ray with that face's plane. */
    const facePlane = new THREE.Plane()
    const dragOnRoof = (e: PointerEvent, drag: NonNullable<ReturnType<typeof useDrag.getState>['drag']>) => {
      const st = useStore.getState()
      const h0 = st.gestureStart ?? st.house
      const list = drag.target.kind === 'pv' ? 'pvArrays' : drag.target.kind === 'dormer' ? 'dormers' : 'roofWindows'
      const a0 = (h0[list] as { id: string; roofId: string; face: number; u: number; v: number }[]).find((a) => a.id === drag.target.id)
      const sh = a0 && roofShapes(h0).find((r) => r.id === a0.roofId)
      const f = sh && roofGeometry(sh).faces[a0.face]
      if (!a0 || !f) return
      const rect = el.getBoundingClientRect()
      ndc.set(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1)
      raycaster.setFromCamera(ndc, camera)
      facePlane.setFromNormalAndCoplanarPoint(new THREE.Vector3(...f.normal), new THREE.Vector3(...f.origin))
      if (!raycaster.ray.intersectPlane(facePlane, hit)) return
      const [u, v] = faceCoords(f, [hit.x, hit.y, hit.z])
      if (!drag.origin) {
        if (Math.hypot(e.clientX - drag.screen.x, e.clientY - drag.screen.y) < DRAG_THRESHOLD) return
        // Remember where on the object it was grabbed (face coordinates).
        useDrag.setState({ drag: { ...drag, origin: { x: u - a0.u, y: v - a0.v } } })
        return
      }
      let at = { u: u - drag.origin.x, v: v - drag.origin.y }
      if (list === 'pvArrays') {
        // Store the clamped position so the array can't be parked off the face.
        const array = h0.pvArrays.find((a) => a.id === a0.id)!
        const l = pvLayout({ ...array, ...at }, f)
        at = { u: l.u, v: l.v }
      } else {
        // Roof windows and dormers stop at the edge of the slope.
        const ok = (p: { u: number; v: number }) =>
          list === 'dormers' ? !!dormerGeometry({ ...h0.dormers.find((d) => d.id === a0.id)!, ...p }, f)?.fits : roofWindowFits({ ...h0.roofWindows.find((w) => w.id === a0.id)!, ...p }, f)
        if (!ok(at)) return
      }
      st.updateGesture((h) => ({ ...h, [list]: (h[list] as { id: string }[]).map((a) => (a.id === a0.id ? { ...a, ...at } : a)) }))
    }

    /** Where a click would put a free-standing object. */
    const place = (p: Vec2): Vec2 => {
      const st = useStore.getState()
      const q = st.snap && !shift.current ? snapToGrid(p, st.gridSize) : p
      return st.tool === 'device' ? devicePoint(st.variant as DeviceKind, q, live.current.walls) : q
    }

    const onMove = (e: PointerEvent) => {
      shift.current = e.shiftKey
      const pending = useDrag.getState().drag
      if (pending && (pending.target.kind === 'pv' || pending.target.kind === 'roofWindow' || pending.target.kind === 'dormer')) return dragOnRoof(e, pending)
      const p = groundAt(e)
      if (!p) return
      const drag = useDrag.getState().drag
      if (drag) {
        if (!drag.origin) {
          // A press only becomes a drag after the pointer really moves; until then it's a click.
          if (Math.hypot(e.clientX - drag.screen.x, e.clientY - drag.screen.y) < DRAG_THRESHOLD) return
          useDrag.setState({ drag: { ...drag, origin: p } })
          return
        }
        applyDrag(p)
        return
      }
      const { tool, chain } = live.current
      setGround(p)
      if (tool === 'calibrate') setCursor({ point: p, kind: 'free' })
      else if (LINE_TOOLS.has(tool)) setCursor(snap(p, chain[chain.length - 1]))
      else if (RECT_TOOLS.has(tool)) setCursor(snap(p))
      else if (POINT_TOOLS.has(tool)) setCursor({ point: place(p), kind: 'grid' })
      else setCursor(null)
    }

    const applyDrag = (p: Vec2) => {
      const drag = useDrag.getState().drag!
      if (!drag.origin) return
      const st = useStore.getState()
      const h0 = st.gestureStart ?? st.house
      const t = drag.target
      const { levelId } = live.current
      const walls = live.current.walls.filter((w) => !w.open)
      // Everything moves by the pointer's offset since the drag began, not to the raw floor point.
      const d = { x: p.x - drag.origin.x, y: p.y - drag.origin.y }
      const free = !st.snap || shift.current
      // Prefer the object's current wall while the pointer stays near it, so a wobble can't hop walls.
      const wallHit = (pt: Vec2, current: Wall | undefined, reach: number) =>
        (current && nearestWall(pt, [current], 0.6)) || nearestWall(pt, walls, reach)
      if (t.kind === 'joint') {
        const from = drag.current!
        const target = { x: t.from.x + d.x, y: t.from.y + d.y }
        const s = snap(target, undefined, (w) => w.levelId === levelId && (eq(w.a, from, 1e-4) || eq(w.b, from, 1e-4)))
        if (eq(s.point, from)) return
        st.updateGesture((h) => moveJoint(h, levelId, from, s.point))
        useDrag.setState({ drag: { ...drag, current: s.point } })
      } else if (t.kind === 'wall') {
        const w0 = h0.walls.find((w) => w.id === t.id)
        if (!w0) return
        const dd = free ? d : snapToGrid(d, st.gridSize)
        const a = { x: w0.a.x + dd.x, y: w0.a.y + dd.y }
        const b = { x: w0.b.x + dd.x, y: w0.b.y + dd.y }
        st.updateGesture(() => moveJoint(moveJoint(h0, levelId, w0.a, a), levelId, w0.b, b))
      } else if (t.kind === 'radiator') {
        const r0 = h0.radiators.find((r) => r.id === t.id)
        if (!r0) return
        const pt = { x: r0.position.x + d.x, y: r0.position.y + d.y }
        const current = nearestWall(r0.position, walls, 1)?.wall
        const hitW = wallHit(pt, current, 1.5)
        if (!hitW) return
        const place = radiatorPlacement(hitW, r0.width)
        st.updateGesture((h) => ({ ...h, radiators: h.radiators.map((r) => (r.id === t.id ? { ...r, ...place } : r)) }))
      } else if (t.kind === 'opening') {
        const o0 = h0.openings.find((o) => o.id === t.id)
        const w0 = o0 && walls.find((w) => w.id === o0.wallId)
        if (!o0 || !w0) return
        const start = pointOnWall(w0, o0.offset)
        const hitW = wallHit({ x: start.x + d.x, y: start.y + d.y }, w0, 1.0)
        if (!hitW) return
        const place = openingPlacement(hitW, o0.width, st.house.openings, o0.id)
        if (!place.valid) return
        st.updateGesture((h) => ({
          ...h,
          openings: h.openings.map((o) => (o.id === t.id ? { ...o, wallId: place.wall.id, offset: place.offset } : o)),
        }))
      } else if (t.kind === 'roof') {
        const r0 = h0.roofs.find((r) => r.id === t.id)
        if (!r0) return
        const dd = free ? d : snapToGrid(d, st.gridSize)
        st.updateGesture((h) => ({
          ...h,
          roofs: h.roofs.map((r) => (r.id === t.id ? { ...r, x0: r0.x0 + dd.x, x1: r0.x1 + dd.x, y0: r0.y0 + dd.y, y1: r0.y1 + dd.y } : r)),
        }))
      } else if (t.kind === 'roofCorner') {
        const r0 = h0.roofs.find((r) => r.id === t.id)
        if (!r0) return
        const n = normRect(r0)
        const corners = [
          { x: n.x0, y: n.y0 },
          { x: n.x1, y: n.y0 },
          { x: n.x1, y: n.y1 },
          { x: n.x0, y: n.y1 },
        ]
        const moving = corners[t.corner]
        const fixed = corners[(t.corner + 2) % 4]
        const target = snap({ x: moving.x + d.x, y: moving.y + d.y }).point
        if (Math.abs(target.x - fixed.x) < 0.5 || Math.abs(target.y - fixed.y) < 0.5) return
        st.updateGesture((h) => ({
          ...h,
          roofs: h.roofs.map((r) => (r.id === t.id ? { ...r, x0: fixed.x, y0: fixed.y, x1: target.x, y1: target.y } : r)),
        }))
      } else if (t.kind === 'group') {
        const dd = free ? d : snapToGrid(d, st.gridSize)
        st.updateGesture(() => transformGroup(h0, st.group, { kind: 'move', dx: dd.x, dy: dd.y }))
      } else if (t.kind === 'device') {
        const d0 = h0.devices.find((x) => x.id === t.id)
        if (!d0) return
        const raw = { x: d0.position.x + d.x, y: d0.position.y + d.y }
        const q = devicePoint(d0.kind, free ? raw : snapToGrid(raw, st.gridSize), walls)
        st.updateGesture((h) => ({ ...h, devices: h.devices.map((x) => (x.id === t.id ? { ...x, position: q } : x)) }))
      } else if (t.kind === 'stairwell' || t.kind === 'obstacle') {
        const dd = free ? d : snapToGrid(d, st.gridSize)
        st.updateGesture(() => transformGroup(h0, [{ kind: t.kind, id: t.id }], { kind: 'move', dx: dd.x, dy: dd.y }))
      } else if (t.kind === 'heatSource') {
        const s0 = h0.heatSources.find((s) => s.id === t.id)
        if (!s0) return
        const raw = { x: s0.position.x + d.x, y: s0.position.y + d.y }
        const q = free ? raw : snapToGrid(raw, st.gridSize)
        st.updateGesture((h) => ({ ...h, heatSources: h.heatSources.map((s) => (s.id === t.id ? { ...s, position: q } : s)) }))
      }
    }

    const onDown = (e: PointerEvent) => {
      down.current = { x: e.clientX, y: e.clientY, button: e.button }
    }

    const onUp = (e: PointerEvent) => {
      if (useDrag.getState().drag) {
        endDrag()
        document.body.style.cursor = ''
        return
      }
      const d = down.current
      down.current = null
      if (!d || e.target !== el) return
      if (Math.hypot(e.clientX - d.x, e.clientY - d.y) > CLICK_TOLERANCE) return
      if (d.button === 2) {
        finish()
        return
      }
      if (d.button !== 0) return
      const p = groundAt(e)
      // The browser's click still follows this event. Placing something switches back to the select
      // tool, so wait for that click to pass or it would select the room underneath instead.
      if (p) setTimeout(() => click(p), 0)
    }

    const click = (raw: Vec2) => {
      const { tool, chain, rectStart } = live.current
      const last = chain[chain.length - 1]
      if (LINE_TOOLS.has(tool)) commitPoint(tool === 'calibrate' ? raw : snap(raw, last).point)
      else if (RECT_TOOLS.has(tool)) commitRect(rectStart, snap(raw).point)
      else commitClick(raw)
    }

    /** Next point of a wall, divider or calibration line. */
    const commitPoint = (p: Vec2) => {
      const { tool, chain, building, levelId } = live.current
      const st = useStore.getState()
      if (!chain.length) return setChain([p])
      const last = chain[chain.length - 1]
      if (dist(last, p) < 0.05) return
      if (tool === 'calibrate') {
        useToolState.setState({ calibration: { a: last, b: p } })
        return setChain([])
      }
      if (tool === 'divider') {
        st.addWalls([makeWall(levelId, last, p, building, { open: true, thickness: 0.05, uValue: OPEN_DIVISION_U })])
        return setChain([])
      }
      st.addWalls([makeWall(levelId, last, p, building)])
      if (chain.length > 1 && eq(p, chain[0], 1e-6)) return setChain([])
      setChain([...chain, p])
    }

    /** First or second corner of a rectangle. */
    const commitRect = (start: Vec2 | null, p: Vec2) => {
      const { tool, variant, building, levelId } = live.current
      const st = useStore.getState()
      if (!start) return setRectStart(p)
      if (Math.abs(p.x - start.x) < 0.5 || Math.abs(p.y - start.y) < 0.5) return
      if (tool === 'room') {
        const c = [start, { x: p.x, y: start.y }, p, { x: start.x, y: p.y }]
        st.addWalls(c.map((a, i) => makeWall(levelId, a, c[(i + 1) % 4], building)))
      } else if (tool === 'roof') {
        st.addRoof(makeRoofSection(levelId, start, p, building.roof))
      } else if (tool === 'addon') {
        st.commit((h) => addAddon(h, levelId, start, p, variant as AddonKind))
        st.setTool('select')
      } else if (tool === 'stairs') {
        const from = stairLevel(st.house.levels, levelId)
        if (from) st.addStairwell(makeStairwell(from, variant as Stairwell['kind'], start, p))
      }
      setRectStart(null)
    }

    const commitClick = (raw: Vec2) => {
      const { tool, variant, walls, openings, levelId } = live.current
      const st = useStore.getState()
      const solid = walls.filter((w) => !w.open)
      if (tool === 'window' || tool === 'door') {
        const hitW = nearestWall(raw, solid, 1.0)
        if (!hitW) return
        const proto = newOpening(tool, hitW.wall.id, variant)
        const at = openingPlacement(hitW, proto.width, openings)
        if (!at.valid) return
        st.addOpening({ ...proto, offset: at.offset })
      } else if (tool === 'radiator') {
        const hitW = nearestWall(raw, solid, 1.0)
        if (!hitW) return
        const r = newRadiator(levelId, variant)
        st.addRadiator({ ...r, ...radiatorPlacement(hitW, r.width) })
      } else if (tool === 'heatSource') {
        st.placeHeatSource(levelId, place(raw), (variant ?? undefined) as HeatSourceType | undefined)
        st.setTool('select')
      } else if (tool === 'device') {
        st.addDevice(makeDevice(variant as DeviceKind, levelId, place(raw)))
      } else if (tool === 'obstacle') {
        st.addObstacle(makeObstacle(variant as Obstacle['kind'], place(raw)))
      }
    }

    const finish = () => {
      useToolState.setState({ typed: '' })
      setChain([])
      setRectStart(null)
    }

    /** Typing a size while drawing: digits build it up, Enter uses it. True when the key was used. */
    const typeSize = (e: KeyboardEvent): boolean => {
      const { tool, chain, rectStart, cursor } = live.current
      const from = rectStart ?? chain[chain.length - 1]
      if (!from || e.metaKey || e.ctrlKey || e.altKey || tool === 'calibrate') return false
      const { typed } = useToolState.getState()
      const set = (typed: string) => {
        useToolState.setState({ typed })
        return true
      }
      if (/^[0-9.,]$/.test(e.key)) return set((typed + e.key).slice(0, 12))
      if (rectStart && typed && /^[x*]$/i.test(e.key) && !typed.includes('x')) return set(`${typed}x`)
      if (!typed) return false
      if (e.key === 'Backspace') return set(typed.slice(0, -1))
      if (e.key === 'Escape') return set('')
      if (e.key !== 'Enter') return false
      const to = applyTyped(from, cursor?.point ?? { x: from.x + 1, y: from.y + (rectStart ? 1 : 0) }, typed, !!rectStart)
      useToolState.setState({ typed: '' })
      if (!parseTyped(typed).length) return true
      if (rectStart) commitRect(rectStart, to)
      else commitPoint(to)
      return true
    }

    const onKey = (e: KeyboardEvent) => {
      shift.current = e.shiftKey
      if ((e.target as HTMLElement)?.closest?.('input, textarea, select')) return
      if (typeSize(e)) {
        // Digits belong to the drawing, not to the app's shortcuts.
        e.preventDefault()
        e.stopImmediatePropagation()
        return
      }
      if (e.key === 'Escape' || e.key === 'Enter') {
        const { chain, rectStart } = live.current
        if (chain.length || rectStart) finish()
        else if (e.key === 'Escape') {
          const st = useStore.getState()
          if (st.tool !== 'select') st.setTool('select')
          else if (st.selection || st.group.length) st.select(null)
          else if (st.editRoof) st.setEditRoof(false)
        }
      }
    }
    const onKeyUp = (e: KeyboardEvent) => (shift.current = e.shiftKey)
    const onContext = (e: MouseEvent) => e.preventDefault()
    const onLeave = () => {
      setCursor(null)
      setGround(null)
    }

    el.addEventListener('pointerdown', onDown)
    el.addEventListener('pointerleave', onLeave)
    el.addEventListener('contextmenu', onContext)
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('keyup', onKeyUp)
    return () => {
      el.removeEventListener('pointerdown', onDown)
      el.removeEventListener('pointerleave', onLeave)
      el.removeEventListener('contextmenu', onContext)
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('keyup', onKeyUp)
    }
  }, [gl, camera, raycaster])

  const h = view.displayHeight
  const t = building.newWallThickness
  const last = chain[chain.length - 1]
  const solid = useMemo(() => walls.filter((w) => !w.open), [walls])
  const end = cursor && (last ? applyTyped(last, cursor.point, typed, false) : rectStart ? applyTyped(rectStart, cursor.point, typed, true) : cursor.point)
  const calibration = useToolState((s) => s.calibration)
  const line = calibration ?? (tool === 'calibrate' && last && end ? { a: last, b: end } : null)
  const thin = tool === 'divider'

  return (
    <group position={[0, planeY, 0]}>
      {(LINE_TOOLS.has(tool) || RECT_TOOLS.has(tool)) && cursor && end && <CursorMarker p={end} kind={cursor.kind} />}
      {tool === 'roof' && rectStart && end && <RoofGhost house={house} levelId={levelId} a={rectStart} b={end} planeY={planeY} />}
      {(tool === 'wall' || thin) && last && end && <WallGhost a={last} b={end} height={thin ? 0.05 : h} thickness={thin ? 0.08 : t} />}
      {tool === 'wall' && chain.length > 1 && <CursorMarker p={chain[0]} kind="start" />}
      {tool === 'calibrate' && line && <WallGhost a={line.a} b={line.b} height={0.05} thickness={0.04} />}
      {(tool === 'room' || tool === 'addon') && rectStart && end && <RectGhost a={rectStart} b={end} height={h} thickness={tool === 'room' ? t : 0.12} />}
      {tool === 'stairs' && rectStart && end && (
        <StairMesh s={{ ...makeStairwell(levelId, (variant ?? 'stairs') as Stairwell['kind'], rectStart, end), id: 'ghost' }} height={view.level.height} displayHeight={h} upper={false} ghost />
      )}
      {(tool === 'window' || tool === 'door') && ground && <OpeningGhost kind={tool} variant={variant} p={ground} walls={solid} openings={openings} view={view} />}
      {tool === 'radiator' && ground && <RadiatorGhost variant={variant} p={ground} walls={solid} />}
      {tool === 'heatSource' && cursor && (
        <HeatSourceMesh src={{ ...makeHeatSource(levelId, cursor.point, (variant ?? 'heatpump') as HeatSourceType), id: 'ghost' }} ghost />
      )}
      {tool === 'device' && cursor && variant && (
        <DeviceMesh d={{ ...makeDevice(variant as DeviceKind, levelId, cursor.point), id: 'ghost' }} walls={solid} displayHeight={h} ghost />
      )}
      {tool === 'obstacle' && cursor && variant && <ObstacleMesh o={{ ...makeObstacle(variant as Obstacle['kind'], cursor.point), id: 'ghost' }} ghost />}
    </group>
  )
}

/** Doors come plain or as a wide glass door. */
function newOpening(kind: OpeningKind, wallId: string, variant: string | null): Opening {
  return makeOpening(kind, wallId, 0, kind === 'door' && variant === 'glass' ? { width: 1.8, uValue: 1.5, gValue: 0.5 } : {})
}

function CursorMarker({ p, kind }: { p: Vec2; kind: SnapResult['kind'] | 'start' | 'invalid' }) {
  const color = kind === 'endpoint' || kind === 'start' ? ACCENT : kind === 'wall' ? WARM : kind === 'invalid' ? '#dc3c3d' : '#4b5563'
  return (
    <mesh position={[p.x, 0.03, p.y]} rotation={[-Math.PI / 2, 0, 0]} renderOrder={10}>
      <ringGeometry args={kind === 'start' ? [0.14, 0.22, 32] : [0.08, 0.14, 32]} />
      <meshBasicMaterial color={color} depthTest={false} transparent />
    </mesh>
  )
}

function WallGhost({ a, b, height, thickness }: { a: Vec2; b: Vec2; height: number; thickness: number }) {
  const L = dist(a, b)
  if (L < 0.01) return null
  const angle = Math.atan2(b.y - a.y, b.x - a.x)
  return (
    <mesh position={[(a.x + b.x) / 2, height / 2, (a.y + b.y) / 2]} rotation={[0, -angle, 0]} renderOrder={5}>
      <boxGeometry args={[L + thickness, height, thickness]} />
      <meshBasicMaterial color={ACCENT} transparent opacity={0.28} depthWrite={false} />
    </mesh>
  )
}

function RectGhost({ a, b, height, thickness }: { a: Vec2; b: Vec2; height: number; thickness: number }) {
  const c = [a, { x: b.x, y: a.y }, b, { x: a.x, y: b.y }]
  return (
    <group>
      {c.map((p, i) => (
        <WallGhost key={i} a={p} b={c[(i + 1) % 4]} height={height} thickness={thickness} />
      ))}
    </group>
  )
}

function RadiatorGhost({ p, walls, variant }: { p: Vec2; walls: Wall[]; variant: string | null }) {
  const hit = nearestWall(p, walls, 1.0)
  if (!hit) return <CursorMarker p={p} kind="free" />
  const r = newRadiator('', variant)
  return <RadiatorMesh r={{ ...r, id: 'ghost', ...radiatorPlacement(hit, r.width) }} ghost />
}

function OpeningGhost({
  kind,
  variant,
  p,
  walls,
  openings,
  view,
}: {
  kind: OpeningKind
  variant: string | null
  p: Vec2
  walls: Wall[]
  openings: Opening[]
  view: { active: boolean; displayHeight: number; level: { height: number } }
}) {
  const plan = useStore((s) => s.view === 'plan')
  const hit = nearestWall(p, walls, 1.0)
  if (!hit) return <CursorMarker p={p} kind="free" />
  const proto = newOpening(kind, hit.wall.id, variant)
  const place = openingPlacement(hit, proto.width, openings)
  return (
    <OpeningMesh
      opening={{ ...proto, id: 'ghost', offset: place.offset }}
      wall={hit.wall}
      view={{ ...view, active: false }}
      plan={plan}
      ghost
      invalid={!place.valid}
    />
  )
}

/** Live preview of the roof section being drawn. */
function RoofGhost({ house, levelId, a, b, planeY }: { house: House; levelId: string; a: Vec2; b: Vec2; planeY: number }) {
  const shape = useMemo(() => {
    if (Math.abs(a.x - b.x) < 0.5 || Math.abs(a.y - b.y) < 0.5) return null
    return sectionShape(house, makeRoofSection(levelId, a, b, house.building.roof))
  }, [house, levelId, a, b])
  if (!shape) return <RectGhost a={a} b={b} height={0.05} thickness={0.05} />
  // Roof geometry is in world coordinates; undo this layer's offset.
  return (
    <group position={[0, -planeY, 0]}>
      <RoofSectionMesh shape={shape} ghost />
    </group>
  )
}
