// Fork addition (2026): validate dependencies and schedule beats against fixed recorded speech.
import { mocapClip } from '../mocap/clip'
import { SEAT_ASSETS } from '../mocap/library-clips'
import { personDims } from '../skeleton'
import type { DramaDoc, Scene } from '../types'
import type { DramaBeat } from './script'

export function preflight(doc: DramaDoc, scene: Scene, beats: DramaBeat[]) {
  const byName = (v?: string) => scene.entities.find((e) => (e.label?.text ?? e.name).toLowerCase() === v?.toLowerCase())
  for (const [i, c] of doc.cast.entries()) {
    if (c.entityId && !scene.entities.some((e) => e.id === c.entityId && e.assetId.startsWith('person.')))
      throw new Error(`cast[${i}].entityId: missing actor ${c.entityId}`)
    if (c.posture === 'sit') {
      const seat = c.seat ? byName(c.seat) : scene.entities.find((e) => SEAT_ASSETS.has(e.assetId))
      if (!seat || !SEAT_ASSETS.has(seat.assetId)) throw new Error(`cast[${i}].seat: missing chair ${c.seat ?? ''}`)
      if (personDims(c.assetId).mocap && !mocapClip('sitChair')) throw new Error(`cast[${i}]: missing sitChair`)
    }
  }
  for (const b of beats) {
    const c = doc.cast.find((v) => v.who === b.who)!
    const fail = (message: string) => { throw new Error(`beat ${b.line} (${b.who}): ${message}`) }
    if (b.verb === 'say' && !doc.lines.some((l) => l.id === b.object && l.who === b.who)) fail(`wrong speaker for ${b.object}`)
    if (b.object === 'door' && !scene.entities.some((e) => /door/i.test(e.assetId + (e.label?.text ?? e.name)))) fail('missing door')
    if (b.verb === 'sit' || b.verb === 'rise') {
      const chair = b.object ? byName(b.object) : scene.entities.find((e) => SEAT_ASSETS.has(e.assetId))
      if (!chair || !SEAT_ASSETS.has(chair.assetId)) fail(`missing seat ${b.object ?? ''}`)
      if (personDims(c.assetId).mocap) {
        for (const id of b.verb === 'sit' ? ['standToSit', 'sitChair'] : ['sitToStand', 'idle'])
          if (!mocapClip(id)) fail(`missing clip ${id}`)
      }
    }
    if (b.verb === 'point at' && (!mocapClip('point') || !personDims(c.assetId).mocap)) fail('point requires the point clip and a loaded bot')
  }
}
