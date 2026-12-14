# Floor plan editor: pro version (passes 1–3) — design

Status: approved by Lior 2026-12-14 ("do all the passes at once"). Mockup of the whole pro version: `.maestro/canvas/1613a3b2-2077-4213-bf13-39ab289ab568/index.html` (also copied as `pro-mockup.html` next to the cameras demo). Cameras (pass 1's camera row) shipped in `2026-12-14-floor-plan-cameras.md`; this spec covers every other row of the mockup's "Today vs pro" table.

Lior's choices: the Blockout converter is an **app command**; app builds and tests run on **Colab L4**; the work is planned and then built in one session.

## Goal

The floor-plan editor (`.claude/skills/floor-plan/`) becomes the pro version in the mockup:

- **Look:** architectural plan symbols, an icon tool rail with tooltips and keys, a top bar, a status bar, a scale bar, a compass and dimension strings.
- **Walls:** walls join with clean corners. The Room tool drags out a whole room. Doors and windows snap into a wall, take its angle and cut it.
- **Selecting:** box select and Shift-add. A toolbar next to the selection offers align, space evenly, group, lock and remove. Copy-paste works between plans.
- **Layers:** a panel shows, hides and locks walls, furniture, cast, cameras, dimensions, notes and the trace image.
- **Library:** about 40 pieces in searchable categories. Each plan adds its own cast and props from its config.
- **Measure:** dimension lines stay on the plan, and rooms show their size and area.
- **Cast:** named cast appear in their own colours, with numbered marks 1 → 2 → 3 joined by a path. A 180° line warns when a camera crosses it.
- **Output:** JSON v2 for Copy for Claude, and a PNG or PDF sheet with title block, legend and scale.
- **Into Blockout:** `apply_floor_plan` and `get_floor_plan` app commands give an exact round trip between a plan and a Blockout scene.
- **3D:** a Plan / 3D / Lens switch with a grey-box preview and a view through any camera.

## Anti-goals

- No build step for the editor. No CDN. No iframe. No `alert`, `confirm` or `prompt`.
- Drawings saved by the old editor must still load. Keep every `storageKey` as it is. A v1 JSON pasted into Load JSON must still load.
- The `window.__fp` API must stay backward compatible: every check in `check-editor.mjs` keeps passing.
- Don't touch another lane's canvas or the armory page.
- Never commit; stage only.

## Source layout

`editor.html` becomes the template: HTML, CSS, the icon sprite and the slots. Its script moves into classic scripts under `.claude/skills/floor-plan/src/`. These files share one global scope. `make-editor.mjs` concatenates them in a fixed order into the one inline `<script>` at the `/*FP_JS*/` slot:

1. `core.js`: config, constants, the type table, state and small utilities.
2. `model.js`: items, walls, joins and openings, the camera model, cast and paths, the axis, groups, layers, setProp, undo, save and load, and JSON v2.
3. `symbols.js`: plan symbols per type.
4. `draw.js`: rendering of the grid, walls, items, cameras, cast, dimensions, rooms, the axis, the selection and overlays.
5. `panels.js`: the top bar, tool rail, library, cameras, layers, properties, selection toolbar and status bar.
6. `input.js`: pointer, keys and tools.
7. `sheet.js`: the sheet export.
8. `view3d.js`: the 3D and Lens views.
9. `api.js`: `window.__fp` and startup.

`make-editor.mjs` also inlines `node_modules/three/build/three.module.min.js` (r170, self-contained, MIT, license header kept) into `<script type="text/plain" id="three-src">`. `view3d.js` imports it from a blob URL the first time 3D or Lens opens.

The baked page stays one HTML file.

## Data model (in memory, `S`)

- `walls: [{id, x1, z1, x2, z2, t, locked?, group?}]`
- `items: [{id, type, label, x, z, w, d, rot, h?, locked?, group?, …}]`
  - **Openings** (door kinds, windows, arches) may carry `wall` (a wall id) and `at` (metres from the wall's start to the opening's centre).
  - **Cast** (`kind: "mark"`) carry `color` and `path: [{x, z, rot?}]`. The path holds marks 2…n; the actor's own `x, z, rot` is mark 1.
  - **Cameras** are unchanged from pass 1, plus a derived `crossesLine` that is computed, never stored.
- `dims: [{id, x1, z1, x2, z2}]`: dimension lines.
- `axis: {x1, z1, x2, z2, a?, b?, side} | null`: the 180° line. `a` and `b` are actor ids its ends follow. `side` is +1 or −1, the safe side.
- `notes` and `strokes` are unchanged.

A missing array or field loads as its empty default.

**View state** (`KEY + "-view"`) adds `layers: {walls, furniture, cast, cameras, dims, notes, trace}`. Each layer is `{show: true, lock: false}` by default. It also adds `mode: "plan" | "3d" | "lens"`, and `lensCam` (a camera id).

## Look

- **Top bar:** a document icon, the title (`CFG.title`), the subtitle (`CFG.subtitle`) and the save state ("saved" / "saving…"), then the undo and redo icons. In the centre is a segmented Plan | 3D | Lens switch. Then the snap select, **Sheet**, **Export** (a menu) and **Copy for Claude** (green).
  - The Export menu holds: JSON file, PNG of view, Load JSON…, Trace image…, Move image, Plates (when the config has plates), Start from: Starting layout / Empty room / Nothing, and "Ghost of starting layout" and "Labels" as check items.
  - `CFG.tabs` stay above the top bar.
- **Tool rail:** on the left, using the mockup's icons (24 px grid, 1.75 stroke). Each button's tooltip is "Name · key". The tools, in order:

  | Tool | Key |
  |---|---|
  | Select | V |
  | Pan | H / Space |
  | Wall | W |
  | Room | B |
  | Door | D |
  | Window | N |
  | Camera | C |
  | Actor | A |
  | Path / marks | K |
  | 180° line | X |
  | Dimension | M |
  | Pen | P |
  | Note | T |
  | Trace image | I |

  Door, Window, Camera and Actor arm a placement, as the palette does now.
- **Hint pill:** at the top centre of the stage. It shows what the current tool or selection does, for example "Camera A · drag to move · round handle aims · C adds a camera".
  - With Wall or Room active, it holds the wall-thickness input.
  - With Pen active, it holds the pen colour.
- **Status bar:** `x 1.50  z −1.50 m · snap 5 cm · zoom 100% · N cameras · N cast · N pieces`, with "● saved in this browser" on the right. Zoom % is `round(pxPerMetre / 50 × 100)`.
- **Overlays:**
  - A scale bar sits at the bottom left. Its length is 1, 2, 5, 10, 20 or 50 m, whichever is 80–160 px long, drawn as alternating light and dark segments labelled 0 … N m.
  - A compass sits at the top right: a "N" arrow pointing up.
- **Colours:** floor `#1a1f26`, walls `#cfc6b4`, ink `#0b0d10`, accent `#f0b44c`, as in the mockup.
- **Plan symbols:** every type is drawn as an architectural symbol at its real `w × d`, facing north at rot 0. The mockup's `p-*` symbols are the reference drawings. A type without a symbol, such as a config type, falls back to today's filled box.
  - Chairs carry an amber facing arrow.
  - Actors carry a nose.
  - A pier is drawn hatched, meaning solid.
  - Stairs carry an "UP" arrow.
  - A brazier or light shows its reach as a dashed circle (`reach`, default 2 m).
- **Selection toolbar:** floats above the selection's screen box.
  - With one entity selected: rotate 90°, duplicate, hide (cameras only), lock or unlock, and remove.
  - With two or more: align left / centre / right / top / middle / bottom, space evenly across / down (needs three), and group or ungroup.

## Walls

- **Joins:** wall ends within 1 mm of each other share a node. Walls are drawn as runs:
  - A run is a sequence of walls of equal `t` joined end to end through nodes that have exactly two walls.
  - Each run is one SVG path with `stroke-linejoin: miter` (miter limit 10). A closed loop ends with `Z`.
  - Free ends keep today's square cap.
  - A node with three or more walls gets a filled square of side `t` at the node, so T-joints close.
- **Openings cut walls:** the wall layer is drawn through an SVG mask. Every door, double door, sliding door, window and arch item cuts a black rectangle of `w × (max(d, t) + 0.02)` at its pose, so the wall shows a clean gap. The opening's own symbol is drawn on top.
- **Snapping into walls:** an opening is placed or dragged within `max(0.4, t)` of a wall's centre line, with its projection inside the wall. It then snaps onto the line:
  - `x, z` = the projection;
  - `rot` = the wall's angle, keeping the 180° flip closest to its previous rot;
  - `d` = `t`;
  - `wall` = the wall's id;
  - `at` = the distance along the wall, clamped to `[w/2, len − w/2]`.

  Holding Alt places it freely.

  Dragging a wall drags the matching ends of every wall that shares its nodes, so joins stay joined. Dragging a wall end moves every wall end at that node.

  When a wall moves, rotates or has an end dragged, its attached openings follow at the same `at`, clamped. When a wall is deleted, its openings lose `wall` and stay where they are.
- **Room tool (B):** drag from corner to corner. It makes four walls in a closed loop, at the current wall thickness, snapped. While dragging, a dashed rectangle and a "W × D m" label show. A click with no drag (under 0.2 m) does nothing. One undo step undoes the whole room.

## Selecting

- `sel` stays `{kind, id}` for one entity. Two or more give `{kind: "multi", ids: [...]}`, which can hold walls, items, notes, strokes and dims.
- **Box select:** a drag from empty plan with the Select tool draws a marquee and selects every entity whose box lies wholly inside it. Shift with a click or a box adds to or toggles the selection.
  - Ctrl+A selects everything in visible, unlocked layers.
  - Escape clears the selection.
- **Moving a multi-selection:** dragging any selected entity moves all of them. Arrow keys nudge all of them by the snap step. R rotates the whole selection 90° clockwise about the selection box's centre: positions, item rot and wall ends. Delete removes them all, and Ctrl+D duplicates them all. All of these skip locked entities and are one undo step each.
- **Align:** works on items only; walls stay put. Align left / right / top / bottom moves each item's rotated bounding box to the selection's extreme. Centre and middle move item centres onto the selection box's centre.
- **Space evenly:** needs three or more items. It sorts them by centre and spaces the centres equally between the first and the last.
- **Group (Ctrl+G) / Ungroup (Ctrl+Shift+G):**
  - Grouping gives every selected entity the same `group` id.
  - Clicking a grouped entity selects its whole group.
  - Alt-click selects one member.
- **Lock (L):** works on any wall or item. A locked entity can be selected, but it is not dragged, nudged, rotated or deleted. Arrow keys, R and Delete toast "Unlock it first", as for cameras.
- **Copy and paste between plans:** Ctrl+C / Ctrl+X / Ctrl+V go through the DOM `copy` / `cut` / `paste` events, so no clipboard permission is needed.
  - The clipboard holds text/plain JSON: `{"floorplanClip": 2, "walls": [...], "items": [...], "notes": [...], "strokes": [...], "dims": [...]}`, in plan coordinates.
  - Paste makes new ids and keeps coordinates. If every pasted entity lands on an existing one of the same type and position, the paste is offset by +0.5, +0.5 m.
  - Cameras get new labels and colours.
  - `aimAt`, `over`, `wall` and `group` are remapped to the pasted copies. When the copy wasn't pasted they keep the id if it exists in this plan; otherwise they are dropped.
  - The pasted entities become the selection.
  - A paste that isn't a floor-plan clip is ignored.

## Layers

| Layer | Holds |
|---|---|
| Walls & openings | walls; door, double door, sliding door, window, arch; pier, column; stairs |
| Furniture & props | every other piece |
| Cast & paths | `kind: "mark"` items, their paths |
| Cameras & 180° line | cameras, the axis |
| Dimensions | dims, overall dimension strings, room labels |
| Notes & pen | notes, strokes |
| Trace image | the underlay |

- Each layer row has a show / hide eye and a lock.
- A hidden layer is not drawn, cannot be hit, and is left out of PNG of view, Fit and box select.
- A locked layer is drawn and cannot be hit (`pointer-events: none`). Box select skips it.
- Hide all / camera hide from pass 1 still apply inside the Cameras layer.
- The JSON export always includes every layer.

## Library

The library replaces today's palette.

- At the top is a search box ("Search N pieces…", where N is the piece count; `/` focuses it). Below it are category chips, then a 3-column tile grid. Each tile shows the piece's symbol and its name. Clicking a tile arms it.
- Search matches the label and the category, case-insensitively, across all categories.
- **Pieces (44):**

  | Category | Pieces |
  |---|---|
  | Room | door, double door `ddoor`, sliding door `sdoor`, open arch, window, pier, column, stairs |
  | Furniture | table, table + 4 chairs `table4`, round table `rtable`, chair, stool, bench, bed, sofa, armchair, desk, bar counter `counter` |
  | Storage | shelf unit, wardrobe, chest, crate, barrel, spear rack, wall rack |
  | Workshop | workbench, anvil on stump, forge, lathe, grindstone |
  | Fire & light | fireplace, brazier `brazier`, lamp `lamp` |
  | Outdoor | vehicle `car`, cart, tree, rock |
  | Props | small prop, object, rug, plant |
  | Cast | actor (`person`) |
  | Camera | camera |

  Existing type ids keep their ids and sizes. New ids are given in backticks where they differ from the plain name. Sizes are in the plan's Task "Library".
- **This plan's cast:** a list under the grid built from `CFG.cast: [{name, color}]`. It also includes every config type with `kind: "mark"`, using its label and fill. This keeps old configs such as the armory's `agatha` / `akila` working.
  - Clicking a name places that actor if it is not on the plan, otherwise it selects them.
  - Placed cast get `label` = the name and `color` = the colour.
- **This plan:** other config types (`CFG.types` / `extraPalette`) appear as an extra "This plan" category chip, listed first.

## Measure

- **Dimension tool (M):** replaces the vanishing measure line.
  - Click, then click again, to make a persistent dimension: an extension tick at each end, a line, and the length in metres to 2 dp in the middle.
  - Its ends snap like wall ends.
  - It shows the live length while placing.
  - Escape cancels.
  - A dimension can be selected, dragged and deleted.
- **Overall dimensions:** an automatic dimension string sits 0.6 m outside the walls' outer bounding box, along the top (width) and down the left (depth), as in the mockup.
- **Rooms:** bounded faces of the wall graph, found with the planar face walk on wall centre lines with nodes merged at 1 mm. A face of 1 m² or more gets a room label at its centroid:
  - the inner area: `centreline area − perimeter × mean t / 2`, to 1 dp, in m²;
  - for a 4-sided axis-aligned face, also "W × D m": the face box minus the mean `t`, to 2 dp.

  Rooms are derived, never stored. JSON v2 lists them read-only for Claude.

## Cast (pass 2)

- **Actor symbol:** a disc of 0.5 m diameter in the cast colour, with a light outline and a nose triangle at north (rotated by `rot`). Above it sits a name pill in uppercase, in the cast colour. A person with no `color` uses `#8a96a8`.
- **Marks and paths: Path / marks tool (K).**
  - Click an actor to start, which selects them. Each next click appends a mark `{x, z}` to their `path`.
  - Enter or Escape ends.
  - The path is drawn as a dashed polyline in the cast colour from the actor through each mark, with a numbered disc (0.22 m) at each mark: 2, 3, …. The actor shows a small "1" badge.
  - Marks can be selected, as `{kind: "pmark", id: actorId, i}`, then dragged and deleted.
  - A mark's facing `rot` is optional. When absent it is the direction of travel into the mark.
- **180° line: tool X.**
  - Press on a point or an actor and drag to another; the line is set on release. Ends dropped within 0.4 m of an actor follow that actor (`a`, `b`).
  - There is one line per plan. Drawing again replaces it, and that is undoable.
  - The safe `side` is taken when the line is made: it is the side of the first camera in `S.items`, or +1 when there is none. A "Flip safe side" button sits in the line's properties.
  - Side of a point: the sign of `(x2−x1)(pz−z1) − (z2−z1)(px−x1)`.
  - The line is drawn red and dashed, running 3 m past both ends, with a "180°" label.
  - Every drawn camera on the unsafe side shows a red "180°" badge on the plan and a red "crosses 180°" tag in its cameras-list row.

## Output (pass 2)

- **JSON v2** (Copy for Claude, the JSON file):

  ```
  {"floorplan": "<title> (drawn by Lior)", "version": 2, "convention": "…",
   "walls": [{x1, z1, x2, z2, t, locked?, group?}],
   "items": [{type, label, x, z, w, d, rot, h?, locked?, group?, wall?, color?, path?, …camera fields}],
   "dims": [{x1, z1, x2, z2}],
   "axis": {x1, z1, x2, z2, between?: [labelA, labelB], side},
   "rooms": [{centre: [x, z], area, size?: [w, d]}],
   "notes": [...], "strokes": [...]}
  ```

  - `wall` is the wall's index in `walls`.
  - `group` is "g1", "g2", … in order of first appearance.
  - `path` is `[[x, z] | [x, z, rot], …]`.
  - Cameras on the unsafe side carry `crossesLine: true`.
  - `axis`, `dims` and `rooms` are omitted when empty.
  - Numbers are rounded to mm, as now.
  - The top level also carries `"wallHeight"`, from `CFG.wallHeight`, default 3.
  - Every piece carries `h`, the type's default when unset. Round pieces carry `shape: "round"`. An item's optional `asset` is passed through.
  - The convention string is today's, extended by: "v2: walls meet at shared ends; an item's wall = index of the wall it sits in. Cast (people) carry color and path = marks 2…n after their own x,z (mark 1); each mark faces its direction of travel unless it has a third value rot. axis = the 180° line; cameras should stay on its side, crossesLine marks a camera that does not. dims are dimension lines Lior drew; rooms are derived (area m², size = inner w,d). group ties pieces that move together."
- **Loading:** Load JSON and config layouts accept v1 and v2. Indices map back to ids, and labels map to ids as in pass 1.
- **Sheet:** the Sheet button opens a full-screen sheet dialog:
  - **Page:** A4 landscape by default (297 × 210 mm), with an A3 option. The page has 10 mm margins and a 70 mm title column on the right. Paper is `#f4f1ea`.
  - **Plan:** drawn at the largest scale from 1:20, 1:25, 1:50, 1:75, 1:100, 1:200 or 1:500 that fits the visible content plus 1 m. Walls are drawn `#222`, symbols in dark ink, and cast keep their colours.
  - **Contents:** checkboxes for Set ✓, Cast & marks ✓, Dimensions ✓, Cameras ☐, 180° line ☐ and Notes ☐.
  - **Title block:**
    - the title;
    - an editable subtitle (default `CFG.subtitle`);
    - "Scale 1:N";
    - the date (today, YYYY-MM-DD);
    - "Drawn: " plus `CFG.drawnBy` (default "Lior");
    - a north arrow;
    - a legend with a swatch and name for each cast member and, when Cameras is checked, one row per camera, "A · MS · 35 mm";
    - a scale bar.
  - **Buttons:**
    - **Download PNG** renders the page at 6 px/mm.
    - **Print / PDF** calls `window.print()`. The `@media print` CSS shows only the page, with `@page` set to the paper size.
    - **Close.**

## Into Blockout (pass 2)

There are two new control/MCP commands, built on a pure engine converter. They follow the Drama Director's pattern: a doc stored on the scene, stable ids, and one undo step.

### JSON v2 fields the converter needs

The editor writes these:

- a top-level `"wallHeight": 3`, from `CFG.wallHeight`, default 3;
- `h` on every piece, which is its type's default when unset;
- `shape: "round"` on round pieces;
- `asset` (a Blockout asset id) when an item sets one.

### Engine: `src/engine/floor-plan.ts` (pure, no DOM or three)

- `planToScene(plan, scene, opts)` returns the scene's new entities, tracks, shots and `FloorPlanDoc`. `sceneToPlan(scene)` returns a JSON v2 plan.
- `Scene.floorPlan?: FloorPlanDoc = {plan, ids: {[key]: entityId}, shotIds: {[key]: shotId}}`. `plan` is the normalized v2 plan as applied.
  - Keys are stable across re-applies: `type:label#n`, where `n` counts that type and label from 0. Walls use `wall#i`.
  - Entity ids are `scene.id + "-fp-" + encodeURIComponent(key)`.
  - `migrateProject` drops a malformed `floorPlan`, and the schema round-trip test covers it.
- **Walls** become one `set.wall` entity each.
  - The entity sits at the wall's midpoint with `rotationY = −atan2(z2−z1, x2−x1)`.
  - Its params are `{length, thickness, height, cuts}`. `cuts` is `"at,w,bottom,top;…"`, with `at` measured from the wall's centre along its own x, one entry per opening attached to that wall:
    - door, `ddoor`, `sdoor`: 0–2.1 m;
    - arch: 0–2.4 m;
    - window: 0.9–2.1 m.
  - A new pure `wallPieces(length, height, thickness, cuts)` returns the boxes: segments between gaps, a lintel above each gap, and a sill below each window. The renderer builder and the tests both use it.
- **Pieces:**
  - **Seats** map to catalog seats, so the drama can sit on them: chair → `furniture.chair`, stool → `furniture.stool`, bench → `prop.bench`, sofa → `furniture.couch`, armchair → `furniture.armchair`.
  - **Every other piece**, including pier, column and stairs, becomes `set.block` with params `{w, d, h, shape: "box" | "cylinder", type}`.
  - Openings, notes, strokes, dims, the axis and rooms build nothing. They live in the doc only.
  - `label.text` is the item's label.
  - The prompt already words a labelled primitive as `The grey block stands for "Table".`, so no prompt change is needed.
- **Cast** become `person.man` (Lior's Mixamo-bot rule), or the item's `asset`.
  - `label.text` is the name, and `label.color` is the cast colour.
  - Heading `rotationY = −rot·π/180`.
  - The path becomes actor marks in the master take: mark 1 at the actor's spot at t = 0, then one mark per path point, timed by distance at 1.4 m/s, gait walk. A mark with a `rot` sets `arriveHeading`.
- **Cameras:** each one becomes its own shot in the active scene. These are built for hidden cameras too.
  - `cameraName` is the label; `shot.aspect` is the aspect; `camera.sensorId` is the sensor; `camera.move` is the move id.
  - Focal length = lens, clamped to Blockout's 8–400. Tilt is clamped to ±89.9°.
  - Camera marks follow SKILL.md step 6:
    - static: one mark at the end pose;
    - drawn moves: a start mark at t = 0 (moveStart) and an end mark at the shot's duration;
    - arcs: a mark every 30° or less.
  - `camera.trackEntityId` = the aimed cast member, only when that cast member has a path.
  - `shot.notes` = the shot words.
- **Re-apply** reconciles inside one `store.mutate`:
  - owned entities and shots whose key remains are updated in place;
  - new keys are created;
  - keys that are gone are deleted, along with their tracks;
  - entities and shots the plan doesn't own are never touched.
- **`sceneToPlan`:**
  - **With a `floorPlan` doc:** it returns the stored plan. Each owned entity that still exists has its `x, z, rot` read back from its transform (walls: their ends from centre, rotation and `length`). Each owned camera has its end pose read back from its last mark. A focal or tilt that equals the clamped stored value keeps the stored value. Owned entities that are gone are dropped.
  - **Without a doc:**
    - `set.wall` → walls;
    - `set.block` → its `params.type`;
    - seat assets → their plan types;
    - people → cast, with `color` from `label.color` and `path` from master-take marks;
    - every other entity → `type: "other"`, with `w = d` = footprint × scale and `asset` = its asset id;
    - every shot → a camera at its last mark.
- **Exact round trip:** `sceneToPlan(apply(p))` deep-equals `normalize(p)`, with every number rounded to mm and to 0.001°.

### New assets

| Asset | Category | Builder |
|---|---|---|
| `set.wall` | environment | `wallPieces` boxes, origin at the floor centre, along local x |
| `set.block` | primitives | a box or cylinder of `w × h × d` |

Each gets a catalog entry, a builder case, a Library thumb and a `PRIMITIVE_SHAPES` word ("wall", "block").

### Commands

- **`apply_floor_plan({plan})`:**
  - `plan` is a JSON v2 or v1 object, or the Copy for Claude text.
  - It builds into the active scene in one undo step.
  - It returns `{entities, walls, cast, shots, warnings}`. Warnings cover unknown types, clamped lens or tilt, and arcs without a target.
  - It is listed in `involvesBots`.
- **`get_floor_plan()`:** returns the JSON v2 plan of the active scene. It is read-only.
- Both go into `mcp/tools.json`, the AGENTS.md fork tool table and `mcp/README.md`.

## 3D (pass 3)

- **Plan / 3D / Lens switch:** 3D and Lens hide the SVG and show a WebGL canvas the size of the stage. Panels stay. Edits in panels rebuild the 3D scene 100 ms after the last change.
- **Grey-box scene from `S`:**
  - The floor is a plane over the content box plus 2 m, `#3a4048`.
  - Walls are boxes of height `CFG.wallHeight`, default 3.0 m, and thickness `t`. Openings are cut as gaps:
    - door kinds: 0–2.1 m;
    - arch: 0–2.4 m;
    - window: a sill below 0.9 m and a head above 2.1 m.

    A lintel fills the wall above each gap.
  - Pieces are boxes `w × h × d`, using `h` or the type's `h` (default 0.75). Round shapes are cylinders. Each takes its type fill and a Lambert material.
  - Cast are a capsule of radius 0.22 and height 1.75 in the cast colour, plus a nose cone in the facing direction.
  - Cameras are a small box at `(x, height, z)` with frustum lines 2 m long in the camera colour.
  - Hidden cameras and hidden layers are left out. Notes, strokes and dims are not drawn.
  - Lighting is a hemisphere light plus a directional light.
- **3D view:** an orbit camera around the content centre. It starts at 45° elevation from the south-east. Drag orbits, right-drag or Shift-drag pans, and the wheel dollies.
- **Lens view:** looks through `V.lensCam`: the selected camera, else the first drawn camera. A camera select sits in the hint pill.
  - It uses a PerspectiveCamera with vertical FOV `2·atan(usedH / 2f)`, where `usedH = min(sensorH, sensorW / aspect)` (Blockout's optics).
  - Position is `(x, height, z)`, with rotation order `YXZ`, `rotation.y = −rot·π/180` and `rotation.x = tilt·π/180`.
  - The view is letterboxed to the camera's aspect.
  - An overlay reads "Cam A · MS · 35 mm · Super 35 · 16:9".
  - A scrub slider (0–100 %) moves the camera from the move's start pose (`moveStart`) to its end pose. Rails and pans interpolate `x, z, rot` linearly. Arcs interpolate the angle around the target.
- **Test surface:** `__fp.view3d = {mode(), setMode(m), info()}`. `info()` returns `{meshes, walls, pieces, cast, cameras, fov, pos: [x, y, z]}`.

## Checks

- `check-editor.mjs` grows one group per feature and must stay all-green. Chromium runs with `--enable-unsafe-swiftshader` so headless WebGL works.
- App changes run their Vitest suite on Colab L4 (`project: "blockout"`).
