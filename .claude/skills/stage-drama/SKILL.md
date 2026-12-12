---
name: stage-drama
description: Use when Lior asks for a drama scene in Blockout (dialogue, sitting, standing, listening, reacting, touching), or to block a screenplay or storyboard scene so people move and act naturally for a video-to-video model. Writes a drama script from the screenplay, the storyboard and the voices, stages it with the Drama Director over Blockout's MCP, lays the cameras, checks the motion and exports on Colab.
---
<!-- Fork addition (2026): the stage-drama skill (natural-motion); see MODIFICATIONS.md. -->

# Stage a drama scene

Blockout stages a drama scene as **one continuous performance** and each storyboard shot is a camera window into it, so cuts match. People breathe, look at whoever speaks, gesture on some phrases, nod, sit, rise, walk at a drama pace, turn by stepping, put a hand on a shoulder, take a cup and sip. You write the **drama script**; the Drama Director does the rest.

Inputs, read-only: the screenplay, the storyboard and the voices. Never write to the input files.

## Steps

1. **Read the inputs.** For the 2DL ebook layout, run the adapter (see [ebook-adapter.md](ebook-adapter.md)):
   `node scripts/drama-from-ebook.mjs <ebookRoot> <sceneId> [--placement <voice-placement.json>] [--audio <dir>] > draft.json`
   It gives the cast, the lines (tags and CAPITALS kept, times placed), the shots and the prose as `# prose:` comments. Any other source: write the JSON yourself ([drama-script.md](drama-script.md)).
2. **Write the beats** from the prose and the storyboard actions, one per line in the beat grammar (`list_drama_verbs` lists every verb). Add emotion overrides on lines whose tags don't say enough. Give the set if the scene lacks it (`set`: the seats and props the beats name, by label).
3. **Show the script to Lior on the canvas**: cast, beats and emotions on one screen. Go on when he says so.
4. **Stage it**: MCP `stage_drama { script }`. Read the report: `did`, `warnings`, and `metrics` per shot.
5. **Lay the cameras** per storyboard shot (`select_shot`, then):
   - `frame_shot` from the shot's size, angle and subjects ("MS on Father, low angle, 50mm");
   - For nonstatic shots use `apply_camera_move` with the intended `entityId` from the Stage role map. A path preset replaces camera marks. Inspect the resulting camera at the first frame, key actions and last exported frame. Check face direction, hands and story props for cropping and obstructions even if the head is in frame. Reframe and check again after every move.
6. **Check**: MCP `check_motion { dramaId }`. Fix and re-stage (`update_drama`) until every metric passes, or only warnings you can explain are left. Typical fixes: adjust the walk to end before the recorded voice; stand someone where the listener can see them; give a seated listener a speaker in front.
7. **Export on the Colab VM** (CLAUDE.md's Colab workflow): build there, render the shots, bring the clips back and show them on the canvas.

## Rules

- Never send results to other lanes. Lior judges the motion himself.
- Ask before any paid generation (Scenario, Higgsfield): show the parameters, the prompt and a dry-run cost first.
- The input files are read-only. Drafts go to the scratchpad.
- No Mixamo file, and nothing sampled from one, in git or `tests/`.
