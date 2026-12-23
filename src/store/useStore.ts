import { create } from 'zustand'
import type {
  Device,
  Dormer,
  Obstacle,
  RoofWindow,
  Stairwell,
  HeatSourceType,
  BatterySettings,
  BuildingSettings,
  HeatSource,
  House,
  Level,
  Opening,
  Radiator,
  RoofSection,
  RoofEndKey,
  RoofEndWall,
  PvArray,
  RoomTag,
  Selection,
  SimulationSettings,
  Vec2,
  Wall,
} from '../model/types'
import { DEFAULT_LEVEL_HEIGHT, HEAT_SOURCES, OPENING_BASE, emptyHouse, makeHeatSource, makeLevel, sampleHouse } from '../model/defaults'
import { GROUPABLE, duplicateGroup, removeObjects } from '../model/edit'
import { detectZones } from '../sim/zones'
import type { Fix } from '../sim/simulate'
import { applyFix } from '../sim/sizing'
import { MIN_BASEMENT_DEPTH, basementDepth, clampOpeningOffset, eq, uid } from '../model/geometry'
import { fitRoof, sectionOverLevel } from '../model/roof'
import { addDefaultHouse, hasSavedHouse, readStartHouse } from './houseStorage'

export type Tool =
  | 'select' | 'wall' | 'room' | 'divider' | 'window' | 'door' | 'radiator' | 'heatSource' | 'device'
  | 'stairs' | 'addon' | 'obstacle' | 'roof' | 'pv' | 'roofWindow' | 'dormer' | 'calibrate'
/** Tools that work on roof slopes. */
export const ROOF_TOOLS: ReadonlySet<Tool> = new Set<Tool>(['roof', 'pv', 'roofWindow', 'dormer'])
export type ViewMode = '3d' | 'plan'
export type Scenario = 'on' | 'off'
export type PanelTab = 'inspector' | 'building' | 'energy' | 'simulation'
/** Full-screen helpers over the editor. */
export type Dialog = 'start' | 'houses' | 'decide' | 'report' | null

/** Version written by normalize(); saves and exports up to this version can be opened. */
export const HOUSE_VERSION = 7
const HISTORY_LIMIT = 100

interface State {
  house: House
  past: House[]
  future: House[]
  /** snapshot taken at the start of a drag gesture */
  gestureStart: House | null

  tool: Tool
  /** which kind of thing the tool places, e.g. 'fan' for a fan radiator */
  variant: string | null
  /** plan view: show wall lengths */
  dimensions: boolean
  dialog: Dialog
  view: ViewMode
  activeLevelId: string
  selection: Selection | null
  /** more than one object selected (Shift+click); empty otherwise */
  group: Selection[]
  hover: Selection | null
  panelTab: PanelTab
  gridSize: number
  snap: boolean
  /** visual only: cut walls down in 3D so floors stay visible */
  cutaway: boolean
  /** visual only: draw the roof in the full-walls 3D view */
  showRoof: boolean
  /** roof editing mode: roofs shown and selectable, walls drawn at full height */
  editRoof: boolean

  scenario: Scenario
  /** settings copied from a window or door, ready to paste onto others */
  copiedOpening: CopiedOpening | null
  /** settings copied from a radiator */
  copiedRadiator: CopiedRadiator | null
  /** results: the short design-day run or the full year */
  resultsPeriod: 'scenario' | 'annual'
  timeIndex: number
  playing: boolean
  /** the drawing tools and settings, or the house with its simulation results beside it */
  screen: 'build' | 'results'
}

/** House lists whose items can be patched with `updateItem`. */
export type ItemList = 'devices' | 'roofWindows' | 'dormers' | 'stairwells' | 'obstacles'
type ItemOf<K extends ItemList> = K extends 'devices' ? UnionPatch<Device> : House[K][number]
/** Any field of any member of a union. */
type UnionPatch<T> = { [K in T extends unknown ? keyof T : never]: T extends unknown ? (K extends keyof T ? T[K] : never) : never }

interface Actions {
  commit: (fn: (h: House) => House) => void
  beginGesture: () => void
  updateGesture: (fn: (h: House) => House) => void
  endGesture: () => void
  undo: () => void
  redo: () => void

