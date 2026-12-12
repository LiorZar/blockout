<!-- Fork addition (2026): the drama-script format (natural-motion); see MODIFICATIONS.md. -->
# The drama script

A drama script is JSON. Times are scene seconds (0 = the scene's first frame).

```json
{
  "name": "The return",
  "seed": 20261211,
  "set": [
    { "assetId": "furniture.diningTable", "label": "table", "x": 0, "z": 0 },
    { "assetId": "furniture.chair", "label": "father chair", "x": 0, "z": -0.95, "rotationDeg": 180 },
    { "assetId": "prop.cup", "label": "tea", "x": 0.38, "y": 0.76, "z": -0.32 }
  ],
  "cast": [
    { "who": "Father", "assetId": "person.mocapMale", "build": 1.25, "start": { "x": 0, "z": -0.95, "heading": 3.14159 }, "posture": "sit", "seat": "father chair" },
    { "who": "Son", "assetId": "person.mocapMale", "start": { "x": 0, "z": 4.6, "heading": 0 }, "posture": "stand" }
  ],
  "lines": [
    { "id": "L1", "who": "Son", "to": "Father", "text": "[quietly] Father. I came back.", "start": 3.9, "end": 5.2 }
  ],
  "beats": "Son walk to table at 0.6\nSon stop\nSon say L1 to Father",
  "shots": [{ "id": "S1", "start": 0, "duration": 5.4, "size": "WS", "angle": "eye", "movement": "static", "subjects": ["Son"], "action": "…" }]
}
```

- **set** (optional): pieces placed when the scene has nothing by that label. Seats are chairs, stools, couches, benches (a seated cast member names one).
- **cast**: `assetId` a person; bots (`person.mocapMale` / `person.mocapFemale`) act fully. `build` 0.8–1.3 widens a body; `height` 0.8–1.2. `heading` is radians, 0 faces −Z, counter-clockwise.
- **lines**: the voice span of each line. Tags stay in the text: `[quietly, weary]`, `[defiant]`, `[surprised] … [frustrated]` switch the speaker's emotion at that point; `[inhales]` / `[sighs]` breathe; a word in CAPITALS gets an emphasis. `emotion: [{ t, emotion }]` overrides the tags (any of: neutral, calm, tender, happy, excited, weary, sad, anxious, surprised, frustrated, angry, defiant).
- **shots**: the storyboard; each becomes a Blockout shot named by its id.

## Beats

One beat per line; `#` starts a comment.

```
<who> <verb> [object] [at <t> | after <line> | on <line> | with <line>] [quick | slow] [while walking]
```

| Verb | Grammar |
|---|---|
| walk to | `<who> walk to <spot or who>` (stops 0.7 m from a person; at the edge of a table) |
| stop / listen | `<who> stop` |
| turn to / face | `<who> turn to <who or spot>` |
| sit / rise | `<who> sit [on <seat>]`, `<who> rise [from <seat>]` |
| stand beside | `<who> stand beside <who> [left or right] [touching or not touching]` |
| hand on shoulder | `<who> hand on <who>'s shoulder [for <s>]` |
| take / sip / eat / put down | `<who> take <prop>`, `<who> sip [<prop>]`, `<who> put down <prop> [on <prop>]` |
| nod / shake head / shrug | `<who> nod [x2 or twice]` |
| point at / look at / look away | `<who> look at <who or spot>` |
| react | `<who> react <emotion>` |
| say | `<who> say <line> [to <who>]` |

A spot is a set piece's label, a cast name, `door`, or `x, z`. `after L4` starts 0.3 s after L4 ends; `on L4` / `with L4` at its start; no anchor: after the same person's beat before. A typo is an error naming the line and the word.

The director adds the rest by itself: listeners look at the speaker (seated ones twist in the chair), the speaker at whoever it talks to, gestures on about half the long phrases, a nod or a sigh now and then, a body turn when someone would have to look past 70°, and a living idle in every hold. A line can't start while its speaker walks unless the beat says `while walking`: the director moves the walk earlier or warns.
