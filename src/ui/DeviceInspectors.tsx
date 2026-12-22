import { Car, Droplets, FlameKindling, Snowflake } from 'lucide-react'
import type { Airco, Charger, Device, HotWaterSource, HotWaterTank, Stove } from '../model/types'
import { usesGas } from '../model/defaults'
import { FUEL_KWH_PER_KG } from '../sim/simulate'
import { useStore } from '../store/useStore'
import { useAnnualStore } from '../store/useAnnual'
import { useSimulation, useTimeIndex } from '../store/useSimulation'
import { useNow } from './useNow'
import { Advanced, CheckField, NumberField, Section, Segmented, SelectField } from './controls'
import { fmtW } from './format'
import { InspectorHeader } from './InspectorHeader'

const HOURS = Array.from({ length: 24 }, (_, h) => ({ value: h, label: `${String(h).padStart(2, '0')}:00` }))

const TIMING = [
  { value: 'anytime', label: 'Any time', title: 'As soon as it is needed' },
  { value: 'solar', label: 'On solar', title: 'Waits for surplus solar power, and still finishes in time' },
  { value: 'cheap', label: 'Cheap hours', title: 'Uses the cheapest hours of the day' },
] as const

function TimingField({ value, onChange }: { value: 'anytime' | 'solar' | 'cheap'; onChange: (v: 'anytime' | 'solar' | 'cheap') => void }) {
  const varies = useSimulation().prices.varies
  const hasPv = useStore((s) => s.house.pvArrays.length > 0)
  const setTab = useStore((s) => s.setPanelTab)
  return (
    <>
      <Segmented size="sm" value={value} onChange={onChange} options={[...TIMING]} />
      {value === 'cheap' && !varies && (
        <p className="small text-warn">
          Your price is the same all day.{' '}
          <button className="link" onClick={() => setTab('energy')}>
            Set day/night or market prices
          </button>
        </p>
      )}
      {value === 'solar' && !hasPv && <p className="small text-warn">There are no solar panels yet.</p>}
    </>
  )
}

/** Yearly totals, once they have been calculated for the house as it is now. */
function useYear() {
  const house = useStore((s) => s.house)
  return useAnnualStore((s) => (s.house === house ? (s.result?.totals ?? null) : null))
}

const kwh = (v: number) => `${Math.round(v).toLocaleString()} kWh`

export function DeviceInspector({ d }: { d: Device }) {
  switch (d.kind) {
    case 'airco':
      return <AircoInspector d={d} />
    case 'stove':
      return <StoveInspector d={d} />
    case 'tank':
      return <TankInspector d={d} />
    case 'charger':
      return <ChargerInspector d={d} />
  }
}

function useDevice<T extends Device>(d: T) {
  const update = useStore((s) => s.updateItem)
  const del = useStore((s) => s.deleteSelection)
  const sim = useSimulation()
  const t = useTimeIndex()
  const time = useNow()
  return {
    patch: (p: Partial<T>) => update('devices', d.id, p),
    del,
    sim,
    time,
    now: sim.on?.devices[d.id]?.[t] ?? 0,
    room: sim.zones.rooms.find((r) => r.deviceIds.includes(d.id))?.name,
  }
}

function AircoInspector({ d }: { d: Airco }) {
  const { patch, del, now, time, room } = useDevice(d)
  const summer = useStore((s) => s.house.building.summer)
  const updateBuilding = useStore((s) => s.updateBuilding)
  const year = useYear()
  return (
    <>
      <InspectorHeader icon={<Snowflake size={15} />} title="Air conditioner" onDelete={del} />
      <Section title="What it does">
        <CheckField label="Cools" checked={d.cools} onChange={(cools) => patch({ cools })} />
        {d.cools && (
          <NumberField
            label="Cools above"
            value={summer.coolSetpoint}
            step={0.5}
            min={18}
            max={30}
            unit="°C"
            hint="Used by every air conditioner and by floor cooling"
            onChange={(coolSetpoint) => updateBuilding({ summer: { ...summer, coolSetpoint } })}
          />
        )}
        <CheckField label="Also heats" hint="Works like a small heat pump and spares the main heating" checked={d.heats} onChange={(heats) => patch({ heats })} />
      </Section>
      <Section title="Size">
        {d.cools && <NumberField label="Cooling output" value={d.coolW / 1000} step={0.5} min={1} max={15} unit="kW" onChange={(v) => patch({ coolW: v * 1000 })} />}
        {d.heats && <NumberField label="Heating output" value={d.heatW / 1000} step={0.5} min={1} max={15} unit="kW" onChange={(v) => patch({ heatW: v * 1000 })} />}
        <Advanced>
          <NumberField label="Carnot efficiency" value={d.carnotEfficiency} step={0.01} min={0.2} max={0.7} hint="Share of the theoretical best efficiency; 0.40–0.45 is typical" onChange={(v) => patch({ carnotEfficiency: v })} />
        </Advanced>
      </Section>
      <Section title="Result">
        <dl className="kv">
          <dt>Room</dt>
          <dd>{room ?? <span className="text-warn">Not in a room</span>}</dd>
          <dt>{time}</dt>
          <dd>{Math.abs(now) < 5 ? 'Off' : `${now < 0 ? 'Cooling' : 'Heating'} ${fmtW(Math.abs(now))}`}</dd>
          {year && (
            <>
              <dt>All cooling, per year</dt>
              <dd>
                {kwh(year.cooled)} for {kwh(year.coolElec)}
              </dd>
            </>
          )}
        </dl>
        {!year && <p className="muted small">Calculating its use over a summer…</p>}
      </Section>
    </>
  )
}

