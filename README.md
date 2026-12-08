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
| `F` | Draw a roof section (enters roof editing) |
| `S` | Place solar panels on a roof face |
| Mouse | Left-drag empty space: orbit (3D) or pan (plan) · middle-drag: pan · scroll: zoom |
| `P` | Toggle 3D / plan view · `PageUp`/`PageDown` switch floor · `Space` play/pause · `⌘Z` / `⇧⌘Z` undo/redo · `⌫` delete |

Hold `⇧` while drawing to bypass snapping. The snap button in the toolbar cycles the grid size.

Rooms are detected automatically from closed walls. Click a room (or its label) to rename it or give it its own setpoint.

**Surroundings (apartments).** In the Building tab, *Surroundings* sets what is below the lowest floor (ground, a heated apartment, an unheated space or outside air) and above the top floor (the roof, a heated apartment or an unheated loft). The *House* and *Apartment* buttons set both at once. Any outer wall can be marked as a party wall to a heated neighbour or as facing an unheated space; select it and use *Other side*. Those neighbour and unheated temperatures are set in the Climate tab.

**Roof.** The roof is drawn in its own layer. Click **Roof** at the top of the floor picker, or use the roof tool (`F`), and click two corners to draw a rectangular roof section. Each section has its own shape (flat, gable, hip, shed), pitch, ridge direction, eaves and insulation (slope = heated attic, ceiling = cold loft), and sits on a chosen floor. Overlapping sections combine into L-shapes, a lower garage roof and so on. Floor area with no section above it counts as a flat roof. Select a section to drag it, resize it by its corner handles, or edit it in the inspector. The Building tab lists all sections and holds the defaults for new ones. Roofs show in 3D with *Full walls*, always while editing the roof, and see-through in plan view. Each section's eaves shade the windows directly below them. Esc leaves roof editing.

**Solar panels (PV).** In roof editing, the solar panel tool (`S`) shows a ghost array on whichever roof face you hover, pitched or flat; click to place it. The ghost turns red if the array would hang over the edge. Drag an array to slide it over its face. Each array has rows × columns, portrait/landscape, module power (Wp) and system losses. Flat roofs add a mounting tilt and which edge the rows face. Output is simulated every step from the plane-of-array irradiance (direct by incidence angle, sky diffuse, ground reflection), using the same sun or real weather. A cell-temperature derate is applied. Solar power covers household use first (*Household use* under Energy prices), then the heat pump and fans; the rest is exported at the feed-in price. Both the 48 h and Year views show generation, the share used for heating, export and savings, plus a PV series in the charts.

**Home battery.** In the Building tab, *Home battery* sets capacity, maximum charge/discharge power, round-trip efficiency and a reserve. Each step, solar power first covers household use, then the heat pump and fans. Surplus charges the battery and only the rest is exported. When demand exceeds solar output the battery discharges down to its reserve. The 48 h view shows the energy delivered by the battery and a battery line in the power chart. The Year view shows energy delivered, equivalent full cycles, and what the battery adds per year compared with the same year without it.

