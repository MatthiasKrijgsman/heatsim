import { useRef, useState } from 'react'
import { Download, FileUp, Loader2, Trash2 } from 'lucide-react'
import type { PriceData, TariffSettings } from '../model/types'
import { fetchElectricityYear, fetchGasYear, mergePrices, monthlyMeans, parsePriceCsv } from '../sim/prices'
import { useStore } from '../store/useStore'
import { useSimulation } from '../store/useSimulation'
import { usesGas } from '../model/defaults'
import { Advanced, CheckField, NumberField, Section, Segmented } from './controls'
import { SERIES } from './colors'

const THIS_YEAR = new Date().getFullYear()
/** Full calendar years on offer; Dutch hourly market prices go back to 2015. */
const YEARS = Array.from({ length: THIS_YEAR - 2015 }, (_, i) => THIS_YEAR - 1 - i)

export function EnergyTab() {
  return (
    <>
      <PricesSection />
      <UseSection />
      <BatterySection />
      <CarbonSection />
    </>
  )
}

/** Which energy carriers this house buys, so prices that don't matter stay out of the way. */
export function useCarriers() {
  const house = useStore((s) => s.house)
  const src = house.heatSources[0]?.type
  return {
    gas: (src ? usesGas(src) : false) || house.devices.some((d) => d.kind === 'tank' && d.source === 'combi'),
    district: src === 'district',
    fuel: house.devices.some((d) => d.kind === 'stove'),
    pv: house.pvArrays.length > 0,
  }
}

function PricesSection() {
  const s = useStore((st) => st.house.simulation)
  const update = useStore((st) => st.updateSimulation)
  const has = useCarriers()
  const t = s.tariff
  const set = (p: Partial<TariffSettings>) => update({ tariff: { ...t, ...p } })
  const market = t.mode === 'market'
  const spot = market && !!t.data?.elec
  const spotGas = market && !!t.data?.gas
  return (
    <Section title="Energy prices">
      <Segmented
        size="sm"
        value={t.mode}
        onChange={(mode) => set({ mode })}
        options={[
          { value: 'fixed', label: 'Fixed', title: 'One price all day' },
          { value: 'daynight', label: 'Day/night', title: 'Cheaper from 23:00 to 07:00 and at weekends' },
          { value: 'market', label: 'Market NL', title: 'Dutch prices that change every hour, for a year you load' },
        ]}
      />
      {market && <PriceLoader />}
      {!spot && (
        <NumberField label={t.mode === 'daynight' ? 'Electricity, day' : 'Electricity'} value={s.electricityPrice} step={0.01} min={0} max={2} unit="€/kWh" hint="As on your bill, taxes included" onChange={(v) => update({ electricityPrice: v })} />
      )}
      {t.mode === 'daynight' && <NumberField label="Night and weekend" value={t.offPeakPrice} step={0.01} min={0} max={2} unit="€/kWh" onChange={(offPeakPrice) => set({ offPeakPrice })} />}
      {!spot && has.pv && (
        <NumberField label="Solar sold for" value={s.feedInPrice} step={0.01} min={-0.5} max={1} unit="€/kWh" hint="What you get per kWh sent to the grid, after any fees" onChange={(v) => update({ feedInPrice: v })} />
      )}
      {has.gas && !spotGas && (
        <NumberField label="Gas" value={s.gasPricePerM3} step={0.01} min={0} max={10} unit="€/m³" hint="As on your bill, taxes included" onChange={(v) => update({ gasPricePerM3: v })} />
      )}
      {has.district && <NumberField label="Heat network" value={s.districtPrice} step={0.5} min={0} max={200} unit="€/GJ" onChange={(v) => update({ districtPrice: v })} />}
      {(spot || spotGas) && (
        <Advanced label="Taxes and supplier fees">
          {spot && (
            <>
              <NumberField label="On electricity" value={t.elecSurcharge} step={0.005} min={0} max={1} precision={3} unit="€/kWh" hint="Energy tax plus the supplier's fee, before VAT. Starts at the Dutch 2026 tax plus 2 cents" onChange={(elecSurcharge) => set({ elecSurcharge })} />
              {has.pv && <NumberField label="Fee on solar sold" value={t.exportFee} step={0.005} min={0} max={0.5} precision={3} unit="€/kWh" hint="Kept by the supplier from every kWh you sell at the market price" onChange={(exportFee) => set({ exportFee })} />}
            </>
          )}
          {spotGas && has.gas && <NumberField label="On gas" value={t.gasSurcharge} step={0.01} min={0} max={5} unit="€/m³" hint="Energy tax plus the supplier's fee, before VAT. Starts at the Dutch 2026 tax plus 6 cents" onChange={(gasSurcharge) => set({ gasSurcharge })} />}
          <NumberField label="VAT" value={t.vat * 100} step={1} min={0} max={30} unit="%" onChange={(v) => set({ vat: v / 100 })} />
        </Advanced>
      )}
      {!market && has.gas && (
        <Advanced>
          <NumberField label="Energy in gas" value={s.gasKwhPerM3} step={0.01} min={5} max={15} unit="kWh/m³" hint="Dutch gas has about 9.77 kWh per m³" onChange={(v) => update({ gasKwhPerM3: v })} />
        </Advanced>
      )}
      <p className="muted small">Standing charges and the yearly tax credit are left out: they stay the same whatever you change.</p>
    </Section>
  )
}

