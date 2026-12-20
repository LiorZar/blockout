// Fork addition (2026): drama scripts: their validation and the beat grammar (natural-motion); see MODIFICATIONS.md.
/**
 * A drama script (`DramaScript`) is what the Drama Director stages; its
 * `beats` are one line each in a strict grammar a person can read:
 *
 *   <who> <verb> [object] [at <t> | after <line> | on <line> | with <line>] [quick | slow] [while walking]
 *
 * A typo is an error that names the line and the word, never a guess.
 *
 * PURE: no DOM / three.js / Electron.
 */

import type { DramaCast, DramaDoc, DramaLine, DramaScript, DramaShot, EmotionId } from '../types'
import { normalizeProjectRelativePath } from '../../shared/portable-paths'
import { tagEmotion } from './emotions'

export type { DramaCast, DramaDoc, DramaLine, DramaScript, DramaShot }

export type DramaVerb = 'walk to' | 'stop' | 'turn to' | 'face' | 'sit' | 'rise' | 'stand beside' | 'hand on shoulder' | 'take' | 'sip' | 'eat' | 'put down' | 'nod' | 'shake head' | 'shrug' | 'acknowledge' | 'point at' | 'look at' | 'look away' | 'listen' | 'react' | 'say'

export interface DramaBeat {
  who: string
  verb: DramaVerb
  object?: string
  side?: 'left' | 'right'
  touching?: boolean
  count?: number
  forS?: number
  anchor: { at: number } | { after: string } | { on: string } | { with: string } | null
  speed?: 'quick' | 'slow'
  whileWalking?: boolean
  emotion?: EmotionId
  /** `say … to <who>`: who the line is to. */
  to?: string
  /** `put down <prop> on <prop>`: where it goes. */
  on?: string
  /** The beat's line in the beat text (from 1). */
  line: number
}

export const DRAMA_VERBS: { verb: DramaVerb; grammar: string; example: string }[] = [
  { verb: 'walk to', grammar: '<who> walk to <spot | who>', example: 'Agatha walk to Roland' },
  { verb: 'stop', grammar: '<who> stop', example: 'Agatha stop' },
  { verb: 'turn to', grammar: '<who> turn to <who | spot>', example: 'Agatha turn to door' },
  { verb: 'face', grammar: '<who> face <who>', example: 'Roland face Agatha' },
  { verb: 'sit', grammar: '<who> sit [on <seat>]', example: 'Roland sit on chair' },
  { verb: 'rise', grammar: '<who> rise [from <seat>]', example: 'Roland rise from chair at 1.2' },
  { verb: 'stand beside', grammar: '<who> stand beside <who> [left | right] [touching | not touching]', example: 'Agatha stand beside Anwn left not touching' },
  { verb: 'hand on shoulder', grammar: "<who> hand on <who>'s shoulder [for <s>]", example: "Agatha hand on Anwn's shoulder after L5" },
  { verb: 'take', grammar: '<who> take <prop>', example: 'Anwn take cup' },
  { verb: 'sip', grammar: '<who> sip [<prop>]', example: 'Anwn sip' },
  { verb: 'eat', grammar: '<who> eat [<prop>]', example: 'Roland eat bread' },
  { verb: 'put down', grammar: '<who> put down <prop> [on <prop>]', example: 'Anwn put down cup on table' },
  { verb: 'nod', grammar: '<who> nod [x<n> | twice | thrice]', example: 'Agatha nod x2 quick' },
  { verb: 'shake head', grammar: '<who> shake head', example: 'Roland shake head slow' },
  { verb: 'shrug', grammar: '<who> shrug', example: 'Agatha shrug' },
  { verb: 'acknowledge', grammar: '<who> acknowledge', example: 'Agatha acknowledge' },
  { verb: 'point at', grammar: '<who> point at <who | spot>', example: 'Roland point at door' },
  { verb: 'look at', grammar: '<who> look at <who | spot>', example: 'Anwn look at Agatha with L1' },
  { verb: 'look away', grammar: '<who> look away', example: 'Anwn look away after L5' },
  { verb: 'listen', grammar: '<who> listen', example: 'Roland listen' },
  { verb: 'react', grammar: '<who> react <emotion>', example: 'Roland react surprised on L1' },
  { verb: 'say', grammar: '<who> say <line> [to <who>]', example: 'Agatha say L1 to Roland' }
]

