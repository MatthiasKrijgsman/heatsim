import { useEffect, useMemo } from 'react'
import * as THREE from 'three'
import { Edges } from '@react-three/drei'
import type { ThreeEvent } from '@react-three/fiber'
import { create } from 'zustand'
import { useStore } from '../store/useStore'
import { normRect, roofShapes, type RoofShape } from '../model/roof'
import { faceCoords, pvFootprint, pvLayout, roofGeometry, type RoofFace, type V3 } from '../model/roofGeometry'
import type { PvArray, RoofEndKey, RoofSection } from '../model/types'
import { makePvArray } from '../model/defaults'
import { planAzimuth } from '../sim/solar'
import { ACCENT, WALL_STYLES } from '../ui/colors'
import { startDrag } from './drag'
import { useLevelViews, useVisibleRoofs } from './display'

/** Where the PV tool would place an array right now (ghost). */
export const usePvHover = create<{ hover: PvArray | null }>(() => ({ hover: null }))

/** Fan-triangulated convex polygons → one geometry. */
function polysGeometry(polys: V3[][]): THREE.BufferGeometry {
  const pos: number[] = []
  for (const p of polys) for (let i = 1; i < p.length - 1; i++) pos.push(...p[0], ...p[i], ...p[i + 1])
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.computeVertexNormals()
  return g
}

/** All roof sections that are visible right now, with their PV arrays. */
export function Roof() {
  const house = useStore((s) => s.house)
  const visible = useVisibleRoofs()
  const shapes = useMemo(() => roofShapes(house), [house])
  const ghost = usePvHover((s) => s.hover)
  return (
    <group>
      {shapes
        .filter((sh) => visible.has(sh.id))
        .map((sh) => (
          <RoofSectionMesh key={sh.id} shape={sh} />
        ))}
      {ghost && <PvGhost array={ghost} />}
    </group>
  )
}

/** South-most of a flat roof's four edge directions (index for PvArray.flatFacing). */
function bestFlatFacing(f: RoofFace, northAngle: number): number {
  const dirs = [
    { x: -f.vDir[0], y: -f.vDir[2] },
    { x: f.uDir[0], y: f.uDir[2] },
    { x: f.vDir[0], y: f.vDir[2] },
    { x: -f.uDir[0], y: -f.uDir[2] },
  ]
  let best = 0
  let bestScore = -Infinity
  dirs.forEach((d, i) => {
    const score = Math.cos(planAzimuth(d, northAngle) - Math.PI)
    if (score > bestScore) {
      bestScore = score
      best = i
    }
  })
  return best
}