/** Load a year of Dutch market prices, from the internet or from a CSV file. */
function PriceLoader() {
  const data = useStore((s) => s.house.simulation.tariff.data)
  const has = useCarriers()
  const [year, setYear] = useState(data?.year ?? YEARS[0])
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const file = useRef<HTMLInputElement>(null)
  const kind = useRef<'elec' | 'gas'>('elec')

  const store = (next: Partial<PriceData>) => {
    const st = useStore.getState()
    const tariff = st.house.simulation.tariff
    st.updateSimulation({ tariff: { ...tariff, data: mergePrices(tariff.data, next) } })
  }
  const download = async () => {
    setError(null)
    const failed: string[] = []
    setBusy('Loading electricity prices…')
    try {
      store({ year, elec: await fetchElectricityYear(year), name: `Dutch market ${year}`, source: 'Energy-Charts.info' })
    } catch (e) {
      failed.push(`Electricity: ${reason(e)}`)
    }
    setBusy('Loading gas prices…')
    try {
      store({ year, gas: await fetchGasYear(year), name: `Dutch market ${year}` })
    } catch (e) {
      failed.push(`Gas: ${reason(e)}`)
    }
    setBusy(null)
    if (failed.length) setError(`${failed.join('. ')}. You can import a CSV file instead.`)
  }
  const importCsv = async (f: File) => {
    setError(null)
    try {
      const r = parsePriceCsv(await f.text(), kind.current)
      store({ year: r.year, [kind.current]: r.values, name: `${f.name.replace(/\.\w+$/, '')}`, source: 'Your file' })
      setYear(r.year)
    } catch (e) {
      setError((e as Error).message)
    }
  }
  const pick = (k: 'elec' | 'gas') => {
    kind.current = k
    file.current?.click()
  }
  return (
    <div className="weather-loader">
      {data && (data.elec || data.gas) && <PriceCard data={data} />}
      <div className="weather-search">
        <select value={year} onChange={(e) => setYear(+e.target.value)} aria-label="Year of prices" disabled={!!busy} style={{ flex: 1 }}>
          {(YEARS.includes(year) ? YEARS : [year, ...YEARS]).map((y) => (
            <option key={y} value={y}>
              {y}
            </option>
          ))}
        </select>
        <button className="btn btn--with-icon" onClick={() => void download()} disabled={!!busy}>
          {busy ? <Loader2 size={13} className="spin" /> : <Download size={13} />} {data ? 'Load this year' : 'Load prices'}
        </button>
      </div>
      {busy && <p className="muted small">{busy}</p>}
      {error && <p className="small text-warn">{error}</p>}
      {!data && !busy && <p className="muted small">Until a year is loaded, the fixed prices below count.</p>}
      <input
        ref={file}
        type="file"
        accept=".csv,.txt,text/csv"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0]
          if (f) void importCsv(f)
          e.target.value = ''
        }}
      />
      <Advanced label="Import a CSV file">
        <div className="btn-row">
          <button className="btn" onClick={() => pick('elec')}>
            <FileUp size={13} /> Electricity
          </button>
          <button className="btn" onClick={() => pick('gas')}>
            <FileUp size={13} /> Gas
          </button>
        </div>
        <p className="muted small">
          A full year with a date (and hour) in the first column and the bare market price in another, in € per kWh or MWh{has.gas ? ', and per m³ for gas' : ''}.
        </p>
      </Advanced>
    </div>
  )
}

const reason = (e: unknown) => {
  const m = (e as Error).message
  return /failed to fetch|networkerror|load failed/i.test(m) ? 'the price service could not be reached' : m
}

