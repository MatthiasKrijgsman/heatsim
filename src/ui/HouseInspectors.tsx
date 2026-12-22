import { useRef, useState } from 'react'
import { Building2, Copy, FlipHorizontal2, FlipVertical2, ImagePlus, MousePointerClick, PanelTop, Plus, RotateCw, Ruler, SquareDashed, Trash2, TreeDeciduous, X } from 'lucide-react'
import type { Dormer, Obstacle, RoofWindow } from '../model/types'
import type { HeatingSchedule, House, RoomTag, RoomType, Selection, Stairwell, Wall } from '../model/types'
import { MATERIALS, ROOM_TYPES, WINDOW_PRESETS, layersU } from '../model/defaults'
import { groupBounds, transformGroup, transformHouse, type PlanTransform } from '../model/edit'
import { sectionShape } from '../model/roof'
import { dormerGeometry, faceOutward, roofGeometry, roofWindowFits } from '../model/roofGeometry'
import { compassLabel, planAzimuth } from '../sim/solar'
import type { Room } from '../sim/zones'
import { useActiveLevel, useStore } from '../store/useStore'
import { useSimulation } from '../store/useSimulation'
import { Advanced, CheckField, NumberField, Section, Segmented, SelectField } from './controls'
import { DormerIcon, StairsIcon } from './icons'
import { InspectorHeader } from './InspectorHeader'
import { fmtW } from './format'

/* ---------------- several objects ---------------- */

const KIND_NAMES: Partial<Record<Selection['kind'], [string, string]>> = {
  wall: ['wall', 'walls'],
  radiator: ['radiator', 'radiators'],
  heatSource: ['heat source', 'heat sources'],
  device: ['device', 'devices'],
  stairwell: ['stairwell', 'stairwells'],
  obstacle: ['garden object', 'garden objects'],
}

/** Turn or mirror the selected things around their own middle, as one undo step. */
function turnGroup(sels: Selection[], make: (cx: number, cy: number) => PlanTransform) {
  const st = useStore.getState()
  st.commit((h) => {
    const b = groupBounds(h, sels)
    if (!b) return h
    // A quarter turn around a grid point keeps everything on the grid.
    const g = st.snap ? st.gridSize : 0.01
    const at = (v: number) => Math.round(v / g) * g
    return transformGroup(h, sels, make(at((b.x0 + b.x1) / 2), at((b.y0 + b.y1) / 2)))
  })
}

export function GroupInspector({ group }: { group: Selection[] }) {
  const del = useStore((s) => s.deleteSelection)
  const duplicate = useStore((s) => s.duplicateSelection)
  const counts = new Map<Selection['kind'], number>()
  for (const g of group) counts.set(g.kind, (counts.get(g.kind) ?? 0) + 1)
  return (
    <>
      <InspectorHeader icon={<MousePointerClick size={15} />} title={`${group.length} selected`} onDelete={del} />
      <Section title="Selection">
        <p className="muted">
          {[...counts].map(([k, n]) => `${n} ${KIND_NAMES[k]?.[n === 1 ? 0 : 1] ?? k}`).join(', ')}
        </p>
        <TurnButtons onTurn={(make) => turnGroup(group, make)} />
        <button className="btn btn--subtle" onClick={duplicate}>
          <Copy size={13} /> Duplicate
        </button>
        <p className="muted small">Drag any of them to move them all. Shift+click adds or removes one. Windows, doors and room names move along with their walls.</p>
      </Section>
    </>
  )
}

function TurnButtons({ onTurn }: { onTurn: (make: (cx: number, cy: number) => PlanTransform) => void }) {
  return (
    <div className="btn-row">
      <button className="btn" onClick={() => onTurn((cx, cy) => ({ kind: 'rotate', cx, cy }))} data-tip="A quarter turn">
        <RotateCw size={13} /> Turn
      </button>
      <button className="btn" onClick={() => onTurn((cx, cy) => ({ kind: 'mirror', axis: 'x', cx, cy }))} data-tip="Swap left and right">
        <FlipHorizontal2 size={13} /> Mirror
      </button>
      <button className="btn" onClick={() => onTurn((cx, cy) => ({ kind: 'mirror', axis: 'y', cx, cy }))} data-tip="Swap front and back">
        <FlipVertical2 size={13} /> Flip
      </button>
    </div>
  )
}

