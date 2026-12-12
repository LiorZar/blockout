// Fork addition (2026): reconcile a working copy before the single undoable write.
import { dramaEntityId, roleKey } from '@engine/drama/solve'
import { createEntity, createShot } from '@engine/schema'
import { nextLabelColor } from '@engine/palette'
import type { DramaDoc, Entity, Scene } from '@engine/types'

export function prepareDrama(scene: Scene, doc: DramaDoc, old?: DramaDoc): Scene {
  const sc = structuredClone(scene)
  const used = sc.entities.flatMap((e) => e.label ? [e.label.color] : [])
  const own = (asset: string, id: string, name: string, x: number, z: number) => {
    if (sc.entities.some((e) => e.id === id)) throw new Error(`Entity ID conflict: ${id}`)
    const entity = createEntity(asset, name, { x, y: 0, z })
    entity.id = id
    entity.dramaOwner = doc.id
    entity.label = { text: name, color: nextLabelColor(used) }
    used.push(entity.label.color)
    sc.entities.push(entity)
    return entity
  }
  const sets = new Map<string, string>()
  const roles = new Map<string, string>()
  for (const c of doc.cast) {
    const key = roleKey(c)
    const existing = old?.cast.find((v) => roleKey(v) === key)
    const bound = existing && old && dramaEntityId(old, existing.who)
    const id = c.entityId ?? bound ?? dramaEntityId(doc, c.who)
    let e = sc.entities.find((v) => v.id === id)
    if (!e && (c.entityId || bound)) throw new Error(`Missing actor ${c.who} (${id})`)
    if (!e) e = own(c.assetId, id, c.who, c.start.x, c.start.z)
    if (e.dramaOwner === doc.id) {
      e.assetId = c.assetId
      e.name = c.who
      if (e.label) e.label.text = c.who
      e.transform.position = { x: c.start.x, y: 0, z: c.start.z }
      e.transform.rotationY = c.start.heading
      const params = { ...e.params }
      for (const k of ['build', 'height'] as const) {
        if (c[k] === undefined) delete params[k]
        else params[k] = c[k]
      }
      e.params = params
    } else if (e.dramaOwner || e.assetId !== c.assetId || (['build', 'height'] as const).some((k) => c[k] !== undefined && c[k] !== (e.params?.[k] ?? 1))) {
      throw new Error(`Borrowed actor conflict: ${c.who} (${id})`)
    }
    roles.set(key, id)
  }
  doc.bindings = Object.fromEntries(roles)
  const allowed = (e: Entity) => !e.dramaOwner || e.dramaOwner === doc.id
  for (const v of doc.set ?? []) {
    const key = v.label.toLowerCase()
    const bound = old?.setIds && Object.hasOwn(old.setIds, key) ? old.setIds[key] : undefined
    const matches = sc.entities.filter((e) => allowed(e) && (bound ? e.id === bound : (e.label?.text || e.name).toLowerCase() === key))
    if (matches.length > 1 || (bound && !matches.length)) throw new Error(`Ambiguous or missing set piece ${v.label}`)
    const e = matches[0] ?? own(v.assetId, doc.id + '-set-' + encodeURIComponent(key), v.label, v.x, v.z)
    const transform = { position: { x: v.x, y: v.y ?? 0, z: v.z }, scale: v.scale ?? 1, rotationY: (v.rotationDeg ?? 0) * Math.PI / 180 }
    if (e.dramaOwner === doc.id) {
      e.assetId = v.assetId
      e.transform = transform
    } else if (e.assetId !== v.assetId || e.transform.scale !== transform.scale || Math.abs(e.transform.rotationY - transform.rotationY) > 1e-5 ||
      (['x', 'y', 'z'] as const).some((k) => e.transform.position[k] !== transform.position[k])) throw new Error(`Borrowed set conflict: ${v.label}`)
    sets.set(key, e.id)
  }
  doc.setIds = Object.fromEntries(sets)
  const shotIds = new Map<string, string>()
  const takes = new Map<string, string>()
  for (const ds of doc.shots) {
    const id = old && Object.hasOwn(old.shotIds, ds.id) ? old.shotIds[ds.id] : undefined
    let shot = id && sc.shots.find((s) => s.id === id)
    const takeId = (old?.takeIds && Object.hasOwn(old.takeIds, ds.id) ? old.takeIds[ds.id] : undefined) ?? doc.id + '-' + ds.id
    if (id && (!shot || shot.blockingTakeId !== takeId || sc.dramas?.some((d) => d.id !== doc.id && Object.values(d.shotIds).includes(id))))
      throw new Error(`Missing or rebound drama shot ${ds.id} (${id})`)
    if (!shot) {
      let name = ds.id
      for (let n = 2; sc.shots.some((s) => s.name === name); n++) name = `${ds.id} (${n})`
      shot = createShot(sc, name)
      if (ds.cameraFromShotId) {
        const source = scene.shots.find((s) => s.id === ds.cameraFromShotId)
        if (!source) throw new Error(`Missing source camera ${ds.cameraFromShotId}`)
        shot.camera = structuredClone(source.camera)
        shot.aspect = source.aspect
      }
      sc.shots.push(shot)
    }
    let target = takeId
    if (sc.shots.some((s) => s.id !== shot.id && s.blockingTakeId === target) || sc.drafts?.some((s) => s.blockingTakeId === target))
      target += '-' + shot.id
    shot.duration = ds.duration
    shot.blockingTakeId = target
    shotIds.set(ds.id, shot.id)
    takes.set(ds.id, target)
  }
  const live = new Set(takes.values())
  for (const take of sc.blocking) {
    if (live.has(take.id)) continue
    const ids = new Set([...take.tracks.map((tr) => tr.entityId), ...(take.dramaEntities ?? [])])
    for (const id of ids) {
      const before = scene.entities.find((e) => e.id === id)
      if (before?.dramaOwner !== doc.id) continue
      const after = sc.entities.find((e) => e.id === id)
      if (JSON.stringify(before) !== JSON.stringify(after)) throw new Error(`Cannot change shared entity ${before.name} on another take`)
    }
  }
  doc.shotIds = Object.fromEntries(shotIds)
  doc.takeIds = Object.fromEntries(takes)
  return sc
}

export function dramaScene(scene: Scene, doc: DramaDoc): Scene {
  const visible = new Set([...Object.values(doc.bindings ?? {}), ...Object.values(doc.setIds ?? {})])
  return { ...scene, entities: scene.entities.filter((e) => !e.dramaOwner || visible.has(e.id)) }
}
