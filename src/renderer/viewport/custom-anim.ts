// Fork addition (2026): deterministic glTF embedded AnimationClip playback for custom.* entities; see MODIFICATIONS.md.
/**
 * Plays embedded glTF `AnimationClip`s on `custom.*` entities (birds, animals,
 * articulated props, animated VFX) as a pure function of `state(t)` — never
 * wall-clock `dt` — so scrubbing, reverse seeks, and double exports produce
 * byte-identical poses.
 *
 * Driven either by `ActorMark.clip` (linear runs, living loops, crossfades) or
 * by entity-level `params.anim` / `animLoop` / `animRate` / `animOffset`.
 * Rest transforms are snapshotted at load and restored before every sample so
 * switching clips or clearing an animation never leaks stale bone transforms.
 */

import * as THREE from 'three'
import { useSyncExternalStore } from 'react'
import type { ClipState, Entity } from '@engine/types'

export interface CustomAnimInfo {
  name: string
  duration: number
}

interface NodeRest {
  node: THREE.Object3D
  pos: THREE.Vector3
  quat: THREE.Quaternion
  scale: THREE.Vector3
  morphs?: number[]
}

const REGISTRY = new Map<string, CustomAnimInfo[]>()
const LISTENERS = new Set<() => void>()
let version = 0

function notify(): void {
  version++
  for (const fn of LISTENERS) fn()
}

export function registerCustomAnims(entityId: string, clips: CustomAnimInfo[]): void {
  if (clips.length === 0) {
    if (REGISTRY.delete(entityId)) notify()
    return
  }
  REGISTRY.set(entityId, clips)
  notify()
}

export function unregisterCustomAnims(entityId: string): void {
  if (REGISTRY.delete(entityId)) notify()
}

export function clearCustomAnims(): void {
  if (REGISTRY.size === 0) return
  REGISTRY.clear()
  notify()
}

export function customAnimList(entityId: string): CustomAnimInfo[] {
  return REGISTRY.get(entityId) ?? []
}

export function useCustomAnimsVersion(): number {
  return useSyncExternalStore(
    (cb) => {
      LISTENERS.add(cb)
      return () => LISTENERS.delete(cb)
    },
    () => version
  )
}

function sampleClipTime(duration: number, rawT: number, loop: boolean): number {
  if (!(duration > 0) || !Number.isFinite(rawT)) return 0
  if (loop) {
    if (rawT >= 0 && rawT <= duration) return rawT
    const m = rawT % duration
    return m < 0 ? m + duration : m
  }
  return Math.min(duration, Math.max(0, rawT))
}

export class CustomAnimPlayer {
  private readonly root: THREE.Object3D
  private readonly mixer: THREE.AnimationMixer
  private readonly clips = new Map<string, THREE.AnimationClip>()
  private readonly actions = new Map<string, THREE.AnimationAction>()
  private readonly rest: NodeRest[] = []
  private readonly infos: CustomAnimInfo[] = []

  constructor(root: THREE.Object3D, animations: THREE.AnimationClip[]) {
    this.root = root
    this.mixer = new THREE.AnimationMixer(root)

    root.traverse((node) => {
      const mesh = node as THREE.Mesh
      const morphs = Array.isArray(mesh.morphTargetInfluences)
        ? [...mesh.morphTargetInfluences]
        : undefined
      this.rest.push({
        node,
        pos: node.position.clone(),
        quat: node.quaternion.clone(),
        scale: node.scale.clone(),
        morphs
      })
    })

    const used = new Set<string>()
    animations.forEach((clip, idx) => {
      let name = (clip.name || '').trim() || `Clip ${idx + 1}`
      if (used.has(name)) {
        let n = 2
        while (used.has(`${name}_${n}`)) n++
        name = `${name}_${n}`
      }
      used.add(name)
      const namedClip = clip.name === name ? clip : Object.assign(clip.clone(), { name })
      this.clips.set(name, namedClip)
      const action = this.mixer.clipAction(namedClip)
      action.clampWhenFinished = true
      action.loop = THREE.LoopRepeat
      this.actions.set(name, action)
      this.infos.push({
        name,
        duration: Math.round(Math.max(0, namedClip.duration) * 1000) / 1000
      })
    })
  }

  list(): CustomAnimInfo[] {
    return this.infos
  }

  private restoreRest(): void {
    for (const r of this.rest) {
      r.node.position.copy(r.pos)
      r.node.quaternion.copy(r.quat)
      r.node.scale.copy(r.scale)
      if (r.morphs) {
        const mesh = r.node as THREE.Mesh
        if (mesh.morphTargetInfluences) {
          for (let i = 0; i < r.morphs.length; i++) {
            mesh.morphTargetInfluences[i] = r.morphs[i]!
          }
        }
      }
    }
  }

  private activate(name: string, time: number, weight: number, loop: boolean): void {
    const clip = this.clips.get(name)
    const action = this.actions.get(name)
    if (!clip || !action) return
    action.reset()
    action.enabled = true
    action.paused = false
    action.loop = THREE.LoopOnce
    action.clampWhenFinished = true
    action.setEffectiveTimeScale(1)
    action.setEffectiveWeight(weight)
    action.play()
    action.time = sampleClipTime(clip.duration, time, loop)
  }

  /**
   * Deterministically pose the custom GLB at shot time `t` from either its
   * evaluated `ClipState` (timeline `ActorMark.clip`) or entity-level
   * `params.anim` / `animLoop` / `animRate` / `animOffset`.
   */
  apply(t: number, entity: Entity, clipState?: ClipState): void {
    this.mixer.stopAllAction()
    this.restoreRest()

    if (clipState && this.clips.has(clipState.id)) {
      const w = Math.min(1, Math.max(0, clipState.w ?? 1))
      const primaryLoop = entity.params?.animLoop !== 0
      if (w < 1 && clipState.from && this.clips.has(clipState.from.id)) {
        this.activate(clipState.from.id, clipState.from.t, 1 - w, primaryLoop)
      }
      this.activate(clipState.id, clipState.t, w, primaryLoop)
      this.mixer.update(0)
      this.root.updateMatrixWorld(true)
      return
    }

    const animName = typeof entity.params?.anim === 'string' ? entity.params.anim : ''
    if (animName && this.clips.has(animName)) {
      const rate =
        typeof entity.params?.animRate === 'number' && Number.isFinite(entity.params.animRate)
          ? entity.params.animRate
          : 1
      const offset =
        typeof entity.params?.animOffset === 'number' && Number.isFinite(entity.params.animOffset)
          ? entity.params.animOffset
          : 0
      const loop = entity.params?.animLoop !== 0
      this.activate(animName, (t - offset) * rate, 1, loop)
      this.mixer.update(0)
      this.root.updateMatrixWorld(true)
      return
    }

    this.root.updateMatrixWorld(true)
  }

  dispose(): void {
    this.mixer.stopAllAction()
    this.mixer.uncacheRoot(this.root)
  }
}
