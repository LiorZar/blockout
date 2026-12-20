#!/usr/bin/env node
// Fork addition (2026): a drama-script draft from a 2DL ebook scene (natural-motion; the stage-drama skill's adapter); see MODIFICATIONS.md.
/**
 * node scripts/drama-from-ebook.mjs <ebookRoot> <sceneId> [--placement <json>] [--audio <dir>] > draft.json
 *
 * Reads <ebookRoot>/TLP/storyboard/scenes/<sceneId>.json (read-only) and
 * prints a drama-script draft: the cast (the speakers and the shots'
 * characters, each a mocap bot by its profile's pronouns), the lines with
 * their tags and capitals, the storyboard shots (size, angle, movement,
 * subjects, action), and no beats: the prose goes in as `# prose:` comments
 * in order, for whoever writes the beats. Line times come from --placement
 * (a voice-placement list: { id, start, end, shot }) or, without it, the
 * tight-cut rule: 0.3 s before a shot's first word, 0.5 s after its last,
 * 1.5 s for a silent shot, each line as long as its voice file (ffprobe on
 * --audio <dir>/<lineId>.mp3; 2.5 s when there is none). Deterministic.
 */

import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const args = process.argv.slice(2)
const flag = (name) => {
  const i = args.indexOf(name)
  return i >= 0 ? args[i + 1] : undefined
}
const [root, sceneId] = args.filter((a, i) => !a.startsWith('--') && !(i > 0 && args[i - 1].startsWith('--')))
if (!root || !sceneId) {
  console.error('usage: node scripts/drama-from-ebook.mjs <ebookRoot> <sceneId> [--placement <json>] [--audio <dir>]')
  process.exit(2)
}

const file = join(root, 'TLP', 'storyboard', 'scenes', `${sceneId}.json`)
const { scene } = JSON.parse(readFileSync(file, 'utf-8'))
const text = scene.text ?? []
const shots = scene.breakdown?.shots ?? []
const lineShot = new Map((scene.breakdown?.lines ?? []).map((l) => [l.lineId, l.shotId]))

/** A character's body: a mocap bot, male or female by the pronouns in its profile (female when there is none). */
function bodyOf(id) {
  const profile = join(root, 'TLP', 'characters', id, 'profile.md')
  if (!existsSync(profile)) return 'person.mocapFemale'
  const words = readFileSync(profile, 'utf-8').toLowerCase()
  const count = (re) => (words.match(re) ?? []).length
  return count(/\b(he|his|him|himself)\b/g) > count(/\b(she|her|hers|herself)\b/g) ? 'person.mocapMale' : 'person.mocapFemale'
}

/** A line's voice file (<--audio dir>/<lineId>.mp3, as an absolute path), or undefined. */
function voiceFile(id) {
  const dir = flag('--audio')
  const mp3 = dir ? resolve(dir, `${id}.mp3`) : undefined
  return mp3 && existsSync(mp3) ? mp3 : undefined
}

/** A voice file's length (s), or undefined. */
function voiceLength(id) {
  const mp3 = voiceFile(id)
  if (!mp3) return undefined
  try {
    const out = execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', mp3], { encoding: 'utf-8' })
    const d = Number(out.trim())
    return Number.isFinite(d) && d > 0 ? d : undefined
  } catch {
    return undefined
  }
}

const r2 = (t) => Math.round(t * 100) / 100
const spoken = text.filter((b) => b.kind === 'line')

// Line times: from the placement, else laid by the tight-cut rule.
const times = new Map()
function index(ids, kind) {
  const byId = new Map()
  for (const [i, id] of ids.entries()) {
    if (typeof id !== 'string' || !id.trim() || byId.has(id)) throw new Error(`Missing or duplicate ${kind} ID ${id}`)
    byId.set(id, i + 1)
  }
  return byId
}
const shotNumbers = index(shots.map((s) => s.id), 'shot')
const lineNumbers = index(spoken.map((l) => l.id), 'line')
if (!shots.length) throw new Error('No storyboard shots')
const placement = flag('--placement')
if (placement) {
  for (const p of JSON.parse(readFileSync(placement, 'utf-8'))) {
    if (!lineNumbers.has(p.id) || times.has(p.id)) throw new Error(`Unknown or duplicate placement ${p.id}`)
    const shot = typeof p.shot === 'string' ? shotNumbers.get(p.shot) : p.shot
    if (!Number.isInteger(shot) || shot < 1 || shot > shots.length) throw new Error(`Unknown shot ${p.shot} for ${p.id}`)
    if (!Number.isFinite(p.start) || !Number.isFinite(p.end) || p.start < 0 || p.end <= p.start) throw new Error(`Invalid voice span ${p.id}`)
    times.set(p.id, { start: p.start, end: p.end, shot })
  }
} else {
  let t = 0
  for (const [k, s] of shots.entries()) {
    const mine = spoken.filter((l) => lineShot.get(l.id) === s.id)
    if (mine.length === 0) {
      t += 1.5
      continue
    }
    t += 0.3
    for (const l of mine) {
      const length = voiceLength(l.id)
      if (!length) console.error(`${l.id}: estimated 2.5 s, voice audio unavailable`)
      const d = length ?? 2.5
      times.set(l.id, { start: t, end: t + d, shot: k + 1 })
      t += d + 0.15
    }
    t += 0.5 - 0.15
  }
}

