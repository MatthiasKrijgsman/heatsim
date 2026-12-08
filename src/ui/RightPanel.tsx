import { useRef, useState } from 'react'
import { AlertTriangle, AppWindow, BatteryCharging, SolarPanel, Check, ClipboardPaste, Copy, DoorOpen, Flame, Heater, Info, Layers, PenLine, Plus, Trash2 } from 'lucide-react'
import { useActiveLevel, useStore } from '../store/useStore'
import { useSimulation, useTimeIndex } from '../store/useSimulation'
import { DEFAULT_UFH, DOOR_PRESETS, FLOOR_COVERINGS, THERMAL_MASS_PRESETS, VENTILATION_PRESETS, WALL_PRESETS, WINDOW_PRESETS } from '../model/defaults'
import { add, clampOpeningOffset, scale, sub, wallLength } from '../model/geometry'
import { compassLabel, planAzimuth } from '../sim/solar'
import { fmtM3, gasM3, gasPricePerKwh } from '../model/gas'
import { CLIMATE_PROFILES, typicalMonth } from '../sim/climate'
import { WeatherCard, WeatherLoader } from './WeatherSection'
import { eavesFor, normRect, roofShapes, sectionShape } from '../model/roof'
import { MODULE, pvLayout, roofGeometry } from '../model/roofGeometry'
import { useAnnualStore } from '../store/useAnnual'
import type { HeatSource, Opening, PvArray, Radiator, RoofEndKey, RoofSection as RoofSectionModel, UnderfloorSettings, VentilationType, Wall } from '../model/types'
import { exteriorWallU, type Room } from '../sim/zones'
import { heatPumpCOP, boilerEfficiency, flowTemperature, radiatorOutput } from '../sim/physics'
import { NumberField, Section, SelectField, Segmented, TextField } from './controls'
import { SERIES, SERIES_OTHER, tempCSS } from './colors'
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
  if (selection?.kind === 'opening') {
    const o = house.openings.find((x) => x.id === selection.id)
    const w = o && house.walls.find((x) => x.id === o.wallId)
    if (o && w) return <OpeningInspector opening={o} wall={w} />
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
  if (selection?.kind === 'roof') {
    const r = house.roofs.find((x) => x.id === selection.id)
    if (r) return <RoofInspector section={r} />
  }
  if (selection?.kind === 'pv') {
    const a = house.pvArrays.find((x) => x.id === selection.id)
    if (a) return <PvInspector array={a} />
  }
  if (selection?.kind === 'roofEnd') {
    const [roofId, key] = selection.id.split(':') as [string, RoofEndKey]
    const r = house.roofs.find((x) => x.id === roofId)
    if (r) return <RoofEndInspector section={r} endKey={key} />
  }
  return <Overview />
}

