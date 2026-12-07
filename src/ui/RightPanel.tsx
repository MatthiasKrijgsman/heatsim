import { AlertTriangle, Flame, Heater, Info, PenLine, Trash2 } from 'lucide-react'
import { useStore } from '../store/useStore'
import { useSimulation, useTimeIndex } from '../store/useSimulation'
import { THERMAL_MASS_PRESETS, WALL_PRESETS } from '../model/defaults'
import { add, scale, sub, wallLength } from '../model/geometry'
import type { HeatSource, Radiator, Wall } from '../model/types'
import { heatPumpCOP, boilerEfficiency, flowTemperature, radiatorOutput } from '../sim/physics'
import { NumberField, Section, SelectField, Segmented, TextField } from './controls'
import { SERIES, tempCSS } from './colors'
import { fmtW } from './format'

export function RightPanel() {
  const tab = useStore((s) => s.panelTab)
  const setTab = useStore((s) => s.setPanelTab)
  return (
    <aside className="panel">
      <div className="panel__tabs">
        <Segmented
          value={tab}
          onChange={setTab}
          options={[
            { value: 'inspector', label: 'Inspector' },
            { value: 'building', label: 'Building' },
            { value: 'simulation', label: 'Climate' },
          ]}
        />
      </div>
      <div className="panel__scroll">
        {tab === 'inspector' && <Inspector />}
        {tab === 'building' && <BuildingTab />}
        {tab === 'simulation' && <ClimateTab />}
      </div>
    </aside>
  )
}

function Inspector() {
  const selection = useStore((s) => s.selection)
  const house = useStore((s) => s.house)
  if (selection?.kind === 'wall') {
    const w = house.walls.find((x) => x.id === selection.id)
    if (w) return <WallInspector wall={w} />
  }
  if (selection?.kind === 'radiator') {
    const r = house.radiators.find((x) => x.id === selection.id)
    if (r) return <RadiatorInspector r={r} />
  }
  if (selection?.kind === 'heatSource') {
    const s = house.heatSources.find((x) => x.id === selection.id)
    if (s) return <HeatSourceInspector src={s} />
  }
  if (selection?.kind === 'room') return <RoomInspector roomKey={selection.id} />
  return <Overview />
}

function Overview() {
  const sim = useSimulation()
  const house = useStore((s) => s.house)
  const select = useStore((s) => s.select)
  const scenario = useStore((s) => s.scenario)
  const t = useTimeIndex()
  const res = scenario === 'on' ? sim.on : sim.off
  return (
    <>
      <Section title={`Rooms · ${sim.zones.rooms.length}`}>
        {sim.zones.rooms.length === 0 && <p className="muted">Closed rooms appear here automatically once walls enclose a space.</p>}
        <div className="list">
          {sim.zones.rooms.map((r, i) => {
            const temp = res ? res.rooms[i][t] : r.setpoint
            return (
              <button key={r.key} className="list__row" onClick={() => select({ kind: 'room', id: r.key })}>
                <span className="swatch" style={{ background: tempCSS(temp, r.setpoint) }} />
                <span className="list__main">{r.name}</span>
                <span className="list__meta">{r.area.toFixed(1)} m²</span>
                <span className="list__value">{temp.toFixed(1)} °C</span>
              </button>
            )
          })}
        </div>
      </Section>
      <Section title="Objects">
        <div className="list">
          {house.heatSources.map((s) => (
            <button key={s.id} className="list__row" onClick={() => select({ kind: 'heatSource', id: s.id })}>
              <Flame size={14} className="list__icon" />
              <span className="list__main">{s.type === 'heatpump' ? 'Heat pump' : 'Gas boiler'}</span>
              <span className="list__value">{(s.capacity / 1000).toFixed(1)} kW</span>
            </button>
          ))}
          <div className="list__row list__row--static">
            <Heater size={14} className="list__icon" />
            <span className="list__main">Radiators</span>
            <span className="list__value">{house.radiators.length}</span>
          </div>
          <div className="list__row list__row--static">
            <PenLine size={14} className="list__icon" />
            <span className="list__main">Walls</span>
            <span className="list__value">{house.walls.length}</span>
          </div>
        </div>
      </Section>
      {sim.warnings.length > 0 && (
        <Section title="Checks">
          <ul className="warnings">
            {sim.warnings.map((w, i) => (
              <li key={i} className={`warnings__item warnings__item--${w.level}`}>
                {w.level === 'warn' ? <AlertTriangle size={14} /> : <Info size={14} />}
                <span>{w.text}</span>
              </li>
            ))}
          </ul>
        </Section>
      )}
      <p className="panel__help">
        Select an object to edit it. Draw with <kbd>W</kbd> walls or <kbd>R</kbd> rooms, add radiators with <kbd>A</kbd> and a heat source with <kbd>H</kbd>.
      </p>
    </>
  )
}

