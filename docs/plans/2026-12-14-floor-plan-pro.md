# Floor plan editor pro Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use subagent-driven-development (recommended) or executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the rest of the mockup's pro floor-plan editor, everything but the cameras row: look, walls, selecting, layers, library, measure, cast, the 180° line, JSON v2, the sheet, and the 3D and Lens views.

**Architecture:**
- The editor stays a single baked HTML page.
- `editor.html` becomes the template (HTML, CSS, sprite). Its script is split into classic scripts under `.claude/skills/floor-plan/src/`, which `make-editor.mjs` concatenates into one inline script. three.js r170 is inlined as text and imported from a blob URL on first use.
- The check runner splits into feature groups under `checks/`.

**Tech Stack:** vanilla JS + SVG, three.js 0.170 (`node_modules/three/build/three.module.min.js`), Node scripts, Playwright 1.61 (headless Chromium).

**Spec:** `docs/plans/2026-12-14-floor-plan-pro-design.md`. The visual reference is the mockup `.maestro/canvas/1613a3b2-2077-4213-bf13-39ab289ab568/index.html`.

## Global Constraints

- **`src/*.js` and `editor.html` style:**
  - 4 spaces, double quotes, semicolons;
  - Yoda conditions;
  - no braces around single statements;
  - `else` and `catch` on a new line.
- **`.mjs` style:** 2 spaces, single quotes, no semicolons, as in `make-editor.mjs`.
- No build step, no CDN, no iframe, no `alert` / `confirm` / `prompt`.
- Keep every `storageKey`. Saved drawings and v1 JSON keep loading.
- Every existing check keeps passing. Existing `__fp` members keep their behaviour.
- Never commit; stage only (`git add`).
- **Run the checks:** `node .claude/skills/floor-plan/check-editor.mjs [filter]` from `D:\Git\Blockout`. The output must end with `N/N passed`.
- Colours: floor `#1a1f26`, walls `#cfc6b4`, ink `#0b0d10`, accent `#f0b44c`.
- Each new task's checks go in that feature's group file under `checks/`.

## Review Focus

1. **The armory config** (`.maestro/tlp-scene4/floorplan-config.json`, which has `types` with `kind: "mark"`, `extraPalette`, `plates` and `tabs`) bakes and loads with no page error. Agatha and Akila appear under This plan's cast, and Bracelet box under This plan. → Task 2, `library:config-types`. Task 15 also bakes the armory config ad hoc.
2. **A drawing saved by the cameras-pass editor** (no `dims`, `axis`, `path`, `group` or layers) loads unchanged, and its export only gains v2 fields. → Task 11, `json:old-saved-drawing`.
3. **A locked layer under a selected multi-selection:** box select, Ctrl+A, align and drag never pick up or move entities in hidden or locked layers. → Task 7, `layers:lock-excludes`.
4. **Undo across compound actions:** a Room, a paste, a multi-delete, an align, a door snapped into a wall and a whole path each undo in one step. → each owning task asserts one-step undo.
5. **3D with an empty plan** ("Nothing" start), and Lens with no camera: no page error, and an empty-state message ("No camera to look through"). → Task 14, `lens:no-camera`.

---

### Task 1: Split the editor into parts and the checks into groups

**Files:**
- Create:
  - `.claude/skills/floor-plan/src/{core,model,symbols,draw,panels,input,sheet,view3d,api}.js`;
  - `.claude/skills/floor-plan/checks/{lib,cameras}.mjs`.
- Modify: `editor.html` (the script body becomes `/*FP_JS*/`, plus `<script type="text/plain" id="three-src">/*FP_THREE*/</script>`), `make-editor.mjs`, `check-editor.mjs`.

**Interfaces:**
- Produces:
  - Each `src` file starts with the line `// @part <name>.js`. `symbols.js`, `sheet.js` and `view3d.js` start empty apart from that line.
  - Part responsibilities are as listed in the spec's "Source layout".
  - Top-level `const` and `let` data stay ahead of any load-time call that reads them: `core.js` holds every config, table and state declaration, and `api.js` holds `window.__fp` and the startup calls.
  - `make-editor.mjs`:
    - `const PARTS = ['core', 'model', 'symbols', 'draw', 'panels', 'input', 'sheet', 'view3d', 'api']`;
    - it replaces `/*FP_JS*/` with the parts joined by `\n`;
    - it replaces `/*FP_THREE*/` with `node_modules/three/build/three.module.min.js` (resolved from the repo root as for `camera-moves.json`);
    - it throws `three.module.min.js contains </script` if that text occurs;
    - the log adds `, N parts`.
  - `checks/lib.mjs` exports `eq, near, toScreen, id, cnt, ms, launch`.
  - Each group file exports `default [{name, seed?, fn}]`.
  - `check-editor.mjs` imports `GROUPS = ['cameras', 'library', 'look', 'walls', 'select', 'clip', 'layers', 'measure', 'cast', 'axis', 'json', 'sheet', 'view3d']` from `checks/<g>.mjs`, skipping missing files, and runs them in that order.

- [ ] **Step 1: Baseline.** Run `node .claude/skills/floor-plan/check-editor.mjs`. Expected: `29/29 passed`.
- [ ] **Step 2: Split.** Move the 29 checks into `checks/cameras.mjs` and the helpers into `checks/lib.mjs`. Split the script into the parts and update `make-editor.mjs`.
- [ ] **Step 3: Run** `node .claude/skills/floor-plan/check-editor.mjs`. Expected: `29/29 passed`.
- [ ] **Step 4: Run** `node .claude/skills/floor-plan/make-editor.mjs .maestro/tlp-scene4/floorplan-config.json <scratch>/armory.html`, open it in headless Chromium, and read `pageerror`. Expected: the log ends `…, 42 moves, 9 parts`, and there are no page errors. Delete the scratch file.
- [ ] **Step 5: Stage** with `git add .claude/skills/floor-plan/`.

### Task 2: Library and plan symbols

**Files:**
- Modify: `src/core.js` (the type table, categories, cast), `src/symbols.js`, `src/draw.js` (`itemInner` uses the symbols), `src/panels.js` (the library replaces `updatePal`), `editor.html` (`#lib` replaces `#pal`), `test-config.json`.
- Create: `checks/library.mjs`.

