import { useMemo } from 'react'
import { Edges, Line } from '@react-three/drei'
import type { Device, Obstacle, Stairwell, Wall } from '../model/types'
import { groundElevation, nearestWall } from '../model/geometry'
import { useStore } from '../store/useStore'
import { useSimulation, useTimeIndex } from '../store/useSimulation'
import { ACCENT, WARM } from '../ui/colors'
import { useLevelViews } from './display'
import { mix, useInteractive } from './Objects'

const COLD = '#257de0'

/** Turn a wall-mounted device so its back faces the wall it hangs on. */
export function deviceAngle(d: Device, walls: Wall[]): number {
  const hit = nearestWall(d.position, walls, 0.7)
  return hit ? Math.atan2(hit.wall.b.y - hit.wall.a.y, hit.wall.b.x - hit.wall.a.x) : 0
}

/** Heat (or, for a cooling air conditioner, cold) a device gives right now decides its glow. */
export function DeviceMesh({ d, walls, output = 0, displayHeight, ghost = false, interactive = true }: {
  d: Device
  walls: Wall[]
  output?: number
  displayHeight: number
  ghost?: boolean
  interactive?: boolean
}) {
  const { selected, hovered, handlers } = useInteractive('device', d.id, interactive && !ghost)
  const angle = useMemo(() => deviceAngle(d, walls), [d, walls])
  const edge = selected ? ACCENT : hovered ? '#6b7280' : '#8b93a0'
  const mat = (color: string, roughness = 0.6) => (
    <meshStandardMaterial color={ghost ? ACCENT : color} transparent={ghost} opacity={ghost ? 0.45 : 1} roughness={roughness} />
  )
  const on = Math.abs(output) > 5
  const light = (x: number, y: number, z: number, color: string) =>
    !ghost && (
      <mesh position={[x, y, z]}>
        <circleGeometry args={[0.035, 16]} />
        <meshBasicMaterial color={color} />
      </mesh>
    )
  if (d.kind === 'airco') {
    // Hangs high on the wall, or at the cut in the cutaway view so it stays on something.
    const y = Math.min(2.1, displayHeight - 0.18)
    return (
      <group position={[d.position.x, y, d.position.y]} rotation={[0, -angle, 0]}>
        <mesh castShadow {...handlers}>
          <boxGeometry args={[0.9, 0.3, 0.22]} />
          {mat(on ? (output < 0 ? '#d3e5fb' : '#fde0d0') : '#fafbfc')}
          {!ghost && <Edges color={edge} />}
        </mesh>
        {!ghost && (
          <mesh position={[0, -0.151, 0]} rotation={[Math.PI / 2, 0, 0]}>
            <planeGeometry args={[0.78, 0.1]} />
            <meshBasicMaterial color={on ? (output < 0 ? COLD : WARM) : '#9ca3af'} />
          </mesh>
        )}
      </group>
    )
  }
  if (d.kind === 'stove') {
    const pipe = Math.max(0.2, displayHeight - 0.95)
    return (
      <group position={[d.position.x, 0, d.position.y]} rotation={[0, -angle, 0]}>
        <mesh position={[0, 0.5, 0]} castShadow {...handlers}>
          <boxGeometry args={[0.5, 0.95, 0.45]} />
          {mat('#3b3f46')}
          {!ghost && <Edges color={selected ? ACCENT : '#1f2329'} />}
        </mesh>
        <mesh position={[0, 0.95 + pipe / 2, 0]}>
          <cylinderGeometry args={[0.07, 0.07, pipe, 16]} />
          {mat('#4b5058')}
        </mesh>
        {!ghost &&
          [1, -1].map((s) => (
            <mesh key={s} position={[0, 0.6, s * 0.227]} rotation={[0, s > 0 ? 0 : Math.PI, 0]}>
              <planeGeometry args={[0.34, 0.36]} />
              <meshBasicMaterial color={on ? mix('#f2a600', '#f47230', 0.5) : '#6b7280'} />
            </mesh>
          ))}
      </group>
    )
  }
  if (d.kind === 'tank') {
    const boxy = d.source === 'combi'
    const r = boxy ? 0.2 : Math.max(0.22, Math.min(0.4, Math.sqrt(d.litres / 1000 / 1.35 / Math.PI) + 0.05))
    return (
      <group position={[d.position.x, 0, d.position.y]}>
        <mesh position={[0, boxy ? 0.45 : 0.75, 0]} castShadow {...handlers}>
          {boxy ? <boxGeometry args={[0.4, 0.7, 0.32]} /> : <cylinderGeometry args={[r, r, 1.5, 28]} />}
          {mat('#f3f5f8', 0.4)}
          {!ghost && <Edges threshold={30} color={edge} />}
        </mesh>
        {light(0, boxy ? 0.5 : 0.95, (boxy ? 0.16 : r) + 0.004, on ? WARM : '#9ca3af')}
      </group>
    )
  }
  return (
    <group position={[d.position.x, 0, d.position.y]} rotation={[0, -angle, 0]}>
      <mesh position={[0, 0.55, 0]} castShadow>
        <boxGeometry args={[0.09, 1.1, 0.06]} />
        {mat('#8b93a0')}
      </mesh>
      <mesh position={[0, 1.15, 0]} castShadow {...handlers}>
        <boxGeometry args={[0.3, 0.42, 0.18]} />
        {mat('#f7f8fa')}
        {!ghost && <Edges color={edge} />}
      </mesh>
      {light(0, 1.22, 0.092, on ? '#00b894' : '#9ca3af')}
    </group>
  )
}