function StoveInspector({ d }: { d: Stove }) {
  const { patch, del, now, time, room } = useDevice(d)
  const year = useYear()
  return (
    <>
      <InspectorHeader icon={<FlameKindling size={15} />} title={d.fuel === 'wood' ? 'Wood stove' : 'Pellet stove'} onDelete={del} />
      <Section title="Stove">
        <Segmented
          size="sm"
          value={d.fuel}
          onChange={(fuel) => patch(fuel === 'wood' ? { fuel, efficiency: 0.75, power: 6000, fuelPrice: 0.3 } : { fuel, efficiency: 0.87, power: 5000, fuelPrice: 0.45 })}
          options={[
            { value: 'wood', label: 'Wood' },
            { value: 'pellet', label: 'Pellets' },
          ]}
        />
        <NumberField label="Heat into the room" value={d.power / 1000} step={0.5} min={1} max={15} unit="kW" onChange={(v) => patch({ power: v * 1000 })} />
      </Section>
      <Section title="When it burns">
        <SelectField label="From" value={d.from} options={HOURS} onChange={(from) => patch({ from })} />
        <SelectField label="Until" value={d.to} options={HOURS} onChange={(to) => patch({ to })} />
        <NumberField label="On days colder than" value={d.below} step={1} min={-10} max={20} unit="°C" onChange={(below) => patch({ below })} />
      </Section>
      <Section title="Fuel">
        <NumberField label="Price" value={d.fuelPrice} step={0.01} min={0} max={3} unit="€/kg" onChange={(fuelPrice) => patch({ fuelPrice })} />
        <Advanced>
          <NumberField label="Efficiency" value={d.efficiency * 100} step={1} min={30} max={95} unit="%" onChange={(v) => patch({ efficiency: v / 100 })} />
        </Advanced>
      </Section>
      <Section title="Result">
        <dl className="kv">
          <dt>Room</dt>
          <dd>{room ?? <span className="text-warn">Not in a room</span>}</dd>
          <dt>{time}</dt>
          <dd>{now > 5 ? fmtW(now) : 'Out'}</dd>
          {year && (
            <>
              <dt>Fuel per year, all stoves</dt>
              <dd>{Math.round(year.fuel / FUEL_KWH_PER_KG[d.fuel]).toLocaleString()} kg</dd>
            </>
          )}
        </dl>
      </Section>
    </>
  )
}

const SOURCE_LABEL: Record<HotWaterSource, string> = {
  main: 'Main source, tank',
  combi: 'Combi boiler, no tank',
  heatpump: 'Heat pump boiler',
  electric: 'Electric boiler',
}