**Interfaces:**
- Produces:
  - `T[type]` gains `cat` (one of `"Room", "Furniture", "Storage", "Workshop", "Fire & light", "Outdoor", "Props", "Cast", "Camera"`) and `sym` (a symbol name). Optional fields: `shape: "circle"` and `reach`.
  - `CATS` is that list in that order. Config types (`CFG.types`) that are not `kind: "mark"` get `cat: "This plan"`. "This plan" is listed first when present.
  - **New types**, as w × d × h in m:

    | Type | Label | w × d × h | Notes |
    |---|---|---|---|
    | `ddoor` | Double door | 1.6 × 0.32 | kind `ddoor` |
    | `sdoor` | Sliding door | 1.6 × 0.32 | kind `sdoor` |
    | `column` | Column | 0.4 × 0.4 × 3.0 | circle |
    | `stairs` | Stairs | 1.0 × 3.0 × 3.0 | |
    | `table4` | Table + 4 chairs | 1.4 × 1.8 × 0.75 | |
    | `rtable` | Round table | 1.0 × 1.0 × 0.75 | circle |
    | `bench` | Bench | 1.6 × 0.4 × 0.45 | |
    | `bed` | Bed | 1.4 × 2.0 × 0.5 | |
    | `sofa` | Sofa | 2.0 × 0.9 × 0.85 | |
    | `armchair` | Armchair | 0.85 × 0.85 × 0.9 | |
    | `desk` | Desk | 1.4 × 0.7 × 0.75 | |
    | `counter` | Bar counter | 0.6 × 3.0 × 1.1 | |
    | `wardrobe` | Wardrobe | 1.2 × 0.6 × 2.0 | |
    | `fireplace` | Fireplace | 1.5 × 0.6 × 1.2 | |
    | `brazier` | Brazier / light | 0.6 × 0.6 × 1.0 | circle, reach 2 |
    | `lamp` | Lamp | 0.4 × 0.4 × 1.6 | circle, reach 3 |
    | `car` | Vehicle | 1.8 × 4.5 × 1.5 | |
    | `cart` | Cart | 1.4 × 2.4 × 1.2 | |
    | `tree` | Tree | 3.0 × 3.0 × 6.0 | circle |
    | `rock` | Rock | 1.2 × 0.9 × 0.8 | |
    | `rug` | Rug | 2.0 × 1.4 × 0.01 | |
    | `plant` | Plant | 0.5 × 0.5 × 1.0 | circle |

    Every existing type keeps its size and gets a `cat`. Order in the table equals library order:
    - Room: door, ddoor, sdoor, arch, window, pier, column, stairs.
    - Furniture: table, table4, rtable, chair, stool, bench, bed, sofa, armchair, desk, counter.
    - Storage: shelf, wardrobe, chest, crate, barrel, spears, rack.
    - Workshop: workbench, anvil, forge, lathe, grindstone.
    - Fire & light: fireplace, brazier, lamp.
    - Outdoor: car, cart, tree, rock.
    - Props: prop, other, rug, plant.
    - Cast: person. Camera: camera.
  - `symbols.js`: `SYM: {[name]: (o, t) => string}`, the SVG in item-local metres, centred, with north = −z. Each returns `<g data-sym="<name>">…</g>`.
    - Names: `box, round, door, ddoor, sdoor, arch, window, pier, column, stairs, table, table4, chair, bench, bed, sofa, shelf, wardrobe, chest, crate, barrel, rack, workbench, anvil, forge, lathe, grind, fire, light, car, cart, tree, rock, rug, plant, actor, camera`.
    - Drawings follow the mockup's `p-*` symbols.
    - `door` keeps `flip` and `swing`.
    - `actor` and `camera` wrap today's mark and camera drawings; Task 9 restyles the actor.
  - `symbolFor(it)` returns `SYM[t.sym] || SYM[t.shape === "circle" ? "round" : "box"]`.
  - `libraryList(): {type, label, cat}[]` covers every type except `kind: "mark"` config types, in library order.
  - `castList(): {name, color}[]` is `CFG.cast`, then config types with `kind: "mark"` as `{name: label, color: fill}`.
  - On load, a `person` whose label matches a cast name and has no `color` gets that colour.
  - DOM: `#lib` holds `input#libSearch` (placeholder `Search N pieces…`), `.chips button[data-cat]`, `.tiles button[data-type]` (each with the symbol in an inline `<svg>` and the label), and `#castList button[data-cast]`.
  - `__fp.library()` = `libraryList()`, `__fp.castList()`, `__fp.symbol(type)` (the markup for a default-size item of that type), `__fp.armed` (getter).
  - `test-config.json` gains:
    - `"cast": [{"name": "Mara", "color": "#e58aa8"}, {"name": "Guard", "color": "#9bbf6a"}]`;
    - `"types": {"agatha": {"label": "Agatha", "w": 0.5, "d": 0.5, "kind": "mark", "fill": "#5b7fa6"}, "box": {"label": "Bracelet box", "w": 0.3, "d": 0.2, "h": 0.15, "fill": "#c09a58"}}`;
    - `"extraPalette": [["Story props", ["box"]]]`.

- [ ] **Step 1: Write the failing checks** in `checks/library.mjs`:

```js
{ name: 'library:count', fn: async (page) => {
  eq(await page.evaluate(() => window.__fp.library().length), 45, '44 pieces + Bracelet box')
  eq(await page.getAttribute('#libSearch', 'placeholder'), 'Search 45 pieces…', 'placeholder')
  eq(await page.locator('#lib .chips button').first().textContent(), 'This plan', 'plan chip first')
} },
{ name: 'library:search', fn: async (page) => {
  await page.fill('#libSearch', 'chair')
  eq(await page.locator('#lib .tiles button:visible').allTextContents(), ['Table + 4 chairs', 'Chair', 'Armchair'], 'matches')
} },
{ name: 'library:category', fn: async (page) => {
  await page.click('#lib .chips button[data-cat="Outdoor"]')
  eq(await page.locator('#lib .tiles button:visible').allTextContents(), ['Vehicle', 'Cart', 'Tree', 'Rock'], 'outdoor')
} },
{ name: 'library:arm-and-place', fn: async (page) => {
  await page.click('#lib .tiles button[data-type="bed"]'); eq(await page.evaluate(() => window.__fp.armed), 'bed', 'armed')
  const p = await toScreen(page, 2, 1); await page.mouse.click(p.x, p.y)
  const b = await page.evaluate(() => window.__fp.S.items.find((i) => 'bed' === i.type))
  eq([b.w, b.d], [1.4, 2], 'size'); near(b.x, 2, 0.05, 'x')
} },
{ name: 'library:cast', fn: async (page) => {
  eq(await page.evaluate(() => window.__fp.castList().map((c) => c.name)), ['Mara', 'Guard', 'Agatha'], 'cast list')
  eq(await page.evaluate(() => window.__fp.S.items.find((i) => 'Mara' === i.label).color), '#e58aa8', 'colour on load')
  await page.click('#castList button[data-cast="Mara"]'); eq(await page.evaluate(() => window.__fp.sel.id), await id(page, 'Mara'), 'selects existing')
  await page.click('#castList button[data-cast="Guard"]'); const p = await toScreen(page, 3, -1); await page.mouse.click(p.x, p.y)
  const g = await page.evaluate(() => window.__fp.S.items.find((i) => 'Guard' === i.label))
  eq([g.type, g.color], ['person', '#9bbf6a'], 'placed guard')
} },
{ name: 'library:config-types', fn: async (page) => {
  eq(await page.evaluate(() => window.__fp.library().filter((p) => 'This plan' === p.cat).map((p) => p.label)), ['Bracelet box'], 'plan pieces')
} },
{ name: 'library:symbols', fn: async (page) => {
  const bad = await page.evaluate(() => window.__fp.library().filter((p) => !/data-sym="/.test(window.__fp.symbol(p.type))).map((p) => p.type))
  eq(bad, [], 'every piece has a symbol')
  eq(await page.evaluate(() => /data-sym="door"/.test(window.__fp.symbol('door'))), true, 'door symbol')
} },
```

  The existing `model:place-by-pointer` must still pass.
- [ ] **Step 2: Run** `node .claude/skills/floor-plan/check-editor.mjs library`. Expected: 7 FAIL, because `library` is not a function.
- [ ] **Step 3: Implement** the type table, `SYM`, `symbolFor`, the library panel and the cast list.
- [ ] **Step 4: Run** `node .claude/skills/floor-plan/check-editor.mjs`. Expected: `36/36 passed`.
- [ ] **Step 5: Stage.**

### Task 3: Look: top bar, tool rail, hint, status bar, scale bar, compass

**Files:**
- Modify:
  - `editor.html`: the layout per the mockup's section 1, the icon sprite copied from the mockup's `i-*` symbols, and the CSS;
  - `src/panels.js`, `src/input.js` (keys), `src/draw.js` (overlays).
- Create: `checks/look.mjs`.