export function Devices() {
  const devices = useStore((s) => s.house.devices)
  const walls = useStore((s) => s.house.walls)
  const scenario = useStore((s) => s.scenario)
  const views = useLevelViews()
  const sim = useSimulation()
  const t = useTimeIndex()
  const building = useStore((s) => s.screen === 'build')
  const res = scenario === 'on' && !building ? sim.on : null
  return (
    <group>
      {views.map((view) => {
        const own = devices.filter((d) => d.levelId === view.level.id)
        if (!own.length) return null
        const levelWalls = walls.filter((w) => w.levelId === view.level.id && !w.open)
        return (
          <group key={view.level.id} position={[0, view.elevation, 0]}>
            {own.map((d) => (
              <DeviceMesh key={d.id} d={d} walls={levelWalls} output={res?.devices[d.id]?.[t] ?? 0} displayHeight={view.displayHeight} interactive={view.active} />
            ))}
          </group>
        )
      })}
    </group>
  )
}

/* ---------------- stairs and open floors ---------------- */

const STEPS = 13

/** Steps on the lower floor, and an outlined hole in the floor above. */
export function StairMesh({ s, height, displayHeight, upper, ghost = false, interactive = true }: {
  s: Stairwell
  /** floor-to-floor height */
  height: number
  displayHeight: number
  /** drawn on the floor it comes up through */
  upper: boolean
  ghost?: boolean
  interactive?: boolean
}) {
  const { selected, hovered, handlers } = useInteractive('stairwell', s.id, interactive && !ghost)
  const w = s.x1 - s.x0
  const d = s.y1 - s.y0
  const cx = (s.x0 + s.x1) / 2
  const cz = (s.y0 + s.y1) / 2
  const color = ghost || selected ? ACCENT : hovered ? '#374151' : '#8b93a0'
  const outline: [number, number, number][] = [
    [s.x0, 0.05, s.y0],
    [s.x1, 0.05, s.y0],
    [s.x1, 0.05, s.y1],
    [s.x0, 0.05, s.y1],
    [s.x0, 0.05, s.y0],
  ]
  const alongX = w >= d
  return (
    <group>
      <Line points={outline} color={color} lineWidth={selected ? 2.5 : 1.5} dashed={s.kind === 'open'} dashSize={0.15} gapSize={0.1} />
      <mesh position={[cx, 0.035, cz]} rotation={[-Math.PI / 2, 0, 0]} {...handlers}>
        <planeGeometry args={[w, d]} />
        <meshBasicMaterial color={ghost ? ACCENT : upper ? '#4b5563' : '#cbd2db'} transparent opacity={ghost ? 0.3 : upper ? 0.28 : 0.35} depthWrite={false} />
      </mesh>
      {s.kind === 'stairs' &&
        !upper &&
        Array.from({ length: STEPS }, (_, i) => {
          const top = ((i + 1) / STEPS) * height
          if (top > displayHeight + 0.01) return null
          const run = (alongX ? w : d) / STEPS
          const at = -((alongX ? w : d) / 2) + (i + 0.5) * run
          return (
            <mesh key={i} position={[cx + (alongX ? at : 0), top - 0.03, cz + (alongX ? 0 : at)]} castShadow={!ghost}>
              <boxGeometry args={alongX ? [run * 1.1, 0.06, d * 0.94] : [w * 0.94, 0.06, run * 1.1]} />
              <meshStandardMaterial color={ghost ? ACCENT : selected ? '#cfe2fb' : '#d9c3a0'} transparent={ghost} opacity={ghost ? 0.4 : 1} roughness={0.8} />
            </mesh>
          )
        })}
    </group>
  )
}

