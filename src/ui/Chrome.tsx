import { useRef } from 'react'
import { AppWindow, SolarPanel, Box, DoorOpen, Download, FilePlus2, Flame, Grid2x2, Heater, Home, MousePointer2, PenLine, Redo2, Square, Undo2, Upload } from 'lucide-react'
import { HOUSE_VERSION, useStore, type Tool } from '../store/useStore'
import type { House } from '../model/types'
import { IconButton, Segmented } from './controls'
import { RoofIcon } from './RightPanel'

export const TOOLS: { id: Tool; label: string; key: string; icon: React.ReactNode }[] = [
  { id: 'select', label: 'Select & move', key: 'V', icon: <MousePointer2 size={17} /> },
  { id: 'wall', label: 'Draw walls', key: 'W', icon: <PenLine size={17} /> },
  { id: 'room', label: 'Draw room', key: 'R', icon: <Square size={17} /> },
  { id: 'window', label: 'Place window', key: 'N', icon: <AppWindow size={17} /> },
  { id: 'door', label: 'Place door', key: 'D', icon: <DoorOpen size={17} /> },
  { id: 'radiator', label: 'Place radiator', key: 'A', icon: <Heater size={17} /> },
  { id: 'heatSource', label: 'Place heat source', key: 'H', icon: <Flame size={17} /> },
  { id: 'roof', label: 'Draw roof section', key: 'F', icon: <RoofIcon size={17} /> },
  { id: 'pv', label: 'Place solar panels', key: 'S', icon: <SolarPanel size={17} /> },
]

export function TopBar() {
  const name = useStore((s) => s.house.name)
  const rename = useStore((s) => s.rename)
  const canUndo = useStore((s) => s.past.length > 0)
  const canRedo = useStore((s) => s.future.length > 0)
  const undo = useStore((s) => s.undo)
  const redo = useStore((s) => s.redo)
  const view = useStore((s) => s.view)
  const setView = useStore((s) => s.setView)
  const newHouse = useStore((s) => s.newHouse)
  const loadSample = useStore((s) => s.loadSample)
  const loadHouse = useStore((s) => s.loadHouse)
  const fileRef = useRef<HTMLInputElement>(null)

  const exportJSON = () => {
    const h = useStore.getState().house
    const blob = new Blob([JSON.stringify(h, null, 2)], { type: 'application/json' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = `${h.name.replace(/[^\w-]+/g, '_') || 'house'}.heatsim.json`
    a.click()
    URL.revokeObjectURL(a.href)
  }
  const importJSON = async (f: File) => {
    try {
      const h = JSON.parse(await f.text()) as House
      if (!h || typeof h !== 'object' || !Array.isArray(h.walls)) throw new Error('Not a HeatSim file')
      const v = h.version ?? 1
      if (!Number.isInteger(v) || v < 1) throw new Error('Not a HeatSim file')
      if (v > HOUSE_VERSION) throw new Error(`This file was saved by a newer version of HeatSim (format ${v}; this app reads up to ${HOUSE_VERSION})`)
      loadHouse(h)
    } catch (e) {
      alert(`Could not open file: ${(e as Error).message}`)
    }
  }

  return (
    <header className="topbar">
      <div className="topbar__brand">
        <img src="/favicon.svg" alt="" width={22} height={22} />
        <span>HeatSim</span>
      </div>
      <div className="topbar__divider" />
      <input className="topbar__name" value={name} onChange={(e) => rename(e.target.value)} spellCheck={false} aria-label="Project name" />
      <div className="topbar__group">
        <IconButton icon={<Undo2 size={16} />} label="Undo" shortcut="⌘Z" onClick={undo} disabled={!canUndo} variant="ghost" />
        <IconButton icon={<Redo2 size={16} />} label="Redo" shortcut="⇧⌘Z" onClick={redo} disabled={!canRedo} variant="ghost" />
      </div>
      <div className="topbar__spacer" />
      <Segmented
        value={view}
        onChange={setView}
        size="sm"
        options={[
          { value: '3d', label: <><Box size={14} /> 3D</>, title: '3D view (P)' },
          { value: 'plan', label: <><Grid2x2 size={14} /> Plan</>, title: 'Top-down plan (P)' },
        ]}
      />
      <div className="topbar__spacer" />
      <div className="topbar__group">
        <IconButton icon={<FilePlus2 size={16} />} label="New empty house" onClick={newHouse} variant="ghost" />
        <IconButton icon={<Home size={16} />} label="Load sample house" onClick={loadSample} variant="ghost" />
        <IconButton icon={<Upload size={16} />} label="Open .json" onClick={() => fileRef.current?.click()} variant="ghost" />
        <IconButton icon={<Download size={16} />} label="Export .json" onClick={exportJSON} variant="ghost" />
        <input
          ref={fileRef}
          type="file"
          accept=".json,application/json"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0]
            if (f) importJSON(f)
            e.target.value = ''
          }}
        />
      </div>
    </header>
  )
}

export function Toolbar() {
  const tool = useStore((s) => s.tool)
  const setTool = useStore((s) => s.setTool)
  const snap = useStore((s) => s.snap)
  const setSnap = useStore((s) => s.setSnap)
  const gridSize = useStore((s) => s.gridSize)
  const setGridSize = useStore((s) => s.setGridSize)
  return (
    <nav className="toolbar" aria-label="Tools">
      {TOOLS.map((t) => (
        <IconButton key={t.id} icon={t.icon} label={t.label} shortcut={t.key} active={tool === t.id} onClick={() => setTool(t.id)} variant="tool" />
      ))}
      <div className="toolbar__sep" />
      <button
        className={`toolbar__snap ${snap ? 'is-active' : ''}`}
        data-tip={snap ? `Snap on · grid ${gridSize} m (click to cycle, ⇧ to bypass)` : 'Snap off'}
        onClick={() => {
          if (!snap) {
            setSnap(true)
            setGridSize(0.1)
          } else if (gridSize < 0.25) setGridSize(0.25)
          else if (gridSize < 0.5) setGridSize(0.5)
          else setSnap(false)
        }}
      >
        <span>{snap ? (gridSize < 1 ? gridSize.toString().replace(/^0/, '') : gridSize) : 'off'}</span>
        <small>snap</small>
      </button>
    </nav>
  )
}