/** Building tab: turn or mirror everything at once. */
export function WholeHouseSection() {
  const commit = useStore((s) => s.commit)
  return (
    <Section title="Whole house">
      <TurnButtons onTurn={(make) => commit((h) => transformHouse(h, make))} />
      <p className="muted small">Roofs, panels and everything inside move along. North stays where it is.</p>
    </Section>
  )
}

/** The walls around a room and what stands in it. */
export function roomSelection(h: House, room: Room): Selection[] {
  return [
    ...room.wallIds.filter((id) => h.walls.some((w) => w.id === id)).map((id) => ({ kind: 'wall' as const, id })),
    ...room.radiatorIds.map((id) => ({ kind: 'radiator' as const, id })),
    ...room.deviceIds.map((id) => ({ kind: 'device' as const, id })),
  ]
}

/* ---------------- stairs, garden, roof ---------------- */

export function StairwellInspector({ s }: { s: Stairwell }) {
  const update = useStore((st) => st.updateItem)
  const del = useStore((st) => st.deleteSelection)
  const levels = useStore((st) => st.house.levels)
  const i = levels.findIndex((l) => l.id === s.levelId)
  const open = s.kind === 'open'
  return (
    <>
      <InspectorHeader icon={open ? <SquareDashed size={15} /> : <StairsIcon size={15} />} title={open ? 'Open floor' : 'Stairs'} onDelete={del} />
      <Section title="Opening in the ceiling">
        <Segmented
          size="sm"
          value={s.kind}
          onChange={(kind) => update('stairwells', s.id, { kind })}
          options={[
            { value: 'stairs', label: 'Stairs' },
            { value: 'open', label: 'Open', title: 'A void or mezzanine' },
          ]}
        />
        <NumberField label="Width" value={s.x1 - s.x0} step={0.1} min={0.5} max={20} unit="m" onChange={(v) => update('stairwells', s.id, { x1: s.x0 + v })} />
        <NumberField label="Depth" value={s.y1 - s.y0} step={0.1} min={0.5} max={20} unit="m" onChange={(v) => update('stairwells', s.id, { y1: s.y0 + v })} />
        <p className="muted small">
          Joins {levels[i]?.name} and {levels[i + 1]?.name ?? 'nothing above'}. Warm air rises through it, so the floor below needs more heat and the floor above less.
        </p>
      </Section>
    </>
  )
}

export function ObstacleInspector({ o }: { o: Obstacle }) {
  const update = useStore((s) => s.updateItem)
  const del = useStore((s) => s.deleteSelection)
  const patch = (p: Partial<Obstacle>) => update('obstacles', o.id, p)
  const tree = o.kind === 'tree'
  return (
    <>
      <InspectorHeader icon={tree ? <TreeDeciduous size={15} /> : <Building2 size={15} />} title={tree ? 'Tree' : 'Neighbouring building'} onDelete={del} />
      <Section title="Size">
        <NumberField label="Height" value={o.height} step={0.5} min={1} max={60} unit="m" onChange={(height) => patch({ height })} />
        <NumberField label={tree ? 'Crown' : 'Width'} value={o.width} step={0.5} min={1} max={60} unit="m" onChange={(width) => patch(tree ? { width, depth: width } : { width })} />
        {!tree && <NumberField label="Depth" value={o.depth} step={0.5} min={1} max={60} unit="m" onChange={(depth) => patch({ depth })} />}
        <p className="muted small">Shades windows and solar panels. {tree ? 'Without leaves, from November to April, most of the light gets through.' : 'It does not exchange heat with the house.'}</p>
      </Section>
    </>
  )
}

function useFace(roofId: string, face: number) {
  const house = useStore((s) => s.house)
  const roof = house.roofs.find((r) => r.id === roofId)
  const shape = roof && sectionShape(house, roof)
  return { house, roof, face: shape ? roofGeometry(shape).faces[face] : undefined }
}

