import { ArrowRight } from 'lucide-react'
import { useStore } from '../store/useStore'
import { useSimulation } from '../store/useSimulation'
import { useAnnualRunner, useAnnualStore } from '../store/useAnnual'
import { fmtW } from './format'
import { euro } from './money'

/** The two figures that stay in view while building. Click for the full results. */
export function BuildSummary() {
  useAnnualRunner(true)
  const sim = useSimulation()
  const house = useStore((s) => s.house)
  const setScreen = useStore((s) => s.setScreen)
  const annual = useAnnualStore()
  if (!sim.on) return null
  const failed = annual.status === 'error'
  const stale = !failed && annual.house !== house
  return (
    <button className="hud build-summary" onClick={() => setScreen('results')} aria-label="Show the results">
      <span>
        <small>Heat loss at {house.simulation.outsideMean} °C</small>
        <strong>{fmtW(sim.lossTotals.total)}</strong>
      </span>
      <span className={stale ? 'is-stale' : ''}>
        <small>Energy bill</small>
        <strong>{!failed && annual.result ? `${euro(annual.result.totals.bill)} a year` : failed ? '—' : 'Calculating…'}</strong>
      </span>
      <ArrowRight size={14} />
    </button>
  )
}
