import { useMemo } from 'react'
import { Edges, Line } from '@react-three/drei'
import type { ThreeEvent } from '@react-three/fiber'
import type { HeatSource, HeatSourceType, Level, Opening, Radiator, Vec2, Wall } from '../model/types'
import { isElectricRadiator } from '../model/defaults'
import { basementDepth, levelElevation, openingSpan, wallLength } from '../model/geometry'
import { useStore } from '../store/useStore'
import { useSimulation, useTimeIndex } from '../store/useSimulation'
import { ACCENT, WALL_STYLES, WARM } from '../ui/colors'
import { startDrag } from './drag'
import { useLevelViews, type LevelView } from './display'

type InteractiveKind = 'wall' | 'opening' | 'radiator' | 'heatSource' | 'device' | 'stairwell' | 'obstacle'
const isSel = (s: { kind: string; id: string } | null, kind: string, id: string) => s?.kind === kind && s.id === id

/** Hover, click-to-select, Shift+click-to-add and drag for an object in the scene. */
export function useInteractive(kind: InteractiveKind, id: string, enabled: boolean) {
  const tool = useStore((s) => s.tool)
  const grouped = useStore((s) => s.group.some((g) => isSel(g, kind, id)))
  const selected = useStore((s) => isSel(s.selection, kind, id)) || grouped
  const hovered = useStore((s) => isSel(s.hover, kind, id))
  const setHover = useStore((s) => s.setHover)
  const select = useStore((s) => s.select)
  const toggle = useStore((s) => s.toggleSelect)
  const editRoof = useStore((s) => s.editRoof)
  const building = useStore((s) => s.screen === 'build')
  const active = enabled && building && tool === 'select' && !editRoof
  return {
    selected,
    hovered: active && hovered,
    handlers: active
      ? {
          onPointerOver: (e: ThreeEvent<PointerEvent>) => {
            e.stopPropagation()
            setHover({ kind, id })
            document.body.style.cursor = kind === 'wall' && !selected ? 'pointer' : 'grab'
          },
          onPointerOut: () => {
            setHover(null)
            document.body.style.cursor = ''
          },
          onPointerDown: (e: ThreeEvent<PointerEvent>) => {
            if (e.button !== 0) return
            e.stopPropagation()
            if (e.nativeEvent.shiftKey) return toggle({ kind, id })
            if (grouped) return startDrag({ kind: 'group', id: '' }, e.nativeEvent.clientX, e.nativeEvent.clientY)
            // Walls only drag once selected, so orbiting over walls still works.
            if (kind !== 'wall' || selected) startDrag({ kind, id }, e.nativeEvent.clientX, e.nativeEvent.clientY)
            select({ kind, id })
          },
          // The click must not fall through to the floor (or wall) behind, which would select that instead.
          onClick: (e: ThreeEvent<MouseEvent>) => e.stopPropagation(),
        }
      : {},
  }
}

interface Piece {
  /** centre along the wall, relative to the wall midpoint */
  x: number
  /** centre height above the level floor */
  y: number
  w: number
  h: number
  /** sticks out above the garden */
  above?: boolean
}

/**
 * Split a wall into solid boxes around its openings: full-height pieces
 * between openings, plus a sill below and a lintel above each opening.
 * Lintels are left out in plan view so openings read as gaps from above.
 */
function wallPieces(wall: Wall, openings: Opening[], height: number, fullHeight: number, plan: boolean): Piece[] {
  const L = wallLength(wall)
  const t = wall.thickness
  const spans = openings
    .map((o) => ({ o, ...openingSpan(wall, o) }))
    .sort((a, b) => a.start - b.start)
  const pieces: Piece[] = []
  const push = (u0: number, u1: number, v0: number, v1: number) => {
    v1 = Math.min(v1, height)
    if (u1 - u0 < 1e-3 || v1 - v0 < 1e-3) return
    pieces.push({ x: (u0 + u1) / 2 - L / 2, y: (v0 + v1) / 2, w: u1 - u0, h: v1 - v0 })
  }
  let cursor = -t / 2
  for (const s of spans) {
    const start = Math.max(cursor, s.start)
    push(cursor, start, 0, fullHeight)
    const top = Math.min(fullHeight, s.o.sill + s.o.height)
    push(start, s.end, 0, s.o.sill)
    if (!plan) push(start, s.end, top, fullHeight)
    cursor = Math.max(cursor, s.end)
  }
  push(cursor, L + t / 2, 0, fullHeight)
  return pieces
}

