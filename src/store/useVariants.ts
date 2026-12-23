import { useEffect } from 'react'
import { create } from 'zustand'
import type { House, SimulationSettings } from '../model/types'
import { uid } from '../model/geometry'
import type { AnnualTotals } from '../sim/annual'
import type { AnnualJob, AnnualReply } from '../sim/annual.worker'
import type { BillFit, BillTarget } from '../sim/upgrades'
import { withoutImages } from './useAnnual'
import { read, variantsKey, write } from './houseStorage'
import { useLibrary } from './useLibrary'
import { normalize, useStore } from './useStore'

/** A saved copy of the house to compare with. Every house in the library has its own. */
export interface Variant {
  id: string
  name: string
  house: House
}

export const MAX_VARIANTS = 6

interface VariantState {
  variants: Variant[]
  /** false when the last save did not fit in the browser's storage */
  saved: boolean
  add: (name: string) => void
  rename: (id: string, name: string) => void
  remove: (id: string) => void
  /** make this variant the house being edited (one undo step) */
  open: (id: string) => void
}

function load(houseId: string): Variant[] {
  try {
    const raw = JSON.parse(read(variantsKey(houseId)) ?? '[]') as Variant[]
    return Array.isArray(raw) ? raw.filter((v) => v?.house && Array.isArray(v.house.walls)).map((v) => ({ ...v, house: normalize(v.house) })) : []
  } catch {
    return []
  }
}

/** Weather and price years are large and always taken from the current house, so they are not stored per variant. */
const slim = (h: House): House => ({
  ...withoutImages(h),
  simulation: { ...h.simulation, weather: null, tariff: { ...h.simulation.tariff, data: null } },
})

/** Settings that describe the place and the market rather than the house: compared houses share them. */
const SHARED: (keyof SimulationSettings)[] = [
  'latitude', 'horizonAngle', 'neighbourTemp', 'unheatedTemp', 'climateProfile', 'climateOffset', 'climateSource', 'weather',
  'electricityPrice', 'gasPricePerM3', 'gasKwhPerM3', 'feedInPrice', 'electricityCo2', 'gasCo2PerM3', 'tariff', 'districtPrice', 'districtCo2', 'householdKwh',
]

/** A variant as it would do in the current place, weather and prices. */
export function inCurrentConditions(v: House, now: House): House {
  const shared = Object.fromEntries(SHARED.map((k) => [k, now.simulation[k]])) as Partial<SimulationSettings>
  return { ...v, simulation: { ...v.simulation, ...shared } }
}

export const useVariants = create<VariantState>()((set, get) => {
  const save = (variants: Variant[]) => {
    set({ variants, saved: write(variantsKey(useLibrary.getState().currentId), JSON.stringify(variants)) })
  }
  return {
    variants: load(useLibrary.getState().currentId),
    saved: true,
    add: (name) => {
      if (get().variants.length >= MAX_VARIANTS) return
      // The variants belong to a saved house.
      useLibrary.getState().save()
      save([...get().variants, { id: uid('v'), name, house: slim(useStore.getState().house) }])
    },
    rename: (id, name) => save(get().variants.map((v) => (v.id === id ? { ...v, name } : v))),
    remove: (id) => save(get().variants.filter((v) => v.id !== id)),
    open: (id) => {
      const v = get().variants.find((x) => x.id === id)
      if (!v) return
      const now = useStore.getState().house
      useStore.getState().loadHouse({ ...inCurrentConditions(v.house, now), name: now.name, upgradeCosts: { ...now.upgradeCosts, ...v.house.upgradeCosts } })
    },
  }
})

// Another house brings its own variants.
useLibrary.subscribe((s, prev) => {
  if (s.currentId !== prev.currentId) useVariants.setState({ variants: load(s.currentId), saved: true })
})

/* ---------------- background jobs ---------------- */

interface JobState {
  running: boolean
  error: string | null
  /** yearly totals per variant or upgrade; null when the house has no closed room */
  parts: Record<string, AnnualTotals | null>
  fit: BillFit | null
}

const idle: JobState = { running: false, error: null, parts: {}, fit: null }

type Job = AnnualJob extends infer J ? (J extends AnnualJob ? Omit<J, 'id'> : never) : never

/** A worker with its own state, so comparing doesn't hold up the Year view. Starting a new job drops the old one. */
function createRunner() {
  const useJob = create<JobState>(() => idle)
  let worker: Worker | null = null
  let id = 0
  const stop = () => {
    worker?.terminate()
    worker = null
  }
  const run = (job: Job) => {
    if (useJob.getState().running) stop()
    worker ??= new Worker(new URL('../sim/annual.worker.ts', import.meta.url), { type: 'module' })
    const mine = ++id
    useJob.setState({ ...idle, running: true })
    worker.onmessage = (e: MessageEvent<AnnualReply>) => {
      const r = e.data
      if (r.id !== mine) return
      if (r.kind === 'part') useJob.setState((s) => ({ parts: { ...s.parts, [r.key]: r.totals } }))
      else if (r.kind === 'fit') useJob.setState({ fit: r.fit })
      else if (r.kind === 'done') useJob.setState({ running: false })
      else if (r.kind === 'error') useJob.setState({ running: false, error: r.error })
    }
    worker.postMessage({ ...job, id: mine })
  }
  return { useJob, run, reset: () => { stop(); useJob.setState(idle) } }
}

export const compareRunner = createRunner()
export const upgradeRunner = createRunner()
export const fitRunner = createRunner()

/** Keep the comparison in step with the house and the saved variants while it is on screen. */
export function useComparison(active: boolean) {
  const house = useStore((s) => s.house)
  const variants = useVariants((s) => s.variants)
  // Renaming a variant changes nothing about its result.
  const ids = variants.map((v) => v.id).join()
  useEffect(() => {
    if (!active) return
    const t = setTimeout(
      () =>
        compareRunner.run({
          kind: 'compare',
          houses: [
            { key: 'now', house: withoutImages(house) },
            ...useVariants.getState().variants.map((v) => ({ key: v.id, house: inCurrentConditions(v.house, house) })),
          ],
        }),
      200,
    )
    return () => clearTimeout(t)
  }, [active, house, ids])
  return compareRunner.useJob()
}

/** Yearly effect of every upgrade that applies to the house as it is now. */
export function useUpgradeRuns(active: boolean) {
  const house = useStore((s) => s.house)
  // Changing what an upgrade costs does not change what it saves.
  const key = useUpgradeKey(house)
  useEffect(() => {
    if (!active) return
    const t = setTimeout(() => upgradeRunner.run({ kind: 'upgrades', house: withoutImages(useStore.getState().house) }), 200)
    return () => clearTimeout(t)
  }, [active, key])
  return upgradeRunner.useJob()
}

let lastKey: { house: House; key: number } | null = null
/** A number that changes whenever anything but the upgrade costs changes. */
function useUpgradeKey(house: House): number {
  if (!lastKey) lastKey = { house, key: 0 }
  else if (lastKey.house !== house) {
    const a = lastKey.house as unknown as Record<string, unknown>
    const b = house as unknown as Record<string, unknown>
    const changed = Object.keys(b).some((k) => k !== 'upgradeCosts' && k !== 'name' && a[k] !== b[k])
    lastKey = { house, key: lastKey.key + (changed ? 1 : 0) }
  }
  return lastKey.key
}

export const runBillFit = (target: BillTarget) => fitRunner.run({ kind: 'fit', house: withoutImages(useStore.getState().house), target })