  setTool: (tool: Tool, variant?: string | null) => void
  setDimensions: (v: boolean) => void
  setDialog: (d: Dialog) => void
  /** add to or take out of the multi-selection */
  toggleSelect: (sel: Selection) => void
  selectGroup: (sels: Selection[]) => void
  duplicateSelection: () => void
  setView: (view: ViewMode) => void
  setActiveLevel: (id: string) => void
  select: (sel: Selection | null) => void
  setHover: (sel: Selection | null) => void
  setPanelTab: (tab: PanelTab) => void
  setGridSize: (g: number) => void
  setSnap: (s: boolean) => void
  setCutaway: (c: boolean) => void
  setShowRoof: (v: boolean) => void
  /** enter/leave roof editing (entering selects the top floor) */
  setEditRoof: (v: boolean) => void
  setScenario: (s: Scenario) => void
  setResultsPeriod: (p: 'scenario' | 'annual') => void
  setTimeIndex: (i: number) => void
  setPlaying: (p: boolean) => void
  /** go to Build or Results; nothing can be edited in the scene in Results */
  setScreen: (s: 'build' | 'results') => void

  addLevel: (copyWalls: boolean) => void
  updateLevel: (id: string, patch: Partial<Level>) => void
  deleteLevel: (id: string) => void
  addBasement: () => void
  /** replace the roofs on a floor by sections that follow its outline */
  fitRoofTo: (levelId: string) => void
  runFix: (fix: Fix) => void
  addDevice: (d: Device) => void
  addRoofWindow: (w: RoofWindow) => void
  addDormer: (d: Dormer) => void
  addStairwell: (s: Stairwell) => void
  addObstacle: (o: Obstacle) => void
  /** change one device, roof window, dormer, stairwell or obstacle */
  updateItem: <K extends ItemList>(list: K, id: string, patch: Partial<ItemOf<K>>) => void
  addWalls: (walls: Wall[]) => void
  updateWall: (id: string, patch: Partial<Wall>) => void
  updateWalls: (levelId: string, patch: Partial<Wall>) => void
  addOpening: (o: Opening) => void
  updateOpening: (id: string, patch: Partial<Opening>) => void
  copyOpening: (id: string) => void
  /** apply the copied settings to these openings (same kind only), as one undo step */
  pasteOpening: (ids: string[]) => number
  copyRadiator: (id: string) => void
  /** apply the copied radiator size and output to these radiators, as one undo step */
  pasteRadiator: (ids: string[]) => number
  addRadiator: (r: Radiator) => void
  addRoof: (r: RoofSection) => void
  updateRoof: (id: string, patch: Partial<RoofSection>) => void
  updateRoofEnd: (roofId: string, key: RoofEndKey, patch: Partial<RoofEndWall>) => void
  addPv: (p: PvArray) => void
  updatePv: (id: string, patch: Partial<PvArray>) => void
  updateRadiator: (id: string, patch: Partial<Radiator>) => void
  placeHeatSource: (levelId: string, p: Vec2, type?: HeatSourceType) => void
  updateHeatSource: (id: string, patch: Partial<HeatSource>) => void
  updateBuilding: (patch: Partial<BuildingSettings>) => void
  updateBattery: (patch: Partial<BatterySettings>) => void
  updateSimulation: (patch: Partial<SimulationSettings>) => void
  upsertRoomTag: (tag: Partial<RoomTag> & { position: Vec2; levelId: string }, tagId?: string) => void
  deleteSelection: () => void
  rename: (name: string) => void
  /** replace the contents of the open house (one undo step) */
  loadHouse: (h: House) => void
  /**
   * Show another house, with no undo history. It has to be normalized. Only useLibrary calls this, which keeps
   * track of where the house is saved. `keepView` is for a newer version of the same house.
   */
  openHouse: (h: House, keepView?: boolean) => void
}

/** True when the app opens with nothing saved yet. */
let firstVisit = false

function loadInitial(): { id: string; house: House } {
  firstVisit = !hasSavedHouse()
  addDefaultHouse()
  try {
    const saved = readStartHouse()
    if (saved) return { id: saved.id, house: normalize(saved.house) }
  } catch {
    /* ignore a damaged save; it is left as it is */
  }
  firstVisit = true
  return { id: uid('h'), house: sampleHouse() }
}

type AnyHouse = Omit<Partial<House>, 'building'> & {
  version?: number
  building?: Partial<BuildingSettings> & { wallHeight?: number; airChanges?: number }
}

/**
 * Bring older saves up to the current model.
 * v1: single storey, no openings. v2: one air-change rate, no sun/site, no window g-values.
 * v3: no boundaries (party walls), roof shape, window shading or heating schedule.
 * v4: one roof shape for the whole top floor instead of drawn roof sections.
 * v6: basements were always sunk completely, with every outer wall against soil.
 * v5: no devices, roof windows, dormers, stairs, obstacles, room types or tariffs; radiators and heat sources of fewer kinds.
 */
