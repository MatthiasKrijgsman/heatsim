import { useStore } from '../store/useStore'
import { useSimulation, useTimeIndex } from '../store/useSimulation'
import { tempCSS } from '../ui/colors'
import { Anchor } from './overlay'
import { useToolState } from './ToolLayer'
import { useLevelViews } from './display'
import { roofShape } from '../model/roof'

/** DOM labels drawn over the canvas: room names + temperatures, heat source tag, drawing measurements. */
export function SceneOverlay() {
  const sim = useSimulation()
  const scenario = useStore((s) => s.scenario)
  const tool = useStore((s) => s.tool)
  const select = useStore((s) => s.select)
  const selection = useStore((s) => s.selection)
  const sources = useStore((s) => s.house.heatSources)
  const measure = useToolState((s) => s.measure)
  const t = useTimeIndex()
  const views = useLevelViews()
  const active = views.find((v) => v.active)
  const visible = new Map(views.map((v) => [v.level.id, v]))
  const res = scenario === 'on' ? sim.on : sim.off
  const heating = scenario === 'on' && (sim.on?.heat[t] ?? 0) > 1
  // With the roof drawn (full walls, whole house) the room labels would float over it.
  const house = useStore((s) => s.house)
  const view = useStore((s) => s.view)
  const cutaway = useStore((s) => s.cutaway)
  const roofShown = view === '3d' && !cutaway && active?.index === house.levels.length - 1 && !!roofShape(house)

  return (
    <div className="scene-overlay">
      {sim.zones.rooms.map((r, i) => {
        // Only the floor being edited gets labels; lower floors would clutter the view.
        if (!active || r.levelId !== active.level.id || roofShown) return null
        const temp = res ? res.rooms[i][t] : r.setpoint
        const sel = selection?.kind === 'room' && selection.id === r.key
        return (
          <Anchor key={r.key} position={[r.label.x, active.elevation + 0.05, r.label.y]}>
            <button
              className={`room-label ${sel ? 'room-label--selected' : ''}`}
              style={{ pointerEvents: tool === 'select' ? 'auto' : 'none' }}
              onClick={() => select({ kind: 'room', id: r.key })}
            >
              <span className="room-label__dot" style={{ background: tempCSS(temp, r.setpoint) }} />
              <span className="room-label__name">{r.name}</span>
              {r.ufh && <span className="badge">UFH</span>}
              <span className="room-label__temp">{temp.toFixed(1)}°</span>
            </button>
          </Anchor>
        )
      })}
      {sources.filter((s) => active && s.levelId === active.level.id).map((s) => (
        <Anchor key={s.id} position={[s.position.x, visible.get(s.levelId)!.elevation + (s.type === 'heatpump' ? 1.4 : 1.25), s.position.y]}>
          <div className={`tag-pill ${heating ? 'tag-pill--warm' : ''}`}>{s.type === 'heatpump' ? 'Heat pump' : 'Gas boiler'}</div>
        </Anchor>
      ))}
      {measure && (
        <Anchor position={measure.position}>
          <div className="measure">{measure.text}</div>
        </Anchor>
      )}
    </div>
  )
}
