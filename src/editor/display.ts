import { useMemo } from 'react'
import type { Level } from '../model/types'
import { useStore } from '../store/useStore'
import { roofShapes } from '../model/roof'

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
  const editRoof = useStore((s) => s.editRoof)
  return useMemo(() => {
    const activeIndex = Math.max(0, levels.findIndex((l) => l.id === activeId))
    const out: LevelView[] = []
    let elevation = 0
    levels.forEach((level, index) => {
      const active = index === activeIndex
      const visible = view === 'plan' ? active : index <= activeIndex
      if (visible) {
        // Roof editing needs the walls at full height so roofs sit on them.
        const displayHeight = active && view === '3d' && cutaway && !editRoof ? Math.min(CUTAWAY_HEIGHT, level.height) : level.height
        out.push({ level, index, elevation, displayHeight, active })
      }
      elevation += level.height
    })
    return out
  }, [levels, activeId, view, cutaway, editRoof])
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

/** The house has roof sections that can be drawn in this view (3D, full walls, whole house visible). */
export function useRoofAvailable(): boolean {
  const house = useStore((s) => s.house)
  const view = useStore((s) => s.view)
  const cutaway = useStore((s) => s.cutaway)
  const activeId = useStore((s) => s.activeLevelId)
  return useMemo(
    () => view === '3d' && !cutaway && house.levels[house.levels.length - 1]?.id === activeId && roofShapes(house).length > 0,
    [house, view, cutaway, activeId],
  )
}

/** Ids of the roof sections to draw right now. */
export function useVisibleRoofs(): Set<string> {
  const house = useStore((s) => s.house)
  const view = useStore((s) => s.view)
  const cutaway = useStore((s) => s.cutaway)
  const show = useStore((s) => s.showRoof)
  const editRoof = useStore((s) => s.editRoof)
  const views = useLevelViews()
  return useMemo(() => {
    const out = new Set<string>()
    if (house.building.roofBoundary !== 'outside') return out
    const visible = new Map(views.map((v) => [v.level.id, v]))
    for (const r of house.roofs) {
      const v = visible.get(r.levelId)
      if (!v) continue
      if (editRoof) out.add(r.id)
      else if (view === '3d' && show && !(cutaway && v.active)) out.add(r.id)
    }
    return out
  }, [house.roofs, house.building.roofBoundary, views, view, cutaway, show, editRoof])
}

/** Any roof is drawn over the active floor (room labels would float on it). */
export function useRoofVisible(): boolean {
  const visible = useVisibleRoofs()
  const roofs = useStore((s) => s.house.roofs)
  const activeId = useStore((s) => s.activeLevelId)
  const editRoof = useStore((s) => s.editRoof)
  return editRoof || roofs.some((r) => visible.has(r.id) && r.levelId === activeId)
}
