import type { ReactNode } from 'react'
import {
  AirVent, BatteryCharging, Building2, Car, DoorClosed, DoorOpen, Droplets, Factory, Fan, Flame, FlameKindling, Heater, Layers, PanelTop, PlugZap, SolarPanel, Snowflake,
  SquareDashed, Sprout, Sun, TreeDeciduous, Warehouse, Waves, Wind, Zap,
} from 'lucide-react'
import { ADDONS } from '../model/addons'
import { HEAT_SOURCES, RADIATOR_KINDS } from '../model/defaults'
import type { HeatSourceType, House, RadiatorKind } from '../model/types'
import { useStore, type Tool } from '../store/useStore'
import { DormerIcon, RoofIcon, StairsIcon } from './icons'

/** Everything that can be added to the house, as listed in the Add menu. */
export interface AddItem {
  id: string
  group: AddGroup
  label: string
  hint: string
  icon: ReactNode
  /** keyboard shortcut, also usable without opening the menu */
  key?: string
  /** extra words to find it by */
  words?: string
  /** a tool that places it… */
  tool?: Tool
  variant?: string
  /** …or something that happens right away */
  run?: () => void
  /** why it can't be added right now */
  blocked?: (h: House) => string | null
}

export const ADD_GROUPS = ['Heating', 'Cooling', 'Hot water & ventilation', 'Electricity', 'House', 'Roof', 'Garden'] as const
export type AddGroup = (typeof ADD_GROUPS)[number]

const S = 16
const SOURCE_ICONS: Record<HeatSourceType, ReactNode> = {
  heatpump: <Fan size={S} />,
  groundhp: <Sprout size={S} />,
  hybrid: <FlameKindling size={S} />,
  gasboiler: <Flame size={S} />,
  district: <Factory size={S} />,
  electric: <Zap size={S} />,
}
const SOURCE_WORDS: Record<HeatSourceType, string> = {
  heatpump: 'warmtepomp air water boiler heat source',
  groundhp: 'warmtepomp bodem geothermal brine heat source cooling',
  hybrid: 'hybride warmtepomp heat source',
  gasboiler: 'cv ketel heat source',
  district: 'stadsverwarming warmtenet heat network source',
  electric: 'cv ketel resistance heat source',
}
const RADIATOR_ICONS: Record<RadiatorKind, ReactNode> = { panel: <Heater size={S} />, fan: <AirVent size={S} />, electric: <PlugZap size={S} />, infrared: <Sun size={S} /> }

const topLevel = (h: House) => h.levels[h.levels.length - 1]
const needsSlope = (h: House) => (h.roofs.some((r) => r.type !== 'flat') ? null : 'Draw a sloped roof first')
const st = () => useStore.getState()

