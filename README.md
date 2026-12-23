# HeatSim

Draw a house in 3D, add radiators and a heat source, and simulate how it heats and cools down.

```bash
npm install
npm run dev
```

## Using it

The first screen asks which house it is: a terraced, semi-detached or detached house or an apartment, its building year and its size. It then fills in the walls, insulation, windows, radiators and boiler that were usual at that time. You can also draw from scratch or look at the sample house. *New house* under **My houses** brings this screen back.

HeatSim comes with one real house, *Taveernelaan 7*: a large house from 2004 with a basement and a combined roof, drawn from its floor plans without heating or other devices. It is under **My houses**; once you delete it, it stays away.

| Key | What it does |
| --- | --- |
| `V` | Select and move. `⇧`+click selects several things |
| `W` | Draw walls from corner to corner; click the first point to close, `Esc` or right-click to stop |
| `R` | Draw a rectangular room |
| `N` / `D` | Cut a window / door into the wall you hover (red = no space) |
| `E` | Add anything else: devices, roof parts, stairs, extensions, trees. Type to search, `Enter` to pick |
| `A` / `H` / `F` / `S` | Shortcuts for a radiator, heat pump, roof section and solar panels |
| `0`–`9` | While drawing, type an exact size and press `Enter`: `4.2` for a wall, `4x3` for a room |
| Mouse | Left-drag empty space: orbit (3D) or pan (plan) · middle-drag: pan · scroll: zoom |
| Other | `B` Build / Results · `P` 3D / plan · `PageUp`/`PageDown` switch floor · `Space` play/pause in Results · `⌘Z` / `⇧⌘Z` undo/redo · `⌘A` select the floor · `⌘D` duplicate · `⌫` delete |

`⌘O` opens *My houses* and `⌘S` saves right away.

Hold `⇧` while drawing to bypass snapping. The snap button in the toolbar cycles the grid size.

## My houses

**My houses** in the top bar shows every saved house with a small plan, its size and when it was last edited. Click a plan to open that house, or a name to change it. The buttons on a card make a copy, save the house to a file (`.heatsim.json`) or delete it; a deleted house can be put back until you close the list. *Open a file* adds houses from files next to the ones you have.

There is no save button to remember: every edit is saved to the house that is open, and the top bar says *Saved*. Each house has its own variants. Undo goes back to the moment you opened the house.

Houses are kept in this browser, on this device. Browsers allow about 5 MB, enough for hundreds of drawn houses, but a plan image or a year of real weather or prices takes a few hundred kB. When a house no longer fits, the top bar says *Not saved*, and you can't leave that house until you have made room or saved it to a file.

## Build and Results

The switch in the top bar (or `B`) changes between two views of the same house.

- **Build** has the drawing tools on the left and the settings on the right. Only the heat loss and the yearly energy bill stay in view, at the bottom left; click them to see the rest. Rooms show the temperature they are set to.
- **Results** puts the key figures and charts beside the house. Rooms are coloured by temperature, and play or the timeline moves through the 48 hours. The house can't be edited here, so nothing moves by accident.

## Designing the house

Rooms are detected automatically from closed walls. Click a room (or its label) to name it, say what it is used as, or give it its own temperature. The use sets a sensible temperature and internal heat: a bathroom is 22 °C, a bedroom 18 °C, and a garage or storage room is unheated. A room can also have its own warm hours and its own ventilation, such as a wall unit with heat recovery.

**Trace a plan.** In the Building tab, *Trace a plan* puts a photo or scan of a floor plan under the grid. Click both ends of something you know the length of, type that length, and draw the walls over it. *Sizes* in plan view shows the length of every wall.

**Several things at once.** Shift+click, or `⌘A` for a whole floor, selects walls, radiators and devices together. Drag them, turn or mirror them, duplicate or delete them. The icon in a room's header selects the room with its walls and contents. *Whole house* in the Building tab turns or mirrors everything.

**Extensions, stairs and open plans.** The Add menu has a garage and a conservatory (draw them against the house; walls that are already there are reused), a basement (see below), stairs and open floors through which warm air rises, and an open division that splits one open space into two rooms without a wall.

**Basement.** *Basement* in the Add menu, or *Add basement* in the Building tab, puts a cellar under the outer walls. It starts as unheated storage; select the room and change its use to live in it. The Building tab then has a *Basement* section:

- *Depth below ground*: less than the floor height leaves the top of the basement above the garden. That part faces outside air.
- *Floor* and *ceiling U-value*: the slab, and the floor between the basement and the rooms above.
- *Soil* (under Advanced): clay, sand or rock.

Windows below the garden get a light well and lose part of their light. For a side that opens onto a lower garden, set that wall's *Other side* to *Outside*. In 3D the garden hides the basement; pick it in the floor picker to see it.

**Wall layers.** *Build it up from layers* in a wall's settings calculates its U-value and thickness from materials.

**Garden.** Trees and neighbouring buildings cast shade on windows and solar panels. Trees let more light through from November to April.

**Surroundings (apartments).** In the Building tab, *Surroundings* sets what is below the lowest floor (ground, a heated apartment, an unheated space or outside air) and above the top floor (the roof, a heated apartment or an unheated loft). The *House* and *Apartment* buttons set both at once. Any outer wall can be marked as a party wall to a heated neighbour or as facing an unheated space; select it and use *Other side*. Those neighbour and unheated temperatures are set in the Climate tab.

**Roof.** The roof is drawn in its own layer. Click **Roof** at the top of the floor picker, or use the roof tool (`F`), and click two corners to draw a rectangular roof section. Each section has its own shape (flat, gable, hip, mansard, shed), pitch, ridge direction, eaves and insulation (slope = heated attic, ceiling = cold loft), and sits on a chosen floor. Overlapping sections combine into L-shapes, a lower garage roof and so on. Floor area with no section above it counts as a flat roof. Select a section to drag it, resize it by its corner handles, or edit it in the inspector. The Building tab lists all sections and holds the defaults for new ones. Roofs show in 3D with *Full walls*, always while editing the roof, and see-through in plan view. Each section's eaves shade the windows directly below them. Esc leaves roof editing.

**Low walls, flat tops and sloped ends.** Under *Low walls, flat top, sloped ends*, a roof section can start below the ceiling. The walls under it then stop at the roof, so rooms get low side walls and sloped ceilings, and count with the volume and surfaces they really have. With insulation at the *slope* a room goes up to the ridge; with *ceiling* it has a flat ceiling at the floor's own height. A lowered roof can also reach past its floor: draw attic rooms on the top floor and lower the roof around them. Gable and hip roofs can have a flat strip instead of a ridge, and either end of a gable can lean back from the ridge (a half-hip).

**Roof that fits.** *Fit a roof to the outline* builds sections over the outer walls of the top floor, also for L- and T-shaped houses. It works with right angles only.

**Roof windows and dormers.** Pick them in the Add menu and click a slope. They light and warm the room below when the roof is insulated at the slope. A dormer also adds space.

**Solar panels (PV).** In roof editing, the solar panel tool (`S`) shows a ghost array on whichever roof face you hover, pitched or flat; click to place it. The ghost turns red if the array would hang over the edge. Drag an array to slide it over its face. Each array has rows × columns, portrait/landscape, module power (Wp) and system losses. Flat roofs add a mounting tilt and which edge the rows face. Output is simulated every step from the plane-of-array irradiance (direct by incidence angle, sky diffuse, ground reflection), using the same sun or real weather. A cell-temperature derate is applied. Solar power covers household use first (*Household use* under Energy prices), then the heat pump and fans; the rest is exported at the feed-in price. Both the 48 h and Year views show generation, the share used for heating, export and savings, plus a PV series in the charts.

## Devices

Everything below is in the Add menu (`E`).

- **Heat sources**: heat pump, ground heat pump, hybrid heat pump, gas boiler, district heating and electric boiler. A hybrid runs whichever half is cheaper at that moment, or switches at an outside temperature. Heat pumps can have a buffer tank, and can cool through floor, wall or ceiling loops.
- **Radiators**: panel, fan (for low temperatures), electric and infrared.
- **Air conditioner**: cools one room and can heat it too.
- **Wood or pellet stove**: burns during fixed hours on cold days.
- **Hot water**: a tank heated by the main heat source, its own heat pump or electricity, or a combi boiler. Set the number of people and litres per day. It can wait for solar power or cheap hours, and can have solar collectors.
- **Car charger**: kilometres per day, hours at home, and when to charge.