/** Cut the pieces of a basement wall at garden level: soil below, open air above. */
function splitAtGround(pieces: Piece[], line: number): Piece[] {
  return pieces.flatMap((p) => {
    const lo = p.y - p.h / 2
    const hi = p.y + p.h / 2
    if (hi <= line + 1e-3) return [p]
    const top = { ...p, y: (Math.max(lo, line) + hi) / 2, h: hi - Math.max(lo, line), above: true }
    return lo >= line - 1e-3 ? [top] : [{ ...p, y: (lo + line) / 2, h: line - lo }, top]
  })
}

function WallMesh({ wall, openings, view, plan }: { wall: Wall; openings: Opening[]; view: LevelView; plan: boolean }) {
  const { selected, hovered, handlers } = useInteractive('wall', wall.id, view.active)
  const L = wallLength(wall)
  const angle = Math.atan2(wall.b.y - wall.a.y, wall.b.x - wall.a.x)
  const mid: [number, number, number] = [(wall.a.x + wall.b.x) / 2, 0, (wall.a.y + wall.b.y) / 2]
  const style = WALL_STYLES[wall.exposure]
  const colorOf = (exposure: Wall['exposure']) => {
    const st = WALL_STYLES[exposure]
    return selected ? '#cfe2fb' : hovered ? (exposure === 'outside' ? '#f1f5fb' : st.inactive) : view.active ? st.fill : st.inactive
  }
  // Boundary walls are a touch bigger so their colour wins at shared corners (no z-fighting).
  const grow = style.inflate
  const hitDepth = Math.max(wall.thickness, 0.34)
  const pieces = useMemo(
    () => {
      const all = wallPieces(wall, openings, view.displayHeight, view.level.height, plan)
      return wall.exposure === 'ground' && view.level.basement ? splitAtGround(all, basementDepth(view.level)) : all
    },
    [wall, openings, view.displayHeight, view.level, plan],
  )
  if (wall.open)
    return (
      <group position={mid} rotation={[0, -angle, 0]}>
        <Line
          points={[[-L / 2, 0.04, 0], [L / 2, 0.04, 0]]}
          color={selected ? ACCENT : hovered ? '#374151' : '#8b93a0'}
          lineWidth={2}
          dashed
          dashSize={0.18}
          gapSize={0.12}
        />
        {view.active && (
          <mesh position={[0, 0.05, 0]} {...handlers}>
            <boxGeometry args={[L, 0.1, 0.3]} />
            <meshBasicMaterial transparent opacity={0} depthWrite={false} colorWrite={false} />
          </mesh>
        )}
      </group>
    )
  return (
    <group position={mid} rotation={[0, -angle, 0]}>
      {pieces.map((p, i) => (
        <mesh key={i} position={[p.x, p.y + grow / 2, 0]} castShadow receiveShadow>
          <boxGeometry args={[p.w + grow, p.h + grow, wall.thickness + grow]} />
          <meshStandardMaterial color={colorOf(p.above ? 'outside' : wall.exposure)} roughness={0.9} metalness={0} />
          <Edges threshold={20} color={selected ? ACCENT : p.above ? WALL_STYLES.outside.edge : style.edge} />
        </mesh>
      ))}
      {/* Invisible, fatter pick target: thin walls are easy to hit, especially in plan view. */}
      {view.active && (
        <mesh position={[0, view.displayHeight / 2, 0]} {...handlers}>
          <boxGeometry args={[L + wall.thickness, view.displayHeight + 0.02, hitDepth]} />
          <meshBasicMaterial transparent opacity={0} depthWrite={false} colorWrite={false} />
        </mesh>
      )}
    </group>
  )
}