function InspectorHeader({ icon, title, onDelete }: { icon: React.ReactNode; title: string; onDelete?: () => void }) {
  return (
    <div className="inspector__header">
      <span className="inspector__icon">{icon}</span>
      <h2>{title}</h2>
      {onDelete && (
        <button className="icon-btn icon-btn--ghost icon-btn--danger" onClick={onDelete} data-tip="Delete  ⌫" aria-label="Delete">
          <Trash2 size={15} />
        </button>
      )}
    </div>
  )
}

function WallInspector({ wall }: { wall: Wall }) {
  const update = useStore((s) => s.updateWall)
  const updateAll = useStore((s) => s.updateWalls)
  const del = useStore((s) => s.deleteSelection)
  const sim = useSimulation()
  const L = wallLength(wall)
  const contacts = sim.zones.rooms.flatMap((r) => r.exterior.filter((c) => c.wallId === wall.id).map((c) => ({ room: r.name, area: c.area })))
  const extArea = contacts.reduce((a, c) => a + c.area, 0)
  const lossAtMean = extArea * wall.uValue * (useStore.getState().house.simulation.setpoint - useStore.getState().house.simulation.outsideMean)
  const preset = WALL_PRESETS.findIndex((p) => p.uValue === wall.uValue && p.thickness === wall.thickness)
  return (
    <>
      <InspectorHeader icon={<PenLine size={15} />} title="Wall" onDelete={del} />
      <Section title="Geometry">
        <NumberField
          label="Length"
          value={L}
          step={0.05}
          min={0.1}
          unit="m"
          onChange={(v) => {
            const dir = scale(sub(wall.b, wall.a), 1 / (L || 1))
            update(wall.id, { b: add(wall.a, scale(dir, v)) })
          }}
        />
        <NumberField label="Thickness" value={wall.thickness} step={0.01} min={0.05} max={1} unit="m" onChange={(v) => update(wall.id, { thickness: v })} />
      </Section>
      <Section title="Construction">
        <SelectField
          label="Preset"
          value={preset}
          options={[{ value: -1, label: 'Custom' }, ...WALL_PRESETS.map((p, i) => ({ value: i, label: p.label }))]}
          onChange={(i) => i >= 0 && update(wall.id, { uValue: WALL_PRESETS[i].uValue, thickness: WALL_PRESETS[i].thickness })}
        />
        <NumberField label="U-value" value={wall.uValue} step={0.01} min={0.05} max={6} unit="W/m²K" onChange={(v) => update(wall.id, { uValue: v })} />
        <button className="btn btn--subtle" onClick={() => updateAll({ uValue: wall.uValue, thickness: wall.thickness })}>
          Apply to all walls
        </button>
      </Section>
      <Section title="Heat loss">
        <dl className="kv">
          <dt>Exposed to outside</dt>
          <dd>{extArea > 0 ? `${extArea.toFixed(1)} m²` : 'Interior'}</dd>
          {extArea > 0 && (
            <>
              <dt>Loss at mean outside temp</dt>
              <dd>{fmtW(lossAtMean)}</dd>
            </>
          )}
        </dl>
      </Section>
    </>
  )
}

function RadiatorInspector({ r }: { r: Radiator }) {
  const update = useStore((s) => s.updateRadiator)
  const del = useStore((s) => s.deleteSelection)
  const sim = useSimulation()
  const house = useStore((s) => s.house)
  const t = useTimeIndex()
  const room = sim.zones.rooms.find((x) => x.radiatorIds.includes(r.id))
  const src = house.heatSources[0]
  const now = sim.on?.radiators[r.id]?.[t] ?? 0
  const flow = src ? flowTemperature(src, house.simulation.outsideMean, house.simulation.setpoint) : 0
  const atFlow = src ? radiatorOutput(r, flow, src.systemDeltaT, room?.setpoint ?? house.simulation.setpoint) : 0
  return (
    <>
      <InspectorHeader icon={<Heater size={15} />} title="Radiator" onDelete={del} />
      <Section title="Size">
        <NumberField label="Width" value={r.width} step={0.1} min={0.3} max={4} unit="m" onChange={(v) => update(r.id, { width: v })} />
        <NumberField label="Height" value={r.height} step={0.05} min={0.2} max={2} unit="m" onChange={(v) => update(r.id, { height: v })} />
        <NumberField
          label="Rated output"
          value={r.ratedOutput}
          step={50}
          min={100}
          max={10000}
          unit="W"
          hint="Output at ΔT50 (75/65/20 °C), per EN 442"
          onChange={(v) => update(r.id, { ratedOutput: v })}
        />
      </Section>
      <Section title="Performance">
        <dl className="kv">
          <dt>Room</dt>
          <dd>{room?.name ?? <span className="text-warn">Not in a room</span>}</dd>
          <dt>Output at {flow.toFixed(0)} °C flow</dt>
          <dd>{fmtW(atFlow)}</dd>
          <dt>Output now (heating on)</dt>
          <dd>{fmtW(now)}</dd>
        </dl>
      </Section>
    </>
  )
}