**Gable walls.** The gable triangles (and a shed roof's tall wall) can be selected in roof editing like other walls. Set what's on the other side (outside, neighbour, unheated) and their U-value, which by default matches the outer walls below. Each gable counts toward heat loss for the rooms at its end of the roof, when the roof is insulated at the slope.

**Underfloor heating.** Select a room and switch on *Underfloor heating*. Choose a screed (wet) or dry panel system, pipe spacing, floor covering and coverage. A room can have underfloor heating alone or together with radiators. Heated floors show the pipe serpentine itself: cool grey when idle, glowing warm with flowing water when the loop runs. The heat source's *Underfloor max flow* is the mixing valve that caps loop water temperature.

**Year view.** Switch the results panel from *48 h* to *Year* to simulate 1 January – 31 December. It runs in a background worker and re-runs automatically after edits. Pick a climate (Netherlands, UK, France, Germany, Sweden) in the panel or under *Climate data* in the Climate tab, with an optional temperature offset. Results: annual heat demand (kWh and kWh/m²), energy used, cost, CO₂, seasonal COP/efficiency, peak load, solar gains, and overheating and too-cold hours. Charts show monthly energy bars, daily temperatures and the heating load-duration curve. *Use typical … weather* copies a month's typical conditions into the 48 h run.

**Real weather.** In the Climate tab, under *Climate data*, choose *Real weather*. Then either search a place and year, which downloads that year's hourly data from Open-Meteo (free, no account), or import an EnergyPlus `.epw` file (e.g. from climate.onebuilding.org). The Year view then runs on that weather. Tick *Use for the 48 h run* to drive the short run from a chosen date; *Coldest* jumps to the coldest stretch of the year. Loaded weather is saved with the project, including in exports.

**Gas in m³.** Gas is priced per m³, as on the bill, under *Energy prices* in the Climate tab. A calorific value (default 9.77 kWh/m³, Dutch Groningen-quality gas) converts between m³ and the kWh the simulation works in. Gas CO₂ is given per m³. Wherever gas use is shown it appears in m³: summary figures, the year view, chart tooltips, and the boiler's live gas use in m³/h.

**Copy settings.** In a window, door or radiator panel, the copy icon (or ⌘C) copies its settings, not its position. For windows and doors: size, sill, U-value, g-value, overhang and shading. For radiators: size and rated output. Paste them onto the selected one (⌘V), or onto all in the same room (radiators), on the same floor, or everywhere. Each paste is a single undo step.

**Clicking vs dragging.** A press on an object becomes a drag only after the pointer moves about 5 px. Drags move objects by the pointer's movement rather than snapping to where the ray hits the floor. Windows, doors and radiators stay on their current wall unless dragged clearly onto another one.

**Roof visibility.** With *Full walls* and the top floor selected, the roof icon next to that floor in the floor picker hides or shows the roof.

**Shading & schedule.** Windows can have an overhang (canopy, balcony) and a blinds/screens percentage. The site has a horizon obstruction angle for surrounding buildings. The thermostat can follow a daily schedule: paint the comfort hours in the Climate tab, and outside them the setpoint drops by the setback.

**Floors.** The floor picker in the viewport switches the floor you are editing. In 3D, the active floor and every floor below it are shown, so selecting the top floor shows the whole house. Plan view shows only the active floor, with a faint outline of the floor below to trace over. "Add floor" stacks a new floor on top and copies the walls and windows of the current top floor. Floor names, heights and deletion are in the Building tab.

## How the simulation works

- **Rooms** (`src/sim/zones.ts`): each floor's walls are rasterised onto a 10 cm grid that all floors share. Everything reachable from the border is outside; each other enclosed region is a room. Both faces of each wall are sampled to find which zones it separates, which gives exterior wall areas and room-to-room contact areas. Windows and doors replace their share of the wall they sit in: on exterior walls with their own U-value, on interior walls by changing the room-to-room coupling. Stacking the grids gives the ceiling/floor contact between rooms on adjacent floors. It also gives roof area (no room above), ground-floor area, and overhanging floor area (no room below).
- **Thermal network** (`src/sim/simulate.ts`): one lumped node per room (heat capacity from the thermal mass class). Each room is linked to the outside air (walls, windows, doors, roof, overhangs, ventilation), the ground (ground floor) and neighbouring rooms (interior walls and doors, floors between storeys). Integrated with explicit Euler steps; results are sampled every 10 minutes. The room breakdown includes heat flowing to neighbouring rooms kept cooler.
- **Sun** (`src/sim/solar.ts`): the sun's position comes from latitude, month and hour of the day. Clear-sky light is reduced by cloud cover, which also turns direct light into diffuse light. Each window gets direct light by its compass facing, plus diffuse light from the sky and the ground. The heat entering the room is glass area (80 % of the opening) × g-value × that light. In 3D the light follows the sun at the playhead, and a compass shows north and the sun's direction. *Sun & site* in the Climate tab sets month, cloud cover, latitude and which way north is.
- **Shading** (`shadedIrradiance` in `solar.ts`): a horizontal overhang shades part of the window height. The shaded share follows the sun's profile angle, so overhangs block the high summer sun but let in the low winter sun. They also reduce the sky the window sees. A horizon obstruction blocks direct sun below its angle. Blinds take a fixed share off.
- **Underfloor heating** (`ufhCoefficients` in `physics.ts`): each heated floor is its own thermal node, the screed. Water heats the screed through a pipe-spacing-dependent conductance (EN 1264-style values, 4–9 W/m²K). The screed heats the room through the floor covering and the surface (10.8 W/m²K). The screed's heat capacity (130 kJ/m²K wet, 35 dry) makes it slow to react and keeps it giving off heat after the water stops. A room thermostat opens the loop. Checks flag rooms where the floor surface would need to exceed 29 °C (33 °C in warm rooms such as bathrooms).
- **Annual climate** (`src/sim/climate.ts`): monthly climate averages (temperature, day–night swing, cloud cover) are interpolated day by day. A seeded random walk adds persistent day-to-day weather (cold spells, sunny and overcast days), so the same house always gets the same year. Ground temperature lags the air by about six weeks. The year starts with a one-week spin-up so the thermal mass settles. The short run and the year share one integrator (`integrate()` in `simulate.ts`) and differ only in climate and in what their recorders collect.
- **Real weather** (`src/sim/weather.ts`): series are normalised to 8760 hours from 1 January (leap days dropped). Temperature is taken at each hour; irradiance is the mean over the following hour. Open-Meteo's preceding-hour radiation and EPW's hour-ending stamps are shifted to match. Measured direct-normal and diffuse irradiance replace the cloud-cover sky model. The sun's position uses local solar time (longitude, time zone and equation of time). Ground temperature comes from the EPW header when present, otherwise from lagged monthly air temperatures.
- **Boundaries**: every surface couples to one of four temperatures: outside air (varies over the day), ground, heated neighbours, or unheated spaces. The room breakdown groups neighbour and unheated losses as *Neighbours & unheated*.
- **Schedule**: outside comfort hours every room's setpoint drops by the setback. Comfort (hours more than 1 K below setpoint) is only judged during comfort hours. The charts show the thermostat line.
- **Air exchange** (`airConductance` in `physics.ts`): infiltration (uncontrolled leakage) plus the ventilation system: natural, mechanical exhaust, or balanced with heat recovery (MVHR). Heat recovery takes its efficiency off the ventilation loss. Mechanical systems use fan electricity (specific fan power × airflow), which counts in the cost.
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
4. If saved files need changing, migrate older saves in `normalize()` (`src/store/useStore.ts`). Older saves are upgraded there: v1 had a single storey and no openings; v2 had one air-change rate and no sun settings; v3 had no surroundings, roof shapes, window shading or schedule.

Projects are saved to `localStorage` automatically. Use the top bar to export or import them as `.heatsim.json`.