export function OpeningMesh({
  opening,
  wall,
  view,
  plan,
  ghost = false,
  invalid = false,
  outwardSign = 0,
}: {
  opening: Opening
  wall: Wall
  view: { active: boolean; displayHeight: number; level: Pick<Level, 'height' | 'basement' | 'depth'> }
  plan: boolean
  ghost?: boolean
  invalid?: boolean
  /** +1 when outside is on the wall's left (local +z), −1 on its right, 0 if unknown */
  outwardSign?: number
}) {
  const { selected, hovered, handlers } = useInteractive('opening', opening.id, view.active && !ghost)
  const L = wallLength(wall)
  const angle = Math.atan2(wall.b.y - wall.a.y, wall.b.x - wall.a.x)
  const span = openingSpan(wall, opening)
  const w = span.end - span.start
  const x = span.center - L / 2
  const top = Math.min(opening.sill + opening.height, view.level.height)
  const visTop = Math.min(top, view.displayHeight)
  const h = Math.max(0, visTop - opening.sill)
  const isWindow = opening.kind === 'window'
  const glass = isWindow || opening.gValue > 0
  const t = wall.thickness
  // Pick box: when the cutaway slices through the opening, reach above the wall's own pick box so
  // clicks from above land on the opening rather than the wall around it.
  const cut = visTop >= view.displayHeight - 1e-3
  const hitH = Math.max(0.2, (cut ? view.displayHeight + 0.06 : visTop) - opening.sill)
  const accent = invalid ? '#dc3c3d' : ACCENT
  const edge = selected ? ACCENT : hovered ? '#374151' : glass ? '#7d9fc4' : '#9a8f7e'
  const mid: [number, number, number] = [(wall.a.x + wall.b.x) / 2, 0, (wall.a.y + wall.b.y) / 2]
  const planY = view.level.height + 0.06
  return (
    <group position={mid} rotation={[0, -angle, 0]}>
      {h > 0.01 && (
        <mesh position={[x, opening.sill + h / 2, 0]} renderOrder={ghost ? 10 : 0}>
          <boxGeometry args={[w, h, ghost ? wall.thickness + 0.04 : isWindow ? 0.03 : 0.05]} />
          {ghost ? (
            <meshBasicMaterial color={accent} transparent opacity={0.55} depthWrite={false} depthTest={false} />
          ) : glass ? (
            <meshStandardMaterial color="#a9d0f5" transparent opacity={0.45} roughness={0.1} metalness={0.1} depthWrite={false} />
          ) : (
            <meshStandardMaterial color={selected ? '#d6e6fb' : '#e8e0d2'} roughness={0.8} />
          )}
          {!ghost && <Edges color={edge} />}
        </mesh>
      )}
      {plan && (
        // Plan symbol above the walls.
        <group position={[x, planY, 0]} renderOrder={8}>
          <mesh rotation={[-Math.PI / 2, 0, 0]} {...handlers} renderOrder={8}>
            <planeGeometry args={[w, isWindow ? Math.max(0.12, t * 0.6) : 0.06]} />
            <meshBasicMaterial color={ghost ? accent : isWindow ? '#bcdcf7' : '#d9cdb8'} depthTest={false} transparent opacity={ghost ? 0.7 : 1} />
            {!ghost && <Edges color={edge} renderOrder={9} />}
          </mesh>
          {!isWindow && <DoorSwing width={w} thickness={t} color={ghost ? accent : edge} />}
        </group>
      )}
      {/* light well in the garden, in front of glass below garden level */}
      {!ghost && !plan && wall.exposure === 'ground' && view.level.basement && outwardSign !== 0 && opening.sill < basementDepth(view.level) - 0.01 && (
        <mesh position={[x, basementDepth(view.level) + 0.01, outwardSign * (t / 2 + 0.3)]}>
          <boxGeometry args={[w + 0.2, 0.02, 0.6]} />
          <meshStandardMaterial color="#8b93a0" roughness={0.8} />
          <Edges color="#5b6370" />
        </mesh>
      )}
      {/* canopy / overhang above the window */}
      {!ghost && !plan && isWindow && opening.overhang > 0 && outwardSign !== 0 && top + opening.overhangGap < view.displayHeight && (
        <mesh
          position={[x, top + opening.overhangGap + 0.03, outwardSign * (t / 2 + opening.overhang / 2)]}
          castShadow
          receiveShadow
        >
          <boxGeometry args={[w + 0.2, 0.06, opening.overhang]} />
          <meshStandardMaterial color="#d5d9df" roughness={0.7} />
          <Edges color="#8b93a0" />
        </mesh>
      )}
      {/* pick target, slightly fatter than the wall's so openings win over their wall */}
      {!ghost && view.active && (
        <mesh position={[x, opening.sill + hitH / 2, 0]} {...handlers}>
          <boxGeometry args={[w, hitH, Math.max(t, 0.34) + 0.08]} />
          <meshBasicMaterial transparent opacity={0} depthWrite={false} colorWrite={false} />
        </mesh>
      )}
    </group>
  )
}

