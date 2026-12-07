import { useMemo } from 'react'
import type { House } from '../model/types'
import { detectZones } from '../sim/zones'
import { simulate, type SimulationResult } from '../sim/simulate'
import { useStore } from './useStore'

let cache: { house: House; result: SimulationResult } | null = null

/** Zone detection + both scenarios, memoised on the house object so every consumer shares one run. */
export function getSimulation(house: House): SimulationResult {
  if (cache?.house === house) return cache.result
  const result = simulate(house, detectZones(house))
  cache = { house, result }
  return result
}

export function useSimulation(): SimulationResult {
  const house = useStore((s) => s.house)
  return useMemo(() => getSimulation(house), [house])
}

/** Index clamped to the current run's length. */
export function useTimeIndex(): number {
  const sim = useSimulation()
  const i = useStore((s) => s.timeIndex)
  return Math.max(0, Math.min(i, Math.max(0, sim.sampleCount - 1)))
}
