# Modifications

This distribution is derived from Blockout by Sam Wasserman and retains the
original `LICENSE`, `NOTICE`, credits, and citation metadata.

Frozen upstream base: `6a85105101a0504e38c330b0caae010c957b2321`.

This fork uses the 09 Bo tile for the welcome screen and macOS and Windows app icons.
The compact artwork omits the number and name below 64 px.

Portable desktop work added in 2026, contributed by
**Gumbii Digital** ([github.com/GumbiiDigital](https://github.com/GumbiiDigital)):

- Windows 11 x64 packaging with a per-user NSIS installer and native window chrome.
- Portable project-relative paths, Windows-safe filenames, and cross-platform UI labels.
- Shared platform configuration and FFmpeg discovery with deterministic asset checks.
- Versioned local-control discovery compatible with existing unversioned descriptors.
- Process-tree-aware export cancellation and cross-platform FFmpeg concat files.
- Windows/macOS/Linux CI, packaging provenance, third-party notices, and SBOM generation.

Downstream distributors should append their own branding and behavioral changes
to this file rather than replacing the original attribution.

Every upstream file changed by this port and capable of carrying comments has
a prominent first-lines notice pointing back to this manifest. The following
changed structured/generated files cannot accept comments without invalidating
their format, so this manifest is their file-level change notice:

- `package.json`
- `package-lock.json`
- `tsconfig.json`
- `tsconfig.node.json`

New binary and structured release artifacts are likewise identified here:
`build/icon.ico` and `ASSET_MANIFEST.json`. Patch inputs retain their exact
patch syntax and are documented by path under `third_party/ffmpeg/`.

Changes in this fork (2026):

- `CLAUDE.md` now describes the fork's purpose (blockout clips for
  video-to-video AI models), its target models, and its product priorities.
- MCP tool catalog moved from `mcp/blockout-mcp.mjs` into `mcp/tools.json`
  (one catalog for every transport), with customer-facing titles and
  read-only / destructive annotations; packaged via `electron-builder.yml`.
- Person rig forward kinematics in `src/engine/skeleton.ts` (`personDims`,
  `poseEffectors`, `toWorld`); `buildPerson` in `builders.ts` now takes its
  lengths from `personDims` and names its joint groups (no visual change).
- Shot solver `src/engine/shot.ts` (`solveShot`): shot words (size, subjects,
  over-the-shoulder, side, angle, lens, dutch) → an exact camera pose.
- Live shot marks: `CameraMark.shot` (`types.ts`) is re-solved every frame by
  `src/engine/shot-track.ts`, hooked into `evaluateCamera` (`evaluate.ts`);
  marks without `shot` evaluate exactly as upstream.
- Shot words parser `src/engine/shot-words.ts` (`parseShotWords`):
  "MCU on B, over A's right shoulder, 50mm" → a `ShotSpec`.
- Upstream bug fix (worth reporting upstream): `animatePerson` (`builders.ts`)
  applied the motion library's joint values with mirrored signs on
  shoulderLX/RX, shoulderLZ/RZ, elbowL/R, hipLX/RX, hipLZ/RZ and torsoX, so
  blows, guards and front kicks went toward the character's back, "out" went
  inward and elbows hyperextended. They now follow the `motions.ts` header,
  which is the spec (one direction test per channel in
  `tests/unit/skeleton.test.ts`). kneeL/R, torsoY, torsoZ and headZ were
  already right. headX has no direction in the header: positive now nods the
  chin down. The Inspector's "Pose limbs" sliders are relabelled with their
  direction and arm/leg forward sliders flipped so dragging right means
  forward. Limb poses set with those sliders in older projects flip.
- Upstream bug fix, same family (worth reporting upstream): `animatePerson`'s
  gaits set rotations with the same mirrored signs. The run lean, the crouch
  lean and the elderly stoop (`personDims.baseLean`, `skeleton.ts`, now
  −0.18) leaned backward, `sit` put the thighs behind the body, the talk /
  gesture arm rose behind the head, and walk / jog / run hyperextended the
  elbows. On a body facing −Z they now lean forward, sit with the thighs
  forward, raise the talking arm in front and flex the elbows
  (`tests/unit/gaits.test.ts`).
- Fight move tables `src/engine/fight/moves.ts`: strike impacts (effector,
  time, speed) detected from the motion data by FK, plus defense, reaction
  and alias tables.
- Fight scripts: `FightBeat` / `FightDoc` and `Scene.fights` (`types.ts`;
  `createScene` seeds `[]`, `migrateProject` in `schema.ts` turns a missing or
  malformed value into `[]`), and `src/engine/fight/script.ts` (parse, format
  and a seeded random script).
- Closed-form impact physics `src/engine/fight/physics.ts`: impulse, capture
  point → absorb / stagger / knockdown, pendulum fall time, damped head snap.
- Fight contact solver `src/engine/fight/solve.ts` (`solveFight`): a beat
  script → actor marks where blows meet their target on the impact frame
  (a kick that can't reach lifts the kicker up to 0.5 m; a blocking arm
  reaches the blow); report measured through `ShotEvaluator`. Supporting opt-in mark flag
  `ActorMark.lockFacing` (`types.ts`, `evaluate.ts`): travel keeps the marks'
  facing and the mark's own gait; marks without it evaluate as upstream.
- Shot box: `src/renderer/panels/ShotPanel.tsx` in the camera Inspector
  (`Inspector.tsx`: mounted above Track subject; a shot-framed mark shows a
  note and Release instead of its pose fields), store actions
  `setShotAtTime` / `releaseShot` (`store.ts`), `ShotEvaluator.solveShotAt`
  (`evaluate.ts`), and the `frame_shot` MCP tool (`handler.ts`,
  `mcp/tools.json`; `list_marks` now includes a camera mark's `shot`).
- Fight Director: `src/renderer/panels/FightDirector.tsx` (script box, random
  script, exaggeration, coverage, Stage fight / Apply to 2 selected / Re-solve,
  per-beat report), shown by the Library Choreographer for the Fight routine
  (`Library.tsx`); store actions `stageFight` / `updateFight` /
  `deleteFight` / `armFightPlacement` (`store.ts`; floor placement reuses the
  choreography placement click); MCP tools `list_fight_moves`, `stage_fight`,
  `update_fight`, `get_fight`, `delete_fight`, and `get_state` lists the
  scene's fights (`handler.ts`, `mcp/tools.json`). `spawn_choreography
  kind:'fight'` keeps upstream behaviour.
- Fight coverage `src/engine/fight/coverage.ts` (`fightCoverage`: master,
  punch-in, over-shoulder, follow — live shot marks on one side of the fight
  line; an over-the-shoulder shot with a line side never crosses it,
  `shot.ts`), applied by `stageFight` / `updateFight` / `coverFight`
  (`store.ts`) and the `fight_coverage` MCP tool (`handler.ts`,
  `mcp/tools.json`); documented in `AGENTS.md` and `mcp/README.md`.
- Camera moves and framing honour an explicit subject (`src/engine/framing.ts`,
  `SceneManager.applyCameraMove/applyFraming`, the `apply_camera_move` /
  `apply_framing` tools) and never fall back to a set kit (`env.*`).
- A selected set kit is skipped by camera moves, framing presets, the SHOOT
  size buttons and the Inspector's "built around …" hint while the scene has
  cast (people, vehicles, animals); an explicit id still picks it
  (`framing.ts` `explicit`, `SceneManager.autoFrame`, `Inspector.tsx`). An
  armed placement (asset, sequence, routine, fight) disables the transform
  gizmo and owns the next floor click, so a just-placed set's gizmo can't
  swallow it (`SceneManager.onPointerDown`). Tests:
  `tests/unit/framing-subjects.test.ts`, `tests/e2e/placement.spec.ts`.
- MCP tools `new_scene`, `select_scene`, `select_shot`, `set_lighting`,
  `set_entity_style`, `set_camera_rig`; labelled entities get distinct colours
  from the shared palette `src/engine/palette.ts` (the Inspector swatches now
  read it); `get_state` reports colours, environment, rig and all scenes.
- MCP tools `list_marks`, `update_mark`, `delete_marks`, `apply_motion`,
  `undo`, `redo`, `save_project` (`src/renderer/control/handler.ts`).
- MCP export tools `list_export_profiles`, `export_shot`, `export_frame`,
  `export_contact_sheet`, `export_scene_animatic`; every `export_*` control
  action gets the 600 s timeout (`src/main/control.ts`).
- In-process MCP server over Streamable HTTP (`src/main/mcp-http.ts`) on
  `127.0.0.1:17480` (`BLOCKOUT_MCP_PORT`), started from `src/main/index.ts`
  after the control server, whose `startControlServer` now returns `{ invoke }`.
  New dependencies `@modelcontextprotocol/sdk` and `zod` (`package.json`).
- Packaged builds no longer register that HTTP server with the `claude`,
  `codex` and `copilot` CLIs: it was added at user scope, so every session in
  every project loaded Blockout's tools. `src/main/cli-registration.ts` and its
  test are gone; `mcp/README.md` gives the manual `mcp add` commands.
- A titlebar **Clara** button (`src/renderer/panels/ClaraButton.tsx`, mounted
  in `App.tsx`, `.clara-pulse` in `styles.css`) docks the separately installed
  Clara assistant via `@2dl/clara-client` 0.1.0 (vendored as
  `vendor/2dl-clara-client-0.1.0.tgz`); controller `src/main/clara.ts`, IPC in
  `src/main/index.ts`, `window.blockout.clara` in `src/preload/index.ts`,
  shared types `src/shared/clara-types.ts`.
  Its label is accompanied by the compact mint Cl tile from 2DLogic's
  Maestro repository (`build/clara/icon-compact.svg`), copied unchanged to
  `src/renderer/assets/clara-compact.svg` and pinned in `ASSET_MANIFEST.json`.
- While Clara is attaching or docked, the controller lowers the window's
  minimum width from 1100 to Clara's 480 DIP host minimum and restores it
  afterwards (`src/main/clara.ts`); otherwise Electron clamped the host and
  Clara covered its right edge, including the Close Clara button.
- Narrow layout beside Clara: below 1000 px (`NARROW_MAX_WIDTH`,
  `src/renderer/layout/narrow.tsx`) the viewport takes the full width, the
  side panels (Scenes & Library, Inspector) become overlays opened from two
  titlebar toggles (the left one closes when a placement starts), the
  titlebar stays on one line (brand hidden, name ellipsized, "?" for Help)
  and Deliver's panel narrows to `clamp(280px, 40vw, 380px)`. Wired in
  `App.tsx`; rules in `src/renderer/narrow.css`, imported from `styles.css`
  and scoped to `.app.narrow`. e2e: `tests/e2e/narrow-layout.spec.ts`.
- `playwright.config.ts` defaults `BLOCKOUT_MCP_PORT` to `0`, so e2e runs put
  the HTTP MCP server on a free port instead of `17480`.
- While an export runs, the control handler refuses every action except
  `get_*`, `list_*`, `screenshot` and `export_*` with "An export is already
  running." (`src/renderer/control/handler.ts`), instead of reporting success
  for an edit the store refused.
- Upstream fix: the extra outlines of a multi-selection no longer leak into
  exports. `SceneManager` hides every selection box (`hideSelectionBoxes`) in
  `renderFrameAt`, the live shot preview and the top-down diagram.
- Upstream fix: the top-down blocking diagram (`stills/*_topdown.png`) no
  longer shows the transform gizmo or the selection tint
  (`SceneManager.renderTopDown`).
- Held weapons: `src/engine/weapons.ts` (weapon catalog with grip, tip, aim
  and support points; the rig's hand frame, position and orientation, from
  `personDims` + joints; left/right holds; idle hold poses; closed-form arm
  IK), `Entity.heldBy` and the `weapons` category (`types.ts`), and ten new
  weapon assets (`assets.ts`; `prop.sword` and `prop.baseballBat` are
  holdable too). `migrateProject` (`schema.ts`) drops dangling or impossible
  holds; `ShotEvaluator.evaluate` (`evaluate.ts`) calls `applyHolds` after
  marriages: holders blend in idle hold poses, the off hand of a two-handed
  weapon reaches it, and held weapons' states sit in the hand. Scenes without
  held weapons evaluate exactly as before.
- Held weapons in the viewport: grey-box weapon models
  (`src/renderer/viewport/weapon-builders.ts`, dispatched from `buildAsset` in
  `builders.ts`), and `src/renderer/viewport/hold.ts` (a held weapon's world
  matrix from the rig's elbow / shoulder groups; holding arms don't swing in
  walk / jog / run). `SceneManager` follows the hand every frame
  (`applyHeldWeapons`, after marriages), rebuilds a weapon's visual when it is
  picked up or dropped, keeps its label above the grip, and gives a held
  weapon no gizmo.
- Held weapons in the editor: store actions `holdWeapon`, `spawnHeldWeapon`
  and `dropWeapon` (`store.ts`; a weapon set down stands where the hand was),
  and every entity delete (`handler.ts`, `Inspector.tsx`, `SceneManager.ts`)
  sets the deleted people's weapons down first (`releaseHeldBy`). The
  Inspector shows "Held by / Hold in / Drop" on a weapon and "Weapons / Arm
  with…" on a person; the Library has a Weapons group. `generatePrompt`
  (`prompt.ts`) names a held weapon with its colour, holder and hand ("a
  sword (the green shape) in A's right hand") and no longer prints `("")` for
  a label without text. Idle blades and shafts hold at low ready, tip forward
  and down.
- Held-weapon MCP tools `list_weapons`, `hold_weapon` and `drop_weapon`
  (`mcp/tools.json`, `handler.ts`); `get_state` shows each weapon's `heldBy`
  and reports a held weapon at its grip at the playhead. `delete_entity` reads
  "Remove a person or object" on approval cards, and `export_frame` defaults
  to no labels, like the exported clip.
- Held-weapon e2e (`tests/e2e/weapons.spec.ts`): the rendered sword tip
  matches the engine tip through `sword-slash-combo`, a mid-swing frame
  renders byte-identically, and an export names the sword in the prompt. The
  spear and staff rest as a one-handed carry (`restOneHanded` in
  `weapons.ts`); the off hand takes the shaft as the arm leaves rest.
- Weapon fights: `FighterInput.weapons` (`fight/solve.ts`, additive; unarmed
  fighters solve exactly as before). Blows from an armed hand land with the
  weapon, blocks meet the defender's blade or shield, one-hand weapon moves
  mirror onto the weapon hand, and gun beats (`SHOT_MOVES`, `shotImpacts`,
  `listShotMoves` in `fight/moves.ts`) aim the barrel line through the target
  with the reaction on the shot frame. Script words `sword slash`, `slash`,
  `swing`, `thrust`, `stab`, `lunge`, `shoot`, `fire` (`moves.ts`,
  `script.ts`). `weapons.ts` gains `holdJoints` (shared by `applyHolds` and the
  solver) and `weaponContact`. The store feeds held weapons to the solver
  (`fighterInput`), `stageFight` / `stage_fight` take `weapons`, and the Fight
  Director has a Weapons (A / B) choice (`FightDirector.tsx`).
- Studio mannequins `person.mannequinMale` / `person.mannequinFemale`
  (`assets.ts`): procedural sculpted bodies in the look of a game-engine
  mannequin (`src/renderer/viewport/mannequin-mesh.ts`: lofted muscle volumes,
  panel seams on the chest, abdomen and spine, darker recessed joints, a
  plastic Phong sheen; ≤ 8k triangles each), built by `buildMannequin` in
  `builders.ts` on the same named joint groups and `animatePerson` as
  `buildPerson`; Library thumbs (`Library.tsx`). `personDims`
  (`skeleton.ts`) gains `shoulderX` / `hipX` (classic values unchanged) and
  anatomical mannequin proportions whose head top lands at the catalog
  height. The Fight Director gains a Bodies select (Classic / Mannequin) that
  stages a fight with a male A and a female B (`FightDirector.tsx`). Tests:
  `tests/unit/mannequin.test.ts`, `tests/e2e/mannequin.spec.ts`.
- Hit power (`fight/physics.ts`, `fight/moves.ts`, `fight/solve.ts`,
  `weapons.ts`): each strike's impacts carry a nominal peak speed
  (`STRIKE_SPEED`: jab 5.5 m/s, cross 9, hook 10, roundhouse 12, …) instead
  of the keyframe average; the limb's effective mass scales with the
  attacker's body mass; a held weapon adds its mass (`WeaponSpec.mass`), half
  a hand for a two-hander's off hand, and a swing's leverage
  `(arm + reach) / arm` (`weaponHeft`); a guard takes half the blow (was
  0.35×); `grapple-shove` and `takedown-lunge` are whole-body moves; a stagger
  stumbles `0.25 + 2·(capture − foot)` m, and a guarded stagger rocks the
  defender back behind its guard. Jabs absorb, power punches and front kicks
  stagger, roundhouses and bat / axe / staff hits knock down, so punch-in
  coverage pushes in on the hits that matter. Tests:
  `tests/unit/fight-tune.test.ts`.
- Shouldered rifle aim: `src/engine/motions-fork.ts` holds fork motion
  presets, joined onto `MOTION_PRESETS` by one spread at the end of
  `motions.ts`; its `rifle-aim-fire` is low ready → mount (stock in the
  shoulder, elbow down, head down on the stock, support hand on the
  fore-end) → aim hold → shot → recoil → back on target → low ready. Long
  guns gain a `stock` point (`weapons.ts`) and the shoulder mount turns the
  gun so the stock, not the grip line, points at the shoulder, keeping it
  upright (world up leads, the thumb breaks ties); the rifle's and shotgun's
  support points moved back along the fore-end / pump (−0.24 → −0.17 /
  −0.18) so the support arm reaches without twisting the body. Gun beats
  play the gun's own aim (`gunAimMove` in `fight/moves.ts`): rifle and
  shotgun shoulder it, the pistol keeps `pistol-aim-fire`, a left-hand gun
  plays it mirrored; `list_fight_moves` lists each shot's `guns`
  (`handler.ts`, `mcp/tools.json`). Tests: `tests/unit/rifle-aim.test.ts`.
- MiniMax H3 Max export profile: `minimax-h3-max` in `BUILTIN_PROFILES`
  (`src/engine/profiles.ts`; 1080p, 24 fps, ≤ 15 s) with three optional
  profile fields no upstream profile sets: `maxFileMB` (H3: 50),
  `maxPromptChars` (H3: 2000) and `promptStyle: 'previs'` (the prompt ends
  with the profile's own `adherenceClause`). `src/engine/profile-limits.ts`:
  `encoderMaxKbps` turns the file cap into a libx264 ceiling (`-maxrate` /
  `-bufsize`, capped CRF; worst case `maxrate × (duration + 2 s)` stays under
  90 % of the cap), passed through `exportBegin` (`exporter.ts`,
  `preload/index.ts`, `main/index.ts`; other profiles' encodes unchanged);
  `profileWarnings` (duration over `maxDuration`, an aspect the model doesn't
  list) replaces Deliver's single over-cap chip (`DeliverPanel.tsx`) and is
  returned as `warnings` by `export_shot`; `list_export_profiles` adds the
  caps and `attachHint` (`handler.ts`, `mcp/tools.json`). Tests:
  `tests/unit/profiles-h3.test.ts`, `tests/e2e/export-h3.spec.ts`.
- Prompt scene sections: `src/engine/prompt-scene.ts` (`describeShot`,
  `composePrompt`) hooked into `generatePrompt` (`prompt.ts`). Every profile's
  prompt opens with a proxy map (one line per visible subject: rendered
  colour, shape and label → what it is, with held weapons; unlabelled
  look-alikes share a counted line, "The 8 grey figures are 4 men and 4
  women."), then the action in time order (the same move by several
  subjects at once is one sentence)
  (Fight Director beats re-solved for each blow's outcome, motion-library
  moves recognised from the marks' joints, travel between marks with gait and
  screen direction, two runners on one line as a chase), then the camera
  (live shot words, else the overall move once: rig, travel and lens change,
  never per-leg pans, per upstream's v5 prompt rule),
  then upstream's look / setting lines and directive; image profiles get the
  proxy map only. The proxy map replaces upstream's `Subjects:` line when it
  has something to say, and then the directive calls the shapes placeholders
  for the subjects named above instead of "grey figures" (labelled shapes
  are tinted). Each section is trimmed to the profile's `maxPromptChars`
  (default 1500). Tests: `tests/unit/prompt-scene.test.ts`.
- Over-the-shoulder solve (`src/engine/shot.ts`, `placeOts`): the named
  shoulder joint is pinned at NDC x = ±0.7 on A's side of the frame and the
  subject's eyes on the far third line (head-top on the size's fill line),
  solved exactly from the two rays; the shoulder's height in frame keeps the
  camera on A's eye line (−0.8…0.5). With a lens the size sets the distance,
  without one the camera sits 0.6 m from the shoulder and the lens is solved;
  when both can't hold (camera would pass A, or a wide size on a long lens
  would swing it more than 40° off the A–B axis) the composition wins and
  `achievedSize` reports the size. Long lenses no longer lose A's shoulder.
  Tests: `tests/unit/shot.test.ts`.
- Over-the-shoulder angle and eye line (qa-clara bugs 4, 5; `shot.ts`): the
  eyes sit as near the upper third as the size allows (head-top no higher
  than the fill line, the size's visible region inside the frame); `angle`
  sets the camera height the shoulder bisection aims for (high above A's
  head, low at A's chest, ground near the floor, overhead = high) and backs
  the camera off up to 4× when it can't get there — with a lens the frame
  loosens, without one the lens lengthens and the size holds. `frame_shot`'s
  text says what an OTS honours. Tests: `tests/unit/shot.test.ts`.
- Rotation wording (qa-clara bug 1; `mcp/tools.json`, `handler.ts`
  conventions, `AGENTS.md`, `mcp/README.md`): `panDeg` / `rotationDeg` /
  `headingDeg` turn counter-clockwise seen from above (90 faces −X), as the
  code always did; upstream's text said clockwise. Test:
  `tests/e2e/mcp-gaps.spec.ts` (a +90 camera and person face −X).
- Delete card (qa-clara bug 7; `src/main/clara.ts`, `mcp/tools.json`):
  `delete_entity` takes an optional display `name` and the Clara attach
  options pass `tools: { delete_entity: { label: 'Remove {name}' } }`, so the
  approval card reads "Remove the spear?". Test:
  `tests/unit/clara-controller.test.ts`.
- Shot panel subjects and export names (qa-export B7, B11): the Shot box's
  Subject / Over lists come from `framingCandidates` (`shot.ts`: no set kits;
  people first, then vehicles, animals and the rest), so a set placed first is
  never the default subject (`ShotPanel.tsx`); `exporter.ts` `freshPath` gives
  a repeat export name within one second a -2, -3… suffix (frames, contact
  sheets, animatics, packages) instead of overwriting. Tests:
  `tests/unit/shot.test.ts`, `tests/e2e/mcp-gaps.spec.ts`.
- Shot marks over MCP (`handler.ts`, `mcp/tools.json`): `get_state` camera
  marks carry `shot`; `update_mark` refuses pose edits on a shot-words mark
  with an error that names `release: true` and `frame_shot`, and
  `release: true` freezes the solved framing, drops the words and applies the
  edits in one undo step. Tests: `tests/e2e/fight-camera.spec.ts`.
- MCP polish (`handler.ts`, `mcp/tools.json`, `exporter.ts`): stale-id errors
  of `delete_entity`, `snap_to_ground`, `set_track_subject`,
  `apply_action_preset` and `add_actor_mark` name `get_state`;
  `set_entity_style` clamps `heightScale` / `build` to the rig's 0.8–1.2 /
  0.8–1.3 for people and doesn't store them for other assets (the result's
  `notes` say so); the contact sheet and the scene animatic are timestamped
  (`contact-sheet-<stamp>.png`, `animatic-<stamp>.mp4`) like `export_shot`, so
  re-exports never overwrite. Tests: `tests/e2e/mcp-gaps.spec.ts` (also a
  tool call before a project is open → `isError` "No project open").
- Fights follow the shot's timing (`store.ts` `refightShot`, hooked into
  `set_shot` in `handler.ts`, the Timeline's fps / duration and the
  Inspector's duration): an fps or duration change re-solves every fight
  whose marks are in the shot's take inside the same mutate (one undo step),
  so impacts sit on the new frame grid and beats past a shorter end drop out
  with a warning (they stay in the fight and come back when the shot is long
  enough); a camera that is still the fight's coverage is re-covered.
  `set_shot` returns the re-solved fights' warnings. Tests:
  `tests/unit/fight-resolve.test.ts`, `tests/e2e/fight-camera.spec.ts`.
- One fight system for two people (`store.ts`): a two-person `kind: 'fight'`
  routine (`spawnChoreography` / `choreographEntities`, so MCP
  `spawn_choreography` / `choreograph_entities`) and a 2-performer Sequences
  fight (`spawnSequence`, MCP `spawn_sequence`) go through `stageFight` with a
  seeded `randomFightScript` (style → move pool, ending `finish` → KO) and
  return `fightId`; bigger crowds keep the upstream brawl. The three tool
  descriptions point to `stage_fight`, and the Library's Sequences panel
  says which fights land (`Library.tsx`). Tests:
  `tests/unit/fight-routing.test.ts`.
- Fights keep clear of set props: `src/engine/fight/obstacles.ts` (oriented
  floor boxes, `clearRun`, `pathCrossings`, `clearShift`) and
  `src/renderer/fight-obstacles.ts` (footprints of every static non-person
  entity read off its built geometry in the 0.2–1.7 m band, kits piece by
  piece, cached per asset). `solveFight` takes `{ obstacles, paths }`
  (`solve.ts`): a stagger, guarded push-back or knockdown slide (with the
  fallen body's length) stops at the first prop, every evaluated path that
  still runs into one is warned about, and the solution carries the sampled
  paths. The store solves every fight with the scene's props
  (`solveInScene`, also used by the Fight Director's live report and
  `get_fight`, which now counts held weapons too); a fight that spawns its
  fighters moves up to 3 m to the nearest clear spot and says so. Tests:
  `tests/unit/fight-obstacles.test.ts`, `tests/unit/fight-props-store.test.ts`.
- `stage_fight` takes `assets: [A, B]` (person asset ids, e.g. the
  mannequins) and `labels: [A, B]` for the fighters it spawns (not with
  `fighterIds`; the script may use the labels) (`handler.ts`,
  `mcp/tools.json`). Tests: `tests/e2e/mannequin.spec.ts`.
- Fight coverage keeps weapons and falls in frame (`src/engine/fight/coverage.ts`,
  `fightCoverage(…, { reach })`; the store passes each fighter's longest held
  weapon, grip to tip): an over-shoulder beat with a weapon or a knockdown /
  KO becomes a two-shot on the camera's side of the line (FS; WS for a
  sword, katana, spear or long gun, and for a fall), since a shoulder a metre
  from the defender can't frame more than an MCU over it (punch-in and
  follow: see "Fight coverage shows the blow" below).
  `get_fight` re-solves with the store's `solveInScene`, so its report
  matches `stage_fight`'s (held guns and blades were ignored). Tests:
  `tests/unit/fight-coverage.test.ts`, `tests/unit/fight-tune.test.ts`,
  `tests/unit/fight-props-store.test.ts`, `tests/e2e/fight-camera.spec.ts`.
- Fight moves play fork replacements under their upstream ids
  (`FORK_REPLACEMENTS` / `fightMotion` in `src/engine/fight/moves.ts`, one
  lookup in `solve.ts`; upstream motion data untouched): `haymaker-swing` and
  `elbow-strike-across` twist the torso as the `motions.ts` header says, so
  the wind-up turns the striking shoulder back and the blow lands after it;
  `sword-slash-two-hand` keeps both hands on the grip (≤ 0.1 m apart on every
  body) and turns into each slash (`src/engine/motions-fork.ts`). Tests:
  `tests/unit/fight-moves.test.ts`.
- Shields face the threat: `shield-block-face` / `shield-brace-face` replace
  `shield-block` / `shield-brace` in the library, and a shield holder blocks
  and parries with `shield-block-face` / `shield-block-high` (`SHIELD_BLOCK`),
  mirrored for a right-hand shield, takes the blow on the shield and doesn't
  reach for it (that turned the face away) (`motions-fork.ts`, `moves.ts`,
  `solve.ts`). A stooped body raises its shield arm by its stoop
  (`holdJoints`). Tests: `tests/unit/fight-weapons.test.ts`.
- Shouldered long guns on every body: `holdJoints` retargets the gun arm of
  any body but the reference man to his barrel pitch, yaw and length of pull
  for the same joints (the elderly aimed 12.6° low); the off hand slides back
  along the gun to the farthest point it can reach (`supportReach`, at most
  halfway to the grip), and a child also pulls the gun back until it reaches;
  a gun beat's report says when the hand slid more than 3 cm
  (`src/engine/weapons.ts`, `solve.ts`). Tests: `tests/unit/rifle-aim.test.ts`
  (man, woman, both mannequins, child, elderly).
- The bow fires in fights: `shoot` / `fire` with a held bow plays
  `bow-draw-loose`, shot on its loose keyframe from the bow hand (mirrored for
  a right-hand bow), aimed along the arrow (`SHOT_MOVES`, `gunAimMove`,
  `shotHand`, `shotImpacts` in `moves.ts`; `solve.ts`). Tests:
  `tests/unit/fight-weapons.test.ts`.
- Fight script echoes: a shot beat is written back as `shoot` (it plays the
  held gun's or bow's own aim whichever shot was named; `formatFightScript`
  in `src/engine/fight/script.ts`, the beat labels in `solve.ts`), and each
  beat report names the motion it played (`plays`). The catalog lists the
  spinning backfist once: `spinning-back-fist` is an alias of
  `spinning-backfist` (`DUPLICATE_MOVES` in `moves.ts`; saved fights with the
  old id play the kept move). Tests: `tests/unit/fight-weapons.test.ts`,
  `tests/unit/fight-moves.test.ts`.
- `apply_motion` mirrors a weapon motion onto a left-hand weapon (and a bow
  or shield motion onto a right-hand one) when the performer's weapon for it
  is only in the other hand, as fights already did (`mirrorForHeld` /
  `mirrorForHolder` in `src/engine/fight/moves.ts`; a hook in the store's
  `applyMotionToEntities`). Unheld weapons rest on the floor: one table
  (`weaponRestLift` in `src/engine/weapons.ts`) lifts each model's spec
  points and its built geometry (`onFloor` in `weapon-builders.ts`, applied
  to `prop.sword` too in `builders.ts`); the bow, rifle and shotgun catalog
  heights match the lifted models (`assets.ts`). Tests:
  `tests/unit/weapon-motions.test.ts`.
- A two-hand-grip fight move (`sword-slash-combo`, `TWO_HAND_GRIP` /
  `gripPitch` in `moves.ts`, one call in `solve.ts`) pitches both arms alike
  when the solver aims a blow, so the off hand stays on the grip; the shield
  motions stand in a short lunge (`motions-fork.ts`). Tests:
  `tests/unit/fight-weapons.test.ts`.
- The Fight Director's camera coverage defaults to Master for a new fight
  (`FightDirector.tsx`), so one click stages a fight with a camera; a staged
  fight keeps its own setting. Test: `tests/e2e/fight-camera.spec.ts`.
- A staged fight fits its shot (`store.ts` `stageFight` / `updateFight`): when
  the shot is too short for a beat (the solver would drop it), the shot grows
  to the fight's end + 0.5 s (≤ 60 s) in the same undo step, re-solves the
  shot's other fights for it, and says so in the report, so the example
  script's four beats all play in the default 5 s shot; a fight whose beats
  all play leaves the shot alone. The Choreographer keeps its routine (Fight) when the
  Library remounts (`Library.tsx`). Tests: `tests/unit/fight-resolve.test.ts`,
  `tests/e2e/fight-camera.spec.ts`.
- Fight coverage shows the blow (`coverage.ts`): punch-in pushes in sized to
  the target (head MCU, body MS, legs FS; with weapons to an MS two-shot,
  which holds the weapon and the target, so weapons don't cancel the
  push-in), a fall is a WS two-shot held to the next beat so both fighters
  stay whole, and its two-shot holds a blow to the legs; over-the-shoulder sizes to the target and sits high
  (`angle: 'high'`) so the attacker's guard stays under the defender's face,
  with legs blows as two-shots; follow is a handheld two-shot led by the
  attacker (WS on a fall), so the defender stays in frame. Tests:
  `tests/unit/fight-coverage.test.ts`, `tests/unit/fight-tune.test.ts`.
- Floor contact for people (new `src/engine/floor.ts`): a surface proxy on
  the FK bones (`poseFrames`, now exported from `skeleton.ts`; capsules and
  boxes for the classic people, rings from the section tables for the
  mannequins, within 5 mm of the rendered meshes on every library keyframe)
  gives the lowest point of a posed body. Tests: `tests/unit/floor.test.ts`.
- Gaits stand on the floor (`animatePerson` in `builders.ts`): crouch on the
  balls of the feet (it sank the toes 11–14 cm), sit with the hips at shin
  height so the soles rest on the floor on every body (the fixed 0.45 m seat
  floated or sank them), lie flat with no stoop (the elderly torso sank 9 cm),
  fall grounded; walk is a stance + swing cycle that keeps the lowest foot
  on the floor at every phase. Jog and run plant each foot for a contact
  length solved by leg IK so the planted ankle moves back exactly as fast as
  the body travels (no slide), then kick the heel up, drive the knee high and
  fly briefly (feet at most 4 cm / 6.5 cm off the floor), with a 10° lean
  (run) and bent arms; a held run mark stands (the run used to float its feet
  0.5 m in a split leap). Tests: `tests/unit/gait-floor.test.ts`.
- Library motions reach the floor and never sink below it: upstream
  `playMotion` / `playLooped` (`choreography.ts`) and `appendMotion`
  (`sequences.ts`, the `apply_motion` path) clamped the root at y ≥ 0, so 24
  presets floated (sit-down 0.3–0.7 m, kneel, crawl, falls), and 48 more fold
  the legs with no drop at all. Now a keyframe that doesn't lift the body
  rests its lowest point on the performer's floor and a lifted one keeps its
  height unless a part would sink (`motionRootY`), with the performer's own
  body (`choreographMotion` / `buildRoutine` take it; the store passes it).
  Motion-playback marks carry `ActorMark.posedMove` (`types.ts`): on a leg
  between two of them the evaluator keeps the facing and the stand gait (it
  played a walk cycle under the motion and turned toward vertical or backward
  moves) and moves the body's lowest point in a straight line between
  keyframes (`posedMoveY` in `evaluate.ts`), so nothing dips through the
  floor mid-motion. Travel legs (chase paths, formation walks, legs into or
  out of a motion) and Fight Director marks behave as upstream. Tests:
  `tests/unit/motion-floor.test.ts`.
- Fighters stay on the floor (qa-fight bugs 2, 3; `src/engine/fight/ground.ts`,
  hooks in `fight/solve.ts`): every Fight Director mark rests the posed body's
  lowest point (`floor.ts`) on the fighter's floor, plus the reported kick
  lift, in place of the motions' authored root drops. Crouching and lunging
  moves (low sweep 34 cm, tackle 32, takedown 43, a duck 34) no longer float,
  a get-up after a knockdown no longer pushes the legs 35–47 cm through the
  floor, and the guard's 3 cm sink is gone; where the pose between two marks
  would float or sink more than 1.5 cm, a grounded mark is inserted (within
  the 400-mark cap). Tests: `tests/unit/fight-ground.test.ts`.
- Body blows land on the body surface (qa-fight bugs 9, 4;
  `src/engine/fight/contact.ts`, `fightTarget` in `fight/solve.ts`): a fist,
  elbow, knee, foot or weapon aimed at the body ends where the line from the
  torso axis toward the attacker leaves the torso — the classic capsule (an
  8-sided lathe) or the mannequins' sculpted torso (the section tables of
  `mannequin-mesh.ts`, copied; checked against the built meshes within
  1.5 mm). They used to end 6–7 cm inside. Body kicks aim at the midsection
  (0.3 of the torso, between the belt and the lower ribs) instead of the
  chest. Tests: `tests/unit/fight-contact.test.ts`; the fork tests
  `fight-solve` / `fight-weapons` aim at the same surface.
- Body and legs misses miss (qa-fight bug 5; `bodyClearance` in
  `fight/contact.ts`, the avoid step in `fight/solve.ts`): a miss, slip or
  duck on a body or legs target used to land (a body hook "miss" ended 7 cm
  inside the torso; only the head was cleared). The defender now steps back
  from the blow, or aside, until it clears the whole body (torso surface,
  head, pelvis, arms, legs, feet) by ≥ 10 cm, and the report's clearance is
  that distance. Head slips and ducks are unchanged.
- Reach (qa-fight bugs 8, 4): a blow that still misses after the solve, or a
  body or legs kick that would lift the kicker, is solved again with the
  limbs' pitch ranges 1.8× wider, which brings the attacker in closer (spacing
  rules still hold); the better solve wins. The man's side kick to the
  woman's head lands (it was 24.8 cm off), the woman's body side kick on the
  man stays on the floor (it lifted her 45 cm), and the elbow-strike up to a
  taller head comes within 7 cm (classic, was 21) / 3.3 cm (mannequins, was
  17) and keeps its warning. Head kicks keep their lift. Tests:
  `tests/unit/fight-contact.test.ts`.
- A knockdown on a fight's last beat stays down, like a KO (`fight/solve.ts`):
  the fighter used to walk from the floor straight back to guard with no
  get-up, sinking the walking legs 21–36 cm through the floor. Tests:
  `tests/unit/fight-ground.test.ts`.
- Tool docs (`mcp/README.md`, `AGENTS.md`, `README.md`): both tool tables
  list all 62 tools of `mcp/tools.json` with their current params (the 18
  scene / lighting / rig / marks / history / export tools in
  `mcp/README.md`; the 7 upstream `list_action_presets`,
  `apply_action_preset`, `list_sequence_styles`, `spawn_sequence`,
  `list_camera_moves`, `apply_camera_move`, `set_track_subject` in
  `AGENTS.md`); `AGENTS.md` Key subsystems gains held weapons + hit power;
  `README.md` loses a stray `>>>>>>> Stashed changes` marker and says 62 tools.
- `tests/e2e/control-tools.spec.ts` (upstream test; Lior's one sanctioned
  edit): the app gets a private `BLOCKOUT_CONFIG_DIR` and the spec reads the
  discovery file with `resolveConfigPath('control.json', { env })`, where the
  app writes it, instead of `~/.config/blockout` (wrong on Windows).
- Long guns at rest are carried low (Lior, 2026-10-20): a held rifle or
  shotgun at rest hangs muzzle down across the body, 40° below level and
  turned 70° toward the off side, upright, the grip hand at the waist and the
  support hand on the fore-end, so a walk reads as carrying (it rested at the
  chest, 19° down, nearly an aim). `WeaponSpec.carry` (`weapons.ts`);
  `weaponRotation` turns from the stock rule to the carry as the
  shoulder→grip line drops from 45° to 60° below level, set off the torso's
  level forward (`HandFrame.torso`; `hold.ts` reads the rendered `torso`
  group), so the shouldered aim, the recoil and every `rifle-aim-fire`
  keyframe play exactly as before. A shouldered gun's body retarget fades out
  with the carry. A child still can't reach an adult gun's fore-end at rest
  (the support hand slides back 4.3 cm on the rifle, 7.3 cm on the shotgun).
  Tests: `tests/unit/weapons-carry.test.ts`; the stock-on-the-shoulder-line
  check in `tests/unit/rifle-aim.test.ts` covers shouldered poses (the line
  under 45° below level).
- Talk / gesture at chest height (Lior, 2026-10-20): `animatePerson`'s
  `gesture` gait holds the right forearm forward, the hand in front of the
  chest below the shoulder, beating gently on the shot time; a stoop raises
  the arm as much (the hand used to rise 0.53 m above the shoulder, a hail).
  Tests: `tests/unit/gaits.test.ts` (six bodies, 4 s).
- Clear camera views (fix-camera-set; qa-export B3 c, d;
  `src/engine/camera-clear.ts`, `src/renderer/camera-view.ts`): shot words
  (`frame_shot` and the Shot panel, through `setShotAtTime`), fight coverage,
  `apply_framing` and the people-follow camera moves keep the camera out of
  walls, props and bodies with the framed subject in view. The set comes in
  as data: `cameraBoxes` (`renderer/fight-obstacles.ts`) reads each static
  prop's and kit's meshes as boxes with their full height, shop glass
  included (anything under 0.35 m, and whatever the kit's own animation
  moves, like the club's turning light cones, doesn't count); cast is read
  off the evaluator (people as spheres on the posed rig, moving vehicles and
  animals as boxes). A blocked view takes the nearest clear one over the time
  the mark drives: closer on a wider lens at the same frame size, higher,
  then swung round the subject (fight-line shots at most 60°, over the
  shoulder only higher). Shot words keep the choice in `ShotSpec.view`
  (`turnDeg`, `raise`, `closer`, `blockedBy`, `noClearView`), which
  `solveShot` applies every frame, so a clear view is solved exactly as
  before and nothing geometric runs on the `state(t)` path. A follow move's
  marks each take the nearest clear view of the whole subject (staying near
  the previous mark's), and a cleared mark is added, swung round the subject
  between its neighbours, wherever the evaluated path passes through a wall
  or body, comes within 1.5 m of the subject or half a metre of anyone else,
  or loses the subject. qa-export's scenes (`.maestro/fix-camera-set-visual`):
  the nightclub 2S on six dancers went from 24/24 black frames to 0, every
  dancer seen in 24/24 samples; the downtown chase follow-behind sees the
  runner in 22/24 (was 16/24, the camera 0.46 m from its back) and
  lead-the-subject in 23/24 (was 21/24, 2 flat frames). Results carry a `note` (what blocked
  the view, what changed) or a `warning` (no clear view): `frame_shot`,
  `apply_framing`, `apply_camera_move`, and `fight_coverage`'s `views`. The
  2S math moved unchanged to `engine/framing.ts` (`groupShotPose`). Tests:
  `tests/unit/camera-clear.test.ts`, `camera-clear-store.test.ts`,
  `camera-clear-moves.test.ts`.
- A place behind the action (fix-env; qa-export "void %";
  `src/renderer/viewport/environment.ts`, small hooks in `SceneManager`):
  every lighting preset renders a ground that runs out to a horizon under a
  graded sky, instead of one flat background colour over a transparent
  shadow-catcher (day was RGB 57,64,72 above and below, with no horizon). A
  gradient dome (zenith → horizon → far ground below the horizon, unlit,
  exact sRGB, drawn at the far plane around any camera) and a lit ground
  1 cm under the floor line, 4 km across, with a faint 1 m checker
  (box-filtered, so it never shimmers) that hazes into the far-ground colour
  a little darker than the sky's horizon, so the eye line stays crisp.
  Interiors and the club swap the sky for a dim room surround and haze the
  floor within a hall's depth. The dome is clean-pass only; the ground stays
  in depth / normal as the shadow plane did, so the depth passes are
  unchanged; shadows still come from the upstream catcher. User fog fades to
  the horizon colour. The physical `*Sky` presets keep their sky, scaled by
  `SKY_EXPOSURE` and given the viewport's ACES curve when the renderer has
  none (exports), so midday is a blue sky instead of a white void. All
  values are per-preset constants (`ENV_LOOKS`): deterministic. Tests:
  `tests/unit/environment.test.ts`.
- Export stamps are local time (fix-env): export folders, frames, animatics
  and contact sheets are stamped `YYYY-MM-DD-HH-mm-ss` from the local clock
  (`src/renderer/export/stamp.ts`); `toISOString()` stamped UTC. Tests:
  `tests/unit/export-stamp.test.ts`.
- Fight rest steps and step-ins keep their feet down (fix-fight-legs;
  `animatePerson` in `builders.ts`, `fight/solve.ts`): with joint overrides,
  a gait's root is set after them so the gait pose rests where the stand pose
  with the same joints rests (the evaluator's `floor.ts` rule for fight and
  motion marks); the walk under a fighter's guard floated 5–6 cm (elderly up
  to 9.8 cm). Without overrides, and for stand, nothing changes. Fight
  step-ins walk instead of jogging (a jog's flight lifted both feet up to
  3 cm). Tests: `tests/unit/fight-legs.test.ts` (every walk frame of seven
  fights on six bodies: the lowest foot within ±2 cm).
- Elbows reach a taller head (fix-fight-legs; `fightTarget`, `solveLean` in
  `fight/solve.ts`): an elbow to the head lands on the jaw, the head's
  surface 35° below its middle (it aimed at the middle); an arm blow still
  more than 1.5 cm off after the wider pitch is solved again with a torso
  lean (pitch and side bend, at most 20° on top of the move's own) under the
  re-solved limb pitch, the smallest lean that reaches, and never one that
  takes the attacker's torso or head into the defender's body (or deeper
  than upright); one that still can't reach keeps its warning. The elbow up
  to a taller head lands: woman → man 0.5 cm (was 7.1), mannequinFemale →
  mannequinMale 0.0 cm (was 3.3), elderly → man 0.0 cm with a 14° lean (was
  3.6); mannequinFemale → man 7.3 cm (was 15.4) and the child's arm blows
  on adults stay warned. Kicks don't lean and keep their lift. Tests:
  `tests/unit/fight-legs.test.ts`.
- Root orientation channel for motion playback (fix-root-pitch;
  `skeleton.ts`, `builders.ts`, `floor.ts`, `evaluate.ts`, `choreography.ts`):
  mark joints may carry `rootX` (pitch, + tips forward / prone), `rootY`
  (yaw, + counter-clockwise from above) and `rootZ` (roll, + to the right),
  which turn the whole body about the pelvis joint: the pelvis frame in
  `poseFrames`, the pelvis group in `animatePerson`, so FK, the rendered rig,
  held weapons, shot framing and the floor proxy all see them. The evaluator
  blends them on the shortest arc (a full roll never spins back), and
  `mirrorJoints` negates yaw and roll. On a posed move the body's lowest
  point now follows the straight line between keyframe lows exactly (it used
  to keep the root's own line when that was higher), so a body turning over
  on the floor never hovers. The mannequin floor proxy takes the sculpt's
  full pelvis and torso tables with their glute, lat, chest and bust bulges
  and the deltoid cap (a supine female mannequin sank 1.9 cm), and
  `lowestY` runs allocation-free. Tests: `tests/unit/root-pose.test.ts`
  (rendered rig = FK at 1e-6 with root channels on six bodies, proxy vs mesh,
  conventions, mirror, shortest arc, grounded posed legs).
- Mocap body kind (mocap-body; `src/engine/mocap/`, `skeleton.ts`,
  `floor.ts`, `pose-fit.ts`, `fight/contact.ts`, `weapons.ts`, `assets.ts`):
  `person.mocapMale` / `person.mocapFemale` ("Mocap man" / "Mocap woman")
  are Mixamo's Y Bot and X Bot, read at runtime from the user's local
  library (never from the repo). The renderer registers each bot's bind
  pose and skinned vertices; the engine fits an A-rest (arms down, legs
  vertical, soles on the floor, catalog height), rig dims, frame origins,
  support-point floor proxies, limb capsules and a torso loft. `personDims`
  returns a bot's fitted dims and `poseFrames` / `poseEffectors` branch on
  `dims.mocap` first, so every FK consumer (floor, fights, weapons, shot
  words, clear views, pose fits) poses bots and the procedural bodies stay
  bit-identical. The torso turns over Spine / Spine1 / Spine2 in thirds, the
  head half on Neck. A bot that isn't loaded stands in as its studio
  mannequin. Tests: `tests/unit/mocap-body.test.ts` (a hand-built mixamorig
  fixture: fit, FK, proxies, fight / shot / weapon consumers, and the old
  body call against a frozen copy, compared bit for bit).
- Mocap library access (mocap-body; `src/main/mocap.ts`,
  `src/shared/mocap-library.ts`, `src/main/index.ts`, `src/preload/index.ts`,
  `src/renderer/mocap/`): IPC `mocap:list` returns the manifest of
  `<config dir>/mixamo/` (null without one) and `mocap:read` a file inside it
  (absolute paths and `..` refused, as `file:readAbsolute` in a project). The
  renderer parses the first male and female character with three's
  FBXLoader, reads the bind pose and skinned vertices (FBXLoader's duplicate
  bones skipped) into entity space and registers them; the parsed scene is
  the template each bot visual clones. Without a library nothing loads.
  Tests: `tests/unit/mocap-library.test.ts` (confinement, manifest, a
  three-built FBX-like fixture; the real files only when present, never
  copied).
- Mocap bots on screen (mocap-body; `src/renderer/mocap/body.ts`,
  `builders.ts`, `hold.ts`, `SceneManager.ts`, `export/exporter.ts`):
  `buildAsset` builds a bot from the library template (SkeletonUtils.clone,
  centimetres facing +Z turned into the bot's metres facing −Z), its bones
  set every frame from a hidden 11-bone rig that `animatePerson` poses, so
  every gait, joint override and grounding rule plays on bots; nothing
  accumulates (no AnimationMixer). Until the library loads a bot is its
  studio mannequin, and SceneManager swaps the visuals in when it does.
  Named frame markers (`elbowL` … `torso`) carry the engine's frames, so
  held weapons sit in the palm; `steadyArm` re-poses a bot through a hook.
  Grey Phong plastic tinted through `userData.origColor`. The depth pass
  shader includes three's skinning chunks (a skinned bot rendered in its
  bind pose there). The arms rest turned out by a fitted angle (the least
  that keeps the hanging hands off the hips and thighs), carried in FK and
  arm IK. Exports and `renderStillPngForTest` wait for the library;
  `renderRawForTest` takes a pass. Tests: `tests/unit/mocap-render.test.ts`
  (bones, frames and skin vs engine FK to 1 mm, held pistol, tint, every
  gait and library motion grounded within ±2 cm every 1/12 s on the
  fixture), `tests/unit/mocap-real.test.ts` (the same on Y Bot / X Bot,
  skipped without the library), `tests/e2e/mocap-bots.spec.ts`.
- Mocap bots in the pickers (mocap-body; `Library.tsx`, `Inspector.tsx`,
  `FightDirector.tsx`, `choreography.ts`, `store.ts`, `prompt-scene.ts`,
  `control/handler.ts`, `mcp/tools.json`, `AGENTS.md`): the Library shows
  the bots (🤖) once the library has loaded and hides them otherwise, as do
  `list_assets`, `add_entity` and `stage_fight assets` (a clear error names
  the missing library). The Inspector gets a Body select for people; the
  Fight Director's Bodies and a new Choreographer Bodies select offer
  Mocap and default to it when it is there. `RoutineSpec.bodies` recasts a
  routine's men and women before its posed marks are grounded, so they rest
  on the chosen bodies; a routine two-person fight passes them on as fight
  assets. The prompt calls a bot a light grey mannequin, as it does the
  studio mannequins. MCP defaults stay man and woman. Tests:
  `tests/unit/mocap-pickers.test.ts`, `prompt-scene.test.ts`, the
  mannequin and mocap-bots e2e specs.
- Mocap clip data (mocap-clips; `src/engine/mocap/clip.ts`, `quat.ts`,
  `rig.ts`, `fk.ts`, `src/renderer/mocap/clips.ts`, `library.ts`,
  `src/shared/mocap-library.ts`): the renderer samples every library take
  (FBXLoader, the tracks' interpolants, once at load) into each frame's core
  bone and finger world rotations and hips joint, and registers it; the
  engine keeps rig rotations against the source bot's A-rest, so any bot
  plays a clip through the bind correction, its hips scaled by hip height.
  Sampling loops or clamps, mirrors left / right, blends on the shortest arc;
  joint channels add on top as an overlay; a root-motion clip's hips travel
  comes out as root travel. A clip pose is grounded at its clearance (the
  source's height off its floor past a 2 cm contact band: Mixamo sinks
  hands and arms into the floor when on the ground), on support points per
  bone, fingers included. Nothing sampled is stored. Tests:
  `tests/unit/mocap-clips.test.ts`, `mocap-clip-take.test.ts` (synthetic
  clips on the fixture skeleton).
- Mocap clips on marks (mocap-clips; `types.ts`, `schema.ts`, `evaluate.ts`,
  `src/engine/mocap/clip-marks.ts`, `skeleton.ts`, `floor.ts`, `shot.ts`,
  `camera-clear.ts`, `weapons.ts`): optional `ActorMark.clip` `{ id, at,
  mirror? }` (malformed ones dropped on load, no migration). Between two
  marks on the same clip the clip time runs linearly; a posed leg between
  different clips crossfades; a travel leg blends a clip in or out over
  0.25 s. A root-motion clip moves the performer by its hips track; a clip
  mark's y is its floor. `EntityState.clip` carries the clip to the body
  call (`poseFrames` / `poseEffectors` / `bodyLowY` take it; other bodies
  ignore it), shot words, clear views and held weapons (a bot holds a weapon
  in the clip's own hands). Old projects evaluate as before. Tests:
  `tests/unit/mocap-clip-marks.test.ts`.
- Mocap clips on screen and gaits from clips (mocap-clips;
  `src/renderer/mocap/body.ts`, `scene.ts`, `src/engine/mocap/gait-clips.ts`,
  `builders.ts` `AnimInput`, `SceneManager.ts`): a loaded bot renders the
  engine's clip pose. Each gait plays its library loop (stand idle, walk /
  the woman's walk, jog, run, crouch still / walking, sit, lie and fall on
  the lying idle, talk); a stand under joint offsets keeps the keyframe rig
  (the pose fights, weapons and shot words use). Travelling loops run on
  distance through a time warp measured off the clip's planted contacts, so
  a flat foot stays put at any speed. A change of pose source crossfades over
  0.25 s, found by bisection on a camera-less evaluator (pure in t). Fingers
  play the clip's; otherwise relaxed, a fist for a fighter's hands, a held
  weapon's hand and the `handL` / `handR` channels. The skinned meshes'
  cached bounds are dropped on every pose (three caches them from the pose
  it first measures), so an export's depth range and top-down fit never
  depend on what was rendered before. Tests:
  `tests/unit/mocap-clip-render.test.ts`, `mocap-clips-real.test.ts` (the
  real library: feet on the floor ±2 cm every 1/12 s for every gait and
  clip on both bots, flat-foot slide < 2 cm per step; skipped without it).
- The motion library on mocap bots (mocap-clips;
  `src/engine/mocap/library-clips.ts`, `sequences.ts`, `choreography.ts`,
  `prompt-scene.ts`, `store.ts`, `Inspector.tsx`, `Library.tsx`,
  `control/handler.ts`, `mcp/tools.json`, `AGENTS.md`): a fork table maps
  motion presets onto library clips (`MOTION_PRESETS` untouched) and the
  clips with no preset become motions of their own (`mocap-<clip>`). On a
  loaded bot, `apply_motion` / the Inspector / the group panel lay a motion
  as one clip run (two marks, a root-motion clip's along its travel), and
  the Choreographer and Sequences (new Bodies select) replace a bot's
  keyframe plays with clip runs, strikes and blocks excepted (the Fight
  Director's moves are phase 3); back-to-back runs crossfade. Everything
  else keeps the keyframes. `list_motion_presets` adds `mocap` /
  `mocapOnly`; the prompt names a clip run by its motion. `handL` / `handR`
  mirror as a pair. Tests: `tests/unit/mocap-library-clips.test.ts`, the
  floor moves on the real bots in `mocap-clips-real.test.ts`, the
  mocap-bots e2e spec.
- A crouch at rest on the bots (mocap-clips; `src/engine/mocap/clip.ts`,
  `gait-clips.ts`): the library's crouch idle holds a hand up for its whole
  loop, so the crouch still plays `crouchStill`, built as soon as both
  clips register: the crouch idle with each arm bone and finger at the
  crouched walk's mean rotation under its parent. Tests:
  `tests/unit/mocap-clips.test.ts`, `mocap-clips-real.test.ts` (both hands
  below the chest every 1/12 s on both bots).
- Bots sit on seat props (mocap-clips; `src/engine/mocap/library-clips.ts`,
  `gait-clips.ts`, `sequences.ts`, `store.ts`, `Inspector.tsx`,
  `src/renderer/mocap/body.ts`, `scene.ts`, `builders.ts` `AnimInput`,
  `SceneManager.ts`): a catalog seat (chair, stool, armchair, couch, office
  chair, wheelchair, toilet, bench, lounger) whose footprint takes a bot's
  hips makes its sit a chair sit; anywhere else it sits on the floor. The
  sit-down motion checks at apply time (`apply_motion`, the Inspector): over
  a seat it stands, sits back onto it (laid so the hips land on the seat)
  and the chair idle fills the rest; routines and sequences have no seats
  and sit on the floor. The sit gait checks each frame against where the
  seats are at that time. Tests: `tests/unit/mocap-seats.test.ts`, the
  real-library sits in `mocap-clips-real.test.ts`, the mocap-bots e2e spec.
- Travelling clip runs on the warp (mocap-clips; `clip-marks.ts`,
  `evaluate.ts`, `gait-clips.ts`, `library-clips.ts`, `clip.ts`): an
  in-place travelling loop laid as a run (crawl, sneak, drunk walk, sprint)
  plays its clip time on the distance covered through the gaits' warp, and
  its marks lie the warp's distance apart, so its planted contacts stay put.
  A take flagged in place whose hips walk forward anyway (the library's
  sprint) has that straight-line travel taken out at registration. Tests:
  `tests/unit/mocap-library-clips.test.ts`, `mocap-clips.test.ts`, the
  real-library run slide check in `mocap-clips-real.test.ts`.
- Mirrored clip runs travel mirrored (mocap-clips; `sequences.ts`
  `choreographMotion`, `store.ts`): when `apply_motion` mirrors a weapon
  motion onto the other hand, a bot's clip run is laid mirrored, its root
  travel too. Tests: `tests/unit/mocap-library-clips.test.ts`.
- A bot's contact points on its own bones (mocap-fights;
  `src/engine/mocap/rig.ts`, `fk.ts`, `weapons.ts`,
  `src/renderer/mocap/body.ts`, `viewport/hold.ts`): a clip bends the wrist
  and ankle, which left the forearm-rigid palm and shin-rigid toe 1–12 cm off
  the rendered ones on the real kicks. Bot poses get wrist and ankle frames:
  the palm and the toe (the ToeBase joint) ride them, a held weapon sits in
  the palm turned as the hand (the bot's `gripL` / `gripR` markers in the
  renderer), and the hand and foot capsules ride them. On keyframe poses
  those bones are rigid with the forearm and shin, so nothing moves there.
  `mocap-clips-real.test.ts` now checks the floor moves' hands and feet by
  their surfaces (a hand on its edge holds the palm 7 cm up, a flat foot
  the ToeBase joint 3 cm). Tests: `tests/unit/mocap-fights.test.ts`,
  `mocap-fights-render.test.ts`.
- Fight moves on bots (mocap-fights; `src/engine/fight/clip-moves.ts`): a
  fork table maps each Fight Director move to one library clip per impact
  (a combo chains clips), by target and by the weapon in hand; a move with
  no clip keeps its keyframes. Each impact is the striking effector's (or
  the held weapon's strike point's) peak extension toward the front in the
  clip's FK; reactions are picked by target and striking side, defenses by
  height and what's in hand, each with the frame that meets the blow, and a
  fall's landing frame. Tests: `tests/unit/mocap-fights.test.ts`.
- The Fight Director on mocap bots (mocap-fights; `src/engine/fight/solve.ts`,
  `ground.ts`, `contact.ts`, `src/engine/mocap/surface.ts`, `clip.ts`
  `botPose`, `src/renderer/store.ts` `writeFightTracks`): a loaded bot fights
  on clips. A strike is a clip run per impact (combos chained, crossfaded),
  each impact frame on the beat's frame; the reach solve runs on the clip
  pose and sits on the impact mark as an overlay ramped in over 0.2 s and
  out over 0.25 s. Blocks and dodges play their clips with the guard frame
  on the impact; landed blows the hit clips by target and the side they land
  on; staggers, knockdowns and KOs the hit and fall clips on the physics'
  knockback root, timing and prop stops; a knocked-down bot gets up with
  the get-up clip; between beats a bot holds the fight idle on shot time. A
  bot strikes skin to skin (`mocap/surface.ts`): the renderer now registers
  each bot vertex's four skin influences, normal and triangles (`extract.ts`,
  never stored), so the engine skins the striking part (a fighter's hand as the
  fist the renderer shows) and the target's skin near the blow exactly as
  three does, and the aim point moves along the strike until the striking
  skin just touches the target's (the closest point on its triangles,
  signed by the face; the support hull without them). A hand or forearm the blow would
  meet on the way swings just clear and back; a striking knee tucks its
  heel (extra knee bend) just enough that its shin and foot stay out of the
  defender's legs. Bot fight marks carry `clip` and `posedMove` (the
  evaluator keeps a clip's root travel and floor line) and the report each
  impact's effector; a bot's contact error is its skin gap. The target skin
  is measured on a cached mesh (each point's nearest vertices on a grid,
  then their triangles; a coarse pass, then the skin around its closest
  points), a bot's pitch solve refines its root by regula falsi, and
  `poseLowY` (mocap/clip.ts) skips the bones that can't reach below the
  lowest point found (the same minimum). Every other body solves exactly as
  before (pinned by hash). Tests:
  `tests/unit/mocap-fights-solve.test.ts`, `mocap-fights-render.test.ts`
  (engine skin = three's to 0.1 mm), `mocap-fights-legacy.test.ts`.
- Bot fights with weapons and moves without clips (mocap-fights): a blade
  or blunt weapon plays the great sword / sword and shield / heavy swing
  clips, a knife the stab, a gun its aim, and a move with no clip its
  keyframes crossfaded from the idle; the weapon rides the hand bone.
  Tests: `tests/unit/mocap-fights-weapons.test.ts`.
- A bot fight's solve takes seconds (mocap-fights; `src/renderer/store.ts`,
  `control/handler.ts`, `panels/FightDirector.tsx`): `solveInScene` keeps
  the last solutions by everything a solve reads (fight, fighters, shot
  timing, props, loaded bots and clips) and hands out copies, so
  `get_fight` and the Fight Director's live report don't solve again; a
  stage or re-solve with a bot toasts "Staging fight…" / "Re-solving
  fight…" and waits a frame for it to paint first. The fight-ground
  mannequin sweep and the floor-proxy keyframe test get 15 s timeouts (they
  ran past 5 s under a loaded gate). Tests:
  `tests/unit/mocap-fights-store.test.ts`, `tests/e2e/mocap-bots.spec.ts`.
- Routines and sequences on bots play the Fight Director's strike and
  defense clips (mocap-fights; `src/engine/mocap/library-clips.ts`
  `clipPlays`): a strike one clip run per impact, each impact frame on the
  keyframe move's impact time, a block, parry, dodge or duck its guard
  frame on the keyframe defense's ready time, so a routine's exchanges keep
  their timing; a knockdown or KO the fall clip for the way the keyframe
  fall goes (knocked down, KO back, KO onto the front), its floor-contact
  frame on the keyframe fall's landing; a get-up the one for that fall,
  standing at the keyframe get-up's end; the guard bounce the fight idle on
  shot time; any other fight move with a clip, its clip. Only moves with no
  clip keep their keyframes. A routine's push-back mark at a reaction's end
  moves the clip run's end there, and a fallen bot held by a plain mark
  stays on the fall's last frame. A two-performer fight sequence casts the
  chosen bodies (it ignored them).
  A Choreographer fight that stages a loaded bot through the Fight Director
  (the placement click, Apply to selected, MCP `spawn_choreography` /
  `choreograph_entities`) toasts and waits a frame first (`store.ts`
  `slowRoutine`; `spawnChoreography`'s `now` for a caller that already
  did); procedural routines stay synchronous. Tests:
  `tests/unit/mocap-fights-routines.test.ts`, `mocap-fights-store.test.ts`.
- Bot fighters stay out of each other (mocap-fights; `src/engine/fight/solve.ts`,
  `src/engine/mocap/surface.ts`): on the real library the bodies sank up to
  7–8 cm into each other around the blows. A blow's guard check runs on
  every frame of its last 0.25 s (clip and keyframe strikes) against the
  defender's whole arm, the arm opens from 0.25 s before (also on a
  defense still playing from the blow before), and a leg the striking limb
  comes through swings out (hip abduction ≤ 10°, not on a blow to the
  legs); the attacker's other leg splays out of the defender's legs (≤ 10°,
  on each strike key; at the impact the strike is placed with it). After
  every blow the defender is pushed back by the least that clears the
  frames that overlap (≤ 15 cm, the attacker's own travel held back too
  when the defender alone can't get clear); between two blows the push eases
  out 0.1 s before the next, which lands where it was placed. A blow whose
  approach still sinks one body into the other comes in swung about the
  target (15° / 30° either way, finer when needed), kept only if it lands
  as well as straight on; the report names each beat that needed it. A
  blocked or parried blow stops where its arm first meets the guard (not
  only its fist), and the angle search counts the blocking arm's reach; a
  bare guard a blocked blow still sinks past (a spinning backfist sweeping
  across it into the head beside the guard) first reaches across toward it
  (shoulder adduction 0.45 rad), kept only if that helps, and the report
  says so. The finer angles are tried only beside the best coarse one, and
  only while the coarse ones leave it over the bar (a coarse try that
  couldn't land skipped that check). The
  depth of two bodies in each other is measured as rendered (fists), bone
  box by bone box. Floor contact: a bot done well before the other (the
  attacker while the defender gets up) holds its idle where it stands and
  the other comes to guard distance of it (it used to drift and sink up to
  10 cm over the wait); a keyframe move crossfades from the idle into its
  first pose before its step-in; an idle reached by a walk is posed half a
  frame on so the move after it crossfades on the floor line. Speed: the
  pitch and lean solves start from the last pass's answer (a block's aim
  and guard arm, a lean's upright pitch too), a bot's contact points are
  cached by pose, the push-back search drops a push at its first frame
  still too deep (the deepest first) and the guard check at its first
  failing frame, the skin's sign test visits only each shell of its grid
  and a bone set's triangles are cached. A bot fight's "Staging fight…" notice waits two frames before the
  solve (the first can come before the toast is drawn), and its 50 ms
  fallback is only for a window that draws no frames: under a full CPU a
  frame took longer and the solve ran before the toast painted. Tests: `tests/unit/mocap-fights-real.test.ts` (the real library:
  contact, bodies at the impacts, feet, determinism; skipped without it),
  `mocap-fights-store.test.ts` (a library loaded after a solve solves
  again), `tests/e2e/mocap-bots.spec.ts` (a bot fight exports byte-identically twice).
- Flush-proof export renders (fix-topdown; `src/renderer/viewport/stable-render.ts`,
  `SceneManager.renderFrameAt` / `renderTopDown`): with antialiasing, a draw
  that blends over an earlier draw's antialiased edge came out one level
  different when GL was flushed between the two draws (ANGLE / D3D11), and
  Chrome flushes mid-frame at points that depend on timing. Two `export_shot`
  top-downs of one scene could differ in the pixel where the shadow catcher
  lies over a grid line. Every export render now flushes after each draw
  (`renderStable` wraps `renderBufferDirect` for that render), so the
  browser's own flushes change nothing. Pixels move by at most one level,
  only where a later draw blends over an antialiased edge. Evidence:
  `docs/plans/2026-10-21-fix-topdown.md`. Tests:
  `tests/e2e/export-flush.spec.ts`.
- Bot blocks read as blocks (fight-polish; `src/engine/fight/clip-moves.ts`
  `defenseClip`, `src/engine/fight/solve.ts`; plan
  `docs/plans/2026-10-21-fight-polish.md`): the library's head block meets
  the blow ducked half a metre aside with both hands above and behind the
  head, so a blocked fist landed beside the face. Bare hands now take a head
  blow on the shell, `blockBody`'s guard frame (both forearms up in front of
  the face), its outer hand on the side the blow comes in (mirrored), and
  the blow meets the forearms where the clip holds them (no reach that pulled
  the guard hand back to the face); a blocked blow's contact is read on
  whichever forearm it meets. A blade, club or shaft in hand keeps
  `blockHead`. Tests: `tests/unit/mocap-fights-real.test.ts` (a bare-hand
  block's striking limb ≥ 5 cm off the head and torso; it failed at 1.3–3.6
  cm before), the shell picks in `mocap-fights.test.ts`,
  `mocap-fights-solve.test.ts`, `mocap-fights-routines.test.ts`.
- Bot weapons kept out of bodies (fight-polish; `src/engine/weapon-shape.ts`
  new, `src/engine/fight/solve.ts`; plan `docs/plans/2026-10-21-fight-polish.md`):
  the bot fight checks (guard opening, orbit, post-blow push) compared skins
  only, so a parried sword lay across a face and a falling defender's spear
  went through its attacker. Each held weapon is now a few capsules
  (`weapon-shape.ts`, pinned to the built models) and the checks count them:
  each fighter's weapons in the other's skin, a weapon strike opening the
  guard arm or leg it passes through, a defender's own weapon swinging out
  with its arm (no deeper into its holder). A bot with a blade, club, shaft
  or shield blocks and parries on its idle, the guard arm raised by a small
  solve (`armedGuard`): the weapon meets the blow 30 cm in front of the
  struck zone at its height, a blade across the line of attack, a shield
  facing it, kept out of its own body (no deeper than its idle holds it) at
  the guard and on the way in; its free arm swings out of the attacking
  weapon's way. After a blow, a weapon riding a fall or follow-through into
  the other body swings its arm clear (`swingWeapons`); armed bots rest far
  enough apart that a weapon held out, or swept up into the idle as they
  arrive, stays out of the other (`restGap`, `restDepth`). A bot's fist move
  comes off its shield arm when the other hand can take it. To keep the solve
  fast, a blow's placement reuses an armed guard solved for a guard point
  within 5 mm, and a weapon whose axis points stay clear of a body's bone boxes
  skips the skin test (a skin is built only from the bones it comes near).
  Procedural people
  and mannequins are untouched (`mocap-fights-legacy` hash-identical). Tests:
  `tests/unit/weapon-shape.test.ts` (new), `tests/unit/mocap-fights-real.test.ts`
  (weapon blocks ≥ 5 cm clear of the defender, no weapon over 3 cm in the
  other body within 0.1 s of an impact, an armed fight solves the same twice).
- Bot routines keep their distance (fight-polish; `src/engine/mocap/library-clips.ts`,
  `src/engine/choreography.ts`): a one-vs-many routine stands each attacker
  at fighting range (1.2 m) for its strike, but a bot's strike clip carries
  it on toward the hero, and a keyframe-only lunge (the tackle, no clip)
  ran straight through it; sparring and brawl sank 4–8 cm into the hero for
  up to a second. A strike's first clip run now starts back by the clip's own
  travel to its impact (the plain step-in before it with it), and a routine
  strike's play carries its target distance (`reach`, a tag the procedural
  marks don't use), which holds a bot's keyframe lunge 0.75 m short of it.
  Procedural people play exactly as before. Test:
  `tests/unit/mocap-fights-routines.test.ts` (a travelling strike lands from
  where the keyframe move strikes, its step-in moved back with it).
- `spawn_sequence` casts bodies (mocap-backlog; `src/renderer/control/handler.ts`,
  `src/renderer/store.ts`, `mcp/tools.json`, `AGENTS.md`, `mcp/README.md`): the
  tool takes the Sequences panel's `bodies`, `[men's, women's]` person asset
  ids (checked like `stage_fight`'s `assets`; a bot only with the library), so
  an agent can cast the mocap bots in a crowd; a car chase ignores it and says
  so in a `note`. A bot fight of two says it is staging, then solves before
  the tool answers (`spawnSequence` takes `now`, as `spawnChoreography` does).
  Test: `tests/e2e/mocap-bots.spec.ts` (a crowd and a fight of two cast as
  Y Bot and X Bot through the tool).
- Routine falls hold on keyframe bodies (mocap-backlog; `src/engine/choreography.ts`,
  `src/engine/mocap/library-clips.ts` `playOf`): a routine lays a plain stand
  mark at a fall's end (the push-back) and copies it to the end of a finish,
  so a knocked-down procedural person or mannequin lerped back toward
  standing. Those marks now carry the fall's last pose as a posed move until
  the performer's next move (the get-up, the next exchange), or to the end:
  the rule a bot already follows on its fall clip. Bots' marks are unchanged
  (the pass skips bodies that play clips). Test:
  `tests/unit/routine-falls.test.ts` (new).
- Mocap chair sits fit the seat (mocap-backlog; `src/engine/mocap/seat.ts` (new),
  `clip.ts`, `clip-marks.ts`, `library-clips.ts`, `src/engine/types.ts`): the
  chair idle and the stand-to-sit rest the hips at the height the take was
  captured on (0.40–0.42 m), so a bot on a stool (0.65 m), a couch cushion or
  an office chair sat 6–34 cm inside the seat. A sit-down over a seat prop
  records the seat's top (`SEAT_TOP`, from the builders, × scale) on its clip
  marks (`MarkClip.seat`, optional, sanitized on load; `ClipState.seat`), and
  `mocapClipPose` lifts the hips until their lowest point rests on it, each
  leg turned (thigh and shin, the knee in its own plane) so the feet keep
  their spot on the floor; nothing changes while the hips are above the seat,
  so the stand-to-sit comes down onto it. A seat lower than the clip's isn't
  sat down onto. The plain `sit` gait over a seat (posed in the renderer) is
  not fitted yet. Tests: `tests/unit/mocap-seats.test.ts` (its synthetic sits
  now stand on the floor), `tests/unit/mocap-clips-real.test.ts` (both bots on
  a chair, stool, couch and office chair: hips on the top within 1 cm, feet
  ±2 cm, every 1/12 s).
- A retargeted bot's planted knee stays put (mocap-backlog; `src/engine/mocap/contact-lock.ts`
  (new), `clip.ts`): the X Bot plays the library's Y Bot takes on other
  proportions, so on the crawl its left knee slid 2.1 cm a step against the
  contact the warp follows. On a travelling in-place loop, a bot that isn't
  the clip's source turns each thigh so a knee on the floor keeps its joint
  where it planted (the shin rides along), easing the correction out over the
  swing; measured once per bot and clip, pure in t. The clip's own bot plays
  it as captured (Y Bot's crawl unchanged). X Bot crawl knees 2.1 / 0.8 cm →
  0.7 / 0.1 cm. Tests: `tests/unit/mocap-contact-lock.test.ts` (new),
  `tests/unit/mocap-clips-real.test.ts` (a knee counts its whole drift, not
  only along the travel).
- Bots hold weapons clear of their own bodies (held-weapons; `src/engine/weapon-hold.ts`
  (new), `src/engine/weapons.ts`, `src/engine/weapon-shape.ts`, `src/engine/evaluate.ts`,
  `src/engine/fight/solve.ts`, `src/renderer/mocap/body.ts`, `src/renderer/mocap/scene.ts`,
  `src/renderer/viewport/hold.ts`, `src/renderer/viewport/SceneManager.ts`): the library's
  Mixamo clips were recorded empty-handed, so a weapon held rigidly in a bot's fist went
  through its holder (a shield through the head in the fight idle, a rifle's stock in the
  chest on the aim, a bat in the legs in a fall). A bot's weapon now turns in the grip
  about the palm by the least that keeps it out of the holder's hulls (each bone's skin as
  a convex hull of its support points, the other hand's fingers too, and for a shield a hand
  and forearm 3.5 cm wider where the skin bends round a grip; the holding forearm and hand
  left out); on
  a clip the turn is a curve over its frames, followed frame to frame so it never flips
  round the body, and a joint overlay or crossfade nudges it on the pose only past 1.5 cm
  (never deeper than the curve's turn); a shield faces out from the spine. Where the fist
  itself is in the body (a hand on the knee on a get-up, a bow bringing the fist to the
  thigh, a hand at the chin) the holding arm moves one way per run of frames (forward and a
  little out, back and in, straight out to the side, or the elbow opened, never past
  straight and never for a shield) by the least move past which the weapon stays out,
  eased over 5 frames on a clip and scaled back on a frame the easing would put in the
  body; `applyHolds` adds it, so the engine and the renderer agree. On a keyframe motion
  the evaluator eases the arm in before the fist reaches the body and out after (it looks
  at the holder's own marks 0.25 s either side; state(t) stays pure). On a crouch, crouched
  walk, sit or lie loop the loop's own arms hold the weapon as on a clip; walking, jogging
  or running a long weapon rides on the shoulder (`TRAVEL_CARRY`, by speed), and the
  renderer's walk steadies both arms of a two-handed weapon. Procedural people and studio
  mannequins hold weapons exactly as before (`mocap-fights-legacy` hash-identical). Probes
  (`.maestro/held-weapons/`), runs of frames deeper than 3 cm: every clip × 12 weapons × both
  bots × mirror 9786 at b322531 → 125 (full sweep, before the last fixes) → 12 on the 33
  clips that held those, re-swept with the final rule (1–3 frames each, worst 6.05 cm: a
  shield on fast dance spins, a pistol or sword at the other forearm; in BACKLOG.md);
  keyframe motions 1335 → 0; gaits as rendered 328 → 0; weapon
  fights keep every fight-polish bar. Tests: `tests/unit/weapon-hold.test.ts` (new, fixture
  skeleton and synthetic clips), `tests/unit/mocap-fights-real.test.ts` (the clips that put
  a weapon in its holder, and walking, jogging, running, crouching, sitting and lying as
  rendered).
- `spawn_choreography` casts bodies (mocap-followup; `src/renderer/control/handler.ts`,
  `mcp/tools.json`, `AGENTS.md`, `mcp/README.md`): the tool takes the Choreographer's
  `bodies`, `[men's, women's]` person asset ids, checked as `spawn_sequence`'s are (one
  `castBodies` for both; a bot only with the library), so an agent can cast the mocap
  bots in a dance, fight or chase routine; a routine fight of two hands them to the
  Fight Director as its fighters (`RoutineSpec.bodies`, as the panel does). Test:
  `tests/e2e/mocap-bots.spec.ts` (a hip-hop routine and a routine fight of two cast as
  Y Bot and X Bot through the tool; a non-person body refused).
- The newest hold rules under test (mocap-followup; `tests/unit/weapon-hold-rules.test.ts`
  (new), no engine change): on the fixture bot and synthetic clips, the lift cut (a
  forward-lift run snapping to a hand behind the back: the eased lift is scaled back,
  every frame clear), the on-pose refine keeping its clearest turn (overlays no turn
  clears: never deeper than the clip's curve), the elbow way (a fist under the chin opens
  the elbow; a fist a forward lift frees keeps it; a shield never opens it) and the
  shield-only hand pad (a shield ≥ 2 cm off the other hand; a pistol beside the other hand
  not turned). Each test fails with its rule disabled (mutated copies of `weapon-hold.ts`,
  `.maestro/mocap-followup/mutate.sh`).
- The Choreographer's foot chase runs on tracks (qa-fixes, mocap-qa bugs 1, 2 and 5;
  `src/engine/chase-tracks.ts` (new), `src/engine/choreography.ts`, `src/engine/evaluate.ts`):
  upstream laid each scripted beat (vault, skid-stop, stumble, the ending's fall and tackle)
  at one fixed spot while the travel samples inside its window stayed on the path, so a
  performer ran ahead and snapped back (3.4–5.3 m in one frame); the pursuers' start
  clamped to the path's start, so the whole cast began on one spot; the pursuer's skid was
  laid 1.5 m past its own spot, on the runner. `chaseRoutine` now calls `chaseOnTracks`
  (`alongPath` and `overlayAt` go): every performer has an arc distance along the same
  seeded serpentine as a pure function of time and every mark comes off it. The path runs
  on straight past its start, so the pursuers start 3.5 m and 5.1 m behind the runner. A
  beat rides the track: its keyframe pose plays over the run while the root keeps going
  (a bot keeps the pose over its run loop; the library's trip clip is a fall), marked
  `ride` so the floor rule leaves its height (the run grounds it; on a bot the rule had
  sunk the run loop's toes 12–31 cm). The runner's skid brakes to a quarter of its speed
  and back; the pursuers, laid against the runner's track, brake with it; each stays
  0.9 m along the path behind the one ahead. Caught: from 1.6 s before the end the
  runner falls forward with its momentum (`trip-and-fall-flat`; a bot plays its clip)
  and the tackler closes from its gap to 0.45 m behind it on contact; escape: the
  pursuer brakes to a stop, hands on its hips. The evaluator's speed on the instant a
  leg arrives at a mark now looks back (it read 0, and a bot stood for that frame).
  QA's chase (seeds 7, 3, 21, people and bots): frames over 0.45 m 44–68 → 0, worst
  0.25 m; hips under 35 cm only after the tackle's contact; lowest rendered toe −31 cm
  → −0.1 cm. Test: `tests/unit/chase-tracks.test.ts` (new; fails on 7d9e5c1).
- Tools wait for the Mixamo clips (qa-fixes, mocap-qa bug 3; `src/engine/mocap/registry.ts`,
  `src/renderer/mocap/library.ts`, `src/renderer/control/handler.ts`, `src/renderer/store.ts`, `src/main/control.ts`,
  `mcp/tools.json`, `AGENTS.md`, `mcp/README.md`): the bots' bodies load seconds before their
  96 clips, so a bot fight staged in between solved on keyframe moves and kept them on the
  timeline (the prompt, which re-solves at export, then described another fight and lost a
  beat). The library's load is tracked in the engine registry (`trackMocapLoad`,
  `mocapLoadDone`, `waitForMocap`); `stage_fight`, `update_fight`, `spawn_sequence` /
  `spawn_choreography` with bot bodies, and `choreograph_entities` / `apply_motion` on bots
  wait for it (at most 120 s; after that the call fails and stages nothing), and so does the
  Fight Director's and the Choreographer's staging notice (`fightNotice`). `get_state`
  reports `mocap: { ready, bots, clips }`. The control server gives those six tools 180 s
  instead of 30 s. Test: `tests/e2e/mocap-race.spec.ts` (new; the clip reads held back in
  the main process).
- Bot feet step instead of gliding (qa-fixes, mocap-qa bug 4; `src/engine/mocap/footwork.ts`
  (new), `src/engine/mocap/clip-marks.ts`, `clip.ts`, `src/engine/fight/solve.ts`,
  `src/engine/evaluate.ts`, `src/engine/types.ts`): where a bot's marks carried its root
  further, or turned it more, than its clips do (a fight's step-in, walk back to guard,
  stagger, push), the clips' planted feet rode along. The evaluator now finds those windows
  on a bot's track (runs of posed clip legs travelling past the clip's own root travel;
  each crossfade between two clips on its own) and hands the pose the travel and turn,
  done and in all (`ClipState.step`, optional); the pose holds each grounded foot and steps
  it in turn, front foot first, at most 0.4 m a step, lifted while the other stands on
  the floor, by two-bone leg IK (the hips sink at most 8 cm for a step's reach). Feet off
  the floor, falls, and in-place travelling loops keep the clip's feet. The solver lays a
  bot's step-in and walk back to guard between two clips as a posed crossfade (no walk
  loop under a clip blend, which had snapped the hips 12 cm in a frame); a keyframe move
  steps in on the idle, then crossfades into its first pose. The solve's own checks read
  the bots without footwork (`ShotEvaluator`'s new `footwork` option), so its separation
  is unchanged. QA's run3 fight (rendered bones, QA's `skate-runs`): slide runs over 15 cm
  BRUNO 16 → 0, KIRA 20 → 5 (all in the keyframe spinning back kick, hips still); the
  worst toe slide while the hips travel 111 → 13 cm (the jab clip's own retreat); contact
  0.21 cm before and after. Test: `tests/unit/mocap-footwork.test.ts` (new; 7 of 8 fail
  on 7d9e5c1's sources).
- The nightclub's light cones stay out of exports (qa-fixes, mocap-qa bug 6;
  `src/renderer/viewport/builders.ts`, `src/renderer/viewport/SceneManager.ts`): the four
  translucent coloured cones turning through the room washed a frame green whenever one
  passed the lens, drew as solid cones in the depth pass, and went unnamed in the prompt, so
  a video model could read them as pyramids. They are blocking dressing now: tagged
  `userData.editorOnly`, which `renderFrameAt` hides in every pass (and puts back), so the
  viewport keeps them. Test: `tests/e2e/export-editor-only.spec.ts` (new; a camera inside a
  cone, clean and depth: 172,794 pixel values differed from the frame without the cones
  before, none after).
- The prompt's action words for stunts, falls and chases (qa-fixes, mocap-qa bug 7;
  `src/engine/prompt-scene.ts`, `src/engine/mocap/library-clips.ts`): stunts and falls read
  "does a knocked down", "does a vault obstacle"; they now say what the body does ("is knocked
  down", "vaults an obstacle", "trips and falls flat", "skids to a stop", "lunges into a
  tackle"; a table with the plural for several subjects). A bot's trip clip is named as the
  trip and fall it is. A move runs on through a change of pace (jog, run), a pause of up to
  0.75 s and the motions played on the way, as long as it keeps its direction, named by the
  gait that covers most of it; a motion's own posed travel is the motion's phrase, not a
  move. Pursuers in a line all chase the runner in front ("COP 1 and COP 2 chase RUNNER";
  the second used to chase the first), each named once, and the same subject doing the same
  again says it once. QA's chase (seed 7, caught, bots) went from 16 sentences with "RUNNER
  does a knocked down" and runs back and forth to 8, every cast member in the action. Test:
  `tests/unit/prompt-words.test.ts` (new; all 5 fail on 7d9e5c1's sources).
- A fight that runs past its shot says so (qa-fixes, mocap-qa bug 8; `src/renderer/store.ts`):
  `stage_fight` and `update_fight` share the fit rule (the shot grows only when a beat would
  drop, so a last reaction may run past the end, as H3's 15 s cap needs); nothing said so:
  QA's `update_fight` moved the fight's end to 20.85 s in an 18.5 s shot without a word. Both now
  warn "The fight ends at 20.9 s, after the shot's 18.5 s: set the shot to 21.5 s to see it
  all". Test: `tests/unit/fight-resolve.test.ts` (extended).
- Exports take the viewport's look (export-look T1; `src/renderer/viewport/look.ts` new,
  `src/renderer/viewport/SceneManager.ts`, `src/renderer/export/exporter.ts`,
  `src/renderer/viewport/environment.ts`): the viewport tone-maps with ACES at exposure 1.45
  and the export renderer applied none, so a clip came out flatter and darker than the editor
  (a night scene lighter); only the physical sky was compensated, by a hand-written ACES in
  its shader. Both renderers now take the look from `look.ts`, three applies it once per
  material, the sky only scales its radiance (`exposeSky`, was `toneMapSky`), and
  `renderFrameAt` renders the depth and normal passes with no tone mapping. Export frame
  against the viewport's own frame of the same camera, time and size (Deliver mode, mean
  luminance 0–255), before → after: day street 120.3 / 127.9 → 127.9 / 127.9, gym fight
  57.6 / 62.5 → equal, nightclub 21.9 / 18.2 → equal, midday sky 165.9 / 174.9 → equal, night
  street 28.3 / 23.6 → equal; worst 7×7 probe 39.2 → 0.1 levels; depth frames byte-identical
  before and after (`.maestro/export-look/`). Test: `tests/e2e/export-look.spec.ts` (new; 3 of
  3 fail on edf6dc0), `tests/unit/environment.test.ts` (extended).
- The night cast reads (export-look T2; `src/renderer/viewport/cast-fill.ts` new,
  `src/renderer/viewport/SceneManager.ts`): the night preset (moon 0.7, sky 0.4) left the bodies
  darker than the street behind them. A cool, shadowless directional fill now shines from the
  shot camera, 3° below its view axis, on the night preset only (hidden for the rest, so their
  shaders are unchanged); it follows the shot camera's pose at t, so it is deterministic and the
  viewport and exports agree. A raised ambient was the other option and lifts the street and
  walls as much as the cast. Intensity 0.9 and the angle come from a sweep
  (`.maestro/export-look/tune-a`, `tune-b`). Night street with a classic man, a mannequin woman
  and both mocap bots, cast silhouette from the normal pass, clean-frame mean luminance (0–255),
  after T1 → after T2: cast 19.6 → 74.9, the rest of the frame 24.1 → 26.9 (+11 %), cast / rest
  0.81 → 2.78; darkest body (the classic man) 12.7 → 52.5. Test: `tests/unit/cast-fill.test.ts`
  (new), `tests/e2e/export-look.spec.ts` (extended; the night test fails without the fill).
- Export profiles for LTX 2.3 Render to Real, Kling V3 Omni and Seedance 2.5 (export-look T3;
  `src/engine/profiles.ts`, `src/engine/profile-limits.ts`, `src/renderer/control/handler.ts`,
  `src/renderer/export/exporter.ts`, `mcp/tools.json`, `docs/generator-profiles.md`,
  `mcp/README.md`, `AGENTS.md`): `ltx-2.3-render-to-real` (720p up to ~6 s, 480p up to ~15 s,
  ≤ 361 frames; exports at 720p), `kling-v3-omni` (3–10 s base video, prompt ≤ 2500 characters,
  a clause that asks for the base video's camera outright, since Kling follows it loosely) and
  `seedance-2.5` (4–15 s, a guiding reference video at 720p, the generic motion-reference
  prompt), with CLAUDE.md's limits and the model pages where it is silent. New optional fields
  `minDuration`, `maxFrames` and `resolutionCaps` add warnings in Deliver and `export_shot` (too
  short; too many frames for the shot's fps; a 6–15 s LTX shot is told to pick 480p) and come
  back from `list_export_profiles`; previs profiles (hosted models) no longer get a ComfyUI
  workflow. No generation was started. Test: `tests/unit/profiles-models.test.ts` (new; 9 of 10
  fail on e39ae56), `tests/e2e/export-look.spec.ts` (extended).
- `export-flush.spec.ts` compares a frame only while the GPU holds still (export-look T4;
  `tests/e2e/export-flush.spec.ts`, fork test): on ANGLE / D3D11 (RTX 3070 Ti) a render's floats
  move by one ulp while the page composites and as the GPU warms up after an idle gap, so the
  plain-vs-flushed comparison of one frame flipped a value now and then (the edf6dc0 build too,
  more often with the ACES look). Each comparison now renders a plain frame on both sides of the
  flushed one with the viewport stopped; when the two plain frames differ the GPU moved and the
  comparison is retaken, and when they match the flushed frame must match exactly. Real spec
  runs: 4 of 6 failed at HEAD, 5 of 6 with a 2.5 s settle instead, 0 of 8 bracketed. A quiet
  export (settle, no progress repaint) made double exports differ more and was dropped; the
  finding is a `BACKLOG.md` Issue.
- Choreographer routines stay on the set (set-routines T1; `src/engine/routine-set.ts` and
  `src/renderer/routine-set.ts` new, `src/engine/chase-tracks.ts`, `src/engine/choreography.ts`,
  `src/renderer/store.ts`, `src/renderer/control/handler.ts`, `mcp/tools.json`): the chase ran its serpentine along
  the routine's heading whatever stood there and the dances stood where they were clicked, so
  QA's chase (mocap-qa run2) left Downtown's 36 m tile after 2 s, and in the Alley and the
  Nightclub it started in the walls and off the tile; six dancers changing formation in the
  Alley walked into its walls. The set now comes in as data read off the built kits: floors
  (pieces under 0.35 m: ground, street, kerbs), streets (flat strips ≥ 12 m × 3 m, 2.5 : 1) and
  solids (pieces between 0.35 m and 1.9 m, shop glass included; editor-only and animated dressing
  left out); static props are solids. A chase runs along the street nearest the click (the
  longest clear lane of it), else along the longest clear line through the most open spot near
  the click, its root 0.6 m from every solid and the floor's edge; the runner starts at the
  click while the room ahead holds the run, else the route slides back along the street; a
  straight run too short for a running pace (3 m/s while running) turns into a lap (corners ≤
  100°, 3 m from its own earlier stretches); the weave stays on the street and clear; the fall
  (a bot's clip travel included) lands clear. A set that holds less than the Duration at a run
  gets the longest shorter chase that runs, then everyone holds or slows to a stop, and a
  warning says so. Dances and fights shift (≤ 8 m), then turn (15° steps), to the nearest spot
  where every formation spot and walk is clear, else they stay and warn. What moved (notes) and
  what doesn't fit (warnings) go to the toast and to `spawn_choreography` /
  `choreograph_entities` (`notes`, `warnings`). A scene with no floor and no solid stages
  exactly as before. QA's chase (seeds 7, 3, 21) and two dances (QA's 4-dancer line, 6 dancers
  changing formation) on Downtown, Alley and Nightclub, people and bots, frames (of 193) with a
  hip in a solid / off the tile, edf6dc0 → now: Downtown chases 0–2 / 144–148 → 0 / 0; Alley
  chases 0–3 / all → 0 / 0 (cut to 4.25–6 s at a run); Nightclub chases 3–4 / all → 0 / 0
  (a lap); the Alley's 6 dancers 10–11 / 0–116 → 0 / 0 (turned 90°); every other dance 0 / 0
  before and after. Root steps ≤ 0.25 m a frame (qa-fixes' bar 0.45 m).
  Tests: `tests/unit/routine-set.test.ts` (new, synthetic sets: 12 of 13 fail on edf6dc0's
  routines), `tests/unit/routine-set-store.test.ts` (new, the real kits through the store).
- A chase's follow cameras keep the other cast out of the lens, and a tracking camera keeps a
  fallen person in frame (set-routines T2; `src/engine/track-aim.ts` new,
  `src/engine/camera-clear.ts`, `src/engine/evaluate.ts`): people-follow moves let other cast
  come 0.5 m from the lens, so on QA's chase a follow-behind camera sat among the pursuers, their
  heads filling up to the whole frame over the runner; and the aim lock looked 0.8 of a subject's
  height over its root, so the caught runner fell out of the bottom of the lead-the-subject frame.
  A follow move now keeps other cast 2.5 m from the lens and anyone between the lens and the
  subject under 10 % of the frame (cast beside or beyond the subject is the scene); its path is
  checked every frame; a move blocked most of the time takes one steady offset for every mark
  when one stays clear (QA's follow-behind becomes a side track, swung 90°) instead of dodging
  mark by mark. The aim lock eases onto the middle of a person's posed body once its head drops
  below the standing aim point; standing people and everything else are aimed as before. QA's
  chase (Downtown, seed 7, bots), frames of 192, edf6dc0 → now: follow-behind, cast < 2.5 m from
  the lens 179 → 0, cast in front of the runner over 10 % of the frame 174 → 0 (largest 97.6 % →
  0), over the runner's head or chest 133 → 0, camera ≤ 0.18 m and 1.9° a frame;
  lead-the-subject, runner's hips and head in frame 0.94 → 1.00, in the last 0.5 s 0/12 → 12/12.
  Test: `tests/unit/follow-cast.test.ts` (new; 3 of 3 fail on edf6dc0).
- The chase's bots stop sliding where the motion changes at a run (set-routines T3;
  `src/engine/mocap/loop-phase.ts` new, `src/engine/mocap/gait-clips.ts`,
  `src/renderer/mocap/scene.ts`, `src/engine/evaluate.ts`, `src/engine/types.ts`,
  `src/engine/chase-tracks.ts`, `src/engine/choreography.ts`, `src/engine/mocap/library-clips.ts`,
  `src/engine/mocap/clip-marks.ts`, `src/engine/prompt-scene.ts`): on QA's chase a bot's foot slid
  up to 1.1 m. A leg into a posed move walked (upstream walks into any mark that doesn't travel),
  so the runner walked into its fall and the tackler into its tackle at 4.6–5 m/s; the travel
  marks took their gait from the speed at the mark, so a pursuer braking behind the tackle walked
  at 3.8 m/s; a gait crossfade froze the loop fading out, its planted foot riding the body, and
  the two loops had no foot phase in common; the trip clip walks for 0.9 s before it trips, so the
  runner braked to 1.5 m/s with the clip's first pose dragged along the street; the keyframe
  tackle's push-off swept a foot along the floor. Now a leg into a posed move keeps the travelling
  gait it departs with unless its pace is too slow for it; each travel mark of the chase takes the
  gait of the leg arriving at it, a bot runner runs from the start (the library's jog is a 1.5 m/s
  jog) and the chase is under way on its first frame; a pursuer following another brakes at most
  6 m/s². Every gait loop of a bot plays at the bot's one foot phase (`EntityState.loopPhase`,
  from each loop's left-foot touchdown, `ClipWarp.origin`, per foot cycle, `ClipWarp.cycles`), and
  the loop fading out of a crossfade goes on at it, so both loops have the same foot down. The
  caught runner's fall on a bot plays the trip clip from its dive (`RUN_FROM`: 1.06 s, both feet
  off the floor at 3.7–4 m/s), and a bot tackler dives on the same clip with the runner from where
  it runs; its marks name the tackle (`MarkClip.as`), so the prompt still says "lunges into a
  tackle". Keyframe bodies keep the lunge. QA's Downtown chase on bots, seeds 7 / 3 / 21, foot
  slides over 15 cm, edf6dc0 → now: runs 13 / 13 / 16 → 3 / 6 / 2, worst 104 / 89 / 111 cm →
  32 / 24 / 29 cm; at the run into the trip 104 / 76 / 27 cm and in the tackle 71 cm → none; the
  pursuer braking behind 79 / 89 / 111 → 32 / 19 / 29 cm. The escape ending: runs 28 → 14, worst
  88 → 38 cm. T1's and T2's numbers hold on the same probes. Tests:
  `tests/unit/chase-blends.test.ts` and `tests/unit/loop-phase.test.ts` (new; 8 of 9 and 3 of 3
  fail on edf6dc0), `tests/unit/motion-floor.test.ts` (extended: a leg into a motion may run where
  upstream walks).
- A bot fight's push after a blow eases in (bot-slides T1; `src/engine/fight/solve.ts`): after a
  blow the solver keeps the two bots' skins apart (`separate`), and its push ramped from nothing at
  the impact to all of it on the first frame that overlapped, which is the frame after the impact
  when the blow follows through (a blocked jab, a front kick's foot): 8–9 cm of push in one frame,
  so the hips snapped and both feet slid. Now the push eases in at most 1 m/s (`SEP_RATE`, 4.2 cm
  a frame); a frame on its way in may sit 1.5 cm in the other body after a block (`SEP_NEAR`),
  no more than 1 cm after a landed hit, and the attacker gives way too where the defender alone
  can't keep that. Where easing can't keep every frame within its bar (a power-1 kick combo), the
  push lands at once as before. QA's run3 fight (`.maestro/bot-slides/fight-run3-*.txt`), d916477
  → now, hips step / snap (the step less the mean of its neighbours'): KIRA 0.83 s 9.1 / 8.7 →
  4.9 / 2.4 cm, BRUNO 4.50 s 11.0 / 9.1 → 6.3 / 4.1 cm; contact 0.21 cm and the overlap within two
  frames of every impact (≤ 2.03 cm, QA's bar 3 cm) unchanged. Test:
  `tests/unit/fight-separate-ease.test.ts` (new, skinned fixture bots; fails on d916477).
- A bot's keyframe move plays over its fight idle (bot-slides T2; `src/engine/fight/solve.ts`,
  `src/engine/mocap/clip-marks.ts`): a strike the library has no clip for (the spinning back kick,
  the spinning backfist) crossfaded a bot from its idle's staggered stance into the keyframe rig's
  feet-together first pose and back, and the standing leg followed the keyframes' small hip and
  knee turns, so both feet slid 17–53 cm with the hips still. Now a bare-handed bot plays such a
  move over its idle on shot time (`overIdle`) when the legs it stands on hold within 0.25 rad of
  its first key (`playsOverIdle`: the spinning kick and backfist, the teep; the sweep, the shoves
  and the tackles crouch or lunge on theirs and keep their crossfaded keyframes): the keys carry
  the idle and the move's change from its first key as an overlay, on the idle's own root travel,
  so the stance stays; the legs keep the idle's planted feet but a kicking leg on the keys that
  lift its foot 10 cm off the floor, lifted off and set down straight (a key with the thigh
  forward and the knee bent twice that, a third into the way off and from the end of the way
  back). A footwork window no longer runs on over marks that hold the body still (an idle's sway
  under them is no step). QA's run3 fight, KIRA 6.0–8.0 s (`.maestro/bot-slides/fight-run3-*.txt`),
  d916477 → now: foot-slide runs over 5 cm 5 (17–53 cm, hips still) → 0; the pivot toe travels
  2.5 cm over the 1.5 s move; contact 0 cm. On the real library (`mocap-fights-real`'s scripts)
  the teep's overlap at its impact drops from 2.5 to 0.2–0.4 cm. One push left: Y Bot's spinning
  backfist KO on X Bot lands from 8 cm closer, so on the frame after it both bodies are pushed 9 cm
  apart at once (the push's fallback, `separate()`). Tests: `tests/unit/mocap-footwork.test.ts`
  and `tests/unit/mocap-fights-solve.test.ts` (their keyframe-move cases now ask for the move over
  the idle, the pivot foot still and the kicking foot back on its spot, and a sweep and a tackle
  still crossfaded; the first two fail on d916477).
- A bot on its first mark reads its first leg's speed (bot-slides T3; `src/engine/evaluate.ts`): at
  the first mark the evaluator reported speed 0 even where the first leg sets off at once, so a
  bot running from frame 0 (QA's chase runner) stood on frame 0 and crossfaded into its run, its
  feet sliding 15–17 cm. Now a bot there reads the leg's speed as it sets off (a hold or an ease
  out still reads 0; every other body as upstream). QA's Downtown chase on bots, seeds 7 / 3 / 21,
  caught / escape, foot-slide runs over 15 cm, d916477 → now: 3 / 6 / 2 → 2 / 5 / 1 and 6 / 3 / 5
  → 5 / 3 / 4 (the first frame's gone everywhere). Left: keyframe legs over the run loop (the
  skid and stumble beats, 17–37 cm), run ↔ walk gait crossfades (18–32 cm) and one stop into a
  standing pose (38 cm). Test: `tests/unit/bot-first-frame.test.ts` (new; fails on d916477).
- Fight solves remembered in the engine (fight-speed T1; `src/engine/fight/solve-memo.ts` new,
  `src/renderer/store.ts`, `src/engine/prompt-scene.ts`; plan
  `docs/plans/2026-10-23-fight-speed.md`): the store's memo of the last 16 fight solutions (by
  the fight, the fighters' inputs, the shot's timing, the props, the loaded bots and clips) moves
  into the engine as `solveFightMemo`, and the prompt's action section reads it too: the Deliver
  panel's prompt solved every fight of the scene again on every edit (a bot fight: seconds a
  time); now a fight solves once per change to its inputs, and in a scene without props the
  prompt reads the staged fight's own solve (no props and an empty prop list are one key). The
  solver is untouched: the 14 `mocap-fights-real` scripts both ways and QA's run3 solve to
  byte-equal marks and reports. Test: `tests/unit/fight-solve-memo.test.ts` (new).
- Bot fights stage off the main thread (fight-speed T2; `src/renderer/fight-offthread.ts` and
  `src/renderer/fight-worker.ts` new; `src/engine/fight/solve-memo.ts`, `src/renderer/store.ts`,
  `src/renderer/mocap/library.ts`, `src/renderer/control/handler.ts`,
  `src/renderer/panels/FightDirector.tsx`, `AGENTS.md`): staging or re-solving a Y Bot vs X Bot
  fight ran its solves (seconds each) on the renderer's main thread behind "Staging fight…".
  Now `offThread` runs the store action in planning mode (a solve the memo doesn't have stops
  it, `store.mutate` edits a throwaway copy), solves what it stopped at in a worker, remembers
  it, and runs the action for real once every solve hits: the same marks, report, undo step and
  ids as before. The worker's engine has the same bots and clips: the renderer relays each
  registration to it, in order. `stageFight` takes the ids an earlier run made
  (`StageFightInput.ids`). MCP `stage_fight` / `update_fight` (and a routine or sequence fight
  of two bots, which answers once it has staged), the Fight Director's Stage, Apply and
  Re-solve, and the Choreographer's routine fights stage this way; without a worker (Vitest)
  or when it fails, the solve runs on the main thread as before. Built app, MCP stage of a
  bot combos fight: before, one 10.2 s main-thread task and a 10.5 s frame gap; now the app
  draws 210 frames while it solves (worst gap 89 ms, longest task 89 ms), and the fight equals
  the same staging solved on the main thread. Tests: `tests/unit/fight-offthread.test.ts`,
  `tests/e2e/fight-worker.spec.ts` (new).
- Fight reads solve off the main thread too (fight-speed T3; `src/renderer/fight-offthread.ts`,
  `src/engine/fight/solve-memo.ts`, `src/renderer/panels/FightDirector.tsx`,
  `src/renderer/panels/DeliverPanel.tsx`, `src/renderer/export/exporter.ts`,
  `src/renderer/control/handler.ts`): the Fight Director's live report (a project just opened)
  and the Deliver panel's prompt (a fight staged among props: the prompt solves without them)
  solved on the main thread while they rendered; now `readSoon` gives the memo's answer, or
  starts the solve in the worker and renders again when it is in (the prompt box says it is
  solving the fight meanwhile; Copy waits). MCP `set_shot` (the shot's fights re-solved),
  `get_fight`, `fight_coverage`, `export_shot`'s prompt and the export's `prompt.txt` (now
  generated once) solve through `offThread`. A solve asked again while the worker has it is
  asked once; one the worker can't answer is solved on the main thread from then on. The
  Timeline's and Inspector's duration and fps edits still re-solve on the main thread (a
  controlled number field can't wait for the worker). Tests: `tests/unit/fight-offthread.test.ts`
  (reads, MCP `set_shot` → `get_fight`), `tests/e2e/fight-worker.spec.ts` (`set_shot`, the
  Deliver prompt).
- A bot's bounding sphere from its bones (fight-speed T4; `src/renderer/mocap/body.ts`): a bot
  clears its skinned meshes' bounds every frame (so the export's depth range and top-down fit
  measure the posed body), and three's draw sort then measured the sphere again by skinning every
  vertex on the CPU, 8–9 ms a mesh, two meshes a bot, every frame. Now each skinned mesh's sphere
  comes from its bones: every skin influence moves its vertex rigidly with its bone, so the vertex
  lies within that bone's reach (the furthest skin it moves, measured once per skin at bind) of
  its joint, and the sphere around those balls holds the whole posed skin (larger than the skin's
  own, never smaller; the bot is never culled, it only orders the draw and starts a pick). The box
  stays the skin's own (exports measure it). Real library: every vertex inside on 34 clips × 4
  times, radius ≤ 1.17 / 1.33 × the skin's, 0.02–0.04 ms a call. Test:
  `tests/unit/bot-bounds.test.ts` (new).
- An export's depth range from each frame's own pose (fight-speed T5;
  `src/renderer/viewport/SceneManager.ts`): `measureDepthRange` measured a moving bot where the
  last render left it (`Box3.setFromObject` updates an object's world matrix, a skinned mesh's
  bind inverse only moves on `updateMatrixWorld`), so a depth pass's shot-wide range hung on what
  rendered before it: the playhead's frame on a depth-only export, the clean pass's last frame
  after one. It now updates the scene's world matrices before it measures. This changes depth
  output on purpose wherever a bot moves (a bot fight's depth mp4 is a new file); the clean pass
  is unchanged (the same bytes) and the normal pass never measures. A combos fight on bots, 10 s:
  depth-only exports from playhead 2 and 8 and the depth after the clean pass were 3 different
  files, now byte-identical. Test: `tests/e2e/mocap-bots.spec.ts` (a bot fight exports the same
  depth from any playhead, with or without the clean pass before it).
- Fight coverage keeps the set out of the sightline (shot-clear T1; `src/engine/camera-clear.ts`,
  `src/renderer/camera-view.ts`, `src/renderer/store.ts`, `src/engine/evaluate.ts`): the gym's
  master wide framed the black bench in front of the fighters' feet, because a view only checked
  rays to the head, chest and pelvis. A view now also measures `setCover`: the share of each
  framed subject's projected box (its posed rig points padded half a body width, clipped to the
  frame) that a set box covers in front of it, by a 12 × 16 grid of rays. Shot words
  (`frame_shot`, every `fight_coverage` mode) and framing presets reject a view whose cover is
  over 10 % on any sample, and the view a search picks is then checked on every frame of its span
  (a frame it fails joins the samples and the search runs again: a fighter's step swung a held
  framing into the alley wall between two samples). Coverage framings are checked from the start
  of the 0.4 s move into them; a coverage over-the-shoulder beat with no clear view (it can only
  rise; the bus shelter's roof) becomes the MS two-shot on the same side; when no view holds on
  every frame, the one clear on the most frames is kept (it was the one never inside a wall's
  margin on the samples, which kept a wide two-shot behind the alley wall); and coverage and
  `frame_shot` start from the lens the camera was asked for (`baseLens`), not the last framing's
  (one coverage run's over-the-shoulder 68 mm put the next run's wide two-shot 14 m back, outside
  the alley). A shot words mark moved closer on a wider lens now plays as asked: the mark keeps
  the solved focal length, `closer` already in it, and the per-frame solve took that as its lens
  and applied `closer` again (0.55 played as 0.30: a wide two-shot on 11 mm with the near fighter
  filling the frame); `solveShotMark` divides it back out. QA's run3 fight (bots) in the gym at
  (0, −2), along the alley at (0, 3) and by the downtown bus shelter, 4 modes × 2 sides, every
  frame at 24 fps: runs with frames where a set piece covers over 10 % of a fighter's box, HEAD 11
  of 24 (gym master right 128/360 frames, alley follow right 301/360 of solid wall, the lens
  inside the gym's mirror for 3), now 4 of 24, each one frame at 10.3 % (the dumpster at a downed
  fighter's feet, at the 10 % line), and the lens never inside the set. A coverage call on bots
  takes 0.4–3.5 s, 6.1 s when no view holds on every frame (HEAD 0.05–3.3 s). Tests:
  `tests/unit/set-cover.test.ts`, `tests/unit/shot-clear-store.test.ts` (new).
- Camera moves fitted to the set (shot-clear T2; `src/engine/move-clear.ts` (new),
  `src/engine/camera-clear.ts`, `src/renderer/camera-view.ts`,
  `src/renderer/viewport/SceneManager.ts`): only people-follow moves kept clear of the set, so an
  orbit inside the alley kit rendered wall. `applyCameraMove` now fits every other preset round
  its subject (`clearMove`): the whole move at once, so it keeps its shape, about the subject's
  aim point at each mark's time: closer on a wider lens (≥ 12 mm), raised, its sweep from the
  first mark cut to ¾ / ½ / ¼ and turned round the subject, the nearest fit whose lens stays out
  of the set and whose subject's box the set covers no more than 20 % on every frame. A clear move
  is unchanged; when no fit is clear the one clear on the most frames is kept and the tool result
  and toast carry a warning (`apply_camera_move` `note` / `warning`). The 39 presets round a
  person in the alley and downtown, from a camera 5 m in front and 5 m off 45° (156 moves, every
  frame): moves with blocked frames and no warning, HEAD 49, now 0 (2 warn: the high drone orbit
  can't clear the alley's 8 m walls). A fit takes ≤ 0.4 s, 1.9 s when none is clear. Test:
  `tests/unit/move-clear.test.ts` (new).
- A bot's plain sit gait sits on its seat prop's top (shot-clear T3; `src/engine/mocap/gait-clips.ts`,
  `src/engine/mocap/library-clips.ts`, `src/renderer/viewport/SceneManager.ts`,
  `src/renderer/viewport/builders.ts`, `src/renderer/mocap/body.ts`): over a seat prop the `sit` gait
  played the chair idle at the take's own height (~0.42 m), so a bot on a stool sat inside it. The
  renderer now passes the seat's top (`AnimInput.seat`, `seatTopOver`, the sit-down's own formula)
  and the gait loop rests on it through `seatLift`, as a sit-down's clip marks do. Real library, the
  chair loop on both bots: the hips' lowest point off the seat top, worst over the loop, stool
  22.9 / 25.1 cm, chair 5.9 / 8.1 cm, couch 12.4 / 14.6 cm, office chair 27.9 / 30.1 cm, now 0.0 cm,
  feet on the floor; built app, Y Bot's Hips on a stool 0.597 → 0.887 m, on a chair 0.597 → 0.677 m.
  Test: `tests/unit/mocap-seats.test.ts` (extended).
- An open road under a car chase (street-kit T1; `src/engine/road-kit.ts`, `src/engine/vehicles.ts`,
  `src/renderer/viewport/road-kit.ts` (new), `src/engine/sequences.ts`, `src/engine/assets.ts`,
  `src/renderer/viewport/builders.ts`, `src/renderer/store.ts`, `src/renderer/control/handler.ts`,
  `src/renderer/panels/Library.tsx`, `mcp/tools.json`): the street kits are 20–36 m tiles and a 6 s
  chase covers ~90 m, so the cars drove off the set within two seconds. `env.openRoad` ("Open
  road") is a city street whose drivable length is `params.length`: asphalt to kerbs at ±5.5 m with
  centre and lane dashes, sidewalks to ±9 m, a lamp post every 15 m each side, a front row of
  buildings with a storefront band and window rows, a taller back row, and an end block across each
  end, so a camera looking down the street sees a facade, never the empty ground; widths and heights
  come from an index hash, and its surfaces sit 2 mm over a standard kit's. The layout is engine
  data (`roadLayout`); a building and its bands draw as one mesh, so the set readers see one box.
  The Library / `spawn_sequence` car chase now lays one under itself in the same undo step (the
  road isn't selected), from 40 m behind the last car's start to 45 m past the lead's end, or runs
  along the open road it is placed on (snapped to its centre line and axis) and lengthens it
  (`spawn_sequence` returns `roadId`). Each car drives one smooth line at the chase's pace from the
  first frame to the last (two marks, the weave in `via` points, no easing: the shot starts
  mid-chase, no heading snaps at a mark; the old 160 m cap went with the void). `vehicles.ts` holds
  each vehicle's box as the builders draw it (the catalog footprint is a placement radius). The
  chase (both styles, 2–4 cars, 6 / 15 s), every frame at 24 fps: car-frames with a corner off the
  street, HEAD staged on Downtown along its street 7143 of 8668, now 0 of 8668 (no two cars
  overlap, no heading step over 2°); void (a ray below the horizon meeting no set, car or kit floor)
  from three live shot-words cameras on the lead, worst frame HEAD on Downtown 11–64 %, now 0 %.
  Test: `tests/unit/road-kit.test.ts` (new).
- Camera moves sized for a vehicle (street-kit T2; `src/engine/camera-moves.ts`, `src/engine/move-clear.ts`,
  `src/engine/vehicles.ts`, `src/renderer/camera-move.ts` (new), `src/renderer/viewport/SceneManager.ts`): the 39
  presets were sized for a person, so on a car the follow, lead and side-track moves rode 1.7 m off
  its bumper and the frame was all car body. `CameraMoveContext.subjectBox` (a vehicle's drawn box)
  makes each preset's near distances (end distances, minimum radii, follow / lead / flank offsets, a
  boom's peak) its longest side / 1.8 m times longer, and a follow height keeps its rise over the aim
  point scaled the same way; aerial altitudes and the low angles stay put, and a person's moves are
  unchanged. `clearMove` then keeps the car whole in frame: a moving car's tracking move rides at its
  speed from the first frame (no eased start or stop), each tracking mark backs off along its own line
  until the car's box fits in 90 % of the frame, marks round a frame that still loses it (a pass over
  the car) back off further, a set fit may not lose the box where the move kept it, and a move that
  still does says so (`leaves LEAD partly out of frame on n of m frames`). The pipeline that was inline
  in `applyCameraMove` is `layCameraMove` (no WebGL), so tests lay moves exactly as the app does. The 39
  presets on a chase's lead car, alone and in a 4-car chase, straight and weaving, the camera starting
  on the road ahead or on the sidewalk (312 moves, every frame at 24 fps): moves that lose the lead's box
  with no warning, HEAD 172, now 0; moves with the lens inside a car's box 0 and 0; 51 warn (40 the
  static moves that look away by design: whip pan, static pan, slow tilt, snap and crash zoom; 11 orbits
  and spirals the street's walls still block on 1–3 % of frames). Laying a move on the road takes 0.44 s
  on average, up to 6.8 s when no set fit is clear (the fallback search). Test:
  `tests/unit/vehicle-moves.test.ts` (new).
- Speed warnings that know what a vehicle can do (street-kit T3; `src/engine/vehicle-speed.ts` (new),
  `src/engine/evaluate.ts`, `src/renderer/panels/Timeline.tsx`, `src/renderer/export/exporter.ts`): upstream
  checks a travel leg against a person's gait speeds times `speedScale`, so a car at a chase's
  15 m/s read as too slow for its "run" (26–135 m/s) and the Timeline told every car to jog. A
  road, rail or water vehicle is now checked on its evaluated path over the shot: its top speed,
  and over each half-second window the change of speed (speeding up, braking) and the turn at the
  mean speed (cornering, v ω), against the class's limits (a sedan 70 m/s, 9 / 11 / 11 m/s²; a bus
  30 m/s, 2.5 / 7 / 4), the worst moment of each kind once per vehicle. A camera that tracks a
  moving subject warns when its marks travel faster than its rig can follow (ground rigs and crane
  8 m/s, drone 30, car mount 70; a mounted camera car always keeps up). They come through the same
  channel, `ShotEvaluator.warnings()`, with a fork `message` the Timeline chips and `metadata.json`
  show; people keep the gait check unchanged. The Library car chase (both styles, 2–4 cars, 6 / 15 s)
  had 180 warnings at HEAD (on Downtown) and 36 after T1, all "try jog"; now 0. `warnings()` is
  worked out once per evaluator: 4 ms on a 15 s 4-car chase. Test: `tests/unit/vehicle-speed.test.ts`
  (new: one per warning, and the chase).
- A car chase that lays its own camera (street-kit T5; `src/renderer/camera-move.ts`, `src/renderer/store.ts`,
  `src/renderer/viewport/SceneManager.ts`, `src/renderer/control/handler.ts`, `mcp/tools.json`): a staged
  chase left the shot camera where it was, at the default pose looking at the origin, so the cars drove
  out of frame and staging needed a camera move and a rig change by hand. Staging a Library /
  `spawn_sequence` car chase on a shot camera with no marks now lays Lead the Subject on the lead car
  through `layCameraMove` (`putCameraMove`, in the same undo step): a camera car in front of LEAD with
  the pursuers behind it in frame; `spawn_sequence` returns `camera` (preset, rig, note / warning). A
  camera with marks is left alone. `layCameraMove` also names the rig a follow or aerial move on a moving
  vehicle needs to keep up (`LaidMove.rig`: Car mount, a drone in the air) while the shot's rig is still
  the default Sticks, and `applyCameraMove` sets it in the same mutate (`apply_camera_move` returns
  `rig`); a rig set by hand stays, and its speed warning with it. The chase as staged (both styles, 2–4
  cars, 6 / 15 s, every frame at 24 fps): the lead's box out of frame, before 3036 of 3036 frames, now 0;
  warnings 0 and 0; pursuers in frame 0.01 → 1.96 per frame. The 13 follow and aerial presets on a
  moving lead (both styles, 2 / 4 cars): camera speed warnings on Sticks 52 of 52 moves, on the rig the
  move names 0. Built app, one click (staged and exported, H3 Max, 15 s, 4 cars): the lead out of frame
  0 of 361 frames in both styles, no warnings. Test: `tests/unit/chase-camera.test.ts` (new).
- Fight coverage off the main thread (main-thread T1; `src/engine/fight/coverage-clear.ts`,
  `src/engine/fight/coverage-memo.ts` (new), `src/engine/fight/coverage.ts`, `src/engine/fight/solve-memo.ts`,
  `src/engine/camera-clear.ts`, `src/engine/shot.ts`, `src/engine/evaluate.ts`, `src/renderer/camera-view.ts`,
  `src/renderer/fight-offthread.ts`, `src/renderer/fight-worker.ts`, `src/renderer/store.ts`): shot-clear's
  every-frame check made a `fight_coverage` call on bots 0.4–6.3 s on the main thread, and the app ran it twice
  (`offThread`'s planning run, then the real one). The solve memo's key leaves out the fight's `coverage`, which the
  solver never reads, so a coverage mode no longer re-solves the fight (every second call did). The search is the
  same, worked out once: a sample's subjects are posed once (`subjectPose`; a shot solve's bodies once per subject),
  each view check once per time and variant, the cast sampled without its camera (`evaluateEntities`), one sample
  store for all of a coverage's framings, and the cover rays cast against each box's cached heading without
  allocating. A coverage's framings (`clearCoverage`, moved from `camera-view.ts`) are remembered by everything they
  read (`coverage-memo.ts`; the marks' ids left out, an action's every run lays fresh ones), so under `offThread` the
  fight worker works them out (a `cover` job beside `solve`) and the store's real run reads them. QA's run3 fight on
  bots, gym / alley / downtown × 4 modes × 2 sides (`.maestro/main-thread/cover.probe.ts`, load 18–65 %): HEAD
  0.43–6.26 s, pre-T1 (3c54c8e) 0.05–3.31 s, now 0.15–0.76 s worked out on one thread and 37–51 ms on the main
  thread with the search in the worker; every case's camera marks equal to HEAD's. Built app, MCP `fight_coverage`
  on the combos fight: HEAD one 0.94–1.29 s task, now none over 50 ms before the commit (the commit's mark rebuild
  and selection box: T2, T3). The 29 fight solutions byte-equal; an export of a covered bot fight equal to HEAD's.
  Tests: `tests/unit/coverage-memo.test.ts` (new), `fight-offthread.test.ts`, `fight-solve-memo.test.ts` (extended),
  e2e `fight-worker.spec.ts` (MCP `fight_coverage` in the worker, equal to the main thread's).

- Staging commit frame (main-thread T2; `src/renderer/viewport/overlay-cache.ts` (new), `src/renderer/viewport/SceneManager.ts`,
  `src/engine/mocap/gait-clips.ts`, `src/renderer/mocap/library.ts`): staging a bot fight cost its commit and first
  frame 207 + 298 ms (HEAD with T1, MCP `stage_fight` of the combos fight; 190 + 198 ms with coverage master). Marks
  share their resources: every mark's tape (two bars and their material) per colour and its number (texture and sprite
  material) per index, a selected lane's time labels per text and colour, each made by the builders' own `markMesh` /
  `labelSprite` once and cloned; a rebuild never disposes the shared ones. A number is a canvas the first time: past
  24 new ones in one task (a staging's hundreds) they are made 48 an idle slice and join the marks still shown then.
  `warmOverlay` compiles the overlay's programs and the selection box's and gizmo's (`compileAsync`, once per renderer and fog) and takes each into use one
  per idle slice: without KHR_parallel_shader_compile three's link stalls the first frame that draws with a program
  (88–99 ms at a staging). A bot's travelling loops are measured (`clipWarp`, cached) one per idle slice once the
  library is in, so the commit's first evaluate measures none (`applyTime` 49 → 5 ms), and `measureWarp`'s floor
  check scans each bone's own points (the 18 clips: 554 → 244 ms, the warps byte-equal). Built app, the same staging
  (`.maestro/main-thread/diag.spec.ts`, load 42–87 %): with T2 alone 180 + 97 ms (154 + 124 with coverage), the rest
  being the selected bots' boxes skinning every vertex in the commit (T3); with T3, 74 + 59 and 70 + 54 ms (with
  coverage master 77 + 72 and 72 + 75, before the numbers' idle slices), no task over 100 ms from the call to the first
  settled frame and no program linked then.
  Editor chrome only: the fight solves (30 dumps) byte-equal, an export of a covered bot fight equal.
  Tests: `tests/unit/overlay-cache.test.ts` (new).

- A selected bot's box (main-thread T3; `src/renderer/mocap/body.ts`, `tests/e2e/fight-worker.spec.ts`): the selection
  box (`BoxHelper`) asks a selected bot's skins for their box every frame, and three's `SkinnedMesh.computeBoundingBox`
  skins every vertex on the CPU (a matrix product per vertex and weight): Stage with 4 bots, 30.3 ms a frame with the
  two fighters selected against 11.8 ms with none (HEAD with T1), and 20 + 28 ms of a staging's commit. A bot skin's
  `computeBoundingBox` is now `skinnedBox`: the same arithmetic in the same order, so the same box to the bit (the
  export's depth range reads it), without the per-vertex costs: each bone's skinning matrix multiplied once a call,
  each distinct (position, skinIndex, skinWeight) skinned once (an FBX skin repeats each point per face: Y Bot 166k
  vertices, 28k distinct), its bind-space position worked out once and its nonzero weights packed, and the divide by
  an affine bone's last row (exactly 1) skipped. A posed Y Bot or X Bot (`.maestro/main-thread/box.probe.ts`): three's
  17–23 ms a frame → 0.7–1.0 ms, the boxes equal to three's to the bit. Built app (`diag.spec.ts`, load 36–93 %): the
  fighters selected 13.5 / 10.5 ms against 11.9 / 8.45 ms with none (+1.6 / +2.05 ms; a prop selected 12.2 / 8.4 ms).
  With main-thread T2, a staging's commit and first frame stay under 100 ms; the fight-worker e2e now holds them to
  150 ms (a loaded run). Tests: `tests/unit/bot-bounds.test.ts` (the box against three's, and a skin whose points
  repeat), e2e `fight-worker.spec.ts`.

- A bot's planted feet stay put through a gait crossfade (chase-feet T1; `src/engine/mocap/plant-lock.ts` (new),
  `src/engine/mocap/footwork.ts`, `src/renderer/mocap/scene.ts`, `src/renderer/mocap/body.ts`,
  `src/renderer/viewport/builders.ts`, `src/renderer/viewport/SceneManager.ts`): a bot braking from a run to a walk (or
  speeding back up) crossfades two loops that have the same foot down at spots their strides put apart, and the blend
  dragged that foot 18–32 cm along the floor. Around a crossfade into a travelling loop, and up to 1.05 s after it, the
  feet are held: `scene.ts` samples the bot's earlier inputs on a fixed 96 Hz grid from the window's first crossfade
  (a function of the document, not of the frame drawn before; each sample worked out once per document, under the
  camera-less evaluator SceneManager passes as `memo`, a crossfade's change found once between the grid samples either
  side), `body.ts` poses each sample with the `resolve` it draws with (`AnimInput.plant`), and `plantCorrection` walks
  them: while a foot's toe or sole is within 2 cm of the floor, its correction cancels the travel of the joint it
  stands on, so it can't jump as it lands; once it lifts, the correction eases out over 0.2 s of its swing. A held foot
  the leg can't reach with the hips sunk up to 8 cm, or one let go of while down (a still pose, or 0.8 s past the last
  crossfade), steps off in a lifted arc over 0.2 s. Two-bone leg IK (`footwork.ts` `reachLeg`, now exported), the
  foot's turn kept; not on a bot holding a weapon. QA's Downtown chase on bots (seeds 7 / 3 / 21, caught and escape,
  `.maestro/chase-feet/skate.probe.ts`): the 10 crossfade slide runs of 18–32 cm → none over 5 cm; slide runs over
  5 cm 68 → 45, none new or longer; a planted toe's largest one-frame move inside a crossfade window 4.8 cm (the stop
  into a standing pose, T2's, unchanged at 7.1); QA's run3 fight: the same report (contacts, overlap, slide runs), the
  bones moved on 11 frames by up to 5.3 cm where a mark clip fades in over a gait crossfade. A bot inside
  a window costs ~0.5–1 ms a frame more (the probe, CPU load 62–90 %). Test: `tests/unit/plant-lock.test.ts` (new).

- A bot steps into a standing pose instead of gliding its feet there (chase-feet T2; `src/engine/mocap/plant-lock.ts`,
  `src/renderer/mocap/scene.ts`): a walk fading into a standing pose (the idle, or a keyframe stand such as the escape's
  hands on hips) blended each planted foot from its stride spot to its spot in the stance, up to 38 cm. The plant lock
  now runs around every gait crossfade, and where the pose stands still a held foot more than 1 cm off its spot steps to
  it (a 0.2 s lifted arc) once the other foot is down and not stepping, the one further off first; past 0.8 s after
  the last crossfade it steps whatever the other foot does. QA's Downtown chase on bots: escape seed 3 COP 1 7.54–7.83 s
  38 cm → 4.8 cm (the trailing foot held, then stepping up once the other lands), seeds 7 / 21 COP 1's stops 14 → under
  5 cm; slide runs over 5 cm 45 → 42 (none new or longer than HEAD's); a planted toe's largest one-frame move inside a
  window 4.8 cm; QA's run3 fight: the same report, the bones moved on 20 frames by up to 6.9 cm (mark clips fading in
  over a gait crossfade). Test: `tests/unit/plant-lock.test.ts` (extended).

- A bot's planted feet stay put under a keyframe beat riding its run (chase-feet T3; `src/engine/mocap/swing-legs.ts`
  (new), `src/engine/mocap/plant-lock.ts` (`boneLow` exported), `src/renderer/mocap/body.ts`,
  `src/renderer/mocap/scene.ts`, `src/renderer/viewport/builders.ts` (`AnimInput.lift`)): the chase's skid, stumble and
  vault put their hip and knee channels on top of the run loop's legs, and on a planted foot that dragged it 17–37 cm.
  A travelling loop under leg channels now shows the beat's pose (its crouch, torso, arms, a swinging leg's tuck) with
  each foot where the loop has it as far as that foot is on the floor (all the way below 3 cm, none above 15 cm),
  reached with two-bone leg IK, the hips sinking where the beat holds them higher than that leg reaches; a root lifted
  15 cm or more over the ground (the vault over its obstacle) keeps the beat's whole legs, as before. QA's Downtown
  chase on bots: the 9 leg-overlay slide runs → none over 5 cm; slide runs over 5 cm 42 → 4 (HEAD 68), none new or
  longer, none over 15 cm; QA's run3 fight: report and bones as T2's. A leg the loop has planted no longer follows
  the beat's stride (the keys were written for the standing rig). Test: `tests/unit/plant-lock.test.ts` (extended).

- One viewport across the modes (main-thread T4; `src/renderer/viewport/ViewportSlot.tsx` (new),
  `src/renderer/App.tsx`, `tests/e2e/fight-worker.spec.ts`): switching to Deliver built a whole new SceneManager
  (a 241–473 ms task on a staged bot fight: program links, shadow map setup, `syncFromStore`). The Viewport now
  renders once into a host element and each mode's layout holds a slot the host moves into (`display: contents`, the
  layout unchanged), so the switch keeps the same SceneManager: no task over 50 ms from the switch to the prompt
  (`.maestro/main-thread/diag.spec.ts`, load 48–88 %). Side effect: the free camera keeps its view across Deliver.
  The fight-worker e2e asserts the same SceneManager across the switch.
- Fight coverage's camera views solved in the worker (main-thread; `src/engine/fight/coverage-memo.ts`,
  `src/renderer/fight-offthread.ts`, `src/renderer/fight-worker.ts`, `src/renderer/store.ts`): the coverage memo
  carries each mark's solved view, so the main thread solves none when a coverage commits (it paid ~56 ms filling the
  bots' hips cache on the first view solve). Tests: `tests/unit/fight-offthread.test.ts` (no view solved on the main
  thread, marks equal), `tests/unit/coverage-memo.test.ts`. In the built app: not measured.

- Viewport navigation, folding panels and a live camera preview (Lior's own test, 2026-10-24;
  `src/renderer/viewport/navigation.ts` (new), `src/renderer/viewport/SceneManager.ts`, `src/renderer/layout/narrow.tsx`,
  `src/renderer/App.tsx`, `src/renderer/narrow.css`, `src/renderer/panels/Help.tsx`, `tests/e2e/navigation.spec.ts`
  (new), `tests/e2e/narrow-layout.spec.ts`): the left button only picks now. The middle button moves the editor view
  (drag orbits, Alt or Ctrl + drag pans across the floor, Shift + drag moves up and down; the modifiers are read on
  every move, so pressing or releasing one mid-drag switches the drag), the wheel zooms, and W A S D / Q E
  fly while the pointer is over the viewport (Shift faster); a camera recording keeps upstream's left-drag orbit and
  right-drag pan as well. Upstream used three's OrbitControls defaults (left orbits, middle dollies, right pans).
  Every panel folds from a titlebar toggle at any width (the left and right panels, the Shoot timeline, the Deliver
  panel), so docked beside Clara the window can show only the stage; the narrow layout's overlays are unchanged and
  the toggles are small pane icons instead of glyphs. While the shot camera's body is dragged, the shot camera rides
  it, so the PiP follows the drag instead of jumping on release. A re-sync during a gizmo drag (the Mixamo library
  finishing its load) no longer detaches the gizmo and kills the drag. Help lists the navigation.

- Curved paths (Lior's own test, 2026-10-24; `src/engine/types.ts` (`MarkBase.handle`), `src/engine/path.ts`,
  `src/engine/evaluate.ts`, `src/renderer/viewport/curve-handles.ts` (new), `src/renderer/viewport/SceneManager.ts`,
  `src/renderer/store.ts` (`setMarkHandle`), `src/renderer/control/handler.ts`, `mcp/tools.json`, `src/renderer/panels/Help.tsx`,
  `tests/unit/path-handles.test.ts`, `tests/e2e/curve-handles.spec.ts` (new)): a mark can carry a curve handle, the
  offset of its outgoing Bezier control point (the incoming one mirrors it), so the path passes the mark smoothly along
  it. A leg's segment at a handled mark is the same centripetal Catmull-Rom curve written as a cubic Bezier with that
  end's control point replaced; a mark without a handle travels exactly as upstream (straight legs between marks, or
  Catmull-Rom through `via` points). The selected performer's or camera's marks show knobs (dim where the handle is
  automatic): a left-drag bends the path live, one undo step a drag; a double-click makes the mark automatic again;
  the knobs stay out of exports and the top-down diagram. MCP: `handle` and `via` on `add_actor_mark`,
  `add_camera_mark` and `update_mark` (`null` / `[]` clear them), reported by `list_marks`. Upstream has `via` in its
  data but no way to set it.

- Camera-move names shared with Ebook Studio (shared-camera-moves, docs/plans/2026-10-29-shared-camera-moves.md;
  `src/engine/camera-moves.json` (new, a byte-identical copy of Ebook's `desktop/src/shared/camera/camera-moves.json`),
  `src/engine/camera-move-names.ts` (new), `src/engine/camera-moves.ts`, `src/renderer/camera-move.ts`,
  `src/renderer/viewport/SceneManager.ts`, `src/renderer/control/handler.ts`, `src/renderer/panels/Inspector.tsx`,
  `mcp/tools.json`, `tests/unit/camera-move-names.test.ts` (new), `tests/unit/camera-moves.test.ts`): the 42 move ids
  and names of Ebook's table are Blockout's, so Ebook's brief `camera.movement` passes straight into
  `apply_camera_move`. A preset that is a shared move takes its id and name (`slow-push-in` is `dolly-in`, "Dolly in");
  the other presets keep theirs and declare `move`, the shared move they are a variant of; categories are the
  table's. Upstream's ids still work as aliases (`PRESET_ALIASES`, `findPreset`) and lay the same marks.
  `list_camera_moves` lists every shared move in the table's order, its variants after it, with `move` and
  `blockout`. Directions follow the shared sentences, in the camera's own left and right: upstream's Orbit 90° Left
  (counter-clockwise from above, the camera moving to its right) is `arc-right`, Orbit 90° Right is `arc-left`, and
  Static Pan Across (a pan to the left) is a variant of `pan-left`. Upstream's side tracks rode the wrong flanks (Side-Track
  Left on the subject's right, moving the camera right); they now ride the flank they name.
  New presets for the 12 shared moves upstream had none for: Static (one mark, held), Pan left / right (40°), Tilt
  down, Dolly out (straight back to 2.5× the distance), Truck left / right (4 m square to the view, not following),
  Pedestal down (1.2 m, the tilt held, so not aim-locked), Zoom in / out (35 ↔ 85 mm), FPV dive (15 m up and out to
  1 m up, 2 m in front, banking, 16 mm) and POV walk (1.6 m eye height, 6 m to 1.5 m, a 2 Hz bob on a mark every
  0.25 s, 24 mm); every shared move Blockout stages as a path now has its own preset.
  The shot camera keeps the shared move last applied (`ShotCamera.move`; `src/engine/types.ts`,
  `src/engine/prompt-scene.ts`, `src/renderer/store.ts`, `src/renderer/panels/Timeline.tsx`, `tests/unit/prompt-scene.test.ts`,
  `tests/unit/camera-clear-store.test.ts`), and the prompt's camera line opens with it: "Camera move: Dolly in. The
  camera dollies forward toward the subject on a smooth track; …", then the motion measured as before. Adding,
  deleting, clearing, recording or framing camera marks (MCP or UI) and fight coverage clear it; retiming keeps it; a
  file without it reads as before. `apply_camera_move` takes all 42 ids: `handheld` sets the handheld rig at
  intensity 0.5, and the six moves no grey-box clip can show (`focus-reveal`, `rack-focus`, `reveal-from-behind`,
  `fly-through`, `macro-zoom`, `cosmic-zoom`) keep the marks, are recorded for the prompt and return a note saying
  the video model makes them (`putSharedMove`; the focus moves also set the first and last marks' focus distance).
  The Inspector's move menu lists the same rows as `list_camera_moves`; `get_state` reports the camera's `move`.

- `CLAUDE.md` now sets the Colab-first agent rule (ask Lior whether to build/render locally or on Colab, defaulting to a kept-live Colab VM with images/videos returned) and documents the verified Colab L4 workflow (workload `D:\Git\Colab\workloads\blockout\project.json`, Electron `--ozone-platform=headless` + ANGLE NVIDIA Vulkan without Xvfb, pinned Playwright binary, and single-SSH artifact pull).

- **Natural motion for drama** (2026-12-11; `docs/plans/2026-12-11-natural-motion-design.md`, plan
  `docs/plans/2026-12-11-natural-motion.md`). Blockout stages a drama scene as one continuous performance from a
  drama script (cast, tagged lines, a beat script, storyboard shots), with living bodies and an acting layer. Every
  new behaviour comes from new optional fields only the Drama Director (or a user) writes; old documents evaluate
  unchanged (a pinned digest of a legacy scene's states, `tests/unit/drama-living.test.ts`), except the glide
  warning and the seat lift's soft band.
  - Living holds: `MarkClip.live` (`src/engine/types.ts`) keeps a clip's clock running wherever the mark's clip
    shows (`src/engine/mocap/clip-marks.ts` `clipStateAt`, `runTime`), and a living root-motion clip carries its
    own root offset so its feet stay planted while its hips sway (`clipPosition`, footwork steps only the marks'
    travel); malformed `live` is dropped (`sanitizeClipMarks`). `src/engine/evaluate.ts` passes the clip state to
    `clipPosition`.
  - Glide warnings (`src/engine/drama/glide.ts`, `ShotEvaluator.glides()`, base states only and nothing sampled
    without clip marks): a bot's planted foot travelling over 5 cm under a clip that doesn't step it; listed in the export metadata (`src/renderer/export/exporter.ts`) and the
    timeline's warning chips (`src/renderer/panels/Timeline.tsx`).
  - Bot build: `params.build` 0.8–1.3 widens a mocap bot across its bones (`src/engine/mocap/build.ts` `builtRig`,
    memoized; head, hands and feet keep their size): `mocapDims` (`src/engine/mocap/registry.ts`) widens `bodyW`,
    `shoulderX`, `hipX` and hands out the widened rig (support points, capsules, torso loft, skin offsets),
    `MocapDims.w` (`src/engine/mocap/fk.ts`), and the rendered skin inflates by the same rule
    (`src/renderer/mocap/body.ts` `inflatedSkin`). Build 1 is the same rig object. `tests/unit/mocap-body.test.ts`'s
    "build doesn't apply" line now checks that no length changes.
  - The seat lift eases over ±2.5 cm around a seat top (`src/engine/mocap/seat.ts`), so hips rising off a seat
    leave it without a kink.
  - Blocking primitives (`src/engine/drama/blocking.ts`): living holds, drama-paced walks (1.1–1.5 m/s, 0.6 s ease
    each end), stepped turns up to 60° and turn clips past it, sit-downs and rises over seat props, `livePhase`.
  - The acting track `EntityTrack.acting` (`ActingTrack`, `ActState`, `ClipState.act`; `src/engine/drama/acting.ts`,
    `apply.ts`, `src/engine/mocap/act-pose.ts`, `reach.ts`; the evaluator's `applyActing` after `applyHolds`;
    `mocapClipPose` ends with `actPose`): posture spans from emotion presets, head beats (nods, shakes, tilts,
    emphasis, breaths, sighs), looks (clamped ±70° yaw / ±35° pitch, spread 20/30/50 % over chest, neck and head, a
    seated `twist` past the clamp on the chest, seeded glance-aways), masked gesture clips (`upper`, `arms`, `head`),
    and two-bone arm reaches (a shoulder, a hand, the back, a prop's grip, the mouth). Procedural bodies take them as
    joint channels (`solveArmIK` for reaches). Malformed acting is dropped (`sanitizeActing`).
  - Props in hand: `Entity.holds` / `EntityTrack.holds` (`HoldSpan`; `src/engine/drama/holds.ts`
    `applyDramaHolds`, after the acting): a prop's grip rides its holder's palm inside a span.
  - Emotions (`src/engine/drama/emotions.ts`): twelve presets (posture, tempo, idles, gaze, distance, reactions),
    the screenplay tag lexicon, and a line's phrases, stresses and breaths timed by its letters.
  - Drama scripts (`src/engine/drama/script.ts`; `Scene.dramas`, `DramaDoc`, `DramaScript` with an optional `set`):
    validation and the beat grammar (`parseBeats`, `DRAMA_VERBS`); malformed dramas are dropped (`sanitizeDramas`).
  - The Drama Director's solve (`src/engine/drama/solve.ts`, remembered by its inputs in `solve-memo.ts`): one
    performance, a take per storyboard shot holding every mark shifted (so a cut lands on the same pose and foot
    phase), automatic looks, gestures, stresses, reactions, body turns, the line-while-walking rule, touches after
    lines, props taken, sipped and put down.
  - The motion check (`src/engine/drama/check.ts` `checkMotion`): stillness, looks, one-frame pops, foot slide,
    reach, walk pace and ramps, glides.
  - Store and MCP: `stageDrama` / `updateDrama` / `deleteDrama` (`src/renderer/drama-store.ts`, delegated from
    `src/renderer/store.ts`, one undo step each; `check: false` leaves the motion check to `dramaMetricsAsync`, which
    runs it in 6-frame slices for the panel and the MCP tools, `checkMotionSteps`); MCP `stage_drama`, `update_drama`, `get_drama`, `delete_drama`,
    `list_drama_verbs`, `check_motion` (`mcp/tools.json`, `src/renderer/control/handler.ts`; `get_state` lists
    `dramas`; the drama tools wait for the Mixamo library and get the bot tools' timeout in `src/main/control.ts`).
  - UI: the Choreographer's 🎭 Drama routine is the Drama Director panel (`src/renderer/panels/DramaDirector.tsx`,
    `src/renderer/panels/Library.tsx`): import a drama script, edit its beats with live errors, Stage / Re-stage,
    the report.
  - The `stage-drama` skill (`.claude/skills/stage-drama/`) and its ebook adapter `scripts/drama-from-ebook.mjs`
    (read-only on the ebook).
  - Tests: `tests/unit/drama-*.test.ts` (fixtures `drama-fixture.ts`, `drama-kitchen.ts`; made-up clips on the
    fixture skeleton), `tests/unit/mocap-build.test.ts`, `tests/unit/drama-motion-real.test.ts` (the test scene
    `tests/fixtures/drama/dialogue-test.json` on the real library, skipped without it), `tests/unit/mcp-catalog.test.ts`
    (the drama tools), `tests/e2e/drama-director.spec.ts` (`BLOCKOUT_E2E_MIXAMO` names a local library for the bots).

A stable or commercial distribution remains gated on upstream/trademark
permission, platform code signing/notarization, a final FFmpeg/H.264
distribution review, and the ordinary complete third-party compliance review.

## 2026-12-12 · Drama Director fixes
- Guard the non-drama Fight Director, foot chase and walk against changes to the final bot poses. The three `tests/fixtures/drama/*.joints.gz` files contain only synthetic 24 fps joint positions captured on 16120a4 for `tests/unit/bot-pose-guard.test.ts`.

- A. Share gait, grounding, plant and hand poses between engine, checks and viewport (`person-gait.ts`, mocap inputs, final pose, body, builders, SceneManager, evaluate, types). Add continuous grip transfers, contact diagnostics, hand reservations, imported supports and gesture layering in drama solve, memo, apply, acting, contact, holds, check, act-pose, drama-store and drama-geometry. Cover them in the synthetic performance, touch, gesture, render-blend and solve tests.
- B. Resolve gaze priority, presence and listener timing, vary short-line accents, breath and head motion, and measure final gaze in both axes (drama focus, acting, script, solve, check, shot-window and types, look/check/solve tests).

- C. Keep gait, blend and plant history on the performance clock across cuts. Clip only the presentation layer in prompt-scene and exporter. Include long beat envelopes, full walk intervals, explicit camera targets and imported mesh occlusion in evaluate, types, schema, drama modules, renderer camera, viewport, handler and staging instructions. Add cut, prompt, framing and pacing regressions.
- D. Route around oriented set solids and check clearance. Preserve the seated descent and choose an open rise direction, face actors at cue time, resolve actual beat spans, and preflight anchors and clips in drama clearance, schedule, blocking, solve, memo and acting. Add synthetic and real-library geometry and timing checks.
- E. Scope owned entities to their takes and bind shots by ID in drama-bindings, drama-store, store, types, schema, evaluate and viewport. Validate references, loaded targets, tags, placements and absolute cuts in drama script, acting, emotions and drama-from-ebook. Add document, undo, migration, adapter and coverage tests. Update the panel, tool catalog, handler, stage-drama references, AGENTS and BACKLOG.
- F. Align export sampling in export-frames, check, evaluate, exporter and drama-store. Measure final heel and toe support, drift, per-hand gesture exemptions and readable speech in stance, glide, check and mocap plant-lock. Extend the unit and Electron drama checks.

- Gate 1. Fix the fork's Playwright camera regressions. Flush residual pan damping before resetting the test pose in `tests/e2e/navigation.spec.ts` and select the shared `follow` ID with the current Following shot toast in `tests/e2e/placement.spec.ts`.

- A and D follow-up. Account for shoulder offset on seated reaches inside the old distance cutoff in `src/engine/drama/solve.ts`. Pin both grip switches in `tests/unit/drama-solve.test.ts`.

- C follow-up. Avoid a second idle-to-gait fade under the explicit living idle during departure (`src/engine/mocap/inputs.ts`, `tests/unit/drama-render-blend.test.ts`).

- Gate 1 capture follow-up. Wait for the first contentful paint before the initial welcome-screen screenshot in `tests/e2e/screenshots.spec.ts`; DOM setup alone can precede a capturable surface on headless Electron.

## 2026-12-12 · Drama head smoothing

- Follow a held prop's continuous reach when predicting its gaze target, so placing it does not switch the target at release (`src/engine/drama/apply.ts`). Bound priority focus onset and release by the same turn pace, and soften overlapping head beats (`acting.ts`).
- Smooth generated drama walk headings across route corners and let the head anticipate the root (`src/engine/drama/heading.ts`, `src/engine/evaluate.ts`). Keep path geometry and non-drama evaluation unchanged. Pace stepped turns with a head lead in `blocking.ts`. Anchor gaze easing and focus handoffs to their cue-time poses, and account for root rotation before clamping the head offset.
- Add the final world head yaw/pitch speed gate at 192 degrees/second, with actor/time and export-fps scaling (`src/engine/drama/check.ts`). Document it in the MCP catalog and AGENTS. Add synthetic release, corner, frame-rate and focus regressions, including reverse seeks and cut continuity (`tests/unit/drama-head.test.ts`), show the offending actor/time in the kitchen test failure, and begin short-line listener head cues promptly in addressee order (`solve.ts`, `drama-solve.test.ts`).

## 2026-12-12 · Drama library takes

- Select the 29 optional drama takes by emotion, stance and stable role seed, avoid repeats among suitable alternatives, and name missing-take fallbacks (`drama/clips.ts`, `emotions.ts`, `solve.ts`). Add warm tags, seated listening cues, acknowledgement beats and chair variants without changing the user's library.
- Play nod/shake takes as relative head/neck layers after gaze, with a measured angular-speed budget. Keep directed heads out of incidental upper-body prop/speech gestures, fit those takes to existing contacts and preserve hand reservations (`acting.ts`, `mocap/act-pose.ts`, `types.ts`). Explicit looks correct a bowed base idle as well as a neutral one.
- Choose active speech intervals around stresses and mirror one-handed takes onto the free hand (`drama/speech-clips.ts`). Bound captured neck/head variation in living and chair takes independently of their body clock (`drama/clip-limits.ts`, `mocap/clip.ts`); report applied weights. Scope pre-acting plant history to owned drama tracks and keep renderer caches separate from legacy acted history.
- Retarget walk starts/stops to the existing path, pelvis and planted feet, preserving preparation/settling frames and cut-independent clocks. Retarget quarter/half-turn chest/arm motion over the existing stepped blocking so fixed speech is not delayed (`drama/walk-clips.ts`, `blocking.ts`, `evaluate.ts`, `mocap/final-pose.ts`, `inputs.ts`). New stance clips use the same plant grid, with contact IK applied last; the glide check reads the corrected drama pose and separates actual plants.
- Extend clip/acting sanitization and add synthetic choice, mask, contact, timing, transition, head-speed, cut and fallback regressions (`mocap/clip-marks.ts`, `library-clips.ts`, `tests/unit/drama-clips.test.ts`). Runtime library checks remain external; no Mixamo file or sampled clip data is distributed.
- Wait for the sliced motion report to finish in the Drama Director e2e before checking each metric. The notes become visible immediately; report visibility alone does not mean the checks have completed. All per-metric pass requirements remain enforced.

## 2026-12-13 · Drama polish

- Listener looks use distinct role-seeded cue slots, with the addressee first (`drama/solve.ts`). Prop ownership closes fingers after masked gestures and contact IK (`drama/apply.ts`, `mocap/act-pose.ts`, `types.ts`).
- Long prop takes play an active interval at native tempo; a captured shake plays its complete gesture once instead of repeating each procedural swing (`drama/solve.ts`).
- Arrival into a new idle keeps the collecting lift through the blend, so an early touchdown cannot slide into the settled stance (`mocap/final-pose.ts`).
- Synthetic regressions cover the cues, grip, clip tempo, shake and landing (`tests/unit/drama-clips.test.ts`, `drama-solve.test.ts`); the existing bot pose and legacy guards remain authoritative.

## 2026-12-14 · WHITEOUT guide method

- The `stage-drama` skill (`.claude/skills/stage-drama/SKILL.md`) adds Chase AI's WHITEOUT checks for the exported guide, from [cpp-motion-guide](https://github.com/cth9191/cpp-motion-guide) (MIT). Step 7: export the clean pass with no labels and check it muted, at the first, middle and last frame of every shot and on both sides of every cut. Step 8 writes the prompt package for the ebook's blockout-guided sequence: the cut list, the colour key, the references and what the grey-box can't show. Documentation only; no code changed.

## 2026-12-14 · Floor plan drawn by Lior

- New `floor-plan` skill (`.claude/skills/floor-plan/`).
  - `SKILL.md`: Lior draws a set's floor plan in an editor on the Maestro canvas and pastes back JSON. Its convention maps to Blockout's world: x east, z south, `rotationY = −rot·π/180`. The set is then built from that JSON.
  - `editor.html`: a standalone page with a metre grid, walls, openings, pieces, person and camera marks, pen, notes, measure, a trace image, undo, browser autosave, and JSON/PNG export.
  - `make-editor.mjs`: bakes a per-plan config (title, storage key, starting layout, plates, extra pieces) into that page.
  - Cameras pass 1: a cameras panel (show, solo, lock, remove, hide all, remove all), view cones from Blockout's sensor, lens and aspect, aim at a piece, height and tilt, the shared camera moves drawn on the plan (baked from `src/engine/camera-moves.json`), auto shot words, and a clean PNG with cameras hidden. `check-editor.mjs` runs the editor's checks in headless Chromium.
- Pro editor (all passes of the "Today vs pro" mockup): the script split into `src/` parts with grouped checks; a searchable library of symbols; joined walls with a Room tool and openings that snap into walls and cut them; box/Shift selection with a selection bar, align, space, group and lock; copy and paste; layers; dimension lines, overall sizes and room areas; cast colours, name pills, walking marks and the 180° line; JSON v2; a printable A4/A3 sheet; and a three.js 3D view and Lens view.
- The skill moved out of this repo: it is now the standalone skill `D:\Git\skills\floor-plan` (with three.js and the camera-move table vendored), shared with the ebook. `.claude/skills/floor-plan` here is a junction made by that repo's `link.ps1` and kept out of git by `.git/info/exclude`. The app code below stays here.
- Into Blockout (app code): the `apply_floor_plan` and `get_floor_plan` control/MCP commands give an exact round trip between a plan and a scene.
  - New: `src/engine/set-kit.ts` (the `set.wall` / `set.block` params and `wallPieces`), `src/renderer/viewport/set-kit.ts` (their meshes), `src/engine/floor-plan.ts` (the pure converter), `src/renderer/floor-plan-store.ts` (one undo step), tests `set-kit`, `set-kit-drama`, `control-timeout`, `floor-plan`, `floor-plan-rpc` and the fixture `tests/fixtures/floorplan-armory-v1.json`.
  - Changed: `engine/assets.ts` (two catalog entries), `renderer/viewport/builders.ts` (their builders), `renderer/panels/Library.tsx` (thumbs), `engine/prompt-scene.ts` (the "block" shape word), `engine/types.ts` (`Scene.floorPlan`), `engine/schema.ts` (a malformed `floorPlan` is dropped), `engine/assets.ts` `entityHeight` and `engine/drama/solve.ts` (a set wall or block is measured by its own params: label height, and a walk to it stops at its edge), `renderer/control/handler.ts` (the two cases; a plan naming a bot asset waits for the bots; after an apply the active shot and the selection point at things that exist), `main/control.ts` (`apply_floor_plan` gets the bot tools' timeout), `mcp/tools.json`, `AGENTS.md`, `mcp/README.md`, `tests/unit/schema.test.ts`.

## 2026-12-17 · Collision check and avoidance

- **The check** (`src/engine/collide/`, PURE): the Scene 4 auditor (`.maestro/tlp-scene4/tools/live.spec.ts`, sections 4 and 5) ported into the engine. `self.ts` (`selfCollisions`, `SELF_LIMITS`): an arm's elbow, forearm, wrist or hand in its own chest, waist or head 1.5 cm or deeper fails, a forearm grazing its own pelvis warns, crossed hands are reported. `mesh.ts`: set pieces as triangles with a bounding-volume tree; `insideDepth` is the auditor's inside test (the first surface straight up faces up, the nearest of the axis hits); `columnSpans` gives a column's solid spans. `set.ts` (`setCollisions`, `SET_LIMIT`): a body or moving prop 1 cm or deeper into a set piece fails; feet on a floor slab and a sitting body's seat do not count, a prop and its holder skip each other, a body in another body is reported as contact. `checkMotion` gains the `self` and `collision` metrics (`selfCollisions`, `collisionWarnings`, `collisions` in the report) and `MotionCheckOpts.collision`; `renderer/collision-set.ts` builds the set from the scene (catalog props baked to the world, imported models from their triangles, moving pieces in their own space), and the store, `check_motion` and the Drama Director pass it. Tests: `collide-self`, `collide-mesh`, `collide-set`, `collision-set`, and `collide-check` against the auditor's verdicts on Scene 4 (`tests/fixtures/scene4-collisions.json`).
- **Volumes** (`collide/body.ts`, `collide/sculpt.ts`): `bodyVolumes(assetId, params)` for every body: the studio mannequins' sculpt lofts (the tables move out of `renderer/viewport/mannequin-mesh.ts` into `sculpt.ts`, shared, so the check measures the rendered shape), classic grey-box capsules, and a bot's skin (`mocapVolumes`). Each has `surface`, `armAt`, `depth` and an allocation-free `inside` (entity-space box reject first). `PersonDims.sculpt` names a mannequin's body. Tests: `collide-body`, `collide-bot-real` (the private library; skips without it).
- **Arm turn channels**: `shoulderLY` / `shoulderRY` turn an arm about its own length (`skeleton.ts`, `person-gait.ts`, `mocap/fk.ts`, `final-pose.ts`, `weapons.ts`, the renderer's `builders.ts`, `hold.ts` and `mocap/body.ts`); 0 is bit-identical to before; `mirrorJoints` swaps them (`choreography.ts`); `motions.ts` documents them.
- **Rest turn** (`collide/arm-rest.ts`): a relaxed arm hanging into the hips turns out just enough to clear them: `PersonDims.armRest` (solved per body by bisection) and `restTurn`, applied where an arm hangs (`skeleton.ts` `armZ`, `weapons.ts` `handFrame`, the steady-arm paths). Test: `arm-rest`.
- **Elbow swing** (`collide/clear-arm.ts`): after reach IK, `clearArm` (procedural bodies) and `clearBotArm` (bots) swing the elbow about the shoulder→hand axis out of the chest, waist and head, the hand kept where the IK put it (a hand may touch the face); the swing always turns down and out, so a drifting reach bends smoothly. `targetOutOfBody` first moves a grip inside the torso out of it. Wired into the Drama Director's reaches (`drama/apply.ts`, `drama/solve.ts` notes the move in `report.did`), a two-handed weapon's off hand (`weapons.ts`) and `mocap/reach.ts` `reachArmReport` (`clear = false` gives the plain IK). Swings are remembered per body (512 entries). Test: `clear-arm`.
- **Placement** (`collide/placement.ts` `clearSpot`, `collide/occupancy.ts`): the Drama Director (`DramaSolveOpts.collision`, keyed in `solve-memo.ts`) checks each standing start and walk end, at rest and through the idle clip, against the set; one 1 cm or deeper moves to the nearest clear spot within 30 cm ("Moved <who> 0.12 m to clear <piece>") or stays with a warning ("<who> stands 2.4 cm into <piece> at <shot>"); seated bodies are left alone. `occupancyBoxes` cuts an imported model into 5 cm floor cells solid in the body band (0.35–1.8 m), so a one-mesh room's walls, not its whole footprint, are the director's solids (`drama-geometry.ts` `dramaSolids(scene, set)`). Tests: `drama-placement`, `collide-occupancy`.
- **Warnings** (`collide/placement.ts` `bodyInSet`, `inSetWarning`; `renderer/collision-set.ts` `placementWarning`): `apply_floor_plan` adds "<label> stands 2.4 cm into <piece>" for a cast member whose start or end is in the set (`floor-plan-store.ts`); `add_entity`, `move_entity` and `add_actor_mark` return it as `warning` for a person (`control/handler.ts`, `mcp/tools.json`). Nothing is moved. Test: `collide-placement`.
- **Final review fixes**:
  - The torso core (within 10 cm of the pelvis → chest line) fails only past the 1.5 cm surface allowance. The auditor failed it at any depth, but at builds up to 1 the waist's front lies inside the core, so a hand resting on the belly failed. Spec §1 says that hand passes (`self.ts`).
  - A body sits when it has the `sit` gait or its clip sits on a seat top (`ClipState.seat`). Before, any clip name containing "sit" counted, which also matched `sit-ups` and `transition`.
  - When the piece under a sitting body's pelvis is larger than 2.5 m² (a set built as one mesh with its seats in it), only that body's points within 50 cm of the pelvis, and no more than 5 cm below the seat top, count as expected contact. Shins in a table shelf of the same mesh still fail (`set.ts`).
  - An imported mesh with no closed solid in the body band, such as a room built of single planes, gets its walls from its steep triangles (`occupancy.ts` `thinWalls`). Before, the whole room fell back to one solid box (`dramaSolids`).
  - `collisionSet` keeps the last 8 sets and every piece's mesh, so the shots of a drama, its stage pass and the placement warnings stop rebuilding the static pieces and their occupancy (`collision-set.ts`).
  - Tests: `collide-self`, `collide-set` (a one-mesh room, a clip named `sit-ups`, a body scaled by its transform at three builds), `collide-occupancy` (a room of single planes), `collision-set` (a set for another take keeps its static pieces).
- **check_motion speed-up** (same results, about 15% faster: Scene 3 S02, an 11.7 s shot with three bots in the GLB hall, 17.2 → 14.5 s on the L4):
  - A bot pose is skinned once, into a per-pose cache that its surface, arms and torso parts all read (`surface.ts` `cachedSkin`, `body.ts`). The surface skins only every n-th vertex it keeps.
  - A bot torso part builds its mesh only when a point first lands inside its bounds.
  - `insideDepth` stops each later ray at the depth already found, and `firstHit` walks the BVH without allocating (`mesh.ts`).
  - `setCollisions` skips a piece that a body's sample bounds do not reach (`set.ts`).
  - Test: `collide-bot-real` pins the cached skin and depths to the raw skin, asked in either order.

## 2026-12-18 · Scene 3 collisions fixed in the engine (hands at the mouth, walk arrivals)

- **A hand at the mouth stops at the face** (`drama/holds.ts` `reachPoint`): a bot's mouth point sits `MOUTH_GAP` (4.5 cm, a closed hand's depth) in front of its own face (the head skin's furthest point over the mouth in the rest pose, cached per rig, height and build), so a sip or a bite no longer pushes the fist into the chin. Mannequins keep the old point. Test: `drama-mouth`.
- **A walk's arrival counts in its placement** (`collide/placement.ts` `arrivalCloud`, `clearSpot`'s `arrival`): a walk end is checked with the body's last steps and settle (0.4 s before the arrival mark to 0.35 s after, played through the evaluator with the walk's clips), not only its stand and idle, so an arm swinging into a chair as the walk stops moves the spot. `drama/solve.ts` passes it (`walkEnds` picks the walk clips once for both). Test: `drama-placement` (the 2.4 cm walk now judges the whole arrival; a new walk whose last steps reach a crate the stand clears).

## 2026-12-18 · The motion check swings a staged bot's arm out of its own body, and the take keeps the swing

- **The check settles the arm** (`drama/check.ts` `settled`, `collide/clear-arm.ts` `settleBotArm`): on a frame where the self check finds a staged bot's forearm or hand in its own chest, waist or head (whatever put it there: an idle clip on a heavier build, a gesture), the arm swings about its shoulder→palm line, the palm staying put, and the check measures the swung pose. Every skin point decides (the build-1.25 father's forearm in `drama-motion-real` S5 had 7 of 6,260 points in his chest, all between the reach swing's even subsample). The search adds the points a trial angle swings in and runs again, and the swing is kept only where it leaves the arm less deep (with no clear angle, the clearest can be deeper elsewhere). Fights and other clip bots are not touched. `clearBotArm` (the reach swing) is unchanged; `swingBotArm` is its turn, shared.
- **The take keeps the swing** (`ActingTrack.swings`, `ActState.swing`, `acting.ts` `swingsInto`, `mocap/final-pose.ts`): the check reports the swings as runs of per-frame angles (`MotionReport.swings`, rounded away from zero so a stored swing never falls short of the clear edge), and `storeSwings` writes them into the staged bots' acting tracks. Every pose resolver, the renderer's included, turns the arm by the stored angle after the rest of the acting, so the video shows what the check measured at no cost per frame. Staging with the check writes them at once; the Drama Director panel and the MCP `stage_drama`, `update_drama` and `check_motion` write them after their sliced check (`settleDramaSwings`, one undo step "settle arms", only into a take that is still the one the check read: `takeKey`). A take that was never checked has no swings.
- Tests: `clear-arm` (a folded forearm settled, its palm put; a stored swing resolves to the settled pose), `drama-swings` (interpolation, malformed swings dropped, `storeSwings` and `takeKey`), `drama-motion-real` (S5 passes; the stored swings reproduce on a re-check).
## 2026-12-19 · A seated bot's arms rest on its table, and go round its near edge

- **Forearms rest on a table** (`collide/table-rest.ts` `restArm`, PURE): a bot's arm turns in the vertical plane by the least angles that take its forearm and hand skin over a table's top out of it, 2 mm off (`REST_CLEAR`): the whole arm about the shoulder until the skin round the elbow is out, the forearm about the elbow until the rest is, the arm again until all of it is. A turn is the first clear one in 16 steps up to 1 rad, then halved; with none, the one that leaves the arm least deep, so the arm moves continuously. Out of the top's area its faces close in over 6 cm (`BEVEL`), so skin coming in from the side is turned out as it comes, not all at once. Only skin in the slab counts: a hand under the table, or on it, stays. The Drama Director (with a collision set) finds the top in front of each seated bot (`drama/solve.ts` `tableBefore`: a static piece's solid at most 12 cm deep, 10–55 cm over the seat, in a zone 0.6 m either side and 15–85 cm in front, its own seat left out) and records it per seated span as `ActingTrack.rests` (world: top, bottom, area). `actingAt` gives it in the body's frame (`ActState.rest`, `drama/acting.ts` `restsInto`). `actPose` rests the arm before a reach, so the reach blends from where the arm lies, and again after it by `1 − w⁸` of the reach weight (the reach's blend, its elbow ahead, would dip the hand into the top until the palm is nearly there). `sliceTake`, `sanitizeActing` and `shotWindow` carry it.
- **The check plans each arm's way out of the table** (`restWays`, `slabFrame`, `drama/check.ts` `planWays`): the elbow alone flips an arm between onto the top and under it from frame to frame, a 15–20 cm pop. Before it measures, `check_motion` plays the take without its rests and reads, each frame and each arm, whether the bare arm is where the rest would turn it, how deep under the top and over the bottom, and whether it reaches (onto the top where its target is on the top). A stretch of such frames (a reach joins the stretches it runs across) goes out the face its ends come in and leave by; a stretch with neither goes by the elbow at its middle. Its times are rounded outward, so its first and last frames are in it. The check stores the ways with the swings (`ActingTrack.restWays`, `MotionReport.restWays`, `storeSwings`; `takeKey` ignores them), and `restsInto` gives each frame its way (`ActState.rest.over`).
- **Round the near edge where the way changes** (`roundArm`): between two stretches that go out different faces, the arm draws its hand back behind the table's near edge (12, 18 or 24 cm, `EDGE_BACK`, the first where the arm stays clear), moves it there from 6 cm under the slab to 15 cm over it, and brings it in over the top 12 cm up and down onto it (or the same backwards), at one speed eased in and out: the arm never in the slab, and the same pose as `restArm` each way at its ends. With the shoulder over the table it switches at half way. The flip is a way with `flip: true`; `ActState.rest.round` is how far through it a frame is.
- **A hand on a prop on the table keeps clear of it** (`liftHand`): the palm stays on its target and the hand turns about it, its fingers up out of the top, no further than the arm reaches. What the whole turn leaves in the top, up to 1.5 cm (`RAISE`, under the check's 2 cm reach limit: a grip a little too low on its cup), the hand is raised straight up by, less beyond that and none at 3 cm. Then the arm swivels about its shoulder–wrist line, the elbow up, until the upper arm and forearm are out of the top, the wrist and hand where they are.
- Scene 3's six shots (S01–S04c) pass `check_motion` with no table collision and no pop (L4); S02, 281 frames, checks in about 55 s.
- Tests: `table-rest` (planning, the edge route, the bevel, the raise and the swivel), `drama-swings` (the ways carried with the swings).

## 2026-12-20 · Sound on the timeline

Spec `docs/plans/2026-12-19-timeline-sound-design.md`, plan `docs/plans/2026-12-20-timeline-sound.md`. A shot plays sound in the editor: voices, effects, music. Exports, the animatic and every check stay silent and unchanged.

- **Data** (`src/engine/types.ts`, `sound.ts`, `schema.ts`, `drama/script.ts`): `Shot.sounds` (`SoundClip`: `id`, project-relative `path`, `start` in shot seconds, optional `offset`, `gain` 0..2, `label`) and `DramaLine.audio` (a line's recorded voice). `shotSounds(scene, shot)` is what a shot plays: its own clips and a derived `voice:<dramaId>:<lineId>` clip for each drama line with `audio` that overlaps the shot's window (`performanceStart` to its duration), at `line.start − performanceStart`. Voices are never written to the document, so restaging or retiming keeps them in sync; a draft finds its drama through `draftOf`. On load a clip or a line's `audio` whose path isn't inside the project (absolute, `..`) is dropped, never its shot or drama.
- **Import** (`src/main/sound-import.ts`, IPC `project:importSound`, preload `importSound` and `pathForFile`): a sound file is copied into `<project>/sounds/` under a sanitised unique name; an identical copy (same name and bytes) is reused, and a file already in `sounds/` is returned as it is. `src/shared/sound-files.ts` holds the extensions (`mp3 wav ogg m4a aac flac`) for the picker, the drop and the import.
- **Player** (`src/renderer/sound/`): one `AudioContext`, made on the first play. `scheduleFrom` (pure) turns the playhead into `(delay, offset, duration)` per clip. `SoundPlayer.sync` starts every clip from the playhead on play, stops on pause, restarts on a seek (the playhead more than 0.1 s from the audio clock) and at the loop, ignores a decode that lands after a stop, a seek or another shot, and plays the others when one file fails to decode (`broken()`). Files are decoded once per project folder (on an `OfflineAudioContext`, so decoding never makes the playing context early). A mute toggle is store state (`muted`), not in the document.
- **The picture follows the sound's clock** (`SceneManager.loop`): while a shot with sound plays and the context is running, the playhead is `SoundPlayer.position()`: the audio clock held back by `outputLatency`, wrapped at the shot's end. A suspended context (play from MCP before any click) leaves the picture on its own `dt` clock and the sound silent.
- **Timeline** (`panels/SoundLane.tsx`, `Timeline.tsx`): a 🔊 SOUND lane of bars (placed bars blue and draggable, one undo step on release; voice bars dashed purple and locked, tooltip names the line; a file that won't decode is red and struck out), right-click for Gain, Offset and Remove, a `+ Sound` file picker and a drop of audio files on the timeline, and a speaker toggle next to ▶.
- **Store** (`addSound` / `updateSound` / `removeSound`): one undo step each; a voice can't be edited; drafts copy `sounds` and promoting carries them.
- **MCP**: `add_sound`, `list_sounds`, `move_sound`, `remove_sound` (`mcp/tools.json`, `mcp/README.md`).
- **Drama voices**: `lines[].audio` in `stage_drama`, `update_drama` and the Drama Director's Import JSON; an absolute path is copied into `sounds/` first (`sound/drama-audio.ts`). An `update_drama` that changes only `audio` writes the paths and does not solve (the takes are untouched, `result.audioOnly`). `scripts/drama-from-ebook.mjs --audio <dir>` writes `audio` for each `<lineId>.mp3` it finds.
- Tests: `sound`, `sound-import`, `sound-player`, `sound-store`, `drama-audio`, `drama-ebook`, `mcp-catalog`, e2e `sound.spec.ts`.

## 2026-12-23 · The playhead stands at its time on the ruler

- **Timeline** (`panels/Timeline.tsx`, `styles.css`): the playhead was placed across the whole timeline body, the 140 px label column included, so at 0 s it stood on the lane labels. The ruler, the lanes and the playhead now share one scrolled box (`.timeline-content`) with the same left and right edges: a time is the same x in all three, the ruler sticks to the top while the lanes scroll, and the line runs down every lane. A 24 px right margin keeps the last tick label and a mark at the shot's end inside, without a horizontal scrollbar.
- **Toolbar**: the 180° line crossings are one chip with their count (its tooltip lists the camera marks, a click goes to the next crossing) instead of a chip each, which filled the toolbar on a shot with many cuts. Warning chips scroll in their own box (72 px) and no longer push ▶, the time and the duration out of view.
- Test: e2e `timeline-playhead.spec.ts`.

## 2026-12-23 · Edits, playback and a paused view cost what changed

Measured on a busy scene (14 walking bots, 100 marks each, 34 s; RTX 3070 Ti, D3D11): moving a mark 1.1 s → ~0.2 s, renaming the scene 1.3 s → ~10 ms, playback ~200 → ~60 ms a frame (~35 ms the second time through), a paused view 135% → 16% of a core.

- **Documents share what an edit left alone** (`src/engine/share.ts` `shareUnchanged`, PURE; `store.mutate`): the edited copy's parts that equal the old document's are the old document's own objects, so a bot is no longer rebuilt because its `params` were cloned. An edit that changed nothing is no undo step. The undo and redo stacks hold the documents themselves instead of JSON.
- **One evaluator per document state** (`src/renderer/evaluator-cache.ts` `evaluatorFor`, `ShotEvaluator` `committed`): the viewport and the timeline share it, and it stays through edits it doesn't read. A bot whose states come from its own track alone keeps its plant-lock samples into the next evaluator (`plantMemo`), a leg keeps its sampled path (`legPath`), a posed mark its body's lowest point (`keyframeLow`). Solvers' working copies never use these.
- **Overlay** (`viewport/mark-field.ts`, `viewport/lane-paths.ts`): all marks are two draw calls and a lane's path one (they were ~4,400 and ~1,400), rebuilt only when the blocking changes. `overlay-cache.ts` keeps the time labels.
- **The viewport draws when something changed** (`SceneManager.loop`, `requestDraw`): the store, the pointer or a key, the size, a camera still gliding, playback or a recording; else once a second. The shot preview reuses the frame's shadow map.
- **Timeline** (`panels/playhead.tsx`, `Timeline.tsx`): only the playhead and the time follow `time`, on a layer of their own; lanes are memoised and skipped when scrolled away; the warnings are worked out 0.2 s after the last edit. The HUD, the Inspector's sections and the shot panel no longer re-render every frame.
- **Clip files are parsed in a worker** (`mocap/clip-worker.ts`), so the first quarter of a minute no longer stutters.
- Tests: `share`, `evaluator-cache`, `mark-field`, `overlay-cache`.

## 2026-12-23 · No lost work: a close question, whole saves, drafts, one way to save

- **Closing asks** (`main/close-guard.ts`, `App.tsx` `useCloseQuestion`): with unsaved work the window asks Save / Don't save / Cancel. A page that is busy is asked about too, a save that fails or takes too long keeps the window open, and a quit goes on after the answer (or is called off by Cancel). Skipped under `BLOCKOUT_SMOKE_DIR` unless `BLOCKOUT_CLOSE_GUARD=1`.
- **Saving** (`main/atomic-write.ts`, `renderer/save.ts` `saveOpenProject`): project, autosave and presets are written beside the old file and renamed into place. The button, Ctrl+S, the close question and `save_project` share one save, which says when it failed; an edit made while it writes stays unsaved (`markSaved(doc)`). The autosave runs only with unsaved work.
- **Drafts** (`engine/shots.ts` `shotIn`): the HUD, Deliver, the timeline, the inspector, the reference clip, the gizmo and the MCP edit an open draft; they used to find only shots, or change the shot a draft was copied from.
- **Smaller**: Ctrl+Z / Ctrl+S with Caps Lock on; Ctrl+D copies turn, scale, build and model in one undo step (`duplicateEntities`); dragging a camera framed by shot words takes it over instead of snapping back; one running instance (not for a dev run or a run with its own config folder).
- **Main process** (`main/security.ts`, `main/imports.ts`, `main/control.ts`): sandboxed page, no navigation or pop-ups, IPC only from the app's own page and only inside the project folders opened this session; scans and reference clips are checked by type; calls waiting on a closed or crashed window fail at once.
- Tests: `save-and-drafts`, `close-guard`, `atomic-write`, `control-hardening`, `main-security-imports`, e2e `close-guard.spec.ts`.

## 2026-12-23 · Clip quality, agent exports and the in-app model

- **BT.709** (`main/export-args.ts`): clips are converted with the HD matrix and tagged. They used the SD one untagged, so an HD player or model read (200, 30, 30) as (213, 46, 28).
- **Shadows** (`viewport/sun-fit.ts`): one 4096 map fitted to the set and the action (2048 over a fixed 50 × 50 m before): no more saw-tooth light along a room's ceiling. A set wider than that is covered round the action.
- **Floors**: the shadow-catching plane is pushed behind a set floor at the same height; they fought over each pixel and striped it.
- **Export speed**: a pass's frames are drawn once; twice only after something else has drawn. Pixels unchanged.
- **Defaults**: new projects target MiniMax H3 Max; the depth pass is on by default only for targets that take a depth video; a 480p size.
- **Agent exports** (`main/control.ts`, `main/mcp-http.ts`, `control/handler.ts`): an export whose caller has gone is cancelled, and a refusal names the running export and its frame. A scene animatic holds one lock over all its shots. ffmpeg never outlives a failed export.
- **Reference analysis** (`main/analyze.ts`): `claude-opus-5-6`, a message for a cut-off or malformed answer, clips under a second.
- Tests: `export-args`, `exporter-lifecycle`, `export-profiles-handler`, `analyze`, `view-fit`.

## 2026-12-23 · Editing: a timeline that zooms, rooms you can see into

- **Timeline** (`engine/marks.ts`, `panels/timeline-view.ts`, `Timeline.tsx`, `step.ts`): Ctrl + wheel or − / Fit / + zoom, down to single frames, with the lane names staying put and the view following the playhead; drags and scrubbing snap to frames, marks, sounds and the playhead (Snap, Alt for one drag); a box over empty lanes selects across them and a drag moves all selected marks in one undo step; Ctrl+C / Ctrl+V put marks at the playhead, one performer's onto another; ← → step a frame (Shift: a second), ↑ ↓ to the next mark, Home / End. A warning chip goes to its moment.
- **180° check** (`engine/line-crossing.ts`): each cut is judged on the two people it shows, from the camera that films, instead of on the first two people of the scene. A set-up on the line itself is neutral.
- **Inside** (`viewport/cutaway.ts`, HUD "Inside"): while the free view is aimed under a roof, the roof and near walls are cut from that view. The shot camera, the shadows and every export see the whole room; clicks and placing go through the cut.
- **Labels** (`viewport/label-fit.ts`): a name label is at most 5.5% of the frame's height, also on stills.
- **Welcome screen** (`main/recent.ts`): recent projects.
- **Toolbar**: framings and the take loop open under "Framing" and "Takes"; at most three rows until one is opened, instead of six.
- A vehicle's speed-up or braking warning names the leg that jumps, not the slow one beside it.
- Tests: `marks`, `line-crossing`, `view-fit`, `recent`, `evaluator-cache`, e2e `timeline-edit.spec.ts`, `view-tools.spec.ts`.

## 2026-12-23 · Libraries

- `electron-vite` 6.0.0-beta.1 → 6.0.0, `vite` 8.4.5, `@vitejs/plugin-react` 6.4.0, `electron-builder` 26.18.0, `@playwright/test` 1.66.1, `eslint` 9.39.5 and `typescript-eslint` 8.77.0, `@modelcontextprotocol/sdk` 1.32.3, `zustand` 5.1.1.
- **Electron 43.1.0 → 45.8.2.** The preload uses no Node shims, the page no `clipboard` module and no pop-up windows, so nothing had to change.
- Held back: `three` (0.186 removed `PCFSoftShadowMap`, the navigation calls private `OrbitControls` methods, the splat viewer has no newer release), React 19 (60 `JSX.Element` annotations, no gain), `@anthropic-ai/sdk` 1.x, `vitest` 4.1.12 (npm 10.9.4 fails to install it).

## 2026-12-26 · Custom textured Mixamo characters (GLB/FBX)

- **Manifest & dynamic asset catalog** (`src/shared/mocap-library.ts`, `src/engine/assets.ts`, `src/engine/mocap/registry.ts`, `src/engine/mocap/gait-clips.ts`): `mixamo/manifest.json` characters may declare arbitrary keys (`person.mocap.<key>`), custom `height` (meters), and optional `textured` (defaults to `true` on custom `person.mocap.*` characters so flat-colored Blender GLBs and textured GLBs alike keep their embedded materials unless `textured: false` is set). Custom characters register dynamically into the engine catalog (`registerDynamicAsset` / `allAssets()`) and reuse every Mixamo clip, gait (`walkFemale` for female custom characters), Fight Director beat, held weapon, and export pass; the fight worker relays their metadata (`renderer/fight-offthread.ts`, `fight-worker.ts`).
- **glTF/GLB loader & textured material handling** (`src/renderer/mocap/library.ts`, `extract.ts`, `body.ts`, `viewport/builders.ts`): `loadLibrary` loads `.glb`/`.gltf` alongside `.fbx` via `GLTFLoader`; `bindWorlds` applies `mesh.bindMatrix` so glTF skinned meshes extract exact bind poses; `buildMocapBody` preserves embedded PBR materials on both skinned meshes and rigid bone-parented meshes (clamping `metalness <= 0.25` and `roughness >= 0.45` for Blockout's zero-IBL lighting, and leaving `origColor` unset so label tinting never washes out outfit colors while editor selection emissive still clears on export).
- **UI & MCP** (`panels/Library.tsx`, `panels/Inspector.tsx`, `control/handler.ts`): Library, Inspector body picker, `list_assets`, `add_entity`, `stage_fight`, `spawn_sequence`, and `spawn_choreography` read `allAssets()`, and `add_entity` waits for custom mocap bots to finish loading.
- **Custom held-prop GLBs** (`src/shared/mocap-library.ts`, `src/engine/weapons.ts`, `weapon-shape.ts`, `weapon-hold.ts`, `renderer/viewport/weapon-builders.ts`, `renderer/viewport/hold.ts`, `renderer/mocap/library.ts`, `fight-offthread.ts`, `fight-worker.ts`, `panels/FightDirector.tsx`, `panels/Inspector.tsx`, `control/handler.ts`): optional `props[]` in `mixamo/manifest.json` registers standalone `.glb` weapons/shields as `prop.custom.<key>` with low side carry in idle/walk (`shieldCarryWeight`, hanging upright with outer boss facing outward) transitioning cleanly to upright combat guard/block (`UPRIGHT_SHIELD_HOLD`), default collision capsules, PBR clamping, fight-worker relay, and full `hold_weapon` / `stage_fight` / UI picker support.
- **Pipeline & tests** (`scripts/gen_agatha_3d.py`, `rig_agatha_mia.py`, `verify_mixamo_glb.py`, `tests/unit/mocap-custom.test.ts`, `tests/e2e/agatha-proof.spec.ts`, `tests/e2e/cast-check.spec.ts`): multi-view `Hunyuan3D-2mv` + `Hunyuan3D-Paint` → `Make-It-Animatable` v2 Mixamo auto-rig → Blender GLB normalizer (smooth shading, `+Z` facing, catalog height, 24 Mixamo bones), plus 7-cast Blender animation check.
- **Project-bundled cast (`doc.cast` + `<Project>.blockout/cast/`)** (`src/engine/cast.ts`, `types.ts`, `schema.ts`, `mocap/registry.ts`, `mocap/clip.ts`, `weapons.ts`, `fight/solve-memo.ts`, `src/main/index.ts`, `imports.ts`, `control.ts`, `src/preload/index.ts`, `src/renderer/cast-actions.ts`, `src/renderer/mocap/library.ts`, `viewport/weapon-builders.ts`, `viewport/Viewport.tsx`, `panels/Library.tsx`, `store.ts`, `fight-offthread.ts`, `fight-worker.ts`, `export/exporter.ts`, `control/handler.ts`, `mcp/tools.json`, `scripts/pack-project-cast.cjs`, `tests/unit/project-cast.test.ts`, `tests/unit/cast-actions.test.ts`, `tests/e2e/cast-ui.spec.ts`): projects carry their own custom rigged characters (`person.mocap.<key>`), custom held props (`prop.custom.<key>`), and custom Mixamo-skeleton animation clips (`doc.cast.clips`, e.g. Blender-keyframed FBX takes like `c0..c3.fbx`) under `cast/` with optional `ProjectDoc.cast`. Project-scoped characters, props, and clips override same-key machine-local `mixamo/manifest.json` entries and clear cleanly on project switch while keeping the global Mixamo library clips cached. `missingCast(scene, doc)` flags missing custom cast models and clips in the viewport banner (with a one-click **Pack Cast Now** action) and `get_state`, and exports refuse loudly rather than silently falling back to grey placeholders unless `allowFallback: true` is passed. Added `pack_project_cast`, `import_cast_character`, `import_custom_prop`, and `import_cast_clip` MCP tools, Library UI controls (**Import Cast Character…**, **Import Held Prop…**, **Import Animation Clip (.fbx)…**, **Pack Cast into Project**), and offline CLI `scripts/pack-project-cast.cjs`.
- **Unlit / glowing / no-shadow `custom.*` effects** (`src/engine/types.ts`, `schema.ts`, `src/renderer/viewport/custom-style.ts`, `SceneManager.ts`, `panels/Inspector.tsx`, `control/handler.ts`, `mcp/tools.json`, `tests/unit/custom-effect-style.test.ts`): optional entity flags `unlit`, `noShadow`, `glow` (0.1–10 brightness multiplier), and `additive` (AdditiveBlending + `depthWrite: false`) allow `custom.*` VFX GLBs (lightning bolts, rim glows, gravity bubbles) to draw self-lit/glowing without casting or receiving hard black shadows, exposed in `set_entity_style` and the Inspector. Translucent (`alphaMode: BLEND`, opacity < 0.95) and natively `KHR_materials_unlit` glTF meshes also automatically skip `castShadow` without needing flags.
- **Hybrid Mixamo + custom pose & Motion Sketch round-trip** (`src/engine/joints.ts`, `src/engine/motion-sketch.ts`, `src/renderer/motion-sketch-store.ts`, `src/renderer/control/handler.ts`, `src/renderer/panels/Inspector.tsx`, `mcp/tools.json`, `tests/unit/joints.test.ts`, `tests/unit/motion-sketch.test.ts`, `tests/unit/motion-sketch-rpc.test.ts`, `tests/e2e/motion-sketch.spec.ts`): canonical 25-channel joint registry with `jointsDeg` (degrees, `handL`/`handR` in `0..1`) and `joints` (radians) helpers; `list_mocap_clips`, `get_motion_sketch`, and `apply_motion_sketch` (windowed non-clobbering JSON v1 round-trip in one undo step); full hybrid mark parity on `add_actor_mark` (exposing `y`, all 9 gaits, `hold`, `easeIn`, `easeOut`, `arriveHeadingDeg`, `lockFacing`, `posedMove`, `joints`/`jointsDeg`, `clip`, returning `markId`), `update_mark`, and `list_marks`; and Inspector UI parity for `rootX`/`rootY`/`rootZ` flip/spin/roll, `shoulderLY`/`shoulderRY` arm twist, `handL`/`handR` fist curl, `arriveHeading`, `lockFacing`, `posedMove`, altitude down to `-20 m`, and a Mixamo clip selector/overlay on actor marks.
- **Deterministic embedded glTF animations on `custom.*` models** (`src/renderer/viewport/custom-anim.ts`, `SceneManager.ts`, `src/engine/evaluate.ts`, `src/engine/motion-sketch.ts`, `src/renderer/control/handler.ts`, `src/renderer/panels/Inspector.tsx`, `mcp/tools.json`, `tests/unit/custom-anim.test.ts`): custom `.glb` models with embedded glTF `AnimationClip`s (e.g. animated creatures/birds/props) play deterministically from `state(t)` via rest-pose snapshotting + `AnimationMixer.update(0)`, driven either by timeline `ActorMark.clip` (runs, living loops, crossfades) or entity-level `anim` / `animLoop` / `animRate` / `animOffset` in `set_entity_style` and the Inspector's Embedded Animation section; `get_state` reports `embeddedClips`.
- **In-app Motion Sketch UI, mark pose copy/paste, top-down agent screenshot, and fight coverage rig restore** (`src/renderer/panels/Inspector.tsx`, `src/renderer/export/exporter.ts`, `src/renderer/viewport/SceneManager.ts`, `src/renderer/control/handler.ts`, `src/renderer/store.ts`, `mcp/tools.json`, `BACKLOG.md`, `tests/unit/fight-coverage-rig.test.ts`, `tests/e2e/motion-sketch.spec.ts`): added a Motion Sketch JSON Export/Copy + Apply card in the Inspector's Animate tab and Copy/Paste pose buttons on `MarkPoseSection`; added read-only `view: "shot" | "topDown"` to MCP `screenshot` (via `renderTopDown(t)`); and restored `sticks` rig when `fight_coverage` switches off `follow` mode.
- **Cube Stand-Ins mode for video-model guides** (`src/engine/cube-standins.ts`, `src/engine/prompt.ts`, `src/engine/types.ts`, `src/engine/schema.ts`, `src/renderer/viewport/cube-standin.ts`, `SceneManager.ts`, `Viewport.tsx`, `DeliverPanel.tsx`, `Inspector.tsx`, `export/exporter.ts`, `control/handler.ts`, `mcp/tools.json`, `tests/unit/cube-standins.test.ts`, `tests/e2e/cube-standins.spec.ts`): live toggle (HUD `🧊 CUBES` button, Deliver panel checkbox, MCP `set_cube_standins`, and per-export `cubeStandIns` option) swaps cast performers (plus any opted-in `custom.*` / `animal.*` entities) to flat-coloured sharp-edged boxes sized to each body on the exact same marks, with a pale top-front (`-Z`) facing edge and low-diffuse/high-emissive ground-shadow shading, hiding held weapons, and writes `cube_map.json`, `metadata.json` (`cubeStandIns: true`, `cubeMap`), and the colour-to-character Reference Key in `prompt.txt`.