function HeatSourceInspector({ src }: { src: HeatSource }) {
  const update = useStore((s) => s.updateHeatSource)
  const del = useStore((s) => s.deleteSelection)
  const sim = useSimulation()
  const t = useTimeIndex()
  const s = useStore((st) => st.house.simulation)
  const on = sim.on
  const flowNow = on?.flowTemp[t] ?? 0
  const outNow = on?.outside[t] ?? s.outsideMean
  const isHP = src.type === 'heatpump'
  const effNow = isHP ? heatPumpCOP(src, flowNow || flowTemperature(src, outNow, s.setpoint), outNow) : boilerEfficiency(src, flowNow - src.systemDeltaT)
  const patch = (p: Partial<HeatSource>) => update(src.id, p)
  return (
    <>
      <InspectorHeader icon={<Flame size={15} />} title={isHP ? 'Heat pump' : 'Gas boiler'} onDelete={del} />
      <Section title="Type">
        <Segmented
          value={src.type}
          onChange={(type) =>
            patch(
              type === 'heatpump'
                ? { type, capacity: 6000, flowTemp: 45, systemDeltaT: 5 }
                : { type, capacity: 24000, flowTemp: 70, systemDeltaT: 15 },
            )
          }
          options={[
            { value: 'heatpump', label: 'Heat pump' },
            { value: 'gasboiler', label: 'Gas boiler' },
          ]}
        />
        <NumberField
          label={isHP ? 'Capacity (A7)' : 'Capacity'}
          value={src.capacity / 1000}
          step={0.5}
          min={0.5}
          max={60}
          unit="kW"
          onChange={(v) => patch({ capacity: v * 1000 })}
        />
        {isHP ? (
          <NumberField
            label="Carnot efficiency"
            value={src.carnotEfficiency}
            step={0.01}
            min={0.2}
            max={0.7}
            hint="Fraction of the theoretical (Carnot) COP the unit achieves; 0.45–0.55 is typical"
            onChange={(v) => patch({ carnotEfficiency: v })}
          />
        ) : (
          <NumberField
            label="Efficiency (non-cond.)"
            value={src.boilerEfficiency * 100}
            step={1}
            min={50}
            max={99}
            unit="%"
            hint="Efficiency at high return temperatures; condensing adds up to ~10 % below 55 °C return"
            onChange={(v) => patch({ boilerEfficiency: v / 100 })}
          />
        )}
      </Section>
      <Section title="Flow temperature">
        <Segmented
          size="sm"
          value={src.flowControl}
          onChange={(flowControl) => patch({ flowControl })}
          options={[
            { value: 'weather', label: 'Weather compensated' },
            { value: 'fixed', label: 'Fixed' },
          ]}
        />
        <NumberField
          label={src.flowControl === 'fixed' ? 'Flow temp' : 'Design flow temp'}
          value={src.flowTemp}
          step={1}
          min={25}
          max={85}
          unit="°C"
          onChange={(v) => patch({ flowTemp: v })}
        />
        {src.flowControl === 'weather' && (
          <NumberField label="At outside temp" value={src.designOutsideTemp} step={1} min={-30} max={10} unit="°C" onChange={(v) => patch({ designOutsideTemp: v })} />
        )}
        <NumberField label="Flow–return ΔT" value={src.systemDeltaT} step={1} min={2} max={25} unit="K" onChange={(v) => patch({ systemDeltaT: v })} />
      </Section>
      <Section title="At playhead (heating on)">
        <dl className="kv">
          <dt>Outside</dt>
          <dd>{outNow.toFixed(1)} °C</dd>
          <dt>Flow temperature</dt>
          <dd>{flowNow > 0 ? `${flowNow.toFixed(1)} °C` : '—'}</dd>
          <dt>Heat delivered</dt>
          <dd>{fmtW(on?.heat[t] ?? 0)}</dd>
          <dt>{isHP ? 'COP' : 'Efficiency'}</dt>
          <dd>{isHP ? effNow.toFixed(2) : `${(effNow * 100).toFixed(0)} %`}</dd>
        </dl>
      </Section>
    </>
  )
}

