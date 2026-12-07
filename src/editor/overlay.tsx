import { useLayoutEffect, useRef, type CSSProperties, type ReactNode } from 'react'
import * as THREE from 'three'
import { useFrame } from '@react-three/fiber'

/**
 * HTML labels anchored to 3D points. Labels are ordinary DOM rendered in one
 * overlay layer above the canvas; a projector inside the canvas moves them
 * every frame. Cheaper and more predictable than one React root per label.
 */

interface AnchorEntry {
  el: HTMLElement
  pos: THREE.Vector3
}

const anchors = new Map<string, AnchorEntry>()
const v = new THREE.Vector3()

export function OverlayProjector() {
  useFrame(({ camera, size }) => {
    for (const { el, pos } of anchors.values()) {
      v.copy(pos).project(camera)
      const visible = v.z < 1 && v.z > -1
      el.style.visibility = visible ? 'visible' : 'hidden'
      if (!visible) continue
      const x = ((v.x + 1) / 2) * size.width
      const y = ((1 - v.y) / 2) * size.height
      el.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) translate(-50%, -50%)`
    }
  })
  return null
}

let nextId = 0

export function Anchor({
  position,
  children,
  className,
  style,
}: {
  position: [number, number, number]
  children: ReactNode
  className?: string
  style?: CSSProperties
}) {
  const ref = useRef<HTMLDivElement>(null)
  const id = useRef(`a${nextId++}`)
  const [x, y, z] = position
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const key = id.current
    const entry = anchors.get(key)
    if (entry) entry.pos.set(x, y, z)
    else anchors.set(key, { el, pos: new THREE.Vector3(x, y, z) })
  }, [x, y, z])
  useLayoutEffect(() => {
    const key = id.current
    return () => {
      anchors.delete(key)
    }
  }, [])
  return (
    <div ref={ref} className={`anchor ${className ?? ''}`} style={{ visibility: 'hidden', ...style }}>
      {children}
    </div>
  )
}