**Interfaces:**
- Produces, DOM:
  - `#top`: `#docTitle`, `#saveState`, `#undo`, `#redo`, `#modeSw button[data-mode="plan" | "3d" | "lens"]`, `#snap`, `#sheetB`, `#exportB` and `#copy`.
  - `#exportMenu` (hidden until `#exportB` is clicked) holds `#dlJson`, `#dlPng`, `#loadJson`, `#uLoad`, `#uEdit`, `#platesB` (when plates exist), `#stMine`, `#stRoom` and `#stClear`.
  - `#rail button[data-tool]`, in the order `select, pan, wall, room, door, window, camera, actor, path, axis, dim, pen, text, trace`. Titles read `"<Name> · <key>"`, with names Select, Pan, Wall, Room, Door, Window, Camera, Actor, Path / marks, 180° line, Dimension, Pen, Note, Trace image, and keys V, H / Space, W, B, D, N, C, A, K, X, M, P, T, I.
  - `#hint`, `#status`, `#scalebar` and `#compass`.
  - `#side` = `#cams`, `#layers` (Task 7 fills its rows; this task puts the `#labels` and `#ghost` check boxes in its footer), then `#props`.
- Behaviour:
  - Door, Window, Camera and Actor arm `door`, `window`, `camera` and `person`.
  - Trace image opens `#uFile`.
  - Keys: `h` → pan, `b` → room, `d` → arm door, `n` → arm window, `a` → arm person, `k` → path, `x` → axis, `m` → dim, `i` → trace, `/` → focus `#libSearch`. `v`, `w`, `p`, `t`, `c`, `f` and `r` are unchanged.
  - The old `measure` tool id becomes `dim`. It measures like today until Task 8.
- Hint copy (exact):

  | State | Hint |
  |---|---|
  | select, nothing selected | `Select · click a piece · drag empty space to box-select` |
  | pan | `Pan · drag to move the view` |
  | wall | `Wall · click to add points · double-click or Esc ends · thickness` + `#wallT` |
  | room | `Room · drag from corner to corner · thickness` + `#wallT` |
  | path | `Path · click an actor, then each mark · Enter ends` |
  | axis | `180° line · drag from one actor to the other` |
  | dim | `Dimension · click two points` |
  | pen | `Pen · drag to draw · colour` + `#penC` |
  | text | `Note · click to place a note` |
  | armed | `<Label> · click the plan to place it · Esc cancels` |
  | camera selected | `<label> · drag to move · round handle aims · C adds a camera` |
  | other item | `<label> · drag to move · R rotates · Del removes` |
  | wall | `Wall · drag to move · drag an end to reshape` |
  | multi | `<n> selected · drag to move · Ctrl+G groups` |

- `#status` = `x <x> z <z> m · snap <s> · zoom <z>% · <n> camera(s) · <n> cast · <n> piece(s)`.
  - Pieces are items that are neither cast nor cameras. Snap reads "5 cm", or "off" at 0.
  - The right-hand span is `● saved in this browser`.
- `__fp.tool` (getter) and `__fp.scaleBar(): {m, px}`.

- [ ] **Step 1: Write the failing checks** in `checks/look.mjs`:

```js
{ name: 'look:rail', fn: async (page) => {
  eq(await page.$$eval('#rail button[data-tool]', (b) => b.map((x) => x.dataset.tool)), ['select', 'pan', 'wall', 'room', 'door', 'window', 'camera', 'actor', 'path', 'axis', 'dim', 'pen', 'text', 'trace'], 'order')
  eq(await page.getAttribute('#rail button[data-tool="room"]', 'title'), 'Room · B', 'tooltip')
} },
{ name: 'look:keys', fn: async (page) => {
  for (const [k, t] of [['w', 'wall'], ['b', 'room'], ['h', 'pan'], ['k', 'path'], ['x', 'axis'], ['m', 'dim'], ['v', 'select']]) { await page.keyboard.press(k); eq(await page.evaluate(() => window.__fp.tool), t, k) }
  await page.keyboard.press('d'); eq(await page.evaluate(() => window.__fp.armed), 'door', 'd arms door')
  await page.keyboard.press('Escape'); await page.keyboard.press('a'); eq(await page.evaluate(() => window.__fp.armed), 'person', 'a arms actor')
} },
{ name: 'look:hint', fn: async (page) => {
  await page.evaluate(() => window.__fp.select(window.__fp.cams()[0].id))
  eq(await page.textContent('#hint'), 'Camera · drag to move · round handle aims · C adds a camera', 'camera hint')
  await page.keyboard.press('Escape'); await page.keyboard.press('b')
  eq((await page.textContent('#hint')).startsWith('Room · drag from corner to corner'), true, 'room hint')
} },
{ name: 'look:status', fn: async (page) => {
  eq((await page.textContent('#status')).includes('snap 5 cm · zoom'), true, 'snap')
  eq((await page.textContent('#status')).includes('1 camera · 2 cast · 1 piece'), true, 'counts')
} },
{ name: 'look:scalebar', fn: async (page) => {
  const s = await page.evaluate(() => window.__fp.scaleBar())
  eq([1, 2, 5, 10, 20, 50].includes(s.m), true, 'round length'); eq(s.px >= 80 && s.px <= 160, true, 'px ' + s.px)
} },
{ name: 'look:export-menu', fn: async (page) => {
  eq(await page.isVisible('#dlJson'), false, 'closed'); await page.click('#exportB'); eq(await page.isVisible('#dlJson'), true, 'open')
} },
```

- [ ] **Step 2: Run** `node .claude/skills/floor-plan/check-editor.mjs look`. Expected: 6 FAIL.
- [ ] **Step 3: Implement** the layout, sprite, rail, menu, hint, status and overlays. Existing checks that click `#dlPng` / `#loadJson` / `#stMine` open the menu first. Update them in `checks/cameras.mjs` and say so in the ledger.
- [ ] **Step 4: Run** the full suite. Expected: `42/42 passed`.
- [ ] **Step 5: Stage.**

### Task 4: Walls: joins, cuts, openings in walls, Room tool

**Files:** Modify `src/model.js`, `src/draw.js`, `src/input.js`. Create `checks/walls.mjs`.

**Interfaces:**
- Produces:
  - `nodesOf(walls): Map<string, {x, z, ends: [wallId, 1 | 2][]}>`, keyed by `x.toFixed(3) + "," + z.toFixed(3)`.
  - `wallRuns(walls): {ids: string[], t, closed, d}[]`, where `d` is the SVG path.
  - Drawn as `<g id="wallsL" mask="url(#wallCut)">`, holding one `<path class="wall" data-run …>` per run plus `<rect data-node>` at each node with three or more walls.
  - `<mask id="wallCut">` holds one black `rect` per opening item.
  - `OPENING_KINDS = ["door", "ddoor", "sdoor", "arch", "window"]`.
  - `snapOpening(it, alt): void` is applied on place and on drag, per the spec. It sets `wall` and `at`.
  - `followOpenings(wallId)` runs after any wall change.
  - **Wall drag:** dragging a wall moves its two nodes, and every wall end at those nodes moves with them. Dragging an end moves that node.
  - **Room tool** (`room`): pointer down, drag, then up gives four walls at `+wallT`, pushing one undo.
  - `__fp.addWall(x1, z1, x2, z2, t)` returns the id. `__fp.walls()` returns `S.walls`. `__fp.runs()` returns `wallRuns(S.walls)` without `d`.

- [ ] **Step 1: Write the failing checks** in `checks/walls.mjs`:

