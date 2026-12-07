import { useMemo, useRef } from 'react'
import * as THREE from 'three'
import { useFrame } from '@react-three/fiber'
import { useStore } from '../store/useStore'
import { useSimulation, useTimeIndex } from '../store/useSimulation'
import { planDirection, type SunState } from '../sim/solar'
import { scenarioClimate } from '../sim/climate'

/** DOM elements the compass projector rotates every frame (set by the Compass HUD). */
export const compassEls: { needle: HTMLElement | null; sun: HTMLElement | null } = { needle: null, sun: null }

function useSunNow(): { sun: SunState; hour: number } {
  const s = useStore((st) => st.house.simulation)
  const sim = useSimulation()
  const t = useTimeIndex()
  const hour = sim.on?.times[t] ?? (t * 10) / 60
  const climate = useMemo(() => scenarioClimate(s), [s])
  return useMemo(() => ({ sun: climate.sun(hour), hour }), [climate, hour])
}

/**
 * Directional light placed where the sun is at the playhead, so shadows and
 * brightness follow the day. At night a dim overhead light keeps the model legible.
 */
export function SunLight() {
  const { sun } = useSunNow()
  const north = useStore((s) => s.house.simulation.northAngle)
  const cloud = useStore((s) => s.house.simulation.cloudCover)
  const day = sun.altitude > 0
  const { position, intensity, ambient } = useMemo(() => {
    if (!day) return { position: [6, 30, 4] as [number, number, number], intensity: 0.35, ambient: 1.05 }
    const d = planDirection(sun.azimuth, north)
    const r = 32
    const horiz = Math.cos(sun.altitude) * r
    const lift = Math.max(0.15, Math.sin(sun.altitude))
    return {
      position: [d.x * horiz, Math.sin(sun.altitude) * r + 2, d.y * horiz] as [number, number, number],
      intensity: (0.6 + 1.4 * Math.sqrt(lift)) * (1 - 0.45 * cloud),
      ambient: 1.25 + 0.25 * lift,
    }
  }, [day, sun.altitude, sun.azimuth, north, cloud])

  // Compass: rotate the needle and sun marker to match the camera every frame.
  const sunAz = useRef(sun.azimuth)
  sunAz.current = day ? sun.azimuth : NaN
  const tmpA = useMemo(() => new THREE.Vector3(), [])
  const tmpB = useMemo(() => new THREE.Vector3(), [])
  useFrame(({ camera, size }) => {
    const screenAngle = (dir: { x: number; y: number }) => {
      tmpA.set(0, 0, 0).project(camera)
      tmpB.set(dir.x * 5, 0, dir.y * 5).project(camera)
      const dx = (tmpB.x - tmpA.x) * size.width
      const dy = -(tmpB.y - tmpA.y) * size.height
      return Math.atan2(dx, -dy)
    }
    if (compassEls.needle) compassEls.needle.style.transform = `rotate(${screenAngle(planDirection(0, north))}rad)`
    if (compassEls.sun) {
      const az = sunAz.current
      compassEls.sun.style.opacity = Number.isNaN(az) ? '0' : '1'
      if (!Number.isNaN(az)) compassEls.sun.style.transform = `rotate(${screenAngle(planDirection(az, north))}rad)`
    }
  })

  return (
    <>
      <hemisphereLight args={['#ffffff', '#dfe3ea', ambient]} />
      <directionalLight
        position={position}
        intensity={intensity}
        color={day && sun.altitude < 0.2 ? '#ffe2c4' : '#ffffff'}
        castShadow={day}
        shadow-mapSize={[2048, 2048]}
        shadow-camera-left={-25}
        shadow-camera-right={25}
        shadow-camera-top={25}
        shadow-camera-bottom={-25}
        shadow-camera-far={120}
        shadow-bias={-0.0005}
      />
    </>
  )
}
