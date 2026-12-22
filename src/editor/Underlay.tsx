import { useEffect, useState } from 'react'
import * as THREE from 'three'
import { useActiveLevelView } from './display'

/** The floor plan image being traced, lying just above the active floor. */
export function Underlay() {
  const view = useActiveLevelView()
  const u = view.level.underlay
  const [texture, setTexture] = useState<THREE.Texture | null>(null)
  const src = u?.visible ? u.src : null
  useEffect(() => {
    if (!src) return setTexture(null)
    let live = true
    const tex = new THREE.TextureLoader().load(src, () => live && setTexture(tex))
    tex.colorSpace = THREE.SRGBColorSpace
    tex.anisotropy = 8
    return () => {
      live = false
      tex.dispose()
    }
  }, [src])
  if (!u?.visible || !texture) return null
  return (
    <mesh position={[u.x, view.elevation + 0.022, u.y]} rotation={[-Math.PI / 2, 0, 0]} renderOrder={2}>
      <planeGeometry args={[u.px * u.scale, u.py * u.scale]} />
      <meshBasicMaterial map={texture} transparent opacity={u.opacity} depthWrite={false} toneMapped={false} />
    </mesh>
  )
}