```js
{ name: 'walls:joined-runs', fn: async (page) => {
  eq(await page.evaluate(() => window.__fp.runs().map((r) => [r.ids.length, r.closed])), [[4, true]], 'one closed run')
  eq((await page.getAttribute('#wallsL path[data-run]', 'd')).trim().endsWith('Z'), true, 'closed path')
} },
{ name: 'walls:t-node', fn: async (page) => {
  await page.evaluate(() => window.__fp.addWall(4, -3, 6, -3, 0.3))
  eq(await page.evaluate(() => window.__fp.runs().length), 2, 'two runs'); eq(await cnt(page, '#wallsL rect[data-node]'), 1, 'node square')
} },
{ name: 'walls:opening-snaps-and-cuts', fn: async (page) => {
  const d = await page.evaluate(() => { const it = window.__fp.place('door', 0.1, 2.85); return window.__fp.S.items.find((i) => i.id === it.id) })
  eq([d.z, d.d, d.rot % 180, !!d.wall], [3, 0.3, 0, true], 'on the south wall')
  eq(await cnt(page, '#wallCut rect'), 1, 'one cut')
  await page.keyboard.press('Control+z'); eq(await page.evaluate(() => window.__fp.S.items.some((i) => 'door' === i.type)), false, 'one undo')
} },
{ name: 'walls:opening-follows', fn: async (page) => {
  await page.evaluate(() => window.__fp.place('door', 0, 3))
  const a = await toScreen(page, 2, 3), b = await toScreen(page, 2, 3.5)
  await page.mouse.move(a.x, a.y); await page.mouse.down(); await page.mouse.move(b.x, b.y, { steps: 4 }); await page.mouse.up()
  eq(await page.evaluate(() => window.__fp.S.items.find((i) => 'door' === i.type).z), 3.5, 'door followed')
  eq(await page.evaluate(() => window.__fp.walls().filter((w) => 3.5 === w.z1 || 3.5 === w.z2).length), 3, 'neighbours stretched')
} },
{ name: 'walls:room-tool', fn: async (page) => {
  await page.keyboard.press('b'); const a = await toScreen(page, -2, -1), b = await toScreen(page, 1, 1)
  await page.mouse.move(a.x, a.y); await page.mouse.down(); await page.mouse.move(b.x, b.y, { steps: 4 }); await page.mouse.up()
  eq(await page.evaluate(() => window.__fp.walls().length), 8, 'four new walls')
  eq(await page.evaluate(() => window.__fp.runs().filter((r) => r.closed).length), 2, 'closed loop')
  await page.keyboard.press('Control+z'); eq(await page.evaluate(() => window.__fp.walls().length), 4, 'one undo')
} },
```

- [ ] **Step 2: Run** `node .claude/skills/floor-plan/check-editor.mjs walls`. Expected: 5 FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the full suite. Expected: `47/47 passed`.
- [ ] **Step 5: Stage.**

### Task 5: Selecting: multi, box, groups, lock, selection toolbar, align

**Files:** Modify `src/model.js`, `src/draw.js`, `src/panels.js`, `src/input.js`. Create `checks/select.mjs`.

**Interfaces:**
- Produces:
  - `sel = {kind: "multi", ids}` for two or more. `selIds(): string[]` gives the ids of any selection.
  - `selectIds(ids)` collapses to `{kind, id}` for a single id.
  - `entityById(id): {kind, o} | null` across walls, items, notes, strokes and dims.
  - `#selbar` buttons are `[data-sb]`:
    - for one entity: `rotate`, `dup`, `hide` (cameras only), `lock` and `del`;
    - for multi: `rotate`, `dup`, `lock` and `del`, then `align-l`, `align-c`, `align-r`, `align-t`, `align-m`, `align-b`, `space-x`, `space-z` (disabled below three items), and `group` or `ungroup`.
  - `alignSel(how)` and `spaceSel(axis)` each push one undo.
  - `groupSel()` and `ungroupSel()`. Group ids are `"g" + uid()`.
  - `locked` applies to every wall and item.
  - `__fp.sel` (getter), `__fp.selectIds(ids)`, `__fp.align(how)`, `__fp.space(axis)`, `__fp.group()`, `__fp.ungroup()`.

- [ ] **Step 1: Write the failing checks** in `checks/select.mjs`:

```js
const ids3 = (page) => Promise.all(['Mara', 'Oskar', 'Table'].map((l) => id(page, l)))
{ name: 'select:box', fn: async (page) => {
  const a = await toScreen(page, -3, -2.5), b = await toScreen(page, 2, 1)
  await page.mouse.move(a.x, a.y); await page.mouse.down(); await page.mouse.move(b.x, b.y, { steps: 4 }); await page.mouse.up()
  eq(await page.evaluate(() => window.__fp.sel.ids.slice().sort()), (await ids3(page)).sort(), 'three inside')
} },
{ name: 'select:shift', fn: async (page) => {
  const m = await toScreen(page, -1, 0), o = await toScreen(page, 1, 0)
  await page.mouse.click(m.x, m.y); await page.keyboard.down('Shift'); await page.mouse.click(o.x, o.y)
  eq(await page.evaluate(() => window.__fp.sel.ids.length), 2, 'added')
  await page.mouse.click(o.x, o.y); await page.keyboard.up('Shift'); eq(await page.evaluate(() => window.__fp.sel.kind), 'item', 'toggled off')
} },
{ name: 'select:move-rotate-delete', fn: async (page) => {
  const [m, o] = await ids3(page); await page.evaluate((ids) => window.__fp.selectIds(ids), [m, o])
  await page.keyboard.press('r')
  eq(await page.evaluate(([m, o]) => [m, o].map((k) => { const i = window.__fp.S.items.find((x) => x.id === k); return [i.x, i.z, i.rot] }), [m, o]), [[0, -1, 90], [0, 1, 90]], 'rotated about centre')
  await page.keyboard.press('Delete'); eq(await page.evaluate(() => window.__fp.S.items.filter((i) => 'person' === i.type).length), 0, 'deleted')
  await page.keyboard.press('Control+z'); eq(await page.evaluate(() => window.__fp.S.items.filter((i) => 'person' === i.type).length), 2, 'one undo')
} },
{ name: 'select:align-space', fn: async (page) => {
  const ids = await ids3(page); await page.evaluate((ids) => window.__fp.selectIds(ids), ids)
  await page.evaluate(() => window.__fp.align('align-t'))
  eq(await page.evaluate((ids) => ids.map((k) => { const i = window.__fp.S.items.find((x) => x.id === k); return r3(i.z - i.d / 2) }), ids).then((v) => new Set(v).size), 1, 'tops equal')
  await page.evaluate(() => window.__fp.space('space-x'))
  const xs = await page.evaluate((ids) => ids.map((k) => window.__fp.S.items.find((x) => x.id === k).x).sort((a, b) => a - b), ids)
  near(xs[1] - xs[0], xs[2] - xs[1], 0.001, 'even spacing')
} },
{ name: 'select:group', fn: async (page) => {
  const [m, o] = await ids3(page); await page.evaluate((ids) => window.__fp.selectIds(ids), [m, o]); await page.keyboard.press('Control+g')
  const p = await toScreen(page, -1, 0); await page.mouse.click(10, 10); await page.mouse.click(p.x, p.y)
  eq(await page.evaluate(() => window.__fp.sel.ids.length), 2, 'click selects group')
  await page.keyboard.down('Alt'); await page.mouse.click(p.x, p.y); await page.keyboard.up('Alt'); eq(await page.evaluate(() => window.__fp.sel.kind), 'item', 'alt selects one')
} },
{ name: 'select:lock-any', fn: async (page) => {
  const t = await id(page, 'Table'); await page.evaluate((t) => window.__fp.select(t), t); await page.keyboard.press('l')
  await page.keyboard.press('ArrowRight'); eq(await page.evaluate((t) => window.__fp.S.items.find((i) => i.id === t).x, t), 0, 'not nudged')
  eq(await page.textContent('#toast'), 'Unlock it first', 'toast')
} },
{ name: 'select:toolbar', fn: async (page) => {
  await page.evaluate(async () => window.__fp.select(window.__fp.S.items.find((i) => 'Table' === i.label).id))
  eq(await page.$$eval('#selbar [data-sb]', (b) => b.map((x) => x.dataset.sb)), ['rotate', 'dup', 'lock', 'del'], 'single')
} },
```

  `r3` is a helper in `checks/lib.mjs`.