export function RoofSectionMesh({ shape, ghost = false }: { shape: RoofShape; ghost?: boolean }) {
  const geo = useMemo(() => roofGeometry(shape), [shape])
  const faceGeos = useMemo(() => geo.faces.map((f) => polysGeometry([f.poly])), [geo])
  const endGeos = useMemo(() => geo.ends.map((e) => polysGeometry([e.poly])), [geo])
  const trimGeo = useMemo(() => (geo.trim.length ? polysGeometry(geo.trim) : null), [geo])
  useEffect(
    () => () => {
      faceGeos.forEach((g) => g.dispose())
      endGeos.forEach((g) => g.dispose())
      trimGeo?.dispose()
    },
    [faceGeos, endGeos, trimGeo],
  )
  const editRoof = useStore((s) => s.editRoof)
  const tool = useStore((s) => s.tool)
  const plan = useStore((s) => s.view === 'plan')
  const selected = useStore((s) => s.selection?.kind === 'roof' && s.selection.id === shape.id)
  const hovered = useStore((s) => s.hover?.kind === 'roof' && s.hover.id === shape.id)
  const select = useStore((s) => s.select)
  const setHover = useStore((s) => s.setHover)
  const section = useStore((s) => s.house.roofs.find((r) => r.id === shape.id))
  const arrays = useStore((s) => s.house.pvArrays)
  const northAngle = useStore((s) => s.house.simulation.northAngle)
  const addPv = useStore((s) => s.addPv)
  const selecting = editRoof && tool === 'select' && !ghost
  const placing = editRoof && tool === 'pv' && !ghost

  const faceHandlers = (f: RoofFace) => {
    if (selecting)
      return {
        onPointerOver: (e: ThreeEvent<PointerEvent>) => {
          e.stopPropagation()
          setHover({ kind: 'roof', id: shape.id })
          document.body.style.cursor = 'grab'
        },
        onPointerOut: () => {
          setHover(null)
          document.body.style.cursor = ''
        },
        onPointerDown: (e: ThreeEvent<PointerEvent>) => {
          if (e.button !== 0) return
          e.stopPropagation()
          startDrag({ kind: 'roof', id: shape.id }, e.nativeEvent.clientX, e.nativeEvent.clientY)
          select({ kind: 'roof', id: shape.id })
        },
        onClick: (e: ThreeEvent<MouseEvent>) => e.stopPropagation(),
      }
    if (placing) {
      // PV tool: a ghost array follows the pointer over this face; click to place it.
      const proposal = (e: ThreeEvent<PointerEvent | MouseEvent>): PvArray => {
        const [u, v] = faceCoords(f, [e.point.x, e.point.y, e.point.z])
        const base = makePvArray(shape.id, f.index, 0, 0)
        if (f.flat) base.flatFacing = bestFlatFacing(f, northAngle)
        const fp = pvFootprint(base, f.flat)
        return { ...base, u: u - fp.du / 2, v: v - fp.dv / 2 }
      }
      return {
        onPointerMove: (e: ThreeEvent<PointerEvent>) => {
          e.stopPropagation()
          usePvHover.setState({ hover: proposal(e) })
        },
        onPointerOut: () => usePvHover.setState({ hover: null }),
        onClick: (e: ThreeEvent<MouseEvent>) => {
          e.stopPropagation()
          if (e.delta > 5) return
          usePvHover.setState({ hover: null })
          addPv(proposal(e))
        },
      }
    }
    return {}
  }

  const color = ghost ? ACCENT : selected ? '#9fbfe9' : hovered ? '#a6afbc' : '#8e97a4'
  // In plan view the roof is see-through so the walls underneath stay readable.
  const opacity = ghost ? 0.4 : plan ? 0.45 : 1
  const material = (
    <meshStandardMaterial
      color={color}
      roughness={0.85}
      side={THREE.DoubleSide}
      flatShading
      transparent={opacity < 1}
      opacity={opacity}
      depthWrite={opacity >= 1}
    />
  )
  return (
    <group>
      {geo.faces.map((f, i) => (
        <mesh key={i} geometry={faceGeos[i]} castShadow={!ghost && !plan} receiveShadow {...faceHandlers(f)}>
          {material}
          {!ghost && <Edges threshold={15} color={selected ? ACCENT : '#5f6773'} />}
        </mesh>
      ))}
      {trimGeo && (
        <mesh geometry={trimGeo} castShadow={!ghost && !plan} receiveShadow>
          {material}
        </mesh>
      )}
      {!plan &&
        geo.ends.map((end, i) => (
          <RoofEndMesh key={end.key} geometry={endGeos[i]} roofId={shape.id} endKey={end.key} section={section} ghost={ghost} />
        ))}
      {!ghost &&
        arrays
          .filter((a) => a.roofId === shape.id && geo.faces[a.face])
          .map((a) => <PvArrayMesh key={a.id} array={a} face={geo.faces[a.face]} />)}
      {selected && section && editRoof && !ghost && <CornerHandles section={section} y={shape.baseY} />}
    </group>
  )
}

/** A gable triangle or shed wall: coloured by what is behind it, selectable while editing the roof. */
function RoofEndMesh({
  geometry,
  roofId,
  endKey,
  section,
  ghost,
}: {
  geometry: THREE.BufferGeometry
  roofId: string
  endKey: RoofEndKey
  section?: RoofSection
  ghost: boolean
}) {
  const id = `${roofId}:${endKey}`
  const editRoof = useStore((s) => s.editRoof)
  const tool = useStore((s) => s.tool)
  const selected = useStore((s) => s.selection?.kind === 'roofEnd' && s.selection.id === id)
  const hovered = useStore((s) => s.hover?.kind === 'roofEnd' && s.hover.id === id)
  const select = useStore((s) => s.select)
  const setHover = useStore((s) => s.setHover)
  const style = WALL_STYLES[section?.ends?.[endKey]?.exposure ?? 'outside']
  const interactive = editRoof && tool === 'select' && !ghost
  const color = ghost ? ACCENT : selected ? '#cfe2fb' : hovered ? style.inactive : style.fill
  return (
    <mesh
      geometry={geometry}
      castShadow={!ghost}
      receiveShadow
      {...(interactive
        ? {
            onPointerOver: (e: ThreeEvent<PointerEvent>) => {
              e.stopPropagation()
              setHover({ kind: 'roofEnd', id })
              document.body.style.cursor = 'pointer'
            },
            onPointerOut: () => {
              setHover(null)
              document.body.style.cursor = ''
            },
            onPointerDown: (e: ThreeEvent<PointerEvent>) => {
              if (e.button !== 0) return
              e.stopPropagation()
              select({ kind: 'roofEnd', id })
            },
            onClick: (e: ThreeEvent<MouseEvent>) => e.stopPropagation(),
          }
        : {})}
    >
      <meshStandardMaterial color={color} roughness={0.9} side={THREE.DoubleSide} transparent={ghost} opacity={ghost ? 0.3 : 1} />
      {!ghost && <Edges threshold={15} color={selected ? ACCENT : style.edge} />}
    </mesh>
  )
}

