import { useStore } from '../store/useStore'
import { useSimulation, useTimeIndex } from '../store/useSimulation'
import { DEVICE_LABELS, HEAT_SOURCES } from '../model/defaults'
import { tempCSS } from '../ui/colors'
import { wallLength } from '../model/geometry'
import { Anchor } from './overlay'
import { useToolState } from './ToolLayer'
import { useLevelViews, useRoofVisible } from './display'

/** DOM labels drawn over the canvas: room names + temperatures, heat source tag, drawing measurements. */
export function SceneOverlay() {
  const sim = useSimulation()
  const scenario = useStore((s) => s.scenario)
  const tool = useStore((s) => s.tool)
  const select = useStore((s) => s.select)
  const selection = useStore((s) => s.selection)
  const sources = useStore((s) => s.house.heatSources)
  const devices = useStore((s) => s.house.devices)
  const walls = useStore((s) => s.house.walls)
  const sizes = useStore((s) => s.dimensions && s.view === 'plan')
  const measure = useToolState((s) => s.measure)
  const t = useTimeIndex()
  const views = useLevelViews()
  const outer = new Set(sim.zones.rooms.flatMap((r) => r.exterior.map((c) => c.id)))
  const active = views.find((v) => v.active)
  const visible = new Map(views.map((v) => [v.level.id, v]))
  // Build shows the temperature each room is set to; Results what it is at the playhead.
  const building = useStore((s) => s.screen === 'build')
  const res = building ? null : scenario === 'on' ? sim.on : sim.off
  const running = !building && scenario === 'on'
  const heating = running && (sim.on?.heat[t] ?? 0) > 1
  // With the roof drawn (full walls, whole house) the room labels would float over it.
  const roofShown = useRoofVisible()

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
              style={{ pointerEvents: building && tool === 'select' ? 'auto' : 'none' }}
              onClick={() => select({ kind: 'room', id: r.key })}
            >
              <span className="room-label__dot" style={{ background: tempCSS(temp, r.setpoint) }} />
              <span className="room-label__name">{r.name}</span>
              {r.ufh && <span className="badge">{r.ufh.surface === 'floor' ? 'Floor' : r.ufh.surface === 'wall' ? 'Wall' : 'Ceiling'} heating</span>}
              <span className="room-label__temp">{building && !r.heated ? 'unheated' : `${temp.toFixed(1)}°`}</span>
            </button>
          </Anchor>
        )
      })}
      {sources.filter((s) => active && s.levelId === active.level.id).map((s) => (
        <Anchor key={s.id} position={[s.position.x, visible.get(s.levelId)!.elevation + 1.4, s.position.y]}>
          <div className={`tag-pill ${heating ? 'tag-pill--warm' : ''}`}>{HEAT_SOURCES[s.type].label}</div>
        </Anchor>
      ))}
      {devices.filter((d) => active && !roofShown && d.levelId === active.level.id).map((d) => (
        <Anchor key={d.id} position={[d.position.x, active!.elevation + (d.kind === 'tank' ? 1.9 : 1.4), d.position.y]}>
          <div className={`tag-pill ${running && Math.abs(sim.on?.devices[d.id]?.[t] ?? 0) > 1 ? (d.kind === 'airco' && (sim.on?.cooling[t] ?? 0) > 1 ? 'tag-pill--cool' : 'tag-pill--warm') : ''}`}>{DEVICE_LABELS[d.kind]}</div>
        </Anchor>
      ))}
      {sizes &&
        active &&
        walls
          .filter((w) => w.levelId === active.level.id && !w.open && wallLength(w) >= 0.8)
          .map((w) => {
            // Beside the wall and along it, so labels stay clear of the line itself.
            let a = (Math.atan2(w.b.y - w.a.y, w.b.x - w.a.x) * 180) / Math.PI
            if (a > 90 || a <= -90) a += a > 90 ? -180 : 180
            // Inner walls carry it near one end, where room names don't reach.
            const f = outer.has(w.id) ? 0.5 : Math.min(0.5, 0.55 / wallLength(w) + 0.06)
            return (
              <Anchor key={w.id} position={[w.a.x + (w.b.x - w.a.x) * f, active.elevation + active.displayHeight, w.a.y + (w.b.y - w.a.y) * f]}>
                <div className="wall-size" style={{ transform: `rotate(${a}deg) translateY(-11px)` }}>
                  {wallLength(w).toFixed(2)}
                </div>
              </Anchor>
            )
          })}
      {measure && (
        <Anchor position={measure.position}>
          <div className="measure">{measure.text}</div>
        </Anchor>
      )}
    </div>
  )
}
