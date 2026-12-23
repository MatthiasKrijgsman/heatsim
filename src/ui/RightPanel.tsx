import { Fragment, useRef, useState } from 'react'
import { AlertTriangle, AppWindow, BatteryCharging, BoxSelect, Car, SolarPanel, Check, ClipboardPaste, Copy, DoorOpen, Droplets, Flame, FlameKindling, Heater, Info, Layers, PanelTop, PenLine, Plus, Snowflake, Trash2, Wrench } from 'lucide-react'
import { useActiveLevel, useStore } from '../store/useStore'
import { useSimulation, useTimeIndex } from '../store/useSimulation'
import { useNow } from './useNow'
import { DEFAULT_UFH, DEVICE_LABELS, DOOR_PRESETS, FLOOR_COVERINGS, HEAT_SOURCES, RADIATOR_KINDS, ROOM_TYPES, SOILS, THERMAL_MASS_PRESETS, isElectricRadiator, VENTILATION_PRESETS, WALL_PRESETS, WINDOW_PRESETS } from '../model/defaults'
import { MIN_BASEMENT_DEPTH, add, basementDepth, clampOpeningOffset, scale, sub, wallLength } from '../model/geometry'
import { compassLabel, planAzimuth } from '../sim/solar'
import { CLIMATE_PROFILES, typicalMonth } from '../sim/climate'
import { WeatherCard, WeatherLoader } from './WeatherSection'
import { eavesFor, normRect, roofShapes, sectionShape } from '../model/roof'
import { MODULE, pvLayout, roofGeometry } from '../model/roofGeometry'
import { useAnnualStore } from '../store/useAnnual'
import type { Opening, PvArray, Radiator, RadiatorKind, RoofEndKey, RoomTag, RoofSection as RoofSectionModel, SoilType, UnderfloorSettings, VentilationType, Wall } from '../model/types'
import { exteriorWallU, type Room } from '../sim/zones'
import { basementFloorU, floorBelowU, soilContacts } from '../sim/ground'
import { flowTemperature, radiatorOutput } from '../sim/physics'
import { Advanced, CheckField, Fold, NameInput, NumberField, Section, SelectField, Segmented } from './controls'
import { InspectorHeader } from './InspectorHeader'
import { DormerIcon, RoofIcon } from './icons'
import { EnergyTab } from './EnergyTab'
import { HeatSourceInspector } from './SourceInspector'
import { DeviceInspector } from './DeviceInspectors'
import {
  DividerInspector, DormerInspector, GroupInspector, LayersEditor, ObstacleInspector, RoofWindowInspector, RoomExtras, RoomKindFields, StairwellInspector, SummerSection,
  UnderlaySection, WholeHouseSection, roomSelection,
} from './HouseInspectors'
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
            { value: 'energy', label: 'Energy' },
            { value: 'simulation', label: 'Climate' },
          ]}
        />
      </div>
      <div className="panel__scroll">
        {tab === 'inspector' && <Inspector />}
        {tab === 'building' && <BuildingTab />}
        {tab === 'energy' && <EnergyTab />}
        {tab === 'simulation' && <ClimateTab />}
      </div>
    </aside>
  )
}

