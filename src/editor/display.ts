import { useMemo } from 'react'
import type { Level } from '../model/types'
import { useStore } from '../store/useStore'
import { roofShape } from '../model/roof'

export const CUTAWAY_HEIGHT = 1.1

export interface LevelView {
  level: Level
  index: number
  /** world Y of this level's floor */
  elevation: number
  /** height walls are drawn at (cut down for the active level in the 3D cutaway view) */
  displayHeight: number
  active: boolean
}

/**
 * Which levels are drawn and how. In 3D the active level and everything below
 * it is shown (so "top floor active" shows the whole house). In plan view only
 * the active level is drawn.
 */
export function useLevelViews(): LevelView[] {
  const levels = useStore((s) => s.house.levels)
  const activeId = useStore((s) => s.activeLevelId)
  const view = useStore((s) => s.view)
  const cutaway = useStore((s) => s.cutaway)
  return useMemo(() => {
    const activeIndex = Math.max(0, levels.findIndex((l) => l.id === activeId))
    const out: LevelView[] = []
    let elevation = 0
    levels.forEach((level, index) => {
      const active = index === activeIndex
      const visible = view === 'plan' ? active : index <= activeIndex
      if (visible) {
        const displayHeight = active && view === '3d' && cutaway ? Math.min(CUTAWAY_HEIGHT, level.height) : level.height
        out.push({ level, index, elevation, displayHeight, active })
      }
      elevation += level.height
    })
    return out
  }, [levels, activeId, view, cutaway])
}

export function useActiveLevelView(): LevelView {
  const views = useLevelViews()
  return views.find((v) => v.active) ?? views[views.length - 1]
}

/** The level directly below the active one (for tracing in plan view), if any. */
export function useLevelBelow(): { level: Level; elevation: number } | null {
  const levels = useStore((s) => s.house.levels)
  const activeId = useStore((s) => s.activeLevelId)
  return useMemo(() => {
    const i = levels.findIndex((l) => l.id === activeId)
    if (i <= 0) return null
    let elevation = 0
    for (let k = 0; k < i - 1; k++) elevation += levels[k].height
    return { level: levels[i - 1], elevation }
  }, [levels, activeId])
}

/** The roof can be drawn: 3D, full walls, the top floor (whole house) visible, and the building has its own roof. */
export function useRoofAvailable(): boolean {
  const house = useStore((s) => s.house)
  const view = useStore((s) => s.view)
  const cutaway = useStore((s) => s.cutaway)
  const activeId = useStore((s) => s.activeLevelId)
  return useMemo(
    () => view === '3d' && !cutaway && house.levels[house.levels.length - 1]?.id === activeId && !!roofShape(house),
    [house, view, cutaway, activeId],
  )
}

/** The roof is actually drawn (available and not hidden by the user). */
export function useRoofVisible(): boolean {
  const available = useRoofAvailable()
  const show = useStore((s) => s.showRoof)
  return available && show
}