/** Where the light goes: into a room, or lost in a cold loft. */
function LitRoom({ id, roofId }: { id: string; roofId: string }) {
  const sim = useSimulation()
  const updateRoof = useStore((s) => s.updateRoof)
  const roof = useStore((s) => s.house.roofs.find((r) => r.id === roofId))
  const room = sim.zones.rooms.find((r) => r.roofGlass.some((g) => g.id === id))
  if (room)
    return (
      <dl className="kv">
        <dt>Room</dt>
        <dd>{room.name}</dd>
        <dt>Sun through the glass, average</dt>
        <dd>{fmtW(sim.solarByWindow[id] ?? 0)}</dd>
      </dl>
    )
  if (roof?.insulation === 'ceiling')
    return (
      <>
        <p className="small text-warn">It opens into a cold loft, so no room gets its light or space.</p>
        <button className="btn btn--subtle" onClick={() => updateRoof(roofId, { insulation: 'slope' })}>
          Insulate this roof at the slope
        </button>
      </>
    )
  return <p className="small text-warn">There is no closed room under it.</p>
}

export function RoofWindowInspector({ w }: { w: RoofWindow }) {
  const update = useStore((s) => s.updateItem)
  const del = useStore((s) => s.deleteSelection)
  const { house, face } = useFace(w.roofId, w.face)
  if (!face) return <p className="muted pad">This roof window's slope no longer exists.</p>
  const patch = (p: Partial<RoofWindow>) => update('roofWindows', w.id, p)
  const preset = WINDOW_PRESETS.findIndex((p) => p.uValue === w.uValue && p.gValue === w.gValue)
  return (
    <>
      <InspectorHeader icon={<PanelTop size={15} />} title="Roof window" onDelete={del} />
      <Section title="Size">
        <NumberField label="Width" value={w.width} step={0.05} min={0.4} max={3} unit="m" onChange={(width) => patch({ width })} />
        <NumberField label="Length" value={w.height} step={0.05} min={0.4} max={3} unit="m" onChange={(height) => patch({ height })} />
        {!roofWindowFits(w, face) && <p className="small text-warn">It hangs over the edge of this slope.</p>}
      </Section>
      <Section title="Glass">
        <SelectField
          label="Preset"
          value={preset}
          options={[{ value: -1, label: 'Custom' }, ...WINDOW_PRESETS.map((p, i) => ({ value: i, label: p.label }))]}
          onChange={(i) => i >= 0 && patch({ uValue: WINDOW_PRESETS[i].uValue, gValue: WINDOW_PRESETS[i].gValue })}
        />
        <CheckField label="Automatic outside screen" checked={!!w.autoScreen || house.building.summer.autoScreens} disabled={house.building.summer.autoScreens} onChange={(autoScreen) => patch({ autoScreen })} />
        <Advanced>
          <NumberField label="U-value" value={w.uValue} step={0.05} min={0.3} max={7} unit="W/m²K" onChange={(uValue) => patch({ uValue })} />
          <NumberField label="g-value" value={w.gValue} step={0.05} min={0} max={0.9} hint="Share of the sun's energy that ends up inside" onChange={(gValue) => patch({ gValue })} />
          <NumberField label="Always shaded" value={w.shading * 100} step={5} min={0} max={100} unit="%" onChange={(v) => patch({ shading: v / 100 })} />
        </Advanced>
      </Section>
      <Section title="Result">
        <dl className="kv">
          <dt>Faces</dt>
          <dd>
            {compassLabel(planAzimuth(faceOutward(face), house.simulation.northAngle))}, {Math.round((face.tilt * 180) / Math.PI)}°
          </dd>
        </dl>
        <LitRoom id={w.id} roofId={w.roofId} />
      </Section>
    </>
  )
}

