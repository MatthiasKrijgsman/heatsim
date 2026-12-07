import { useEffect } from 'react'
import { create } from 'zustand'
import type { House } from '../model/types'
import type { AnnualResult } from '../sim/annual'
import { useStore } from './useStore'

interface AnnualState {
  status: 'idle' | 'running' | 'done' | 'error'
  result: AnnualResult | null
  error: string | null
  /** the house the current result belongs to */
  house: House | null
}

export const useAnnualStore = create<AnnualState>(() => ({ status: 'idle', result: null, error: null, house: null }))

let worker: Worker | null = null
let nextId = 0
let latestId = 0

function run(house: House) {
  worker ??= new Worker(new URL('../sim/annual.worker.ts', import.meta.url), { type: 'module' })
  const id = ++nextId
  latestId = id
  useAnnualStore.setState({ status: 'running', error: null })
  worker.onmessage = (e: MessageEvent<{ id: number; result?: AnnualResult | null; error?: string }>) => {
    if (e.data.id !== latestId) return // a newer run is on its way
    if (e.data.error) useAnnualStore.setState({ status: 'error', error: e.data.error })
    else useAnnualStore.setState({ status: 'done', result: e.data.result ?? null, house })
  }
  worker.postMessage({ id, house })
}

/**
 * Keeps the annual result in step with the house while `active` (the Year
 * view is open): re-runs in a worker, debounced, after every edit.
 */
export function useAnnualRunner(active: boolean) {
  const house = useStore((s) => s.house)
  useEffect(() => {
    if (!active) return
    if (useAnnualStore.getState().house === house) return
    const t = setTimeout(() => run(house), 400)
    return () => clearTimeout(t)
  }, [active, house])
}
