# HeatSim: notes for coding agents

HeatSim is a browser-only app: draw a house in 3D, add heating, cooling, hot water, PV, a battery and a car charger, and simulate heat loss and heating over 48 h or a full year. There is no backend. State lives in the browser (localStorage), and the only network calls are optional: weather (Open-Meteo) and Dutch market prices (EnergyZero).

`README.md` is the user-facing feature guide. Read it before you change behaviour, and update it whenever you add or change a feature.

## Commands

```bash
npm install
npm run dev          # Vite dev server
npm run typecheck    # tsc -b: the main correctness gate
npm test             # vitest: physics, prices, editing, starter houses
npm run build        # typecheck + production build; run before every commit
```

- `.claude/launch.json` defines a `heatsim` preview on port 5178 (`npm run dev -- --port 5178 --strictPort`).
- Tests live in `tests/`. `npx vitest run tests/edit.test.ts -t <name>` runs one. Also verify changes by typechecking and by driving the app in a browser with the sample house: check the numbers in Results and the inspector, and read the console for errors.

## Stack

Vite 8, React 19, TypeScript 7 (strict, `tsc -b`), three.js 0.187 with @react-three/fiber 9 and @react-three/drei 10, zustand 5, lucide-react icons, Inter variable font. Plain CSS lives in `src/styles.css`; there is no CSS framework.

## Layout

```
src/
  model/    pure data: types, defaults/factories, 2D geometry, roof shapes and faces, gas units, group edits (edit), extensions (addons), starter houses
  sim/      pure physics: zone detection, thermal network, solar, shade, climate, weather, prices, sizing + fixes, upgrades, annual run (+ worker)
  store/    zustand store (house + UI state, undo/redo, opening houses), the saved houses (houseStorage, useLibrary), simulation memo, annual runner, saved variants
  editor/   react-three-fiber scene: walls/openings/radiators, roof + PV, floors, UFH pipes, tools, dragging
  ui/       DOM panels: toolbar, Add menu, HUD, right-hand tabs and inspectors, results panel, dialogs, charts, controls
```

Layering: `model` ← `sim` ← `store` ← `editor`/`ui`. Keep `model/` and `sim/` free of React and three.js, so they stay usable in the Web Worker.

## How the simulation works

1. **Zones** (`sim/zones.ts`, `detectZones`). Each level's walls are rasterised onto a shared 10 cm grid. A flood fill from the border marks outside, and the remaining connected components become rooms. Wall faces are sampled to find contacts (exterior, neighbour, unheated, room-to-room). Stacking levels gives the floor/ceiling links, ground, roof and overhang areas. Roof sections and gable ends are assigned to rooms by the cells they cover.
2. **Network** (`sim/simulate.ts`, `buildNetwork`). A lumped RC model with one air node per room, plus a screed node for each underfloor-heated room. Conductances go to outside (time-varying), ground, neighbour and unheated boundaries, and between rooms. Basement floors and walls against soil go through `soil` nodes instead (`sim/ground.ts`, EN ISO 13370). The model also includes solar gains through windows (with shading), internal gains, ventilation with heat recovery, and PV arrays.
3. **Integration** (`integrate`). Explicit Euler with `dt = min(maxDt, 0.2 · fastest τ)`. It is shared by the 48 h scenarios and the annual run, and takes a pluggable `Climate` (`sim/climate.ts`: outside temperature, ground temperature, sun) plus a `Recorder` (`sample`/`step` callbacks).
   - Radiators follow EN 442 (`Q50·(ΔT/50)^1.3`) with TRV proportional valves.
   - The flow temperature is weather-compensated.
   - The heat pump COP is a fraction of Carnot, with a capacity derate. Boiler efficiency depends on condensing.
4. **Electricity ledger** (`createPvLedger`). PV covers household use first, then the heat pump and fans. Surplus charges the battery, and the rest is exported. The annual run keeps a parallel ledger without the battery so it can report the battery's gain.
5. **Annual** (`sim/annual.ts`). It runs in `annual.worker.ts` through `store/useAnnual.ts`, debounced. A week of spin-up precedes the year, and results are sampled hourly. The climate comes from monthly normals plus seeded AR(1) weather, or from loaded real weather normalised to 8760 h.

**Bill and cost**: `EnergyUse` splits energy by purpose and carrier. `cost` is heating, hot water, cooling and fans at full price; `bill` is everything the meters charge minus PV sold.

`store/useSimulation.ts` memoises `simulate(house, detectZones(house))` on the `house` object identity. Every new house object triggers a re-run, so don't create new house objects needlessly.

**Lowered roofs**: as soon as a roof section has a `drop`, `roofLookup` (`model/roof.ts`) gives the roof height over every point of a floor. Zones then measure walls, volumes and roof surface point by point, and `editor/Objects.tsx` cuts walls off with the same lookup. A roof's surface is always the lowest of its `roofPlanes`, and of overlapping sections the highest counts. Houses without a `drop` take the simpler path with averages.

## Conventions and gotchas

### State and undo

- Every edit to the house goes through `commit(fn)`, which records undo history.
- Continuous interactions (drags) use `beginGesture` → `updateGesture` (repeated) → `endGesture`, which records one undo step.
- Never `set({ house })` directly from components.
- UI-only state (screen, tool, selection, hover, view, active level) sits beside `house` in the same store and is not undoable.