export function DormerInspector({ d }: { d: Dormer }) {
  const update = useStore((s) => s.updateItem)
  const del = useStore((s) => s.deleteSelection)
  const { face } = useFace(d.roofId, d.face)
  const g = face && dormerGeometry(d, face)
  if (!g) return <p className="muted pad">This dormer's slope no longer exists.</p>
  const patch = (p: Partial<Dormer>) => update('dormers', d.id, p)
  const preset = WINDOW_PRESETS.findIndex((p) => p.uValue === d.windowU && p.gValue === d.gValue)
  return (
    <>
      <InspectorHeader icon={<DormerIcon size={15} />} title="Dormer" onDelete={del} />
      <Section title="Size">
        <NumberField label="Width" value={d.width} step={0.1} min={0.8} max={15} unit="m" onChange={(width) => patch({ width })} />
        <NumberField label="Front height" value={d.height} step={0.05} min={0.6} max={3} unit="m" onChange={(height) => patch({ height })} />
        <NumberField label="Glass in the front" value={d.glazing * 100} step={5} min={0} max={90} unit="%" onChange={(v) => patch({ glazing: v / 100 })} />
        {!g.fits && <p className="small text-warn">It does not fit on this slope. Make it lower or narrower, or drag it down.</p>}
      </Section>
      <Section title="Construction">
        <SelectField
          label="Glass"
          value={preset}
          options={[{ value: -1, label: 'Custom' }, ...WINDOW_PRESETS.map((p, i) => ({ value: i, label: p.label }))]}
          onChange={(i) => i >= 0 && patch({ windowU: WINDOW_PRESETS[i].uValue, gValue: WINDOW_PRESETS[i].gValue })}
        />
        <Advanced>
          <NumberField label="Walls and roof U" value={d.uValue} step={0.01} min={0.1} max={3} unit="W/m²K" onChange={(uValue) => patch({ uValue })} />
          <NumberField label="Glass U" value={d.windowU} step={0.05} min={0.3} max={7} unit="W/m²K" onChange={(windowU) => patch({ windowU })} />
          <NumberField label="g-value" value={d.gValue} step={0.05} min={0} max={0.9} onChange={(gValue) => patch({ gValue })} />
        </Advanced>
      </Section>
      <Section title="Result">
        <dl className="kv">
          <dt>Extra space</dt>
          <dd>{g.volume.toFixed(1)} m³</dd>
        </dl>
        <LitRoom id={d.id} roofId={d.roofId} />
      </Section>
    </>
  )
}

/* ---------------- walls ---------------- */

export function DividerInspector() {
  const del = useStore((s) => s.deleteSelection)
  return (
    <>
      <InspectorHeader icon={<SquareDashed size={15} />} title="Open division" onDelete={del} />
      <Section title="What it does">
        <p className="muted">Splits one open space into two rooms with their own name and thermostat. Air moves freely between them, so their temperatures stay close.</p>
      </Section>
    </>
  )
}

const DEFAULT_LAYERS = [
  { material: 'sandlime', thickness: 0.1 },
  { material: 'mineralwool', thickness: 0.12 },
  { material: 'cavity', thickness: 0.04 },
  { material: 'brick', thickness: 0.1 },
]

/** Build a wall up from its materials; thickness and U-value follow. */
export function LayersEditor({ wall }: { wall: Wall }) {
  const update = useStore((s) => s.updateWall)
  const layers = wall.layers
  const set = (next: NonNullable<Wall['layers']>) =>
    update(wall.id, { layers: next, uValue: layersU(next), thickness: Math.max(0.05, Math.round(next.reduce((a, l) => a + l.thickness, 0) * 1000) / 1000) })
  if (!layers)
    return (
      <button className="btn btn--subtle" onClick={() => set(DEFAULT_LAYERS)}>
        Build it up from layers
      </button>
    )
  const total = layers.reduce((a, l) => a + l.thickness, 0) || 1
  return (
    <div className="layers">
      <div className="layers__bar" aria-hidden>
        {layers.map((l, i) => (
          <span key={i} style={{ width: `${(l.thickness / total) * 100}%`, background: MATERIALS[l.material]?.color }} title={MATERIALS[l.material]?.label} />
        ))}
      </div>
      <div className="layers__ends">
        <span>Inside</span>
        <span>Outside</span>
      </div>
      {layers.map((l, i) => (
        <div className="layers__row" key={i}>
          <select
            value={l.material}
            aria-label={`Material of layer ${i + 1}`}
            onChange={(e) => set(layers.map((x, k) => (k === i ? { material: e.target.value, thickness: MATERIALS[e.target.value].thickness } : x)))}
          >
            {Object.entries(MATERIALS).map(([k, m]) => (
              <option key={k} value={k}>
                {m.label}
              </option>
            ))}
          </select>
          <NumberField label="" value={l.thickness * 100} step={0.5} min={0.5} max={60} precision={1} unit="cm" onChange={(v) => set(layers.map((x, k) => (k === i ? { ...x, thickness: v / 100 } : x)))} />
          <button className="icon-btn icon-btn--ghost" disabled={layers.length < 2} onClick={() => set(layers.filter((_, k) => k !== i))} aria-label={`Remove layer ${i + 1}`}>
            <X size={13} />
          </button>
        </div>
      ))}
      <div className="btn-row">
        <button className="btn" onClick={() => set([...layers, { material: 'plaster', thickness: 0.01 }])}>
          <Plus size={13} /> Layer
        </button>
        <button className="btn" onClick={() => update(wall.id, { layers: undefined })} data-tip="Keep the U-value, forget the layers">
          Stop using layers
        </button>
      </div>
    </div>
  )
}