export function normalize(input: AnyHouse): House {
  const base = emptyHouse()
  let levels = input.levels?.length ? input.levels : undefined
  let fallbackLevel = levels?.[0]?.id
  if (!levels) {
    const ground = makeLevel('Ground floor', input.building?.wallHeight ?? DEFAULT_LEVEL_HEIGHT)
    levels = [ground]
    fallbackLevel = ground.id
  }
  levels = levels.map((l) => (l.basement ? { ...l, depth: l.depth ?? l.height, floorU: l.floorU ?? input.building?.floorU ?? base.building.floorU } : l))
  // Up to v6 a basement wall marked as outside still stood in the ground; now it is a wall in the open.
  const buried = new Set((input.version ?? 1) < 7 ? levels.filter((l) => l.basement).map((l) => l.id) : [])
  const known = new Set(levels.map((l) => l.id))
  const lvl = (id?: string) => (id && known.has(id) ? id : fallbackLevel!)
  const legacy: NonNullable<AnyHouse['building']> = input.building ?? {}
  const { wallHeight: _legacy, airChanges, ...building } = legacy
  void _legacy
  if (airChanges !== undefined && building.infiltration === undefined) {
    // Old single rate covered leakage and ventilation together.
    building.infiltration = Math.min(0.3, airChanges)
    building.ventilation = { ...base.building.ventilation, type: 'natural', rate: Math.max(0, airChanges - building.infiltration) }
  }
  const walls = (input.walls ?? []).map((w) => ({ ...w, levelId: lvl(w.levelId), exposure: (w.exposure ?? 'outside') === 'outside' && buried.has(lvl(w.levelId)) ? ('ground' as const) : (w.exposure ?? 'outside') }))
  const wallIds = new Set(walls.map((w) => w.id))
  const roofIds = new Set((input.roofs ?? []).filter((r) => known.has(r.levelId)).map((r) => r.id))
  const onRoof = <T extends { roofId: string }>(items: T[] | undefined): T[] => (items ?? []).filter((p) => roofIds.has(p.roofId))
  return {
    ...base,
    name: input.name ?? base.name,
    version: HOUSE_VERSION,
    levels,
    walls,
    openings: (input.openings ?? [])
      .filter((o) => wallIds.has(o.wallId))
      .map((o) => ({ ...OPENING_BASE, ...o, gValue: o.gValue ?? (o.kind === 'window' ? 0.6 : 0) })),
    radiators: (input.radiators ?? []).map((r) => ({ ...r, kind: r.kind ?? 'panel', levelId: lvl(r.levelId) })),
    heatSources: (input.heatSources ?? []).map((s) => ({ ...makeHeatSource(lvl(s.levelId), s.position, s.type), ...s, levelId: lvl(s.levelId) })),
    roomTags: (input.roomTags ?? []).map((t) => ({ ...t, levelId: lvl(t.levelId), ...(t.ufh ? { ufh: { ...t.ufh, surface: t.ufh.surface ?? 'floor' } } : {}) })),
    battery: { ...base.battery, ...input.battery },
    pvArrays: onRoof(input.pvArrays),
    roofWindows: onRoof(input.roofWindows),
    dormers: onRoof(input.dormers),
    stairwells: (input.stairwells ?? []).filter((x) => known.has(x.levelId)),
    obstacles: input.obstacles ?? [],
    devices: (input.devices ?? []).map((d) => ({ ...d, levelId: lvl(d.levelId) })),
    upgradeCosts: input.upgradeCosts ?? {},
    roofs: input.roofs
      ? input.roofs.filter((r) => known.has(r.levelId))
      : // v4 and older had one roof over the top floor's outline.
        (() => {
          const old = { ...base.building.roof, ...building.roof }
          const top = levels[levels.length - 1]
          if (old.type === 'flat' || (building.roofBoundary ?? 'outside') !== 'outside') return []
          const s = sectionOverLevel({ walls }, top.id, old)
          return s ? [s] : []
        })(),
    building: {
      ...base.building,
      ...building,
      ventilation: { ...base.building.ventilation, ...building.ventilation },
      roof: { ...base.building.roof, ...building.roof },
      summer: { ...base.building.summer, ...building.summer },
    },
    simulation: {
      ...base.simulation,
      ...input.simulation,
      ...migrateGas(input.simulation as (Partial<SimulationSettings> & { gasPrice?: number; gasCo2?: number }) | undefined),
      schedule: { ...base.simulation.schedule, ...input.simulation?.schedule },
      tariff: { ...base.simulation.tariff, ...input.simulation?.tariff },
    },
  }
}

/** v4 and older priced gas per kWh; it is now billed per m³. */
function migrateGas(sim: (Partial<SimulationSettings> & { gasPrice?: number; gasCo2?: number }) | undefined): Partial<SimulationSettings> {
  if (!sim) return {}
  const kwhPerM3 = sim.gasKwhPerM3 ?? 9.77
  const out: Partial<SimulationSettings> = {}
  if (sim.gasPricePerM3 === undefined && sim.gasPrice !== undefined) out.gasPricePerM3 = Math.round(sim.gasPrice * kwhPerM3 * 100) / 100
  if (sim.gasCo2PerM3 === undefined && sim.gasCo2 !== undefined) out.gasCo2PerM3 = Math.round(sim.gasCo2 * kwhPerM3 * 100) / 100
  return out
}

