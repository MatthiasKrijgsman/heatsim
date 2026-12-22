import { Printer } from 'lucide-react'
import type { Level } from '../model/types'
import { DEVICE_LABELS, HEAT_SOURCES } from '../model/defaults'
import { gasM3 } from '../model/gas'
import { CLIMATE_PROFILES } from '../sim/climate'
import { useAnnualRunner, useAnnualStore } from '../store/useAnnual'
import { useStore } from '../store/useStore'
import { useSimulation } from '../store/useSimulation'
import { Modal } from './controls'
import { fmtW } from './format'
import { co2, euro } from './money'

const whole = (v: number, unit: string) => `${Math.round(v).toLocaleString()} ${unit}`

/** The house on a page or two of paper: plans, rooms, systems and the yearly result. */
export function ReportDialog() {
  const close = useStore((s) => s.setDialog)
  const house = useStore((s) => s.house)
  const sim = useSimulation()
  useAnnualRunner(true)
  const annual = useAnnualStore((s) => (s.house === house ? s.result : null))
  const s = house.simulation
  const t = annual?.totals
  const place = s.climateSource === 'weather' && s.weather ? `${s.weather.name}${s.weather.year ? `, ${s.weather.year}` : ''}` : (CLIMATE_PROFILES.find((p) => p.id === s.climateProfile)?.name ?? '')
  const gas = t ? gasM3(t.heatGas + t.dhwGas, s) : 0
  const network = t ? (t.heatDistrict + t.dhwDistrict) / 277.78 : 0
  const systems: [string, string][] = [
    ...house.heatSources.map((h): [string, string] => [HEAT_SOURCES[h.type].label, `${(h.capacity / 1000).toFixed(1)} kW, water up to ${h.flowTemp} °C`]),
    ...house.devices.map((d): [string, string] => [DEVICE_LABELS[d.kind], sim.zones.rooms.find((r) => r.deviceIds.includes(d.id))?.name ?? '']),
    ...(sim.pvKwp > 0 ? [['Solar panels', `${sim.pvKwp.toFixed(1)} kWp`] as [string, string]] : []),
    ...(house.battery.enabled ? [['Home battery', `${house.battery.capacityKwh} kWh`] as [string, string]] : []),
  ]
  return (
    <Modal
      wide
      title="Report"
      onClose={() => close(null)}
      actions={
        <button className="btn btn--primary btn--with-icon" onClick={() => window.print()} disabled={!annual}>
          <Printer size={13} /> Print or save as PDF
        </button>
      }
    >
      <article className="report">
        <header>
          <h1>{house.name}</h1>
          <p>
            Calculated with HeatSim on {new Date().toLocaleDateString()} · {place}
          </p>
        </header>
        <h2>A year in this house</h2>
        {t ? (
          <dl className="report__figures">
            <Figure label="Energy bill" value={euro(t.bill)} />
            {gas > 0.5 && <Figure label="Gas" value={whole(gas, 'm³')} />}
            {network > 0.05 && <Figure label="Network heat" value={`${network.toFixed(1)} GJ`} />}
            <Figure label="Electricity bought" value={whole(t.gridImport, 'kWh')} />
            {t.pv > 0 && <Figure label="Solar power made" value={whole(t.pv, 'kWh')} />}
            <Figure label="Heat demand" value={whole(t.heat / t.floorArea, 'kWh/m²')} />
            <Figure label="CO₂" value={co2(t.co2)} />
            <Figure label="Too warm" value={whole(t.overheat, 'h')} />
            <Figure label="Too cold" value={whole(t.underheated, 'h')} />
          </dl>
        ) : (
          <p className="muted">{sim.zones.rooms.length ? 'Simulating a year…' : 'Draw closed rooms first.'}</p>
        )}
        <h2>Floor plans</h2>
        <div className="report__plans">
          {house.levels.map((l) => (
            <PlanDrawing key={l.id} level={l} />
          ))}
        </div>
        <h2>Rooms</h2>
        <table>
          <thead>
            <tr>
              <th>Room</th>
              <th>Floor</th>
              <th>Area</th>
              <th>Temperature</th>
              <th>Heat loss*</th>
              <th>Heating</th>
            </tr>
          </thead>
          <tbody>
            {sim.zones.rooms.map((r) => {
              const l = sim.losses[r.index]
              return (
                <tr key={r.key}>
                  <td>{r.name}</td>
                  <td>{house.levels.find((x) => x.id === r.levelId)?.name}</td>
                  <td>{r.area.toFixed(1)} m²</td>
                  <td>{r.heated ? `${r.setpoint} °C` : 'Unheated'}</td>
                  <td>{r.heated ? fmtW(l.total) : ''}</td>
                  <td>{r.heated ? fmtW(l.radiatorCapacity + l.ufhCapacity) : ''}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
        <p className="report__note">* At {s.outsideMean} °C outside.</p>
        {systems.length > 0 && (
          <>
            <h2>Systems</h2>
            <table>
              <tbody>
                {systems.map(([a, b], i) => (
                  <tr key={i}>
                    <td>{a}</td>
                    <td>{b}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
        <p className="report__note">The bill leaves out standing charges and the tax credit. This is an estimate for comparing choices, not an energy label or a design calculation.</p>
      </article>
    </Modal>
  )
}

function Figure({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  )
}

/** A floor as a line drawing with room names. */
function PlanDrawing({ level }: { level: Level }) {
  const walls = useStore((s) => s.house.walls)
  const openings = useStore((s) => s.house.openings)
  const sim = useSimulation()
  const mine = walls.filter((w) => w.levelId === level.id)
  if (!mine.length) return null
  const xs = mine.flatMap((w) => [w.a.x, w.b.x])
  const ys = mine.flatMap((w) => [w.a.y, w.b.y])
  const [x0, y0] = [Math.min(...xs) - 0.5, Math.min(...ys) - 0.5]
  const [w, h] = [Math.max(...xs) + 0.5 - x0, Math.max(...ys) + 0.5 - y0]
  return (
    <figure>
      <svg viewBox={`${x0} ${y0} ${w} ${h}`} role="img" aria-label={`Plan of ${level.name}`}>
        {mine.map((m) => (
          <line key={m.id} x1={m.a.x} y1={m.a.y} x2={m.b.x} y2={m.b.y} stroke="#111827" strokeWidth={m.open ? 0.03 : m.thickness} strokeLinecap="square" strokeDasharray={m.open ? '0.15 0.15' : undefined} />
        ))}
        {openings.map((o) => {
          const m = mine.find((x) => x.id === o.wallId)
          if (!m) return null
          const len = Math.hypot(m.b.x - m.a.x, m.b.y - m.a.y) || 1
          const [dx, dy] = [(m.b.x - m.a.x) / len, (m.b.y - m.a.y) / len]
          const at = (d: number) => [m.a.x + dx * d, m.a.y + dy * d]
          const [p, q] = [at(o.offset - o.width / 2), at(o.offset + o.width / 2)]
          return <line key={o.id} x1={p[0]} y1={p[1]} x2={q[0]} y2={q[1]} stroke={o.kind === 'window' || o.gValue > 0 ? '#9cc7f2' : '#fff'} strokeWidth={m.thickness * 0.8} />
        })}
        {sim.zones.rooms
          .filter((r) => r.levelId === level.id)
          .map((r) => (
            <text key={r.key} x={r.label.x} y={r.label.y} fontSize={0.3} textAnchor="middle" fill="#111827">
              {r.name}
              <tspan x={r.label.x} dy={0.36} fill="#4b5563" fontSize={0.26}>
                {r.area.toFixed(1)} m²
              </tspan>
            </text>
          ))}
      </svg>
      <figcaption>{level.name}</figcaption>
    </figure>
  )
}
