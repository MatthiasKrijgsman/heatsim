import { useEffect, useRef, useState } from 'react'
import * as THREE from 'three'
import { useThree } from '@react-three/fiber'
import { create } from 'zustand'
import type { Vec2, Wall } from '../model/types'
import { makeRadiator, makeWall, makeHeatSource } from '../model/defaults'
import { dist, eq, nearestWall, radiatorPlacement, snapPoint, snapToGrid, type SnapResult } from '../model/geometry'
import { moveJoint, useStore } from '../store/useStore'
import { ACCENT, WARM } from '../ui/colors'
import { endDrag, useDrag } from './drag'
import { HeatSourceMesh, RadiatorMesh } from './Objects'
import { useDisplayWallHeight } from './display'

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

const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0)
const CLICK_TOLERANCE = 5

export function ToolLayer() {
  const { gl, camera, raycaster } = useThree()
  const tool = useStore((s) => s.tool)
  const walls = useStore((s) => s.house.walls)
  const building = useStore((s) => s.house.building)
  const displayHeight = useDisplayWallHeight()

  const [cursor, setCursor] = useState<SnapResult | null>(null)
  const [ground, setGround] = useState<Vec2 | null>(null)
  const [chain, setChain] = useState<Vec2[]>([])
  const [rectStart, setRectStart] = useState<Vec2 | null>(null)
  const shift = useRef(false)
  const down = useRef<{ x: number; y: number; button: number } | null>(null)

  // Reset transient tool state when switching tools.
  useEffect(() => {
    setChain([])
    setRectStart(null)
    setCursor(null)
  }, [tool])

  useEffect(() => {
    const h = displayHeight + 0.3
    const c = cursor?.point
    const last = chain[chain.length - 1]
    let measure: Measure | null = null
    if (c && tool === 'wall' && last && dist(last, c) > 0.01) {
      measure = { text: `${dist(last, c).toFixed(2)} m`, position: [(last.x + c.x) / 2, h, (last.y + c.y) / 2] }
    } else if (c && tool === 'room' && rectStart) {
      measure = {
        text: `${Math.abs(c.x - rectStart.x).toFixed(2)} × ${Math.abs(c.y - rectStart.y).toFixed(2)} m`,
        position: [(rectStart.x + c.x) / 2, h, (rectStart.y + c.y) / 2],
      }
    }
    useToolState.setState({ cursor: c ?? null, chain: chain.length, rectStart: !!rectStart, measure })
  }, [cursor, chain, rectStart, tool, displayHeight])

  // Latest values for the DOM listeners below.
  const live = useRef({ tool, walls, building, chain, rectStart, cursor })
  live.current = { tool, walls, building, chain, rectStart, cursor }

  useEffect(() => {
    const el = gl.domElement
    const ndc = new THREE.Vector2()
    const hit = new THREE.Vector3()

    const groundAt = (e: PointerEvent | MouseEvent): Vec2 | null => {
      const rect = el.getBoundingClientRect()
      ndc.set(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1)
      raycaster.setFromCamera(ndc, camera)
      return raycaster.ray.intersectPlane(plane, hit) ? { x: hit.x, y: hit.z } : null
    }

    const snap = (p: Vec2, from?: Vec2, exclude?: (w: Wall) => boolean): SnapResult => {
      const st = useStore.getState()
      const free = shift.current || !st.snap
      const ws = exclude ? live.current.walls.filter((w) => !exclude(w)) : live.current.walls
      return snapPoint(p, ws, st.gridSize, { free, from })
    }

    const onMove = (e: PointerEvent) => {
      shift.current = e.shiftKey
      const p = groundAt(e)
      if (!p) return
      const drag = useDrag.getState().drag
      if (drag) {
        applyDrag(p)
        return
      }
      const { tool, chain } = live.current
      setGround(p)
      if (tool === 'wall') setCursor(snap(p, chain[chain.length - 1]))
      else if (tool === 'room') setCursor(snap(p))
      else if (tool === 'heatSource') setCursor({ point: snapToGrid(p, useStore.getState().gridSize), kind: 'grid' })
      else if (tool === 'radiator') setCursor({ point: p, kind: 'free' })
      else useToolState.setState({ cursor: p })
    }

    const applyDrag = (p: Vec2) => {
      const drag = useDrag.getState().drag!
      const st = useStore.getState()
      const h0 = st.gestureStart ?? st.house
      const t = drag.target
      if (t.kind === 'joint') {
        const from = drag.current!
        const s = snap(p, undefined, (w) => eq(w.a, from, 1e-4) || eq(w.b, from, 1e-4))
        if (eq(s.point, from)) return
        st.updateGesture((h) => moveJoint(h, from, s.point))
        useDrag.setState({ drag: { ...drag, current: s.point } })
      } else if (t.kind === 'wall') {
        const w0 = h0.walls.find((w) => w.id === t.id)
        if (!w0) return
        const raw = { x: p.x - drag.origin.x, y: p.y - drag.origin.y }
        const d = st.snap && !shift.current ? snapToGrid(raw, st.gridSize) : raw
        const a = { x: w0.a.x + d.x, y: w0.a.y + d.y }
        const b = { x: w0.b.x + d.x, y: w0.b.y + d.y }
        st.updateGesture(() => moveJoint(moveJoint(h0, w0.a, a), w0.b, b))
      } else if (t.kind === 'radiator') {
        const r0 = h0.radiators.find((r) => r.id === t.id)
        const hitW = nearestWall(p, st.house.walls, 1.5)
        if (!r0 || !hitW) return
        const place = radiatorPlacement(hitW, r0.width)
        st.updateGesture((h) => ({ ...h, radiators: h.radiators.map((r) => (r.id === t.id ? { ...r, ...place } : r)) }))
      } else if (t.kind === 'heatSource') {
        const q = st.snap && !shift.current ? snapToGrid(p, st.gridSize) : p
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
      const { tool, chain, rectStart, building, walls } = live.current
      const st = useStore.getState()
      if (tool === 'wall') {
        const p = snap(raw, chain[chain.length - 1]).point
        if (!chain.length) return setChain([p])
        const last = chain[chain.length - 1]
        if (dist(last, p) < 0.05) return
        st.addWalls([makeWall(last, p, building)])
        if (chain.length > 1 && eq(p, chain[0], 1e-6)) return setChain([])
        setChain([...chain, p])
      } else if (tool === 'room') {
        const p = snap(raw).point
        if (!rectStart) return setRectStart(p)
        const w = Math.abs(p.x - rectStart.x)
        const h = Math.abs(p.y - rectStart.y)
        if (w < 0.5 || h < 0.5) return
        const c = [rectStart, { x: p.x, y: rectStart.y }, p, { x: rectStart.x, y: p.y }]
        st.addWalls(c.map((a, i) => makeWall(a, c[(i + 1) % 4], building)))
        setRectStart(null)
      } else if (tool === 'radiator') {
        const hitW = nearestWall(raw, walls, 1.0)
        if (!hitW) return
        const r = makeRadiator({ x: 0, y: 0 }, 0)
        st.addRadiator({ ...r, ...radiatorPlacement(hitW, r.width) })
      } else if (tool === 'heatSource') {
        st.placeHeatSource(st.snap ? snapToGrid(raw, st.gridSize) : raw)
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
          else st.select(null)
        }
      }
    }
    const onKeyUp = (e: KeyboardEvent) => (shift.current = e.shiftKey)
    const onContext = (e: MouseEvent) => e.preventDefault()
    const onLeave = () => {
      setCursor(null)
      setGround(null)
      useToolState.setState({ cursor: null })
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

  const h = displayHeight
  const t = building.newWallThickness
  const last = chain[chain.length - 1]

  return (
    <group>
      {(tool === 'wall' || tool === 'room') && cursor && <CursorMarker p={cursor.point} kind={cursor.kind} />}
      {tool === 'wall' && last && cursor && <WallGhost a={last} b={cursor.point} height={h} thickness={t} />}
      {tool === 'wall' && chain.length > 1 && <CursorMarker p={chain[0]} kind="start" />}
      {tool === 'room' && rectStart && cursor && <RectGhost a={rectStart} b={cursor.point} height={h} thickness={t} />}
      {tool === 'radiator' && ground && <RadiatorGhost p={ground} walls={walls} />}
      {tool === 'heatSource' && cursor && <HeatSourceMesh src={{ ...makeHeatSource(cursor.point), id: 'ghost' }} ghost />}
    </group>
  )
}

function CursorMarker({ p, kind }: { p: Vec2; kind: SnapResult['kind'] | 'start' }) {
  const color = kind === 'endpoint' || kind === 'start' ? ACCENT : kind === 'wall' ? WARM : '#4b5563'
  return (
    <mesh position={[p.x, 0.01, p.y]} rotation={[-Math.PI / 2, 0, 0]} renderOrder={10}>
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
    <group>
      <mesh position={[(a.x + b.x) / 2, height / 2, (a.y + b.y) / 2]} rotation={[0, -angle, 0]} renderOrder={5}>
        <boxGeometry args={[L + thickness, height, thickness]} />
        <meshBasicMaterial color={ACCENT} transparent opacity={0.28} depthWrite={false} />
      </mesh>
    </group>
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
  const r = makeRadiator({ x: 0, y: 0 }, 0)
  return <RadiatorMesh r={{ ...r, id: 'ghost', ...radiatorPlacement(hit, r.width) }} ghost />
}
