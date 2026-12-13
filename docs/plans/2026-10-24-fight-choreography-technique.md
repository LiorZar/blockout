# Believable fight choreography — technique and research proposal

Date: 2026-10-24
Status: proposal for discussion; no implementation authorized or performed.
Evidence: repository inspection and primary-source research. The specific scene Clara created has not been viewed in this session. Visual quality and integration are **not verified**.

## Recommendation

Build fights from **short, coordinated performances**: two or three actors sharing one exchange, with their movement, anticipation, contacts and recovery authored together. Arrange those exchanges with a scene director, adapt them within narrow limits to the cast and set, and bake the result for deterministic playback.

The useful building block is an exchange such as “pressure, evade, counter, disengage.” It includes the performers’ entire bodies and their relationship throughout the exchange. A believable performance contains weight shifts, changing balance, attention, momentum and timing; accurate contact on one frame does not establish these qualities.

This is a proposed combination of established animation techniques, not a claim that a single library or paper solves Blockout's problem. The main uncertainty is the quality and coverage of the source performances, especially weapons and genuine three-person contact.

Assumption: the target is readable cinematic action for Blockout's exported grey-box video. Users should direct the intention, pace, participants and outcome without placing individual joints or scripting every strike.

## What the current code establishes

| Finding | Evidence | Implication to investigate |
| --- | --- | --- |
| A newly spawned Fight Director cast defaults to procedural people when assets are omitted. | `src/renderer/store.ts:1400`; MCP forwards optional cast in `src/renderer/control/handler.ts:803`. | Clara may have used the less natural motion path. Check the actual cast before judging the best existing baseline. |
| Clip playback is restricted to loaded mocap bodies. | `src/engine/mocap/library-clips.ts:173`; `src/engine/fight/solve.ts:422`. | Installing mocap does not automatically improve every mannequin or every Clara-created fight. |
| The detailed fight representation and solver support exactly two fighters. | `src/engine/types.ts:363`, `src/engine/types.ts:378`; `src/engine/fight/solve.ts:1596`. | A many-person scene needs an explicit coordination layer. |
| Three or more performers use a separate routine: opponents take turns approaching a central hero, then return to ring positions. | `src/engine/choreography.ts:747`; routing in `src/renderer/store.ts:1726`. | This structure can look like a queue and offers little sustained group interaction. |
| Attacks, defenses and reactions are selected separately; combos can chain individual strike clips. Missing mappings retain keyframes. | `src/engine/fight/clip-moves.ts:89`, `src/engine/fight/clip-moves.ts:127`; `src/engine/fight/solve.ts:1423`. | Individually plausible motion can lose the timing and weight transfer of a shared performance. |
| Each beat waits for the preceding beat and normally returns the pair to guard spacing. | `src/engine/fight/solve.ts:1693`, `src/engine/fight/solve.ts:2611`. | Repeated recovery and reset can interrupt pressure, counters and momentum. |
| Melee mappings reuse a small set of sword, knife and heavy-swing clips. | `src/engine/fight/clip-moves.ts:127`. | Distinct weapons need suitable performances, beyond different lengths and contact points. |
| Contact, foot placement, weapon clearance, coverage and worker solving already exist. | `fight/solve.ts`, `fight/contact.ts`, `mocap/footwork.ts`, `fight/coverage.ts`, `renderer/fight-offthread.ts`. | Reuse these capabilities to validate and gently adapt performances. |

These are code findings. Their contribution to the scene Lior saw remains a hypothesis until we inspect that scene. Changing the body selection alone is worth including in the baseline comparison, but cannot address the group choreography structure.

## Approaches considered

| Approach | Advantage | Main limitation | Recommendation |
| --- | --- | --- | --- |
| Continue extending individual clips and geometric corrections | Fits the existing implementation; useful for specific defects | More contact fixes do not supply coordinated performance or varied dramatic structure | Keep as supporting tools and baseline |
| Curated synchronized exchanges, bounded adaptation and a scene director | Preserves human timing; explicit control over participants and outcomes; fits offline baking | Requires suitable paired/group assets and careful transitions | **Primary technique to validate** |
| Generative motion and physics-based learned controllers | Potentially wider motion variety and adaptation | Research integration, data rights, contact reliability and artistic control need evaluation | Possible offline source or later experiment |