/** Move a wall endpoint along with every endpoint on the same level that coincides with it. */
export function moveJoint(h: House, levelId: string, from: Vec2, to: Vec2): House {
  return {
    ...h,
    walls: h.walls.map((w) => {
      if (w.levelId !== levelId) return w
      const a = eq(w.a, from, 1e-4) ? { ...to } : w.a
      const b = eq(w.b, from, 1e-4) ? { ...to } : w.b
      return a === w.a && b === w.b ? w : { ...w, a, b }
    }),
  }
}

/** Remove walls together with the openings cut into them. */
function withoutWalls(h: House, drop: (w: Wall) => boolean): House {
  const removed = new Set(h.walls.filter(drop).map((w) => w.id))
  if (!removed.size) return h
  return { ...h, walls: h.walls.filter((w) => !removed.has(w.id)), openings: h.openings.filter((o) => !removed.has(o.wallId)) }
}

const initial = loadInitial()
const initialHouse = initial.house
/** Id under which the first house is saved (see useLibrary). */
export const startId = initial.id

/** The editor state that goes with showing another house. */
const freshView = (h: House) => ({
  selection: null,
  group: [],
  hover: null,
  editRoof: false,
  tool: 'select' as const,
  variant: null,
  timeIndex: 0,
  screen: 'build' as const,
  playing: false,
  activeLevelId: h.levels[h.levels.length - 1].id,
})

