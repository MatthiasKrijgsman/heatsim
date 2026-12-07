import { useMemo } from 'react'
import { Edges, Line } from '@react-three/drei'
import type { ThreeEvent } from '@react-three/fiber'
import type { HeatSource, Radiator, Vec2, Wall } from '../model/types'
import { wallLength } from '../model/geometry'
import { useStore } from '../store/useStore'
import { useSimulation, useTimeIndex } from '../store/useSimulation'
import { ACCENT, WARM } from '../ui/colors'
import { startDrag } from './drag'
import { useDisplayWallHeight } from './display'

const isSel = (s: { kind: string; id: string } | null, kind: string, id: string) => s?.kind === kind && s.id === id

function useInteractive(kind: 'wall' | 'radiator' | 'heatSource', id: string) {
  const tool = useStore((s) => s.tool)
  const selected = useStore((s) => isSel(s.selection, kind, id))
  const hovered = useStore((s) => isSel(s.hover, kind, id))
  const setHover = useStore((s) => s.setHover)
  const select = useStore((s) => s.select)
  const active = tool === 'select'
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
            // Walls only drag once selected, so orbiting over walls still works.
            if (kind !== 'wall' || selected) startDrag({ kind, id }, { x: e.point.x, y: e.point.z })
            select({ kind, id })
          },
        }
      : {},
  }
}

function WallMesh({ wall, height }: { wall: Wall; height: number }) {
  const { selected, hovered, handlers } = useInteractive('wall', wall.id)
  const L = wallLength(wall)
  const angle = Math.atan2(wall.b.y - wall.a.y, wall.b.x - wall.a.x)
  const mid: [number, number, number] = [(wall.a.x + wall.b.x) / 2, height / 2, (wall.a.y + wall.b.y) / 2]
  const color = selected ? '#cfe2fb' : hovered ? '#f1f5fb' : '#fbfbfc'
  const hitDepth = Math.max(wall.thickness, 0.34)
  return (
    <group position={mid} rotation={[0, -angle, 0]}>
      <mesh castShadow receiveShadow>
        <boxGeometry args={[L + wall.thickness, height, wall.thickness]} />
        <meshStandardMaterial color={color} roughness={0.9} metalness={0} />
        <Edges threshold={20} color={selected ? ACCENT : '#a3aab5'} />
      </mesh>
      {/* Invisible, fatter pick target: thin walls are easy to hit, especially in plan view. */}
      <mesh {...handlers}>
        <boxGeometry args={[L + wall.thickness, height + 0.02, hitDepth]} />
        <meshBasicMaterial transparent opacity={0} depthWrite={false} colorWrite={false} />
      </mesh>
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
        startDrag({ kind: 'joint', id: '', from: p }, p)
      }}
    >
      <cylinderGeometry args={[0.16, 0.16, 0.04, 24]} />
      <meshBasicMaterial color={hovered ? ACCENT : '#ffffff'} />
      <Edges color={ACCENT} />
    </mesh>
  )
}

export function Walls() {
  const walls = useStore((s) => s.house.walls)
  const height = useDisplayWallHeight()
  const selection = useStore((s) => s.selection)
  const tool = useStore((s) => s.tool)
  const selectedWall = selection?.kind === 'wall' && tool === 'select' ? walls.find((w) => w.id === selection.id) : undefined
  return (
    <group>
      {walls.map((w) => (
        <WallMesh key={w.id} wall={w} height={height} />
      ))}
      {selectedWall && (
        <>
          <JointHandle p={selectedWall.a} height={height} />
          <JointHandle p={selectedWall.b} height={height} />
        </>
      )}
    </group>
  )
}

