import { useMemo, useRef, useState } from 'react'
import { CloudSun, FileUp, Loader2, MapPin, Search, Snowflake, X } from 'lucide-react'
import { useStore } from '../store/useStore'
import type { WeatherData } from '../model/types'
import { coldestStretch, fetchOpenMeteoYear, geocode, parseEPW, summarizeWeather, type Place } from '../sim/weather'

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const MONTH_START = [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334]
const LAST_FULL_YEAR = new Date().getFullYear() - 1

export function dayLabel(day: number): string {
  let m = 11
  while (m > 0 && MONTH_START[m] > day) m--
  return `${day - MONTH_START[m] + 1} ${MONTHS[m]}`
}

/** Load real hourly weather: search a place and year (Open-Meteo) or import an EPW file. */
export function WeatherLoader() {
  const update = useStore((s) => s.updateSimulation)
  const [query, setQuery] = useState('')
  const [year, setYear] = useState(LAST_FULL_YEAR)
  const [places, setPlaces] = useState<Place[] | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const abort = useRef<AbortController | null>(null)

  const apply = (weather: WeatherData) => {
    update({ weather, climateSource: 'weather', latitude: Math.round(weather.latitude * 10) / 10, scenarioStartDay: coldestStretch(weather, 2) })
    setPlaces(null)
    setQuery('')
  }

  const search = async () => {
    if (!query.trim()) return
    abort.current?.abort()
    abort.current = new AbortController()
    setBusy('Searching…')
    setError(null)
    try {
      const found = await geocode(query.trim(), abort.current.signal)
      setPlaces(found)
      if (!found.length) setError('No places found')
    } catch (e) {
      if ((e as Error).name !== 'AbortError') setError((e as Error).message)
    } finally {
      setBusy(null)
    }
  }

  const load = async (place: Place) => {
    abort.current?.abort()
    abort.current = new AbortController()
    setBusy(`Downloading ${year} for ${place.name}…`)
    setError(null)
    try {
      apply(await fetchOpenMeteoYear(place, year, abort.current.signal))
    } catch (e) {
      if ((e as Error).name !== 'AbortError') setError((e as Error).message)
    } finally {
      setBusy(null)
    }
  }

  const importFile = async (f: File) => {
    setBusy('Reading file…')
    setError(null)
    try {
      apply(parseEPW(await f.text(), f.name))
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="weather-loader">
      <form
        className="weather-search"
        onSubmit={(e) => {
          e.preventDefault()
          search()
        }}
      >
        <span className="weather-search__input">
          <MapPin size={13} />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="City or town" aria-label="Place" />
        </span>
        <select value={year} onChange={(e) => setYear(+e.target.value)} aria-label="Year">
          {Array.from({ length: LAST_FULL_YEAR - 1999 }, (_, i) => LAST_FULL_YEAR - i).map((y) => (
            <option key={y} value={y}>
              {y}
            </option>
          ))}
        </select>
        <button type="submit" className="btn btn--icon" aria-label="Search" disabled={!!busy}>
          <Search size={14} />
        </button>
      </form>
      {places && places.length > 0 && (
        <div className="list weather-places">
          {places.map((p) => (
            <button key={`${p.latitude},${p.longitude}`} className="list__row" onClick={() => load(p)} disabled={!!busy}>
              <MapPin size={13} className="list__icon" />
              <span className="list__main">{p.name}</span>
              <span className="list__meta">{p.region}</span>
            </button>
          ))}
        </div>
      )}
      <button className="btn btn--subtle" onClick={() => fileRef.current?.click()} disabled={!!busy}>
        <FileUp size={13} /> Import EnergyPlus .epw file
      </button>
      <input
        ref={fileRef}
        type="file"
        accept=".epw"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0]
          if (f) importFile(f)
          e.target.value = ''
        }}
      />
      {busy && (
        <p className="muted small weather-status">
          <Loader2 size={12} className="spin" /> {busy}
        </p>
      )}
      {error && <p className="small text-warn">{error}</p>}
      <p className="muted small">
        Historical hourly data from Open-Meteo (ERA5-based reanalysis, free, no account). EPW files for thousands of sites are at
        climate.onebuilding.org.
      </p>
    </div>
  )
}

/** Summary of the loaded weather, with the short-run controls. */
export function WeatherCard({ weather }: { weather: WeatherData }) {
  const s = useStore((st) => st.house.simulation)
  const update = useStore((st) => st.updateSimulation)
  const sum = useMemo(() => summarizeWeather(weather), [weather])
  const maxMonthly = Math.max(...sum.monthly.map(Math.abs), 1)
  const minMonthly = Math.min(...sum.monthly, 0)
  return (
    <div className="weather-card">
      <div className="weather-card__head">
        <CloudSun size={15} />
        <div className="weather-card__title">
          <strong>{weather.name}</strong>
          <span>
            {weather.year ?? 'Typical year'} · {weather.source === 'epw' ? 'EPW file' : 'Open-Meteo'} · {weather.latitude.toFixed(2)}°,{' '}
            {weather.longitude.toFixed(2)}°
          </span>
        </div>
        <button
          className="icon-btn icon-btn--ghost icon-btn--danger"
          aria-label="Remove weather"
          data-tip="Remove"
          onClick={() => update({ weather: null, climateSource: 'profile', scenarioWeather: false })}
        >
          <X size={14} />
        </button>
      </div>
      <div className="weather-card__months" role="img" aria-label="Monthly mean temperatures">
        {sum.monthly.map((t, i) => (
          <span key={i} title={`${MONTHS[i]}: ${t.toFixed(1)} °C`}>
            <i
              style={{
                height: `${(Math.abs(t) / (maxMonthly - Math.min(0, minMonthly))) * 100}%`,
                background: t < 0 ? '#84b9f3' : '#f6a39a',
              }}
            />
            <b>{MONTHS[i][0]}</b>
          </span>
        ))}
      </div>
      <dl className="kv">
        <dt>Mean · min · max</dt>
        <dd>
          {sum.mean.toFixed(1)} · {sum.min.toFixed(1)} · {sum.max.toFixed(1)} °C
        </dd>
        <dt>Heating degree days (18 °C)</dt>
        <dd>{Math.round(sum.hdd).toLocaleString()}</dd>
        <dt>Sunshine (horizontal)</dt>
        <dd>{Math.round(sum.ghi).toLocaleString()} kWh/m²</dd>
      </dl>
      <label className="field field--check">
        <span className="field__label">Use for the {s.durationHours} h run</span>
        <input type="checkbox" checked={s.scenarioWeather} onChange={(e) => update({ scenarioWeather: e.target.checked })} />
      </label>
      {s.scenarioWeather && (
        <div className="weather-start">
          <span className="field__label">Starting</span>
          <select
            value={Math.floor(s.scenarioStartDay)}
            onChange={(e) => update({ scenarioStartDay: +e.target.value })}
            aria-label="Start day"
          >
            {Array.from({ length: 365 }, (_, d) => (
              <option key={d} value={d}>
                {dayLabel(d)}
              </option>
            ))}
          </select>
          <button
            className="btn btn--xs"
            onClick={() => update({ scenarioStartDay: coldestStretch(weather, Math.max(1, Math.round(s.durationHours / 24))) })}
            data-tip="Jump to the coldest stretch of the year"
          >
            <Snowflake size={12} /> Coldest
          </button>
        </div>
      )}
    </div>
  )
}