/** What is loaded: averages and a bar per month. */
function PriceCard({ data }: { data: PriceData }) {
  const update = useStore((s) => s.updateSimulation)
  const tariff = useStore((s) => s.house.simulation.tariff)
  const mean = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length
  const rows = [
    ...(data.elec ? [{ id: 'elec', label: 'Electricity', values: monthlyMeans(data.elec), mean: mean(data.elec), unit: 'kWh', color: SERIES[0], digits: 3, extra: `${data.elec.filter((v) => v < 0).length} hours below zero` }] : []),
    ...(data.gas ? [{ id: 'gas', label: 'Gas', values: monthlyMeans(data.gas), mean: mean(data.gas), unit: 'm³', color: SERIES[1], digits: 2, extra: '' }] : []),
  ]
  return (
    <div className="weather-card">
      <div className="weather-card__head">
        <div className="weather-card__title">
          <strong>{data.name}</strong>
          <span>
            {data.source === 'Energy-Charts.info' ? (
              <>
                Electricity:{' '}
                <a href="https://www.energy-charts.info" target="_blank" rel="noreferrer">
                  Energy-Charts.info
                </a>
                , Bundesnetzagentur | SMARD.de, CC BY 4.0{data.gas ? '. Gas: EnergyZero' : ''}
              </>
            ) : (
              data.source
            )}
          </span>
        </div>
        <button className="icon-btn icon-btn--ghost" onClick={() => update({ tariff: { ...tariff, data: null } })} aria-label="Remove these prices">
          <Trash2 size={13} />
        </button>
      </div>
      {rows.map((r) => {
        const hi = Math.max(...r.values, 1e-6)
        return (
          <div key={r.id} className="price-row" title={r.extra}>
            <div className="price-row__text">
              <span>{r.label}</span>
              <strong>
                €{r.mean.toFixed(r.digits)}/{r.unit}
              </strong>
            </div>
            <div className="price-row__bars" aria-hidden>
              {r.values.map((v, i) => (
                <i key={i} style={{ height: `${Math.max(4, (Math.max(0, v) / hi) * 100)}%`, background: r.color }} />
              ))}
            </div>
          </div>
        )
      })}
      <span className="muted small">Average market price, January to December, before tax.</span>
    </div>
  )
}

function UseSection() {
  const s = useStore((st) => st.house.simulation)
  const update = useStore((st) => st.updateSimulation)
  return (
    <Section title="Household">
      <NumberField label="Lights and appliances" value={s.householdKwh} step={100} min={0} max={20000} unit="kWh/yr" hint="Everything except heating, hot water, cooling and the car" onChange={(v) => update({ householdKwh: v })} />
    </Section>
  )
}

/** Home battery that stores surplus solar power or cheap electricity. */
function BatterySection() {
  const b = useStore((s) => s.house.battery)
  const update = useStore((s) => s.updateBattery)
  const hasPv = useStore((s) => s.house.pvArrays.length > 0)
  const sim = useSimulation()
  return (
    <Section title="Home battery">
      <CheckField label="Battery" checked={b.enabled} onChange={(enabled) => update({ enabled })} />
      {b.enabled && (
        <>
          <NumberField label="Capacity" value={b.capacityKwh} step={0.5} min={0.5} max={100} unit="kWh" onChange={(capacityKwh) => update({ capacityKwh })} />
          <NumberField label="Power" value={b.powerKw} step={0.5} min={0.5} max={30} unit="kW" hint="Highest charge or discharge rate" onChange={(powerKw) => update({ powerKw })} />
          <Segmented
            size="sm"
            value={b.strategy}
            onChange={(strategy) => update({ strategy })}
            options={[
              { value: 'solar', label: 'Solar only', title: 'Stores surplus solar power' },
              { value: 'price', label: 'Also cheap hours', title: 'Also charges from the grid when power is cheap, for the dear hours' },
            ]}
          />
          {b.strategy === 'price' && !sim.prices.varies && <p className="small text-warn">Your price is the same all day. Choose day/night or market prices above.</p>}
          {!hasPv && b.strategy === 'solar' && <p className="small text-warn">There are no solar panels yet, so the battery has nothing to store.</p>}
          <Advanced>
            <NumberField label="Round-trip efficiency" value={b.efficiency * 100} step={1} min={50} max={100} unit="%" hint="Share of the energy put in that comes back out; about 90 % for home batteries" onChange={(v) => update({ efficiency: v / 100 })} />
            <NumberField label="Reserve" value={b.reserve * 100} step={5} min={0} max={90} unit="%" hint="Kept in the battery and never used" onChange={(v) => update({ reserve: v / 100 })} />
          </Advanced>
        </>
      )}
    </Section>
  )
}

function CarbonSection() {
  const s = useStore((st) => st.house.simulation)
  const update = useStore((st) => st.updateSimulation)
  const has = useCarriers()
  return (
    <Section title="CO₂">
      <Advanced label="Emission factors">
        <NumberField label="Electricity" value={s.electricityCo2} step={0.01} min={0} max={1.5} unit="kg/kWh" onChange={(v) => update({ electricityCo2: v })} />
        {has.gas && <NumberField label="Gas" value={s.gasCo2PerM3} step={0.01} min={0} max={5} unit="kg/m³" onChange={(v) => update({ gasCo2PerM3: v })} />}
        {has.district && <NumberField label="Heat network" value={s.districtCo2} step={1} min={0} max={120} unit="kg/GJ" onChange={(v) => update({ districtCo2: v })} />}
      </Advanced>
    </Section>
  )
}
