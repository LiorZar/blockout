---
name: floor-plan
description: Use when Lior wants to draw, sketch or correct a floor plan or set layout himself ("give me a floor plan", "I'll draw it for you", "the layout is not correct"), or pastes floor-plan JSON from the editor. Puts an interactive floor-plan editor on the session canvas, takes his drawing back as JSON and builds or corrects the Blockout set from it.
---
<!-- Fork addition (2026): the floor-plan skill; see MODIFICATIONS.md. -->

# Floor plan drawn by Lior

Lior draws the set's floor plan in an editor on the canvas, and his drawing is the authority for the layout. Build what he drew; don't "improve" it. If something can't be read (a missing height, two pieces overlapping, an unlabeled shape), ask once with AskUserQuestion.

The editor is a small CAD-style plan tool:

- **Set:** a metre grid with north up; walls drawn point to point or as a whole room (`B`), joined at shared ends; doors, arches and windows that snap into a wall and cut it; furniture, storage, workshop pieces and props from a searchable library.
- **Editing:** box and Shift selection, a selection bar (rotate, duplicate, lock, align, space, group), copy and paste between plans, nudging, undo.
- **Cast:** actors in their cast colour with name pills; the path tool (`K`) adds walking marks 2, 3, … with their facing; the 180° line (`X`) flags every camera on the wrong side.
- **Cameras:** Blockout's own optics (a view cone from sensor, lens and aspect), aim, height, tilt, a shared camera move drawn on the plan, and shot words. A cameras panel shows, solos, locks and removes them.
- **Measure:** dimension lines (`M`), overall sizes, and each room's size and area.
- **Layers:** walls, furniture, cast, cameras and the 180° line, dimensions, notes and the trace image, each hidden or locked.
- **Views:** Plan, a grey-box **3D** model to orbit, and **Lens**, which looks through a camera with its real field of view and scrubs its move.
- **Output:** JSON v2 (Copy for Claude), PNG, and a printable **Sheet** (A4/A3, scale 1:20–1:500, title block, legend, north arrow, scale bar; PNG or Print / PDF).
- It also has a pen and notes, can trace a photo under the plan, and saves in his browser.

## Files

- `editor.html`: the page template (markup and CSS). Never edit a baked copy by hand; rebuild it instead.
- `src/`: the editor's script in parts (`core`, `model`, `symbols`, `draw`, `panels`, `input`, `sheet`, `view3d`, `api`), joined in that order into one script. three.js (`node_modules/three/build/three.module.min.js`) is inlined for 3D and Lens.
- `make-editor.mjs`: `node .claude/skills/floor-plan/make-editor.mjs <config.json> <out.html>` bakes a config into the template, with Blockout's shared camera-move table (`src/engine/camera-moves.json`).
- `check-editor.mjs`: `node .claude/skills/floor-plan/check-editor.mjs [filter]` bakes `test-config.json` and runs the editor's checks (`checks/<group>.mjs`) in headless Chromium with SwiftShader WebGL. Run it after any change to `editor.html` or `src/`.
- A worked example config: `.maestro/tlp-scene4/floorplan-config.json` (TLP Ep1 Sc4 armory), if it is on this machine.

## Steps

1. **Write the config** in the scene's work folder (under `.maestro/`). Fields:
   - `title` and `storageKey` are required. The key must be unique per plan, because the drawing is stored in his browser under it; reusing a key shows an old drawing.
   - `layout` is the starting plan, in the editor's own export format. If a set already exists, export it so he corrects it rather than starting blank.
   - `room` is `[width, depth]` for "Empty room".
   - `plates` is `[{label, src}]`: reference images copied into the canvas folder.
   - `help` is one line for this plan.
   - `types` and `extraPalette` add named cast or props, e.g. `{"agatha": {"label": "Agatha", "kind": "mark", "fill": "#5b7fa6", "w": 0.5, "d": 0.5}}` with `[["Cast", ["agatha"]]]`.
   - `tabs` is `[{href, label, on}]`. Use it to keep the canvas's other pages reachable.
   - `cast` is `[{name, color}]`: actors with those labels take that colour.
   - `subtitle` and `drawnBy` fill the sheet's title block; `wallHeight` (m, default 3) sets the 3D walls and the JSON.
2. **Put it on the canvas.**
   - The canvas sends `frame-src 'none'`, so an iframe shows "This content is blocked". The editor must be the canvas page itself.
   - If this session has no canvas yet, call `mcp__maestro__canvas` once with a stub page; its answer names the canvas folder.
   - Copy the current `index.html` to a named page and list it in `tabs`.
   - Run `make-editor.mjs` with `<canvas folder>/index.html` as the output. The canvas server serves the folder as it is, so this needs no 50 KB `canvas` call. Ask Lior to reload the tab.
3. **Check it before handing it over.**
   - Run `node .claude/skills/floor-plan/check-editor.mjs` first; every check must pass.
   - Open the real address with `agent-browser --session blockout-floorplan`. The address is `http://<id>.localhost:47800/c/<id>/index.html`, the canvas URL with the id as a subdomain; that origin and its CSP are what Lior gets.
   - `window.__fp.S` holds the plan. `errors` must be empty.
   - Place a piece with a synthetic pointer event and check `__fp.exportText()` parses.
   - Close the session. Report what ran.
