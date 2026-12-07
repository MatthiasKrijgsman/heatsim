import { useEffect, useMemo } from 'react'
import * as THREE from 'three'
import { Edges } from '@react-three/drei'
import type { ThreeEvent } from '@react-three/fiber'
import { useStore } from '../store/useStore'
import { normRect, roofShapes, type RoofShape } from '../model/roof'
import type { RoofSection } from '../model/types'
import { ACCENT } from '../ui/colors'
import { startDrag } from './drag'
import { useLevelViews, useVisibleRoofs } from './display'

type P3 = [number, number, number]

/**
 * Builds the roof surfaces (and the gable/shed end walls under them) in a
 * local frame where u runs along the ridge and v across it, then maps that
 * to plan x/y.
 */
function buildRoof(r: RoofShape): { roof: THREE.BufferGeometry; ends: THREE.BufferGeometry | null } {
  const e = r.eaves
  const t = Math.tan(r.pitch)
  const [u0, u1, v0, v1] = r.ridgeAlongX ? [r.x0, r.x1, r.y0, r.y1] : [r.y0, r.y1, r.x0, r.x1]
  const toWorld = (u: number, v: number, h: number): P3 => (r.ridgeAlongX ? [u, r.baseY + h, v] : [v, r.baseY + h, u])
  const roofTris: P3[] = []
  const endTris: P3[] = []
  const quad = (out: P3[], a: P3, b: P3, c: P3, d: P3) => out.push(a, b, c, a, c, d)
  const low = -e * t // eaves continue the slope down past the wall line

  if (r.type === 'flat') {
    const th = 0.22
    const A = toWorld(u0 - e, v0 - e, th), B = toWorld(u1 + e, v0 - e, th), C = toWorld(u1 + e, v1 + e, th), D = toWorld(u0 - e, v1 + e, th)
    const a = toWorld(u0 - e, v0 - e, 0), b = toWorld(u1 + e, v0 - e, 0), c = toWorld(u1 + e, v1 + e, 0), d = toWorld(u0 - e, v1 + e, 0)
    quad(roofTris, A, B, C, D)
    quad(roofTris, a, b, B, A)
    quad(roofTris, b, c, C, B)
    quad(roofTris, c, d, D, C)
    quad(roofTris, d, a, A, D)
  } else if (r.type === 'gable') {
    const vc = (v0 + v1) / 2
    const ridgeH = r.rise
    quad(roofTris, toWorld(u0 - e, v0 - e, low), toWorld(u1 + e, v0 - e, low), toWorld(u1 + e, vc, ridgeH), toWorld(u0 - e, vc, ridgeH))
    quad(roofTris, toWorld(u1 + e, v1 + e, low), toWorld(u0 - e, v1 + e, low), toWorld(u0 - e, vc, ridgeH), toWorld(u1 + e, vc, ridgeH))
    for (const u of [u0, u1]) endTris.push(toWorld(u, v0, 0), toWorld(u, v1, 0), toWorld(u, vc, ridgeH))
  } else if (r.type === 'shed') {
    const high = r.rise + e * t
    quad(roofTris, toWorld(u0 - e, v0 - e, low), toWorld(u1 + e, v0 - e, low), toWorld(u1 + e, v1 + e, high), toWorld(u0 - e, v1 + e, high))
    for (const u of [u0, u1]) endTris.push(toWorld(u, v0, 0), toWorld(u, v1, 0), toWorld(u, v1, r.rise))
    quad(endTris, toWorld(u0, v1, 0), toWorld(u1, v1, 0), toWorld(u1, v1, r.rise), toWorld(u0, v1, r.rise))
  } else {
    // Hip: ridge along the long side, inset by half the short side at both ends.
    const du = u1 - u0
    const dv = v1 - v0
    const longU = du >= dv
    const half = Math.min(du, dv) / 2
    const h = r.rise
    if (longU) {
      const vc = (v0 + v1) / 2
      const ra = toWorld(u0 + half, vc, h), rb = toWorld(u1 - half, vc, h)
      const c00 = toWorld(u0 - e, v0 - e, low), c10 = toWorld(u1 + e, v0 - e, low), c11 = toWorld(u1 + e, v1 + e, low), c01 = toWorld(u0 - e, v1 + e, low)
      quad(roofTris, c00, c10, rb, ra)
      quad(roofTris, c11, c01, ra, rb)
      roofTris.push(c10, c11, rb, c01, c00, ra)
    } else {
      const uc = (u0 + u1) / 2
      const ra = toWorld(uc, v0 + half, h), rb = toWorld(uc, v1 - half, h)
      const c00 = toWorld(u0 - e, v0 - e, low), c10 = toWorld(u1 + e, v0 - e, low), c11 = toWorld(u1 + e, v1 + e, low), c01 = toWorld(u0 - e, v1 + e, low)
      quad(roofTris, c10, c11, rb, ra)
      quad(roofTris, c01, c00, ra, rb)
      roofTris.push(c00, c10, ra, c11, c01, rb)
    }
  }

  const geo = (tris: P3[]) => {
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute(tris.flat(), 3))
    g.computeVertexNormals()
    return g
  }
  return { roof: geo(roofTris), ends: endTris.length ? geo(endTris) : null }
}