- [ ] **Step 2: Run** `node .claude/skills/floor-plan/check-editor.mjs select`. Expected: 7 FAIL.
- [ ] **Step 3: Implement.** Every function that switches on `sel.kind` handles `"multi"`. Box select needs the marquee to start on empty plan (no hit) with the Select tool.
- [ ] **Step 4: Run** the full suite. Expected: `54/54 passed`.
- [ ] **Step 5: Stage.**

### Task 6: Copy and paste between plans

**Files:** Modify `src/model.js` and `src/input.js`. Create `checks/clip.mjs`.

**Interfaces:**
- Produces:
  - `clipText(): string` gives the spec's clip JSON for the current selection, or `""`.
  - `pasteClip(text): boolean` returns false and changes nothing for anything that isn't a floor-plan clip. Otherwise it pushes one undo and selects the pasted entities.
  - `document` listeners on `copy` / `cut` / `paste` run only when focus is not in an input or textarea.
  - `__fp.copy()` = `clipText()` and `__fp.paste(text)` = `pasteClip(text)`.

- [ ] **Step 1: Write the failing checks** in `checks/clip.mjs`:

```js
const fire = (page, type, text) => page.evaluate(([type, text]) => { const dt = new DataTransfer(); if (text) dt.setData('text/plain', text); document.dispatchEvent(new ClipboardEvent(type, { clipboardData: dt, bubbles: true, cancelable: true })); return dt.getData('text/plain') }, [type, text])
{ name: 'clip:copy-format', fn: async (page) => {
  await page.evaluate(async () => window.__fp.select(window.__fp.S.items.find((i) => 'Table' === i.label).id))
  const j = JSON.parse(await fire(page, 'copy')); eq([j.floorplanClip, j.items.length, j.items[0].type], [2, 1, 'table'], 'clip')
} },
{ name: 'clip:paste-offset-undo', fn: async (page) => {
  await page.evaluate(async () => window.__fp.select(window.__fp.S.items.find((i) => 'Table' === i.label).id))
  const t = await fire(page, 'copy'); await fire(page, 'paste', t)
  eq(await page.evaluate(() => window.__fp.S.items.filter((i) => 'table' === i.type).map((i) => [i.x, i.z])), [[0, -1.5], [0.5, -1]], 'offset copy')
  await page.keyboard.press('Control+z'); eq(await page.evaluate(() => window.__fp.S.items.filter((i) => 'table' === i.type).length), 1, 'one undo')
} },
{ name: 'clip:remap-camera', fn: async (page) => {
  const clip = JSON.stringify({ floorplanClip: 2, walls: [], items: [{ id: 'p1', type: 'person', label: 'Ivo', x: 2, z: 1, w: 0.5, d: 0.5, rot: 0 }, { id: 'c1', type: 'camera', label: 'Camera', x: 3, z: 2, w: 0.5, d: 0.5, rot: 0, lens: 35, aimAt: 'p1' }], notes: [], strokes: [], dims: [] })
  await fire(page, 'paste', clip)
  const r = await page.evaluate(() => { const c = window.__fp.cams().at(-1), p = window.__fp.S.items.find((i) => 'Ivo' === i.label); return [c.label, c.aimAt === p.id] })
  eq(r, ['Cam A', true], 'new label, aim remapped')
} },
{ name: 'clip:ignore-foreign', fn: async (page) => {
  const n = await page.evaluate(() => window.__fp.S.items.length); await fire(page, 'paste', 'hello')
  eq(await page.evaluate(() => window.__fp.S.items.length), n, 'unchanged')
} },
```

- [ ] **Step 2: Run** `node .claude/skills/floor-plan/check-editor.mjs clip`. Expected: 4 FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the full suite. Expected: `58/58 passed`.
- [ ] **Step 5: Stage.**

### Task 7: Layers panel

**Files:** Modify `src/core.js` (`V.layers`), `src/draw.js`, `src/panels.js`, `src/input.js`. Create `checks/layers.mjs`.

**Interfaces:**
- Produces:
  - `LAYERS = [["walls", "Walls & openings"], ["furniture", "Furniture & props"], ["cast", "Cast & paths"], ["cameras", "Cameras & 180° line"], ["dims", "Dimensions"], ["notes", "Notes & pen"], ["trace", "Trace image"]]`.
  - `layerOf(kind, o): string`, per the spec's table.
  - `layerShown(name)` and `layerLocked(name)`.
  - `#layers [data-layer]` rows, each with `[data-la="show"]` and `[data-la="lock"]` icon buttons.
  - `V.layers` is saved with the view state.
  - `__fp.layers()` and `__fp.setLayer(name, key, val)`.

- [ ] **Step 1: Write the failing checks** in `checks/layers.mjs`:

```js
{ name: 'layers:rows', fn: async (page) => {
  eq(await page.$$eval('#layers [data-layer]', (r) => r.map((x) => x.dataset.layer)), ['walls', 'furniture', 'cast', 'cameras', 'dims', 'notes', 'trace'], 'rows')
} },
{ name: 'layers:hide', fn: async (page) => {
  const t = await id(page, 'Table'); await page.click('#layers [data-layer="furniture"] [data-la="show"]')
  eq(await cnt(page, `#svg [data-id="${t}"]`), 0, 'not drawn')
  eq(JSON.parse(await page.evaluate(() => window.__fp.exportText())).items.some((i) => 'Table' === i.label), true, 'still exported')
  await page.reload(); await page.waitForFunction(() => window.__fp)
  eq(await page.evaluate(() => window.__fp.layers().furniture.show), false, 'persisted')
} },
{ name: 'layers:lock-excludes', fn: async (page) => {
  await page.click('#layers [data-layer="cast"] [data-la="lock"]')
  const m = await toScreen(page, -1, 0); await page.mouse.click(m.x, m.y); eq(await page.evaluate(() => window.__fp.sel), null, 'click passes through')
  await page.keyboard.press('Control+a'); const ids = await page.evaluate(() => window.__fp.sel.ids || [window.__fp.sel.id])
  eq(ids.includes(await id(page, 'Mara')), false, 'ctrl+a skips locked')
} },
```

- [ ] **Step 2: Run** `node .claude/skills/floor-plan/check-editor.mjs layers`. Expected: 3 FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the full suite. Expected: `61/61 passed`.
- [ ] **Step 5: Stage.**

### Task 8: Measure: dimension lines, overall dimensions, rooms

**Files:** Modify `src/model.js`, `src/draw.js`, `src/input.js`. Create `checks/measure.mjs`.

**Interfaces:**
- Produces:
  - `S.dims`.
  - The `dim` tool: two clicks, snapped, one undo.
  - `<g data-dim>` with `<text>` showing the length to 2 dp.
  - Overall strings are `<g data-overall="w" | "d">`.
  - `roomsOf(walls): {centre: [x, z], area, size?: [w, d]}[]`, from the planar face walk and the inward offset by `t/2`. The area is the shoelace area of the offset polygon.
  - Rooms are drawn as `<text data-room>` reading `<w> × <d> m · <area> m²`, or `<area> m²`.
  - `__fp.dims()` and `__fp.rooms()`.

- [ ] **Step 1: Write the failing checks** in `checks/measure.mjs`:

```js
{ name: 'measure:dim-tool', fn: async (page) => {
  await page.keyboard.press('m'); for (const [x, z] of [[-4, -3], [4, -3]]) { const p = await toScreen(page, x, z); await page.mouse.click(p.x, p.y) }
  eq(await page.evaluate(() => window.__fp.dims().length), 1, 'kept'); eq(await page.textContent('#svg [data-dim] text'), '8.00', 'length')
  await page.reload(); await page.waitForFunction(() => window.__fp); eq(await page.evaluate(() => window.__fp.dims().length), 1, 'saved')
} },
{ name: 'measure:overall', fn: async (page) => {
  eq(await page.textContent('#svg [data-overall="w"] text'), '8.30', 'width'); eq(await page.textContent('#svg [data-overall="d"] text'), '6.30', 'depth')
} },
{ name: 'measure:rooms', fn: async (page) => {
  eq(await page.evaluate(() => window.__fp.rooms()), [{ centre: [0, 0], area: 43.89, size: [7.7, 5.7] }], 'room')
  eq(await page.textContent('#svg [data-room]'), '7.70 × 5.70 m · 43.9 m²', 'label')
} },
```

- [ ] **Step 2: Run** `node .claude/skills/floor-plan/check-editor.mjs measure`. Expected: 3 FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the full suite. Expected: `64/64 passed`.
- [ ] **Step 5: Stage.**

### Task 9: Cast: actor symbol, marks and paths

**Files:** Modify `src/symbols.js` (`actor`), `src/model.js`, `src/draw.js`, `src/input.js`, `src/panels.js` (actor properties: colour and path length). Create `checks/cast.mjs`.

**Interfaces:**
- Produces:
  - The `actor` symbol: a disc filled with `it.color || "#8a96a8"`, plus a nose. The pill is `<text data-pill>` reading the uppercase label.
  - The `path` tool. Selecting a mark gives `sel = {kind: "pmark", id, i}`, where `i` indexes `path`.
  - Marks are drawn as `<g data-pmark="<actorId>:<i>">` with the number text (`i + 2`), plus `<path data-route="<actorId>">`.
  - `markFacing(id, i): number` gives the stored `rot`, or the travel direction into that mark in degrees (0 = north, clockwise).
  - `__fp.markFacing`.

- [ ] **Step 1: Write the failing checks** in `checks/cast.mjs`:

```js
{ name: 'cast:symbol', fn: async (page) => {
  const m = await id(page, 'Mara'); eq(await page.getAttribute(`#svg [data-id="${m}"] [data-sym="actor"] circle`, 'fill'), '#e58aa8', 'cast colour')
  eq(await page.textContent(`#svg [data-pill="${m}"]`), 'MARA', 'pill')
} },
{ name: 'cast:path-tool', fn: async (page) => {
  await page.keyboard.press('k'); for (const [x, z] of [[-1, 0], [-1, -2], [1, -2]]) { const p = await toScreen(page, x, z); await page.mouse.click(p.x, p.y) }
  await page.keyboard.press('Escape'); const m = await id(page, 'Mara')
  eq(await page.evaluate((m) => window.__fp.S.items.find((i) => i.id === m).path, m), [{ x: -1, z: -2 }, { x: 1, z: -2 }], 'path')
  eq(await page.$$eval('#svg [data-pmark] text', (t) => t.map((x) => x.textContent)), ['2', '3'], 'numbers')
  eq(await page.evaluate((m) => window.__fp.markFacing(m, 1), m), 90, 'faces travel')
  await page.keyboard.press('Control+z'); eq(await page.evaluate((m) => (window.__fp.S.items.find((i) => i.id === m).path || []).length, m), 1, 'undo per mark')
} },
{ name: 'cast:mark-drag-delete', fn: async (page) => {
  const m = await id(page, 'Mara'); await page.evaluate((m) => window.__fp.setProp(m, 'path', [{ x: -1, z: -2 }, { x: 1, z: -2 }]), m)
  const a = await toScreen(page, -1, -2), b = await toScreen(page, -2, -2)
  await page.mouse.move(a.x, a.y); await page.mouse.down(); await page.mouse.move(b.x, b.y, { steps: 4 }); await page.mouse.up()
  eq(await page.evaluate((m) => window.__fp.S.items.find((i) => i.id === m).path[0], m), { x: -2, z: -2 }, 'dragged')
  await page.keyboard.press('Delete'); eq(await page.evaluate((m) => window.__fp.S.items.find((i) => i.id === m).path.length, m), 1, 'deleted')
} },
```

  `setProp` accepts `path` (an array, deep-copied) and `color`.
- [ ] **Step 2: Run** `node .claude/skills/floor-plan/check-editor.mjs cast`. Expected: 3 FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the full suite. Expected: `67/67 passed`.
- [ ] **Step 5: Stage.**

### Task 10: 180° line

**Files:** Modify `src/model.js`, `src/draw.js`, `src/input.js`, `src/panels.js` (axis properties with the `[data-act="flip-side"]` button; the cameras-list row tag). Create `checks/axis.mjs`.

**Interfaces:**
- Produces:
  - `S.axis` and `resolveAxis()`, which runs in `render()` before cameras and follows `a` and `b`.
  - `sideOf(px, pz): -1 | 0 | 1`.
  - `crossesLine(cam): boolean`.
  - Drawing: `<g data-axis>`, a red badge `<g data-cross="<camId>">`, and the row tag `.cross`.
  - Selecting the line gives `sel = {kind: "axis", id: "axis"}`. Delete removes it.
  - `__fp.axis()`.

- [ ] **Step 1: Write the failing checks** in `checks/axis.mjs`:

```js
const drawAxis = async (page) => { await page.keyboard.press('x'); const a = await toScreen(page, -1, 0), b = await toScreen(page, 1, 0); await page.mouse.move(a.x, a.y); await page.mouse.down(); await page.mouse.move(b.x, b.y, { steps: 4 }); await page.mouse.up() }
{ name: 'axis:between-actors', fn: async (page) => {
  await drawAxis(page); const ax = await page.evaluate(() => window.__fp.axis())
  eq([ax.a, ax.b, ax.side], [await id(page, 'Mara'), await id(page, 'Oskar'), 1], 'bound, safe side from Camera')
  await page.evaluate(async () => window.__fp.setProp(window.__fp.S.items.find((i) => 'Oskar' === i.label).id, 'z', 1))
  eq(await page.evaluate(() => [window.__fp.axis().x2, window.__fp.axis().z2]), [1, 1], 'follows Oskar')
} },
{ name: 'axis:crossing', fn: async (page) => {
  await drawAxis(page); await page.evaluate(() => window.__fp.place('camera', 0, -2))
  eq(await cnt(page, '#svg [data-cross]'), 1, 'badge'); eq(await cnt(page, '#cams .cross'), 1, 'row tag')
  eq(JSON.parse(await page.evaluate(() => window.__fp.exportText())).items.filter((i) => i.crossesLine).map((i) => i.label), ['Cam A'], 'exported')
  await page.evaluate(() => window.__fp.select('axis')); await page.click('#props [data-act="flip-side"]')
  eq(JSON.parse(await page.evaluate(() => window.__fp.exportText())).items.filter((i) => i.crossesLine).map((i) => i.label), ['Camera'], 'flipped')
} },
```

- [ ] **Step 2: Run** `node .claude/skills/floor-plan/check-editor.mjs axis`. Expected: 2 FAIL.
- [ ] **Step 3: Implement.** `exportText` gains `crossesLine` now; Task 11 adds the rest of v2.
- [ ] **Step 4: Run** the full suite. Expected: `69/69 passed`.
- [ ] **Step 5: Stage.**

### Task 11: JSON v2

**Files:** Modify `src/model.js` (`exportText`, `layoutFrom`, `loadJson`). Create `checks/json.mjs`.

**Interfaces:**
- Produces:
  - `exportText()` writes the spec's v2 shape and key order: `floorplan, version, wallHeight, convention, walls, items, dims?, axis?, rooms?, notes, strokes`. The convention gets the spec's appended v2 sentence, verbatim.
  - Items carry, in addition:
    - `h` on every piece;
    - `shape: "round"`;
    - `locked`, `group` (`g1`…), `wall` (an index), `color`, `path` (`[[x, z]]` or `[[x, z, rot]]`) and `asset`.
  - `layoutFrom(j)` accepts v1 or v2. It maps `wall` indices to ids, `group` names to new group ids, `path` arrays to `{x, z, rot?}`, `dims` and `axis` (`between` labels to `a`/`b` ids, nearest by end point).

- [ ] **Step 1: Write the failing checks** in `checks/json.mjs`:

```js
const j = (page) => page.evaluate(() => JSON.parse(window.__fp.exportText()))
{ name: 'json:v2-shape', fn: async (page) => {
  const o = await j(page); eq(Object.keys(o).slice(0, 4), ['floorplan', 'version', 'wallHeight', 'convention'], 'head'); eq([o.version, o.wallHeight], [2, 3], 'v2')
  eq(o.convention.includes('v2: walls meet at shared ends'), true, 'convention'); eq(o.rooms, [{ centre: [0, 0], area: 43.89, size: [7.7, 5.7] }], 'rooms')
  eq(o.items.find((i) => 'Table' === i.label).h, 0.75, 'h always')
} },
{ name: 'json:refs', fn: async (page) => {
  await page.evaluate(() => window.__fp.place('door', 0, 3)); const [m, o] = await Promise.all([id(page, 'Mara'), id(page, 'Oskar')])
  await page.evaluate((ids) => { window.__fp.selectIds(ids); window.__fp.group(); window.__fp.setProp(ids[0], 'path', [{ x: -1, z: -2, rot: 45 }]) }, [m, o])
  const x = await j(page); eq(x.items.find((i) => 'door' === i.type).wall, 2, 'wall index')
  eq(x.items.filter((i) => 'g1' === i.group).length, 2, 'group'); eq(x.items.find((i) => 'Mara' === i.label).path, [[-1, -2, 45]], 'path')
} },
{ name: 'json:roundtrip', fn: async (page) => {
  await page.evaluate(() => window.__fp.place('door', 0, 3)); const a = await page.evaluate(() => window.__fp.exportText())
  await page.evaluate((t) => window.__fp.loadJson(t), a); eq(await page.evaluate(() => window.__fp.exportText()), a, 'identical text')
} },
{ name: 'json:old-saved-drawing', seed: { 'fp-check-v1': JSON.stringify({ walls: [{ id: 'w1', x1: 0, z1: 0, x2: 2, z2: 0, t: 0.3 }], items: [{ id: 'e1', type: 'table', label: 'T', x: 1, z: 1, w: 1.2, d: 0.8, rot: 0 }], strokes: [], notes: [] }) }, fn: async (page) => {
  const o = await j(page); eq([o.walls.length, o.items.length, o.dims, o.axis], [1, 1, undefined, undefined], 'loads, no empty v2 arrays')
} },
```

- [ ] **Step 2: Run** `node .claude/skills/floor-plan/check-editor.mjs json`. Expected: 4 FAIL.
- [ ] **Step 3: Implement.** The existing `export:*` checks must still pass. Where one asserted v1-only output, update it and record a ledger ruling.
- [ ] **Step 4: Run** the full suite. Expected: `73/73 passed`.
- [ ] **Step 5: Stage.**

### Task 12: Sheet

**Files:** Modify `src/sheet.js`, `src/panels.js` (`#sheetB` opens it) and `editor.html` (the `#sheet` dialog and the `@media print` CSS). Create `checks/sheet.mjs`.

