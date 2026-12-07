import { useStore } from '../store/useStore'
import { useToolState } from '../editor/ToolLayer'
import { useSimulation } from '../store/useSimulation'
import { TEMP_RANGE, tempGradientCSS } from './colors'
import { Segmented } from './controls'

const gradient = tempGradientCSS()

function hintFor(tool: string, chain: number, rectStart: boolean, view: string): string {
  switch (tool) {
    case 'wall':
      return chain === 0
        ? 'Click to start a wall · snaps to corners and walls · ⇧ for free placement'
        : 'Click to add the next corner · click the first point to close · Esc or right-click to finish'
    case 'room':
      return rectStart ? 'Click the opposite corner · Esc to cancel' : 'Click the first corner of a rectangular room'
    case 'radiator':
      return 'Hover a wall and click to mount a radiator on that side'
    case 'heatSource':
      return 'Click inside a room to place the heat source'
    default:
      return view === 'plan'
        ? 'Click to select · drag selected walls, corners, radiators and the heat source · drag empty space to pan'
        : 'Click to select · drag objects to move · drag empty space to orbit, right-drag to pan, scroll to zoom'
  }
}

export function Hud() {
  const tool = useStore((s) => s.tool)
  const view = useStore((s) => s.view)
  const setpoint = useStore((s) => s.house.simulation.setpoint)
  const { cursor, chain, rectStart } = useToolState()
  const sim = useSimulation()
  const cutaway = useStore((s) => s.cutaway)
  const setCutaway = useStore((s) => s.setCutaway)
  return (
    <>
      <div className="hud hud--legend">
        <div className="hud__title">Room temperature</div>
        <div className="temp-scale" style={{ background: gradient }} />
        <div className="temp-scale__labels">
          <span>{setpoint - TEMP_RANGE}°</span>
          <span>{setpoint}°</span>
          <span>{setpoint + TEMP_RANGE}°</span>
        </div>
      </div>
      <div className="hud hud--hint">
        <span>{hintFor(tool, chain, rectStart, view)}</span>
      </div>
      {view === '3d' && (
        <div className="hud hud--walls">
          <Segmented
            size="sm"
            value={cutaway ? 'cut' : 'full'}
            onChange={(v) => setCutaway(v === 'cut')}
            options={[
              { value: 'cut', label: 'Cutaway', title: 'Lower the walls so floor temperatures stay visible' },
              { value: 'full', label: 'Full walls' },
            ]}
          />
        </div>
      )}
      <div className="hud hud--coords">
        {cursor ? `x ${cursor.x.toFixed(2)}  y ${cursor.y.toFixed(2)} m` : `${sim.zones.rooms.length} room${sim.zones.rooms.length === 1 ? '' : 's'}`}
      </div>
    </>
  )
}
