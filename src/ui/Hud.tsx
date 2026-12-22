import { useStore, type Tool } from '../store/useStore'
import { useToolState } from '../editor/ToolLayer'
import { useSimulation } from '../store/useSimulation'
import { TEMP_RANGE, WALL_STYLES, tempGradientCSS } from './colors'
import { Segmented } from './controls'
import { useState } from 'react'
import { House, Plus, Ruler } from 'lucide-react'
import { activeAddItem } from './addItems'
import { useRoofAvailable } from '../editor/display'
import { RoofIcon } from './icons'
import { useNow } from './useNow'
import { BuildSummary } from './BuildSummary'
import { compassEls } from '../editor/Sun'
import { useActiveLevel } from '../store/useStore'
import type { Vec2 } from '../model/types'

const gradient = tempGradientCSS()

const TYPED = 'type a size and press Enter'

/** One short sentence: what to do next with the active tool. */
function hintFor(tool: Tool, variant: string | null, chain: number, rectStart: boolean, view: string, editRoof: boolean, several: boolean): string {
  switch (tool) {
    case 'wall':
      return chain === 0 ? 'Click where the wall starts' : `Click the next corner, or ${TYPED} (4.2) · Esc to finish`
    case 'divider':
      return chain === 0 ? 'Click where the division starts, on a wall' : 'Click where it ends'
    case 'calibrate':
      return chain === 0 ? 'Click one end of something you know the length of, such as a wall' : 'Now click its other end'
    case 'room':
      return rectStart ? `Click the opposite corner, or ${TYPED} (4x3) · Esc to cancel` : 'Click the first corner of the room'
    case 'roof':
      return rectStart ? `Click the opposite corner, or ${TYPED} (8x6)` : 'Click a corner of the house to start the roof · overlap sections for an L-shape'
    case 'stairs':
      return rectStart ? 'Click the opposite corner' : `Click a corner of the ${variant === 'open' ? 'open floor' : 'stairwell'}, on the floor it starts from`
    case 'addon':
      return rectStart ? `Click the opposite corner, or ${TYPED} (3x5)` : `Click where the ${variant ?? 'extension'} meets the house`
    case 'window':
    case 'door':
      return `Click a wall to add a ${variant === 'glass' ? 'glass door' : tool} · red means there is no space`
    case 'radiator':
      return 'Click a wall, on the side of the room'
    case 'pv':
    case 'roofWindow':
    case 'dormer':
      return `Click a roof slope to place ${tool === 'pv' ? 'solar panels' : tool === 'dormer' ? 'the dormer' : 'the window'} · red means it does not fit`
    case 'heatSource':
    case 'device':
      return `Click in a room to place the ${(activeAddItem(tool, variant)?.label ?? 'device').toLowerCase()}`
    case 'obstacle':
      return `Click in the garden to place the ${variant === 'tree' ? 'tree' : 'building'}`
    default:
      if (several) return 'Drag to move them all · Shift+click adds or removes one'
      if (editRoof) return 'Click a part of the roof to change it, drag to move it · Esc to go back'
      return view === 'plan' ? 'Click to select · drag to move · drag empty space to pan' : 'Click to select · drag to move · drag empty space to turn, scroll to zoom'
  }
}

