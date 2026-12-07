import { useEffect } from 'react'
import { Scene } from './editor/Scene'
import { SceneOverlay } from './editor/SceneOverlay'
import { TOOLS, Toolbar, TopBar } from './ui/Chrome'
import { RightPanel } from './ui/RightPanel'
import { ResultsDock, useClampTime } from './ui/ResultsDock'
import { Hud } from './ui/Hud'
import { useStore } from './store/useStore'

function useShortcuts() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement
      if (target.closest('input, textarea, select, [contenteditable]')) return
      const s = useStore.getState()
      const mod = e.metaKey || e.ctrlKey
      if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault()
        if (e.shiftKey) s.redo()
        else s.undo()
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
      if (mod) return
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault()
        s.deleteSelection()
        return
      }
      if (e.key === ' ') {
        e.preventDefault()
        s.setPlaying(!s.playing)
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
  return (
    <div className="app">
      <TopBar />
      <div className="workspace">
        <Toolbar />
        <main className="stage">
          <div className="viewport">
            <Scene />
            <SceneOverlay />
            <Hud />
          </div>
          <ResultsDock />
        </main>
        <RightPanel />
      </div>
    </div>
  )
}
