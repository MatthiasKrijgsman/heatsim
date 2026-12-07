import { useStore } from '../store/useStore'

export const CUTAWAY_HEIGHT = 1.1

/** Height walls are drawn at: real height, or cut down in the 3D cutaway view. Visual only. */
export function useDisplayWallHeight(): number {
  return useStore((s) => {
    const h = s.house.building.wallHeight
    return s.cutaway && s.view === '3d' ? Math.min(CUTAWAY_HEIGHT, h) : h
  })
}