export function RadiatorMesh({ r, output = 0, ghost = false }: { r: Radiator; output?: number; ghost?: boolean }) {
  const { selected, hovered, handlers } = useInteractive('radiator', r.id)
  const heat = Math.max(0, Math.min(1, output / r.ratedOutput))
  const color = ghost ? ACCENT : mix('#f4f5f7', '#ff7a3d', heat * 0.85)
  const y = 0.15 + r.height / 2
  const fins = Math.max(2, Math.round(r.width / 0.12))
  const plan = useStore((s) => s.view === 'plan')
  const wallHeight = useStore((s) => s.house.building.wallHeight)
  return (
    <group position={[r.position.x, y, r.position.y]} rotation={[0, -r.angle, 0]}>
      {plan && (
        // Plan symbol drawn above the walls so radiators read clearly from the top.
        <mesh position={[0, wallHeight - y + 0.05, 0]} rotation={[-Math.PI / 2, 0, 0]} renderOrder={6} {...(ghost ? {} : handlers)}>
          <planeGeometry args={[r.width, 0.2]} />
          <meshBasicMaterial color={ghost ? ACCENT : heat > 0.02 ? mix('#f6b38f', '#f47230', heat) : '#c3c9d2'} transparent opacity={ghost ? 0.6 : 1} depthTest={false} />
          {!ghost && <Edges color={selected ? ACCENT : hovered ? '#374151' : '#6b7280'} renderOrder={7} />}
        </mesh>
      )}
      <mesh castShadow {...(ghost ? {} : handlers)}>
        <boxGeometry args={[r.width, r.height, 0.08]} />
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
      {/* fins */}
      {!ghost &&
        Array.from({ length: fins }, (_, i) => (
          <mesh key={i} position={[-r.width / 2 + ((i + 0.5) * r.width) / fins, 0, 0.045]}>
            <boxGeometry args={[0.012, r.height * 0.92, 0.01]} />
            <meshBasicMaterial color={heat > 0.05 ? '#e2642c' : '#c9ced6'} transparent opacity={0.6} />
          </mesh>
        ))}
    </group>
  )
}

export function HeatSourceMesh({ src, active = false, ghost = false }: { src: HeatSource; active?: boolean; ghost?: boolean }) {
  const { selected, hovered, handlers } = useInteractive('heatSource', src.id)
  const isHP = src.type === 'heatpump'
  const size: [number, number, number] = isHP ? [0.6, 1.0, 0.6] : [0.5, 0.85, 0.45]
  const base = ghost ? ACCENT : isHP ? '#eef1f5' : '#f7f7f8'
  return (
    <group position={[src.position.x, 0, src.position.y]}>
      <mesh position={[0, size[1] / 2, 0]} castShadow {...(ghost ? {} : handlers)}>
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
    </group>
  )
}

export function Radiators() {
  const radiators = useStore((s) => s.house.radiators)
  const scenario = useStore((s) => s.scenario)
  const sim = useSimulation()
  const t = useTimeIndex()
  const res = scenario === 'on' ? sim.on : null
  return (
    <group>
      {radiators.map((r) => (
        <RadiatorMesh key={r.id} r={r} output={res?.radiators[r.id]?.[t] ?? 0} />
      ))}
    </group>
  )
}

export function HeatSources() {
  const sources = useStore((s) => s.house.heatSources)
  const radiators = useStore((s) => s.house.radiators)
  const scenario = useStore((s) => s.scenario)
  const sim = useSimulation()
  const t = useTimeIndex()
  const active = scenario === 'on' && (sim.on?.heat[t] ?? 0) > 1
  const src = sources[0]
  const pipes = useMemo(() => {
    if (!src) return []
    return radiators.map((r) => {
      const y = 0.03
      const corner = { x: src.position.x, y: r.position.y }
      return {
        id: r.id,
        points: [
          [src.position.x, y, src.position.y],
          [corner.x, y, corner.y],
          [r.position.x, y, r.position.y],
        ] as [number, number, number][],
      }
    })
  }, [src, radiators])
  return (
    <group>
      {sources.map((s) => (
        <HeatSourceMesh key={s.id} src={s} active={active} />
      ))}
      {pipes.map((p) => (
        <Line key={p.id} points={p.points} color={active ? WARM : '#a8b0bb'} lineWidth={1.5} dashed={!active} dashSize={0.15} gapSize={0.1} />
      ))}
    </group>
  )
}

function mix(a: string, b: string, f: number) {
  const pa = parseInt(a.slice(1), 16)
  const pb = parseInt(b.slice(1), 16)
  const c = [16, 8, 0].map((s) => Math.round(((pa >> s) & 255) * (1 - f) + ((pb >> s) & 255) * f))
  return `rgb(${c[0]}, ${c[1]}, ${c[2]})`
}
