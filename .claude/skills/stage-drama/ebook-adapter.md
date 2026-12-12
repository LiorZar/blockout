<!-- Fork addition (2026): the ebook adapter (natural-motion); see MODIFICATIONS.md. -->
# The 2DL ebook adapter

```
node scripts/drama-from-ebook.mjs <ebookRoot> <sceneId> [--placement <json>] [--audio <dir>] > draft.json
```

It reads `<ebookRoot>/TLP/storyboard/scenes/<sceneId>.json` and writes nothing there.

- **cast**: the speakers and the shots' characters, each a mocap bot (male or female by the pronouns in `TLP/characters/<id>/profile.md`), standing in a row: place them and give seats.
- **lines**: `scene.text` items of kind `line`, the text with its tags and capitals.
- **shots**: `scene.breakdown.shots` (size, angle, movement, characters as subjects, action).
- **beats**: empty; the prose (`scene.text` kind `prose`) comes as `# prose:` comments, in order.
- **times**: from `--placement` (a list of `{ id, start, end, shot }`, e.g. `.maestro/work/scene-shots-blockout/voice-placement.json`); otherwise Lior's tight-cut rule: 0.3 s before a shot's first word, 0.5 s after its last, 1.5 s for a silent shot, each line as long as its mp3 (`--audio <dir>/<lineId>.mp3`, ffprobe). The storyboard's durations are only a guide.

Check a draft with `validateScript` (the panel's Import does) before staging. Delete drafts from the scratchpad when done.

Supply a complete placement list with unique spoken IDs and shot IDs or legacy one-based indices. Read stderr for estimated audio, overlaps and tight cuts. The adapter uses absolute cut frames at 24 fps. Leave recorded seconds intact and adjust blocking first.
