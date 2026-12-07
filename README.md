# HeatSim

Draw a house in 3D, add radiators and a heat source, and simulate how it heats and cools down.

```bash
npm install
npm run dev
```

## Using it

| Key | Tool |
| --- | --- |
| `V` | Select & move (drag corners, selected walls, radiators, heat source) |
| `W` | Draw walls: click corner to corner; click the first point to close, `Esc`/right-click to stop |
| `R` | Draw a rectangular room |
| `A` | Mount a radiator on the wall you hover, on the side the cursor is on |
| `H` | Place the heat source (heat pump or gas boiler) |
| `P` | Toggle 3D / plan view · `Space` play/pause · `⌘Z` / `⇧⌘Z` undo/redo · `⌫` delete |

Hold `⇧` while drawing to bypass snapping. The snap button in the toolbar cycles the grid size.

Rooms are detected automatically from closed walls. Click a room (or its label) to rename it or give it its own setpoint.

## How the simulation works

- **Rooms** (`src/sim/zones.ts`): walls are rasterised onto a 10 cm grid. Everything reachable from the border is outside; each other enclosed region is a room. Both faces of each wall are sampled to find which zones it separates, which gives exterior wall areas and room-to-room contact areas.
- **Thermal network** (`src/sim/simulate.ts`): one lumped node per room (heat capacity from the thermal mass class), linked to the outside air (walls, roof, ventilation), the ground (floor) and neighbouring rooms (interior walls). Integrated with explicit Euler steps; results are sampled every 10 minutes.
- **Heating** (`src/sim/physics.ts`): radiators follow EN 442 (`Q = Q50 · (ΔT/50)^1.3`) and are throttled by a thermostatic valve per room. The flow temperature is fixed or weather-compensated. The heat pump COP is a fraction of Carnot, and its capacity drops in cold weather. The gas boiler gains condensing efficiency at low return temperatures.
- Each change runs two scenarios: **heating on** and **heating off**. Both start at the setpoint.

## Code map

```
src/model/      types.ts (House = everything persisted), defaults.ts (presets, sample), geometry.ts (snapping, projection)
src/sim/        zones.ts → simulate.ts, physics.ts (pure functions, no React)
src/store/      useStore.ts (zustand: house + undo history + UI state), useSimulation.ts (memoised run)
src/editor/     Scene, Floors (temperature texture), Objects (walls/radiators/source), ToolLayer (drawing/dragging), overlay (DOM labels)
src/ui/         TopBar/Toolbar, RightPanel (inspectors, building, climate), ResultsDock (KPIs, charts, playback)
```

### Adding a new object type (e.g. windows)

1. Add the type and an array for it to `House` in `src/model/types.ts`, with defaults in `defaults.ts`.
2. Account for it in `zones.ts`/`simulate.ts`. For a window, subtract its area from the wall contact and add its `U·A`.
3. Render it in `src/editor/Objects.tsx`, add a tool in `ToolLayer.tsx` and `TOOLS` (`ui/Chrome.tsx`), and add an inspector in `ui/RightPanel.tsx`.

Projects are saved to `localStorage` automatically. Use the top bar to export or import them as `.heatsim.json`.