**Interfaces:**
- Produces:
  - `SHEET_SCALES = [20, 25, 50, 75, 100, 200, 500]` and `PAPER = {A4: [297, 210], A3: [420, 297]}`.
  - `sheetOpts()` reads the dialog: `{paper, set, cast, dims, cams, axis, notes, subtitle}`.
  - `sheetSvg(opts): string` returns an SVG in mm with `data-scale="N"`, `#sheetTitle`, `#sheetLegend` and `[data-sheet-layer]` groups.
  - `sheetPng(opts): Promise<Blob>` renders at 6 px/mm.
  - DOM:
    - `#sheet` with `#sheetPage` (the preview);
    - `#sheet input[data-so]` checkboxes in the order `set, cast, dims, cams, axis, notes`;
    - `#sheetPaper`, `#sheetSub`, `#sheetPng`, `#sheetPrint`, `#sheetClose`.
  - `__fp.sheetSvg(opts)` and `__fp.sheetPng(opts)`, which resolves `{type, w, h}`.

- [ ] **Step 1: Write the failing checks** in `checks/sheet.mjs`:

```js
{ name: 'sheet:open-defaults', fn: async (page) => {
  await page.click('#sheetB'); eq(await page.isVisible('#sheet'), true, 'open')
  eq(await page.$$eval('#sheet input[data-so]', (c) => c.map((x) => x.checked)), [true, true, true, false, false, false], 'defaults')
  eq(await page.getAttribute('#sheetPage svg', 'data-scale'), '50', 'scale'); eq((await page.textContent('#sheetPage #sheetTitle')).includes('Scale 1:50'), true, 'title block')
} },
{ name: 'sheet:toggles', fn: async (page) => {
  await page.click('#sheetB'); await page.uncheck('#sheet input[data-so="cast"]')
  eq(await cnt(page, '#sheetPage [data-sym="actor"]'), 0, 'no cast'); await page.check('#sheet input[data-so="cams"]')
  eq(await cnt(page, '#sheetPage [data-sym="camera"]'), 1, 'cameras'); eq((await page.textContent('#sheetLegend')).includes('Camera · 24 mm'), true, 'legend row')
} },
{ name: 'sheet:png', fn: async (page) => {
  eq(await page.evaluate(async () => { const b = await window.__fp.sheetPng({ paper: 'A4', set: true, cast: true, dims: true }); return b }), { type: 'image/png', w: 1782, h: 1260 }, 'A4 at 6 px/mm')
} },
{ name: 'sheet:print-css', fn: async (page) => {
  eq(await page.evaluate(() => [...document.styleSheets].some((s) => [...s.cssRules].some((r) => r.media && 'print' === r.media.mediaText && /#app/.test(r.cssText)))), true, 'print hides the app')
} },
```

  Legend camera rows read `"<label> · <shot> · <lens> mm"`, leaving out the shot when there is none.
- [ ] **Step 2: Run** `node .claude/skills/floor-plan/check-editor.mjs sheet`. Expected: 4 FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the full suite. Expected: `77/77 passed`.
- [ ] **Step 5: Stage.**

### Task 13: 3D view

**Files:**
- Modify:
  - `src/view3d.js`;
  - `src/panels.js` (the mode switch);
  - `editor.html` (`<canvas id="v3d">` in `#stage`, with `#lensInfo`, `#lensScrub` and `#lensCam` hidden until Task 14);
  - `checks/lib.mjs` (`launch` passes `args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader']`).
- Create: `checks/view3d.mjs`.

**Interfaces:**
- Produces:
  - `loadThree(): Promise<THREE>`, cached and imported from a blob of `#three-src`.
  - `setMode(m)`: saves `V.mode`, shows `#svg` or `#v3d`, and rebuilds.
  - `build3d()`, per the spec's 3D section, uses `wallPieces3d(wall, openings)` (the same gaps as the converter's cuts).
  - Every mesh's `userData.kind` is one of `"wall", "floor", "piece", "cast", "camera"`.
  - The renderer runs with `preserveDrawingBuffer: true`.
  - `changed()` calls `schedule3d()`, which rebuilds after 100 ms when the mode isn't plan.
  - `__fp.view3d = {mode(), setMode(m), info()}`. `info()` returns `{meshes, walls, pieces, cast, cameras, fov, pos}`, counting meshes by kind (cameras count bodies only).