for (const l of spoken) if (!times.has(l.id)) throw new Error(`Missing placement for ${l.id}`)
const ordered = [...times].sort((a, b) => a[1].start - b[1].start)
for (let i = 1; i < ordered.length; i++) {
  const [prev, a] = ordered[i - 1]
  const [id, b] = ordered[i]
  if (a.shot > b.shot) throw new Error(`Out-of-order shots for ${prev} / ${id}`)
  if (a.end > b.start) console.error(`Overlapping voices ${prev} / ${id}`)
}

// Shot spans: cut 0.5 s after a shot's last word, or 0.3 s before the next one's first (halfway when they meet); a silent shot runs to the next one.
const firstWord = (k) => Math.min(...spoken.filter((l) => times.get(l.id)?.shot === k + 1).map((l) => times.get(l.id).start))
const lastWord = (k) => Math.max(...spoken.filter((l) => times.get(l.id)?.shot === k + 1).map((l) => times.get(l.id).end))
const spans = []
let cursor = 0
for (let k = 0; k < shots.length; k++) {
  const last = lastWord(k)
  const nextFirst = k + 1 < shots.length ? firstWord(k + 1) : Infinity
  let end = Number.isFinite(last) ? last + 0.5 : cursor + 1.5
  if (Number.isFinite(nextFirst)) end = Number.isFinite(last) && nextFirst - 0.3 < last ? (last + nextFirst) / 2 : Math.max(Math.min(end, nextFirst - 0.3), Number.isFinite(last) ? last : cursor + 0.5)
  if (!Number.isFinite(last) && Number.isFinite(nextFirst)) end = Math.max(cursor + 0.5, nextFirst - 0.3)
  const firstFrame = Math.round(cursor * 24)
  const lastFrame = Math.round(end * 24)
  if (lastFrame <= firstFrame) throw new Error(`Overlapping cut at ${shots[k].id}`)
  if (lastFrame - firstFrame < 12 || (last > lastFrame / 24 && Number.isFinite(last)) || firstWord(k) < firstFrame / 24)
    console.error(`Check tight or overlapping cut at ${shots[k].id}`)
  spans.push({ start: firstFrame / 24, duration: (lastFrame - firstFrame) / 24 })
  cursor = end
}

const who = new Set()
for (const l of spoken) who.add(l.speaker)
for (const s of shots) for (const c of s.characters ?? []) who.add(c.characterId)
const cast = [...who].map((id, i, all) => ({ who: id, assetId: bodyOf(id), start: { x: r2((i - (all.length - 1) / 2) * 1.2), z: 0, heading: 0 }, posture: 'stand' }))

// Fork (sound): a line with a voice file names it; Blockout copies it into the project when the script is staged.
const lines = spoken.map((l) => ({ id: l.id, who: l.speaker, text: l.text, start: times.get(l.id).start, end: times.get(l.id).end, ...(voiceFile(l.id) ? { audio: voiceFile(l.id) } : {}) }))
const beats = text.filter((b) => b.kind === 'prose').map((b) => `# prose: ${b.text.replace(/\s+/g, ' ').trim()}`).join('\n')
const draft = {
  name: scene.title ?? sceneId,
  seed: [...sceneId].reduce((h, c) => (Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0), 2166136261),
  cast,
  lines,
  beats,
  shots: shots.map((s, k) => ({
    id: s.id,
    start: spans[k].start,
    duration: spans[k].duration,
    ...(s.size ? { size: s.size } : {}),
    ...(s.angle ? { angle: s.angle } : {}),
    ...(s.movement ? { movement: s.movement } : {}),
    subjects: (s.characters ?? []).map((c) => c.characterId),
    ...(s.action ? { action: s.action } : {})
  }))
}
process.stdout.write(JSON.stringify(draft, null, 2) + '\n')
