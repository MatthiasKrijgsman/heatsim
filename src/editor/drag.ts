import { create } from 'zustand'
import type { Vec2 } from '../model/types'
import { useStore } from '../store/useStore'

export type DragTarget =
  | { kind: 'wall'; id: string }
  | { kind: 'radiator'; id: string }
  | { kind: 'opening'; id: string }
  | { kind: 'heatSource'; id: string }
  | { kind: 'joint'; id: string; from: Vec2 }

export interface DragState {
  target: DragTarget
  /** ground point where the drag started */
  origin: Vec2
  /** for joints: where the joint currently is */
  current?: Vec2
}

/** Active drag gesture; OrbitControls are disabled while it is set. */
export const useDrag = create<{ drag: DragState | null }>(() => ({ drag: null }))

export function startDrag(target: DragTarget, origin: Vec2) {
  useStore.getState().beginGesture()
  useDrag.setState({ drag: { target, origin, current: target.kind === 'joint' ? target.from : undefined } })
}

export function endDrag() {
  if (!useDrag.getState().drag) return
  useDrag.setState({ drag: null })
  useStore.getState().endGesture()
}