/* ---------------- PV ---------------- */

/** Crisp cell texture for a module: dark cells, fine silver grid and busbars. */
function makeCellTexture(cols: number, rows: number) {
  const px = 32
  const canvas = document.createElement('canvas')
  canvas.width = cols * px
  canvas.height = rows * px
  const g = canvas.getContext('2d')!
  g.fillStyle = '#142347'
  g.fillRect(0, 0, canvas.width, canvas.height)
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      const grad = g.createLinearGradient(c * px, r * px, (c + 1) * px, (r + 1) * px)
      grad.addColorStop(0, '#2b4a86')
      grad.addColorStop(1, '#1b3263')
      g.fillStyle = grad
      g.fillRect(c * px + 1.5, r * px + 1.5, px - 3, px - 3)
    }
  g.strokeStyle = 'rgba(200, 212, 230, 0.35)'
  g.lineWidth = 1
  for (let c = 1; c < 3; c++) {
    g.beginPath()
    g.moveTo((canvas.width * c) / 3, 0)
    g.lineTo((canvas.width * c) / 3, canvas.height)
    g.stroke()
  }
  const tex = new THREE.CanvasTexture(canvas)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.anisotropy = 8
  return tex
}

let cellTextures: { portrait: THREE.Texture; landscape: THREE.Texture } | null = null
function cellTexture(portrait: boolean) {
  cellTextures ??= { portrait: makeCellTexture(6, 10), landscape: makeCellTexture(10, 6) }
  return portrait ? cellTextures.portrait : cellTextures.landscape
}

function PvModules({ array, face, ghost = false, selected = false, hovered = false, handlers = {} }: {
  array: PvArray
  face: RoofFace
  ghost?: boolean
  selected?: boolean
  hovered?: boolean
  handlers?: Record<string, unknown>
}) {
  const layout = useMemo(() => pvLayout(array, face), [array, face])
  const quats = useMemo(
    () =>
      layout.modules.map((m) => {
        const mat = new THREE.Matrix4().makeBasis(new THREE.Vector3(...m.basis[0]), new THREE.Vector3(...m.basis[1]), new THREE.Vector3(...m.basis[2]))
        return new THREE.Quaternion().setFromRotationMatrix(mat)
      }),
    [layout],
  )
  const tex = ghost ? null : cellTexture(array.portrait)
  const ghostColor = layout.fits ? ACCENT : '#dc3c3d'
  return (
    <group>
      {layout.modules.map((m, i) => (
        <mesh key={i} position={m.center} quaternion={quats[i]} castShadow={!ghost} {...handlers}>
          <boxGeometry args={[m.w, m.h, 0.035]} />
          {ghost ? (
            <meshBasicMaterial color={ghostColor} transparent opacity={0.45} depthWrite={false} />
          ) : (
            <meshStandardMaterial
              attach="material"
              map={tex}
              color={hovered ? '#d6e4ff' : '#ffffff'}
              roughness={0.25}
              metalness={0.35}
            />
          )}
          <Edges color={ghost ? ghostColor : selected ? ACCENT : '#c9d1dc'} />
        </mesh>
      ))}
    </group>
  )
}

function PvArrayMesh({ array, face }: { array: PvArray; face: RoofFace }) {
  const editRoof = useStore((s) => s.editRoof)
  const tool = useStore((s) => s.tool)
  const selected = useStore((s) => s.selection?.kind === 'pv' && s.selection.id === array.id)
  const hovered = useStore((s) => s.hover?.kind === 'pv' && s.hover.id === array.id)
  const select = useStore((s) => s.select)
  const setHover = useStore((s) => s.setHover)
  const interactive = editRoof && tool === 'select'
  const handlers = interactive
    ? {
        onPointerOver: (e: ThreeEvent<PointerEvent>) => {
          e.stopPropagation()
          setHover({ kind: 'pv', id: array.id })
          document.body.style.cursor = 'grab'
        },
        onPointerOut: () => {
          setHover(null)
          document.body.style.cursor = ''
        },
        onPointerDown: (e: ThreeEvent<PointerEvent>) => {
          if (e.button !== 0) return
          e.stopPropagation()
          startDrag({ kind: 'pv', id: array.id }, e.nativeEvent.clientX, e.nativeEvent.clientY)
          select({ kind: 'pv', id: array.id })
        },
        onClick: (e: ThreeEvent<MouseEvent>) => e.stopPropagation(),
      }
    : {}
  return <PvModules array={array} face={face} selected={selected} hovered={hovered} handlers={handlers} />
}