export const useStore = create<State & Actions>()((set, get) => ({
  house: initialHouse,
  past: [],
  future: [],
  gestureStart: null,

  tool: 'select',
  variant: null,
  dimensions: true,
  dialog: firstVisit ? 'start' : null,
  view: '3d',
  activeLevelId: initialHouse.levels[initialHouse.levels.length - 1].id,
  selection: null,
  group: [],
  hover: null,
  panelTab: 'inspector',
  gridSize: 0.25,
  snap: true,
  cutaway: true,
  showRoof: true,
  editRoof: false,

  scenario: 'on',
  copiedOpening: null,
  copiedRadiator: null,
  resultsPeriod: 'scenario',
  timeIndex: 0,
  playing: false,
  screen: 'build',

  commit: (fn) =>
    set((s) => {
      const next = fn(s.house)
      if (next === s.house) return s
      return { house: next, past: [...s.past, s.house].slice(-HISTORY_LIMIT), future: [] }
    }),
  beginGesture: () => set((s) => ({ gestureStart: s.house })),
  updateGesture: (fn) => set((s) => ({ house: fn(s.house) })),
  endGesture: () =>
    set((s) => {
      if (!s.gestureStart) return s
      if (s.gestureStart === s.house) return { gestureStart: null }
      return { gestureStart: null, past: [...s.past, s.gestureStart].slice(-HISTORY_LIMIT), future: [] }
    }),
  undo: () =>
    set((s) => {
      const prev = s.past[s.past.length - 1]
      if (!prev) return s
      return { house: prev, past: s.past.slice(0, -1), future: [s.house, ...s.future], selection: null, group: [], ...keepLevel(prev, s.activeLevelId) }
    }),
  redo: () =>
    set((s) => {
      const next = s.future[0]
      if (!next) return s
      return { house: next, past: [...s.past, s.house], future: s.future.slice(1), selection: null, group: [], ...keepLevel(next, s.activeLevelId) }
    }),

  setTool: (tool, variant = null) =>
    set((s) => ({
      tool,
      variant,
      hover: null,
      // Drawing tools only exist in Build.
      ...(tool !== 'select' ? { screen: 'build' as const, playing: false } : {}),
      ...(tool !== 'select' ? { selection: null, group: [] } : {}),
      // Tracing a plan image is done from above.
      ...(tool === 'calibrate' ? { view: 'plan' as const } : {}),
      // Roof and PV tools work in roof mode; building tools leave it.
      editRoof: ROOF_TOOLS.has(tool) ? true : tool === 'select' ? s.editRoof : false,
      ...(ROOF_TOOLS.has(tool) && !s.editRoof ? { activeLevelId: s.house.levels[s.house.levels.length - 1].id } : {}),
    })),
  setView: (view) => set({ view }),
  setActiveLevel: (activeLevelId) => set((s) => (s.activeLevelId === activeLevelId ? s : { activeLevelId, selection: null, group: [], hover: null })),
  setDimensions: (dimensions) => set({ dimensions }),
  setDialog: (dialog) => set({ dialog }),
  select: (selection) => set(selection ? { selection, group: [], panelTab: 'inspector', screen: 'build', playing: false } : { selection, group: [] }),
  toggleSelect: (sel) =>
    set((s) => {
      if (!GROUPABLE.has(sel.kind)) return { selection: sel, group: [], panelTab: 'inspector' }
      const same = (a: Selection) => a.kind === sel.kind && a.id === sel.id
      const now = s.group.length ? s.group : s.selection && GROUPABLE.has(s.selection.kind) ? [s.selection] : []
      const next = now.some(same) ? now.filter((a) => !same(a)) : [...now, sel]
      return { panelTab: 'inspector', ...(next.length > 1 ? { group: next, selection: null } : { group: [], selection: next[0] ?? null }) }
    }),
  selectGroup: (group) => set(group.length > 1 ? { group, selection: null, panelTab: 'inspector' } : { group: [], selection: group[0] ?? null, panelTab: 'inspector' }),
  duplicateSelection: () => {
    const { group, selection, house, gridSize } = get()
    const sels = group.length ? group : selection && GROUPABLE.has(selection.kind) ? [selection] : []
    if (!sels.length) return
    const step = Math.max(0.5, gridSize * 2)
    const r = duplicateGroup(house, sels, step, step)
    if (!r.sels.length) return
    get().commit(() => r.house)
    get().selectGroup(r.sels)
  },
  setHover: (hover) => set({ hover }),
  // The settings panel is part of Build.
  setPanelTab: (panelTab) => set({ panelTab, screen: 'build', playing: false }),
  setGridSize: (gridSize) => set({ gridSize }),
  setSnap: (snap) => set({ snap }),
  setCutaway: (cutaway) => set({ cutaway }),
  setShowRoof: (showRoof) => set({ showRoof }),
  setEditRoof: (editRoof) =>
    set((s) => ({
      editRoof,
      selection: null,
      hover: null,
      group: [],
      variant: null,
      tool: editRoof ? (s.house.roofs.length ? 'select' : 'roof') : ROOF_TOOLS.has(s.tool) ? 'select' : s.tool,
      ...(editRoof ? { activeLevelId: s.house.levels[s.house.levels.length - 1].id } : {}),
    })),
  setScenario: (scenario) => set({ scenario }),
  setResultsPeriod: (resultsPeriod) => set({ resultsPeriod }),
  setTimeIndex: (timeIndex) => set({ timeIndex }),
  setPlaying: (playing) => set({ playing }),
  setScreen: (screen) =>
    set(
      screen === 'results'
        ? { screen, tool: 'select', variant: null, editRoof: false, selection: null, group: [], hover: null }
        : { screen, playing: false },
    ),

  addLevel: (copyWalls) => {
    const h = get().house
    const top = h.levels[h.levels.length - 1]
    const above = h.levels.filter((l) => !l.basement).length
    const level = makeLevel(above === 0 ? 'Ground floor' : above === 1 ? 'First floor' : `Floor ${above}`, top.basement ? DEFAULT_LEVEL_HEIGHT : top.height)
    get().commit((h0) => {
      // The roof stays on top of the house.
      const h = { ...h0, roofs: h0.roofs.map((r) => (r.levelId === top.id ? { ...r, levelId: level.id } : r)) }
      if (!copyWalls) return { ...h, levels: [...h.levels, level] }
      const idMap = new Map<string, string>()
      const walls = h.walls
        .filter((w) => w.levelId === top.id)
        .map((w) => {
          const id = uid('w')
          idMap.set(w.id, id)
          // Walls in the ground continue as outer walls above it.
          return { ...w, id, levelId: level.id, ...(top.basement && w.exposure === 'ground' ? { exposure: 'outside' as const } : {}) }
        })
      // Windows come along; doors usually don't line up between storeys.
      const openings = h.openings
        .filter((o) => idMap.has(o.wallId) && o.kind === 'window')
        .map((o) => ({ ...o, id: uid('o'), wallId: idMap.get(o.wallId)! }))
      return { ...h, levels: [...h.levels, level], walls: [...h.walls, ...walls], openings: [...h.openings, ...openings] }
    })
    set({ activeLevelId: level.id, selection: null, group: [] })
  },
  addBasement: () => {
    const h = get().house
    const lowest = h.levels[0]
    if (lowest.basement) return
    // The ground floor keeps its insulation, which now lies between it and the basement.
    const level: Level = { ...makeLevel('Basement', 2.4), basement: true, depth: 2.4, floorU: h.building.floorU, ceilingU: h.building.floorU }
    const outline = mainOutline(h, lowest.id)
    get().commit((h) => ({
      ...h,
      levels: [level, ...h.levels],
      // Outer walls only: rooms above rarely line up with a cellar's.
      walls: [
        ...h.walls,
        ...h.walls
          .filter((w) => outline.walls.has(w.id))
          .map((w) => ({ ...w, id: uid('w'), levelId: level.id, exposure: 'ground' as const, layers: undefined, uValue: Math.max(w.uValue, 0.5) })),
      ],
      // A cellar is rarely heated.
      roomTags: outline.middle ? [...h.roomTags, { id: uid('t'), levelId: level.id, position: { ...outline.middle }, name: 'Basement', type: 'storage' as const }] : h.roomTags,
    }))
    set({ activeLevelId: level.id, selection: null, group: [] })
  },
  fitRoofTo: (levelId) =>
    get().commit((h) => {
      const roofs = fitRoof(h, levelId)
      if (!roofs.length) return h
      const old = h.roofs.filter((r) => r.levelId === levelId)
      // One section stays the same section, so panels and dormers on it survive.
      const keep = old.length === 1 && roofs.length === 1 ? [{ ...old[0], x0: roofs[0].x0, y0: roofs[0].y0, x1: roofs[0].x1, y1: roofs[0].y1 }] : roofs.map((r) => (old[0] ? { ...r, type: old[0].type, pitch: old[0].pitch, eaves: old[0].eaves, insulation: old[0].insulation } : r))
      const ids = new Set([...h.roofs.filter((r) => r.levelId !== levelId), ...keep].map((r) => r.id))
      return {
        ...h,
        roofs: [...h.roofs.filter((r) => r.levelId !== levelId), ...keep],
        pvArrays: h.pvArrays.filter((p) => ids.has(p.roofId)),
        roofWindows: h.roofWindows.filter((p) => ids.has(p.roofId)),
        dormers: h.dormers.filter((p) => ids.has(p.roofId)),
      }
    }),
  runFix: (fix) => {
    if (fix.kind === 'select') return get().select(fix.target)
    get().commit((h) => applyFix(h, fix))
  },
  updateLevel: (id, patch) =>
    get().commit((h) => ({
      ...h,
      levels: h.levels.map((l) => {
        if (l.id !== id) return l
        const next = { ...l, ...patch }
        // A new height keeps as much of a basement above the ground as there was.
        if (l.basement && patch.height !== undefined && patch.depth === undefined) next.depth = Math.max(MIN_BASEMENT_DEPTH, patch.height - (l.height - basementDepth(l)))
        return next
      }),
    })),
  deleteLevel: (id) => {
    const h0 = get().house
    if (h0.levels.length <= 1) return
    get().commit((h) => {
      const next = withoutWalls(h, (w) => w.levelId === id)
      const i = h.levels.findIndex((l) => l.id === id)
      const below = h.levels[i - 1]
      // Taking off the top floor lowers its roof onto the floor below, unless that has one of its own.
      const lower = i === h.levels.length - 1 && below && !h.roofs.some((r) => r.levelId === below.id)
      const roofs = lower ? h.roofs.map((r) => (r.levelId === id ? { ...r, levelId: below.id } : r)) : h.roofs.filter((r) => r.levelId !== id)
      const roofIds = new Set(roofs.map((r) => r.id))
      return {
        ...next,
        levels: h.levels.filter((l) => l.id !== id),
        roofs,
        roofWindows: h.roofWindows.filter((p) => roofIds.has(p.roofId)),
        dormers: h.dormers.filter((p) => roofIds.has(p.roofId)),
        // Stairs up from the new top floor lead nowhere.
        stairwells: h.stairwells.filter((x) => x.levelId !== id && !(i === h.levels.length - 1 && x.levelId === below?.id)),
        devices: h.devices.filter((d) => d.levelId !== id),
        radiators: h.radiators.filter((r) => r.levelId !== id),
        pvArrays: h.pvArrays.filter((p) => roofIds.has(p.roofId)),
        heatSources: h.heatSources.filter((s) => s.levelId !== id),
        roomTags: h.roomTags.filter((t) => t.levelId !== id),
      }
    })
    const levels = get().house.levels
    if (!levels.some((l) => l.id === get().activeLevelId)) set({ activeLevelId: levels[levels.length - 1].id, selection: null })
  },
  addWalls: (walls) =>
    get().commit((h) => {
      // What is drawn in a basement stands in the ground, until set otherwise.
      const basements = new Set(h.levels.filter((l) => l.basement).map((l) => l.id))
      return { ...h, walls: [...h.walls, ...walls.map((w) => (basements.has(w.levelId) && w.exposure === 'outside' && !w.open ? { ...w, exposure: 'ground' as const } : w))] }
    }),
  updateWall: (id, patch) => get().commit((h) => ({ ...h, walls: h.walls.map((w) => (w.id === id ? { ...w, ...patch } : w)) })),
  updateWalls: (levelId, patch) =>
    get().commit((h) => ({ ...h, walls: h.walls.map((w) => (w.levelId === levelId ? { ...w, ...patch } : w)) })),
  addOpening: (o) => get().commit((h) => ({ ...h, openings: [...h.openings, o] })),
  updateOpening: (id, patch) =>
    get().commit((h) => ({ ...h, openings: h.openings.map((o) => (o.id === id ? { ...o, ...patch } : o)) })),
  copyOpening: (id) => {
    const o = get().house.openings.find((x) => x.id === id)
    if (!o) return
    const { kind, width, height, sill, uValue, gValue, overhang, overhangGap, shading, autoScreen } = o
    set({ copiedOpening: { kind, width, height, sill, uValue, gValue, overhang, overhangGap, shading, autoScreen } })
  },
  pasteOpening: (ids) => {
    const c = get().copiedOpening
    if (!c) return 0
    const targets = new Set(ids)
    let count = 0
    get().commit((h) => {
      const walls = new Map(h.walls.map((w) => [w.id, w]))
      const levelHeight = new Map(h.levels.map((l) => [l.id, l.height]))
      const { kind: _kind, ...settings } = c
      void _kind
      const openings = h.openings.map((o) => {
        if (!targets.has(o.id) || o.kind !== c.kind) return o
        const wall = walls.get(o.wallId)
        if (!wall) return o
        // Keep the opening on its wall and inside its storey.
        const maxH = (levelHeight.get(wall.levelId) ?? 2.7) - settings.sill
        const next = { ...o, ...settings, height: Math.max(0.3, Math.min(settings.height, maxH)) }
        next.offset = clampOpeningOffset(wall, next.width, o.offset)
        count++
        return next
      })
      return count ? { ...h, openings } : h
    })
    return count
  },
  addRadiator: (r) => get().commit((h) => ({ ...h, radiators: [...h.radiators, r] })),
  addDevice: (d) => {
    get().commit((h) => ({ ...h, devices: [...h.devices, d] }))
    set({ selection: { kind: 'device', id: d.id }, group: [], panelTab: 'inspector', tool: 'select', variant: null })
  },
  addRoofWindow: (w) => {
    get().commit((h) => ({ ...h, roofWindows: [...h.roofWindows, w] }))
    set({ selection: { kind: 'roofWindow', id: w.id }, panelTab: 'inspector', tool: 'select' })
  },
  addDormer: (d) => {
    get().commit((h) => ({ ...h, dormers: [...h.dormers, d] }))
    set({ selection: { kind: 'dormer', id: d.id }, panelTab: 'inspector', tool: 'select' })
  },
  addStairwell: (x) => {
    get().commit((h) => ({ ...h, stairwells: [...h.stairwells, x] }))
    set({ selection: { kind: 'stairwell', id: x.id }, panelTab: 'inspector', tool: 'select', variant: null })
  },
  addObstacle: (o) => {
    get().commit((h) => ({ ...h, obstacles: [...h.obstacles, o] }))
    set({ selection: { kind: 'obstacle', id: o.id }, panelTab: 'inspector', tool: 'select', variant: null })
  },
  updateItem: (list, id, patch) =>
    get().commit((h) => ({ ...h, [list]: (h[list] as { id: string }[]).map((o) => (o.id === id ? { ...o, ...patch } : o)) })),
  addRoof: (r) => {
    get().commit((h) => ({ ...h, roofs: [...h.roofs, r] }))
    set({ selection: { kind: 'roof', id: r.id }, panelTab: 'inspector', tool: 'select' })
  },
  updateRoof: (id, patch) => get().commit((h) => ({ ...h, roofs: h.roofs.map((r) => (r.id === id ? { ...r, ...patch } : r)) })),
  updateRoofEnd: (roofId, key, patch) =>
    get().commit((h) => ({
      ...h,
      roofs: h.roofs.map((r) =>
        r.id === roofId ? { ...r, ends: { ...r.ends, [key]: { exposure: 'outside', ...r.ends?.[key], ...patch } } } : r,
      ),
    })),
  addPv: (p) => {
    get().commit((h) => ({ ...h, pvArrays: [...h.pvArrays, p] }))
    set({ selection: { kind: 'pv', id: p.id }, panelTab: 'inspector', tool: 'select' })
  },
  updatePv: (id, patch) => get().commit((h) => ({ ...h, pvArrays: h.pvArrays.map((p) => (p.id === id ? { ...p, ...patch } : p)) })),
  copyRadiator: (id) => {
    const r = get().house.radiators.find((x) => x.id === id)
    if (!r) return
    set({ copiedRadiator: { kind: r.kind, width: r.width, height: r.height, ratedOutput: r.ratedOutput } })
  },
  pasteRadiator: (ids) => {
    const c = get().copiedRadiator
    if (!c) return 0
    const targets = new Set(ids)
    let count = 0
    get().commit((h) => {
      const radiators = h.radiators.map((r) => {
        if (!targets.has(r.id)) return r
        count++
        return { ...r, ...c }
      })
      return count ? { ...h, radiators } : h
    })
    return count
  },
  updateRadiator: (id, patch) =>
    get().commit((h) => ({ ...h, radiators: h.radiators.map((r) => (r.id === id ? { ...r, ...patch } : r)) })),
  placeHeatSource: (levelId, p, type) => {
    const h = get().house
    if (h.heatSources.length) {
      const id = h.heatSources[0].id
      // There is one heat source: placing another kind replaces it.
      get().updateHeatSource(id, { position: p, levelId, ...(type && type !== h.heatSources[0].type ? { type, ...HEAT_SOURCES[type].preset } : {}) })
      set({ selection: { kind: 'heatSource', id }, panelTab: 'inspector' })
    } else {
      const src = makeHeatSource(levelId, p, type)
      get().commit((h) => ({ ...h, heatSources: [src] }))
      set({ selection: { kind: 'heatSource', id: src.id }, panelTab: 'inspector' })
    }
  },
  updateHeatSource: (id, patch) =>
    get().commit((h) => ({ ...h, heatSources: h.heatSources.map((s) => (s.id === id ? { ...s, ...patch } : s)) })),
  updateBuilding: (patch) => get().commit((h) => ({ ...h, building: { ...h.building, ...patch } })),
  updateBattery: (patch) => get().commit((h) => ({ ...h, battery: { ...h.battery, ...patch } })),
  updateSimulation: (patch) => get().commit((h) => ({ ...h, simulation: { ...h.simulation, ...patch } })),
  upsertRoomTag: (tag, tagId) =>
    get().commit((h) => {
      if (tagId && h.roomTags.some((t) => t.id === tagId)) {
        return { ...h, roomTags: h.roomTags.map((t) => (t.id === tagId ? { ...t, ...tag } : t)) }
      }
      const created: RoomTag = { id: uid('t'), name: 'Room', ...tag }
      return { ...h, roomTags: [...h.roomTags, created] }
    }),
  deleteSelection: () => {
    const { selection: sel, group } = get()
    if (group.length) {
      get().commit((h) => removeObjects(h, group))
      set({ group: [], selection: null })
      return
    }
    if (!sel || sel.kind === 'room' || sel.kind === 'roofEnd') return
    get().commit((h) => removeObjects(h, [sel]))
    set({ selection: null })
  },
  rename: (name) => get().commit((h) => ({ ...h, name })),
  loadHouse: (house) => {
    const h = normalize(house)
    set((s) => ({ house: h, past: [...s.past, s.house].slice(-HISTORY_LIMIT), future: [], ...freshView(h) }))
  },
  openHouse: (house, keepView) =>
    set((s) => ({
      house,
      past: [],
      future: [],
      gestureStart: null,
      ...(keepView ? { selection: null, group: [], hover: null, ...keepLevel(house, s.activeLevelId) } : freshView(house)),
    })),
}))

