import { useState } from 'react'
import { ArrowRightLeft, Check, Loader2, Plus, Trash2 } from 'lucide-react'
import type { AnnualTotals } from '../sim/annual'
import { availableUpgrades, scaleLosses } from '../sim/upgrades'
import { gasM3 } from '../model/gas'
import { useStore } from '../store/useStore'
import { MAX_VARIANTS, fitRunner, runBillFit, useComparison, useUpgradeRuns, useVariants } from '../store/useVariants'
import { Modal, NameInput, NumberField, Segmented } from './controls'
import { co2, euro, fmtYears, payback } from './money'
import { useMemo } from 'react'

type Tab = 'compare' | 'upgrades' | 'bill'

/** Answers "is it worth it?": saved variants side by side, what each upgrade saves, and matching a real bill. */
export function DecideDialog() {
  const close = useStore((s) => s.setDialog)
  const [tab, setTab] = useState<Tab>('upgrades')
  return (
    <Modal
      wide
      title="Compare and improve"
      onClose={() => close(null)}
      actions={
        <Segmented
          size="sm"
          value={tab}
          onChange={setTab}
          options={[
            { value: 'upgrades', label: 'What helps most' },
            { value: 'compare', label: 'My variants' },
            { value: 'bill', label: 'Match my bill' },
          ]}
        />
      }
    >
      {tab === 'compare' && <Compare />}
      {tab === 'upgrades' && <Upgrades />}
      {tab === 'bill' && <Bill />}
    </Modal>
  )
}

/* ---------------- variants ---------------- */

interface Metric {
  label: string
  tip: string
  of: (t: AnnualTotals) => number
  fmt: (v: number) => string
  /** hidden when no column has any */
  optional?: boolean
}

function useMetrics(): Metric[] {
  const s = useStore((st) => st.house.simulation)
  return [
    { label: 'Energy bill', tip: 'Everything bought minus solar power sold, per year', of: (t) => t.bill, fmt: euro },
    { label: 'Heating, hot water, cooling', tip: 'At full price, before solar power', of: (t) => t.cost, fmt: euro },
    { label: 'Electricity bought', tip: 'From the grid, per year', of: (t) => t.gridImport, fmt: (v) => `${Math.round(v).toLocaleString()} kWh` },
    { label: 'Gas', tip: 'Heating and hot water', of: (t) => gasM3(t.heatGas + t.dhwGas, s), fmt: (v) => `${Math.round(v).toLocaleString()} m³`, optional: true },
    { label: 'Network heat', tip: 'Heating and hot water', of: (t) => (t.heatDistrict + t.dhwDistrict) / 277.78, fmt: (v) => `${v.toFixed(1)} GJ`, optional: true },
    { label: 'Heat demand', tip: 'Heat the rooms need, per m² of heated floor', of: (t) => t.heat / t.floorArea, fmt: (v) => `${Math.round(v)} kWh/m²` },
    { label: 'CO₂', tip: 'From heating, hot water, cooling and fans', of: (t) => t.co2, fmt: co2 },
    { label: 'Too warm', tip: 'Hours with a room above 25 °C', of: (t) => t.overheat, fmt: (v) => `${Math.round(v).toLocaleString()} h` },
    { label: 'Too cold', tip: 'Hours with a room more than 1 °C below its thermostat', of: (t) => t.underheated, fmt: (v) => `${Math.round(v).toLocaleString()} h` },
  ]
}