function PvGhost({ array }: { array: PvArray }) {
  const house = useStore((s) => s.house)
  const face = useMemo(() => {
    const sh = roofShapes(house).find((r) => r.id === array.roofId)
    return sh ? roofGeometry(sh).faces[array.face] : undefined
  }, [house, array.roofId, array.face])
  if (!face) return null
  return <PvModules array={array} face={face} ghost />
}

/** Drag handles on the four corners of a selected roof section (resize, opposite corner fixed). */
function CornerHandles({ section, y }: { section: RoofSection; y: number }) {
  const r = normRect(section)
  const corners: [number, number][] = [
    [r.x0, r.y0],
    [r.x1, r.y0],
    [r.x1, r.y1],
    [r.x0, r.y1],
  ]
  return (
    <group>
      {corners.map(([x, z], i) => (
        <mesh
          key={i}
          position={[x, y + 0.05, z]}
          renderOrder={20}
          onPointerOver={(e) => {
            e.stopPropagation()
            document.body.style.cursor = 'nwse-resize'
          }}
          onPointerOut={() => (document.body.style.cursor = '')}
          onPointerDown={(e) => {
            if (e.button !== 0) return
            e.stopPropagation()
            startDrag({ kind: 'roofCorner', id: section.id, corner: i as 0 | 1 | 2 | 3 }, e.nativeEvent.clientX, e.nativeEvent.clientY)
          }}
          onClick={(e) => e.stopPropagation()}
        >
          <cylinderGeometry args={[0.2, 0.2, 0.05, 24]} />
          <meshBasicMaterial color="#ffffff" depthTest={false} />
          <Edges color={ACCENT} renderOrder={21} />
        </mesh>
      ))}
    </group>
  )
}

/**
 * Apartment context: translucent blocks hinting at the heated dwellings
 * below the lowest floor and above the top floor.
 */
export function NeighbourSlabs() {
  const house = useStore((s) => s.house)
  const view = useStore((s) => s.view)
  const cutaway = useStore((s) => s.cutaway)
  const views = useLevelViews()
  const b = house.building
  const box = useMemo(() => {
    if (!house.walls.length) return null
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
    for (const w of house.walls) {
      x0 = Math.min(x0, w.a.x, w.b.x)
      x1 = Math.max(x1, w.a.x, w.b.x)
      y0 = Math.min(y0, w.a.y, w.b.y)
      y1 = Math.max(y1, w.a.y, w.b.y)
    }
    const total = house.levels.reduce((a, l) => a + l.height, 0)
    return { cx: (x0 + x1) / 2, cz: (y0 + y1) / 2, w: x1 - x0 + 0.4, d: y1 - y0 + 0.4, total }
  }, [house.walls, house.levels])
  if (!box || view !== '3d') return null
  const topVisible = views.some((v) => v.active && v.index === house.levels.length - 1)
  const color = (bd: string) => (bd === 'neighbour' ? '#c9bfe8' : '#c7d3de')
  const slabH = 0.9
  return (
    <group>
      {b.floorBoundary === 'neighbour' || b.floorBoundary === 'unheated' ? (
        <mesh position={[box.cx, -slabH / 2 - 0.01, box.cz]}>
          <boxGeometry args={[box.w, slabH, box.d]} />
          <meshStandardMaterial color={color(b.floorBoundary)} transparent opacity={0.35} depthWrite={false} />
          <Edges color="#9b91c2" />
        </mesh>
      ) : null}
      {topVisible && !cutaway && (b.roofBoundary === 'neighbour' || b.roofBoundary === 'unheated') ? (
        <mesh position={[box.cx, box.total + slabH / 2 + 0.01, box.cz]}>
          <boxGeometry args={[box.w, slabH, box.d]} />
          <meshStandardMaterial color={color(b.roofBoundary)} transparent opacity={0.35} depthWrite={false} />
          <Edges color="#9b91c2" />
        </mesh>
      ) : null}
    </group>
  )
}
