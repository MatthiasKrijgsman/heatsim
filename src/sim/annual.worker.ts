/// <reference lib="webworker" />
import type { House } from '../model/types'
import { runAnnual, type AnnualResult, type AnnualTotals } from './annual'
import { fitToBill, runUpgrades, type BillFit, type BillTarget } from './upgrades'

/** Work for the worker: the yearly run of one house, of several, of its upgrades, or matching an energy bill. */
export type AnnualJob =
  | { id: number; kind: 'annual'; house: House }
  | { id: number; kind: 'compare'; houses: { key: string; house: House }[] }
  | { id: number; kind: 'upgrades'; house: House }
  | { id: number; kind: 'fit'; house: House; target: BillTarget }

export type AnnualReply =
  | { id: number; kind: 'annual'; result: AnnualResult | null }
  /** one house of a comparison or one upgrade is ready */
  | { id: number; kind: 'part'; key: string; totals: AnnualTotals | null }
  | { id: number; kind: 'fit'; fit: BillFit }
  | { id: number; kind: 'done' }
  | { id: number; kind: 'error'; error: string }

const reply = (r: AnnualReply) => (self as unknown as Worker).postMessage(r)

/** Runs the annual simulation off the main thread so editing stays smooth. */
self.onmessage = (e: MessageEvent<AnnualJob>) => {
  const job = e.data
  const { id } = job
  try {
    if (job.kind === 'annual') return reply({ id, kind: 'annual', result: runAnnual(job.house) })
    if (job.kind === 'fit') reply({ id, kind: 'fit', fit: fitToBill(job.house, job.target) })
    else if (job.kind === 'compare') for (const { key, house } of job.houses) reply({ id, kind: 'part', key, totals: runAnnual(house)?.totals ?? null })
    else runUpgrades(job.house, (r) => reply({ id, kind: 'part', key: r.id, totals: r.totals }))
    reply({ id, kind: 'done' })
  } catch (err) {
    reply({ id, kind: 'error', error: (err as Error).message })
  }
}
