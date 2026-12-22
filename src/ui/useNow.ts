import { useSimulation, useTimeIndex } from '../store/useSimulation'
import { fmtTime } from './format'

/** The moment the "now" figures in the inspectors belong to: where the Results playhead was left. */
export function useNow(): string {
  const sim = useSimulation()
  const t = useTimeIndex()
  return fmtTime(sim.on?.times[t] ?? 0)
}
