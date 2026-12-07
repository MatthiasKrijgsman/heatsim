import { useEffect, useMemo } from 'react'
import * as THREE from 'three'
import type { ThreeEvent } from '@react-three/fiber'
import { useStore } from '../store/useStore'
import { useSimulation, useTimeIndex } from '../store/useSimulation'
import { tempRGB } from '../ui/colors'

/**
 * One textured quad covering the zone grid; each texel is coloured by the
 * temperature of the room it belongs to at the current playback time.
 */
export function Floors() {
  const sim = useSimulation()
  const grid = sim.zones.grid
  const scenario = useStore((s) => s.scenario)
  const tool = useStore((s) => s.tool)
  const selection = useStore((s) => s.selection)
  const select = useStore((s) => s.select)
  const t = useTimeIndex()

  const texture = useMemo(() => {
    if (!grid) return null
    const tex = new THREE.DataTexture(new Uint8Array(grid.nx * grid.ny * 4), grid.nx, grid.ny, THREE.RGBAFormat)
    tex.magFilter = THREE.LinearFilter
    tex.minFilter = THREE.LinearFilter
    tex.colorSpace = THREE.SRGBColorSpace
    return tex
  }, [grid])

  const geometry = useMemo(() => {
    if (!grid) return null
    const x0 = grid.x0, z0 = grid.y0
    const x1 = x0 + grid.nx * grid.cell, z1 = z0 + grid.ny * grid.cell
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute([x0, 0, z0, x1, 0, z0, x1, 0, z1, x0, 0, z1], 3))
    g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2))
    g.setIndex([0, 2, 1, 0, 3, 2])
    g.computeVertexNormals()
    return g
  }, [grid])

  useEffect(() => () => texture?.dispose(), [texture])
  useEffect(() => () => geometry?.dispose(), [geometry])

  const result = scenario === 'on' ? sim.on : sim.off
  const selectedRoom = selection?.kind === 'room' ? sim.zones.rooms.find((r) => r.key === selection.id)?.index ?? -1 : -1

  useEffect(() => {
    if (!grid || !texture) return
    const data = texture.image.data as Uint8Array
    const rooms = sim.zones.rooms
    const colors = rooms.map((r, i) => {
      const temp = result ? result.rooms[i][t] : r.setpoint
      const c = tempRGB(temp, r.setpoint)
      if (i === selectedRoom) return [c[0] * 0.85 + 37 * 0.15, c[1] * 0.85 + 125 * 0.15, c[2] * 0.85 + 224 * 0.15]
      return c
    })
    const z = grid.zone
    for (let k = 0; k < z.length; k++) {
      const v = z[k]
      const o = k * 4
      if (v >= 1) {
        const c = colors[v - 1]
        data[o] = c[0]
        data[o + 1] = c[1]
        data[o + 2] = c[2]
        data[o + 3] = 255
      } else {
        data[o + 3] = 0
      }
    }
    // Non-room cells borrow a neighbouring room colour so linear filtering doesn't darken edges.
    const nx = grid.nx
    for (let k = 0; k < z.length; k++) {
      if (z[k] >= 1) continue
      const i = k % nx
      const n = i > 0 && z[k - 1] >= 1 ? z[k - 1] : i < nx - 1 && z[k + 1] >= 1 ? z[k + 1] : z[k - nx] >= 1 ? z[k - nx] : z[k + nx] >= 1 ? z[k + nx] : 0
      if (n >= 1) {
        const c = colors[n - 1]
        data[k * 4] = c[0]
        data[k * 4 + 1] = c[1]
        data[k * 4 + 2] = c[2]
      }
    }
    texture.needsUpdate = true
  }, [grid, texture, result, t, sim.zones.rooms, selectedRoom])

  if (!grid || !geometry || !texture) return null

  const onClick = (e: ThreeEvent<MouseEvent>) => {
    if (tool !== 'select' || e.delta > 4) return
    const i = Math.floor((e.point.x - grid.x0) / grid.cell)
    const j = Math.floor((e.point.z - grid.y0) / grid.cell)
    const z = grid.zone[j * grid.nx + i]
    if (z >= 1) {
      e.stopPropagation()
      select({ kind: 'room', id: sim.zones.rooms[z - 1].key })
    }
  }

  return (
    <mesh geometry={geometry} position={[0, 0.015, 0]} onClick={onClick} renderOrder={1}>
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