function Inspector() {
  const selection = useStore((s) => s.selection)
  const house = useStore((s) => s.house)
  const group = useStore((s) => s.group)
  if (group.length > 1) return <GroupInspector group={group} />
  if (selection?.kind === 'wall') {
    const w = house.walls.find((x) => x.id === selection.id)
    if (w) return w.open ? <DividerInspector /> : <WallInspector wall={w} />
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
  if (selection?.kind === 'device') {
    const d = house.devices.find((x) => x.id === selection.id)
    if (d) return <DeviceInspector d={d} />
  }
  if (selection?.kind === 'stairwell') {
    const w = house.stairwells.find((x) => x.id === selection.id)
    if (w) return <StairwellInspector s={w} />
  }
  if (selection?.kind === 'obstacle') {
    const o = house.obstacles.find((x) => x.id === selection.id)
    if (o) return <ObstacleInspector o={o} />
  }
  if (selection?.kind === 'roofWindow') {
    const w = house.roofWindows.find((x) => x.id === selection.id)
    if (w) return <RoofWindowInspector w={w} />
  }
  if (selection?.kind === 'dormer') {
    const d = house.dormers.find((x) => x.id === selection.id)
    if (d) return <DormerInspector d={d} />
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
  const setActiveLevel = useStore((s) => s.setActiveLevel)
  const multi = house.levels.length > 1
  return (
    <>
      <Checks />
      <Section title={`Rooms · ${sim.zones.rooms.length}`}>
        {sim.zones.rooms.length === 0 && <p className="muted">Closed rooms appear here automatically once walls enclose a space.</p>}
        {[...house.levels].reverse().map((level) => {
          const rooms = sim.zones.rooms.filter((r) => r.levelId === level.id)
          if (!rooms.length) return null
          return (
            <div key={level.id} className="list">
              {multi && <div className="list__group">{level.name}</div>}
              {rooms.map((r) => {
                return (
                  <button
                    key={r.key}
                    className="list__row"
                    onClick={() => {
                      setActiveLevel(r.levelId)
                      select({ kind: 'room', id: r.key })
                    }}
                  >
                    <span className="list__main">
                      {r.name}
                      {r.ufh && <span className="badge">{r.ufh.surface === 'wall' ? 'Wall' : r.ufh.surface === 'ceiling' ? 'Ceiling' : 'Floor'} heating</span>}
                    </span>
                    <span className="list__meta">{r.area.toFixed(1)} m²</span>
                    <span className="list__value">{r.heated ? `${r.setpoint.toFixed(1)} °C` : 'Unheated'}</span>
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
              <span className="list__main">{HEAT_SOURCES[s.type].label}</span>
              <span className="list__value">{(s.capacity / 1000).toFixed(1)} kW</span>
            </button>
          ))}
          {house.devices.map((d) => (
            <button
              key={d.id}
              className="list__row"
              onClick={() => {
                setActiveLevel(d.levelId)
                select({ kind: 'device', id: d.id })
              }}
            >
              <PlugIcon kind={d.kind} />
              <span className="list__main">{DEVICE_LABELS[d.kind]}</span>
              <span className="list__meta">{house.levels.length > 1 ? house.levels.find((l) => l.id === d.levelId)?.name : ''}</span>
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
            <span className="list__value">{house.walls.filter((w) => !w.open).length}</span>
          </div>
        </div>
      </Section>
      <p className="panel__help">
        Click anything to change it. Draw with <kbd>W</kbd> walls or <kbd>R</kbd> rooms, cut in <kbd>N</kbd> windows and <kbd>D</kbd> doors, and press <kbd>E</kbd> to add everything else.
      </p>
    </>
  )
}

/** What needs attention, each with a button that solves it where that is possible. */
function Checks() {
  const sim = useSimulation()
  const runFix = useStore((s) => s.runFix)
  if (!sim.warnings.length) return null
  return (
    <Section title={`Checks · ${sim.warnings.length}`}>
      <ul className="warnings">
        {sim.warnings.map((w, i) => (
          <li key={i} className={`warnings__item warnings__item--${w.level}`}>
            {w.level === 'warn' ? <AlertTriangle size={14} /> : <Info size={14} />}
            <span>
              {w.text}
              {w.fix && (
                <button className="btn btn--xs warnings__fix" onClick={() => runFix(w.fix!)}>
                  <Wrench size={11} /> {w.fix.label}
                </button>
              )}
            </span>
          </li>
        ))}
      </ul>
    </Section>
  )
}

const DEVICE_ICONS = { airco: Snowflake, stove: FlameKindling, tank: Droplets, charger: Car }
function PlugIcon({ kind }: { kind: keyof typeof DEVICE_ICONS }) {
  const Icon = DEVICE_ICONS[kind]
  return <Icon size={14} className="list__icon" />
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
  const house = useStore((s) => s.house)
  const contacts = sim.zones.rooms.flatMap((r) => r.exterior.filter((c) => c.id === wall.id).map((c) => ({ room: r.index, area: c.area, boundary: c.boundary })))
  const extArea = contacts.reduce((a, c) => a + c.area, 0)
  const simSettings = useStore((st) => st.house.simulation)
  const otherTemp = wall.exposure === 'neighbour' ? simSettings.neighbourTemp : wall.exposure === 'unheated' ? simSettings.unheatedTemp : simSettings.outsideMean
  const inSoil = wall.exposure === 'ground' ? soilContacts(house, sim.zones.rooms).filter((g) => g.wallId === wall.id) : []
  const soilArea = inSoil.reduce((a, g) => a + g.area, 0)
  // In the ground the soil adds its own insulation, so the room's temperature and the soil's decide.
  const lossAtMean = extArea * wall.uValue * (simSettings.setpoint - otherTemp)
  const sideLabel =
    wall.exposure === 'neighbour' ? 'Solid wall shared with neighbour' : wall.exposure === 'unheated' ? 'Solid wall facing unheated space' : wall.exposure === 'ground' ? 'Solid wall against soil' : 'Solid wall exposed to outside'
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
        {!wall.layers && <NumberField label="Thickness" value={wall.thickness} step={0.01} min={0.05} max={1} unit="m" onChange={(v) => update(wall.id, { thickness: v })} />}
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
            { value: 'ground', label: 'Soil', title: 'Against the ground. A basement that sticks out has outside air above garden level' },
          ]}
        />
        <p className="muted small">Only matters where the wall is on the edge of the building. Interior walls between your own rooms are detected automatically.</p>
      </Section>
      <Section title="Construction">
        {!wall.layers && (
          <>
            <SelectField
              label="Preset"
              value={preset}
              options={[{ value: -1, label: 'Custom' }, ...WALL_PRESETS.map((p, i) => ({ value: i, label: p.label }))]}
              onChange={(i) => i >= 0 && update(wall.id, { uValue: WALL_PRESETS[i].uValue, thickness: WALL_PRESETS[i].thickness })}
            />
            <NumberField label="U-value" value={wall.uValue} step={0.01} min={0.05} max={6} unit="W/m²K" onChange={(v) => update(wall.id, { uValue: v })} />
          </>
        )}
        <LayersEditor wall={wall} />
        {wall.layers && (
          <dl className="kv">
            <dt>U-value · thickness</dt>
            <dd>
              {wall.uValue.toFixed(2)} W/m²K · {(wall.thickness * 100).toFixed(1)} cm
            </dd>
          </dl>
        )}
        <button className="btn btn--subtle" onClick={() => updateAll(wall.levelId, { uValue: wall.uValue, thickness: wall.thickness, layers: wall.layers })}>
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
          <dd>{extArea > 0 ? `${(wall.exposure === 'ground' ? soilArea : extArea).toFixed(1)} m²` : 'Interior'}</dd>
          {soilArea > 0 && (
            <>
              {extArea - soilArea > 0.05 && (
                <>
                  <dt>Above the ground</dt>
                  <dd>{(extArea - soilArea).toFixed(1)} m²</dd>
                </>
              )}
              <dt>U-value with the soil</dt>
              <dd>{(inSoil.reduce((a, g) => a + g.area * g.uValue, 0) / soilArea).toFixed(2)} W/m²K</dd>
            </>
          )}
          {extArea > 0 && wall.exposure !== 'ground' && (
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
  const electric = isElectricRadiator(r)
  const src = electric ? undefined : house.heatSources[0]
  const time = useNow()
  const now = sim.on?.radiators[r.id]?.[t] ?? 0
  const flow = src ? flowTemperature(src, house.simulation.outsideMean, house.simulation.setpoint) : 0
  const atFlow = src ? radiatorOutput(r, flow, src.systemDeltaT, room?.setpoint ?? house.simulation.setpoint) : 0
  return (
    <>
      <InspectorHeader icon={<Heater size={15} />} title={RADIATOR_KINDS[r.kind].label} onDelete={del} actions={<CopyButton onCopy={() => copyRadiator(r.id)} />} />
      <RadiatorClipboard r={r} />
      <Section title="Type">
        <SelectField
          label="Kind"
          value={r.kind}
          options={(Object.keys(RADIATOR_KINDS) as RadiatorKind[]).map((k) => ({ value: k, label: RADIATOR_KINDS[k].label }))}
          onChange={(kind) => update(r.id, { kind, ratedOutput: RADIATOR_KINDS[kind].ratedOutput, width: RADIATOR_KINDS[kind].width, height: RADIATOR_KINDS[kind].height })}
        />
        <p className="muted small">{RADIATOR_KINDS[r.kind].hint}.</p>
      </Section>
      <Section title="Size">
        <NumberField label="Width" value={r.width} step={0.1} min={0.3} max={4} unit="m" onChange={(v) => update(r.id, { width: v })} />
        <NumberField label="Height" value={r.height} step={0.05} min={0.2} max={2} unit="m" onChange={(v) => update(r.id, { height: v })} />
        <NumberField
          label={electric ? 'Power' : 'Rated output'}
          value={r.ratedOutput}
          step={50}
          min={100}
          max={10000}
          unit="W"
          hint={electric ? 'Electricity it uses, all of which becomes heat' : 'Output with water of 75/65 °C, as in the catalogue (EN 442). It gives less with cooler water'}
          onChange={(v) => update(r.id, { ratedOutput: v })}
        />
      </Section>
      <Section title="Performance">
        <dl className="kv">
          <dt>Room</dt>
          <dd>{room?.name ?? <span className="text-warn">Not in a room</span>}</dd>
          {src && (
            <>
              <dt>Output at {flow.toFixed(0)} °C flow</dt>
              <dd>{fmtW(atFlow)}</dd>
            </>
          )}
          {!electric && !src && (
            <>
              <dt>Water</dt>
              <dd className="text-warn">No heat source yet</dd>
            </>
          )}
          <dt>Output · {time}</dt>
          <dd>{fmtW(now)}</dd>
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
  const time = useNow()
  const room = sim.zones.rooms.find((r) => r.key === roomKey)
  if (!room) return <p className="muted pad">This room no longer exists.</p>
  const i = room.index
  const loss = sim.losses[i]
  const tag = house.roomTags.find((x) => x.id === room.tagId)
  const selectGroup = useStore((s) => s.selectGroup)
  const save = (p: Partial<RoomTag>) =>
    upsert(
      {
        ...tag,
        levelId: room.levelId,
        position: tag?.position ?? room.label,
        name: tag?.name ?? room.name,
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
  const ok = !room.heated || loss.radiatorCapacity + loss.ufhCapacity >= loss.total * 0.98
  return (
    <>
      <InspectorHeader icon={<span className="swatch" style={{ background: tempCSS(sim.on?.rooms[i][t] ?? room.setpoint, room.setpoint) }} />} title={room.name}
        actions={
          <button className="icon-btn icon-btn--ghost" onClick={() => selectGroup(roomSelection(house, room))} aria-label="Select walls and contents" data-tip="Select its walls and contents, to move or copy">
            <BoxSelect size={15} />
          </button>
        }
      />
      <Section title="Room">
        <div className="field">
          <span className="field__label">Name</span>
          <span className="field__input field__input--text">
            <NameInput value={room.name} onChange={(name) => save({ name })} label="Room name" />
          </span>
        </div>
        <RoomKindFields room={room} tag={tag} save={save} />
        {room.heated && (
          <CheckField
            label="Own temperature"
            hint={room.type && ROOM_TYPES[room.type].setpoint ? `A ${ROOM_TYPES[room.type].label.toLowerCase()} starts at ${ROOM_TYPES[room.type].setpoint} °C` : 'Otherwise it follows the thermostat of the house'}
            checked={custom}
            onChange={(on) => save({ setpoint: on ? room.setpoint : undefined })}
          />
        )}
        {room.heated && custom && <NumberField label="Temperature" value={room.setpoint} step={0.5} min={5} max={30} unit="°C" onChange={(v) => save({ setpoint: v })} />}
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
          {room.heated
            ? `At ${house.simulation.outsideMean} °C outside (daily mean) and ${room.setpoint} °C inside.`
            : `Unheated: at ${house.simulation.outsideMean} °C outside it settles at about ${sim.designTemps[i].toFixed(1)} °C, on heat from the rooms around it.`}
          {loss.recovered > 0.5 && ` Heat recovery keeps ${fmtW(loss.recovered)} in.`}
        </p>
      </Section>
      <UnderfloorSection room={room} tagUfh={tag?.ufh} onChange={(ufh) => save({ ufh })} />
      <RoomExtras room={room} tag={tag} save={save} Hours={HourPainter} />
      <Section title="Heating">
        <dl className="kv">
          <dt>Radiators</dt>
          <dd>{room.radiatorIds.length}</dd>
          <dt>Solar gains, average</dt>
          <dd>{fmtW(sim.solarByRoom[i] ?? 0)}</dd>
          <dt>Can give at most</dt>
          <dd className={ok ? '' : 'text-warn'}>
            {fmtW(loss.radiatorCapacity + loss.ufhCapacity)} {ok ? '' : '· too little'}
          </dd>
          <dt>{time}, heating on</dt>
          <dd>{sim.on ? `${sim.on.rooms[i][t].toFixed(1)} °C` : '—'}</dd>
          <dt>{time}, heating off</dt>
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
      <BasementSection />
      <UnderlaySection />
      <RoofSection />
      <BoundariesSection />
      <Section title="Insulation">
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
      <SummerSection />
      <Fold title="More" hint="Turn the house, heat storage, new walls">
        <WholeHouseSection />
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
      </Fold>
    </>
  )
}

function ClimateTab() {
  const s = useStore((st) => st.house.simulation)
  const update = useStore((st) => st.updateSimulation)
  return (
    <>
      <Section title="Thermostat">
        <NumberField label="Temperature" value={s.setpoint} step={0.5} min={10} max={28} unit="°C" hint="For every room without its own temperature" onChange={(v) => update({ setpoint: v })} />
        <ScheduleEditor />
      </Section>
      <ClimateDataSection />
      <SiteSection />
      <Section title={`Weather in the ${s.durationHours} h run`}>
        <NumberField label="Average outside" value={s.outsideMean} step={0.5} min={-30} max={25} unit="°C" onChange={(v) => update({ outsideMean: v })} />
        <NumberField label="Day and night differ" value={s.outsideSwing} step={0.5} min={0} max={15} unit="± K" hint="Coldest around 04:00, warmest around 16:00" onChange={(v) => update({ outsideSwing: v })} />
        <SelectField label="Month" value={s.month} options={MONTHS.map((m, i) => ({ value: i + 1, label: m }))} onChange={(month) => update({ month })} />
        <NumberField label="Clouds" value={s.cloudCover * 100} step={5} min={0} max={100} unit="%" hint="0 % is a clear sky, 100 % fully overcast (no direct sun)" onChange={(v) => update({ cloudCover: v / 100 })} />
        <Advanced>
          <NumberField label="Length of the run" value={s.durationHours} step={6} min={6} max={336} unit="h" onChange={(v) => update({ durationHours: v })} />
          <NumberField label="Ground temperature" value={s.groundTemp} step={0.5} min={-5} max={20} unit="°C" onChange={(v) => update({ groundTemp: v })} />
        </Advanced>
      </Section>
      <Section title="Next door">
        <NumberField label="Heated neighbours" value={s.neighbourTemp} step={0.5} min={5} max={25} unit="°C" hint="Temperature behind party walls, floors and ceilings" onChange={(v) => update({ neighbourTemp: v })} />
        <NumberField label="Unheated spaces" value={s.unheatedTemp} step={0.5} min={-10} max={20} unit="°C" hint="Temperature of shared stairwells, crawl spaces and lofts" onChange={(v) => update({ unheatedTemp: v })} />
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
  const glazed = isWindow || opening.gValue > 0
  const summer = useStore((st) => st.house.building.summer)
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
        title={isWindow ? 'Window' : glazed ? 'Glass door' : 'Door'}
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
        <Advanced label="Exact values">
          <NumberField label="U-value" value={opening.uValue} step={0.05} min={0.3} max={7} unit="W/m²K" onChange={(v) => patch({ uValue: v })} />
          {glazed && (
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
        </Advanced>
      </Section>
      {glazed && (
        <Section title="Shading">
          {!!contact?.c.sunk && <p className="muted small">{Math.round(contact.c.sunk * 100)}% of this {isWindow ? 'window' : 'door'} is below the garden and gets its light through a light well.</p>}
          <CheckField
            label="Automatic outside screen"
            hint={summer.autoScreens ? 'Switched on for every window in the Building tab' : 'Lowers itself when the sun would overheat the room'}
            checked={!!opening.autoScreen || summer.autoScreens}
            disabled={summer.autoScreens}
            onChange={(autoScreen) => patch({ autoScreen })}
          />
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
            label="Always shaded"
            value={opening.shading * 100}
            step={5}
            min={0}
            max={100}
            unit="%"
            hint="Share of sunlight blocked all year by curtains, film or something right in front"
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
              {glazed && (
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
  const addBasement = useStore((s) => s.addBasement)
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
          <NameInput className="floor-row__name" value={l.name} onChange={(name) => update(l.id, { name })} label="Floor name" />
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
      {!levels[0].basement && (
        <button className="btn btn--subtle" onClick={addBasement}>
          <Plus size={13} /> Add basement
        </button>
      )}
    </Section>
  )
}

function BasementSection() {
  const house = useStore((s) => s.house)
  const level = house.levels.find((l) => l.basement)
  const update = useStore((s) => s.updateLevel)
  const updateBuilding = useStore((s) => s.updateBuilding)
  const sim = useSimulation()
  if (!level) return null
  const depth = basementDepth(level)
  const floor = soilContacts(house, sim.zones.rooms).find((g) => g.element === 'floor')
  const rooms = sim.zones.rooms.filter((r) => r.levelId === level.id)
  return (
    <Section title="Basement">
      <NumberField
        label="Depth below ground"
        value={depth}
        step={0.1}
        min={MIN_BASEMENT_DEPTH}
        max={level.height}
        unit="m"
        hint="From the garden down to the basement floor. Less than the floor height leaves the top of the basement above the ground"
        onChange={(v) => update(level.id, { depth: v })}
      />
      <NumberField
        label="Floor U-value"
        value={basementFloorU(house, level)}
        step={0.05}
        min={0.05}
        max={5}
        unit="W/m²K"
        hint="The floor itself, without the soil. Bare concrete is about 3, with 10 cm of insulation about 0.3"
        onChange={(floorU) => update(level.id, { floorU })}
      />
      <NumberField
        label="Ceiling U-value"
        value={floorBelowU(house, level)}
        step={0.05}
        min={0.1}
        max={5}
        unit="W/m²K"
        hint="Between the basement and the rooms above. Matters most when the basement is not heated"
        onChange={(ceilingU) => update(level.id, { ceilingU })}
      />
      <Advanced>
        <SelectField
          label="Soil"
          value={house.building.soil}
          options={(Object.keys(SOILS) as SoilType[]).map((k) => ({ value: k, label: SOILS[k].label }))}
          onChange={(soil) => updateBuilding({ soil })}
        />
      </Advanced>
      <dl className="kv">
        {floor && (
          <>
            <dt>Floor with the soil</dt>
            <dd>{floor.uValue.toFixed(2)} W/m²K</dd>
          </>
        )}
        {rooms
          .filter((r) => !r.heated)
          .map((r) => (
            <Fragment key={r.key}>
              <dt>{r.name} settles at</dt>
              <dd>{sim.designTemps[r.index].toFixed(1)} °C</dd>
            </Fragment>
          ))}
      </dl>
      <p className="muted small">To heat it, select the room and change its use. For a side that opens onto a lower garden, set that wall's other side to <em>Outside</em>.</p>
    </Section>
  )
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

function SiteSection() {
  const s = useStore((st) => st.house.simulation)
  const update = useStore((st) => st.updateSimulation)
  return (
    <Section title="Site">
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
        label="Draughts"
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
        <dd>{Math.round(sim.zones.rooms.reduce((a, r) => a + (b.infiltration * r.leak + v.rate) * r.volume, 0))} m³/h</dd>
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
  const party = useStore((s) => s.house.walls.filter((w) => w.exposure === 'neighbour' || w.exposure === 'unheated').length)
  const basement = useStore((s) => s.house.levels.some((l) => l.basement))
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
        label={basement ? 'Below ground floor' : 'Below lowest floor'}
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
          { value: 'mansard' as const, label: 'Mansard (steep, then flatter)' },
          { value: 'shed' as const, label: 'Shed (one slope)' },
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

const ROOF_LABEL: Record<RoofSectionModel['type'], string> = { flat: 'Flat', gable: 'Gable', hip: 'Hip', shed: 'Shed', mansard: 'Mansard' }

/** Building tab: the drawn roof sections and the defaults for new ones. */
function RoofSection() {
  const b = useStore((s) => s.house.building)
  const roofs = useStore((s) => s.house.roofs)
  const levels = useStore((s) => s.house.levels)
  const update = useStore((s) => s.updateBuilding)
  const setEditRoof = useStore((s) => s.setEditRoof)
  const select = useStore((s) => s.select)
  const fitRoofTo = useStore((s) => s.fitRoofTo)
  const fit = () => {
    fitRoofTo(levels[levels.length - 1].id)
    setEditRoof(true)
  }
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
      <button className="btn btn--subtle" onClick={fit} data-tip="Replaces the roof on the top floor by one that follows its outer walls">
        Fit a roof to the outline
      </button>
      <Advanced label="Shape for new sections">
        <RoofFields value={b.roof} onChange={(p) => update({ roof: { ...b.roof, ...p } })} allowFlat={false} />
      </Advanced>
    </Section>
  )
}

/** Rarer shapes: a roof that starts below the ceiling, a flat top, sloped-back gables. */
function RoofCuts({ section, onChange }: { section: RoofSectionModel; onChange: (p: Partial<RoofSectionModel>) => void }) {
  const ends = [
    ['a', 'Sloped start'],
    ['b', 'Sloped end'],
  ] as const
  return (
    <Advanced label="Low walls, flat top, sloped ends">
      <NumberField
        label="Starts below ceiling"
        value={section.drop ?? 0}
        step={0.1}
        min={0}
        max={12}
        unit="m"
        hint="Lowers the roof, so rooms under it get low side walls and sloped ceilings"
        onChange={(drop) => onChange({ drop: drop || undefined })}
      />
      {(section.type === 'gable' || section.type === 'hip') && (
        <NumberField label="Flat top" value={section.flatTop ?? 0} step={0.1} min={0} max={20} unit="m" hint="Width of a flat strip where the ridge would be" onChange={(flatTop) => onChange({ flatTop: flatTop || undefined })} />
      )}
      {section.type === 'gable' &&
        ends.map(([key, label]) => (
          <NumberField
            key={key}
            label={label}
            value={Math.round((section.halfHip?.[key] ?? 0) * 100)}
            step={5}
            min={0}
            max={100}
            unit="%"
            hint="Half-hip: how much of the gable leans back as roof, from the ridge down"
            onChange={(v) => onChange({ halfHip: { ...section.halfHip, [key]: v / 100 } })}
          />
        ))}
    </Advanced>
  )
}

/** Inspector for one drawn roof section. */
function RoofInspector({ section }: { section: RoofSectionModel }) {
  const setTool = useStore((s) => s.setTool)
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
        {section.type !== 'flat' && <RoofCuts section={section} onChange={patch} />}
        {section.type !== 'flat' && (
          <div className="btn-row">
            <button className="btn" onClick={() => setTool('roofWindow')}>
              <PanelTop size={13} /> Roof window
            </button>
            <button className="btn" onClick={() => setTool('dormer')}>
              <DormerIcon size={13} /> Dormer
            </button>
          </div>
        )}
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

/** 24 hour cells: click or drag to paint warm (dark) and cooler (light) hours. */
function HourPainter({ hours: saved, onChange }: { hours: boolean[]; onChange: (h: boolean[]) => void }) {
  const paint = useRef<boolean | null>(null)
  const draft = useRef<boolean[] | null>(null)
  const [preview, setPreview] = useState<boolean[] | null>(null)
  const hours = preview ?? saved
  const commit = () => {
    if (draft.current) onChange(draft.current)
    draft.current = null
    paint.current = null
    setPreview(null)
  }
  const apply = (h: number) => {
    if (paint.current === null) return
    const next = [...(draft.current ?? saved)]
    next[h] = paint.current
    draft.current = next
    setPreview(next)
  }
  return (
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
            onKeyDown={(e) => {
              if (e.key !== 'Enter' && e.key !== ' ') return
              e.preventDefault()
              onChange(saved.map((v, k) => (k === h ? !v : v)))
            }}
            aria-pressed={on}
            aria-label={`${h}:00 ${on ? 'warm' : 'cooler'}`}
            title={`${String(h).padStart(2, '0')}:00–${String(h + 1).padStart(2, '0')}:00 · ${on ? 'warm' : 'cooler'}`}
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
    </>
  )
}

function ScheduleEditor() {
  const sched = useStore((s) => s.house.simulation.schedule)
  const update = useStore((s) => s.updateSimulation)
  const set = (p: Partial<typeof sched>) => update({ schedule: { ...sched, ...p } })
  return (
    <>
      <CheckField label="Cooler at night or when away" checked={sched.enabled} onChange={(enabled) => set({ enabled })} />
      {sched.enabled && (
        <>
          <HourPainter hours={sched.comfortHours} onChange={(comfortHours) => set({ comfortHours })} />
          <NumberField label="Lower by" value={sched.setback} step={0.5} min={0} max={10} unit="°C" hint="How much lower the thermostat goes in the light hours" onChange={(setback) => set({ setback })} />
          <CheckField label="Smart thermostat" hint="Starts early enough to be warm when the warm hours begin" checked={sched.preheat} onChange={(preheat) => set({ preheat })} />
          <p className="muted small">Click or drag across the hours: orange is warm. A room can have its own hours in its settings.</p>
        </>
      )}
    </>
  )
}

function UnderfloorSection({ room, tagUfh, onChange }: { room: Room; tagUfh?: UnderfloorSettings; onChange: (u: UnderfloorSettings) => void }) {
  const sim = useSimulation()
  const t = useTimeIndex()
  const time = useNow()
  const src = useStore((s) => s.house.heatSources[0])
  const u = tagUfh ?? { ...DEFAULT_UFH, enabled: false }
  const set = (p: Partial<UnderfloorSettings>) => onChange({ ...u, ...p })
  const surface = u.surface ?? 'floor'
  const loss = sim.losses[room.index]
  const out = sim.on?.ufh[room.index]?.[t]
  const floorNow = sim.on?.floorTemp[room.index]?.[t]
  const covered = room.area * u.coverage
  return (
    <Section title="Floor, wall or ceiling heating">
      <CheckField label="Pipes in this room" checked={u.enabled} onChange={(enabled) => set({ enabled })} />
      {u.enabled && (
        <>
          <Segmented
            size="sm"
            value={surface}
            onChange={(v) => set({ surface: v })}
            options={[
              { value: 'floor', label: 'Floor' },
              { value: 'wall', label: 'Wall' },
              { value: 'ceiling', label: 'Ceiling' },
            ]}
          />
          <Segmented
            size="sm"
            value={u.system}
            onChange={(system) => set({ system })}
            options={[
              { value: 'wet', label: surface === 'floor' ? 'In screed' : 'In plaster', title: 'Pipes in a thick layer: lots of stored heat, slow to react' },
              { value: 'dry', label: 'Dry panels', title: 'Thin panels: reacts faster' },
            ]}
          />
          <SelectField
            label="Pipe spacing"
            value={u.pipeSpacing}
            options={[100, 150, 200, 300].map((v) => ({ value: v, label: `${v} mm` }))}
            onChange={(pipeSpacing) => set({ pipeSpacing })}
          />
          {surface === 'floor' && <SelectField label="Floor covering" value={u.covering} options={FLOOR_COVERINGS} onChange={(covering) => set({ covering })} />}
          <NumberField
            label="Coverage"
            value={u.coverage * 100}
            step={5}
            min={10}
            max={100}
            unit="%"
            hint="Share of the floor area that has pipes"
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
            <dt>Output · {time}</dt>
            <dd>{out !== undefined ? fmtW(out) : '—'}</dd>
            <dt>Surface · {time}</dt>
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
    <Section title="Climate for the year">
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
            Use typical {month} in the {s.durationHours} h run
          </button>
          <p className="muted small">Drives the Year view in Results. Approximate climate averages with simulated day-to-day weather.</p>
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
  const matches = r.kind === copied.kind && r.width === copied.width && r.height === copied.height && r.ratedOutput === copied.ratedOutput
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
          {copied.width.toFixed(2)} × {copied.height.toFixed(2)} m · {RADIATOR_KINDS[copied.kind].label}, {Math.round(copied.ratedOutput).toLocaleString()} W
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

