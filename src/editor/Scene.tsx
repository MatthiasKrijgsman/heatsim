import { useMemo } from 'react'
import * as THREE from 'three'
import { Canvas, useThree } from '@react-three/fiber'
import { Grid, OrbitControls, OrthographicCamera, PerspectiveCamera } from '@react-three/drei'
import { useLibrary } from '../store/useLibrary'
import { useStore } from '../store/useStore'
import { Floors } from './Floors'
import { Devices, Obstacles, Stairs } from './Devices'
import { HeatSources, Radiators, Walls } from './Objects'
import { Underlay } from './Underlay'
import { OverlayProjector } from './overlay'
import { SunLight } from './Sun'
import { UfhPipes } from './UfhPipes'
import { NeighbourSlabs, Roof } from './Roof'
import { ToolLayer } from './ToolLayer'
import { useDrag } from './drag'
import { useActiveLevelView, useLevelBelow } from './display'
import { groundElevation } from '../model/geometry'

function useHouseFrame() {
  const walls = useStore((s) => s.house.walls)
  const view = useStore((s) => s.view)
  // Only recompute framing when the view changes, not on every edit.
  return useMemo(() => {
    if (!walls.length) return { cx: 0, cz: 0, size: 12 }
    let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity
    for (const w of walls) {
      minX = Math.min(minX, w.a.x, w.b.x)
      maxX = Math.max(maxX, w.a.x, w.b.x)
      minZ = Math.min(minZ, w.a.y, w.b.y)
      maxZ = Math.max(maxZ, w.a.y, w.b.y)
    }
    return { cx: (minX + maxX) / 2, cz: (minZ + maxZ) / 2, size: Math.max(8, maxX - minX, maxZ - minZ) }
  }, [view])
}

function Cameras() {
  const view = useStore((s) => s.view)
  const tool = useStore((s) => s.tool)
  const hover = useStore((s) => s.hover)
  const selection = useStore((s) => s.selection)
  const group = useStore((s) => s.group)
  const dragging = useDrag((s) => !!s.drag)
  const { cx, cz, size } = useHouseFrame()
  const viewport = useThree((s) => s.size)
  // Fit once per view switch; later resizes keep the user's zoom.
  const planZoom = useMemo(
    () => Math.max(8, Math.min(120, (Math.min(viewport.width, viewport.height) * 0.8) / (size + 1))),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [cx, cz, size],
  )

  // Hovering something draggable hands the left button to the drag instead of the camera.
  const overDraggable =
    tool === 'select' &&
    !!hover &&
    (hover.kind !== 'wall' || hover.id.startsWith('joint:') || (selection?.kind === 'wall' && selection.id === hover.id) || group.some((g) => g.kind === 'wall' && g.id === hover.id))
  const enabled = !dragging && !overDraggable

  const groundY = useStore((s) => groundElevation(s.house.levels))
  const target = useMemo<[number, number, number]>(() => [cx, groundY, cz], [cx, cz, groundY])
  if (view === 'plan') {
    return (
      <>
        <OrthographicCamera key="plan" makeDefault position={[cx, 60, cz + 0.001]} zoom={planZoom} near={0.1} far={500} />
        <OrbitControls
          key="plan-controls"
          makeDefault
          target={target}
          enabled={enabled}
          enableRotate={false}
          enableDamping={false}
          screenSpacePanning
          // Middle button pans; right button is left free (right-click finishes a wall chain).
          mouseButtons={{ LEFT: THREE.MOUSE.PAN, MIDDLE: THREE.MOUSE.PAN, RIGHT: undefined }}
          minZoom={8}
          maxZoom={300}
        />
      </>
    )
  }
  const d = size * 1.25 + 4
  return (
    <>
      {/* The field of view is vertical: zoom out when Results leaves a narrow strip, so the house still fits. */}
      <PerspectiveCamera key="3d" makeDefault position={[cx + d * 0.55, groundY + d * 0.85, cz + d * 0.85]} fov={38} zoom={Math.min(1, viewport.width / viewport.height / 1.2)} near={0.1} far={500} />
      <OrbitControls
        key="3d-controls"
        makeDefault
        target={target}
        enabled={enabled}
        enableDamping
        dampingFactor={0.12}
        maxPolarAngle={Math.PI / 2 - 0.04}
        minDistance={2}
        maxDistance={120}
        mouseButtons={{ LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.PAN, RIGHT: undefined }}
      />
    </>
  )
}

/** Plan view: faint footprint of the floor below, to trace walls on top of. */
function LevelBelowGhost() {
  const below = useLevelBelow()
  const walls = useStore((s) => s.house.walls)
  const plan = useStore((s) => s.view === 'plan')
  const active = useActiveLevelView()
  if (!plan || !below) return null
  return (
    <group position={[0, active.elevation + 0.03, 0]}>
      {walls
        .filter((w) => w.levelId === below.level.id)
        .map((w) => {
          const L = Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y)
          const angle = Math.atan2(w.b.y - w.a.y, w.b.x - w.a.x)
          return (
            <mesh
              key={w.id}
              position={[(w.a.x + w.b.x) / 2, 0, (w.a.y + w.b.y) / 2]}
              rotation={[-Math.PI / 2, 0, -angle]}
              renderOrder={2}
            >
              <planeGeometry args={[L + w.thickness, w.thickness]} />
              <meshBasicMaterial color="#6b7280" transparent opacity={0.2} depthWrite={false} depthTest={false} />
            </mesh>
          )
        })}
    </group>
  )
}

export function Scene() {
  const houseId = useLibrary((s) => s.currentId)
  const gridSize = useStore((s) => s.gridSize)
  const tool = useStore((s) => s.tool)
  const select = useStore((s) => s.select)
  const view = useStore((s) => s.view)
  const levels = useStore((s) => s.house.levels)
  const active = useStore((s) => s.activeLevelId)
  // The grid is the garden; while working in a basement it lies on the basement floor.
  const inBasement = !!levels.find((l) => l.id === active)?.basement
  const ground = inBasement ? 0 : groundElevation(levels)
  return (
    <Canvas
      shadows
      dpr={[1, 2]}
      gl={{ antialias: true, alpha: true }}
      className={`scene scene--${tool}`}
      onPointerMissed={(e) => {
        if (e.button === 0 && useStore.getState().tool === 'select' && !e.shiftKey) select(null)
      }}
    >
      {/* Another house is framed anew. */}
      <Cameras key={houseId} />
      <SunLight />
      {/* The garden hides the basement under it: this plane only writes depth, so the page background stays. */}
      {ground > 0 && view === '3d' && (
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, ground - 0.006, 0]} renderOrder={-1}>
          <planeGeometry args={[400, 400]} />
          <meshBasicMaterial colorWrite={false} />
        </mesh>
      )}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, ground - 0.002, 0]} receiveShadow visible={view === '3d'}>
        <planeGeometry args={[400, 400]} />
        <shadowMaterial opacity={0.07} />
      </mesh>
      <Grid
        infiniteGrid
        cellSize={gridSize}
        sectionSize={1}
        cellThickness={0.6}
        sectionThickness={1}
        cellColor="#dfe2e7"
        sectionColor="#c5cad2"
        fadeDistance={70}
        fadeStrength={1.5}
        position={[0, ground - 0.001, 0]}
      />
      <Floors />
      <UfhPipes />
      <LevelBelowGhost />
      <Walls />
      <Roof />
      <NeighbourSlabs />
      <Radiators />
      <HeatSources />
      <Devices />
      <Stairs />
      <Obstacles />
      <Underlay />
      <OverlayProjector />
      <ToolLayer />
    </Canvas>
  )
}
