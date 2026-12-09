import { useEffect, useMemo, useRef, useState } from 'react'
import { CalendarDays, ChevronDown, ChevronUp, Flame, House, Pause, Play, Snowflake, Sun, Thermometer } from 'lucide-react'
import { AnnualBar, AnnualBody } from './AnnualPanel'
import { dayLabel } from './WeatherSection'
import { useStore } from '../store/useStore'
import { useSimulation, useTimeIndex } from '../store/useSimulation'
import { Legend, LineChart, type Series } from './LineChart'
import { Kpi, KpiGroup, KpiPanel, Segmented } from './controls'
import { SERIES, SERIES_OTHER } from './colors'
import { fmtHours, fmtTime, fmtW } from './format'
import { fmtM3, gasM3 } from '../model/gas'

type ChartMode = 'compare' | 'rooms' | 'power'
const OUTSIDE_COLOR = '#8a919c'
const PLAY_SECONDS = 14

function usePlayback(count: number) {
  const playing = useStore((s) => s.playing)
  useEffect(() => {
    if (!playing || count < 2) return
    let raf = 0
    let last = performance.now()
    let acc = useStore.getState().timeIndex
    if (acc >= count - 1) acc = 0
    const tick = (now: number) => {
      acc += ((now - last) / 1000) * (count / PLAY_SECONDS)
      last = now
      if (acc >= count - 1) acc = 0
      useStore.getState().setTimeIndex(Math.floor(acc))
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [playing, count])
}

export function ResultsDock() {
  const sim = useSimulation()
  const open = useStore((s) => s.dockOpen)
  const setOpen = useStore((s) => s.setDockOpen)
  const scenario = useStore((s) => s.scenario)
  const setScenario = useStore((s) => s.setScenario)
  const playing = useStore((s) => s.playing)
  const setPlaying = useStore((s) => s.setPlaying)
  const setTimeIndex = useStore((s) => s.setTimeIndex)
  const house = useStore((s) => s.house)
  const t = useTimeIndex()
  const [mode, setMode] = useState<ChartMode>('compare')
  const count = sim.sampleCount
  usePlayback(count)

  const res = scenario === 'on' ? sim.on : sim.off
  const period = useStore((s) => s.resultsPeriod)
  const setPeriod = useStore((s) => s.setResultsPeriod)

  const periodToggle = (
    <Segmented
      value={period}
      onChange={(p) => {
        setPlaying(false)
        setPeriod(p)
      }}
      options={[
        { value: 'scenario', label: `${house.simulation.durationHours} h`, title: 'Short run with the design day from the Climate tab' },
        { value: 'annual', label: <><CalendarDays size={13} /> Year</>, title: 'Full year with typical weather for the chosen climate' },
      ]}
    />
  )
  const collapse = (
    <button className="icon-btn icon-btn--ghost" onClick={() => setOpen(!open)} aria-label={open ? 'Collapse results' : 'Expand results'} data-tip={open ? 'Hide results' : 'Show results'}>
      {open ? <ChevronDown size={16} /> : <ChevronUp size={16} />}
    </button>
  )

  if (period === 'annual') {
    return (
      <section className={`dock ${open ? '' : 'dock--closed'}`}>
        <div className="dock__bar">
          {periodToggle}
          <AnnualBar />
          {collapse}
        </div>
        {open && (
          <div className="dock__body">
            <AnnualBody />
          </div>
        )}
      </section>
    )
  }

  return (
    <section className={`dock ${open ? '' : 'dock--closed'}`}>
      <div className="dock__bar">
        {periodToggle}
        <div className="dock__sep" />
        <Segmented
          value={scenario}
          onChange={setScenario}
          options={[
            { value: 'on', label: <><Flame size={13} /> Heating on</>, title: 'Show the scenario with the heat source running' },
            { value: 'off', label: <><Snowflake size={13} /> Heating off</>, title: 'Show the scenario with the heat source disabled' },
          ]}
        />
        <button className="play-btn" onClick={() => setPlaying(!playing)} disabled={count < 2} aria-label={playing ? 'Pause' : 'Play'} data-tip={playing ? 'Pause  Space' : 'Play  Space'}>
          {playing ? <Pause size={14} /> : <Play size={14} />}
        </button>
        <div className="timeline">
          <input
            type="range"
            min={0}
            max={Math.max(0, count - 1)}
            value={t}
            onChange={(e) => {
              setPlaying(false)
              setTimeIndex(+e.target.value)
            }}
            style={{ ['--p' as string]: `${count > 1 ? (t / (count - 1)) * 100 : 0}%` }}
            aria-label="Simulation time"
          />
        </div>
        <div className="dock__now">
          <span className="dock__time">
            {res
              ? house.simulation.scenarioWeather && house.simulation.weather
                ? `${dayLabel(house.simulation.scenarioStartDay + Math.floor(res.times[t] / 24))} · ${fmtTime(res.times[t]).split('· ')[1]}`
                : fmtTime(res.times[t])
              : '—'}
          </span>
          <span className="dock__outside">{res ? `${res.outside[t].toFixed(1)} °C outside` : ''}</span>
        </div>
        {collapse}
      </div>
      {open && (
        <div className="dock__body">
          <ScenarioKpis />

          <div className="dock__chart">
            {sim.on && sim.off ? (
              <Charts mode={mode} setMode={setMode} />
            ) : (
              <div className="empty">{sim.warnings[0]?.text ?? 'Nothing to simulate yet.'}</div>
            )}
          </div>
        </div>
      )}
    </section>
  )
}

function ScenarioKpis() {
  const sim = useSimulation()
  const house = useStore((s) => s.house)
  const s = house.simulation
  const src = house.heatSources[0]
  const gas = src?.type === 'gasboiler'
  const { on, off } = sim
  const hours = s.durationHours
  const air = sim.lossTotals.infiltration + sim.lossTotals.ventilation
  const kwh = (v: number) => `${v.toFixed(1)} kWh`
  const temp = (v: number) => `${v.toFixed(1)} °C`
  const fans = on && on.fanEnergy > 0 ? `\nIncludes ${kwh(on.fanEnergy)} for ventilation fans` : ''
  return (
    <KpiPanel>
      <KpiGroup icon={<House size={12} />} title={`Heat loss at ${s.outsideMean} °C outside`}>
        <Kpi label="Total" value={on ? fmtW(sim.lossTotals.total) : '—'} tip="Steady-state loss with every room at its setpoint" />
        <Kpi label="Per kelvin" value={`${sim.hlc.toFixed(0)} W/K`} tip="Heat loss coefficient: watts lost per degree\nof indoor–outdoor difference" />
        <Kpi
          label="Air exchange"
          value={on ? fmtW(air) : '—'}
          tip={
            sim.lossTotals.recovered > 0.5
              ? `Infiltration and ventilation\n${fmtW(sim.lossTotals.recovered)} recovered by the heat exchanger`
              : sim.fanPower > 0
                ? `Infiltration and ventilation\nFans use ${fmtW(sim.fanPower)}`
                : 'Infiltration and natural ventilation'
          }
        />
      </KpiGroup>
      <KpiGroup icon={<Flame size={12} />} title={`Heating · ${hours} h`}>
        <Kpi
          label={gas ? 'Gas' : 'Electricity'}
          value={!on || !src ? '—' : gas ? fmtM3(gasM3(on.energyInput, s)) : kwh(on.energyInput)}
          tip={on && src ? `${gas ? `${kwh(on.energyInput)} of gas · ` : ''}${kwh(on.energyDelivered)} of heat delivered` : 'No heat source'}
        />
        <Kpi
          label={gas ? 'Efficiency' : 'Average COP'}
          value={on?.efficiency ? (gas ? `${(on.efficiency * 100).toFixed(0)} %` : on.efficiency.toFixed(2)) : '—'}
          tip={src ? `${(src.capacity / 1000).toFixed(1)} kW ${gas ? 'boiler' : 'heat pump'}` : 'No heat source'}
        />
        <Kpi label="Cost" value={on ? `€${on.cost.toFixed(2)}` : '—'} tip={on ? `At the prices in the Climate tab${fans}` : undefined} />
      </KpiGroup>
      <KpiGroup icon={<Sun size={12} />} title={`Solar · ${hours} h`}>
        <Kpi label="Window gains" value={on ? kwh(on.solarEnergy) : '—'} tip={on ? `${fmtW((on.solarEnergy * 1000) / Math.max(1, hours))} average solar gain through windows` : undefined} />
        {sim.pvKwp > 0 && on && (
          <Kpi label="PV yield" value={kwh(on.pvEnergy)} tip={`${sim.pvKwp.toFixed(1)} kWp of panels\n${kwh(on.pvExport)} exported to the grid`} />
        )}
        {sim.pvKwp > 0 && on && (
          <Kpi
            label="PV to heating"
            value={kwh(on.pvHeating)}
            tip={on.heatingElec > 0 ? `${Math.round((on.pvHeating / on.heatingElec) * 100)}% of the heating electricity` : 'No electric heating'}
          />
        )}
        {sim.pvKwp > 0 && on && house.battery.enabled && (
          <Kpi label="From battery" value={kwh(on.batteryDischarged)} tip={`${kwh(on.batteryCharged)} charged from surplus PV`} />
        )}
      </KpiGroup>
      <KpiGroup icon={<Thermometer size={12} />} title="Indoor temperature · heating on / off">
        <Kpi
          label="Coldest · on"
          value={on ? temp(on.minTemp) : '—'}
          tone={on && on.maxDeficit > 1 ? 'warn' : undefined}
          tip={
            on
              ? on.hoursUnderheated > 0
                ? `Coldest room with heating on\n${fmtHours(on.hoursUnderheated)} more than 1 K below setpoint`
                : 'Coldest room with heating on\nAll rooms hold their setpoint'
              : undefined
          }
        />
        <Kpi
          label="Average · off"
          value={off ? temp(off.finalAverage) : '—'}
          tip={
            off
              ? `Average after ${hours} h without heating\n${off.hoursTo16 !== null ? `Drops below 16 °C after ${fmtHours(off.hoursTo16)}` : 'Stays above 16 °C'}`
              : undefined
          }
        />
        <Kpi
          label="Coldest · off"
          value={off ? temp(off.minTemp) : '—'}
          tip={off ? `Coldest room without heating\n${(s.setpoint - off.finalAverage).toFixed(1)} K average drop` : undefined}
        />
      </KpiGroup>
    </KpiPanel>
  )
}

function Charts({ mode, setMode }: { mode: ChartMode; setMode: (m: ChartMode) => void }) {
  const sim = useSimulation()
  const scenario = useStore((s) => s.scenario)
  const setTimeIndex = useStore((s) => s.setTimeIndex)
  const setPlaying = useStore((s) => s.setPlaying)
  const setpoint = useStore((s) => s.house.simulation.setpoint)
  const scheduled = useStore((s) => s.house.simulation.schedule.enabled)
  const batteryOn = useStore((s) => s.house.battery.enabled)
  const simSettings = useStore((s) => s.house.simulation)
  const src = useStore((s) => s.house.heatSources[0])
  const t = useTimeIndex()
  const on = sim.on!
  const off = sim.off!
  const res = scenario === 'on' ? on : off

  const series: Series[] = useMemo(() => {
    const outside: Series = { id: 'out', label: 'Outside', color: OUTSIDE_COLOR, values: on.outside, dashed: true, width: 1.5 }
    const sp: Series[] = scheduled ? [{ id: 'sp', label: 'Thermostat', color: '#4b5563', values: on.setpoint, width: 1, muted: true }] : []
    if (mode === 'compare') {
      return [
        { id: 'on', label: 'Indoor avg · heating on', color: SERIES[1], values: on.average },
        { id: 'off', label: 'Indoor avg · heating off', color: SERIES[0], values: off.average },
        outside,
        ...sp,
      ]
    }
    if (mode === 'rooms') {
      const rooms = sim.zones.rooms.map((r, i) => ({
        id: r.key,
        label: r.name,
        color: i < SERIES.length ? SERIES[i] : SERIES_OTHER,
        values: res.rooms[i],
        width: i < SERIES.length ? 2 : 1.25,
      }))
      return [...rooms, outside, ...sp]
    }
    return [
      { id: 'heat', label: 'Heat delivered', color: SERIES[1], values: on.heat },
      { id: 'input', label: src?.type === 'gasboiler' ? 'Gas input' : 'Electric input', color: SERIES[0], values: on.input },
      { id: 'solar', label: 'Solar gains', color: SERIES[2], values: on.solar },
      ...(sim.pvKwp > 0 ? [{ id: 'pv', label: 'PV output', color: SERIES[3], values: on.pv }] : []),
      ...(sim.pvKwp > 0 && batteryOn ? [{ id: 'battery', label: 'Battery (+ out, − in)', color: SERIES[4], values: on.battery }] : []),
    ]
  }, [mode, on, off, res, sim.zones.rooms, sim.pvKwp, src?.type, scheduled, batteryOn])

  const scrub = (i: number) => {
    setPlaying(false)
    setTimeIndex(i)
  }
  const tempFmt = (v: number) => `${v.toFixed(1)} °C`

  return (
    <>
      <div className="dock__charthead">
        <Segmented
          size="sm"
          value={mode}
          onChange={setMode}
          options={[
            { value: 'compare', label: 'On vs off' },
            { value: 'rooms', label: `Rooms · ${scenario === 'on' ? 'on' : 'off'}` },
            { value: 'power', label: 'Power' },
          ]}
        />
        <Legend series={series} />
      </div>
      <LineChart
        key={mode}
        times={on.times}
        series={series}
        playhead={t}
        onScrub={scrub}
        format={mode === 'power' ? fmtW : tempFmt}
        formatSeries={
          mode === 'power' && src?.type === 'gasboiler'
            ? (v, id) => (id === 'input' ? `${fmtW(v)} · ${fmtM3(gasM3(v / 1000, simSettings))}/h` : undefined)
            : undefined
        }
        axisFormat={mode === 'power' ? (v) => (v >= 1000 ? `${(v / 1000).toFixed(v % 1000 ? 1 : 0)}k` : `${v}`) : (v) => `${v}°`}
        refLines={mode === 'power' || scheduled ? [] : [{ value: setpoint, label: `Setpoint ${setpoint}°` }]}
        yMinSpan={mode === 'power' ? 1000 : 6}
        zeroBased={mode === 'power'}
      />
    </>
  )
}

/** Keeps the playhead inside the run when its length changes. */
export function useClampTime() {
  const sim = useSimulation()
  const prev = useRef(sim.sampleCount)
  useEffect(() => {
    if (prev.current !== sim.sampleCount) {
      const s = useStore.getState()
      if (s.timeIndex > sim.sampleCount - 1) s.setTimeIndex(Math.max(0, sim.sampleCount - 1))
      prev.current = sim.sampleCount
    }
  }, [sim.sampleCount])
}
