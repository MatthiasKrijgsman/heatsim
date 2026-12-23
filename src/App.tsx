import { useEffect } from 'react'
import { Scene } from './editor/Scene'
import { SceneOverlay } from './editor/SceneOverlay'
import { TOOLS, Toolbar, TopBar } from './ui/Chrome'
import { RightPanel } from './ui/RightPanel'
import { ResultsPanel, useClampTime } from './ui/ResultsPanel'
import { Hud } from './ui/Hud'
import { AddMenu, useAddMenu } from './ui/AddMenu'
import { ADD_ITEMS, runAddItem } from './ui/addItems'
import { StartDialog } from './ui/StartDialog'
import { HousesDialog } from './ui/HousesDialog'
import { DecideDialog } from './ui/DecideDialog'
import { ReportDialog } from './ui/ReportDialog'
import { useStore } from './store/useStore'
import { useLibrary } from './store/useLibrary'
import { floorSelection } from './model/edit'

/** Keys that also work in Results. */
const VIEW_KEYS = new Set([' ', 'p', 'pageup', 'pagedown'])

function useShortcuts() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement
      const s = useStore.getState()
      const mod = e.metaKey || e.ctrlKey
      if (mod && !e.shiftKey && !e.altKey && (e.key.toLowerCase() === 's' || e.key.toLowerCase() === 'o')) {
        e.preventDefault()
        // Take along what is being typed.
        ;(document.activeElement as HTMLElement | null)?.blur?.()
        if (e.key.toLowerCase() === 's') useLibrary.getState().save()
        else s.setDialog('houses')
        return
      }
      // The house list has nothing to do with what is selected in the scene.
      if (s.dialog === 'houses' || target.closest('input, textarea, select, [contenteditable]')) return
      if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault()
        if (e.shiftKey) s.redo()
        else s.undo()
        return
      }
      if (e.key.toLowerCase() === 'b' && !mod && !e.altKey) {
        s.setScreen(s.screen === 'build' ? 'results' : 'build')
        return
      }
      // Editing belongs to Build; Results keeps only undo, the view, the floors and playback.
      const building = s.screen === 'build'
      if (!building && (mod ? e.key.toLowerCase() !== 'y' : !VIEW_KEYS.has(e.key.toLowerCase()))) {
        // Keep the browser from selecting the whole page or adding a bookmark instead.
        if (mod && (e.key.toLowerCase() === 'a' || e.key.toLowerCase() === 'd')) e.preventDefault()
        return
      }
      const sel = s.selection
      if (mod && (e.key.toLowerCase() === 'c' || e.key.toLowerCase() === 'v') && (sel?.kind === 'opening' || sel?.kind === 'radiator')) {
        // Copy/paste window, door and radiator settings (not their position).
        if (window.getSelection()?.toString()) return
        e.preventDefault()
        const copy = e.key.toLowerCase() === 'c'
        if (sel.kind === 'opening') copy ? s.copyOpening(sel.id) : s.pasteOpening([sel.id])
        else copy ? s.copyRadiator(sel.id) : s.pasteRadiator([sel.id])
        return
      }
      if (mod && e.key.toLowerCase() === 'y') {
        e.preventDefault()
        s.redo()
        return
      }
      if (mod && e.key.toLowerCase() === 'd') {
        e.preventDefault()
        s.duplicateSelection()
        return
      }
      if (mod && e.key.toLowerCase() === 'a') {
        e.preventDefault()
        s.setTool('select')
        s.selectGroup(floorSelection(s.house, s.activeLevelId))
        return
      }
      if (mod || e.altKey) return
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault()
        s.deleteSelection()
        return
      }
      if (e.key === ' ') {
        if (building) return
        e.preventDefault()
        if (s.resultsPeriod === 'scenario') s.setPlaying(!s.playing)
        return
      }
      if (e.key === 'PageUp' || e.key === 'PageDown') {
        e.preventDefault()
        const levels = s.house.levels
        const i = levels.findIndex((l) => l.id === s.activeLevelId)
        const next = levels[Math.max(0, Math.min(levels.length - 1, i + (e.key === 'PageUp' ? 1 : -1)))]
        if (next) s.setActiveLevel(next.id)
        return
      }
      if (e.key.toLowerCase() === 'p') {
        s.setView(s.view === '3d' ? 'plan' : '3d')
        return
      }
      if (e.key.toLowerCase() === 'e') {
        e.preventDefault()
        useAddMenu.setState((m) => ({ open: !m.open }))
        return
      }
      const item = ADD_ITEMS.find((i) => i.key?.toLowerCase() === e.key.toLowerCase())
      if (item) return runAddItem(item)
      const tool = TOOLS.find((t) => t.key.toLowerCase() === e.key.toLowerCase())
      if (tool) s.setTool(tool.id)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
}

export default function App() {
  useShortcuts()
  useClampTime()
  const dialog = useStore((s) => s.dialog)
  const building = useStore((s) => s.screen === 'build')
  return (
    <div className="app">
      <TopBar />
      <div className="workspace">
        {building && <Toolbar />}
        {building && <AddMenu />}
        <main className="stage">
          <div className="viewport">
            <Scene />
            <SceneOverlay />
            <Hud />
          </div>
        </main>
        {building ? <RightPanel /> : <ResultsPanel />}
      </div>
      {dialog === 'start' && <StartDialog />}
      {dialog === 'houses' && <HousesDialog />}
      {dialog === 'decide' && <DecideDialog />}
      {dialog === 'report' && <ReportDialog />}
    </div>
  )
}