const EMOTION_IDS: readonly EmotionId[] = ['neutral', 'calm', 'tender', 'happy', 'excited', 'weary', 'sad', 'anxious', 'surprised', 'frustrated', 'angry', 'defiant']

const XZ = /^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/

class BeatError extends Error {}

/**
 * Parse a drama's beat text against its script and the scene's spots (seat
 * and prop labels): one beat per line, `#` starts a comment. Every error
 * names its line and the word.
 */
export function parseBeats(text: string, script: DramaScript, spots: readonly string[]): { beats: DramaBeat[]; errors: { line: number; message: string }[] } {
  const beats: DramaBeat[] = []
  const errors: { line: number; message: string }[] = []
  const castNames = script.cast.map((c) => c.who)
  const lineIds = script.lines.map((l) => l.id)
  const findIn = (list: readonly string[], word: string): string | undefined => list.find((x) => x.toLowerCase() === word.toLowerCase())
  const person = (word: string): string => {
    const hit = findIn(castNames, word.replace(/'s$/i, '').replace(/^"(.+)"$/, '$1'))
    if (!hit) throw new BeatError(`unknown person "${word}" (cast: ${castNames.join(', ')})`)
    return hit
  }
  const lineId = (word: string): string => {
    const hit = findIn(lineIds, word)
    if (!hit) throw new BeatError(`unknown line "${word}" (lines: ${lineIds.join(', ') || 'none'})`)
    return hit
  }
  const spotOf = (words: string, kinds: { who?: boolean; spot?: boolean; xz?: boolean; door?: boolean }): string => {
    const w = words.trim()
    if (kinds.xz && XZ.test(w)) return w
    if (kinds.who) {
      const c = findIn(castNames, w.replace(/^"(.+)"$/, '$1'))
      if (c) return c
    }
    if (kinds.spot) {
      const s = findIn(spots, w)
      if (s) return s
    }
    if (kinds.door && w.toLowerCase() === 'door') return 'door'
    throw new BeatError(`unknown spot "${w}" (spots: ${[...(kinds.who ? castNames : []), ...(kinds.spot ? spots : []), ...(kinds.door ? ['door'] : [])].join(', ')}${kinds.xz ? ', or x, z' : ''})`)
  }
  text.split(/\r?\n/).forEach((raw, i) => {
    const line = i + 1
    const src = raw.replace(/#.*$/, '').trim()
    if (!src) return
    try {
      beats.push(parseOne(src, line))
    } catch (e) {
      if (!(e instanceof BeatError)) throw e
      errors.push({ line, message: `line ${line}: ${e.message}` })
    }
  })
  return { beats, errors }

  function parseOne(src: string, line: number): DramaBeat {
    let rest = src.replace(/\s+/g, ' ')
    const beat: Partial<DramaBeat> & { line: number; anchor: DramaBeat['anchor'] } = { line, anchor: null }
    // The trailing modifiers, in any order.
    for (let more = true; more; ) {
      more = false
      let m = rest.match(/^(.*) while walking$/i)
      if (m) {
        beat.whileWalking = true
        rest = m[1]!
        more = true
        continue
      }
      m = rest.match(/^(.*) (quick|slow)$/i)
      if (m) {
        beat.speed = m[2]!.toLowerCase() as 'quick' | 'slow'
        rest = m[1]!
        more = true
        continue
      }
      m = rest.match(/^(.*) at (-?\d+(?:\.\d+)?)$/i)
      if (m && !beat.anchor) {
        beat.anchor = { at: Number(m[2]) }
        rest = m[1]!
        more = true
        continue
      }
      m = rest.match(/^(.*) (after|on|with) (\S+)$/i)
      // `on <seat>` / `on <prop>` belong to sit and put down; an `on` anchor names a line (a known one, or a word shaped
      // like one that isn't a spot, so a typo still names the line).
      const lineLike = !!m && (findIn(lineIds, m[3]!) !== undefined || (/^[a-z]*\d+$/i.test(m[3]!) && !findIn(spots, m[3]!) && !findIn(castNames, m[3]!)))
      if (m && !beat.anchor && (m[2]!.toLowerCase() !== 'on' || lineLike)) {
        const kind = m[2]!.toLowerCase() as 'after' | 'on' | 'with'
        beat.anchor = { [kind]: lineId(m[3]!) } as DramaBeat['anchor']
        rest = m[1]!
        more = true
      }
    }
    const sp = rest.startsWith('"') ? rest.indexOf('"', 1) + 1 : rest.indexOf(' ')
    const who = person(sp < 0 ? rest : rest.slice(0, sp))
    const body = sp < 0 ? '' : rest.slice(sp + 1).trim()
    const b = (verb: DramaVerb, extra: Partial<DramaBeat> = {}): DramaBeat => ({ ...beat, ...extra, who, verb, anchor: beat.anchor, line } as DramaBeat)
    let m: RegExpMatchArray | null
    if ((m = body.match(/^walk to (.+)$/i))) return b('walk to', { object: spotOf(m[1]!, { who: true, spot: true, xz: true, door: true }) })
    if (/^stop$/i.test(body)) return b('stop')
    if ((m = body.match(/^turn to (.+)$/i))) return b('turn to', { object: spotOf(m[1]!, { who: true, spot: true, xz: true, door: true }) })
    if ((m = body.match(/^face (.+)$/i))) return b('face', { object: person(m[1]!) })
    if ((m = body.match(/^sit(?: on (.+))?$/i))) return b('sit', m[1] ? { object: spotOf(m[1], { spot: true }) } : {})
    if ((m = body.match(/^rise(?: from (.+))?$/i))) return b('rise', m[1] ? { object: spotOf(m[1], { spot: true }) } : {})
    if ((m = body.match(/^stand beside ("[^"]+"|\S+)(?: (left|right))?(?: (touching|not touching))?$/i)))
      return b('stand beside', { object: person(m[1]!), ...(m[2] ? { side: m[2].toLowerCase() as 'left' | 'right' } : {}), ...(m[3] ? { touching: m[3].toLowerCase() === 'touching' } : {}) })
    if ((m = body.match(/^hand on ("[^"]+"|\S+?)(?:'s)? shoulder(?: for (\d+(?:\.\d+)?))?$/i))) return b('hand on shoulder', { object: person(m[1]!), ...(m[2] ? { forS: Number(m[2]) } : {}) })
    if ((m = body.match(/^take (.+)$/i))) return b('take', { object: spotOf(m[1]!, { spot: true }) })
    if ((m = body.match(/^(sip|eat)(?: (.+))?$/i))) return b(m[1]!.toLowerCase() as 'sip' | 'eat', m[2] ? { object: spotOf(m[2], { spot: true }) } : {})
    if ((m = body.match(/^put down (.+?)(?: on (.+))?$/i))) return b('put down', { object: spotOf(m[1]!, { spot: true }), ...(m[2] ? { on: spotOf(m[2], { spot: true }) } : {}) })
    if ((m = body.match(/^nod(?: (?:[x×](\d+)|(once|twice|thrice)))?$/i))) {
      const word = m[2]?.toLowerCase()
      return b('nod', { count: m[1] ? Number(m[1]) : word === 'twice' ? 2 : word === 'thrice' ? 3 : 1 })
    }
    if (/^shake head$/i.test(body)) return b('shake head')
    if (/^shrug$/i.test(body)) return b('shrug')
    if (/^acknowledge$/i.test(body)) return b('acknowledge')
    if ((m = body.match(/^point at (.+)$/i))) return b('point at', { object: spotOf(m[1]!, { who: true, spot: true, xz: true, door: true }) })
    if (/^look away$/i.test(body)) return b('look away')
    if ((m = body.match(/^look at (.+)$/i))) return b('look at', { object: spotOf(m[1]!, { who: true, spot: true, xz: true, door: true }) })
    if (/^listen$/i.test(body)) return b('listen')
    if ((m = body.match(/^react (\S+)$/i))) {
      const word = m[1]!.toLowerCase()
      const e = (EMOTION_IDS as readonly string[]).includes(word) ? (word as EmotionId) : tagEmotion(word)
      if (!e || e === 'breath' || e === 'sigh') throw new BeatError(`unknown emotion "${m[1]}" (emotions: ${EMOTION_IDS.join(', ')})`)
      return b('react', { emotion: e })
    }
    if ((m = body.match(/^say (\S+)(?: to ("[^"]+"|\S+))?$/i))) return b('say', { object: lineId(m[1]!), ...(m[2] ? { to: person(m[2]) } : {}) })
    const verb = body.split(' ')[0] ?? ''
    const known = DRAMA_VERBS.some((v) => v.verb.split(' ')[0] === verb.toLowerCase())
    throw new BeatError(known ? `can't read "${body}" (${DRAMA_VERBS.filter((v) => v.verb.split(' ')[0] === verb.toLowerCase()).map((v) => v.grammar).join(' · ')})` : `unknown verb "${verb}" (verbs: ${DRAMA_VERBS.map((v) => v.verb).join(', ')})`)
  }
}

const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const str = (v: unknown): v is string => typeof v === 'string' && v.length > 0
const obj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/** Check a drama script's shape: the script (as given) when it is one, else null and every error by path. */
export function validateScript(raw: unknown): { script: DramaScript | null; errors: string[] } {
  const errors: string[] = []
  if (!obj(raw)) return { script: null, errors: ['script: not an object'] }
  if (!str(raw.name)) errors.push('name: a non-empty string')
  if (!num(raw.seed)) errors.push('seed: a number')
  if (typeof raw.beats !== 'string') errors.push('beats: a string (one beat per line)')
  const cast = Array.isArray(raw.cast) ? raw.cast : null
  if (!cast) errors.push('cast: not a list')
  const distinct = (values: unknown[], path: string) => {
    const keys = new Set<string>()
    values.forEach((v, i) => {
      if (!str(v)) return
      const key = v.trim().normalize('NFC').toLowerCase()
      if (keys.has(key)) errors.push(`${path}[${i}]: duplicate "${v}"`)
      keys.add(key)
    })
  }
  if (!cast?.length) errors.push('cast: at least one performer is required')
  distinct(cast?.map((c) => c?.who) ?? [], 'cast.who')
  distinct(cast?.map((c) => c?.roleId ?? c?.who) ?? [], 'cast.roleId')
  distinct(cast?.map((c) => c?.entityId) ?? [], 'cast.entityId')
  if (Array.isArray(raw.lines)) distinct(raw.lines.map((l) => l?.id), 'lines')
  if (Array.isArray(raw.set)) distinct(raw.set.map((v) => v?.label), 'set')
  const names = new Set<string>()
  cast?.forEach((c, i) => {
    const p = `cast[${i}]`
    if (!obj(c)) return errors.push(`${p}: not an object`)
    if (!str(c.who)) errors.push(`${p}.who: a non-empty string`)
    else if (names.has(c.who)) errors.push(`${p}.who: "${c.who}" twice`)
    else names.add(c.who)
    if (!str(c.assetId) || !c.assetId.startsWith('person.')) errors.push(`${p}.assetId: a person asset id`)
    if (!obj(c.start) || !num(c.start.x) || !num(c.start.z) || !num(c.start.heading)) errors.push(`${p}.start: { x, z, heading } numbers`)
    if (c.roleId !== undefined && !str(c.roleId)) errors.push(`${p}.roleId: a non-empty string`)
    if (c.presence !== undefined && (!Array.isArray(c.presence) || c.presence.some((v) => !obj(v) || !num(v.from) || !num(v.to) || v.to <= v.from))) errors.push(`${p}.presence: expected increasing time spans`)
    if (c.posture !== 'stand' && c.posture !== 'sit') errors.push(`${p}.posture: "stand" or "sit"`)
    for (const k of ['build', 'height'] as const) if (c[k] !== undefined && !num(c[k])) errors.push(`${p}.${k}: a number`)
    if (c.entityId !== undefined && !str(c.entityId)) errors.push(`${p}.entityId: a string`)
    if (c.seat !== undefined && !str(c.seat)) errors.push(`${p}.seat: a string`)
    return undefined
  })
  const lines = Array.isArray(raw.lines) ? raw.lines : null
  if (!lines) errors.push('lines: not a list')
  const ids = new Set<string>()
  lines?.forEach((l, i) => {
    const p = `lines[${i}]`
    if (!obj(l)) return errors.push(`${p}: not an object`)
    if (!str(l.id)) errors.push(`${p}.id: a non-empty string`)
    else if (ids.has(l.id)) errors.push(`${p}.id: "${l.id}" twice`)
    else ids.add(l.id)
    if (!str(l.who) || (cast && !names.has(l.who))) errors.push(`${p}.who: unknown person "${String(l.who)}" (cast: ${[...names].join(', ')})`)
    if (l.to !== undefined && (!str(l.to) || !names.has(l.to))) errors.push(`${p}.to: unknown person "${String(l.to)}"`)
    if (l.still !== undefined && typeof l.still !== 'boolean') errors.push(`${p}.still: a boolean`)
    if (l.audio !== undefined && typeof l.audio !== 'string') errors.push(`${p}.audio: a string`)
    if (typeof l.text !== 'string') errors.push(`${p}.text: a string`)
    if (!num(l.start) || !num(l.end) || l.end < l.start) errors.push(`${p}.start / end: numbers, end not before start`)
    if (l.emotion !== undefined) {
      if (!Array.isArray(l.emotion)) errors.push(`${p}.emotion: a list of { t, emotion }`)
      else
        l.emotion.forEach((e, k) => {
          if (!obj(e) || !num(e.t) || !(EMOTION_IDS as readonly unknown[]).includes(e.emotion)) errors.push(`${p}.emotion[${k}]: { t, emotion } with emotion one of ${EMOTION_IDS.join(', ')} (got ${JSON.stringify(obj(e) ? e.emotion : e)})`)
        })
    }
    return undefined
  })
  if (raw.set !== undefined) {
    if (!Array.isArray(raw.set)) errors.push('set: not a list')
    else
      raw.set.forEach((p, i) => {
        const at = `set[${i}]`
        if (!obj(p)) return errors.push(`${at}: not an object`)
        if (!str(p.assetId)) errors.push(`${at}.assetId: an asset id`)
        if (!str(p.label)) errors.push(`${at}.label: a non-empty label`)
        if (!num(p.x) || !num(p.z)) errors.push(`${at}.x / z: numbers`)
        for (const k of ['y', 'rotationDeg', 'scale'] as const) if (p[k] !== undefined && !num(p[k])) errors.push(`${at}.${k}: a number`)
        return undefined
      })
  }
  const shots = Array.isArray(raw.shots) ? raw.shots : null
  if (!shots?.length) errors.push('shots: at least one output shot is required')
  distinct(shots?.map((s) => s?.id) ?? [], 'shots')
  shots?.forEach((s, i) => {
    const p = `shots[${i}]`
    if (!obj(s)) return errors.push(`${p}: not an object`)
    if (s.cameraFromShotId !== undefined && !str(s.cameraFromShotId)) errors.push(`${p}.cameraFromShotId: a shot id`)
    if (!str(s.id)) errors.push(`${p}.id: a non-empty string`)
    if (!num(s.start) || !num(s.duration) || s.duration <= 0) errors.push(`${p}.start / duration: numbers, duration over 0`)
    return undefined
  })
  return errors.length ? { script: null, errors } : { script: raw as unknown as DramaScript, errors }
}

/** Drop a loaded scene's malformed dramas (a `dramas` that isn't a list is removed; absent stays absent); never throws. */
export function sanitizeDramas(scene: { dramas?: unknown }): void {
  if (scene.dramas === undefined) return
  if (!Array.isArray(scene.dramas)) {
    delete scene.dramas
    return
  }
  // Fork (sound): a voice path that isn't inside the project is dropped, never its drama.
  for (const d of scene.dramas) {
    if (!obj(d) || !Array.isArray(d.lines)) continue
    for (const line of d.lines) {
      if (!obj(line) || line.audio === undefined) continue
      const path = typeof line.audio === 'string' ? normalizeProjectRelativePath(line.audio) : null
      if (path === null) delete line.audio
      else line.audio = path
    }
  }
  scene.dramas = scene.dramas.filter((d) => obj(d) && str(d.id) && obj(d.shotIds) && validateScript(d).script !== null)
}