/* ---------------- rooms ---------------- */

/** Type and heating of a room. Changing the type changes the setpoint that goes with it. */
export function RoomKindFields({ room, tag, save }: { room: Room; tag?: RoomTag; save: (p: Partial<RoomTag>) => void }) {
  const types = Object.keys(ROOM_TYPES) as RoomType[]
  const generic = !tag || /^Room( \d+)?$/.test(tag.name) || types.some((t) => ROOM_TYPES[t].label === tag.name)
  return (
    <>
      <SelectField
        label="Used as"
        value={room.type ?? ''}
        options={[{ value: '' as const, label: 'Not set' }, ...types.map((t) => ({ value: t, label: ROOM_TYPES[t].label }))]}
        onChange={(v) => {
          const type = v === '' ? undefined : v
          // The type brings its own temperature and name, unless the user picked a name.
          save({ type, setpoint: undefined, heated: undefined, ...(type && generic ? { name: ROOM_TYPES[type].label } : {}), ...(type === 'conservatory' ? { glassRoof: true } : {}) })
        }}
      />
      <CheckField label="Heated" hint="An unheated room just follows the rooms around it and never counts as too cold" checked={room.heated} onChange={(heated) => save({ heated })} />
      {room.isTop && room.roofArea > 0 && <CheckField label="Glass roof" checked={room.glassRoof} onChange={(glassRoof) => save({ glassRoof })} />}
    </>
  )
}

/** Hours and ventilation of one room when they differ from the house. */
export function RoomExtras({ room, tag, save, Hours }: {
  room: Room
  tag?: RoomTag
  save: (p: Partial<RoomTag>) => void
  Hours: (p: { hours: boolean[]; onChange: (h: boolean[]) => void }) => React.ReactNode
}) {
  const sched: HeatingSchedule = useStore((s) => s.house.simulation.schedule)
  const house = useStore((s) => s.house.building.ventilation)
  const vent = tag?.vent
  return (
    <Section title="Different from the house">
      {sched.enabled && room.heated && (
        <CheckField label="Own warm hours" checked={!!tag?.comfortHours} onChange={(v) => save({ comfortHours: v ? [...sched.comfortHours] : undefined })} />
      )}
      {sched.enabled && room.heated && tag?.comfortHours && <Hours hours={tag.comfortHours} onChange={(comfortHours) => save({ comfortHours })} />}
      <CheckField
        label="Own ventilation"
        hint="For example a wall unit with heat recovery in one room"
        checked={!!vent}
        onChange={(v) => save({ vent: v ? { rate: house.rate, heatRecovery: 0.8 } : undefined })}
      />
      {vent && (
        <>
          <NumberField label="Rate" value={vent.rate} step={0.05} min={0} max={6} unit="1/h" hint={`${Math.round(vent.rate * room.volume)} m³/h in this room`} onChange={(rate) => save({ vent: { ...vent, rate } })} />
          <NumberField label="Heat recovery" value={vent.heatRecovery * 100} step={5} min={0} max={95} unit="%" hint="Single-room heat recovery unit; 0 for an ordinary fan or grille" onChange={(v) => save({ vent: { ...vent, heatRecovery: v / 100 } })} />
        </>
      )}
    </Section>
  )
}

/* ---------------- building ---------------- */

