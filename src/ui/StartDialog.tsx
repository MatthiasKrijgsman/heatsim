import { useState } from 'react'
import { Home, PenLine } from 'lucide-react'
import { emptyHouse, sampleHouse } from '../model/defaults'
import { ERAS, STARTER_SHAPES, starterHouse, starterName, type StarterShape } from '../model/starters'
import { sizeHeating } from '../sim/sizing'
import { useLibrary } from '../store/useLibrary'
import { useStore } from '../store/useStore'
import { Modal, NumberField, SelectField, TextField } from './controls'
import { StorageNotice } from './HousesDialog'
import { CLIMATE_PROFILES } from '../sim/climate'

/** First screen and "New house": start from a common Dutch house, the sample or nothing. */
export function StartDialog() {
  const setDialog = useStore((s) => s.setDialog)
  const add = useLibrary((s) => s.add)
  const current = useStore((s) => s.house.simulation)
  const [shape, setShape] = useState<StarterShape>('terraced')
  const [era, setEra] = useState('1975')
  const [size, setSize] = useState({ width: STARTER_SHAPES.terraced.width, depth: STARTER_SHAPES.terraced.depth })
  const [climate, setClimate] = useState(current.climateProfile)
  /** null: named after the kind of house and its age */
  const [name, setName] = useState<string | null>(null)
  const done = () => setDialog(null)
  const pick = (s: StarterShape) => {
    setShape(s)
    setSize({ width: STARTER_SHAPES[s].width, depth: STARTER_SHAPES[s].depth })
  }
  return (
    <Modal title="Which house is it?" onClose={done}>
      <StorageNotice />
      <div className="starter__shapes" role="radiogroup" aria-label="Kind of house">
        {(Object.keys(STARTER_SHAPES) as StarterShape[]).map((s) => (
          <button key={s} role="radio" aria-checked={shape === s} className={`starter__shape ${shape === s ? 'is-active' : ''}`} onClick={() => pick(s)}>
            <ShapeGlyph shape={s} />
            <strong>{STARTER_SHAPES[s].label}</strong>
            <span>{STARTER_SHAPES[s].hint}</span>
          </button>
        ))}
      </div>
      <div className="starter__fields">
        <div className="starter__name">
          <TextField label="Name" value={name ?? starterName(shape, era)} onChange={setName} />
        </div>
        <SelectField label="Built" value={era} options={ERAS.map((e) => ({ value: e.id, label: e.label }))} onChange={setEra} />
        <SelectField label="Climate" value={climate} options={CLIMATE_PROFILES.map((p) => ({ value: p.id, label: p.name }))} onChange={setClimate} />
        <NumberField label="Width" value={size.width} step={0.1} min={4} max={20} unit="m" onChange={(width) => setSize({ ...size, width })} />
        <NumberField label="Depth" value={size.depth} step={0.1} min={5} max={20} unit="m" onChange={(depth) => setSize({ ...size, depth })} />
      </div>
      <button
        className="btn btn--primary btn--wide"
        onClick={() => {
          const h = sizeHeating(starterHouse({ shape, era, ...size }))
          const p = CLIMATE_PROFILES.find((x) => x.id === climate)
          if (!add({ ...h, name: name ?? h.name, simulation: { ...h.simulation, climateProfile: climate, ...(p ? { latitude: p.latitude } : {}) } })) return
          useStore.getState().setResultsPeriod('annual')
          done()
        }}
      >
        Start with this house
      </button>
      <p className="muted small">Insulation, windows and heating follow the building year. Everything can be changed afterwards.</p>
      <div className="starter__other">
        <button
          className="btn btn--with-icon"
          onClick={() => {
            if (!add({ ...emptyHouse(), name: name ?? emptyHouse().name })) return
            useStore.getState().setTool('wall')
            done()
          }}
        >
          <PenLine size={13} /> Draw it myself
        </button>
        <button
          className="btn btn--with-icon"
          onClick={() => {
            if (add(sampleHouse())) done()
          }}
        >
          <Home size={13} /> Look at the sample house
        </button>
      </div>
    </Modal>
  )
}

/** Small drawing of the house type: the house itself in blue, neighbours in grey. */
function ShapeGlyph({ shape }: { shape: StarterShape }) {
  const house = (x: number, own: boolean) => (
    <path key={x} d={`M${x} 34V18l10-8 10 8v16z`} fill={own ? '#e8f1fc' : '#f3f4f6'} stroke={own ? '#257de0' : '#c5cad2'} strokeWidth={1.5} strokeLinejoin="round" />
  )
  return (
    <svg viewBox="0 0 72 38" width={72} height={38} aria-hidden>
      {shape === 'terraced' && [house(4, false), house(48, false), house(26, true)]}
      {shape === 'corner' && [house(16, false), house(36, true)]}
      {shape === 'detached' && house(26, true)}
      {shape === 'apartment' &&
        [0, 1, 2].flatMap((r) =>
          [0, 1, 2].map((c) => {
            const own = r === 1 && c === 1
            return <rect key={`${r}${c}`} x={15 + c * 14} y={4 + r * 10} width={14} height={10} fill={own ? '#e8f1fc' : '#f3f4f6'} stroke={own ? '#257de0' : '#c5cad2'} strokeWidth={1.2} />
          }),
        )}
    </svg>
  )
}
