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
| `N` / `D` | Cut a window / door into the wall you hover (red ghost = overlaps another opening) |
| `A` | Mount a radiator on the wall you hover, on the side the cursor is on |
| `H` | Place the heat source (heat pump or gas boiler) |
| `P` | Toggle 3D / plan view · `PageUp`/`PageDown` switch floor · `Space` play/pause · `⌘Z` / `⇧⌘Z` undo/redo · `⌫` delete |

Hold `⇧` while drawing to bypass snapping. The snap button in the toolbar cycles the grid size.

Rooms are detected automatically from closed walls. Click a room (or its label) to rename it or give it its own setpoint.

**Floors.** The floor picker in the viewport switches the floor you are editing. In 3D, the active floor and every floor below it are shown, so selecting the top floor shows the whole house. Plan view shows only the active floor, with a faint outline of the floor below to trace over. "Add floor" stacks a new floor on top and copies the walls and windows of the current top floor. Floor names, heights and deletion are in the Building tab.

## How the simulation works

- **Rooms** (`src/sim/zones.ts`): each floor's walls are rasterised onto a 10 cm grid that all floors share. Everything reachable from the border is outside; each other enclosed region is a room. Both faces of each wall are sampled to find which zones it separates, which gives exterior wall areas and room-to-room contact areas. Windows and doors replace their share of the wall they sit in: on exterior walls with their own U-value, on interior walls by changing the room-to-room coupling. Stacking the grids gives the ceiling/floor contact between rooms on adjacent floors. It also gives roof area (no room above), ground-floor area, and overhanging floor area (no room below).
- **Thermal network** (`src/sim/simulate.ts`): one lumped node per room (heat capacity from the thermal mass class). Each room is linked to the outside air (walls, windows, doors, roof, overhangs, ventilation), the ground (ground floor) and neighbouring rooms (interior walls and doors, floors between storeys). Integrated with explicit Euler steps; results are sampled every 10 minutes. The room breakdown includes heat flowing to neighbouring rooms kept cooler.
- **Heating** (`src/sim/physics.ts`): radiators follow EN 442 (`Q = Q50 · (ΔT/50)^1.3`) and are throttled by a thermostatic valve per room. The flow temperature is fixed or weather-compensated. The heat pump COP is a fraction of Carnot, and its capacity drops in cold weather. The gas boiler gains condensing efficiency at low return temperatures.
- Each change runs two scenarios: **heating on** and **heating off**. Both start at the setpoint.

## Code map

```
src/model/      types.ts (House = everything persisted), defaults.ts (presets, sample), geometry.ts (snapping, projection, levels, openings)
src/sim/        zones.ts → simulate.ts, physics.ts (pure functions, no React)
src/store/      useStore.ts (zustand: house + undo history + UI state), useSimulation.ts (memoised run)
src/editor/     Scene, Floors (temperature texture per floor), Objects (walls with openings, radiators, source), ToolLayer (drawing/dragging),
                display.ts (which floors are visible and how tall), overlay (DOM labels)
src/ui/         TopBar/Toolbar, RightPanel (inspectors, building, climate), ResultsDock (KPIs, charts, playback)
```

### Adding a new object type

1. Add the type and an array for it to `House` in `src/model/types.ts`, with defaults in `defaults.ts`. Give it a `levelId` if it sits on a floor.
2. Account for it in `zones.ts` (geometry → areas/contacts) and `simulate.ts` (network and losses).
3. Render it in `src/editor/Objects.tsx`, add a tool in `ToolLayer.tsx` and `TOOLS` (`ui/Chrome.tsx`), and add an inspector in `ui/RightPanel.tsx`.
4. If saved files need changing, migrate older saves in `normalize()` (`src/store/useStore.ts`). Version 1 saves (single storey, no openings) are upgraded there.

Projects are saved to `localStorage` automatically. Use the top bar to export or import them as `.heatsim.json`.