export const ADD_ITEMS: AddItem[] = [
  ...(Object.keys(HEAT_SOURCES) as HeatSourceType[]).map((t): AddItem => ({
    id: t, group: 'Heating', label: HEAT_SOURCES[t].label, hint: HEAT_SOURCES[t].hint, icon: SOURCE_ICONS[t], tool: 'heatSource', variant: t, words: SOURCE_WORDS[t], key: t === 'heatpump' ? 'H' : undefined,
  })),
  ...(Object.keys(RADIATOR_KINDS) as RadiatorKind[]).map((k): AddItem => ({
    id: `rad-${k}`, group: 'Heating', label: RADIATOR_KINDS[k].label, hint: RADIATOR_KINDS[k].hint, icon: RADIATOR_ICONS[k], tool: 'radiator', variant: k, words: 'radiator convector verwarming', key: k === 'panel' ? 'A' : undefined,
  })),
  { id: 'ufh', group: 'Heating', label: 'Floor, wall or ceiling heating', hint: 'Click a room, then switch it on there', icon: <Waves size={S} />, words: 'underfloor vloerverwarming ufh', run: () => pickRoom() },
  { id: 'stove', group: 'Heating', label: 'Wood or pellet stove', hint: 'Heats one room in the evening', icon: <FlameKindling size={S} />, tool: 'device', variant: 'stove', words: 'kachel haard fireplace' },
  { id: 'airco', group: 'Cooling', label: 'Air conditioner', hint: 'Cools and heats one room', icon: <Snowflake size={S} />, tool: 'device', variant: 'airco', words: 'airco split cooling' },
  { id: 'screens', group: 'Cooling', label: 'Automatic outside screens', hint: 'On every window, down when it gets hot', icon: <PanelTop size={S} />, words: 'zonwering blinds shading', run: () => {
    const b = st().house.building
    st().updateBuilding({ summer: { ...b.summer, autoScreens: true } })
    openTab('building')
  }, blocked: (h) => (h.building.summer.autoScreens ? 'Already on every window' : null) },
  { id: 'tank', group: 'Hot water & ventilation', label: 'Hot water', hint: 'Tank, heat pump boiler, combi or solar', icon: <Droplets size={S} />, tool: 'device', variant: 'tank', words: 'boiler tank zonneboiler shower dhw buffer', blocked: (h) => (h.devices.some((d) => d.kind === 'tank') ? 'This house already has hot water' : null) },
  { id: 'vent', group: 'Hot water & ventilation', label: 'Ventilation', hint: 'Fans and heat recovery, whole house', icon: <Wind size={S} />, words: 'wtw mvhr hrv mechanical', run: () => openTab('building') },
  { id: 'pv', group: 'Electricity', label: 'Solar panels', hint: 'Hover a roof face to place them', icon: <SolarPanel size={S} />, key: 'S', tool: 'pv', words: 'zonnepanelen pv', blocked: (h) => (h.roofs.length ? null : 'Draw a roof first') },
  { id: 'battery', group: 'Electricity', label: 'Home battery', hint: 'Stores solar or cheap power', icon: <BatteryCharging size={S} />, words: 'thuisbatterij accu', run: () => {
    st().updateBattery({ enabled: true })
    openTab('energy')
  }, blocked: (h) => (h.battery.enabled ? 'Already installed' : null) },
  { id: 'charger', group: 'Electricity', label: 'Car charger', hint: 'Charges an electric car at home', icon: <Car size={S} />, tool: 'device', variant: 'charger', words: 'laadpaal ev auto' },
  { id: 'glassdoor', group: 'House', label: 'Glass door', hint: 'Wide sliding or patio door', icon: <DoorOpen size={S} />, tool: 'door', variant: 'glass', words: 'schuifpui tuindeuren french sliding' },
  { id: 'stairs', group: 'House', label: 'Stairs', hint: 'Warm air rises through the stairwell', icon: <StairsIcon size={S} />, tool: 'stairs', variant: 'stairs', words: 'trap', blocked: (h) => (h.levels.length > 1 ? null : 'Add a second floor first') },
  { id: 'void', group: 'House', label: 'Open floor', hint: 'A void or mezzanine to the floor above', icon: <SquareDashed size={S} />, tool: 'stairs', variant: 'open', words: 'vide', blocked: (h) => (h.levels.length > 1 ? null : 'Add a second floor first') },
  { id: 'divider', group: 'House', label: 'Open division', hint: 'Split an open-plan room without a wall', icon: <DoorClosed size={S} />, tool: 'divider', words: 'open plan kitchen zone' },
  { id: 'garage', group: 'House', label: ADDONS.garage.label, hint: 'Unheated, drawn against the house', icon: <Warehouse size={S} />, tool: 'addon', variant: 'garage' },
  { id: 'conservatory', group: 'House', label: ADDONS.conservatory.label, hint: ADDONS.conservatory.hint, icon: <Building2 size={S} />, tool: 'addon', variant: 'conservatory', words: 'serre' },
  { id: 'floor', group: 'House', label: 'Floor on top', hint: 'Copies the walls and windows below', icon: <Layers size={S} />, words: 'storey level verdieping', run: () => st().addLevel(true) },
  { id: 'basement', group: 'House', label: 'Basement', hint: 'A cellar under the outer walls', icon: <Layers size={S} />, words: 'kelder', run: () => st().addBasement(), blocked: (h) => (h.levels[0].basement ? 'This house already has one' : null) },
  { id: 'roof', group: 'Roof', label: 'Roof section', hint: 'Draw it corner to corner', icon: <RoofIcon size={S} />, key: 'F', tool: 'roof', words: 'dak gable hip mansard' },
  { id: 'fitroof', group: 'Roof', label: 'Roof that fits the outline', hint: 'Also on L- and T-shaped houses', icon: <RoofIcon size={S} />, words: 'dak automatic', run: () => {
    st().fitRoofTo(topLevel(st().house).id)
    st().setEditRoof(true)
  }, blocked: (h) => (h.walls.some((w) => w.levelId === topLevel(h).id) ? null : 'Draw walls first') },
  { id: 'roofwindow', group: 'Roof', label: 'Roof window', hint: 'Hover a slope to place it', icon: <PanelTop size={S} />, tool: 'roofWindow', words: 'velux dakraam skylight', blocked: needsSlope },
  { id: 'dormer', group: 'Roof', label: 'Dormer', hint: 'Hover a slope to place it', icon: <DormerIcon size={S} />, tool: 'dormer', words: 'dakkapel', blocked: needsSlope },
  { id: 'tree', group: 'Garden', label: 'Tree', hint: 'Casts shade, less in winter', icon: <TreeDeciduous size={S} />, tool: 'obstacle', variant: 'tree', words: 'boom shade' },
  { id: 'neighbour', group: 'Garden', label: 'Neighbouring building', hint: 'Casts shade on the house', icon: <Building2 size={S} />, tool: 'obstacle', variant: 'building', words: 'gebouw shade flat' },
]

function openTab(tab: 'building' | 'energy') {
  st().setTool('select')
  st().setPanelTab(tab)
}

/** Send the user to a room's own settings: the selected one, or the first. */
function pickRoom() {
  st().setTool('select')
  if (st().selection?.kind !== 'room') st().select(null)
  st().setPanelTab('inspector')
}

/** Start adding something: pick its tool or do it right away. */
export function runAddItem(i: AddItem) {
  if (i.blocked?.(st().house)) return
  if (i.tool) st().setTool(i.tool, i.variant ?? null)
  else i.run?.()
}

/** What the active tool is placing, for the toolbar and the hint. */
export function activeAddItem(tool: Tool, variant: string | null): AddItem | undefined {
  return ADD_ITEMS.find((i) => i.tool === tool && (i.variant ?? null) === variant) ?? ADD_ITEMS.find((i) => i.tool === tool)
}