function RoomInspector({ roomKey }: { roomKey: string }) {
  const sim = useSimulation()
  const house = useStore((s) => s.house)
  const upsert = useStore((s) => s.upsertRoomTag)
  const t = useTimeIndex()
  const room = sim.zones.rooms.find((r) => r.key === roomKey)
  if (!room) return <p className="muted pad">This room no longer exists.</p>
  const i = room.index
  const loss = sim.losses[i]
  const tag = house.roomTags.find((x) => x.id === room.tagId)
  const save = (p: { name?: string; setpoint?: number | undefined }) =>
    upsert({ position: tag?.position ?? room.label, name: tag?.name ?? room.name, setpoint: tag?.setpoint, ...p }, tag?.id)
  const parts = [
    { label: 'Walls', value: loss.walls, color: SERIES[0] },
    { label: 'Roof', value: loss.roof, color: SERIES[1] },
    { label: 'Floor', value: loss.floor, color: SERIES[2] },
    { label: 'Ventilation', value: loss.ventilation, color: SERIES[3] },
  ]
  const total = Math.max(1, loss.total)
  const custom = tag?.setpoint !== undefined
  const ok = loss.radiatorCapacity >= loss.total * 0.98
  return (
    <>
      <InspectorHeader icon={<span className="swatch" style={{ background: tempCSS(sim.on?.rooms[i][t] ?? room.setpoint, room.setpoint) }} />} title={room.name} />
      <Section title="Room">
        <TextField label="Name" value={room.name} onChange={(name) => save({ name })} />
        <label className="field field--check">
          <span className="field__label">Own setpoint</span>
          <input type="checkbox" checked={custom} onChange={(e) => save({ setpoint: e.target.checked ? house.simulation.setpoint : undefined })} />
        </label>
        {custom && <NumberField label="Setpoint" value={room.setpoint} step={0.5} min={5} max={30} unit="°C" onChange={(v) => save({ setpoint: v })} />}
        <dl className="kv">
          <dt>Floor area</dt>
          <dd>{room.area.toFixed(1)} m²</dd>
          <dt>Volume</dt>
          <dd>{room.volume.toFixed(1)} m³</dd>
          <dt>Exterior wall</dt>
          <dd>{room.exterior.reduce((a, c) => a + c.area, 0).toFixed(1)} m²</dd>
        </dl>
      </Section>
      <Section title={`Heat loss · ${fmtW(loss.total)}`}>
        <div className="stackbar" role="img" aria-label="Heat loss breakdown">
          {parts.map((p) => (
            <span key={p.label} style={{ width: `${(Math.max(0, p.value) / total) * 100}%`, background: p.color }} title={`${p.label}: ${fmtW(p.value)}`} />
          ))}
        </div>
        <dl className="kv kv--legend">
          {parts.map((p) => (
            <div key={p.label} className="kv__row">
              <dt>
                <span className="swatch swatch--sm" style={{ background: p.color }} />
                {p.label}
              </dt>
              <dd>{fmtW(p.value)}</dd>
            </div>
          ))}
        </dl>
        <p className="muted small">At {house.simulation.outsideMean} °C outside (daily mean) and {room.setpoint} °C inside.</p>
      </Section>
      <Section title="Heating">
        <dl className="kv">
          <dt>Radiators</dt>
          <dd>{room.radiatorIds.length}</dd>
          <dt>Radiator capacity</dt>
          <dd className={ok ? '' : 'text-warn'}>
            {fmtW(loss.radiatorCapacity)} {ok ? '' : '· undersized'}
          </dd>
          <dt>Now · heating on</dt>
          <dd>{sim.on ? `${sim.on.rooms[i][t].toFixed(1)} °C` : '—'}</dd>
          <dt>Now · heating off</dt>
          <dd>{sim.off ? `${sim.off.rooms[i][t].toFixed(1)} °C` : '—'}</dd>
        </dl>
      </Section>
    </>
  )
}

