import { useEffect, useMemo, useRef, useState } from 'react'
import { CalendarDays, ChevronDown, ChevronUp, Flame, Pause, Play, Snowflake } from 'lucide-react'
import { AnnualBar, AnnualBody } from './AnnualPanel'
import { dayLabel } from './WeatherSection'
import { useStore } from '../store/useStore'
import { useSimulation, useTimeIndex } from '../store/useSimulation'
import { Legend, LineChart, type Series } from './LineChart'
import { Segmented, Stat } from './controls'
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
  const src = house.heatSources[0]
  const setpoint = house.simulation.setpoint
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
          <div className="kpis">
            <Stat
              label={`Heat loss @ ${house.simulation.outsideMean}°C`}
              value={sim.on ? fmtW(sim.lossTotals.total).replace(/ (k?W)$/, '') : '—'}
              unit={sim.on ? fmtW(sim.lossTotals.total).split(' ')[1] : ''}
              sub={`${sim.hlc.toFixed(0)} W/K`}
            />
            <Stat
              label={src?.type === 'gasboiler' ? 'Gas used' : 'Electricity used'}
              value={
                sim.on ? (src?.type === 'gasboiler' ? fmtM3(gasM3(sim.on.energyInput, house.simulation)).split(' ')[0] : sim.on.energyInput.toFixed(1)) : '—'
              }
              unit={src?.type === 'gasboiler' ? 'm³' : 'kWh'}
              sub={
                sim.on
                  ? src?.type === 'gasboiler'
                    ? `€${sim.on.cost.toFixed(2)}${sim.on.fanEnergy > 0 ? ' incl. fans' : ''} · ${sim.on.energyInput.toFixed(1)} kWh gas`
                    : `€${sim.on.cost.toFixed(2)}${sim.on.fanEnergy > 0 ? ' incl. fans' : ''} · ${sim.on.energyDelivered.toFixed(1)} kWh heat`
                  : ''
              }
            />
            <Stat
              label={src?.type === 'gasboiler' ? 'Efficiency' : 'Average COP'}
              value={sim.on && sim.on.efficiency ? (src?.type === 'gasboiler' ? (sim.on.efficiency * 100).toFixed(0) : sim.on.efficiency.toFixed(2)) : '—'}
              unit={src?.type === 'gasboiler' && sim.on?.efficiency ? '%' : ''}
              sub={src ? `${(src.capacity / 1000).toFixed(1)} kW ${src.type === 'heatpump' ? 'heat pump' : 'boiler'}` : 'No heat source'}
            />
            <Stat
              label="Solar gains"
              value={sim.on ? sim.on.solarEnergy.toFixed(1) : '—'}
              unit="kWh"
              sub={sim.on ? `${fmtW((sim.on.solarEnergy * 1000) / Math.max(1, house.simulation.durationHours))} average` : ''}
            />
            {sim.pvKwp > 0 && sim.on && (
              <>
                <Stat
                  label="Solar power (PV)"
                  value={sim.on.pvEnergy.toFixed(1)}
                  unit="kWh"
                  sub={`${sim.pvKwp.toFixed(1)} kWp · ${sim.on.pvExport.toFixed(1)} kWh exported${house.battery.enabled ? ` · ${sim.on.batteryDischarged.toFixed(1)} kWh from battery` : ''}`}
                />
                <Stat
                  label="PV used for heating"
                  value={sim.on.pvHeating.toFixed(1)}
                  unit="kWh"
                  sub={
                    sim.on.heatingElec > 0
                      ? `${Math.round((sim.on.pvHeating / sim.on.heatingElec) * 100)}% of heating electricity`
                      : 'No electric heating'
                  }
                />
              </>
            )}
            <Stat
              label={`Air exchange @ ${house.simulation.outsideMean}°C`}
              value={sim.on ? fmtW(sim.lossTotals.infiltration + sim.lossTotals.ventilation).replace(/ (k?W)$/, '') : '—'}
              unit={sim.on ? fmtW(sim.lossTotals.infiltration + sim.lossTotals.ventilation).split(' ')[1] : ''}
              sub={
                sim.lossTotals.recovered > 0.5
                  ? `${fmtW(sim.lossTotals.recovered)} recovered`
                  : sim.fanPower > 0
                    ? `Fans ${fmtW(sim.fanPower)}`
                    : 'Natural ventilation'
              }
            />
            <Stat
              label="Coldest room · on"
              value={sim.on ? sim.on.minTemp.toFixed(1) : '—'}
              unit="°C"
              tone={sim.on && sim.on.maxDeficit > 1 ? 'warn' : undefined}
              sub={
                sim.on
                  ? sim.on.hoursUnderheated > 0
                    ? `${fmtHours(sim.on.hoursUnderheated)} >1 K below setpoint`
                    : 'All rooms hold setpoint'
                  : ''
              }
            />
            <Stat
              label={`After ${house.simulation.durationHours} h · off`}
              value={sim.off ? sim.off.finalAverage.toFixed(1) : '—'}
              unit="°C"
              sub={sim.off ? (sim.off.hoursTo16 !== null ? `Below 16 °C after ${fmtHours(sim.off.hoursTo16)}` : 'Stays above 16 °C') : ''}
            />
            <Stat
              label="Coldest room · off"
              value={sim.off ? sim.off.minTemp.toFixed(1) : '—'}
              unit="°C"
              sub={sim.off ? `${(setpoint - sim.off.finalAverage).toFixed(1)} K average drop` : ''}
            />
          </div>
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