/** The roof over the top floor, shown in 3D when the whole house is visible with full walls. */
/** All roof sections that are visible right now. */
export function Roof() {
  const house = useStore((s) => s.house)
  const visible = useVisibleRoofs()
  const shapes = useMemo(() => roofShapes(house), [house])
  return (
    <group>
      {shapes
        .filter((sh) => visible.has(sh.id))
        .map((sh) => (
          <RoofSectionMesh key={sh.id} shape={sh} />
        ))}
    </group>
  )
}

export function RoofSectionMesh({ shape, ghost = false }: { shape: RoofShape; ghost?: boolean }) {
  const geos = useMemo(() => buildRoof(shape), [shape])
  useEffect(
    () => () => {
      geos.roof.dispose()
      geos.ends?.dispose()
    },
    [geos],
  )
  const editRoof = useStore((s) => s.editRoof)
  const tool = useStore((s) => s.tool)
  const plan = useStore((s) => s.view === 'plan')
  const selected = useStore((s) => s.selection?.kind === 'roof' && s.selection.id === shape.id)
  const hovered = useStore((s) => s.hover?.kind === 'roof' && s.hover.id === shape.id)
  const select = useStore((s) => s.select)
  const setHover = useStore((s) => s.setHover)
  const section = useStore((s) => s.house.roofs.find((r) => r.id === shape.id))
  const interactive = editRoof && tool === 'select' && !ghost
  const handlers = interactive
    ? {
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
    : {}
  const color = ghost ? ACCENT : selected ? '#9fbfe9' : hovered ? '#a6afbc' : '#8e97a4'
  // In plan view the roof is see-through so the walls underneath stay readable.
  const opacity = ghost ? 0.4 : plan ? 0.45 : 1
  return (
    <group>
      <mesh geometry={geos.roof} castShadow={!ghost && !plan} receiveShadow {...handlers}>
        <meshStandardMaterial
          color={color}
          roughness={0.85}
          side={THREE.DoubleSide}
          flatShading
          transparent={opacity < 1}
          opacity={opacity}
          depthWrite={opacity >= 1}
        />
        {!ghost && <Edges threshold={15} color={selected ? ACCENT : '#5f6773'} />}
      </mesh>
      {geos.ends && !plan && (
        <mesh geometry={geos.ends} castShadow={!ghost} receiveShadow>
          <meshStandardMaterial color={ghost ? ACCENT : '#fbfbfc'} roughness={0.9} side={THREE.DoubleSide} transparent={ghost} opacity={ghost ? 0.3 : 1} />
          {!ghost && <Edges threshold={15} color="#a3aab5" />}
        </mesh>
      )}
      {selected && section && editRoof && !ghost && <CornerHandles section={section} y={shape.baseY} />}
    </group>
  )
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
