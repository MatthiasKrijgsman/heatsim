import { useEffect, useMemo, useRef, useState } from 'react'
import * as THREE from 'three'
import { useThree } from '@react-three/fiber'
import { create } from 'zustand'
import type { Opening, OpeningKind, Vec2, Wall } from '../model/types'
import { makeHeatSource, makeOpening, makeRadiator, makeWall } from '../model/defaults'
import {
  clampOpeningOffset,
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
import { RoofSectionMesh, usePvHover } from './Roof'
import { faceCoords, pvLayout, roofGeometry } from '../model/roofGeometry'
import { makeRoofSection, normRect, roofShapes, sectionShape } from '../model/roof'
import type { House } from '../model/types'
import { useActiveLevelView, useLevelBelow } from './display'

/** Cursor info shared with the HUD overlay. */
export interface Measure {
  text: string
  position: [number, number, number]
}
export const useToolState = create<{ cursor: Vec2 | null; chain: number; rectStart: boolean; measure: Measure | null }>(() => ({
  cursor: null,
  chain: 0,
  rectStart: false,
  measure: null,
}))

const CLICK_TOLERANCE = 5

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
  const allWalls = useStore((s) => s.house.walls)
  const openings = useStore((s) => s.house.openings)
  const building = useStore((s) => s.house.building)
  const view = useActiveLevelView()
  const editRoof = useStore((s) => s.editRoof)
  const house = useStore((s) => s.house)
  // While editing roofs, the pointer works on the plane at the top of the floor's walls.
  const planeY = editRoof ? view.elevation + view.level.height : view.elevation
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
    usePvHover.setState({ hover: null })
  }, [tool, levelId])

  useEffect(() => {
    const h = editRoof ? planeY + 0.6 : view.elevation + view.displayHeight + 0.3
    const c = cursor?.point
    const last = chain[chain.length - 1]
    let measure: Measure | null = null
    if (c && tool === 'wall' && last && dist(last, c) > 0.01) {
      measure = { text: `${dist(last, c).toFixed(2)} m`, position: [(last.x + c.x) / 2, h, (last.y + c.y) / 2] }
    } else if (c && (tool === 'room' || tool === 'roof') && rectStart) {
      measure = {
        text: `${Math.abs(c.x - rectStart.x).toFixed(2)} × ${Math.abs(c.y - rectStart.y).toFixed(2)} m`,
        position: [(rectStart.x + c.x) / 2, h, (rectStart.y + c.y) / 2],
      }
    }
    useToolState.setState({ cursor: c ?? ground ?? null, chain: chain.length, rectStart: !!rectStart, measure })
  }, [cursor, ground, chain, rectStart, tool, view.elevation, view.displayHeight, editRoof, planeY])

  // Latest values for the DOM listeners below.
  const live = useRef({ tool, walls, snapWalls, openings, building, chain, rectStart, levelId, elevation: planeY })
  live.current = { tool, walls, snapWalls, openings, building, chain, rectStart, levelId, elevation: planeY }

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

    /** PV arrays slide over their own roof face: intersect the pointer ray with that face's plane. */
    const facePlane = new THREE.Plane()
    const dragPv = (e: PointerEvent, drag: NonNullable<ReturnType<typeof useDrag.getState>['drag']>) => {
      const st = useStore.getState()
      const h0 = st.gestureStart ?? st.house
      const a0 = h0.pvArrays.find((a) => a.id === drag.target.id)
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
        // Remember where on the array it was grabbed (face coordinates).
        useDrag.setState({ drag: { ...drag, origin: { x: u - a0.u, y: v - a0.v } } })
        return
      }
      const nu = u - drag.origin.x
      const nv = v - drag.origin.y
      // Store the clamped position so the array can't be parked off the face.
      const l = pvLayout({ ...a0, u: nu, v: nv }, f)
      st.updateGesture((h) => ({ ...h, pvArrays: h.pvArrays.map((a) => (a.id === a0.id ? { ...a, u: l.u, v: l.v } : a)) }))
    }

    const onMove = (e: PointerEvent) => {
      shift.current = e.shiftKey
      const pending = useDrag.getState().drag
      if (pending?.target.kind === 'pv') return dragPv(e, pending)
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
      if (tool === 'wall') setCursor(snap(p, chain[chain.length - 1]))
      else if (tool === 'room' || tool === 'roof') setCursor(snap(p))
      else if (tool === 'heatSource') setCursor({ point: snapToGrid(p, useStore.getState().gridSize), kind: 'grid' })
      else setCursor(null)
    }

    const applyDrag = (p: Vec2) => {
      const drag = useDrag.getState().drag!
      if (!drag.origin) return
      const st = useStore.getState()
      const h0 = st.gestureStart ?? st.house
      const t = drag.target
      const { walls, levelId } = live.current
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
      if (p) click(p)
    }

    const click = (raw: Vec2) => {
      const { tool, chain, rectStart, building, walls, openings, levelId } = live.current
      const st = useStore.getState()
      if (tool === 'wall') {
        const p = snap(raw, chain[chain.length - 1]).point
        if (!chain.length) return setChain([p])
        const last = chain[chain.length - 1]
        if (dist(last, p) < 0.05) return
        st.addWalls([makeWall(levelId, last, p, building)])
        if (chain.length > 1 && eq(p, chain[0], 1e-6)) return setChain([])
        setChain([...chain, p])
      } else if (tool === 'room') {
        const p = snap(raw).point
        if (!rectStart) return setRectStart(p)
        const w = Math.abs(p.x - rectStart.x)
        const h = Math.abs(p.y - rectStart.y)
        if (w < 0.5 || h < 0.5) return
        const c = [rectStart, { x: p.x, y: rectStart.y }, p, { x: rectStart.x, y: p.y }]
        st.addWalls(c.map((a, i) => makeWall(levelId, a, c[(i + 1) % 4], building)))
        setRectStart(null)
      } else if (tool === 'roof') {
        const p = snap(raw).point
        if (!rectStart) return setRectStart(p)
        if (Math.abs(p.x - rectStart.x) < 0.5 || Math.abs(p.y - rectStart.y) < 0.5) return
        st.addRoof(makeRoofSection(levelId, rectStart, p, building.roof))
        setRectStart(null)
      } else if (tool === 'window' || tool === 'door') {
        const hitW = nearestWall(raw, walls, 1.0)
        if (!hitW) return
        const proto = makeOpening(tool, hitW.wall.id, 0)
        const place = openingPlacement(hitW, proto.width, openings)
        if (!place.valid) return
        st.addOpening({ ...proto, offset: place.offset })
      } else if (tool === 'radiator') {
        const hitW = nearestWall(raw, walls, 1.0)
        if (!hitW) return
        const r = makeRadiator(levelId, { x: 0, y: 0 }, 0)
        st.addRadiator({ ...r, ...radiatorPlacement(hitW, r.width) })
      } else if (tool === 'heatSource') {
        st.placeHeatSource(levelId, st.snap ? snapToGrid(raw, st.gridSize) : raw)
        st.setTool('select')
      }
    }

    const finish = () => {
      setChain([])
      setRectStart(null)
    }

    const onKey = (e: KeyboardEvent) => {
      shift.current = e.shiftKey
      if ((e.target as HTMLElement)?.closest?.('input, textarea, select')) return
      if (e.key === 'Escape' || e.key === 'Enter') {
        const { chain, rectStart } = live.current
        if (chain.length || rectStart) finish()
        else if (e.key === 'Escape') {
          const st = useStore.getState()
          if (st.tool !== 'select') st.setTool('select')
          else if (st.selection) st.select(null)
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
    window.addEventListener('keydown', onKey)
    window.addEventListener('keyup', onKeyUp)
    return () => {
      el.removeEventListener('pointerdown', onDown)
      el.removeEventListener('pointerleave', onLeave)
      el.removeEventListener('contextmenu', onContext)
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('keyup', onKeyUp)
    }
  }, [gl, camera, raycaster])

  const h = view.displayHeight
  const t = building.newWallThickness
  const last = chain[chain.length - 1]

  return (
    <group position={[0, planeY, 0]}>
      {(tool === 'wall' || tool === 'room' || tool === 'roof') && cursor && <CursorMarker p={cursor.point} kind={cursor.kind} />}
      {tool === 'roof' && rectStart && cursor && <RoofGhost house={house} levelId={levelId} a={rectStart} b={cursor.point} planeY={planeY} />}
      {tool === 'wall' && last && cursor && <WallGhost a={last} b={cursor.point} height={h} thickness={t} />}
      {tool === 'wall' && chain.length > 1 && <CursorMarker p={chain[0]} kind="start" />}
      {tool === 'room' && rectStart && cursor && <RectGhost a={rectStart} b={cursor.point} height={h} thickness={t} />}
      {(tool === 'window' || tool === 'door') && ground && (
        <OpeningGhost kind={tool} p={ground} walls={walls} openings={openings} view={view} />
      )}
      {tool === 'radiator' && ground && <RadiatorGhost p={ground} walls={walls} />}
      {tool === 'heatSource' && cursor && (
        <HeatSourceMesh src={{ ...makeHeatSource(levelId, cursor.point), id: 'ghost' }} ghost />
      )}
    </group>
  )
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

function RadiatorGhost({ p, walls }: { p: Vec2; walls: Wall[] }) {
  const hit = nearestWall(p, walls, 1.0)
  if (!hit) return <CursorMarker p={p} kind="free" />
  const r = makeRadiator('', { x: 0, y: 0 }, 0)
  return <RadiatorMesh r={{ ...r, id: 'ghost', ...radiatorPlacement(hit, r.width) }} ghost />
}

function OpeningGhost({
  kind,
  p,
  walls,
  openings,
  view,
}: {
  kind: OpeningKind
  p: Vec2
  walls: Wall[]
  openings: Opening[]
  view: { active: boolean; displayHeight: number; level: { height: number } }
}) {
  const plan = useStore((s) => s.view === 'plan')
  const hit = nearestWall(p, walls, 1.0)
  if (!hit) return <CursorMarker p={p} kind="free" />
  const proto = makeOpening(kind, hit.wall.id, 0)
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
