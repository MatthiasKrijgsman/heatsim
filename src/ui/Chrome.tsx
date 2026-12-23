import { AppWindow, Box, ChartLine, DoorOpen, FileText, FolderOpen, Grid2x2, MousePointer2, PenLine, Pencil, Redo2, Scale, Square, Undo2 } from 'lucide-react'
import { useLibrary } from '../store/useLibrary'
import { useStore, type Tool } from '../store/useStore'
import { IconButton, NameInput, Segmented } from './controls'
import { AddButton } from './AddMenu'

/** The tools used all the time. Everything else is in the Add menu (addItems.tsx). */
export const TOOLS: { id: Tool; label: string; caption: string; key: string; icon: React.ReactNode }[] = [
  { id: 'select', label: 'Select & move', caption: 'Select', key: 'V', icon: <MousePointer2 size={17} /> },
  { id: 'wall', label: 'Draw walls', caption: 'Wall', key: 'W', icon: <PenLine size={17} /> },
  { id: 'room', label: 'Draw room', caption: 'Room', key: 'R', icon: <Square size={17} /> },
  { id: 'window', label: 'Place window', caption: 'Window', key: 'N', icon: <AppWindow size={17} /> },
  { id: 'door', label: 'Place door', caption: 'Door', key: 'D', icon: <DoorOpen size={17} /> },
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
  const screen = useStore((s) => s.screen)
  const setScreen = useStore((s) => s.setScreen)
  const setDialog = useStore((s) => s.setDialog)

  return (
    <header className="topbar">
      <div className="topbar__brand">
        <img src="/favicon.svg" alt="" width={22} height={22} />
        <span>HeatSim</span>
      </div>
      <div className="topbar__divider" />
      <button className="btn btn--with-icon" onClick={() => setDialog('houses')} data-tip="Open, copy or start a house  ⌘O">
        <FolderOpen size={14} /> My houses
      </button>
      <NameInput className="topbar__name" value={name} onChange={rename} label="House name" />
      <SaveStatus />
      <div className="topbar__group">
        <IconButton icon={<Undo2 size={16} />} label="Undo" shortcut="⌘Z" onClick={undo} disabled={!canUndo} variant="ghost" />
        <IconButton icon={<Redo2 size={16} />} label="Redo" shortcut="⇧⌘Z" onClick={redo} disabled={!canRedo} variant="ghost" />
      </div>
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
      <div className="topbar__screen">
        <Segmented
          value={screen}
          onChange={setScreen}
          options={[
            { value: 'build', label: <><Pencil size={13} /> Build</>, title: 'Draw and set up the house (B)' },
            { value: 'results', label: <><ChartLine size={14} /> Results</>, title: 'Simulation results (B)' },
          ]}
        />
      </div>
      <div className="topbar__spacer" />
      <div className="topbar__group">
        <button className="btn btn--with-icon topbar__decide" onClick={() => setDialog('decide')}>
          <Scale size={14} /> Compare and improve
        </button>
        <IconButton icon={<FileText size={16} />} label="Report to print" onClick={() => setDialog('report')} variant="ghost" />
      </div>
    </header>
  )
}

/** Whether the last edit is in the browser's storage. Says nothing until there is something to save. */
function SaveStatus() {
  const status = useLibrary((s) => s.status)
  const known = useLibrary((s) => s.houses.some((m) => m.id === s.currentId))
  const setDialog = useStore((s) => s.setDialog)
  if (status === 'failed')
    return (
      <button className="topbar__saved is-failed" onClick={() => setDialog('houses')} data-tip="The browser's storage is full. Click to solve it">
        Not saved
      </button>
    )
  return <span className="topbar__saved">{status === 'saving' ? 'Saving…' : known ? 'Saved' : ''}</span>
}

export function Toolbar() {
  const tool = useStore((s) => s.tool)
  const variant = useStore((s) => s.variant)
  const setTool = useStore((s) => s.setTool)
  const snap = useStore((s) => s.snap)
  const setSnap = useStore((s) => s.setSnap)
  const gridSize = useStore((s) => s.gridSize)
  const setGridSize = useStore((s) => s.setGridSize)
  return (
    <nav className="toolbar" aria-label="Tools">
      {TOOLS.map((t) => (
        <IconButton key={t.id} icon={t.icon} label={t.label} caption={t.caption} shortcut={t.key} active={tool === t.id && !variant} onClick={() => setTool(t.id)} variant="tool" />
      ))}
      <div className="toolbar__sep" />
      <AddButton />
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