Motion matching is useful inside the recommended approach for selecting compatible transitions and travelling motion. It is not sufficient by itself to coordinate several independently selected fight clips. Ubisoft describes matching pose and trajectory features, followed by blending and foot correction. We would apply that idea to compatible exchange boundaries and approach/recovery motion. [Ubisoft La Forge](https://www.ubisoft.com/en-us/studio/laforge/news/6xXL85Q3bF2vEj76xmnmIu/introducing-learned-motion-matching).

## The proposed technique

### 1. Build a small library of complete exchanges

Begin with a limited set of excellent performances, roughly a few seconds each. Preserve the complete performance where possible; cuts must occur at compatible movement boundaries.

Each exchange describes:

- Participants and roles, including all interacting characters.
- Synchronized motion tracks in one coordinate system and one shared clock.
- Initial and final positions, facing, velocity, stance and planted-foot state for every role.
- Contacts and deliberate near misses as time intervals, including hands, feet and weapons.
- Weapon type, handedness, grip points and any prop trajectory.
- Entrance and exit conditions, occupied floor region, and bounds on permitted adaptation.
- Narrative tags: pressure, evade, reversal, interruption, retreat, recovery, ending.
- Source identity, version, permitted use and a visual approval record.

Paired capture is one source. An animator can also assemble and clean existing clips into a reusable exchange before it enters the library. That preparation is a content-authoring job; automatically pairing arbitrary clips would repeat today's problem.

The Interaction Patches work demonstrates composing group scenes from precomputed interactions, including one-versus-many examples. It supports the architectural direction, not a guarantee of modern visual quality or a recommendation to copy its implementation. [Authors' project](https://hubertshum.com/pbl_siggraphasia2008interaction.htm).

### 2. Preserve human motion while fitting the scene

Place and rotate the whole exchange together first. Preserve shared timing and relative trajectories. Then use a bounded adaptation pass for differences in actor size, starting position and the set.

Root motion should drive the travel. Adjust it during suitable windows and preserve foot support; use inverse kinematics for small hand, foot and grip corrections. Epic's motion-warping documentation demonstrates modifying root motion toward a target during a specified interval. [Epic documentation](https://dev.epicgames.com/documentation/en-us/unreal-engine/motion-warping-in-unreal-engine).

Retarget interacting performers jointly. A hand on an opponent, two hands on a weapon and feet on the floor constrain the whole sequence. The interaction-mesh research specifically studies preserving these relationships through motion editing, including wrestling and sword fighting. [HKUST research record](https://researchportal.hkust.edu.hk/en/publications/spatial-relationship-preserving-character-motion-adaptation-2/).

Proposed fitting order: shared placement → admissible timing and root adjustments → small pose corrections → whole-sequence validation. If the required distortion is too large, choose another exchange or change the staging. Do not force every requested motion to fit.

The source motion supplies the weight transfer. A foot-lock fix cannot create convincing upper-body momentum that was absent from the source. Likewise, adding a generic knockback trajectory to every recorded reaction can erase its authored weight and recovery.

Separate the mannequin's appearance from the motion capability in the eventual design. First evaluate on the existing mocap bots; making the same exchanges work on studio mannequins requires an explicit retargeting path and its own review.

### 3. Connect exchanges without resetting the performance

Match an exchange's end state to the next exchange's start for every shared participant: stance, root velocity, facing, guard, supporting foot and weapon position. Choose short bridge motions only where necessary.

Use shared event times for coordinated actions. Preserve anticipation before a contact and the response after it. A deliberate evasion can begin before the apparent strike; a hit reaction must remain synchronized with the intended event.

Blend at compatible boundaries and protect contact intervals from arbitrary crossfades. Modest time changes are possible, but excessive speed scaling or root sliding should reject a candidate.

Start with an annotated transition graph and a small library. Consider a larger motion-matching search only when the library makes that worthwhile.

### 4. Direct the whole group

Represent the scene as a timeline of interactions among named participants, with explicit entry, interruption, recovery and exit conditions. Schedule each actor and the floor space the exchange will occupy.

A person cannot participate in two independently authored full-body exchanges at the same time. Simultaneous shared-body action needs a genuinely coordinated three-person exchange, or a joint solve that has been separately validated. Two independent pairs can overlap when their space and trajectories remain clear.

Every visible person has a purpose: approaching, reacting, recovering, looking toward a new threat, moving around an obstruction or engaging someone else. Avoid repeating the same stationary guard loop for all inactive participants.

Illustrative 1-versus-3 scene: a paired exchange moves the lead across the set while another performer approaches; a validated trio exchange provides an interruption and change of focus; a recovery and travelling segment reconnects the next pair. The fourth performer has a continuous assigned track throughout. This is a scheduling example, not an already available motion library.

Generalize to team fights by allowing multiple independent exchanges, changing partners at valid boundaries and reserving space for all of them. Simply removing the two-person type restriction would not provide this behavior.

### 5. Give each weapon family its own movement vocabulary

Unarmed, one-handed sword, two-handed sword, sword-and-shield, short blade, staff/polearm, blunt prop and firearm movement require different source coverage.

For swords, preserve the path and orientation of the blade, both performers' hand positions, the contact interval and separation. Validate the entire swept weapon against bodies and scenery; a correct point at the impact frame is insufficient. Two-handed grips constrain both arms. Check intermediate motion as well as output frames for fast sweeps.

Firearms need compatible ready/aim/recoil/recovery and coordinated reactions; they should not inherit a melee approach-and-reset pattern. Prop transfers, releases and falls require explicit prop tracks or attachment events.

Each supported weapon pairing needs a validated exchange or a declared adaptation range. A new weapon model alone does not mean its choreography is supported. Unsupported combinations should produce a clear limitation or a suitable staged alternative.

### 6. Make it exciting through intention and timing

Give the director an overall objective, character roles, intensity curve and requested ending. Plan phrases such as approach → pressure → reversal → interruption → resolution, with variation in tempo and space.

Clara should select and arrange approved exchanges through this director. Its useful decisions are who leads, who reacts, where the action travels and how the scene ends. Source performances and constrained fitting determine the joint motion.

Assess the choreography first in a continuous wide shot at normal speed with sound off. After that, use Blockout's coverage system to keep active hands, weapons and reactions legible. For group fights, the active interaction changes; one fixed A–B camera line is insufficient. Camera motion and editing must preserve geography and the continuity of the performers' tracks.

## Research and source acquisition

A practical paired-motion candidate exists: ActorCore lists an H1 Hit Punches motion explicitly paired with H1 Attack Punches in its Hand to Hand Combat pack. This is a sourcing lead; I have not downloaded or assessed its motion files. [Vendor listing](https://actorcore.reallusion.com/3d-motion/pack/studio-mocap-hand-to-hand-combat?asset=h1-hit-punches).

Audit a sample for shared coordinates, root motion, frame alignment, transition poses, retargeting loss and prop tracks before selecting a library. Separately check the intended use: local animation, rendered export, video-model reference input and any bundled distribution. No asset purchase or license approval is implied.

For missing weapon and trio material, investigate coordinated animation authoring or multi-performer capture. Move AI documents synchronized multi-actor takes, making it a plausible acquisition route; this documentation does not establish that close weapon contacts or blade tracking will be accurate enough. [Move AI capture documentation](https://docs.move.ai/knowledge/genesis-recording-an-animation-take).

Video reconstruction can help author motion, but editing, occlusion, identity swaps, scale and missing weapon trajectories need explicit review. Prefer continuous reference with all participants visible and known reuse rights. Film references can inform timing and staging without becoming redistributed motion data.

InterGen demonstrates joint generation of two-person motion. Its project does not establish unrestricted N-person weapon choreography, and its repository states noncommercial terms. Keep it as research unless the intended use is independently permitted. [Project](https://tr3e.github.io/intergen-page/) and [repository terms](https://github.com/tr3e/InterGen#licenses).

ASE demonstrates reusable learned skills for physically simulated characters; its published retargeted data is noncommercial. A physics controller could eventually help author or validate motion offline, but would add a substantial separate integration project. [NVIDIA / Berkeley research](https://nv-tlabs.github.io/ASE/).

Existing Mixamo files and anything sampled from them must remain outside git and tests, as AGENTS.md requires. Maintain provenance for new motion sources as well.

## Evaluation plan — to perform only after this technique is reviewed

1. **Establish the actual baseline** → verify: inspect the Clara scene, cast IDs, loaded motion library, selected clips, warnings and camera; record the original result and the best existing mocap-body version.
2. **Review source performances before coding** → verify: select one unarmed pair and one sword pair; watch their complete exchanges, check formats/rights and inspect synchronized roots and contacts. Identify a real trio candidate or authoring route.
3. **Prove retargeting on a tiny sample** → verify: compare the original source, unchanged retarget, bounded adaptation and current Blockout version under identical neutral cameras. This isolates whether capture, retargeting or fitting degrades the motion.
4. **Prove composition** → verify: connect three exchanges, then stage 1v3 and 2v2 examples with continuous tracks and no double-booked actors or spatial conflicts. Include a set obstruction.
5. **Decide whether to proceed** → verify: demonstrate perceptual improvement and geometric reliability before designing the full UI or expanding the catalog.

Proposed comparison suite: an unarmed duel; a sword duel; a 1v3 scene with an interruption; a 2v2 scene involving a set obstruction. Include two body sizes, ordinary and longer weapons, and at least one follow camera after the neutral review.

Proposed gates, to calibrate against the source material:

- Lior rates humanness, coordination, readability and excitement independently; reject any case that wins on contact metrics but looks worse. A provisional target is at least 4/5 on each dimension for each showcase.
- With additional reviewers, use blinded paired comparisons and report preferences by scenario, not just an aggregate score.
- Measure planted-foot drift, unintended body/weapon intersection, grip separation, event timing and transition discontinuities over the full sequence. Compare against the unmodified retargeted source and the current implementation.
- Retain current geometric tolerances where applicable; establish explicit per-exchange tolerances for intentional near misses and sustained contacts. Numbers must be attached to the event's intent.
- Measure planning latency and playback cost on the actual machine; no performance promise yet.
- Verify arbitrary timeline scrubbing and repeated exports yield the same output. Random choices, learned generation or simulation must be resolved before playback and stored as fixed results.

## Fit with Blockout

Keep the engine pure and solve scene choreography off the frame-evaluation path, using the existing worker pattern. Persist selected exchange versions, event times, placements and fitted motion. A seed alone cannot reproduce a changed asset library; record asset identity/version too.

Reuse clip sampling, deterministic evaluation, the floor and weapon geometry, camera clearance and export pipeline. Extend the current local clip pipeline only after the sample evaluation demonstrates acceptable motion. Bake to ordinary actor marks and clip runs where they suffice; full pose, shared-event or animated-prop requirements may need additive schema support. That compatibility design follows the technique decision.

All document edits would still use store.mutate, and exports would remain free of editor chrome. Preserve existing projects while evaluating the new path. Do not assume every weapon or every body is supported until its retargeted exchanges have passed review.

## Decision to make

Validate coordinated exchange composition as the foundation. The first proof should be one convincing unarmed exchange and one convincing sword exchange, including transitions, followed by a genuine three-person interaction. If the source or retargeting fails that bar, revisit the acquisition technique before building a larger director.

Only this research proposal has been written. No application code, assets or tests were changed; no app run or visual verification was performed.

## Sourcing follow-up: ready-made libraries and video references

Research update: 2026-10-24. These are publisher-documented candidates, not purchased or tested assets.

### Ready-made coordinated animation exists

| Candidate | Verified listing contents | Practical fit |
| --- | --- | --- |
| [ActorCore Hand to Hand Combat](https://actorcore.reallusion.com/3d-motion/pack/studio-mocap-hand-to-hand-combat?asset=h1-hit-punches) | 68 motions; the H1 reaction explicitly pairs with H1 attack; listed pack price $149 | Strong unarmed-exchange candidate, conditional on appropriate rights |
| [SWORDSMEN](https://www.fab.com/listings/d3e0331f-76a7-420c-b7e2-fd6ffcb7fc09) | Synchronized cinematic sword/sword-and-shield duels, including loops; MetaHuman 5.6; Unreal format | Strong sword candidate by description; retargeting/export work and AI-use restriction to resolve |
| [RamsterZ One Hand Sword Attacks and Finishers](https://www.ramsterzanimations.com/store-buy/p/one-hand-sword-attacks-finishers-fbx-only) | 67 motions plus mirrored versions; 16 paired tracks comprising eight attacker/victim pairs; root motion; raw FBX; $34.99 | Accessible source format, with paired finishers and supporting movement; AI use restricted |
| [Maxdesign-3D Paired Takedowns](https://www.fab.com/listings/e1fa5056-401f-453f-b361-1e37045e0587) | 35 paired takedowns, 71 animation files, FBX; listing marks both AI use allowed and generated with AI | Candidate to evaluate for compatible use; visual quality and provenance not independently verified |

Prices are those displayed during this research, not quotations. None of these is already integrated with Blockout. Its current importer is tied to Mixamo rigs and a local manifest; an FBX file alone does not supply pairing metadata, retargeting or scene direction.

No convincing ready-made general three-plus-person fight library was established in this search. SWORDSMEN's crowd integration repeats coordinated pairs; that does not establish a shared three-person interaction.

### A material correction to the ActorCore sourcing recommendation

Reallusion's published Standard License restricts AI-generated output and embedded application content, while offering enterprise arrangements. RamsterZ's direct EULA also prohibits AI-specific uses, including derivative AI-powered content. SWORDSMEN's listing marks AI use as disallowed. These are important for this fork's video-to-video export purpose and any proposal to bundle a motion library. Treat these products as technical candidates pending suitable authorization, not as cleared purchases. [Reallusion EULA](https://www.reallusion.com/Content/EULA/EULA.htm), [RamsterZ EULA](https://www.ramsterzanimations.com/end-user-license-agreement).

The Maxdesign listing's AI-use flag is a useful lead; it does not establish permission to redistribute its raw animation as a built-in editable library. Local licensed imports and shipping assets to other users are separate requirements.

### Using videos for the concept is part of the recommended technique

Analyze a reference into a reusable scene outline: participants and roles, approximate positions, who interacts with whom, timing of phrases, changing focus, use of the set, and camera geography. Record what every visible performer does while the main exchange is happening. Map the outline onto approved animation exchanges, adapt the setting and cast, then review the result.

An illustrative original outline could be “a paired exchange moves across the room; a third character interrupts during recovery; the focus shifts; the scene resolves at a new location.” This describes staging and timing; it is not a claim of extracted skeletal animation or an analysis of a particular film.

Prefer continuous rehearsal/stunt-previs footage with full bodies visible when studying coordination. Edited film scenes also provide pacing and framing ideas, but cuts conceal movement and break a continuous reconstruction.

Useful linked previews:
- [SWORDSMEN — every included animation](https://vimeo.com/1130574004/5775b564b1).
- [SWORDSMEN — cinematic trailer](https://vimeo.com/1130559046/c20186043b).
- [Paired Takedowns — publisher-linked preview](https://youtu.be/g-Wxnuftv0U).
- [Filmmaker breakdown using ActorCore and performance capture](https://magazine.reallusion.com/2025/05/12/animate-epic-fight-scenes-with-actorcore-and-metahumans/amp/).

These links were located from publisher pages; the videos have not been evaluated frame by frame in this session.

### Direct video-to-animation is a separate experiment

DeepMotion offers multi-person video capture and FBX/BVH output, but its own guidance recommends avoiding physical interaction, occlusion and frequent changes in relative position. That directly limits confidence in automatic extraction of a close fight. [Official capture guidance](https://www.deepmotion.com/article/multi-person-ai-motion-capture-guidelines).

An existing public workflow, [mixamo-llm-mocap](https://github.com/squall01337/mixamo-llm-mocap), describes fixed-camera video reconstruction using GVHMR, retargeting into Blender, and two-performer separation/contact checks. It is unusually relevant to Blockout's current rigs. Its claims are untested here, it does not establish arbitrary group or weapon reconstruction, and its [license](https://github.com/squall01337/mixamo-llm-mocap/blob/main/LICENSE) separates the MIT project code from third-party model/checkpoint terms.

For a later experiment, use a short continuous clip with known reuse rights and visible feet, preserve the shared coordinate frame, and assess both performers together. Skeleton recovery alone does not reconstruct accurate blade trajectories or hidden contacts.

**Updated recommendation:** use reference videos to design the scene and suitable licensed paired motion to realize it. Evaluate one existing video-to-Mixamo workflow on a controlled sample before deciding whether direct extraction belongs in the production pipeline. No implementation or paid generation has been performed.
