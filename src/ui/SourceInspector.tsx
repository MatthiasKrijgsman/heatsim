import { Flame } from 'lucide-react'
import type { HeatSource, HeatSourceType } from '../model/types'
import { HEAT_SOURCES, usesGas, usesHeatPump } from '../model/defaults'
import { fmtM3, gasM3 } from '../model/gas'
import { boilerEfficiency, flowTemperature, heatPumpCOP } from '../sim/physics'
import { useStore } from '../store/useStore'
import { useSimulation, useTimeIndex } from '../store/useSimulation'
import { useNow } from './useNow'
import { Fold, CheckField, NumberField, Section, Segmented, SelectField } from './controls'
import { fmtW } from './format'
import { InspectorHeader } from './InspectorHeader'

export function HeatSourceInspector({ src }: { src: HeatSource }) {
  const update = useStore((s) => s.updateHeatSource)
  const del = useStore((s) => s.deleteSelection)
  const sim = useSimulation()
  const t = useTimeIndex()
  const time = useNow()
  const s = useStore((st) => st.house.simulation)
  const tank = useStore((st) => st.house.devices.find((d) => d.kind === 'tank'))
  const on = sim.on
  const patch = (p: Partial<HeatSource>) => update(src.id, p)
  const pump = usesHeatPump(src.type)
  const gas = usesGas(src.type)
  const loops = sim.zones.rooms.some((r) => r.ufh)
  const outNow = on?.outside[t] ?? s.outsideMean
  const flowNow = on?.flowTemp[t] ?? 0
  const flow = flowNow || flowTemperature(src, outNow, s.setpoint)
  return (
    <>
      <InspectorHeader icon={<Flame size={15} />} title={HEAT_SOURCES[src.type].label} onDelete={del} />
      <Section title="Type">
        <SelectField
          label="Heat source"
          value={src.type}
          options={(Object.keys(HEAT_SOURCES) as HeatSourceType[]).map((v) => ({ value: v, label: HEAT_SOURCES[v].label }))}
          onChange={(type) => patch({ type, ...HEAT_SOURCES[type].preset, ...(usesHeatPump(type) ? {} : { cooling: false }) })}
        />
        <p className="muted small">{HEAT_SOURCES[src.type].hint}.</p>
        <NumberField
          label={pump ? 'Heat pump output' : 'Output'}
          value={src.capacity / 1000}
          step={0.5}
          min={0.5}
          max={60}
          unit="kW"
          hint={src.type === 'groundhp' ? 'Heat output' : pump ? 'Heat output at 7 °C outside; it drops as it gets colder' : 'Most heat it can give'}
          onChange={(v) => patch({ capacity: v * 1000 })}
        />
        {src.type === 'hybrid' && (
          <NumberField label="Boiler output" value={src.boilerCapacity / 1000} step={1} min={5} max={60} unit="kW" onChange={(v) => patch({ boilerCapacity: v * 1000 })} />
        )}
      </Section>
      {src.type === 'hybrid' && (
        <Section title="Which one runs">
          <Segmented
            size="sm"
            value={src.hybridMode}
            onChange={(hybridMode) => patch({ hybridMode })}
            options={[
              { value: 'cost', label: 'Cheapest', title: 'Compares the price of gas and electricity every moment' },
              { value: 'temperature', label: 'By temperature', title: 'The boiler takes over when it gets cold' },
            ]}
          />
          {src.hybridMode === 'temperature' && (
            <NumberField label="Boiler below" value={src.bivalentTemp} step={1} min={-15} max={15} unit="°C" hint="Outside temperature below which only the boiler runs" onChange={(v) => patch({ bivalentTemp: v })} />
          )}
        </Section>
      )}
      <Section title="Water temperature">
        <Segmented
          size="sm"
          value={src.flowControl}
          onChange={(flowControl) => patch({ flowControl })}
          options={[
            { value: 'weather', label: 'Follows weather', title: 'Cooler water on mild days (weather compensation)' },
            { value: 'fixed', label: 'Fixed' },
          ]}
        />
        <NumberField label={src.flowControl === 'fixed' ? 'Flow temperature' : 'On the coldest day'} value={src.flowTemp} step={1} min={25} max={85} unit="°C" onChange={(v) => patch({ flowTemp: v })} />
        {loops && (
          <NumberField
            label="Max into floor loops"
            value={src.ufhMaxFlow}
            step={1}
            min={25}
            max={55}
            unit="°C"
            hint="Mixing valve: floor, wall and ceiling loops never get hotter water than this"
            onChange={(v) => patch({ ufhMaxFlow: v })}
          />
        )}
      </Section>
      {pump && (
        <Section title="Extras">
          <SelectField
            label="Buffer tank"
            value={src.bufferLitres}
            options={[...new Set([0, 50, 100, 200, 300, src.bufferLitres])].sort((a, b) => a - b).map((v) => ({ value: v, label: v ? `${v} litres` : 'None' }))}
            onChange={(bufferLitres) => patch({ bufferLitres })}
          />
          <CheckField
            label="Cool in summer"
            hint={src.type === 'groundhp' ? 'Runs cool ground water through the loops: almost free' : 'Runs the heat pump in reverse through the loops'}
            checked={src.cooling}
            onChange={(cooling) => patch({ cooling })}
          />
          {src.cooling && !loops && <p className="small text-warn">Cooling needs floor, wall or ceiling loops. Switch them on in a room.</p>}
        </Section>
      )}
      <Section title={`${time}, heating on`}>
        <dl className="kv">
          <dt>Outside</dt>
          <dd>{outNow.toFixed(1)} °C</dd>
          <dt>Water</dt>
          <dd>{flowNow > 0 ? `${flowNow.toFixed(1)} °C` : '—'}</dd>
          <dt>Heat into the house</dt>
          <dd>{fmtW(on?.heat[t] ?? 0)}</dd>
          {pump && (
            <>
              <dt title="Heat per unit of electricity">Efficiency (COP)</dt>
              <dd>{heatPumpCOP(src, flow, outNow).toFixed(2)}</dd>
            </>
          )}
          {gas && (
            <>
              <dt>Boiler efficiency</dt>
              <dd>{(boilerEfficiency(src, flow - src.systemDeltaT) * 100).toFixed(0)} %</dd>
              <dt>Gas use{tank ? ', hot water included' : ''}</dt>
              <dd>{fmtM3(gasM3((on?.gas[t] ?? 0) / 1000, s))}/h</dd>
            </>
          )}
        </dl>
      </Section>
      <Fold title="Fine-tuning" hint="Efficiency, water flow">
        <Section title="Details">
          {src.flowControl === 'weather' && (
            <NumberField label="Coldest day" value={src.designOutsideTemp} step={1} min={-30} max={10} unit="°C" hint="Outside temperature at which the water reaches its highest temperature" onChange={(v) => patch({ designOutsideTemp: v })} />
          )}
          <NumberField label="Flow–return difference" value={src.systemDeltaT} step={1} min={2} max={25} unit="K" onChange={(v) => patch({ systemDeltaT: v })} />
          {pump && (
            <NumberField
              label="Carnot efficiency"
              value={src.carnotEfficiency}
              step={0.01}
              min={0.2}
              max={0.7}
              hint="Share of the theoretical best COP the unit reaches; 0.45–0.55 is typical"
              onChange={(v) => patch({ carnotEfficiency: v })}
            />
          )}
          {gas && (
            <NumberField
              label="Dry efficiency"
              value={src.boilerEfficiency * 100}
              step={1}
              min={50}
              max={99}
              unit="%"
              hint="Efficiency with hot return water; condensing adds up to about 10 % below 55 °C"
              onChange={(v) => patch({ boilerEfficiency: v / 100 })}
            />
          )}
        </Section>
      </Fold>
    </>
  )
}
