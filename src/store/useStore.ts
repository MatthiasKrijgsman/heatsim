import { create } from 'zustand'
import type { BuildingSettings, HeatSource, House, Radiator, RoomTag, Selection, SimulationSettings, Vec2, Wall } from '../model/types'
import { emptyHouse, makeHeatSource, sampleHouse } from '../model/defaults'
import { eq, uid } from '../model/geometry'

export type Tool = 'select' | 'wall' | 'room' | 'radiator' | 'heatSource'
export type ViewMode = '3d' | 'plan'
export type Scenario = 'on' | 'off'
export type PanelTab = 'inspector' | 'building' | 'simulation'

const STORAGE_KEY = 'heatsim.house.v1'
const HISTORY_LIMIT = 100

interface State {
  house: House
  past: House[]
  future: House[]
  /** snapshot taken at the start of a drag gesture */
  gestureStart: House | null

  tool: Tool
  view: ViewMode
  selection: Selection | null
  hover: Selection | null
  panelTab: PanelTab
  gridSize: number
  snap: boolean
  /** visual only: cut walls down in 3D so floors stay visible */
  cutaway: boolean

  scenario: Scenario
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
  select: (sel: Selection | null) => void
  setHover: (sel: Selection | null) => void
  setPanelTab: (tab: PanelTab) => void
  setGridSize: (g: number) => void
  setSnap: (s: boolean) => void
  setCutaway: (c: boolean) => void
  setScenario: (s: Scenario) => void
  setTimeIndex: (i: number) => void
  setPlaying: (p: boolean) => void
  setDockOpen: (o: boolean) => void

  addWalls: (walls: Wall[]) => void
  updateWall: (id: string, patch: Partial<Wall>) => void
  updateWalls: (patch: Partial<Wall>) => void
  addRadiator: (r: Radiator) => void
  updateRadiator: (id: string, patch: Partial<Radiator>) => void
  placeHeatSource: (p: Vec2) => void
  updateHeatSource: (id: string, patch: Partial<HeatSource>) => void
  updateBuilding: (patch: Partial<BuildingSettings>) => void
  updateSimulation: (patch: Partial<SimulationSettings>) => void
  upsertRoomTag: (tag: Partial<RoomTag> & { position: Vec2 }, tagId?: string) => void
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
      const h = JSON.parse(raw) as House
      if (h && h.version === 1 && Array.isArray(h.walls)) return normalize(h)
    }
  } catch {
    /* ignore corrupt storage */
  }
  return sampleHouse()
}

/** Fill in fields that older saves may lack. */
export function normalize(h: House): House {
  const base = emptyHouse()
  return {
    ...base,
    ...h,
    building: { ...base.building, ...h.building },
    simulation: { ...base.simulation, ...h.simulation },
    heatSources: (h.heatSources ?? []).map((s) => ({ ...makeHeatSource(s.position, s.type), ...s })),
    roomTags: h.roomTags ?? [],
    radiators: h.radiators ?? [],
  }
}

/** Move a wall endpoint along with every endpoint that coincides with it. */
export function moveJoint(h: House, from: Vec2, to: Vec2): House {
  return {
    ...h,
    walls: h.walls.map((w) => {
      const a = eq(w.a, from, 1e-4) ? { ...to } : w.a
      const b = eq(w.b, from, 1e-4) ? { ...to } : w.b
      return a === w.a && b === w.b ? w : { ...w, a, b }
    }),
  }
}

export const useStore = create<State & Actions>()((set, get) => ({
  house: loadInitial(),
  past: [],
  future: [],
  gestureStart: null,

  tool: 'select',
  view: '3d',
  selection: null,
  hover: null,
  panelTab: 'simulation',
  gridSize: 0.25,
  snap: true,
  cutaway: true,

  scenario: 'on',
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
      return { house: prev, past: s.past.slice(0, -1), future: [s.house, ...s.future], selection: null }
    }),
  redo: () =>
    set((s) => {
      const next = s.future[0]
      if (!next) return s
      return { house: next, past: [...s.past, s.house], future: s.future.slice(1), selection: null }
    }),

  setTool: (tool) => set({ tool, hover: null, ...(tool !== 'select' ? { selection: null } : {}) }),
  setView: (view) => set({ view }),
  select: (selection) => set(selection ? { selection, panelTab: 'inspector' } : { selection }),
  setHover: (hover) => set({ hover }),
  setPanelTab: (panelTab) => set({ panelTab }),
  setGridSize: (gridSize) => set({ gridSize }),
  setSnap: (snap) => set({ snap }),
  setCutaway: (cutaway) => set({ cutaway }),
  setScenario: (scenario) => set({ scenario }),
  setTimeIndex: (timeIndex) => set({ timeIndex }),
  setPlaying: (playing) => set({ playing }),
  setDockOpen: (dockOpen) => set({ dockOpen }),

  addWalls: (walls) => get().commit((h) => ({ ...h, walls: [...h.walls, ...walls] })),
  updateWall: (id, patch) => get().commit((h) => ({ ...h, walls: h.walls.map((w) => (w.id === id ? { ...w, ...patch } : w)) })),
  updateWalls: (patch) => get().commit((h) => ({ ...h, walls: h.walls.map((w) => ({ ...w, ...patch })) })),
  addRadiator: (r) => get().commit((h) => ({ ...h, radiators: [...h.radiators, r] })),
  updateRadiator: (id, patch) =>
    get().commit((h) => ({ ...h, radiators: h.radiators.map((r) => (r.id === id ? { ...r, ...patch } : r)) })),
  placeHeatSource: (p) => {
    const h = get().house
    if (h.heatSources.length) {
      const id = h.heatSources[0].id
      get().updateHeatSource(id, { position: p })
      set({ selection: { kind: 'heatSource', id } })
    } else {
      const src = makeHeatSource(p)
      get().commit((h) => ({ ...h, heatSources: [src] }))
      set({ selection: { kind: 'heatSource', id: src.id }, panelTab: 'inspector' })
    }
  },
  updateHeatSource: (id, patch) =>
    get().commit((h) => ({ ...h, heatSources: h.heatSources.map((s) => (s.id === id ? { ...s, ...patch } : s)) })),
  updateBuilding: (patch) => get().commit((h) => ({ ...h, building: { ...h.building, ...patch } })),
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
          return { ...h, walls: h.walls.filter((w) => w.id !== sel.id) }
        case 'radiator':
          return { ...h, radiators: h.radiators.filter((r) => r.id !== sel.id) }
        case 'heatSource':
          return { ...h, heatSources: h.heatSources.filter((s) => s.id !== sel.id) }
        default:
          return h
      }
    })
    if (sel.kind !== 'room') set({ selection: null })
  },
  rename: (name) => get().commit((h) => ({ ...h, name })),
  loadHouse: (house) =>
    set((s) => ({ house: normalize(house), past: [...s.past, s.house].slice(-HISTORY_LIMIT), future: [], selection: null, timeIndex: 0 })),
  newHouse: () => {
    get().loadHouse(emptyHouse())
    set({ tool: 'wall' })
  },
  loadSample: () => get().loadHouse(sampleHouse()),
}))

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