- [ ] **Step 1: Write the failing checks** in `checks/view3d.mjs`:

```js
const info = (page) => page.evaluate(() => window.__fp.view3d.info())
{ name: 'view3d:switch', fn: async (page) => {
  await page.click('#modeSw [data-mode="3d"]'); await page.waitForFunction(() => window.__fp.view3d.info().meshes > 0)
  eq([await page.isVisible('#svg'), await page.isVisible('#v3d')], [false, true], 'canvas shown')
  const i = await info(page); eq([i.walls, i.pieces, i.cast, i.cameras], [4, 1, 2, 1], 'counts')
} },
{ name: 'view3d:door-gap-and-rebuild', fn: async (page) => {
  await page.evaluate(() => window.__fp.view3d.setMode('3d')); await page.waitForFunction(() => window.__fp.view3d.info().meshes > 0)
  await page.evaluate(() => window.__fp.place('door', 0, 3)); await page.waitForTimeout(200); eq((await info(page)).walls, 6, 'south wall split + lintel')
  await page.evaluate(() => { window.__fp.select(window.__fp.S.items.find((i) => 'Table' === i.label).id) }); await page.keyboard.press('Delete'); await page.waitForTimeout(200)
  eq((await info(page)).pieces, 0, 'rebuilt')
} },
{ name: 'view3d:pixels', fn: async (page) => {
  await page.evaluate(() => window.__fp.view3d.setMode('3d')); await page.waitForFunction(() => window.__fp.view3d.info().meshes > 0); await page.waitForTimeout(100)
  const lit = await page.evaluate(() => { const c = document.getElementById('v3d'), g = c.getContext('webgl2') || c.getContext('webgl'); const px = new Uint8Array(c.width * c.height * 4); g.readPixels(0, 0, c.width, c.height, g.RGBA, g.UNSIGNED_BYTE, px); let n = 0; for (let i = 0; i < px.length; i += 4) if (px[i] + px[i + 1] + px[i + 2] > 60) ++n; return n })
  eq(lit > 1000, true, 'drew something: ' + lit)
} },
{ name: 'view3d:empty-plan', fn: async (page) => {
  await page.click('#exportB'); await page.click('#stClear'); await page.evaluate(() => window.__fp.view3d.setMode('3d')); await page.waitForTimeout(300)
  eq((await info(page)).walls, 0, 'no walls, no error')
} },
```

- [ ] **Step 2: Run** `node .claude/skills/floor-plan/check-editor.mjs view3d`. Expected: 4 FAIL.
- [ ] **Step 3: Implement.** Port a minimal orbit (drag, Shift/right-drag, wheel) inside `view3d.js`; three's `OrbitControls` is not in the module build.
- [ ] **Step 4: Run** the full suite. Expected: `81/81 passed`.
- [ ] **Step 5: Stage.**

### Task 14: Lens view

**Files:** Modify `src/view3d.js` and `src/panels.js` (`#lensCam` select in the hint, `#lensScrub`, `#lensInfo`). Add checks to `checks/view3d.mjs`.

**Interfaces:**
- Produces:
  - `lensPose(cam, s): {x, y, z, rot, tilt}`: `s` = 0 is `moveStart`, `s` = 1 is the end pose. Rails and pans interpolate linearly. Arcs interpolate the angle about the aimed item.
  - `vfovDeg(cam) = 2·atan(usedH / (2·lens))·180/π`.
  - The letterbox sizes the canvas to the camera aspect inside the stage.
  - `#lensInfo` = `"<label> · <shot> · <lens> mm · <Sensor name> · <aspect>"`, leaving out the shot when there is none.
  - With no drawn camera it shows `#lensEmpty` reading "No camera to look through".
  - `__fp.view3d.info()` gains `fov` and `pos` in Lens mode.

- [ ] **Step 1: Write the failing checks:**

```js
{ name: 'lens:camera', fn: async (page) => {
  await page.evaluate(() => window.__fp.view3d.setMode('lens')); await page.waitForFunction(() => window.__fp.view3d.info().meshes > 0)
  const i = await info(page); near(i.fov, 32.52, 0.05, 'vfov 24mm s35 16:9'); eq(i.pos, [0, 1.6, 2], 'pos')
  eq(await page.textContent('#lensInfo'), 'Camera · 24 mm · Super 35 · 16:9', 'overlay')
  const r = await page.evaluate(() => { const c = document.getElementById('v3d'); return c.clientWidth / c.clientHeight }); near(r, 16 / 9, 0.02, 'letterbox')
} },
{ name: 'lens:scrub', fn: async (page) => {
  await page.evaluate(() => { const c = window.__fp.cams()[0]; window.__fp.setProp(c.id, 'move', 'dolly-in'); window.__fp.setProp(c.id, 'moveDist', 1); window.__fp.view3d.setMode('lens') })
  await page.waitForFunction(() => window.__fp.view3d.info().meshes > 0)
  await page.fill('#lensScrub', '0'); await page.dispatchEvent('#lensScrub', 'input'); eq((await info(page)).pos, [0, 1.6, 3], 'start')
  await page.fill('#lensScrub', '100'); await page.dispatchEvent('#lensScrub', 'input'); eq((await info(page)).pos, [0, 1.6, 2], 'end')
} },
{ name: 'lens:no-camera', fn: async (page) => {
  await page.evaluate(() => { window.__fp.act('removeAll'); window.__fp.view3d.setMode('lens') }); await page.waitForTimeout(300)
  eq(await page.isVisible('#lensEmpty'), true, 'empty state')
} },
```

- [ ] **Step 2: Run** `node .claude/skills/floor-plan/check-editor.mjs lens`. Expected: 3 FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the full suite. Expected: `84/84 passed`.
- [ ] **Step 5: Stage.**

### Task 15: Skill notes, MODIFICATIONS and demo

**Files:** Modify `.claude/skills/floor-plan/SKILL.md` and `MODIFICATIONS.md`. Re-bake the demo on this session's canvas (`.maestro/floorplan-demo/floorplan-config.json`, not staged).

**Interfaces:**
- Consumes: the converter plan's `apply_floor_plan` and `get_floor_plan`.

- [ ] **Step 1: Update SKILL.md.**
  - **Editor description:** the pro tools and keys, the layers, the sheet, and 3D/Lens.
  - **Files:** `src/` parts, `checks/`, and three inlined.
  - **Step 5:** the v2 fields (`wall`, `group`, `color`, `path`, `dims`, `axis`, `rooms`, `wallHeight`, `h`, `shape`, `asset`, `crossesLine`).
  - **Step 6:** build with `apply_floor_plan({plan})` first. It returns warnings to relay to Lior. The hand-build rules stay as the fallback. Use `get_floor_plan()` to hand a Blockout set back to the editor through Load JSON.
  - **Rules:**
    - The sheet is for printing.
    - Hide the Cameras layer for a clean plan.
    - A config can set `cast`, `subtitle`, `drawnBy` and `wallHeight`.
- [ ] **Step 2:** Add a MODIFICATIONS.md bullet under "2026-12-14 · Floor plan drawn by Lior" for the pro editor.
- [ ] **Step 3: Demo.** Add the demo config's `cast` (Mara, Oskar, Guard), a door, a window, Guard's path and an axis. Bake it to this session's canvas as `index.html`. Check it on the real origin with `agent-browser --session blockout-floorplan`:
  - `errors` is empty;
  - switch to 3D, then Lens;
  - open the sheet;
  - take a screenshot;
  - close the session.

  Bake the armory config into the scratchpad and load it with no page error, then delete it.
- [ ] **Step 4: Run** the full suite. Expected: `84/84 passed`.
- [ ] **Step 5: Stage** SKILL.md and MODIFICATIONS.md.