/** Building tab: what happens when it gets warm. */
export function SummerSection() {
  const summer = useStore((s) => s.house.building.summer)
  const update = useStore((s) => s.updateBuilding)
  const set = (p: Partial<typeof summer>) => update({ summer: { ...summer, ...p } })
  return (
    <Section title="Summer">
      <CheckField label="Open windows when warm" hint="Windows open while a room is too warm and it is cooler outside" checked={summer.openWindows} onChange={(openWindows) => set({ openWindows })} />
      <CheckField label="Screens on all windows" hint="Outside screens that lower themselves when the sun would overheat a room" checked={summer.autoScreens} onChange={(autoScreens) => set({ autoScreens })} />
      <NumberField label="Too warm above" value={summer.comfortMax} step={0.5} min={20} max={28} unit="°C" hint="Room temperature at which windows open and screens lower" onChange={(comfortMax) => set({ comfortMax })} />
    </Section>
  )
}

/** Longest side of a stored plan image, px: sharp enough to trace, small enough to save. */
const MAX_IMAGE = 1600

async function readPlan(file: File): Promise<{ src: string; px: number; py: number }> {
  const url = URL.createObjectURL(file)
  try {
    const img = new Image()
    img.src = url
    await img.decode()
    const f = Math.min(1, MAX_IMAGE / Math.max(img.naturalWidth, img.naturalHeight))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(img.naturalWidth * f))
    canvas.height = Math.max(1, Math.round(img.naturalHeight * f))
    const g = canvas.getContext('2d')!
    g.fillStyle = '#fff'
    g.fillRect(0, 0, canvas.width, canvas.height)
    g.drawImage(img, 0, 0, canvas.width, canvas.height)
    return { src: canvas.toDataURL('image/jpeg', 0.8), px: canvas.width, py: canvas.height }
  } finally {
    URL.revokeObjectURL(url)
  }
}

/** Building tab: a photo or scan of a floor plan to draw over. */
export function UnderlaySection() {
  const level = useActiveLevel()
  const update = useStore((s) => s.updateLevel)
  const setTool = useStore((s) => s.setTool)
  const [error, setError] = useState<string | null>(null)
  const file = useRef<HTMLInputElement>(null)
  const u = level.underlay
  const set = (p: Partial<NonNullable<typeof u>>) => u && update(level.id, { underlay: { ...u, ...p } })
  const load = async (f: File) => {
    setError(null)
    try {
      const img = await readPlan(f)
      // Start 12 m wide around the origin; the next step sets the real size.
      update(level.id, { underlay: { ...img, scale: 12 / img.px, x: 0, y: 0, opacity: 0.6, visible: true } })
      setTool('calibrate')
    } catch {
      setError('That file could not be read as an image. Use a JPG or PNG; for a PDF, take a screenshot of the plan.')
    }
  }
  return (
    <Section title={`Trace a plan · ${level.name}`}>
      <input
        ref={file}
        type="file"
        accept="image/*"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0]
          if (f) void load(f)
          e.target.value = ''
        }}
      />
      {!u ? (
        <>
          <button className="btn btn--subtle" onClick={() => file.current?.click()}>
            <ImagePlus size={14} /> Choose a photo or scan
          </button>
          <p className="muted small">Then click both ends of something you know the length of, and draw the walls over it.</p>
        </>
      ) : (
        <>
          <CheckField label="Show the image" checked={u.visible} onChange={(visible) => set({ visible })} />
          <NumberField label="Opacity" value={u.opacity * 100} step={10} min={10} max={100} unit="%" onChange={(v) => set({ opacity: v / 100 })} />
          <Advanced label="Move the image">
            <NumberField label="Left–right" value={u.x} step={0.05} unit="m" onChange={(x) => set({ x })} />
            <NumberField label="Front–back" value={u.y} step={0.05} unit="m" onChange={(y) => set({ y })} />
          </Advanced>
          <div className="btn-row">
            <button className="btn" onClick={() => setTool('calibrate')}>
              <Ruler size={13} /> Set size
            </button>
            <button className="btn" onClick={() => update(level.id, { underlay: undefined })}>
              <Trash2 size={13} /> Remove
            </button>
          </div>
        </>
      )}
      {error && <p className="small text-warn">{error}</p>}
    </Section>
  )
}