4. **Hand it over:** one or two sentences. Lior draws, presses **Copy for Claude**, and pastes the JSON in chat. A PNG is optional.
5. **Read his JSON** and save it verbatim next to the config (`floorplan-lior.json`). The `convention` string in it is the contract:
   - Units are metres, north up, x = east, z = south, which is Blockout's world (+X east, −Z north).
   - Items: `x, z` is the centre. `w` lies along the item's own x and `d` along its own z.
   - `rot` is degrees clockwise on the plan, so Blockout `rotationY = −rot·π/180`.
   - Marks, chairs and cameras face north at `rot` 0. Blockout's built-in chair and heading 0 also face −Z, so no offset is needed.
   - Doors, arches and windows lie along x at `rot` 0. A door swings to its arc side; `flip` and `swing` mirror the hinge and the swing.
   - Walls are centre lines with thickness `t`.
   - Notes and pen strokes are Lior's own instructions: act on them.
   - v2 adds: `version: 2` and `wallHeight`; `h` on every piece and `shape: "round"` on round ones; `asset` (a Blockout asset id) when set; `wall` = the index of the wall an opening sits in; `group` (`g1`, …) ties pieces that move together; `locked`. Cast carry `color` and `path` = marks 2…n as `[x, z]` or `[x, z, rot]` after their own `x, z` (mark 1); a mark without `rot` faces its direction of travel. `axis` is the 180° line (`between` = the two actors' labels, `side` = the safe side), and `crossesLine: true` marks a camera on the wrong side. `dims` are dimension lines he drew; `rooms` are derived (`area` m², `size` = inner w, d). v1 JSON still loads.
   - Cameras (`type: "camera"`): `x, z, rot` is where the shot **ends**; the move's start follows from `move`, `moveDist` (m, rail moves) and `moveDeg` (°, pans and arcs). `height` is the lens height above the floor in m. `tilt` is in degrees, negative looks down. `lens` is mm on `sensor` and `aspect` (Blockout ids). `aimAt` and `over` are labels, with `aimPoint` and `overPoint` their x,z. `shot` is a Blockout shot size (EWS…ECU). `move` is a Blockout shared camera-move id. `words` describe the shot; `wordsAuto: false` means Lior wrote them himself. `hidden: true` cameras are still part of the plan.
6. **Build the set from it.** First call `apply_floor_plan({plan})` with his JSON (the object or the pasted text). It builds walls with their openings cut, every piece, the cast with their walking marks, and one shot per camera into the active scene in one undo step, and re-applying a corrected plan updates the same entities. Relay its `warnings` to Lior. `get_floor_plan()` returns the active scene as v2 JSON for **Load JSON**, so he can correct a set Blockout already has. Build by hand only when the command is not available, by these rules: walls run full height and openings cut them. Every item becomes an entity with its label, at its `x, z, rotationY`, with height `h` or the piece's usual height. Seats people sit on need a seat asset (see the stage-drama skill).
   - Build every camera as a Blockout camera, hidden ones too:
     - position `(x, height, z)`;
     - pan `= −rot·π/180`, because heading 0 is −Z (`headingOf` in `src/engine/path.ts`);
     - tilt `= tilt·π/180`, positive looks up;
     - focal length = `lens`, `sensorId` = `sensor`, the shot's aspect = `aspect`;
     - `words` go into the prompt package. They carry the move to the model, because `add_camera_mark` drops `camera.move`.
   - The pose above is where the shot **ends**. Blockout's presets start from the live pose and use their own travel (dolly-in ends about 2 m off the subject, truck 4 m, pan 40°, arcs 90°), so they cannot redraw Lior's move. Build each move he drew as camera marks with `add_camera_mark`: the start pose at time 0 and the end pose at the shot's end. Use the editor's `moveStart`, with `r = rot·π/180`, `d = moveDist`, `g = moveDeg`:
     - `static`: one mark.
     - `dolly-in`, `crash-in`: start at `(x − d·sin r, z + d·cos r)`, the same `rot`. `dolly-out`: start at `(x + d·sin r, z − d·cos r)`.
     - `truck-right`, `side-track-right`: start at `(x − d·cos r, z − d·sin r)`. `truck-left`, `side-track-left`: start at `(x + d·cos r, z + d·sin r)`.
     - `pan-left`, `whip-pan`: same position, start at `rot + g`, so the camera turns left (Blockout's whip also turns left). `pan-right`: start at `rot − g`.
     - Arcs need `aimAt`. The swing is `a = s·G·π/180`, with `s` −1 for `arc-left` and +1 for `arc-right`, `orbit` and `orbit-360`, and `G` 180 for `orbit`, 360 for `orbit-360`, otherwise `g`. With `v = (x − tx, z − tz)` from the target, the start is `(tx + vx·cos a − vz·sin a, tz + vx·sin a + vz·cos a)`, facing the target. Add a mark every 30° or less along the circle, each panned at the target, so the path curves instead of cutting through the subject.
     - Any other move (the plan only names it): put the camera at the plan's pose and call `apply_camera_move` with `presetId = move` and `entityId` = the aimed entity. The preset then starts from that pose and uses its own travel. Tell Lior.
7. **Render check stills** per CLAUDE.md: ask Colab or local, with Colab as the default. Include a top-down still with the ceiling hidden. Show it beside his PNG or plan on the canvas, then wait for his approval.

## Rules

- Never iframe the editor, and never publish it as a claude.ai artifact: the canvas is the surface.
- Don't overwrite another plan's `storageKey`, and don't clear his browser storage.
- **Hide all** in the cameras panel (or hide the Cameras layer), then **PNG**, gives a plan without cameras. Hidden cameras are still exported in the JSON.
- The **Sheet** is for printing and for the ebook; the plan PNG is for chat.
- Close any `agent-browser` session you open; never `close --all`.
