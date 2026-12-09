import { useMemo, useState } from 'react'
import { Flame, House, Loader2, Sun, Thermometer } from 'lucide-react'
import { useStore } from '../store/useStore'
import { useAnnualRunner, useAnnualStore } from '../store/useAnnual'
import { CLIMATE_PROFILES } from '../sim/climate'
import type { AnnualResult } from '../sim/annual'
import { BarChart } from './BarChart'
import { Legend, LineChart, type Series } from './LineChart'
import { Kpi, KpiGroup, KpiPanel, Segmented } from './controls'
import { SERIES } from './colors'
import { fmtW } from './format'
import { fmtM3, gasM3 } from '../model/gas'

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const MONTH_START = [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334]
const OUTSIDE_COLOR = '#8a919c'

type AnnualChart = 'monthly' | 'temps' | 'load'

const kwh = (v: number) => (v >= 10000 ? `${(v / 1000).toFixed(1)} MWh` : `${Math.round(v).toLocaleString()} kWh`)
const dayLabel = (d: number) => {
  const day = Math.round(d)
  let m = 11
  while (m > 0 && MONTH_START[m] > day) m--
  return `${day - MONTH_START[m] + 1} ${MONTHS[m]}`
}

/** Status line and climate picker shown in the dock's top bar in Year mode. */
export function AnnualBar() {
  const status = useAnnualStore((s) => s.status)
  const result = useAnnualStore((s) => s.result)
  const stale = useAnnualStore((s) => s.house) !== useStore((s) => s.house)
  const profile = useStore((s) => s.house.simulation.climateProfile)
  const offset = useStore((s) => s.house.simulation.climateOffset)
  const weather = useStore((s) => s.house.simulation.weather)
  const useWeather = useStore((s) => s.house.simulation.climateSource === 'weather') && !!weather
  const update = useStore((s) => s.updateSimulation)
  const setTab = useStore((s) => s.setPanelTab)
  return (
    <>
      <label className="annual-climate">
        <span>Climate</span>
        <select
          value={useWeather ? '__weather' : profile}
          onChange={(e) => {
            if (e.target.value === '__weather') return update({ climateSource: 'weather' })
            if (e.target.value === '__load') {
              setTab('simulation')
              return update({ climateSource: 'weather' })
            }
            const p = CLIMATE_PROFILES.find((x) => x.id === e.target.value)
            update({ climateSource: 'profile', climateProfile: e.target.value, ...(p ? { latitude: p.latitude } : {}) })
          }}
        >
          <optgroup label="Typical climate">
            {CLIMATE_PROFILES.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </optgroup>
          <optgroup label="Real weather">
            {weather ? (
              <option value="__weather">
                {weather.name} · {weather.year ?? 'typical year'}
              </option>
            ) : (
              <option value="__load">Load real weather…</option>
            )}
          </optgroup>
        </select>
        {!useWeather && offset !== 0 && <span className="annual-climate__offset">{offset > 0 ? `+${offset}` : offset} K</span>}
      </label>
      <div className="dock__spacer" />
      <div className="annual-status">
        {status === 'running' || stale ? (
          <>
            <Loader2 size={13} className="spin" /> Simulating a year…
          </>
        ) : status === 'error' ? (
          <span className="text-warn">Simulation failed</span>
        ) : result ? (
          <span>{useWeather && weather?.year ? weather.year : '1 Jan – 31 Dec'} · {result.ms < 1000 ? `${Math.round(result.ms)} ms` : `${(result.ms / 1000).toFixed(1)} s`}</span>
        ) : null}
      </div>
    </>
  )
}

export function AnnualBody() {
  useAnnualRunner(true)
  const result = useAnnualStore((s) => s.result)
  const status = useAnnualStore((s) => s.status)
  const error = useAnnualStore((s) => s.error)
  const hasRooms = useStore((s) => s.house.walls.length > 0)
  if (!result) {
    return (
      <div className="empty">
        {status === 'error' ? `Annual simulation failed: ${error}` : !hasRooms || status === 'done' ? 'Draw closed rooms to simulate a year.' : 'Simulating a year…'}
      </div>
    )
  }
  return <AnnualResults r={result} />
}

function AnnualResults({ r }: { r: AnnualResult }) {
  const [chart, setChart] = useState<AnnualChart>('monthly')
  const s = useStore((st) => st.house.simulation)
  const gas = r.sourceType === 'gasboiler'
  const t = r.totals
  const batteryOn = useStore((st) => st.house.battery.enabled)
  return (
    <>
      <KpiPanel>
        <KpiGroup icon={<House size={12} />} title="Heat demand · year">
          <Kpi label="Total" value={kwh(t.heat)} tip={`${t.heatingHours.toLocaleString()} h with heating on`} />
          <Kpi label="Per m² floor" value={`${Math.round(t.heat / t.floorArea)} kWh/m²`} tip={`${Math.round(t.floorArea)} m² heated floor area`} />
          <Kpi label="Peak load" value={fmtW(t.peakLoad)} tip={`At ${t.peakOutside.toFixed(1)} °C outside`} />
        </KpiGroup>
        <KpiGroup icon={<Flame size={12} />} title="Energy and cost · year">
          <Kpi
            label={gas ? 'Gas' : 'Electricity'}
            value={gas ? fmtM3(gasM3(t.input, s)) : kwh(t.input)}
            tip={
              gas
                ? `${kwh(t.input)} of gas${t.fan > 0 ? `\n+ ${Math.round(t.fan)} kWh electricity for fans` : ''}`
                : r.sourceType
                  ? `${(t.input / 12).toFixed(0)} kWh per month on average${t.fan > 0 ? `\n+ ${Math.round(t.fan)} kWh for fans` : ''}`
                  : 'No heat source'
            }
          />
          <Kpi
            label={gas ? 'Efficiency' : 'SCOP'}
            value={t.seasonal ? (gas ? `${(t.seasonal * 100).toFixed(0)} %` : t.seasonal.toFixed(2)) : '—'}
            tip={gas ? 'Seasonal efficiency of the boiler' : 'Seasonal COP: heat delivered per kWh of electricity'}
          />
          <Kpi label="Running cost" value={`€${Math.round(t.cost).toLocaleString()}`} tip={`€${Math.round(t.cost / 12)} per month on average`} />
          <Kpi
            label="CO₂"
            value={t.co2 >= 1000 ? `${(t.co2 / 1000).toFixed(2)} t` : `${Math.round(t.co2)} kg`}
            tip={gas ? `${s.gasCo2PerM3} kg per m³ of gas` : `${s.electricityCo2} kg per kWh of electricity`}
          />
        </KpiGroup>
        <KpiGroup icon={<Sun size={12} />} title="Solar · year">
          <Kpi
            label="Window gains"
            value={kwh(t.solar)}
            tip={`${Math.round(((r.monthly.slice(0, 3).reduce((a, m) => a + m.solar, 0) + r.monthly.slice(9).reduce((a, m) => a + m.solar, 0)) / Math.max(1, t.solar)) * 100)}% of it from October to March`}
          />
          {t.pvKwp > 0 && <Kpi label="PV yield" value={kwh(t.pv)} tip={`${t.pvKwp.toFixed(1)} kWp · ${Math.round(t.pv / t.pvKwp)} kWh per kWp`} />}
          {t.pvKwp > 0 && (
            <Kpi
              label="PV savings"
              value={`€${Math.round(t.pvSavings).toLocaleString()}`}
              tone="good"
              tip={`${Math.round(t.pvHeating).toLocaleString()} kWh to heating${t.heatingElec > 0 ? ` (${Math.round((t.pvHeating / t.heatingElec) * 100)}% of its electricity)` : ''}\n${Math.round(t.pvExport).toLocaleString()} kWh exported`}
            />
          )}
          {t.pvKwp > 0 && batteryOn && (
            <Kpi
              label="Battery"
              value={kwh(t.batteryDischarged)}
              tip={`Delivered over ${Math.round(t.batteryCycles)} full cycles\n${t.batteryGain >= 0 ? '+' : '−'}€${Math.abs(Math.round(t.batteryGain))} per year compared with no battery`}
            />
          )}
        </KpiGroup>
        <KpiGroup icon={<Thermometer size={12} />} title="Comfort · year">
          <Kpi label="Overheating" value={`${Math.round(t.overheat).toLocaleString()} h`} tone={t.overheat > 300 ? 'warn' : undefined} tip="Hours with a room above 25 °C" />
          <Kpi
            label="Too cold"
            value={`${Math.round(t.underheated).toLocaleString()} h`}
            tone={t.underheated > 50 ? 'warn' : undefined}
            tip="Hours with a room more than 1 K below setpoint\nduring comfort hours"
          />
        </KpiGroup>
      </KpiPanel>
      <div className="dock__chart">
        <AnnualCharts r={r} chart={chart} setChart={setChart} />
      </div>
    </>
  )
}

function AnnualCharts({ r, chart, setChart }: { r: AnnualResult; chart: AnnualChart; setChart: (c: AnnualChart) => void }) {
  const gas = r.sourceType === 'gasboiler'
  const sim = useStore((st) => st.house.simulation)
  const monthly: Series[] = useMemo(
    () => [
      { id: 'heat', label: 'Heat delivered', color: SERIES[1], values: r.monthly.map((m) => m.heat) },
      { id: 'input', label: gas ? 'Gas used' : 'Electricity used', color: SERIES[0], values: r.monthly.map((m) => m.input + m.fan) },
      { id: 'solar', label: 'Solar gains', color: SERIES[2], values: r.monthly.map((m) => m.solar) },
      ...(r.totals.pvKwp > 0 ? [{ id: 'pv', label: 'PV output', color: SERIES[3], values: r.monthly.map((m) => m.pv) }] : []),
    ],
    [r, gas],
  )
  const days = useMemo(() => Float32Array.from({ length: 365 }, (_, i) => i), [])
  const temps: Series[] = useMemo(
    () => [
      { id: 'in', label: 'Indoor (daily mean)', color: SERIES[1], values: r.daily.indoor },
      { id: 'out', label: 'Outside (daily mean)', color: OUTSIDE_COLOR, values: r.daily.outside, width: 1.5 },
    ],
    [r],
  )
  // Load–duration curve: every 4th hour is plenty for a smooth line.
  const load = useMemo(() => {
    const step = 4
    const len = Math.ceil(r.loadDuration.length / step)
    return {
      times: Float32Array.from({ length: len }, (_, i) => i * step),
      series: [{ id: 'load', label: 'Heating load', color: SERIES[1], values: Float32Array.from({ length: len }, (_, i) => r.loadDuration[i * step]) }] as Series[],
    }
  }, [r])
  const monthTicks = MONTH_START.map((d, i) => ({ value: d, label: MONTHS[i] }))
  const hourTicks = [0, 2000, 4000, 6000, 8000].map((h) => ({ value: h, label: `${h.toLocaleString()} h` }))

  return (
    <>
      <div className="dock__charthead">
        <Segmented
          size="sm"
          value={chart}
          onChange={setChart}
          options={[
            { value: 'monthly', label: 'Monthly energy' },
            { value: 'temps', label: 'Temperatures' },
            { value: 'load', label: 'Load curve' },
          ]}
        />
        <Legend series={chart === 'monthly' ? monthly : chart === 'temps' ? temps : load.series} />
      </div>
      {chart === 'monthly' && (
        <BarChart
          categories={MONTHS}
          series={monthly}
          format={(v) => `${Math.round(v).toLocaleString()} kWh`}
          axisFormat={(v) => `${v}`}
          formatSeries={gas ? (v, id) => (id === 'input' ? `${Math.round(v).toLocaleString()} kWh · ${fmtM3(gasM3(v, sim))}` : undefined) : undefined}
        />
      )}
      {chart === 'temps' && (
        <LineChart
          times={days}
          series={temps}
          playhead={null}
          format={(v) => `${v.toFixed(1)} °C`}
          axisFormat={(v) => `${v}°`}
          xTicks={monthTicks}
          tipLabel={dayLabel}
          yMinSpan={10}
        />
      )}
      {chart === 'load' && (
        <LineChart
          times={load.times}
          series={load.series}
          playhead={null}
          format={fmtW}
          axisFormat={(v) => (v >= 1000 ? `${(v / 1000).toFixed(v % 1000 ? 1 : 0)}k` : `${v}`)}
          xTicks={hourTicks}
          tipLabel={(h) => `Exceeded for ${Math.round(h).toLocaleString()} h of the year`}
          zeroBased
          yMinSpan={1000}
          area
        />
      )}
    </>
  )
}