/** Quarter-circle door swing (plan symbol), hinged at the left end, opening to the wall's left side. */
function DoorSwing({ width, thickness, color }: { width: number; thickness: number; color: string }) {
  const points = useMemo(() => {
    const pts: [number, number, number][] = []
    const hx = -width / 2
    const z0 = -thickness / 2
    for (let i = 0; i <= 16; i++) {
      const a = (i / 16) * (Math.PI / 2)
      pts.push([hx + Math.cos(a) * width, 0, z0 - Math.sin(a) * width])
    }
    return pts
  }, [width, thickness])
  return (
    <group renderOrder={9}>
      <Line points={points} color={color} lineWidth={1} dashed dashSize={0.08} gapSize={0.06} depthTest={false} renderOrder={9} />
      <Line
        points={[
          [-width / 2, 0, -thickness / 2],
          [-width / 2, 0, -thickness / 2 - width],
        ]}
        color={color}
        lineWidth={1.5}
        depthTest={false}
        renderOrder={9}
      />
    </group>
  )
}

function JointHandle({ p, height }: { p: Vec2; height: number }) {
  const hovered = useStore((s) => s.hover?.kind === 'wall' && s.hover.id === `joint:${p.x},${p.y}`)
  const setHover = useStore((s) => s.setHover)
  return (
    <mesh
      position={[p.x, height + 0.02, p.y]}
      onPointerOver={(e) => {
        e.stopPropagation()
        setHover({ kind: 'wall', id: `joint:${p.x},${p.y}` })
        document.body.style.cursor = 'grab'
      }}
      onPointerOut={() => {
        setHover(null)
        document.body.style.cursor = ''
      }}
      onPointerDown={(e) => {
        if (e.button !== 0) return
        e.stopPropagation()
        startDrag({ kind: 'joint', id: '', from: p }, e.nativeEvent.clientX, e.nativeEvent.clientY)
      }}
      onClick={(e) => e.stopPropagation()}
    >
      <cylinderGeometry args={[0.16, 0.16, 0.04, 24]} />
      <meshBasicMaterial color={hovered ? ACCENT : '#ffffff'} />
      <Edges color={ACCENT} />
    </mesh>
  )
}

export function Walls() {
  const walls = useStore((s) => s.house.walls)
  const openings = useStore((s) => s.house.openings)
  const selection = useStore((s) => s.selection)
  const tool = useStore((s) => s.tool)
  const plan = useStore((s) => s.view === 'plan')
  const views = useLevelViews()
  const byWall = useMemo(() => {
    const m = new Map<string, Opening[]>()
    for (const o of openings) m.set(o.wallId, [...(m.get(o.wallId) ?? []), o])
    return m
  }, [openings])
  const none: Opening[] = useMemo(() => [], [])
  // Which side of each opening's wall is outside (for drawing canopies on the right face).
  const sim = useSimulation()
  const outward = useMemo(() => {
    const m = new Map<string, number>()
    const wallById = new Map(walls.map((w) => [w.id, w]))
    for (const r of sim.zones.rooms)
      for (const c of r.exterior) {
        const w = wallById.get(c.wallId)
        if (!c.outward || !w) continue
        const dx = w.b.x - w.a.x
        const dy = w.b.y - w.a.y
        m.set(c.id, -dy * c.outward.x + dx * c.outward.y > 0 ? 1 : -1)
      }
    return m
  }, [sim.zones.rooms, walls])
  return (
    <group>
      {views.map((view) => {
        const levelWalls = walls.filter((w) => w.levelId === view.level.id)
        const selectedWall =
          view.active && selection?.kind === 'wall' && tool === 'select' ? levelWalls.find((w) => w.id === selection.id) : undefined
        return (
          <group key={view.level.id} position={[0, view.elevation, 0]}>
            {levelWalls.map((w) => (
              <WallMesh key={w.id} wall={w} openings={byWall.get(w.id) ?? none} view={view} plan={plan} />
            ))}
            {levelWalls.flatMap((w) =>
              (byWall.get(w.id) ?? []).map((o) => (
                <OpeningMesh key={o.id} opening={o} wall={w} view={view} plan={plan} outwardSign={outward.get(o.id) ?? 0} />
              )),
            )}
            {selectedWall && (
              <>
                <JointHandle p={selectedWall.a} height={view.displayHeight} />
                <JointHandle p={selectedWall.b} height={view.displayHeight} />
              </>
            )}
          </group>
        )
      })}
    </group>
  )
}

