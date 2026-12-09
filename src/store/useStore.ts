import { create } from 'zustand'
import type {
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
import { DEFAULT_LEVEL_HEIGHT, OPENING_BASE, emptyHouse, makeHeatSource, makeLevel, sampleHouse } from '../model/defaults'
import { clampOpeningOffset, eq, uid } from '../model/geometry'
import { sectionOverLevel } from '../model/roof'

export type Tool = 'select' | 'wall' | 'room' | 'window' | 'door' | 'radiator' | 'heatSource' | 'roof' | 'pv'
export type ViewMode = '3d' | 'plan'
export type Scenario = 'on' | 'off'
export type PanelTab = 'inspector' | 'building' | 'simulation'

const STORAGE_KEY = 'heatsim.house.v1'
/** Version written by normalize(); saves and exports up to this version can be opened. */
export const HOUSE_VERSION = 5
const HISTORY_LIMIT = 100

interface State {
  house: House
  past: House[]
  future: House[]
  /** snapshot taken at the start of a drag gesture */
  gestureStart: House | null

  tool: Tool
  view: ViewMode
  activeLevelId: string
  selection: Selection | null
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
  /** results dock: the short design-day run or the full year */
  resultsPeriod: 'scenario' | 'annual'
  timeIndex: number
  playing: boolean
  dockOpen: boolean
}

interface Actions {
  commit: (fn: (h: House) => House) => void
  beginGesture: () => void
  updateGesture: (fn: (h: House) => House) => void
  endGesture: () => void
  undo: () => void
  redo: () => void

  setTool: (tool: Tool) => void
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
  setDockOpen: (o: boolean) => void

  addLevel: (copyWalls: boolean) => void
  updateLevel: (id: string, patch: Partial<Level>) => void
  deleteLevel: (id: string) => void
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
  placeHeatSource: (levelId: string, p: Vec2) => void
  updateHeatSource: (id: string, patch: Partial<HeatSource>) => void
  updateBuilding: (patch: Partial<BuildingSettings>) => void
  updateBattery: (patch: Partial<BatterySettings>) => void
  updateSimulation: (patch: Partial<SimulationSettings>) => void
  upsertRoomTag: (tag: Partial<RoomTag> & { position: Vec2; levelId: string }, tagId?: string) => void
  deleteSelection: () => void
  rename: (name: string) => void
  loadHouse: (h: House) => void
  newHouse: () => void
  loadSample: () => void
}

function loadInitial(): House {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (raw) {
      const h = JSON.parse(raw)
      if (h && Array.isArray(h.walls)) return normalize(h)
    }
  } catch {
    /* ignore corrupt storage */
  }
  return sampleHouse()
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
  const walls = (input.walls ?? []).map((w) => ({ ...w, levelId: lvl(w.levelId), exposure: w.exposure ?? 'outside' }))
  const wallIds = new Set(walls.map((w) => w.id))
  return {
    ...base,
    name: input.name ?? base.name,
    version: HOUSE_VERSION,
    levels,
    walls,
    openings: (input.openings ?? [])
      .filter((o) => wallIds.has(o.wallId))
      .map((o) => ({ ...OPENING_BASE, ...o, gValue: o.gValue ?? (o.kind === 'window' ? 0.6 : 0) })),
    radiators: (input.radiators ?? []).map((r) => ({ ...r, levelId: lvl(r.levelId) })),
    heatSources: (input.heatSources ?? []).map((s) => ({ ...makeHeatSource(lvl(s.levelId), s.position, s.type), ...s, levelId: lvl(s.levelId) })),
    roomTags: (input.roomTags ?? []).map((t) => ({ ...t, levelId: lvl(t.levelId) })),
    battery: { ...base.battery, ...input.battery },
    pvArrays: (input.pvArrays ?? []).filter((p) => (input.roofs ?? []).some((r) => r.id === p.roofId)),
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
    },
    simulation: {
      ...base.simulation,
      ...input.simulation,
      ...migrateGas(input.simulation as (Partial<SimulationSettings> & { gasPrice?: number; gasCo2?: number }) | undefined),
      schedule: { ...base.simulation.schedule, ...input.simulation?.schedule },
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

const initialHouse = loadInitial()

export const useStore = create<State & Actions>()((set, get) => ({
  house: initialHouse,
  past: [],
  future: [],
  gestureStart: null,

  tool: 'select',
  view: '3d',
  activeLevelId: initialHouse.levels[initialHouse.levels.length - 1].id,
  selection: null,
  hover: null,
  panelTab: 'simulation',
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
  dockOpen: true,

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
      return { house: prev, past: s.past.slice(0, -1), future: [s.house, ...s.future], selection: null, ...keepLevel(prev, s.activeLevelId) }
    }),
  redo: () =>
    set((s) => {
      const next = s.future[0]
      if (!next) return s
      return { house: next, past: [...s.past, s.house], future: s.future.slice(1), selection: null, ...keepLevel(next, s.activeLevelId) }
    }),

  setTool: (tool) =>
    set((s) => ({
      tool,
      hover: null,
      ...(tool !== 'select' ? { selection: null } : {}),
      // Roof and PV tools work in roof mode; building tools leave it.
      editRoof: tool === 'roof' || tool === 'pv' ? true : tool === 'select' ? s.editRoof : false,
      ...((tool === 'roof' || tool === 'pv') && !s.editRoof ? { activeLevelId: s.house.levels[s.house.levels.length - 1].id } : {}),
    })),
  setView: (view) => set({ view }),
  setActiveLevel: (activeLevelId) => set((s) => (s.activeLevelId === activeLevelId ? s : { activeLevelId, selection: null, hover: null })),
  select: (selection) => set(selection ? { selection, panelTab: 'inspector' } : { selection }),
  setHover: (hover) => set({ hover }),
  setPanelTab: (panelTab) => set({ panelTab }),
  setGridSize: (gridSize) => set({ gridSize }),
  setSnap: (snap) => set({ snap }),
  setCutaway: (cutaway) => set({ cutaway }),
  setShowRoof: (showRoof) => set({ showRoof }),
  setEditRoof: (editRoof) =>
    set((s) => ({
      editRoof,
      selection: null,
      hover: null,
      tool: editRoof ? (s.house.roofs.length ? 'select' : 'roof') : s.tool === 'roof' ? 'select' : s.tool,
      ...(editRoof ? { activeLevelId: s.house.levels[s.house.levels.length - 1].id } : {}),
    })),
  setScenario: (scenario) => set({ scenario }),
  setResultsPeriod: (resultsPeriod) => set({ resultsPeriod }),
  setTimeIndex: (timeIndex) => set({ timeIndex }),
  setPlaying: (playing) => set({ playing }),
  setDockOpen: (dockOpen) => set({ dockOpen }),

  addLevel: (copyWalls) => {
    const h = get().house
    const top = h.levels[h.levels.length - 1]
    const level = makeLevel(h.levels.length === 1 ? 'First floor' : `Floor ${h.levels.length}`, top.height)
    get().commit((h) => {
      if (!copyWalls) return { ...h, levels: [...h.levels, level] }
      const idMap = new Map<string, string>()
      const walls = h.walls
        .filter((w) => w.levelId === top.id)
        .map((w) => {
          const id = uid('w')
          idMap.set(w.id, id)
          return { ...w, id, levelId: level.id }
        })
      // Windows come along; doors usually don't line up between storeys.
      const openings = h.openings
        .filter((o) => idMap.has(o.wallId) && o.kind === 'window')
        .map((o) => ({ ...o, id: uid('o'), wallId: idMap.get(o.wallId)! }))
      return { ...h, levels: [...h.levels, level], walls: [...h.walls, ...walls], openings: [...h.openings, ...openings] }
    })
    set({ activeLevelId: level.id, selection: null })
  },
  updateLevel: (id, patch) => get().commit((h) => ({ ...h, levels: h.levels.map((l) => (l.id === id ? { ...l, ...patch } : l)) })),
  deleteLevel: (id) => {
    const h0 = get().house
    if (h0.levels.length <= 1) return
    get().commit((h) => {
      const next = withoutWalls(h, (w) => w.levelId === id)
      return {
        ...next,
        levels: h.levels.filter((l) => l.id !== id),
        radiators: h.radiators.filter((r) => r.levelId !== id),
        roofs: h.roofs.filter((r) => r.levelId !== id),
        pvArrays: h.pvArrays.filter((p) => h.roofs.some((r) => r.id === p.roofId && r.levelId !== id)),
        heatSources: h.heatSources.filter((s) => s.levelId !== id),
        roomTags: h.roomTags.filter((t) => t.levelId !== id),
      }
    })
    const levels = get().house.levels
    if (!levels.some((l) => l.id === get().activeLevelId)) set({ activeLevelId: levels[levels.length - 1].id, selection: null })
  },
  addWalls: (walls) => get().commit((h) => ({ ...h, walls: [...h.walls, ...walls] })),
  updateWall: (id, patch) => get().commit((h) => ({ ...h, walls: h.walls.map((w) => (w.id === id ? { ...w, ...patch } : w)) })),
  updateWalls: (levelId, patch) =>
    get().commit((h) => ({ ...h, walls: h.walls.map((w) => (w.levelId === levelId ? { ...w, ...patch } : w)) })),
  addOpening: (o) => get().commit((h) => ({ ...h, openings: [...h.openings, o] })),
  updateOpening: (id, patch) =>
    get().commit((h) => ({ ...h, openings: h.openings.map((o) => (o.id === id ? { ...o, ...patch } : o)) })),
  copyOpening: (id) => {
    const o = get().house.openings.find((x) => x.id === id)
    if (!o) return
    const { kind, width, height, sill, uValue, gValue, overhang, overhangGap, shading } = o
    set({ copiedOpening: { kind, width, height, sill, uValue, gValue, overhang, overhangGap, shading } })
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
    set({ copiedRadiator: { width: r.width, height: r.height, ratedOutput: r.ratedOutput } })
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
  placeHeatSource: (levelId, p) => {
    const h = get().house
    if (h.heatSources.length) {
      const id = h.heatSources[0].id
      get().updateHeatSource(id, { position: p, levelId })
      set({ selection: { kind: 'heatSource', id }, panelTab: 'inspector' })
    } else {
      const src = makeHeatSource(levelId, p)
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
    const sel = get().selection
    if (!sel) return
    get().commit((h) => {
      switch (sel.kind) {
        case 'wall':
          return withoutWalls(h, (w) => w.id === sel.id)
        case 'opening':
          return { ...h, openings: h.openings.filter((o) => o.id !== sel.id) }
        case 'radiator':
          return { ...h, radiators: h.radiators.filter((r) => r.id !== sel.id) }
        case 'heatSource':
          return { ...h, heatSources: h.heatSources.filter((s) => s.id !== sel.id) }
        case 'roof':
          return { ...h, roofs: h.roofs.filter((r) => r.id !== sel.id), pvArrays: h.pvArrays.filter((p) => p.roofId !== sel.id) }
        case 'pv':
          return { ...h, pvArrays: h.pvArrays.filter((p) => p.id !== sel.id) }
        default:
          return h
      }
    })
    if (sel.kind !== 'room') set({ selection: null })
  },
  rename: (name) => get().commit((h) => ({ ...h, name })),
  loadHouse: (house) => {
    const h = normalize(house)
    set((s) => ({
      house: h,
      past: [...s.past, s.house].slice(-HISTORY_LIMIT),
      future: [],
      selection: null,
      timeIndex: 0,
      activeLevelId: h.levels[h.levels.length - 1].id,
    }))
  },
  newHouse: () => {
    get().loadHouse(emptyHouse())
    set({ tool: 'wall' })
  },
  loadSample: () => get().loadHouse(sampleHouse()),
}))

/** The settings of a window or door that copy/paste carries over (not its wall or position). */
export type CopiedOpening = Pick<Opening, 'kind' | 'width' | 'height' | 'sill' | 'uValue' | 'gValue' | 'overhang' | 'overhangGap' | 'shading'>

/** The settings of a radiator that copy/paste carries over (not where it hangs). */
export type CopiedRadiator = Pick<Radiator, 'width' | 'height' | 'ratedOutput'>

function keepLevel(h: House, active: string): { activeLevelId?: string } {
  return h.levels.some((l) => l.id === active) ? {} : { activeLevelId: h.levels[h.levels.length - 1].id }
}

/** The level being edited (always valid). */
export function useActiveLevel(): Level {
  return useStore((s) => s.house.levels.find((l) => l.id === s.activeLevelId) ?? s.house.levels[0])
}

// Persist the house (debounced).
let saveTimer: ReturnType<typeof setTimeout> | undefined
useStore.subscribe((s, prev) => {
  if (s.house === prev.house) return
  clearTimeout(saveTimer)
  saveTimer = setTimeout(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(s.house))
    } catch {
      /* storage full or unavailable */
    }
  }, 300)
})