function Overview() {
  const sim = useSimulation()
  const house = useStore((s) => s.house)
  const select = useStore((s) => s.select)
  const scenario = useStore((s) => s.scenario)
  const t = useTimeIndex()
  const setActiveLevel = useStore((s) => s.setActiveLevel)
  const res = scenario === 'on' ? sim.on : sim.off
  const multi = house.levels.length > 1
  return (
    <>
      <Section title={`Rooms · ${sim.zones.rooms.length}`}>
        {sim.zones.rooms.length === 0 && <p className="muted">Closed rooms appear here automatically once walls enclose a space.</p>}
        {[...house.levels].reverse().map((level) => {
          const rooms = sim.zones.rooms.filter((r) => r.levelId === level.id)
          if (!rooms.length) return null
          return (
            <div key={level.id} className="list">
              {multi && <div className="list__group">{level.name}</div>}
              {rooms.map((r) => {
                const temp = res ? res.rooms[r.index][t] : r.setpoint
                return (
                  <button
                    key={r.key}
                    className="list__row"
                    onClick={() => {
                      setActiveLevel(r.levelId)
                      select({ kind: 'room', id: r.key })
                    }}
                  >
                    <span className="swatch" style={{ background: tempCSS(temp, r.setpoint) }} />
                    <span className="list__main">
                      {r.name}
                      {r.ufh && <span className="badge">UFH</span>}
                    </span>
                    <span className="list__meta">{r.area.toFixed(1)} m²</span>
                    <span className="list__value">{temp.toFixed(1)} °C</span>
                  </button>
                )
              })}
            </div>
          )
        })}
      </Section>
      <Section title="Objects">
        <div className="list">
          {house.heatSources.map((s) => (
            <button
              key={s.id}
              className="list__row"
              onClick={() => {
                setActiveLevel(s.levelId)
                select({ kind: 'heatSource', id: s.id })
              }}
            >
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
          {house.battery.enabled && (
            <div className="list__row list__row--static">
              <BatteryCharging size={14} className="list__icon" />
              <span className="list__main">Home battery</span>
              <span className="list__value">{house.battery.capacityKwh} kWh</span>
            </div>
          )}
          {house.pvArrays.length > 0 && (
            <div className="list__row list__row--static">
              <SolarPanel size={14} className="list__icon" />
              <span className="list__main">Solar panels</span>
              <span className="list__value">{sim.pvKwp.toFixed(1)} kWp</span>
            </div>
          )}
          <div className="list__row list__row--static">
            <AppWindow size={14} className="list__icon" />
            <span className="list__main">Windows</span>
            <span className="list__value">{house.openings.filter((o) => o.kind === 'window').length}</span>
          </div>
          <div className="list__row list__row--static">
            <DoorOpen size={14} className="list__icon" />
            <span className="list__main">Doors</span>
            <span className="list__value">{house.openings.filter((o) => o.kind === 'door').length}</span>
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
        Select an object to edit it. Draw with <kbd>W</kbd> walls or <kbd>R</kbd> rooms, cut <kbd>N</kbd> windows and <kbd>D</kbd> doors into walls, add radiators with <kbd>A</kbd> and a heat source with <kbd>H</kbd>. Switch floors in the viewport's floor picker.
      </p>
    </>
  )
}

function InspectorHeader({
  icon,
  title,
  onDelete,
  actions,
}: {
  icon: React.ReactNode
  title: string
  onDelete?: () => void
  actions?: React.ReactNode
}) {
  return (
    <div className="inspector__header">
      <span className="inspector__icon">{icon}</span>
      <h2>{title}</h2>
      {actions}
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
  const allOpenings = useStore((s) => s.house.openings)
  const openings = allOpenings.filter((o) => o.wallId === wall.id)
  const select = useStore((s) => s.select)
  const contacts = sim.zones.rooms.flatMap((r) => r.exterior.filter((c) => c.id === wall.id).map((c) => ({ room: r.name, area: c.area })))
  const extArea = contacts.reduce((a, c) => a + c.area, 0)
  const simSettings = useStore((st) => st.house.simulation)
  const otherTemp =
    wall.exposure === 'neighbour' ? simSettings.neighbourTemp : wall.exposure === 'unheated' ? simSettings.unheatedTemp : simSettings.outsideMean
  const lossAtMean = extArea * wall.uValue * (simSettings.setpoint - otherTemp)
  const sideLabel =
    wall.exposure === 'neighbour' ? 'Solid wall shared with neighbour' : wall.exposure === 'unheated' ? 'Solid wall facing unheated space' : 'Solid wall exposed to outside'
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
      <Section title="Other side">
        <Segmented
          size="sm"
          value={wall.exposure}
          onChange={(exposure) => update(wall.id, { exposure })}
          options={[
            { value: 'outside', label: 'Outside', title: 'Outside air' },
            { value: 'neighbour', label: 'Neighbour', title: 'A heated neighbouring dwelling (party wall)' },
            { value: 'unheated', label: 'Unheated', title: 'An unheated space such as a stairwell or garage' },
          ]}
        />
        <p className="muted small">Only matters where the wall is on the edge of the building. Interior walls between your own rooms are detected automatically.</p>
      </Section>
      <Section title="Construction">
        <SelectField
          label="Preset"
          value={preset}
          options={[{ value: -1, label: 'Custom' }, ...WALL_PRESETS.map((p, i) => ({ value: i, label: p.label }))]}
          onChange={(i) => i >= 0 && update(wall.id, { uValue: WALL_PRESETS[i].uValue, thickness: WALL_PRESETS[i].thickness })}
        />
        <NumberField label="U-value" value={wall.uValue} step={0.01} min={0.05} max={6} unit="W/m²K" onChange={(v) => update(wall.id, { uValue: v })} />
        <button className="btn btn--subtle" onClick={() => updateAll(wall.levelId, { uValue: wall.uValue, thickness: wall.thickness })}>
          Apply to all walls on this floor
        </button>
      </Section>
      {openings.length > 0 && (
        <Section title={`Openings · ${openings.length}`}>
          <div className="list">
            {openings.map((o) => (
              <button key={o.id} className="list__row" onClick={() => select({ kind: 'opening', id: o.id })}>
                {o.kind === 'window' ? <AppWindow size={14} className="list__icon" /> : <DoorOpen size={14} className="list__icon" />}
                <span className="list__main">{o.kind === 'window' ? 'Window' : 'Door'}</span>
                <span className="list__meta">
                  {o.width.toFixed(2)} × {o.height.toFixed(2)} m
                </span>
                <span className="list__value">U {o.uValue}</span>
              </button>
            ))}
          </div>
        </Section>
      )}
      <Section title="Heat loss">
        <dl className="kv">
          <dt>{sideLabel}</dt>
          <dd>{extArea > 0 ? `${extArea.toFixed(1)} m²` : 'Interior'}</dd>
          {extArea > 0 && (
            <>
              <dt>Loss at {otherTemp} °C on the other side</dt>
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
  const copyRadiator = useStore((s) => s.copyRadiator)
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
      <InspectorHeader icon={<Heater size={15} />} title="Radiator" onDelete={del} actions={<CopyButton onCopy={() => copyRadiator(r.id)} />} />
      <RadiatorClipboard r={r} />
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
  const hasUfh = sim.zones.rooms.some((r) => r.ufh)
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
        {hasUfh && (
          <NumberField
            label="Underfloor max flow"
            value={src.ufhMaxFlow}
            step={1}
            min={25}
            max={55}
            unit="°C"
            hint="Mixing valve: underfloor loops never get water hotter than this, even when radiators run hotter"
            onChange={(v) => patch({ ufhMaxFlow: v })}
          />
        )}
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
          {!isHP && (
            <>
              <dt>Gas use</dt>
              <dd>
                {fmtM3(gasM3((on?.input[t] ?? 0) / 1000, s))}/h · {fmtW(on?.input[t] ?? 0)}
              </dd>
            </>
          )}
        </dl>
        {!isHP && (
          <p className="muted small">
            €{s.gasPricePerM3.toFixed(2)}/m³ at {s.gasKwhPerM3} kWh/m³ = €{gasPricePerKwh(s).toFixed(3)} per kWh of gas.
          </p>
        )}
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
  const save = (p: { name?: string; setpoint?: number | undefined; ufh?: UnderfloorSettings }) =>
    upsert(
      {
        levelId: room.levelId,
        position: tag?.position ?? room.label,
        name: tag?.name ?? room.name,
        setpoint: tag?.setpoint,
        ufh: tag?.ufh,
        ...p,
      },
      tag?.id,
    )
  const parts = [
    { label: 'Walls', value: loss.walls, color: SERIES[0] },
    { label: 'Windows', value: loss.windows, color: SERIES[1] },
    { label: 'Doors', value: loss.doors, color: SERIES[2] },
    { label: 'Roof', value: loss.roof, color: SERIES[3] },
    { label: 'Floor', value: loss.floor, color: SERIES[4] },
    { label: 'Infiltration', value: loss.infiltration, color: SERIES[5] },
    { label: 'Ventilation', value: loss.ventilation, color: SERIES[6] },
    { label: 'Neighbours & unheated', value: loss.adjacent, color: SERIES[7] },
    { label: 'To cooler rooms', value: Math.max(0, loss.neighbors), color: SERIES_OTHER },
  ].filter((p) => p.value > 0.5)
  const levelName = house.levels.find((l) => l.id === room.levelId)?.name
  const total = Math.max(1, loss.total)
  const custom = tag?.setpoint !== undefined
  const ok = loss.radiatorCapacity + loss.ufhCapacity >= loss.total * 0.98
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
          {house.levels.length > 1 && (
            <>
              <dt>Floor</dt>
              <dd>{levelName}</dd>
            </>
          )}
          <dt>Floor area</dt>
          <dd>{room.area.toFixed(1)} m²</dd>
          <dt>Volume</dt>
          <dd>{room.volume.toFixed(1)} m³</dd>
          <dt>Exterior wall</dt>
          <dd>{room.exterior.filter((c) => c.kind === 'wall').reduce((a, c) => a + c.area, 0).toFixed(1)} m²</dd>
          <dt>Windows · doors</dt>
          <dd>
            {room.exterior.filter((c) => c.kind === 'window').reduce((a, c) => a + c.area, 0).toFixed(1)} ·{' '}
            {room.exterior.filter((c) => c.kind === 'door').reduce((a, c) => a + c.area, 0).toFixed(1)} m²
          </dd>
          <dt>Roof · exposed floor</dt>
          <dd>
            {room.roofArea.toFixed(1)} · {(room.groundArea + room.exposedFloorArea).toFixed(1)} m²
          </dd>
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
        <p className="muted small">
          At {house.simulation.outsideMean} °C outside (daily mean) and {room.setpoint} °C inside.
          {loss.recovered > 0.5 && ` Heat recovery keeps ${fmtW(loss.recovered)} in.`}
        </p>
      </Section>
      <UnderfloorSection room={room} tagUfh={tag?.ufh} onChange={(ufh) => save({ ufh })} />
      <Section title="Heating">
        <dl className="kv">
          <dt>Radiators</dt>
          <dd>{room.radiatorIds.length}</dd>
          <dt>Solar gains, average</dt>
          <dd>{fmtW(sim.solarByRoom[i] ?? 0)}</dd>
          <dt>{room.ufh ? 'Heating capacity' : 'Radiator capacity'}</dt>
          <dd className={ok ? '' : 'text-warn'}>
            {fmtW(loss.radiatorCapacity + loss.ufhCapacity)} {ok ? '' : '· undersized'}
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
      <FloorsSection />
      <BoundariesSection />
      <RoofSection />
      <Section title="Envelope">
        <NumberField label="Roof U-value" value={b.roofU} step={0.01} min={0.05} max={5} unit="W/m²K" onChange={(v) => update({ roofU: v })} />
        <NumberField
          label="Floor U-value"
          value={b.floorU}
          step={0.01}
          min={0.05}
          max={5}
          unit="W/m²K"
          hint="Ground floor to ground, and upper floors that overhang outside air"
          onChange={(v) => update({ floorU: v })}
        />
        <NumberField
          label="Between floors"
          value={b.interFloorU}
          step={0.05}
          min={0.1}
          max={5}
          unit="W/m²K"
          hint="Ceiling/floor between a room and the room above it"
          onChange={(v) => update({ interFloorU: v })}
        />
      </Section>
      <VentilationSection />
      <BatterySection />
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
      <SiteSection />
      <ClimateDataSection />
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
        <ScheduleEditor />
      </Section>
      <Section title="Neighbours">
        <NumberField
          label="Heated neighbours"
          value={s.neighbourTemp}
          step={0.5}
          min={5}
          max={25}
          unit="°C"
          hint="Assumed temperature of neighbouring dwellings behind party walls, floors and ceilings"
          onChange={(v) => update({ neighbourTemp: v })}
        />
        <NumberField
          label="Unheated spaces"
          value={s.unheatedTemp}
          step={0.5}
          min={-10}
          max={20}
          unit="°C"
          hint="Assumed temperature of unheated stairwells, garages, crawl spaces and lofts"
          onChange={(v) => update({ unheatedTemp: v })}
        />
      </Section>
      <Section title="Run">
        <NumberField label="Duration" value={s.durationHours} step={6} min={6} max={336} unit="h" onChange={(v) => update({ durationHours: v })} />
      </Section>
      <Section title="Energy prices">
        <NumberField label="Electricity" value={s.electricityPrice} step={0.01} min={0} max={2} unit="€/kWh" onChange={(v) => update({ electricityPrice: v })} />
        <NumberField
          label="Gas"
          value={s.gasPricePerM3}
          step={0.01}
          min={0}
          max={10}
          unit="€/m³"
          hint="Price per cubic metre as on your bill, including taxes"
          onChange={(v) => update({ gasPricePerM3: v })}
        />
        <NumberField
          label="Gas energy content"
          value={s.gasKwhPerM3}
          step={0.01}
          min={5}
          max={15}
          unit="kWh/m³"
          hint="Calorific value of the gas (upper value, as billed). Dutch Groningen-quality gas ≈ 9.77, high-calorific natural gas ≈ 11"
          onChange={(v) => update({ gasKwhPerM3: v })}
        />
        <NumberField
          label="Electricity CO₂"
          value={s.electricityCo2}
          step={0.01}
          min={0}
          max={1.5}
          unit="kg/kWh"
          onChange={(v) => update({ electricityCo2: v })}
        />
        <NumberField
          label="Feed-in"
          value={s.feedInPrice}
          step={0.01}
          min={0}
          max={1}
          unit="€/kWh"
          hint="What you get per kWh of solar power exported to the grid"
          onChange={(v) => update({ feedInPrice: v })}
        />
        <NumberField
          label="Household use"
          value={s.householdKwh}
          step={100}
          min={0}
          max={20000}
          unit="kWh/yr"
          hint="Electricity for lighting and appliances (not heating). Solar power covers this first, then the heat pump"
          onChange={(v) => update({ householdKwh: v })}
        />
        <NumberField label="Gas CO₂" value={s.gasCo2PerM3} step={0.01} min={0} max={5} unit="kg/m³" onChange={(v) => update({ gasCo2PerM3: v })} />
      </Section>
    </>
  )
}

function OpeningInspector({ opening, wall }: { opening: Opening; wall: Wall }) {
  const update = useStore((s) => s.updateOpening)
  const del = useStore((s) => s.deleteSelection)
  const sim = useSimulation()
  const s = useStore((st) => st.house.simulation)
  const level = useStore((st) => st.house.levels.find((l) => l.id === wall.levelId))
  const isWindow = opening.kind === 'window'
  const presets: { label: string; uValue: number; gValue?: number }[] = isWindow ? WINDOW_PRESETS : DOOR_PRESETS
  const preset = presets.findIndex((p) => p.uValue === opening.uValue && (p.gValue === undefined || p.gValue === opening.gValue))
  const contact = sim.zones.rooms.flatMap((r) => r.exterior.filter((c) => c.id === opening.id).map((c) => ({ room: r, c })))[0]
  const solarAvg = sim.solarByWindow[opening.id]
  const house = useStore((st) => st.house)
  const roof = eavesFor(roofShapes(house), wall)
  const eaves = roof ? roof.eaves + wall.thickness / 2 : null
  const facing = contact?.c.outward ? compassLabel(planAzimuth(contact.c.outward, s.northAngle)) : null
  const patch = (p: Partial<Opening>) => update(opening.id, p)
  const maxHeight = (level?.height ?? 2.7) - opening.sill
  const L = wallLength(wall)
  return (
    <>
      <InspectorHeader
        icon={isWindow ? <AppWindow size={15} /> : <DoorOpen size={15} />}
        title={isWindow ? 'Window' : 'Door'}
        onDelete={del}
        actions={<CopyOpeningButton opening={opening} />}
      />
      <OpeningClipboard opening={opening} wall={wall} />
      <Section title="Size">
        <NumberField
          label="Width"
          value={opening.width}
          step={0.05}
          min={0.3}
          max={Math.max(0.3, L - wall.thickness)}
          unit="m"
          onChange={(v) => patch({ width: v, offset: clampOpeningOffset(wall, v, opening.offset) })}
        />
        <NumberField label="Height" value={opening.height} step={0.05} min={0.3} max={Math.max(0.3, maxHeight)} unit="m" onChange={(v) => patch({ height: v })} />
        {isWindow && (
          <NumberField
            label="Sill height"
            value={opening.sill}
            step={0.05}
            min={0}
            max={Math.max(0, (level?.height ?? 2.7) - 0.3)}
            unit="m"
            onChange={(v) => patch({ sill: v, height: Math.min(opening.height, (level?.height ?? 2.7) - v) })}
          />
        )}
        <NumberField
          label="Position"
          value={opening.offset}
          step={0.05}
          min={0}
          max={L}
          unit="m"
          hint="Distance of the centre from the wall's start point"
          onChange={(v) => patch({ offset: clampOpeningOffset(wall, opening.width, v) })}
        />
      </Section>
      <Section title="Construction">
        <SelectField
          label="Preset"
          value={preset}
          options={[{ value: -1, label: 'Custom' }, ...presets.map((p, i) => ({ value: i, label: p.label }))]}
          onChange={(i) => {
            if (i < 0) return
            const p = presets[i]
            patch(p.gValue !== undefined ? { uValue: p.uValue, gValue: p.gValue } : { uValue: p.uValue })
          }}
        />
        <NumberField label="U-value" value={opening.uValue} step={0.05} min={0.3} max={7} unit="W/m²K" onChange={(v) => patch({ uValue: v })} />
        {isWindow && (
          <NumberField
            label="g-value"
            value={opening.gValue}
            step={0.05}
            min={0}
            max={0.9}
            hint="Share of the sun's energy hitting the glass that ends up inside (0.5–0.6 for modern double/triple glazing)"
            onChange={(v) => patch({ gValue: v })}
          />
        )}
      </Section>
      {isWindow && (
        <Section title="Shading">
          <NumberField
            label="Overhang depth"
            value={opening.overhang}
            step={0.1}
            min={0}
            max={4}
            unit="m"
            hint="Canopy, balcony or brise-soleil above the window. Blocks the high summer sun more than the low winter sun"
            onChange={(v) => patch({ overhang: v })}
          />
          {opening.overhang > 0 && (
            <NumberField
              label="Height above window"
              value={opening.overhangGap}
              step={0.05}
              min={0}
              max={3}
              unit="m"
              onChange={(v) => patch({ overhangGap: v })}
            />
          )}
          <NumberField
            label="Blinds / screens"
            value={opening.shading * 100}
            step={5}
            min={0}
            max={100}
            unit="%"
            hint="Share of sunlight blocked by blinds, screens, trees or a building right in front"
            onChange={(v) => patch({ shading: v / 100 })}
          />
          {eaves && <p className="muted small">The roof's eaves shade this window too ({eaves.toFixed(2)} m deep).</p>}
        </Section>
      )}
      <Section title="Heat loss">
        <dl className="kv">
          <dt>Area</dt>
          <dd>{(opening.width * Math.min(opening.height, maxHeight)).toFixed(2)} m²</dd>
          {contact ? (
            <>
              <dt>Room</dt>
              <dd>{contact.room.name}</dd>
              <dt>Loss at mean outside temp</dt>
              <dd>{fmtW(contact.c.area * contact.c.uValue * (contact.room.setpoint - s.outsideMean))}</dd>
              <dt>vs. same area of wall</dt>
              <dd>{fmtW(contact.c.area * wall.uValue * (contact.room.setpoint - s.outsideMean))}</dd>
              {isWindow && (
                <>
                  <dt>Faces</dt>
                  <dd>{facing}</dd>
                  <dt>Solar gain, average</dt>
                  <dd>{solarAvg !== undefined ? fmtW(solarAvg) : '—'}</dd>
                </>
              )}
            </>
          ) : (
            <>
              <dt>Between</dt>
              <dd>Two rooms (interior)</dd>
            </>
          )}
        </dl>
      </Section>
    </>
  )
}

function FloorsSection() {
  const levels = useStore((s) => s.house.levels)
  const active = useActiveLevel()
  const setActive = useStore((s) => s.setActiveLevel)
  const update = useStore((s) => s.updateLevel)
  const del = useStore((s) => s.deleteLevel)
  const addLevel = useStore((s) => s.addLevel)
  return (
    <Section
      title="Floors"
      actions={
        <button className="btn btn--xs" onClick={() => addLevel(true)} data-tip="Add a floor on top, copying the top floor's walls and windows">
          <Plus size={13} /> Add floor
        </button>
      }
    >
      {[...levels].reverse().map((l) => (
        <div key={l.id} className={`floor-row ${l.id === active.id ? 'is-active' : ''}`} onClick={() => setActive(l.id)}>
          <Layers size={14} className="list__icon" />
          <input
            className="floor-row__name"
            value={l.name}
            onChange={(e) => update(l.id, { name: e.target.value })}
            onClick={(e) => e.stopPropagation()}
            aria-label="Floor name"
          />
          <span className="floor-row__height">
            <NumberField label="" value={l.height} step={0.05} min={2} max={6} unit="m" onChange={(v) => update(l.id, { height: v })} />
          </span>
          <button
            className="icon-btn icon-btn--ghost icon-btn--danger"
            disabled={levels.length < 2}
            onClick={(e) => {
              e.stopPropagation()
              if (confirm(`Delete ${l.name} and everything on it?`)) del(l.id)
            }}
            aria-label={`Delete ${l.name}`}
          >
            <Trash2 size={14} />
          </button>
        </div>
      ))}
    </Section>
  )
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

function SiteSection() {
  const s = useStore((st) => st.house.simulation)
  const update = useStore((st) => st.updateSimulation)
  return (
    <Section title="Sun & site">
      <SelectField label="Month" value={s.month} options={MONTHS.map((m, i) => ({ value: i + 1, label: m }))} onChange={(month) => update({ month })} />
      <NumberField
        label="Cloud cover"
        value={s.cloudCover * 100}
        step={5}
        min={0}
        max={100}
        unit="%"
        hint="0 % is a clear sky, 100 % fully overcast (no direct sun)"
        onChange={(v) => update({ cloudCover: v / 100 })}
      />
      <NumberField label="Latitude" value={s.latitude} step={1} min={-66} max={66} unit="°N" onChange={(v) => update({ latitude: v })} />
      <NumberField
        label="North direction"
        value={s.northAngle}
        step={15}
        min={-180}
        max={180}
        unit="°"
        hint="Rotate the compass: 0° means north is up in plan view, 90° means north points right"
        onChange={(v) => update({ northAngle: v })}
      />
      <NumberField
        label="Horizon obstruction"
        value={s.horizonAngle}
        step={1}
        min={0}
        max={60}
        unit="°"
        hint="Buildings or trees around the site block direct sun below this angle above the horizon"
        onChange={(v) => update({ horizonAngle: v })}
      />
    </Section>
  )
}

const VENT_LABELS: Record<VentilationType, string> = { natural: 'Natural', exhaust: 'Exhaust', balanced: 'Heat recovery' }

function VentilationSection() {
  const b = useStore((s) => s.house.building)
  const update = useStore((s) => s.updateBuilding)
  const sim = useSimulation()
  const s = useStore((st) => st.house.simulation)
  const v = b.ventilation
  const setVent = (patch: Partial<typeof v>) => update({ ventilation: { ...v, ...patch } })
  const volume = sim.zones.rooms.reduce((a, r) => a + r.volume, 0)
  const t = sim.lossTotals
  return (
    <Section title="Ventilation">
      <NumberField
        label="Infiltration"
        value={b.infiltration}
        step={0.05}
        min={0}
        max={3}
        unit="1/h"
        hint="Uncontrolled air leakage through cracks and joints, air changes per hour. Airtight new builds ~0.1, older homes 0.5–1"
        onChange={(x) => update({ infiltration: x })}
      />
      <Segmented
        size="sm"
        value={v.type}
        onChange={(type) => setVent({ type, ...VENTILATION_PRESETS[type] })}
        options={(Object.keys(VENT_LABELS) as VentilationType[]).map((k) => ({
          value: k,
          label: VENT_LABELS[k],
          title:
            k === 'natural'
              ? 'Trickle vents and grilles, no fans'
              : k === 'exhaust'
                ? 'Mechanical extract, fresh air through vents'
                : 'Balanced supply and extract with a heat exchanger (MVHR)',
        }))}
      />
      <NumberField
        label="Ventilation rate"
        value={v.rate}
        step={0.05}
        min={0}
        max={3}
        unit="1/h"
        hint={`Designed fresh-air rate. ${Math.round(v.rate * volume)} m³/h for this house`}
        onChange={(rate) => setVent({ rate })}
      />
      {v.type === 'balanced' && (
        <NumberField
          label="Heat recovery"
          value={v.heatRecovery * 100}
          step={1}
          min={0}
          max={98}
          unit="%"
          hint="Share of the extract air's heat passed to incoming air"
          onChange={(x) => setVent({ heatRecovery: x / 100 })}
        />
      )}
      {v.type !== 'natural' && (
        <NumberField
          label="Fan power"
          value={v.specificFanPower}
          step={0.05}
          min={0}
          max={2}
          unit="W/(m³/h)"
          hint="Electricity per unit of airflow (all fans together)"
          onChange={(specificFanPower) => setVent({ specificFanPower })}
        />
      )}
      <dl className="kv">
        <dt>Airflow</dt>
        <dd>{Math.round((b.infiltration + v.rate) * volume)} m³/h</dd>
        <dt>Air heat loss at {s.outsideMean} °C</dt>
        <dd>{fmtW(t.infiltration + t.ventilation)}</dd>
        {t.recovered > 0.5 && (
          <>
            <dt>Recovered</dt>
            <dd>{fmtW(t.recovered)}</dd>
          </>
        )}
        {sim.fanPower > 0 && (
          <>
            <dt>Fans</dt>
            <dd>{fmtW(sim.fanPower)}</dd>
          </>
        )}
      </dl>
    </Section>
  )
}

const BOUNDARY_OPTIONS = {
  floor: [
    { value: 'ground', label: 'Ground' },
    { value: 'neighbour', label: 'Heated apartment' },
    { value: 'unheated', label: 'Unheated space' },
    { value: 'outside', label: 'Outside air' },
  ],
  roof: [
    { value: 'outside', label: 'Roof (outside)' },
    { value: 'neighbour', label: 'Heated apartment' },
    { value: 'unheated', label: 'Unheated loft' },
  ],
} as const

function BoundariesSection() {
  const b = useStore((s) => s.house.building)
  const update = useStore((s) => s.updateBuilding)
  const party = useStore((s) => s.house.walls.filter((w) => w.exposure !== 'outside').length)
  const apartment = b.floorBoundary === 'neighbour' && b.roofBoundary === 'neighbour'
  return (
    <Section
      title="Surroundings"
      actions={
        <Segmented
          size="sm"
          value={apartment ? 'apartment' : b.floorBoundary === 'ground' && b.roofBoundary === 'outside' ? 'house' : 'custom'}
          onChange={(v) =>
            v === 'apartment'
              ? update({ floorBoundary: 'neighbour', roofBoundary: 'neighbour' })
              : v === 'house'
                ? update({ floorBoundary: 'ground', roofBoundary: 'outside' })
                : undefined
          }
          options={[
            { value: 'house', label: 'House', title: 'On the ground, with its own roof' },
            { value: 'apartment', label: 'Apartment', title: 'Heated apartments above and below' },
          ]}
        />
      }
    >
      <SelectField
        label="Below lowest floor"
        value={b.floorBoundary}
        options={[...BOUNDARY_OPTIONS.floor]}
        onChange={(floorBoundary) => update({ floorBoundary })}
      />
      <SelectField
        label="Above top floor"
        value={b.roofBoundary}
        options={[...BOUNDARY_OPTIONS.roof]}
        onChange={(roofBoundary) => update({ roofBoundary })}
      />
      <p className="muted small">
        Party walls: select an outer wall and set its other side to <em>Neighbour</em> or <em>Unheated</em>
        {party > 0 ? ` (${party} set)` : ''}. Their temperatures are in the Climate tab.
      </p>
    </Section>
  )
}

type RoofFieldsValue = Pick<RoofSectionModel, 'type' | 'pitch' | 'ridge' | 'eaves' | 'insulation'>

/** Shape, pitch, ridge, eaves and insulation — shared by roof sections and the defaults for new ones. */
function RoofFields({ value, onChange, allowFlat = true }: { value: RoofFieldsValue; onChange: (p: Partial<RoofFieldsValue>) => void; allowFlat?: boolean }) {
  return (
    <>
      <SelectField
        label="Shape"
        value={value.type}
        options={[
          ...(allowFlat ? [{ value: 'flat' as const, label: 'Flat' }] : []),
          { value: 'gable' as const, label: 'Gable (pitched)' },
          { value: 'hip' as const, label: 'Hip' },
          { value: 'shed' as const, label: 'Shed (mono-pitch)' },
        ]}
        onChange={(type) => onChange({ type })}
      />
      {value.type !== 'flat' && (
        <>
          <NumberField label="Pitch" value={value.pitch} step={5} min={5} max={65} unit="°" onChange={(pitch) => onChange({ pitch })} />
          {value.type !== 'hip' && (
            <SelectField
              label="Ridge"
              value={value.ridge}
              options={[
                { value: 'auto', label: 'Along longest side' },
                { value: 'x', label: 'Left–right' },
                { value: 'y', label: 'Front–back' },
              ]}
              onChange={(ridge) => onChange({ ridge })}
            />
          )}
          <SelectField
            label="Insulated at"
            value={value.insulation}
            options={[
              { value: 'slope', label: 'Roof slope (heated attic)' },
              { value: 'ceiling', label: 'Ceiling (cold loft)' },
            ]}
            onChange={(insulation) => onChange({ insulation })}
          />
        </>
      )}
      <NumberField
        label="Eaves overhang"
        value={value.eaves}
        step={0.1}
        min={0}
        max={2}
        unit="m"
        hint="Also shades the windows below the eaves"
        onChange={(eaves) => onChange({ eaves })}
      />
    </>
  )
}

const ROOF_LABEL: Record<RoofSectionModel['type'], string> = { flat: 'Flat', gable: 'Gable', hip: 'Hip', shed: 'Shed' }

/** Building tab: the drawn roof sections and the defaults for new ones. */
function RoofSection() {
  const b = useStore((s) => s.house.building)
  const roofs = useStore((s) => s.house.roofs)
  const levels = useStore((s) => s.house.levels)
  const update = useStore((s) => s.updateBuilding)
  const setEditRoof = useStore((s) => s.setEditRoof)
  const select = useStore((s) => s.select)
  if (b.roofBoundary !== 'outside') return null
  return (
    <Section
      title={`Roof · ${roofs.length} section${roofs.length === 1 ? '' : 's'}`}
      actions={
        <button className="btn btn--xs" onClick={() => setEditRoof(true)}>
          <RoofIcon size={13} /> Edit roof
        </button>
      }
    >
      {roofs.length === 0 && <p className="muted small">No roof drawn: every top ceiling counts as a flat roof. Use Edit roof to draw roof sections.</p>}
      {roofs.length > 0 && (
        <div className="list">
          {roofs.map((r) => {
            const n = normRect(r)
            return (
              <button
                key={r.id}
                className="list__row"
                onClick={() => {
                  setEditRoof(true)
                  select({ kind: 'roof', id: r.id })
                }}
              >
                <RoofIcon size={14} className="list__icon" />
                <span className="list__main">
                  {ROOF_LABEL[r.type]}
                  {r.type !== 'flat' ? ` ${r.pitch}°` : ''}
                </span>
                <span className="list__meta">{levels.find((l) => l.id === r.levelId)?.name}</span>
                <span className="list__value">
                  {(n.x1 - n.x0).toFixed(1)} × {(n.y1 - n.y0).toFixed(1)} m
                </span>
              </button>
            )
          })}
        </div>
      )}
      <details className="weather-replace">
        <summary>Defaults for new sections</summary>
        <RoofFields value={b.roof} onChange={(p) => update({ roof: { ...b.roof, ...p } })} allowFlat={false} />
      </details>
    </Section>
  )
}

/** Inspector for one drawn roof section. */
function RoofInspector({ section }: { section: RoofSectionModel }) {
  const update = useStore((s) => s.updateRoof)
  const del = useStore((s) => s.deleteSelection)
  const house = useStore((s) => s.house)
  const sim = useSimulation()
  const shape = sectionShape(house, section)
  const n = normRect(section)
  const patch = (p: Partial<RoofSectionModel>) => update(section.id, p)
  const under = sim.zones.rooms.filter(
    (r) => r.levelId === section.levelId && r.label.x >= n.x0 && r.label.x <= n.x1 && r.label.y >= n.y0 && r.label.y <= n.y1,
  )
  return (
    <>
      <InspectorHeader icon={<RoofIcon size={15} />} title="Roof section" onDelete={del} />
      <Section title="Shape">
        <RoofFields value={section} onChange={patch} />
      </Section>
      <Section title="Placement">
        <SelectField
          label="Sits on"
          value={section.levelId}
          options={house.levels.map((l) => ({ value: l.id, label: l.name }))}
          onChange={(levelId) => patch({ levelId })}
        />
        <NumberField
          label="Width"
          value={n.x1 - n.x0}
          step={0.25}
          min={0.5}
          unit="m"
          onChange={(v) => patch({ x0: n.x0, x1: n.x0 + v, y0: n.y0, y1: n.y1 })}
        />
        <NumberField
          label="Depth"
          value={n.y1 - n.y0}
          step={0.25}
          min={0.5}
          unit="m"
          onChange={(v) => patch({ x0: n.x0, x1: n.x1, y0: n.y0, y1: n.y0 + v })}
        />
        <p className="muted small">Drag the section to move it, or its corner handles to resize. Sizes are measured on the wall centre lines.</p>
      </Section>
      {shape && (
        <Section title="Result">
          <dl className="kv">
            {section.type !== 'flat' && (
              <>
                <dt>Ridge height</dt>
                <dd>{shape.rise.toFixed(2)} m</dd>
                <dt>Sloped surface</dt>
                <dd>×{shape.slopeFactor.toFixed(2)} of the floor area</dd>
              </>
            )}
            <dt>Covers</dt>
            <dd>{under.length ? under.map((r) => r.name).join(', ') : 'No rooms'}</dd>
          </dl>
        </Section>
      )}
    </>
  )
}

/** A simple pitched-roof glyph. */
export function RoofIcon({ size = 16, className }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className={className}>
      <path d="M2 13 12 5l10 8" />
      <path d="M5 11v8h14v-8" />
      <path d="M9 19v-5h6v5" strokeOpacity={0.45} />
    </svg>
  )
}

/** 24 hour cells: click or drag to paint comfort (dark) vs setback (light) hours. */
function ScheduleEditor() {
  const sched = useStore((s) => s.house.simulation.schedule)
  const update = useStore((s) => s.updateSimulation)
  const paint = useRef<boolean | null>(null)
  const draft = useRef<boolean[] | null>(null)
  const [preview, setPreview] = useState<boolean[] | null>(null)
  const hours = preview ?? sched.comfortHours
  const commit = () => {
    if (draft.current) update({ schedule: { ...sched, comfortHours: draft.current } })
    draft.current = null
    paint.current = null
    setPreview(null)
  }
  const apply = (h: number) => {
    if (paint.current === null) return
    const next = [...(draft.current ?? sched.comfortHours)]
    next[h] = paint.current
    draft.current = next
    setPreview(next)
  }
  const comfortCount = hours.filter(Boolean).length
  return (
    <>
      <label className="field field--check">
        <span className="field__label">Night/day schedule</span>
        <input type="checkbox" checked={sched.enabled} onChange={(e) => update({ schedule: { ...sched, enabled: e.target.checked } })} />
      </label>
      {sched.enabled && (
        <>
          <div className="schedule" onPointerLeave={commit} onPointerUp={commit}>
            {hours.map((on, h) => (
              <button
                key={h}
                className={`schedule__cell ${on ? 'is-on' : ''}`}
                onPointerDown={(e) => {
                  e.preventDefault()
                  paint.current = !on
                  apply(h)
                }}
                onPointerEnter={() => apply(h)}
                aria-label={`${h}:00 ${on ? 'comfort' : 'setback'}`}
                title={`${String(h).padStart(2, '0')}:00–${String(h + 1).padStart(2, '0')}:00 · ${on ? 'comfort' : 'setback'}`}
              />
            ))}
          </div>
          <div className="schedule__axis">
            <span>0</span>
            <span>6</span>
            <span>12</span>
            <span>18</span>
            <span>24</span>
          </div>
          <NumberField
            label="Setback"
            value={sched.setback}
            step={0.5}
            min={0}
            max={10}
            unit="K"
            hint="How much lower the thermostat goes outside comfort hours"
            onChange={(setback) => update({ schedule: { ...sched, setback } })}
          />
          <p className="muted small">
            {comfortCount} h at setpoint, {24 - comfortCount} h at {sched.setback} K lower. Click or drag across the hours to change them.
          </p>
        </>
      )}
    </>
  )
}

function UnderfloorSection({ room, tagUfh, onChange }: { room: Room; tagUfh?: UnderfloorSettings; onChange: (u: UnderfloorSettings) => void }) {
  const sim = useSimulation()
  const t = useTimeIndex()
  const src = useStore((s) => s.house.heatSources[0])
  const u = tagUfh ?? { ...DEFAULT_UFH, enabled: false }
  const set = (p: Partial<UnderfloorSettings>) => onChange({ ...u, ...p })
  const loss = sim.losses[room.index]
  const out = sim.on?.ufh[room.index]?.[t]
  const floorNow = sim.on?.floorTemp[room.index]?.[t]
  const covered = room.area * u.coverage
  return (
    <Section title="Underfloor heating">
      <label className="field field--check">
        <span className="field__label">Underfloor heating</span>
        <input type="checkbox" checked={u.enabled} onChange={(e) => set({ enabled: e.target.checked })} />
      </label>
      {u.enabled && (
        <>
          <Segmented
            size="sm"
            value={u.system}
            onChange={(system) => set({ system })}
            options={[
              { value: 'wet', label: 'In screed', title: 'Pipes in ~65 mm screed: lots of stored heat, slow to react' },
              { value: 'dry', label: 'Dry panels', title: 'Low-mass panels under the floor: reacts faster' },
            ]}
          />
          <SelectField
            label="Pipe spacing"
            value={u.pipeSpacing}
            options={[100, 150, 200, 300].map((v) => ({ value: v, label: `${v} mm` }))}
            onChange={(pipeSpacing) => set({ pipeSpacing })}
          />
          <SelectField label="Floor covering" value={u.covering} options={FLOOR_COVERINGS} onChange={(covering) => set({ covering })} />
          <NumberField
            label="Coverage"
            value={u.coverage * 100}
            step={5}
            min={10}
            max={100}
            unit="%"
            hint="Share of the floor with pipes (furniture zones and kitchen units are usually left out)"
            onChange={(v) => set({ coverage: v / 100 })}
          />
          <dl className="kv">
            <dt>Capacity at this flow</dt>
            <dd>
              {fmtW(loss?.ufhCapacity ?? 0)} · {covered > 0 ? Math.round((loss?.ufhCapacity ?? 0) / covered) : 0} W/m²
            </dd>
            {src && (
              <>
                <dt>Loop water</dt>
                <dd>max {src.ufhMaxFlow} °C</dd>
              </>
            )}
            <dt>Output now</dt>
            <dd>{out !== undefined ? fmtW(out) : '—'}</dd>
            <dt>Floor surface now</dt>
            <dd>{floorNow !== undefined ? `${floorNow.toFixed(1)} °C` : '—'}</dd>
          </dl>
        </>
      )}
    </Section>
  )
}

function ClimateDataSection() {
  const s = useStore((st) => st.house.simulation)
  const update = useStore((st) => st.updateSimulation)
  const month = MONTHS[Math.max(0, Math.min(11, s.month - 1))]
  const source = s.climateSource === 'weather' && s.weather ? 'weather' : s.climateSource
  return (
    <Section title="Climate data">
      <Segmented
        size="sm"
        value={source}
        onChange={(climateSource) => update({ climateSource })}
        options={[
          { value: 'profile', label: 'Typical climate', title: 'Approximate climate averages with simulated day-to-day weather' },
          { value: 'weather', label: 'Real weather', title: 'Hourly weather for a real place and year, or an EPW file' },
        ]}
      />
      {source === 'profile' ? (
        <>
          <SelectField
            label="Climate"
            value={s.climateProfile}
            options={CLIMATE_PROFILES.map((p) => ({ value: p.id, label: p.name }))}
            onChange={(climateProfile) => {
              const p = CLIMATE_PROFILES.find((x) => x.id === climateProfile)
              update({ climateProfile, ...(p ? { latitude: p.latitude } : {}) })
            }}
          />
          <NumberField
            label="Temperature offset"
            value={s.climateOffset}
            step={0.5}
            min={-10}
            max={10}
            unit="K"
            hint="Shift the climate warmer or colder, e.g. +1.5 K for a mild year"
            onChange={(climateOffset) => update({ climateOffset })}
          />
          <button className="btn btn--subtle" onClick={() => update(typicalMonth(s.climateProfile, s.month, s.climateOffset))}>
            Use typical {month} weather for the {s.durationHours} h run
          </button>
          <p className="muted small">Drives the Year view in the results panel. Approximate climate averages with simulated day-to-day weather.</p>
        </>
      ) : s.weather ? (
        <>
          <WeatherCard weather={s.weather} />
          <details className="weather-replace">
            <summary>Load other weather</summary>
            <WeatherLoader />
          </details>
        </>
      ) : (
        <WeatherLoader />
      )}
    </Section>
  )
}

function CopyOpeningButton({ opening }: { opening: Opening }) {
  const copy = useStore((s) => s.copyOpening)
  return <CopyButton onCopy={() => copy(opening.id)} />
}

function CopyButton({ onCopy }: { onCopy: () => void }) {
  const [done, setDone] = useState(false)
  return (
    <button
      className="icon-btn icon-btn--ghost"
      aria-label="Copy settings"
      data-tip="Copy settings  ⌘C"
      onClick={() => {
        onCopy()
        setDone(true)
        setTimeout(() => setDone(false), 1200)
      }}
    >
      {done ? <Check size={15} /> : <Copy size={15} />}
    </button>
  )
}

/** Shows the copied window/door settings and where they can be pasted. */
function OpeningClipboard({ opening, wall }: { opening: Opening; wall: Wall }) {
  const copied = useStore((s) => s.copiedOpening)
  const paste = useStore((s) => s.pasteOpening)
  const openings = useStore((s) => s.house.openings)
  const walls = useStore((s) => s.house.walls)
  const [flash, setFlash] = useState<string | null>(null)
  if (!copied) return null
  const noun = copied.kind === 'window' ? 'window' : 'door'
  if (copied.kind !== opening.kind) {
    return <div className="clipboard clipboard--muted">Copied {noun} settings can only be pasted onto {noun}s.</div>
  }
  const levelOf = new Map(walls.map((w) => [w.id, w.levelId]))
  const same = openings.filter((o) => o.kind === copied.kind)
  const onFloor = same.filter((o) => levelOf.get(o.wallId) === wall.levelId)
  const matches =
    opening.width === copied.width &&
    opening.height === copied.height &&
    opening.sill === copied.sill &&
    opening.uValue === copied.uValue &&
    opening.gValue === copied.gValue &&
    opening.overhang === copied.overhang &&
    opening.overhangGap === copied.overhangGap &&
    opening.shading === copied.shading
  const run = (ids: string[]) => {
    const n = paste(ids)
    setFlash(`Pasted onto ${n} ${noun}${n === 1 ? '' : 's'}`)
    setTimeout(() => setFlash(null), 1600)
  }
  const preset = (copied.kind === 'window' ? WINDOW_PRESETS : DOOR_PRESETS).find(
    (p) => p.uValue === copied.uValue && (!('gValue' in p) || p.gValue === copied.gValue),
  )
  return (
    <div className="clipboard">
      <div className="clipboard__what">
        <ClipboardPaste size={13} />
        <span>
          {copied.width.toFixed(2)} × {copied.height.toFixed(2)} m · {preset?.label ?? `U ${copied.uValue}`}
          {copied.overhang > 0 ? ` · ${copied.overhang} m overhang` : ''}
        </span>
      </div>
      <div className="clipboard__actions">
        {flash ? (
          <span className="clipboard__flash">
            <Check size={12} /> {flash}
          </span>
        ) : (
          <>
            <button className="btn btn--xs" disabled={matches} onClick={() => run([opening.id])} data-tip="Paste onto this one  ⌘V">
              Paste here
            </button>
            <button className="btn btn--xs" onClick={() => run(onFloor.map((o) => o.id))}>
              This floor ({onFloor.length})
            </button>
            <button className="btn btn--xs" onClick={() => run(same.map((o) => o.id))}>
              All {noun}s ({same.length})
            </button>
          </>
        )}
      </div>
    </div>
  )
}

/** Shows the copied radiator settings and where they can be pasted. */
function RadiatorClipboard({ r }: { r: Radiator }) {
  const copied = useStore((s) => s.copiedRadiator)
  const paste = useStore((s) => s.pasteRadiator)
  const radiators = useStore((s) => s.house.radiators)
  const sim = useSimulation()
  const [flash, setFlash] = useState<string | null>(null)
  if (!copied) return null
  const room = sim.zones.rooms.find((x) => x.radiatorIds.includes(r.id))
  const inRoom = room ? radiators.filter((x) => room.radiatorIds.includes(x.id)) : []
  const onFloor = radiators.filter((x) => x.levelId === r.levelId)
  const matches = r.width === copied.width && r.height === copied.height && r.ratedOutput === copied.ratedOutput
  const run = (ids: string[]) => {
    const n = paste(ids)
    setFlash(`Pasted onto ${n} radiator${n === 1 ? '' : 's'}`)
    setTimeout(() => setFlash(null), 1600)
  }
  return (
    <div className="clipboard">
      <div className="clipboard__what">
        <ClipboardPaste size={13} />
        <span>
          {copied.width.toFixed(2)} × {copied.height.toFixed(2)} m · {Math.round(copied.ratedOutput).toLocaleString()} W at ΔT50
        </span>
      </div>
      <div className="clipboard__actions">
        {flash ? (
          <span className="clipboard__flash">
            <Check size={12} /> {flash}
          </span>
        ) : (
          <>
            <button className="btn btn--xs" disabled={matches} onClick={() => run([r.id])} data-tip="Paste onto this one  ⌘V">
              Paste here
            </button>
            {room && inRoom.length > 1 && (
              <button className="btn btn--xs" onClick={() => run(inRoom.map((x) => x.id))}>
                {room.name} ({inRoom.length})
              </button>
            )}
            <button className="btn btn--xs" onClick={() => run(onFloor.map((x) => x.id))}>
              This floor ({onFloor.length})
            </button>
            <button className="btn btn--xs" onClick={() => run(radiators.map((x) => x.id))}>
              All ({radiators.length})
            </button>
          </>
        )}
      </div>
    </div>
  )
}

const FACING_LABEL = ['front edge', 'right edge', 'back edge', 'left edge']

/** Inspector for a PV array. */
function PvInspector({ array }: { array: PvArray }) {
  const update = useStore((s) => s.updatePv)
  const del = useStore((s) => s.deleteSelection)
  const house = useStore((s) => s.house)
  const sim = useSimulation()
  const annual = useAnnualStore((s) => (s.house === house ? s.result : null))
  const shape = roofShapes(house).find((r) => r.id === array.roofId)
  const face = shape ? roofGeometry(shape).faces[array.face] : undefined
  if (!face) return <p className="muted pad">This array's roof face no longer exists.</p>
  const layout = pvLayout(array, face)
  const patch = (p: Partial<PvArray>) => update(array.id, p)
  const az = planAzimuth(layout.facing, house.simulation.northAngle)
  return (
    <>
      <InspectorHeader icon={<SolarPanel size={15} />} title="Solar panels" onDelete={del} />
      <Section title="Modules">
        <NumberField label="Columns" value={array.cols} step={1} min={1} max={40} onChange={(cols) => patch({ cols: Math.round(cols) })} />
        <NumberField label="Rows" value={array.rows} step={1} min={1} max={20} onChange={(rows) => patch({ rows: Math.round(rows) })} />
        <Segmented
          size="sm"
          value={array.portrait ? 'portrait' : 'landscape'}
          onChange={(v) => patch({ portrait: v === 'portrait' })}
          options={[
            { value: 'portrait', label: 'Portrait' },
            { value: 'landscape', label: 'Landscape' },
          ]}
        />
        <NumberField
          label="Module power"
          value={array.moduleWp}
          step={5}
          min={100}
          max={800}
          unit="Wp"
          hint={`Peak power per module (${MODULE.short.toFixed(2)} × ${MODULE.long.toFixed(2)} m)`}
          onChange={(moduleWp) => patch({ moduleWp })}
        />
        <NumberField
          label="System losses"
          value={array.losses * 100}
          step={1}
          min={0}
          max={50}
          unit="%"
          hint="Inverter, cabling, soiling and mismatch; 10–15 % is typical"
          onChange={(v) => patch({ losses: v / 100 })}
        />
      </Section>
      {face.flat && (
        <Section title="Mounting (flat roof)">
          <NumberField label="Tilt" value={array.flatTilt} step={5} min={0} max={45} unit="°" onChange={(flatTilt) => patch({ flatTilt })} />
          <SelectField
            label="Facing"
            value={array.flatFacing}
            options={[0, 1, 2, 3].map((i) => {
              const d = [
                { x: -face.vDir[0], y: -face.vDir[2] },
                { x: face.uDir[0], y: face.uDir[2] },
                { x: face.vDir[0], y: face.vDir[2] },
                { x: -face.uDir[0], y: -face.uDir[2] },
              ][i]
              return { value: i, label: `${compassLabel(planAzimuth(d, house.simulation.northAngle))} (${FACING_LABEL[i]})` }
            })}
            onChange={(flatFacing) => patch({ flatFacing })}
          />
        </Section>
      )}
      <Section title="Result">
        <dl className="kv">
          <dt>Peak power</dt>
          <dd>{layout.kwp.toFixed(2)} kWp</dd>
          <dt>Tilt · facing</dt>
          <dd>
            {Math.round((layout.tilt * 180) / Math.PI)}° · {compassLabel(az)}
          </dd>
          <dt>Area</dt>
          <dd>{(layout.du * layout.dv).toFixed(1)} m²</dd>
          {sim.on && (
            <>
              <dt>Generation, {house.simulation.durationHours} h run</dt>
              <dd>{(sim.on.pvByArray[array.id] ?? 0).toFixed(1)} kWh</dd>
            </>
          )}
          {annual && (
            <>
              <dt>Generation per year</dt>
              <dd>
                {Math.round(annual.pvByArray[array.id] ?? 0).toLocaleString()} kWh · {Math.round((annual.pvByArray[array.id] ?? 0) / Math.max(0.01, layout.kwp))} kWh/kWp
              </dd>
            </>
          )}
        </dl>
        {!layout.fits && <p className="small text-warn">Part of the array hangs over the edge of this roof face.</p>}
        <p className="muted small">Drag the array to move it over its roof face. Yearly figures come from the Year view.</p>
      </Section>
    </>
  )
}

/** Inspector for a gable triangle or shed wall closing a roof section. */
function RoofEndInspector({ section, endKey }: { section: RoofSectionModel; endKey: RoofEndKey }) {
  const updateEnd = useStore((s) => s.updateRoofEnd)
  const house = useStore((s) => s.house)
  const cfg = section.ends?.[endKey]
  const shape = sectionShape(house, section)
  const end = shape ? roofGeometry(shape).ends.find((e) => e.key === endKey) : undefined
  const sim = useSimulation()
  const avgU = exteriorWallU(sim.zones.rooms, section.levelId, house.building.newWallU)
  const matching = cfg?.uValue === undefined
  return (
    <>
      <InspectorHeader icon={<RoofIcon size={15} />} title={endKey === 'high' ? 'Shed roof wall' : 'Gable wall'} />
      <Section title="Other side">
        <Segmented
          size="sm"
          value={cfg?.exposure ?? 'outside'}
          onChange={(exposure) => updateEnd(section.id, endKey, { exposure })}
          options={[
            { value: 'outside', label: 'Outside', title: 'Outside air' },
            { value: 'neighbour', label: 'Neighbour', title: 'A heated neighbouring dwelling (party wall)' },
            { value: 'unheated', label: 'Unheated', title: 'An unheated space, e.g. a neighbour’s cold loft' },
          ]}
        />
      </Section>
      <Section title="Construction">
        <label className="field field--check">
          <span className="field__label">Match walls below</span>
          <input
            type="checkbox"
            checked={matching}
            onChange={(e) => updateEnd(section.id, endKey, { uValue: e.target.checked ? undefined : Math.round(avgU * 100) / 100 })}
          />
        </label>
        {matching ? (
          <dl className="kv">
            <dt>U-value</dt>
            <dd>{avgU.toFixed(2)} W/m²K</dd>
          </dl>
        ) : (
          <NumberField
            label="U-value"
            value={cfg!.uValue!}
            step={0.01}
            min={0.05}
            max={6}
            unit="W/m²K"
            onChange={(uValue) => updateEnd(section.id, endKey, { uValue })}
          />
        )}
        <dl className="kv">
          <dt>Area</dt>
          <dd>{end ? end.area.toFixed(1) : '—'} m²</dd>
        </dl>
        {section.insulation !== 'slope' && (
          <p className="muted small">This roof is insulated at the ceiling (cold loft), so the gable walls don't count toward heat loss.</p>
        )}
      </Section>
    </>
  )
}

/** Building tab: home battery that stores surplus solar power. */
function BatterySection() {
  const b = useStore((s) => s.house.battery)
  const update = useStore((s) => s.updateBattery)
  const hasPv = useStore((s) => s.house.pvArrays.length > 0)
  const sim = useSimulation()
  return (
    <Section title="Home battery">
      <label className="field field--check">
        <span className="field__label">Battery</span>
        <input type="checkbox" checked={b.enabled} onChange={(e) => update({ enabled: e.target.checked })} />
      </label>
      {b.enabled && (
        <>
          <NumberField label="Capacity" value={b.capacityKwh} step={0.5} min={0.5} max={100} unit="kWh" onChange={(capacityKwh) => update({ capacityKwh })} />
          <NumberField
            label="Max power"
            value={b.powerKw}
            step={0.5}
            min={0.5}
            max={30}
            unit="kW"
            hint="Highest charge or discharge rate"
            onChange={(powerKw) => update({ powerKw })}
          />
          <NumberField
            label="Round-trip efficiency"
            value={b.efficiency * 100}
            step={1}
            min={50}
            max={100}
            unit="%"
            hint="Share of the energy put in that comes back out (≈ 90 % for home lithium batteries)"
            onChange={(v) => update({ efficiency: v / 100 })}
          />
          <NumberField
            label="Reserve"
            value={b.reserve * 100}
            step={5}
            min={0}
            max={90}
            unit="%"
            hint="Kept in the battery and never used (backup, battery life)"
            onChange={(v) => update({ reserve: v / 100 })}
          />
          {sim.on && (
            <dl className="kv">
              <dt>Delivered in the {useStore.getState().house.simulation.durationHours} h run</dt>
              <dd>{sim.on.batteryDischarged.toFixed(1)} kWh</dd>
            </dl>
          )}
          {!hasPv && <p className="small text-warn">There are no solar panels yet, so the battery has nothing to store.</p>}
          <p className="muted small">Surplus solar power charges the battery; it covers household use and the heat pump when the sun can't. See the Year view for its yearly value.</p>
        </>
      )}
    </Section>
  )
}