export function RadiatorMesh({
  r,
  output = 0,
  ghost = false,
  interactive = true,
  planHeight = 2.7,
}: {
  r: Radiator
  output?: number
  ghost?: boolean
  interactive?: boolean
  planHeight?: number
}) {
  const { selected, hovered, handlers } = useInteractive('radiator', r.id, interactive && !ghost)
  const heat = Math.max(0, Math.min(1, output / r.ratedOutput))
  const color = ghost ? ACCENT : mix('#f4f5f7', '#ff7a3d', heat * 0.85)
  const y = 0.15 + r.height / 2
  const fins = Math.max(2, Math.round(r.width / 0.12))
  const plan = useStore((s) => s.view === 'plan')
  const flat = isElectricRadiator(r)
  return (
    <group position={[r.position.x, y, r.position.y]} rotation={[0, -r.angle, 0]}>
      {plan && (
        // Plan symbol drawn above the walls so radiators read clearly from the top.
        <mesh position={[0, planHeight - y + 0.05, 0]} rotation={[-Math.PI / 2, 0, 0]} renderOrder={6} {...handlers}>
          <planeGeometry args={[r.width, 0.2]} />
          <meshBasicMaterial
            color={ghost ? ACCENT : heat > 0.02 ? mix('#f6b38f', '#f47230', heat) : '#c3c9d2'}
            transparent
            opacity={ghost ? 0.6 : 1}
            depthTest={false}
          />
          {!ghost && <Edges color={selected ? ACCENT : hovered ? '#374151' : '#6b7280'} renderOrder={7} />}
        </mesh>
      )}
      <mesh castShadow {...handlers}>
        <boxGeometry args={[r.width, r.height, flat ? 0.04 : r.kind === 'fan' ? 0.13 : 0.08]} />
        <meshStandardMaterial
          color={color}
          emissive={WARM}
          emissiveIntensity={ghost ? 0 : heat * 0.35}
          transparent={ghost}
          opacity={ghost ? 0.45 : 1}
          roughness={0.5}
        />
        {!ghost && <Edges color={selected ? ACCENT : hovered ? '#6b7280' : '#9aa1ab'} />}
      </mesh>
      {!ghost && r.kind === 'fan' && (
        // Air outlet along the top of a fan radiator.
        <mesh position={[0, r.height / 2 + 0.002, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <planeGeometry args={[r.width * 0.92, 0.07]} />
          <meshBasicMaterial color="#6b7280" />
        </mesh>
      )}
      {!ghost &&
        !flat &&
        Array.from({ length: fins }, (_, i) => (
          <mesh key={i} position={[-r.width / 2 + ((i + 0.5) * r.width) / fins, 0, (r.kind === 'fan' ? 0.065 : 0.04) + 0.005]}>
            <boxGeometry args={[0.012, r.height * 0.92, 0.01]} />
            <meshBasicMaterial color={heat > 0.05 ? '#e2642c' : '#c9ced6'} transparent opacity={0.6} />
          </mesh>
        ))}
    </group>
  )
}

/** Outer size of each kind of heat source, metres (width, height, depth). */
export const SOURCE_SIZE: Record<HeatSourceType, [number, number, number]> = {
  heatpump: [0.6, 1.0, 0.6],
  groundhp: [0.6, 1.75, 0.65],
  hybrid: [0.75, 0.9, 0.45],
  gasboiler: [0.5, 0.85, 0.45],
  district: [0.45, 0.6, 0.25],
  electric: [0.4, 0.7, 0.3],
}

export function HeatSourceMesh({
  src,
  active = false,
  ghost = false,
  interactive = true,
}: {
  src: HeatSource
  active?: boolean
  ghost?: boolean
  interactive?: boolean
}) {
  const { selected, hovered, handlers } = useInteractive('heatSource', src.id, interactive && !ghost)
  const size = SOURCE_SIZE[src.type]
  const hasFan = src.type === 'heatpump' || src.type === 'hybrid'
  const base = ghost ? ACCENT : hasFan ? '#eef1f5' : '#f7f7f8'
  return (
    <group position={[src.position.x, 0, src.position.y]}>
      <mesh position={[0, size[1] / 2, 0]} castShadow {...handlers}>
        <boxGeometry args={size} />
        <meshStandardMaterial color={base} transparent={ghost} opacity={ghost ? 0.45 : 1} roughness={0.6} />
        {!ghost && <Edges color={selected ? ACCENT : hovered ? '#6b7280' : '#8b93a0'} />}
      </mesh>
      {!ghost && (
        <mesh position={[0, size[1] * 0.75, size[2] / 2 + 0.002]}>
          <circleGeometry args={[0.05, 20]} />
          <meshBasicMaterial color={active ? WARM : '#9ca3af'} />
        </mesh>
      )}
      {!ghost && hasFan && (
        <mesh position={[0, size[1] * 0.4, size[2] / 2 + 0.002]}>
          <ringGeometry args={[0.12, 0.17, 28]} />
          <meshBasicMaterial color="#9ca3af" />
        </mesh>
      )}
    </group>
  )
}

export function Radiators() {
  const radiators = useStore((s) => s.house.radiators)
  const scenario = useStore((s) => s.scenario)
  const views = useLevelViews()
  const sim = useSimulation()
  const t = useTimeIndex()
  const building = useStore((s) => s.screen === 'build')
  const res = scenario === 'on' && !building ? sim.on : null
  return (
    <group>
      {views.map((view) => (
        <group key={view.level.id} position={[0, view.elevation, 0]}>
          {radiators
            .filter((r) => r.levelId === view.level.id)
            .map((r) => (
              <RadiatorMesh
                key={r.id}
                r={r}
                output={res?.radiators[r.id]?.[t] ?? 0}
                interactive={view.active}
                planHeight={view.level.height}
              />
            ))}
        </group>
      ))}
    </group>
  )
}

export function HeatSources() {
  const sources = useStore((s) => s.house.heatSources)
  const radiators = useStore((s) => s.house.radiators)
  const levels = useStore((s) => s.house.levels)
  const scenario = useStore((s) => s.scenario)
  const views = useLevelViews()
  const sim = useSimulation()
  const t = useTimeIndex()
  const building = useStore((s) => s.screen === 'build')
  const active = !building && scenario === 'on' && (sim.on?.heat[t] ?? 0) > 1
  const src = sources[0]
  const visible = useMemo(() => new Map(views.map((v) => [v.level.id, v])), [views])

  const pipes = useMemo(() => {
    if (!src) return []
    const ys = levelElevation(levels, src.levelId) + 0.03
    const srcVisible = visible.has(src.levelId)
    return radiators
      .filter((r) => visible.has(r.levelId) && !isElectricRadiator(r))
      .map((r) => {
        const yr = levelElevation(levels, r.levelId) + 0.03
        const pts: [number, number, number][] = []
        // Riser at the heat source, then along the floor to the radiator.
        if (srcVisible) pts.push([src.position.x, ys, src.position.y])
        pts.push([src.position.x, yr, src.position.y])
        pts.push([src.position.x, yr, r.position.y])
        pts.push([r.position.x, yr, r.position.y])
        return { id: r.id, points: pts }
      })
      .filter((p) => p.points.length > 1)
  }, [src, radiators, levels, visible])

  return (
    <group>
      {sources
        .filter((s) => visible.has(s.levelId))
        .map((s) => {
          const v = visible.get(s.levelId)!
          return (
            <group key={s.id} position={[0, v.elevation, 0]}>
              <HeatSourceMesh src={s} active={active} interactive={v.active} />
            </group>
          )
        })}
      {pipes.map((p) => (
        <Line key={p.id} points={p.points} color={active ? WARM : '#a8b0bb'} lineWidth={1.5} dashed={!active} dashSize={0.15} gapSize={0.1} />
      ))}
    </group>
  )
}

export function mix(a: string, b: string, f: number) {
  const pa = parseInt(a.slice(1), 16)
  const pb = parseInt(b.slice(1), 16)
  const c = [16, 8, 0].map((s) => Math.round(((pa >> s) & 255) * (1 - f) + ((pb >> s) & 255) * f))
  return `rgb(${c[0]}, ${c[1]}, ${c[2]})`
}