export function Stairs() {
  const wells = useStore((s) => s.house.stairwells)
  const views = useLevelViews()
  return (
    <group>
      {views.flatMap((v) =>
        wells
          .filter((s) => s.levelId === v.level.id)
          .map((s) => (
            <group key={`${s.id}-low`} position={[0, v.elevation, 0]}>
              <StairMesh s={s} height={v.level.height} displayHeight={v.displayHeight} upper={false} interactive={v.active} />
            </group>
          )),
      )}
      <UpperHoles />
    </group>
  )
}

/** The holes stairs from the floor below make in the active floor. */
function UpperHoles() {
  const wells = useStore((s) => s.house.stairwells)
  const levels = useStore((s) => s.house.levels)
  const active = useLevelViews().find((v) => v.active)
  const below = active && levels[active.index - 1]
  if (!active || !below) return null
  return (
    <group position={[0, active.elevation, 0]}>
      {wells
        .filter((s) => s.levelId === below.id)
        .map((s) => (
          <StairMesh key={s.id} s={s} height={below.height} displayHeight={active.displayHeight} upper />
        ))}
    </group>
  )
}

/* ---------------- trees and neighbouring buildings ---------------- */

export function ObstacleMesh({ o, ghost = false }: { o: Obstacle; ghost?: boolean }) {
  const { selected, hovered, handlers } = useInteractive('obstacle', o.id, !ghost)
  const plan = useStore((s) => s.view === 'plan')
  const opacity = ghost ? 0.4 : plan ? 0.35 : 1
  const mat = (color: string) => <meshStandardMaterial color={ghost ? ACCENT : color} roughness={0.95} transparent={opacity < 1} opacity={opacity} depthWrite={opacity >= 1} flatShading />
  if (o.kind === 'building')
    return (
      <mesh position={[o.position.x, o.height / 2, o.position.y]} castShadow={!ghost} receiveShadow {...handlers}>
        <boxGeometry args={[o.width, o.height, o.depth]} />
        {mat(selected ? '#cfe2fb' : hovered ? '#d3d8df' : '#dfe3e8')}
        {!ghost && <Edges color={selected ? ACCENT : '#a3aab5'} />}
      </mesh>
    )
  const r = o.width / 2
  const crown = Math.min(o.height * 0.75, o.width)
  return (
    <group position={[o.position.x, 0, o.position.y]}>
      <mesh position={[0, (o.height - crown * 0.8) / 2, 0]} castShadow={!ghost}>
        <cylinderGeometry args={[0.12 + r * 0.03, 0.16 + r * 0.04, Math.max(0.3, o.height - crown * 0.8), 10]} />
        {mat('#8a7257')}
      </mesh>
      <mesh position={[0, o.height - crown / 2, 0]} scale={[r, crown / 2, r]} castShadow={!ghost} {...handlers}>
        <icosahedronGeometry args={[1, 2]} />
        {mat(selected ? '#8fb9ee' : hovered ? '#93bd8b' : '#84b07c')}
      </mesh>
    </group>
  )
}

export function Obstacles() {
  const items = useStore((s) => s.house.obstacles)
  const levels = useStore((s) => s.house.levels)
  return (
    <group position={[0, groundElevation(levels), 0]}>
      {items.map((o) => (
        <ObstacleMesh key={o.id} o={o} />
      ))}
    </group>
  )
}