**Home battery.** In the Energy tab, *Home battery* sets capacity, maximum charge/discharge power, round-trip efficiency and a reserve. Each step, solar power first covers household use, then the heat pump and fans. Surplus charges the battery and only the rest is exported. When demand exceeds solar output the battery discharges down to its reserve. The 48 h view shows the energy delivered by the battery and a battery line in the power chart. The Year view shows energy delivered, equivalent full cycles, and what the battery adds per year compared with the same year without it.

**Gable walls.** The gable triangles (and a shed roof's tall wall) can be selected in roof editing like other walls. Set what's on the other side (outside, neighbour, unheated) and their U-value, which by default matches the outer walls below. Each gable counts toward heat loss for the rooms at its end of the roof, when the roof is insulated at the slope.

**Floor, wall and ceiling heating.** Select a room and switch on *Pipes in this room*, then choose the surface. Choose a screed (wet) or dry panel system, pipe spacing, floor covering and coverage. A room can have underfloor heating alone or together with radiators. Heated floors show the pipe serpentine itself: cool grey when idle, glowing warm with flowing water when the loop runs. The heat source's highest loop temperature is the mixing valve that caps loop water temperature.

**Summer.** *Summer* in the Building tab says whether windows are opened when it is warm inside and cooler outside (on by default), whether every window has an automatic outside screen, and from which temperature. Single windows can have their own screen.

## Results and decisions

**Checks.** With nothing selected, the Inspector lists what needs attention. Most checks have a button that solves them, such as *Enlarge radiators*.

**Compare and improve** in the top bar answers whether something is worth it:

- *What helps most* runs a full year for each possible upgrade and shows what it saves, its CO₂, and how long it takes to pay itself back. The prices are rough guesses; fill in your own quote and subsidy. *Apply* makes the change and keeps the old house as a variant.
- *My variants* puts up to six saved versions of the house side by side, in the same weather and at the same prices.
- *Match my bill* works out how leaky the house must be to use the gas and electricity on your yearly statement.

**Report** in the top bar makes a page to print or save as PDF, with plans, rooms, systems and the yearly result.

**Energy prices.** The Energy tab has three kinds of tariff: fixed, day/night, and *Market NL*. For the last one, choose a year and *Load prices*: hourly Dutch day-ahead electricity prices and daily gas prices come from EnergyZero. A CSV file with a year of prices can be imported instead. Energy tax, supplier fees and VAT are added on top and can be changed. The energy bill leaves out standing charges and the yearly tax credit.

**Year view.** In Results, switch from *48 h* to *Year* to simulate 1 January – 31 December. It runs in a background worker and re-runs automatically after edits. Pick a climate (Netherlands, UK, France, Germany, Sweden) there or under *Climate for the year* in the Climate tab, with an optional temperature offset. Results: heat demand per m², peak load, energy bill, gas and electricity bought, CO₂, seasonal COP, solar gains, and hours that are too warm or too cold. Charts show energy and bill per month, daily temperatures and the heating load-duration curve. *Use typical …* copies a month's typical conditions into the 48 h run.

**Real weather.** In the Climate tab, under *Climate for the year*, choose *Real weather*. Then either search a place and year, which downloads that year's hourly data from Open-Meteo (free, no account), or import an EnergyPlus `.epw` file (e.g. from climate.onebuilding.org). The Year view then runs on that weather. Tick *Use for the 48 h run* to drive the short run from a chosen date; *Coldest* jumps to the coldest stretch of the year. Loaded weather is saved with the project, including in exports.

**Gas in m³.** Gas is priced per m³, as on the bill, under *Energy prices* in the Energy tab. A calorific value (default 9.77 kWh/m³, Dutch Groningen-quality gas) converts between m³ and the kWh the simulation works in. Gas CO₂ is given per m³. Wherever gas use is shown it appears in m³: summary figures, the year view, chart tooltips, and the boiler's live gas use in m³/h.

**Copy settings.** In a window, door or radiator panel, the copy icon (or ⌘C) copies its settings, not its position. For windows and doors: size, sill, U-value, g-value, overhang and shading. For radiators: size and rated output. Paste them onto the selected one (⌘V), or onto all in the same room (radiators), on the same floor, or everywhere. Each paste is a single undo step.

**Clicking vs dragging.** A press on an object becomes a drag only after the pointer moves about 5 px. Drags move objects by the pointer's movement rather than snapping to where the ray hits the floor. Windows, doors and radiators stay on their current wall unless dragged clearly onto another one.

**Roof visibility.** With *Full walls* and the top floor selected, the roof icon next to that floor in the floor picker hides or shows the roof.

**Shading & schedule.** Windows can have an overhang (canopy, balcony), an automatic outside screen and a fixed share of shade. The site has a horizon obstruction angle for surrounding buildings. The thermostat can follow a daily schedule: paint the comfort hours in the Climate tab, and outside them the setpoint drops by the setback.

**Floors.** The floor picker in the viewport switches the floor you are editing. In 3D, the active floor and every floor below it are shown, so selecting the top floor shows the whole house. Plan view shows only the active floor, with a faint outline of the floor below to trace over. "Add floor" stacks a new floor on top and copies the walls and windows of the current top floor. Floor names, heights and deletion are in the Building tab.

## How the simulation works

- **Rooms** (`src/sim/zones.ts`): each floor's walls are rasterised onto a 10 cm grid that all floors share. Everything reachable from the border is outside; each other enclosed region is a room. Both faces of each wall are sampled to find which zones it separates, which gives exterior wall areas and room-to-room contact areas. Windows and doors replace their share of the wall they sit in: on exterior walls with their own U-value, on interior walls by changing the room-to-room coupling. Stacking the grids gives the ceiling/floor contact between rooms on adjacent floors. It also gives roof area (no room above), ground-floor area, and overhanging floor area (no room below).
- **Thermal network** (`src/sim/simulate.ts`): one lumped node per room (heat capacity from the thermal mass class). Each room is linked to the outside air (walls, windows, doors, roof, overhangs, ventilation), the ground (ground floor) and neighbouring rooms (interior walls and doors, floors between storeys). Integrated with explicit Euler steps; results are sampled every 10 minutes. The room breakdown includes heat flowing to neighbouring rooms kept cooler.
- **Basements** (`src/sim/ground.ts`): soil insulates, so a basement loses less heat than its U-values suggest. Walls and floor in the ground get an effective U-value after EN ISO 13370, from their own insulation, the depth, the size and edge length of the floor, and the kind of soil. Each surface also has a node of half a metre of soil that stores heat, so a basement reacts over days. Behind it lies a soil temperature: the yearly mean outside, plus the part of the summer-winter swing that reaches that depth, a month late. In a test against a detailed two-dimensional soil model the yearly losses agree within 6 %. No draughts come in through walls in the ground. Ground floors at garden level keep the simpler link to the ground temperature. Groundwater is not modelled.
- **Unheated rooms** (`settledTemps` in `simulate.ts`): the heat loss at the design temperature uses the temperature an unheated cellar or garage settles at, on heat from the rooms around it. The rooms above a cold basement need that much more heating. Indoor averages leave unheated rooms out.
- **Sun** (`src/sim/solar.ts`): the sun's position comes from latitude, month and hour of the day. Clear-sky light is reduced by cloud cover, which also turns direct light into diffuse light. Each window gets direct light by its compass facing, plus diffuse light from the sky and the ground. The heat entering the room is glass area (80 % of the opening) × g-value × that light. In 3D the light follows the sun at the playhead, and a compass shows north and the sun's direction. The Climate tab sets month, cloud cover, latitude and which way north is.
- **Shading** (`shadedIrradiance` in `solar.ts`): a horizontal overhang shades part of the window height. The shaded share follows the sun's profile angle, so overhangs block the high summer sun but let in the low winter sun. They also reduce the sky the window sees. A horizon obstruction blocks direct sun below its angle. Blinds take a fixed share off.
- **Underfloor heating** (`ufhCoefficients` in `physics.ts`): each heated floor is its own thermal node, the screed. Water heats the screed through a pipe-spacing-dependent conductance (EN 1264-style values, 4–9 W/m²K). The screed heats the room through the floor covering and the surface (10.8 W/m²K). The screed's heat capacity (130 kJ/m²K wet, 35 dry) makes it slow to react and keeps it giving off heat after the water stops. A room thermostat opens the loop. Checks flag rooms where the floor surface would need to exceed 29 °C (33 °C in warm rooms such as bathrooms).
- **Annual climate** (`src/sim/climate.ts`): monthly climate averages (temperature, day–night swing, cloud cover) are interpolated day by day. A seeded random walk adds persistent day-to-day weather (cold spells, sunny and overcast days), so the same house always gets the same year. Ground temperature lags the air by about six weeks. The year starts with a one-week spin-up so the thermal mass settles. The short run and the year share one integrator (`integrate()` in `simulate.ts`) and differ only in climate and in what their recorders collect.
- **Real weather** (`src/sim/weather.ts`): series are normalised to 8760 hours from 1 January (leap days dropped). Temperature is taken at each hour; irradiance is the mean over the following hour. Open-Meteo's preceding-hour radiation and EPW's hour-ending stamps are shifted to match. Measured direct-normal and diffuse irradiance replace the cloud-cover sky model. The sun's position uses local solar time (longitude, time zone and equation of time). Ground temperature comes from the EPW header when present, otherwise from lagged monthly air temperatures.
- **Boundaries**: every surface couples to one of four temperatures: outside air (varies over the day), ground, heated neighbours, or unheated spaces. The room breakdown groups neighbour and unheated losses as *Neighbours & unheated*.
- **Schedule**: outside comfort hours every room's setpoint drops by the setback. Comfort (hours more than 1 K below setpoint) is only judged during comfort hours. The charts show the thermostat line.
- **Air exchange** (`airConductance` in `physics.ts`): infiltration (uncontrolled leakage) plus the ventilation system: natural, mechanical exhaust, or balanced with heat recovery (MVHR). Heat recovery takes its efficiency off the ventilation loss. Mechanical systems use fan electricity (specific fan power × airflow), which counts in the cost.
- **Heating** (`src/sim/physics.ts`): radiators follow EN 442 (`Q = Q50 · (ΔT/50)^1.3`) and are throttled by a thermostatic valve per room. The flow temperature is fixed or weather-compensated. The heat pump COP is a fraction of Carnot, and its capacity drops in cold weather. The gas boiler gains condensing efficiency at low return temperatures.
- Each change runs two scenarios: **heating on** and **heating off**. Both start at the setpoint, and unheated rooms at the temperature they settle at.

- **Hot water, cooling and the car** (`integrate` in `simulate.ts`): the tank is one node with standing losses that is drained by a daily tap profile. Air conditioners and floor cooling run above the cooling temperature. Opened windows add a large air exchange while the room is warm and it is cooler outside. Flexible loads (tank, car, battery) can follow surplus solar power or the cheapest hours.
- **Prices** (`src/sim/prices.ts`): every step has its own electricity and gas price. *Cost* is heating, hot water, cooling and fans at full price; *bill* is what the meters charge for everything, minus solar power sold.
- **Shade** (`src/sim/shade.ts`): trees and buildings block the sun when it is behind them, seen from each window or panel array.

## Tests

`npm test` runs the checks on the simulation, prices, editing, saved houses and starter houses (`tests/`).

## Code map

```
src/model/      types.ts (House = everything persisted), defaults.ts (presets, sample), geometry.ts (snapping, projection, levels, openings)
src/sim/        zones.ts → simulate.ts, physics.ts, ground.ts (pure functions, no React)
src/store/      useStore.ts (zustand: house + undo history + UI state), useLibrary.ts + houseStorage.ts (saved houses), useSimulation.ts (memoised run)
src/editor/     Scene, Floors (temperature texture per floor), Objects (walls with openings, radiators, source), ToolLayer (drawing/dragging),
                display.ts (which floors are visible and how tall), overlay (DOM labels)
src/ui/         Chrome (top bar, tools), AddMenu + addItems (everything that can be added), RightPanel + *Inspectors, EnergyTab,
                BuildSummary, ResultsPanel + AnnualPanel, StartDialog, HousesDialog, DecideDialog, ReportDialog
```

### Adding a new object type

1. Add the type and an array for it to `House` in `src/model/types.ts`, with defaults in `defaults.ts`. Give it a `levelId` if it sits on a floor.
2. Account for it in `zones.ts` (geometry → areas/contacts) and `simulate.ts` (network and losses).
3. Render it in `src/editor/Objects.tsx`, add a tool in `ToolLayer.tsx` and an entry in `ui/addItems.tsx`, and add an inspector that `ui/RightPanel.tsx` routes to.
4. If saved files need changing, migrate older saves in `normalize()` (`src/store/useStore.ts`). Older saves are upgraded there: v1 had a single storey and no openings; v2 had one air-change rate and no sun settings; v3 had no surroundings, roof shapes, window shading or schedule; v6 had only fully sunken basements.

Houses are saved to `localStorage` automatically, each under its own key (`src/store/houseStorage.ts`, `useLibrary.ts`).