function TankInspector({ d }: { d: HotWaterTank }) {
  const { patch, del, sim, time } = useDevice(d)
  const t = useTimeIndex()
  const src = useStore((s) => s.house.heatSources[0])
  const gasKwh = useStore((s) => s.house.simulation.gasKwhPerM3)
  const year = useYear()
  const stored = d.source !== 'combi'
  const temp = sim.on?.tank[t]
  return (
    <>
      <InspectorHeader icon={<Droplets size={15} />} title="Hot water" onDelete={del} />
      <Section title="Made by">
        <SelectField
          label="Source"
          value={d.source}
          options={(Object.keys(SOURCE_LABEL) as HotWaterSource[]).map((v) => ({ value: v, label: SOURCE_LABEL[v] }))}
          onChange={(source) =>
            patch(source === 'combi' ? { source, litres: 0, collectorArea: 0 } : { source, litres: d.litres || (source === 'electric' ? 80 : 200) })
          }
        />
        {d.source === 'main' && src && <p className="muted small">Heated by the {src.type === 'district' ? 'heat network' : 'main heat source'}, which pauses the heating while it does.</p>}
        {d.source === 'combi' && (!src || !usesGas(src.type)) && <p className="small text-warn">There is no gas boiler as heat source, so this counts as a separate gas heater.</p>}
        {stored && (
          <>
            <NumberField label="Tank" value={d.litres} step={10} min={10} max={1000} unit="litres" onChange={(litres) => patch({ litres })} />
            <NumberField label="Stored at" value={d.temp} step={1} min={45} max={75} unit="°C" hint="55–60 °C is usual; hotter keeps more in store but costs more" onChange={(temp) => patch({ temp })} />
          </>
        )}
      </Section>
      <Section title="Use">
        <NumberField label="People" value={d.people} step={1} min={1} max={10} onChange={(people) => patch({ people })} />
        <NumberField label="Per person" value={d.litresPerPerson} step={5} min={10} max={150} unit="l/day" hint="Litres at 40 °C. A 7-minute shower is about 50 litres" onChange={(litresPerPerson) => patch({ litresPerPerson })} />
      </Section>
      {stored && (
        <Section title="When to heat">
          <TimingField value={d.timing} onChange={(timing) => patch({ timing })} />
        </Section>
      )}
      {stored && (
        <Section title="Solar water heater">
          <CheckField label="Collectors on the roof" checked={d.collectorArea > 0} onChange={(v) => patch({ collectorArea: v ? 4 : 0 })} />
          {d.collectorArea > 0 && (
            <>
              <NumberField label="Area" value={d.collectorArea} step={0.5} min={1} max={20} unit="m²" onChange={(collectorArea) => patch({ collectorArea })} />
              <SelectField
                label="Facing"
                value={d.collectorFacing}
                options={[{ value: 90, label: 'East' }, { value: 135, label: 'South-east' }, { value: 180, label: 'South' }, { value: 225, label: 'South-west' }, { value: 270, label: 'West' }]}
                onChange={(collectorFacing) => patch({ collectorFacing })}
              />
              <NumberField label="Tilt" value={d.collectorTilt} step={5} min={0} max={90} unit="°" onChange={(collectorTilt) => patch({ collectorTilt })} />
            </>
          )}
        </Section>
      )}
      <Section title="Result">
        <dl className="kv">
          {stored && (
            <>
              <dt>Tank · {time}</dt>
              <dd>{temp !== undefined && temp > 0 ? `${temp.toFixed(0)} °C` : '—'}</dd>
            </>
          )}
          {year && (
            <>
              <dt>Hot water per year</dt>
              <dd>{kwh(year.hotWater)}</dd>
              {year.dhwElec > 1 && (
                <>
                  <dt>Electricity for it</dt>
                  <dd>{kwh(year.dhwElec)}</dd>
                </>
              )}
              {year.dhwGas > 1 && (
                <>
                  <dt>Gas for it</dt>
                  <dd>{Math.round(year.dhwGas / gasKwh)} m³</dd>
                </>
              )}
              {year.collector > 1 && (
                <>
                  <dt>From the collectors</dt>
                  <dd>{kwh(year.collector)}</dd>
                </>
              )}
            </>
          )}
        </dl>
        {!year && <p className="muted small">Calculating the yearly use…</p>}
      </Section>
    </>
  )
}

function ChargerInspector({ d }: { d: Charger }) {
  const { patch, del, now, time } = useDevice(d)
  const year = useYear()
  return (
    <>
      <InspectorHeader icon={<Car size={15} />} title="Car charger" onDelete={del} />
      <Section title="Driving">
        <NumberField label="Distance" value={d.kmPerDay} step={5} min={0} max={400} unit="km/day" onChange={(kmPerDay) => patch({ kmPerDay })} />
        <NumberField label="Consumption" value={d.consumption} step={0.5} min={8} max={40} unit="kWh/100 km" onChange={(consumption) => patch({ consumption })} />
        <SelectField label="Comes home" value={d.arrives} options={HOURS} onChange={(arrives) => patch({ arrives })} />
        <SelectField label="Leaves" value={d.leaves} options={HOURS} onChange={(leaves) => patch({ leaves })} />
      </Section>
      <Section title="Charging">
        <NumberField label="Power" value={d.powerKw} step={0.1} min={1} max={22} unit="kW" hint="3.7 kW is a single light phase, 7.4 kW a heavy one, 11 kW three-phase" onChange={(powerKw) => patch({ powerKw })} />
        <TimingField value={d.timing} onChange={(timing) => patch({ timing })} />
      </Section>
      <Section title="Result">
        <dl className="kv">
          <dt>{time}</dt>
          <dd>{now > 5 ? fmtW(now) : 'Not charging'}</dd>
          <dt>Per day</dt>
          <dd>{((d.kmPerDay * d.consumption) / 100).toFixed(1)} kWh</dd>
          {year && (
            <>
              <dt>All charging, per year</dt>
              <dd>{kwh(year.ev)}</dd>
            </>
          )}
        </dl>
      </Section>
    </>
  )
}