function Compare() {
  const { variants, saved, add, rename, remove, open } = useVariants()
  const job = useComparison(true)
  const close = useStore((s) => s.setDialog)
  const metrics = useMetrics()
  const now = job.parts.now
  const columns = [{ id: 'now', name: 'Now' }, ...variants.map((v) => ({ id: v.id, name: v.name }))]
  const save = (
    <button className="btn btn--with-icon" onClick={() => add(`Variant ${variants.length + 1}`)} disabled={variants.length >= MAX_VARIANTS}>
      <Plus size={13} /> Save the house as it is now
    </button>
  )
  if (!variants.length)
    return (
      <div className="empty-state">
        <p>Save the house as it is, change something in the editor, then come back to see both side by side.</p>
        {save}
      </div>
    )
  return (
    <>
      <div className="compare">
        <table>
          <thead>
            <tr>
              <th />
              {columns.map((c) => (
                <th key={c.id}>
                  {c.id === 'now' ? (
                    <span className="compare__now">Now</span>
                  ) : (
                    <NameInput className="compare__name" value={c.name} onChange={(n) => rename(c.id, n)} label="Variant name" />
                  )}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {metrics.map((m) => {
              const values = columns.map((c) => (job.parts[c.id] ? m.of(job.parts[c.id]!) : null))
              if (m.optional && values.every((v) => v === null || v < 0.5)) return null
              const known = values.filter((v): v is number => v !== null)
              const best = known.length === columns.length && Math.max(...known) - Math.min(...known) > Math.abs(Math.max(...known)) * 0.01 ? Math.min(...known) : null
              return (
                <tr key={m.label}>
                  <th title={m.tip}>{m.label}</th>
                  {values.map((v, i) => (
                    <td key={columns[i].id} className={v !== null && v === best ? 'is-best' : ''}>
                      {v === null ? job.running ? <Loader2 size={12} className="spin" /> : '—' : m.fmt(v)}
                      {i > 0 && v !== null && now && <Diff value={v - m.of(now)} fmt={m.fmt} />}
                    </td>
                  ))}
                </tr>
              )
            })}
            <tr className="compare__actions">
              <th />
              {columns.map((c) => (
                <td key={c.id}>
                  {c.id !== 'now' && (
                    <span>
                      <button
                        className="btn btn--xs"
                        onClick={() => {
                          open(c.id)
                          close(null)
                        }}
                        data-tip="Edit this one. The current house can be undone back to"
                      >
                        <ArrowRightLeft size={12} /> Open
                      </button>
                      <button className="btn btn--xs" onClick={() => remove(c.id)} aria-label={`Delete ${c.name}`}>
                        <Trash2 size={12} />
                      </button>
                    </span>
                  )}
                </td>
              ))}
            </tr>
          </tbody>
        </table>
      </div>
      {job.error && <p className="small text-warn">The comparison failed: {job.error}</p>}
      {!saved && <p className="small text-warn">The browser's storage is full, so the last change to your variants is not saved.</p>}
      <div className="modal__foot">
        {save}
        <span className="muted small">Green is the lowest. All variants use the current weather, prices and household use.</span>
      </div>
    </>
  )
}

function Diff({ value, fmt }: { value: number; fmt: (v: number) => string }) {
  const text = fmt(Math.abs(value))
  if (!/[1-9]/.test(text)) return null
  return <small className={value < 0 ? 'is-down' : 'is-up'}>{`${value < 0 ? '−' : '+'}${text.replace('−', '')}`}</small>
}

/* ---------------- upgrades ---------------- */

function Upgrades() {
  const house = useStore((s) => s.house)
  const commit = useStore((s) => s.commit)
  const addVariant = useVariants((s) => s.add)
  const full = useVariants((s) => s.variants.length >= MAX_VARIANTS)
  const job = useUpgradeRuns(true)
  const base = job.parts.base
  const [done, setDone] = useState<string | null>(null)
  const list = useMemo(() => availableUpgrades(house), [house])
  const rows = list
    .map((u) => {
      const t = job.parts[u.id]
      const own = house.upgradeCosts[u.id]
      const cost = own?.cost ?? u.cost
      const subsidy = own?.subsidy ?? 0
      const saves = t && base ? base.bill - t.bill : null
      return { u, t, cost, subsidy, saves, years: saves === null ? null : payback(cost, subsidy, saves) }
    })
    .sort((a, b) => (b.saves ?? -Infinity) - (a.saves ?? -Infinity))
  const setCost = (id: string, p: { cost: number; subsidy: number }) => commit((h) => ({ ...h, upgradeCosts: { ...h.upgradeCosts, [id]: p } }))
  if (!list.length) return <div className="empty-state"><p>This house already has every upgrade HeatSim knows about.</p></div>
  if (base === null || (!job.running && !base && !job.error)) return <div className="empty-state"><p>Draw closed rooms first.</p></div>
  return (
    <>
      <p className="muted">
        What each step would save on this house, one at a time. {base ? `The energy bill is now ${euro(base.bill)} a year.` : ''} The prices are rough guesses: fill in your own quote and subsidy.
      </p>
      <div className="upgrades">
        <div className="upgrades__row upgrades__row--head">
          <span>Upgrade</span>
          <span>Saves a year</span>
          <span>CO₂</span>
          <span>Price</span>
          <span>Subsidy</span>
          <span>Paid back in</span>
          <span />
        </div>
        {rows.map(({ u, t, cost, subsidy, saves, years }) => (
          <div className="upgrades__row" key={u.id}>
            <span className="upgrades__name">
              <strong>{u.label}</strong>
              <small>
                {u.detail}
                {t && base && base.overheat - t.overheat > 20 ? ` · ${Math.round(base.overheat - t.overheat)} h less too warm` : ''}
                {t && base && base.underheated - t.underheated > 100 ? ` · ${Math.round(base.underheated - t.underheated)} h less too cold` : ''}
                {t && base && t.underheated - base.underheated > 100 ? <span className="text-warn">{` · ${Math.round(t.underheated - base.underheated)} h more too cold`}</span> : null}
              </small>
            </span>
            <span className={`num ${saves !== null && saves > 0 ? 'is-good' : ''}`}>{saves === null ? job.running ? <Loader2 size={12} className="spin" /> : '—' : euro(saves)}</span>
            <span className="num">{t && base ? co2(t.co2 - base.co2).replace('-', '−') : ''}</span>
            <NumberField label="" value={cost} step={100} min={0} max={200000} unit="€" onChange={(v) => setCost(u.id, { cost: v, subsidy })} />
            <NumberField label="" value={subsidy} step={100} min={0} max={200000} unit="€" onChange={(v) => setCost(u.id, { cost, subsidy: v })} />
            <span className="num">{saves === null ? '' : fmtYears(years)}</span>
            <button
              className="btn btn--xs"
              onClick={() => {
                if (!full) addVariant(`Before ${u.label.toLowerCase()}`)
                commit((h) => u.apply(h))
                setDone(u.label)
              }}
              data-tip={full ? 'Apply to the house' : 'Apply to the house and keep the old one as a variant'}
            >
              Apply
            </button>
          </div>
        ))}
      </div>
      {done && (
        <p className="small upgrades__done">
          <Check size={13} /> {done} applied. The house from before is under My variants, and Undo works too.
        </p>
      )}
      {job.error && <p className="small text-warn">The calculation failed: {job.error}</p>}
    </>
  )
}

/* ---------------- bill ---------------- */

function Bill() {
  const house = useStore((s) => s.house)
  const commit = useStore((s) => s.commit)
  const job = fitRunner.useJob()
  const usesGas = house.heatSources[0]?.type === 'gasboiler' || house.heatSources[0]?.type === 'hybrid' || house.devices.some((d) => d.kind === 'tank' && d.source === 'combi')
  const [gas, setGas] = useState(1200)
  const [elec, setElec] = useState(2500)
  const [applied, setApplied] = useState(false)
  const fit = job.fit
  const percent = fit ? Math.round((fit.factor - 1) * 100) : 0
  return (
    <div className="bill">
      <p>Fill in what your yearly statement says. HeatSim then works out how leaky the house must really be, so its advice fits your situation.</p>
      <div className="bill__fields">
        {usesGas && <NumberField label="Gas used" value={gas} step={50} min={0} max={20000} unit="m³/yr" onChange={setGas} />}
        <NumberField label="Electricity bought" value={elec} step={100} min={0} max={50000} unit="kWh/yr" hint="From the grid; with solar panels, not counting what you sold" onChange={setElec} />
      </div>
      <button
        className="btn btn--primary"
        disabled={job.running}
        onClick={() => {
          setApplied(false)
          runBillFit({ gasM3: usesGas ? gas : null, elecKwh: elec })
        }}
      >
        {job.running ? <Loader2 size={13} className="spin" /> : null} {job.running ? 'Trying about 20 versions of a year…' : 'Work it out'}
      </button>
      {job.error && <p className="small text-warn">The calculation failed: {job.error}</p>}
      {fit && !job.running && (
        <div className="bill__result">
          <p>
            {fit.limited
              ? 'Insulation alone cannot explain this bill. Check the thermostat, the hot water use and the heat source as well. The closest match: '
              : ''}
            {percent === 0 ? 'The house matches your bill as drawn.' : `The house loses about ${Math.abs(percent)}% ${percent > 0 ? 'more' : 'less'} heat than drawn.`}
            {fit.householdKwh !== null ? ` Lights and appliances use about ${fit.householdKwh.toLocaleString()} kWh.` : ''}
          </p>
          <dl className="kv">
            {usesGas && (
              <>
                <dt>Gas in the simulation</dt>
                <dd>{Math.round(fit.gasM3).toLocaleString()} m³</dd>
              </>
            )}
            <dt>Electricity in the simulation</dt>
            <dd>{Math.round(fit.elecKwh).toLocaleString()} kWh</dd>
          </dl>
          <button
            className="btn"
            disabled={applied}
            onClick={() => {
              commit((h) => {
                const next = scaleLosses(h, fit.factor)
                return fit.householdKwh === null ? next : { ...next, simulation: { ...next.simulation, householdKwh: fit.householdKwh } }
              })
              setApplied(true)
            }}
          >
            {applied ? 'Applied' : 'Use this for the house'}
          </button>
          <p className="muted small">Changes the U-values of walls, roof and floor and the draughts together. Windows keep their own values. A cold or mild year shifts the outcome, so load the real weather of that year for the best match.</p>
        </div>
      )}
    </div>
  )
}
