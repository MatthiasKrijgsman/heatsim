import { useMemo, useRef } from 'react'
import { Line } from '@react-three/drei'
import { useFrame } from '@react-three/fiber'
import type { Line2 } from 'three-stdlib'
import { useStore } from '../store/useStore'
import { useSimulation, useTimeIndex } from '../store/useSimulation'
import type { GridDims } from '../sim/zones'
import { useLevelViews } from './display'

/**
 * Underfloor heating drawn as real pipe: a serpentine (back-and-forth runs
 * with rounded U-turns) at the room's pipe spacing, kept clear of the walls,
 * following the room's actual shape. Idle pipes are cool grey; while the
 * loop runs they glow warm and the water visibly flows.
 */

type Pt = [number, number] // plan x, y

const WALL_CLEARANCE = 0.15
const ARC_STEPS = 10

interface Run {
  band: number
  y: number
  a: number
  b: number
  used?: boolean
}

/** Serpentine polylines covering room `v` (zone value) on a level's zone grid. */
export function serpentine(grid: GridDims, zone: Int32Array, v: number, spacing: number): Pt[][] {
  const { x0, y0, cell, nx, ny } = grid
  // Room bounding box in cells.
  let i0 = nx, i1 = -1, j0 = ny, j1 = -1
  for (let k = 0; k < zone.length; k++) {
    if (zone[k] !== v) continue
    const i = k % nx
    const j = (k - i) / nx
    if (i < i0) i0 = i
    if (i > i1) i1 = i
    if (j < j0) j0 = j
    if (j > j1) j1 = j
  }
  if (i1 < 0) return []
  const at = (x: number, y: number) => {
    const i = Math.floor((x - x0) / cell)
    const j = Math.floor((y - y0) / cell)
    return i >= 0 && j >= 0 && i < nx && j < ny ? zone[j * nx + i] : -1
  }
  const m = WALL_CLEARANCE
  // A point is usable if it and the points `m` away in each direction are inside the room.
  const ok = (x: number, y: number) => at(x, y) === v && at(x - m, y) === v && at(x + m, y) === v && at(x, y - m) === v && at(x, y + m) === v

  const top = y0 + j0 * cell
  const bottom = y0 + (j1 + 1) * cell
  const height = bottom - top - 2 * m
  if (height < 0.05) return []
  // Centre the bands in the room.
  const bands = Math.max(1, Math.floor(height / spacing) + 1)
  const start = top + m + (height - (bands - 1) * spacing) / 2

  const runs: Run[][] = []
  for (let b = 0; b < bands; b++) {
    const y = start + b * spacing
    const row: Run[] = []
    let runStart: number | null = null
    for (let i = i0; i <= i1 + 1; i++) {
      const x = x0 + (i + 0.5) * cell
      const inside = i <= i1 && ok(x, y)
      if (inside && runStart === null) runStart = x
      if (!inside && runStart !== null) {
        const end = x - cell
        if (end - runStart > 0.2) row.push({ band: b, y, a: runStart, b: end })
        runStart = null
      }
    }
    runs.push(row)
  }

  // Chain runs band by band into continuous loops, turning where consecutive runs overlap.
  const paths: Pt[][] = []
  for (let b = 0; b < runs.length; b++) {
    for (const first of runs[b]) {
      if (first.used) continue
      first.used = true
      const path: Pt[] = []
      let cur = first
      let rightward = true
      let from = cur.a
      for (;;) {
        const nextRow = runs[cur.band + 1] ?? []
        const next = nextRow.find((n) => !n.used && n.b > cur.a + 0.2 && n.a < cur.b - 0.2)
        if (!next) {
          path.push([from, cur.y], [rightward ? cur.b : cur.a, cur.y])
          break
        }
        // Turn inside both runs; the U-bend's outer edge stays within the run, clear of the wall.
        const dir = rightward ? 1 : -1
        const r = (next.y - cur.y) / 2
        const turn = (rightward ? Math.min(cur.b, next.b) : Math.max(cur.a, next.a)) - dir * r
        path.push([from, cur.y], [turn, cur.y])
        const cy = cur.y + r
        for (let s = 1; s < ARC_STEPS; s++) {
          const t = -Math.PI / 2 + (Math.PI * s) / ARC_STEPS
          path.push([turn + dir * Math.cos(t) * r, cy + Math.sin(t) * r])
        }
        next.used = true
        cur = next
        rightward = !rightward
        from = turn
      }
      if (path.length > 1) paths.push(path)
    }
  }
  return paths
}

const IDLE = [0.72, 0.77, 0.83] // cool grey-blue
const HOT = [1.0, 0.42, 0.17] // warm orange

function mixColor(f: number) {
  const c = IDLE.map((v, i) => v + (HOT[i] - v) * f)
  return `rgb(${c.map((v) => Math.round(v * 255)).join(',')})`
}

function PipeLine({ points, heat }: { points: [number, number, number][]; heat: number }) {
  const flow = useRef<Line2>(null)
  useFrame((_, dt) => {
    const m = flow.current?.material
    if (m && heat > 0.02) m.dashOffset -= dt * (0.6 + 1.6 * heat)
  })
  return (
    <group>
      {/* soft heat glow under the pipe */}
      {/* sized in metres so it scales with zoom instead of merging into a blob when zoomed out */}
      {heat > 0.02 && (
        <Line points={points} color="#ff8a4c" lineWidth={0.07} worldUnits transparent opacity={0.15 + 0.3 * heat} depthWrite={false} />
      )}
      <Line points={points} color={mixColor(heat)} lineWidth={2.2} transparent opacity={0.95} depthWrite={false} />
      {/* flowing water */}
      {heat > 0.02 && (
        <Line
          ref={flow}
          points={points}
          color="#fff1e6"
          lineWidth={1.4}
          dashed
          dashSize={0.16}
          gapSize={0.44}
          transparent
          opacity={0.45 + 0.5 * heat}
          depthWrite={false}
        />
      )}
    </group>
  )
}

export function UfhPipes() {
  const sim = useSimulation()
  const views = useLevelViews()
  const scenario = useStore((s) => s.scenario)
  const t = useTimeIndex()
  const building = useStore((s) => s.screen === 'build')
  const grid = sim.zones.grid

  const loops = useMemo(() => {
    if (!grid) return []
    return sim.zones.rooms
      .filter((r) => r.ufh && r.ufh.surface === 'floor')
      .map((r) => {
        const zone = sim.zones.levels[r.levelId]
        const spacing = Math.max(0.08, r.ufh!.pipeSpacing / 1000)
        return { room: r, paths: zone ? serpentine(grid, zone, r.index + 1, spacing) : [] }
      })
  }, [grid, sim.zones])

  const visible = new Map(views.map((v) => [v.level.id, v]))
  return (
    <group>
      {loops.map(({ room, paths }) => {
        const v = visible.get(room.levelId)
        if (!v) return null
        const out = scenario === 'on' && !building ? (sim.on?.ufh[room.index]?.[t] ?? 0) : 0
        const cap = Math.max(1, sim.losses[room.index]?.ufhCapacity ?? 1)
        const heat = Math.min(1, out / cap)
        const y = v.elevation + 0.035
        return (
          <group key={room.key}>
            {paths.map((p, i) => (
              <PipeLine key={i} points={p.map(([x, z]) => [x, y, z] as [number, number, number])} heat={heat} />
            ))}
          </group>
        )
      })}
    </group>
  )
}