/** Is this wall on the outside of its floor? (One of its two sides is open air on that floor.) */
function mainOutline(h: House, levelId: string): { walls: Set<string>; middle: Vec2 | null } {
  const rooms = detectZones(h).rooms.filter((r) => r.levelId === levelId)
  const extra = rooms.filter((r) => r.type === 'garage' || r.type === 'conservatory')
  const main = rooms.filter((r) => !extra.includes(r))
  const outside = new Set(main.flatMap((r) => r.exterior.map((c) => c.wallId)))
  const shared = new Set(extra.flatMap((r) => r.wallIds))
  const walls = new Set(main.flatMap((r) => r.wallIds).filter((id) => outside.has(id) || shared.has(id)))
  return { walls, middle: [...main].sort((a, b) => b.area - a.area)[0]?.label ?? null }
}

/** The settings of a window or door that copy/paste carries over (not its wall or position). */
export type CopiedOpening = Pick<Opening, 'kind' | 'width' | 'height' | 'sill' | 'uValue' | 'gValue' | 'overhang' | 'overhangGap' | 'shading' | 'autoScreen'>

/** The settings of a radiator that copy/paste carries over (not where it hangs). */
export type CopiedRadiator = Pick<Radiator, 'kind' | 'width' | 'height' | 'ratedOutput'>

function keepLevel(h: House, active: string): { activeLevelId?: string } {
  return h.levels.some((l) => l.id === active) ? {} : { activeLevelId: h.levels[h.levels.length - 1].id }
}

/** The level being edited (always valid). */
export function useActiveLevel(): Level {
  return useStore((s) => s.house.levels.find((l) => l.id === s.activeLevelId) ?? s.house.levels[0])
}
