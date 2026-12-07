/// <reference lib="webworker" />
import type { House } from '../model/types'
import { runAnnual } from './annual'

/** Runs the annual simulation off the main thread so editing stays smooth. */
self.onmessage = (e: MessageEvent<{ id: number; house: House }>) => {
  const { id, house } = e.data
  try {
    const result = runAnnual(house)
    ;(self as unknown as Worker).postMessage({ id, result })
  } catch (err) {
    ;(self as unknown as Worker).postMessage({ id, error: (err as Error).message })
  }
}
