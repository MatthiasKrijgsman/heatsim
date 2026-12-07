import { useEffect, useMemo } from 'react'
import * as THREE from 'three'
import type { ThreeEvent } from '@react-three/fiber'
import { useStore } from '../store/useStore'
import { useSimulation, useTimeIndex } from '../store/useSimulation'
import type { GridDims } from '../sim/zones'
import { tempRGB } from '../ui/colors'
import { useLevelViews, type LevelView } from './display'

/** Temperature-coloured floors for every visible level. */
export function Floors() {
  const views = useLevelViews()
  const sim = useSimulation()
  const grid = sim.zones.grid
  if (!grid) return null
  return (
    <group>
      {views.map((v) => {
        const zone = sim.zones.levels[v.level.id]
        return zone ? <LevelFloor key={v.level.id} view={v} grid={grid} zone={zone} /> : null
      })}
    </group>
  )
}

/**
 * One textured quad covering the zone grid; each texel is coloured by the
 * temperature of the room it belongs to at the current playback time.
 */
function LevelFloor({ view, grid, zone }: { view: LevelView; grid: GridDims; zone: Int32Array }) {
  const sim = useSimulation()
  const scenario = useStore((s) => s.scenario)
  const tool = useStore((s) => s.tool)
  const selection = useStore((s) => s.selection)
  const select = useStore((s) => s.select)
  const t = useTimeIndex()

  const texture = useMemo(() => {
    const tex = new THREE.DataTexture(new Uint8Array(grid.nx * grid.ny * 4), grid.nx, grid.ny, THREE.RGBAFormat)
    tex.magFilter = THREE.LinearFilter
    tex.minFilter = THREE.LinearFilter
    tex.colorSpace = THREE.SRGBColorSpace
    return tex
  }, [grid])

  const geometry = useMemo(() => {
    const x0 = grid.x0, z0 = grid.y0
    const x1 = x0 + grid.nx * grid.cell, z1 = z0 + grid.ny * grid.cell
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute([x0, 0, z0, x1, 0, z0, x1, 0, z1, x0, 0, z1], 3))
    g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2))
    g.setIndex([0, 2, 1, 0, 3, 2])
    g.computeVertexNormals()
    return g
  }, [grid])

  useEffect(() => () => texture.dispose(), [texture])
  useEffect(() => () => geometry.dispose(), [geometry])

  const result = scenario === 'on' ? sim.on : sim.off
  const selectedRoom = selection?.kind === 'room' ? sim.zones.rooms.find((r) => r.key === selection.id)?.index ?? -1 : -1

  useEffect(() => {
    const data = texture.image.data as Uint8Array
    const rooms = sim.zones.rooms
    const colors = new Map<number, [number, number, number]>()
    const colorOf = (v: number) => {
      let c = colors.get(v)
      if (!c) {
        const i = v - 1
        const r = rooms[i]
        const temp = result ? result.rooms[i][t] : r.setpoint
        c = tempRGB(temp, r.setpoint)
        if (i === selectedRoom) c = [c[0] * 0.85 + 37 * 0.15, c[1] * 0.85 + 125 * 0.15, c[2] * 0.85 + 224 * 0.15]
        colors.set(v, c)
      }
      return c
    }
    // Underfloor heating: pipe stripes, glowing with the loop's current output.
    const glow = new Map<number, { g: number; stripe: number }>()
    for (const r of rooms) {
      if (!r.ufh) continue
      const out = scenario === 'on' ? (sim.on?.ufh[r.index]?.[t] ?? 0) : 0
      const cap = Math.max(1, sim.losses[r.index]?.ufhCapacity ?? 1)
      const stripe = Math.max(2, Math.round(r.ufh.pipeSpacing / 1000 / grid.cell))
      glow.set(r.index + 1, { g: Math.min(1, out / cap), stripe })
    }
    const nx = grid.nx
    for (let k = 0; k < zone.length; k++) {
      const v = zone[k]
      const o = k * 4
      if (v >= 1) {
        const c = colorOf(v)
        const g = glow.get(v)
        if (g !== undefined && (k % nx) % g.stripe === 0) {
          const f = 0.18 + 0.5 * g.g
          data[o] = c[0] * (1 - f) + 244 * f
          data[o + 1] = c[1] * (1 - f) + 114 * f
          data[o + 2] = c[2] * (1 - f) + 48 * f
        } else {
          data[o] = c[0]
          data[o + 1] = c[1]
          data[o + 2] = c[2]
        }
        data[o + 3] = 255
        continue
      }
      data[o + 3] = 0
      // Non-room cells borrow a neighbouring room colour so linear filtering doesn't darken edges.
      const i = k % nx
      const n = i > 0 && zone[k - 1] >= 1 ? zone[k - 1] : i < nx - 1 && zone[k + 1] >= 1 ? zone[k + 1] : zone[k - nx] >= 1 ? zone[k - nx] : zone[k + nx] >= 1 ? zone[k + nx] : 0
      if (n >= 1) {
        const c = colorOf(n)
        data[o] = c[0]
        data[o + 1] = c[1]
        data[o + 2] = c[2]
      }
    }
    texture.needsUpdate = true
  }, [grid, zone, texture, result, t, sim, scenario, selectedRoom])

  const onClick = (e: ThreeEvent<MouseEvent>) => {
    if (!view.active || tool !== 'select' || e.delta > 4 || useStore.getState().editRoof) return
    const i = Math.floor((e.point.x - grid.x0) / grid.cell)
    const j = Math.floor((e.point.z - grid.y0) / grid.cell)
    const z = zone[j * grid.nx + i]
    if (z >= 1) {
      e.stopPropagation()
      select({ kind: 'room', id: sim.zones.rooms[z - 1].key })
    }
  }

  return (
    <mesh geometry={geometry} position={[0, view.elevation + 0.015, 0]} onClick={view.active ? onClick : undefined} renderOrder={1}>
      <meshBasicMaterial
        map={texture}
        alphaTest={0.5}
        side={THREE.DoubleSide}
        toneMapped={false}
        polygonOffset
        polygonOffsetFactor={-2}
        polygonOffsetUnits={-2}
      />
    </mesh>
  )
}
