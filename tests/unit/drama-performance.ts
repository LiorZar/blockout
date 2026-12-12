// Fork addition (2026): replay solved synthetic dramas as editable takes.
import { ShotEvaluator } from '@engine/evaluate'
import { solveDrama } from '@engine/drama/solve'
import { createEntity } from '@engine/schema'
import type { DramaDoc } from '@engine/types'
import { DOC, kitchen } from './drama-kitchen'

export function performanceOf(beats: string, extra: Partial<DramaDoc> = {}, { scene, entities } = kitchen()) {
  const doc = { ...DOC, lines: [], shots: [{ id: 's', start: 0, duration: 12 }], ...extra, beats }
  const sol = solveDrama(doc, scene, 24)
  for (const c of sol.spawn) {
    const e = createEntity(c.assetId, c.who, { x: c.start.x, y: 0, z: c.start.z })
    scene.entities.push({ ...e, id: sol.entityIds[c.who]!, params: { height: c.height ?? 1, build: c.build ?? 1 } })
  }
  const shotAt = (i: number) => {
    const ds = doc.shots[i]!
    const take = sol.shotTakes.get(ds.id)!
    if (!scene.blocking.includes(take)) scene.blocking.push(take)
    return new ShotEvaluator(scene, { ...scene.shots[0]!, id: ds.id, duration: ds.duration, blockingTakeId: take.id })
  }
  return { ...sol, doc, scene, entities, ev: shotAt(0), shotAt }
}