export function Hud() {
  const building = useStore((s) => s.screen === 'build')
  // The year has no timeline, so say which moment the house shows.
  const yearShown = useStore((s) => s.resultsPeriod === 'annual')
  const now = useNow()
  const tool = useStore((s) => s.tool)
  const editRoofHint = useStore((s) => s.editRoof)
  const view = useStore((s) => s.view)
  const setpoint = useStore((s) => s.house.simulation.setpoint)
  const variant = useStore((s) => s.variant)
  const several = useStore((s) => s.group.length > 1)
  const dimensions = useStore((s) => s.dimensions)
  const setDimensions = useStore((s) => s.setDimensions)
  const { cursor, chain, rectStart, typed, calibration: calibrating } = useToolState()
  const sim = useSimulation()
  const cutaway = useStore((s) => s.cutaway)
  const setCutaway = useStore((s) => s.setCutaway)
  const hasNeighbour = useStore((s) => s.house.walls.some((w) => w.exposure === 'neighbour'))
  const hasUnheated = useStore((s) => s.house.walls.some((w) => w.exposure === 'unheated'))
  const hasSoil = useStore((s) => s.house.walls.some((w) => w.exposure === 'ground'))
  const boundaryKinds = [...(hasSoil ? (['ground'] as const) : []), ...(hasNeighbour ? (['neighbour'] as const) : []), ...(hasUnheated ? (['unheated'] as const) : [])]
  return (
    <>
      {(!building || boundaryKinds.length > 0) && <div className={`hud hud--legend ${building ? 'hud--legend-walls' : ''}`}>
        {!building && (
          <>
            <div className="hud__title">
              Room temperature
              {yearShown && <small>{now} of the 48 h</small>}
            </div>
            <div className="temp-scale" style={{ background: gradient }} />
            <div className="temp-scale__labels">
              <span>{setpoint - TEMP_RANGE}°</span>
              <span>{setpoint}°</span>
              <span>{setpoint + TEMP_RANGE}°</span>
            </div>
          </>
        )}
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
      </div>}
      {building && <div className="hud-bottom">
        <BuildSummary />
        <div className="hud hud--hint">
          {typed ? <span className="typed">{typed.replace('x', ' × ')} m<small>Enter to place</small></span> : calibrating ? <span>Type how long that line is in reality</span> : <span>{hintFor(tool, variant, chain, rectStart, view, editRoofHint, several)}</span>}
        </div>
      </div>}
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
      {view === 'plan' && (
        <div className="hud hud--walls">
          <button className={`hud-toggle ${dimensions ? 'is-on' : ''}`} aria-pressed={dimensions} onClick={() => setDimensions(!dimensions)}>
            <Ruler size={13} /> Sizes
          </button>
        </div>
      )}
      {building && <div className="hud hud--coords">
        {cursor ? `x ${cursor.x.toFixed(2)}  y ${cursor.y.toFixed(2)} m` : `${sim.zones.rooms.length} room${sim.zones.rooms.length === 1 ? '' : 's'}`}
      </div>}
      <Calibration />
      <FloorPicker />
      <Compass />
    </>
  )
}

/** Floor switcher. In 3D the active floor and everything below it is shown. */
function FloorPicker() {
  const building = useStore((s) => s.screen === 'build')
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
    <div className={`hud hud--floors ${building ? '' : 'hud--floors-up'}`}>
      <div className="hud__title">Floors</div>
      {building && <div className="floor-row-hud">
        <button
          className={`floor-btn floor-btn--roof ${editRoof ? 'is-active' : ''}`}
          onClick={() => setEditRoof(!editRoof)}
          data-tip={editRoof ? 'Back to the top floor' : 'Edit the roof: draw, move and resize roof sections'}
        >
          <RoofIcon size={13} />
          <span className="floor-btn__name">Roof</span>
          <span className="floor-btn__meta">{roofCount}</span>
        </button>
      </div>}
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
      {building && <button className="floor-btn floor-btn--add" onClick={() => addLevel(true)} data-tip="Add a floor on top (copies walls and windows)">
        <Plus size={12} /> Add floor
      </button>}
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

/** After clicking two points on a plan image: ask how far apart they really are. */
function Calibration() {
  const line = useToolState((s) => s.calibration)
  return line ? <CalibrationForm key={`${line.a.x},${line.a.y},${line.b.x},${line.b.y}`} a={line.a} b={line.b} /> : null
}

function CalibrationForm({ a, b }: { a: Vec2; b: Vec2 }) {
  const level = useActiveLevel()
  const update = useStore((s) => s.updateLevel)
  const setTool = useStore((s) => s.setTool)
  const now = Math.hypot(b.x - a.x, b.y - a.y)
  const [text, setText] = useState(now.toFixed(2))
  const real = Number(text.replace(',', '.'))
  const ok = Number.isFinite(real) && real > 0.1 && real < 200
  const apply = () => {
    const u = level.underlay
    if (!ok || !u) return
    const f = real / now
    // The first point stays where it is.
    update(level.id, { underlay: { ...u, scale: u.scale * f, x: a.x + (u.x - a.x) * f, y: a.y + (u.y - a.y) * f } })
    useToolState.setState({ calibration: null })
    setTool('wall')
  }
  return (
    <form
      className="hud calibrate"
      onSubmit={(e) => {
        e.preventDefault()
        apply()
      }}
    >
      <label htmlFor="calibrate-length">How long is this line really?</label>
      <span className="field__input">
        <input id="calibrate-length" autoFocus value={text} inputMode="decimal" onChange={(e) => setText(e.target.value)} onFocus={(e) => e.target.select()} />
        <span className="field__unit">m</span>
      </span>
      <button className="btn btn--primary" disabled={!ok}>
        Set size and draw walls
      </button>
    </form>
  )
}