function BuildingTab() {
  const b = useStore((s) => s.house.building)
  const update = useStore((s) => s.updateBuilding)
  const sim = useSimulation()
  const preset = WALL_PRESETS.findIndex((p) => p.uValue === b.newWallU && p.thickness === b.newWallThickness)
  return (
    <>
      <Section title="Envelope">
        <NumberField label="Wall height" value={b.wallHeight} step={0.1} min={2} max={6} unit="m" onChange={(v) => update({ wallHeight: v })} />
        <NumberField label="Roof U-value" value={b.roofU} step={0.01} min={0.05} max={5} unit="W/m²K" onChange={(v) => update({ roofU: v })} />
        <NumberField label="Floor U-value" value={b.floorU} step={0.01} min={0.05} max={5} unit="W/m²K" onChange={(v) => update({ floorU: v })} />
        <NumberField
          label="Air changes"
          value={b.airChanges}
          step={0.05}
          min={0}
          max={5}
          unit="1/h"
          hint="Infiltration + ventilation air changes per hour"
          onChange={(v) => update({ airChanges: v })}
        />
      </Section>
      <Section title="Thermal behaviour">
        <SelectField
          label="Thermal mass"
          value={THERMAL_MASS_PRESETS.some((p) => p.value === b.thermalMass) ? b.thermalMass : -1}
          options={[...THERMAL_MASS_PRESETS.map((p) => ({ value: p.value, label: `${p.label} · ${p.value} kJ/m²K` })), { value: -1, label: 'Custom' }]}
          onChange={(v) => v > 0 && update({ thermalMass: v })}
        />
        <NumberField label="Heat capacity" value={b.thermalMass} step={5} min={20} max={600} unit="kJ/m²K" onChange={(v) => update({ thermalMass: v })} />
        <NumberField label="Internal gains" value={b.internalGains} step={0.5} min={0} max={30} unit="W/m²" onChange={(v) => update({ internalGains: v })} />
      </Section>
      <Section title="New walls">
        <SelectField
          label="Preset"
          value={preset}
          options={[{ value: -1, label: 'Custom' }, ...WALL_PRESETS.map((p, i) => ({ value: i, label: p.label }))]}
          onChange={(i) => i >= 0 && update({ newWallU: WALL_PRESETS[i].uValue, newWallThickness: WALL_PRESETS[i].thickness })}
        />
        <NumberField label="Thickness" value={b.newWallThickness} step={0.01} min={0.05} max={1} unit="m" onChange={(v) => update({ newWallThickness: v })} />
        <NumberField label="U-value" value={b.newWallU} step={0.01} min={0.05} max={6} unit="W/m²K" onChange={(v) => update({ newWallU: v })} />
      </Section>
      <Section title="Summary">
        <dl className="kv">
          <dt>Heated floor area</dt>
          <dd>{sim.zones.rooms.reduce((a, r) => a + r.area, 0).toFixed(1)} m²</dd>
          <dt>Heat loss coefficient</dt>
          <dd>{sim.hlc.toFixed(0)} W/K</dd>
        </dl>
      </Section>
    </>
  )
}

function ClimateTab() {
  const s = useStore((st) => st.house.simulation)
  const update = useStore((st) => st.updateSimulation)
  return (
    <>
      <Section title="Outside">
        <NumberField label="Mean temperature" value={s.outsideMean} step={0.5} min={-30} max={25} unit="°C" onChange={(v) => update({ outsideMean: v })} />
        <NumberField
          label="Day/night swing"
          value={s.outsideSwing}
          step={0.5}
          min={0}
          max={15}
          unit="± K"
          hint="Coldest around 04:00, warmest around 16:00"
          onChange={(v) => update({ outsideSwing: v })}
        />
        <NumberField label="Ground temperature" value={s.groundTemp} step={0.5} min={-5} max={20} unit="°C" onChange={(v) => update({ groundTemp: v })} />
      </Section>
      <Section title="Indoor">
        <NumberField
          label="Thermostat setpoint"
          value={s.setpoint}
          step={0.5}
          min={10}
          max={28}
          unit="°C"
          hint="Also the starting temperature of every room"
          onChange={(v) => update({ setpoint: v })}
        />
      </Section>
      <Section title="Run">
        <NumberField label="Duration" value={s.durationHours} step={6} min={6} max={336} unit="h" onChange={(v) => update({ durationHours: v })} />
      </Section>
      <Section title="Energy prices">
        <NumberField label="Electricity" value={s.electricityPrice} step={0.01} min={0} max={2} unit="€/kWh" onChange={(v) => update({ electricityPrice: v })} />
        <NumberField label="Gas" value={s.gasPrice} step={0.01} min={0} max={2} unit="€/kWh" onChange={(v) => update({ gasPrice: v })} />
      </Section>
    </>
  )
}
