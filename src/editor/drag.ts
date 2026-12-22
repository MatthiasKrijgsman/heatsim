import { create } from 'zustand'
import type { Vec2 } from '../model/types'
import { useStore } from '../store/useStore'

export type DragTarget =
  | { kind: 'wall'; id: string }
  | { kind: 'radiator'; id: string }
  | { kind: 'opening'; id: string }
  | { kind: 'heatSource'; id: string }
  | { kind: 'joint'; id: string; from: Vec2 }
  | { kind: 'roof'; id: string }
  /** dragging one corner of a roof section; the opposite corner stays put */
  | { kind: 'roofCorner'; id: string; corner: 0 | 1 | 2 | 3 }
  /** panels, a roof window or a dormer sliding over its roof face */
  | { kind: 'pv' | 'roofWindow' | 'dormer'; id: string }
  | { kind: 'device' | 'stairwell' | 'obstacle'; id: string }
  /** everything in the multi-selection */
  | { kind: 'group'; id: string }

/** Pointer movement (px) before a press on an object turns into a drag; less is a click. */
export const DRAG_THRESHOLD = 5

export interface DragState {
  target: DragTarget
  /** screen position of the press */
  screen: { x: number; y: number }
  /**
   * Ground-plane point under the pointer when the drag became active. Moves
   * are applied as the offset from here, so objects don't jump to wherever
   * the pointer ray happens to hit the floor.
   */
  origin: Vec2 | null
  /** for joints: where the joint currently is */
  current?: Vec2
}

/** Pending or active drag gesture; OrbitControls are disabled while it is set. */
export const useDrag = create<{ drag: DragState | null }>(() => ({ drag: null }))

export function startDrag(target: DragTarget, clientX: number, clientY: number) {
  useStore.getState().beginGesture()
  useDrag.setState({ drag: { target, screen: { x: clientX, y: clientY }, origin: null, current: target.kind === 'joint' ? target.from : undefined } })
}

export function endDrag() {
  if (!useDrag.getState().drag) return
  useDrag.setState({ drag: null })
  useStore.getState().endGesture()
}
