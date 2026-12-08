import { useStore } from '../store/useStore'
import { useToolState } from '../editor/ToolLayer'
import { useSimulation } from '../store/useSimulation'
import { TEMP_RANGE, WALL_STYLES, tempGradientCSS } from './colors'
import { Segmented } from './controls'
import { House, Plus } from 'lucide-react'
import { useRoofAvailable } from '../editor/display'
import { RoofIcon } from './RightPanel'
import { compassEls } from '../editor/Sun'

const gradient = tempGradientCSS()

function hintFor(tool: string, chain: number, rectStart: boolean, view: string, editRoof = false): string {
  switch (tool) {
    case 'wall':
      return chain === 0
        ? 'Click to start a wall · snaps to corners and walls · ⇧ for free placement'
        : 'Click to add the next corner · click the first point to close · Esc or right-click to finish'
    case 'room':
      return rectStart ? 'Click the opposite corner · Esc to cancel' : 'Click the first corner of a rectangular room'
    case 'window':
      return 'Hover a wall and click to cut in a window · red means it would overlap another opening'
    case 'door':
      return 'Hover a wall and click to add a door · exterior doors lose heat, interior doors connect rooms'
    case 'radiator':
      return 'Hover a wall and click to mount a radiator on that side'
    case 'roof':
      return rectStart
        ? 'Click the opposite corner · Esc to cancel'
        : 'Click two corners to draw a roof section · snaps to wall corners · overlapping sections make L-shapes'
    case 'pv':
      return 'Hover a roof face to place solar panels on it · click to place · red means it hangs over the edge'
    case 'heatSource':
      return 'Click inside a room to place the heat source'
    default:
      if (editRoof) return 'Editing the roof · select sections, gable walls or panels · drag to move · F draws a section, S places panels · Esc to leave'
      return view === 'plan'
        ? 'Click to select · drag selected walls, corners, radiators and the heat source · drag empty space or middle-drag to pan'
        : 'Click to select · drag objects to move · drag empty space to orbit, middle-drag to pan, scroll to zoom'
  }
}

export function Hud() {
  const tool = useStore((s) => s.tool)
  const editRoofHint = useStore((s) => s.editRoof)
  const view = useStore((s) => s.view)
  const setpoint = useStore((s) => s.house.simulation.setpoint)
  const { cursor, chain, rectStart } = useToolState()
  const sim = useSimulation()
  const cutaway = useStore((s) => s.cutaway)
  const setCutaway = useStore((s) => s.setCutaway)
  const hasNeighbour = useStore((s) => s.house.walls.some((w) => w.exposure === 'neighbour'))
  const hasUnheated = useStore((s) => s.house.walls.some((w) => w.exposure === 'unheated'))
  const boundaryKinds = [...(hasNeighbour ? (['neighbour'] as const) : []), ...(hasUnheated ? (['unheated'] as const) : [])]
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
        {boundaryKinds.length > 0 && (
          <div className="wall-legend">
            {boundaryKinds.map((k) => (
              <div key={k} className="wall-legend__row">
                <span className="wall-legend__swatch" style={{ background: WALL_STYLES[k].fill, borderColor: WALL_STYLES[k].edge }} />
                {WALL_STYLES[k].label}
              </div>
            ))}
          </div>
        )}
      </div>
      <div className="hud hud--hint">
        <span>{hintFor(tool, chain, rectStart, view, editRoofHint)}</span>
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
      <FloorPicker />
      <Compass />
    </>
  )
}

/** Floor switcher. In 3D the active floor and everything below it is shown. */
function FloorPicker() {
  const levels = useStore((s) => s.house.levels)
  const activeId = useStore((s) => s.activeLevelId)
  const setActive = useStore((s) => s.setActiveLevel)
  const addLevel = useStore((s) => s.addLevel)
  const sim = useSimulation()
  const roofAvailable = useRoofAvailable()
  const editRoof = useStore((s) => s.editRoof)
  const setEditRoof = useStore((s) => s.setEditRoof)
  const roofCount = useStore((s) => s.house.roofs.length)
  const showRoof = useStore((s) => s.showRoof)
  const setShowRoof = useStore((s) => s.setShowRoof)
  return (
    <div className="hud hud--floors">
      <div className="hud__title">Floors</div>
      <div className="floor-row-hud">
        <button
          className={`floor-btn floor-btn--roof ${editRoof ? 'is-active' : ''}`}
          onClick={() => setEditRoof(!editRoof)}
          data-tip={editRoof ? 'Back to the top floor' : 'Edit the roof: draw, move and resize roof sections'}
        >
          <RoofIcon size={13} />
          <span className="floor-btn__name">Roof</span>
          <span className="floor-btn__meta">{roofCount}</span>
        </button>
      </div>
      {[...levels].reverse().map((l, i) => {
        const rooms = sim.zones.rooms.filter((r) => r.levelId === l.id).length
        const isTop = i === 0
        return (
          <div key={l.id} className="floor-row-hud">
            <button
              className={`floor-btn ${l.id === activeId && !editRoof ? 'is-active' : ''}`}
              onClick={() => {
                setEditRoof(false)
                setActive(l.id)
              }}
            >
              <span className="floor-btn__name">{l.name}</span>
              <span className="floor-btn__meta">{rooms}</span>
            </button>
            {isTop && roofAvailable && !editRoof && (
              <button
                className={`roof-toggle ${showRoof ? 'is-on' : 'is-off'}`}
                onClick={() => setShowRoof(!showRoof)}
                aria-label={showRoof ? 'Hide roof' : 'Show roof'}
                aria-pressed={showRoof}
                data-tip={showRoof ? 'Hide roof' : 'Show roof'}
              >
                <House size={13} />
              </button>
            )}
          </div>
        )
      })}
      <button className="floor-btn floor-btn--add" onClick={() => addLevel(true)} data-tip="Add a floor on top (copies walls and windows)">
        <Plus size={12} /> Add floor
      </button>
    </div>
  )
}

/** North arrow and sun direction; rotated every frame by the scene to match the camera. */
function Compass() {
  return (
    <div className="hud hud--compass" title="North arrow · the dot shows where the sun is">
      <div className="compass__ring" />
      <div className="compass__needle" ref={(el) => void (compassEls.needle = el)}>
        <span className="compass__n">N</span>
        <span className="compass__tip" />
      </div>
      <div className="compass__sun" ref={(el) => void (compassEls.sun = el)}>
        <span />
      </div>
    </div>
  )
}