### Saved houses

- `store/houseStorage.ts` knows the localStorage keys; `store/useLibrary.ts` is the only place that adds, opens, renames, copies or deletes houses. The open house saves itself 300 ms after an edit.
- `heatsim.houses.<id>` holds a house, `heatsim.variants.of.<id>` its variants, and `heatsim.houses-index.v1` what the *My houses* dialog lists. The index is rebuilt from the documents when it is missing or behind.
- `loadHouse` replaces the contents of the open house (undoable, used by variants). To start another house use `useLibrary`'s `add` or `open`, which clear the undo history so that undo can't put one house into another's save.
- `addDefaultHouse` puts the house that comes with the app (`model/taveernelaan.ts`) among the saved ones, once per browser (`heatsim.default-house`). Changing that file doesn't change copies that were already added.
- Storage can be full. `open` and `add` return false when the open house has edits that can't be saved; show `StorageNotice` in any dialog that calls them.

### Changing the data model

`House` is versioned (currently `version: 7`) and saved to localStorage, one document per house (see *Saved houses*). When you add or rename fields:

1. Add them to `model/types.ts`.
2. Give them defaults in `model/defaults.ts`, both in the constants and in `sampleHouse()` / `emptyHouse()` where relevant.
3. Migrate old saves in `normalize()` in `store/useStore.ts`. Add a default for the missing field; bump `version` and extend the doc comment for structural changes.
4. When deleting objects, also delete their dependants. For example, `deleteLevel` removes the level's roofs and PV arrays, and deleting a roof removes its PV arrays.

### Units

- Lengths are metres and plan coordinates are `Vec2 {x, y}` on the floor plan. In three.js the plan y becomes world z, and height is world y.
- Power is W and energy is J internally. Convert to kWh only for display.
- Temperatures are °C and U-values W/m²K.
- Gas is priced per m³. Use the helpers in `model/gas.ts` (`gasM3`, `fmtM3`) wherever gas use or cost is shown.

### Editor interaction

- `screen` is `'build'` or `'results'`; switch with `setScreen`. Results shows `ResultsPanel` in place of the toolbar and `RightPanel`, and nothing in the scene can be selected or edited. Picking a tool, a selection or a settings tab goes back to Build. Scene objects show simulated temperatures and heat only in Results.
- Interactive meshes call `e.stopPropagation()` in `onClick`, so clicks don't fall through to the floor and select the room.
- Presses become drags only after `DRAG_THRESHOLD` (5 px, `editor/drag.ts`). Objects move by their offset from where the drag became active, never by snapping to the cursor.
- Openings and radiators stick to their current wall within 0.6 m.
- Mouse buttons: left orbits (3D) or pans (plan), middle pans, right is unbound (it ends wall drawing).
- Roof editing (`editRoof`) is a separate mode. The roof and PV tools enter it, and building tools are disabled while it is on.
- Labels are DOM overlays positioned by `OverlayProjector` (`editor/overlay.tsx`), not drei `<Html>`, which caused React root unmount errors.
- Walls on a boundary (party or unheated) are slightly inflated (`WALL_STYLES.inflate` in `ui/colors.ts`) so their colour wins at corners without z-fighting.

### UI and visual style

- Keep the UI compact, crisp and modern: small type, tight spacing, and the shared controls in `ui/controls.tsx` rather than ad-hoc inputs.
- Charts use the fixed series palette (`#257de0 #f47230 #00b894 #f2a600 #ee7fac #008a17 #6a4ce2 #ec4647`) in that order. Room temperatures use a diverging blue/grey/red scale.
- Presets come first; put settings most people never touch in `<Advanced>`. Show only what applies to this house.
- A new `Warning` in `simulate.ts` should carry a `fix` when one click can solve it (`applyFix` in `sim/sizing.ts`).
- Text says what to do in plain words, not in jargon. Tooltips explain the technical term.
- `RightPanel.tsx` routes to the inspectors and holds the Building and Climate tabs. Prices, household use and the battery are in `EnergyTab.tsx`.

### Adding a new placeable object

Touch these places:

1. `model/types.ts`: the type, `ObjectKind`, and a `House` field.
2. `model/defaults.ts`: a factory.
3. `store/useStore.ts`: add/update actions, `deleteSelection`, and `normalize`.
4. `editor/ToolLayer.tsx`: the placement ghost and dragging. Also add a `DragTarget` kind in `editor/drag.ts`.
5. A mesh in `editor/`.
6. An inspector (`ui/DeviceInspectors.tsx` or `ui/HouseInspectors.tsx`), routed in `ui/RightPanel.tsx`.
7. An entry in `ui/addItems.tsx` (the Add menu). `TOOLS` in `ui/Chrome.tsx` is only for the five tools used all the time.
8. If it affects physics, `buildNetwork`/`integrate`.
9. `README.md`.

## Working on this repo

- Commit to `main` with short imperative subjects (e.g. "Add a home battery for storing solar power"), and only when asked.
- Before committing, run `npm run build`, then check the sample house in the browser.
- Don't commit `dist/`, `node_modules/` or `*.tsbuildinfo` (they are gitignored).
- `RightPanel.tsx` and `simulate.ts` are large. Read the section you need with offsets rather than the whole file.
