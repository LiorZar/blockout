# Drama clip wiring implementation plan

> Execute inline with `executing-plans`, TDD per task. Lior already gave the go; stage only, no commits.

**Goal:** Use the 29 local drama takes in the Drama Director while preserving v3's continuous contacts, planted motion and bounded head turns.

**Architecture:** Extend the existing drama selection, marks and masked acting layers. Select by script seed and stable role key; keep clip data in the runtime registry. Preserve procedural/older-clip fallbacks and report the requested and played clip by performer and interval. Changes to shared evaluation must be conditional on generated drama data.

**Spec:** Monitor instruction of 2026-12-12; clip keys and fallbacks in `.maestro/natural-motion/clips-list.md`. Accepted baseline: `239ad42`, scene3-v3.

**Constraints:** Upstream style; no Mixamo files or sampled data in git or tests. Synthetic unit fixtures only; real-library tests read private runtime files. Fight/chase/walk guard stays exactly 0 m; legacy digest stays `2a03005cdf171b8e151fa43b7e355a8ee67634c7ba14e0d02498b75c43df6e0f`. Keep every motion/coverage gate, including 192 degrees/s head speed. Full verification and rendering on L4, kept live. Record decisions and regressions in `.maestro/natural-motion/scene3-v4/rulings.md`.

## 1. Emotion, stance and repeat-safe choices

Files: `src/engine/drama/clips.ts` (new), `emotions.ts`, `solve.ts`; `tests/unit/drama-clips.test.ts` (new).

- [x] RED: synthetic library tests cover neutral/nervous/sad/warm idles, standing angry speech, seated speech/listening, role-key determinism across document IDs, avoiding immediate repeats where alternatives exist, and named fallbacks with absent/partial libraries.
- [x] GREEN: add a drama-only selector and use emotion/stance at each cue; use independent seeded choices so existing cue timing remains stable. Name fallbacks in `DramaReport` and produce a per-shot clip-use timeline in the artifact report.
- [x] Verify: focused clip tests plus the immutable pose guard and legacy digest.

## 2. Masked head, gesture and prop takes

Files: `solve.ts`, `acting.ts`, `src/engine/mocap/act-pose.ts`, optional acting schema fields in `types.ts`/sanitization; synthetic clip/head/contact tests.

- [x] RED: nod/shake selects thoughtful/soft for weary/sad; head mask cannot move limbs; missing head take uses procedural beat. Shrug/acknowledge stay upper-body. Pick-up/put-down/drink/pat retain exact IK targets and continuous ownership switches. Test overlapping look cues, cold reverse seeks and cuts through a take.
- [x] GREEN: schedule bounded, eased masked takes under existing posture/gaze and contact IK; preserve explicit beat count and timing. Keep hand reservations and expose played intervals.
- [x] Verify: synthetic final-pose limits and contact continuity; real clip measurements read at runtime and report any v3 regression.

## 3. Turns, walk ends and chair variants

Files: `blocking.ts`, `solve.ts`, drama-only support in `mocap/clip-marks.ts`, `final-pose.ts` or `evaluate.ts` if required; synthetic blocking/walk tests.

- [x] RED: 90-degree left/right and 180-degree turns choose appropriate takes; female/male walk start and stop match the plant phase without changing the route or introducing glide; both chair variants align hips to the same seat. Cover short walks, missing individual takes and a cut in each transition.
- [x] GREEN: keep route/arrival and contact timing authoritative, align the transition takes to planted intervals, blend into the existing walk. Use variants on a role-seeded sequence and report a fallback when a transition cannot fit safely.
- [x] Verify: final joints at export frames, off-grid contact boundaries, reverse/cold seek equality, no stance slide/glide and unchanged non-drama guard/digest.

## 4. Real library and full L4 gates

Files: runtime-library tests, `tests/e2e/drama-director.spec.ts` if report shape changes, `AGENTS.md`, `MODIFICATIONS.md`, `BACKLOG.md`.

- [x] Copy manifest and new FBXs privately to the L4 config directory, outside the checkout. Verify all 29 keys and file hashes; never use git or repository sync for library data.
- [x] Run focused runtime-library checks, then full typecheck, lint, unit suite, build, smoke and Drama Director e2e on L4. Require all checks; name every fallback and measurable regression.
- [x] Mark the backlog item done only after wiring and verification pass; stage explicit source/test/doc paths only.

## 5. Scene 3 v4 evidence

Files: ignored `.maestro/natural-motion/scene3-v4/` and its private tools.

- [x] Re-stage unchanged script from H22 source, preserving accepted cameras. Render each shot twice and compare bytes; produce the clean cut and dialogue-synced v3 | v4 comparison.
- [x] Export H3 prompts, per-shot motion/coverage metrics and clip-use timeline. Compare v3/v4 head speed, pops, contacts, slide and glide; highlight any worse value even when within a gate.
- [x] Pull artifacts to PC, verify metadata/audio timing/hashes, inspect flagged moments and show on canvas. Report paths, clip/test/ruling counts, suite output and two lines describing the visible result to the monitor, then stop for Lior's judgment.

## Review focus

Partial libraries and unsupported body types (task 1); emotional changes mid-line (task 1); overlapping gesture/gaze/contact ownership (task 2); short routed walks and cut transitions (task 3); real clips' root travel and fast head motion (tasks 2–5). These are tested rather than inferred from successful parsing.

## Final evidence — 2026-12-13

L4 full suite: 130 files / 2,087 tests, including 39 new synthetic cases; smoke 6/6, Drama e2e 2/2. Final job `31d142f3` passed staging, repeated exports and packaging. Bot guards remain exactly 0 m and the legacy digest is unchanged. 26 files staged, no commit. Scene 3 artifacts and the full report are in `.maestro/natural-motion/scene3-v4/`; the report discloses all ten worse motion-check values and the walk/turn/head retargeting choices. Await Lior's visual judgment.
