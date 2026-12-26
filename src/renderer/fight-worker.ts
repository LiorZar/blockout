/**
 * The fight solver's worker (fork addition, fight-speed; see
 * MODIFICATIONS.md). renderer/fight-offthread.ts relays every bot and clip
 * the renderer registers, in order, and asks for solves: each is the
 * engine's solveFight, here instead of on the main thread. Fork
 * (main-thread): and for a fight's coverage, the engine's clearCoverage and
 * its marks' views.
 */

import { clearCoverage } from '@engine/fight/coverage-clear'
import { withViews } from '@engine/fight/coverage-memo'
import { solveFight } from '@engine/fight/solve'
import { clearProjectMocapClips, registerMocapClip } from '@engine/mocap/clip'
import { clearProjectMocapBodies, registerMocapBody } from '@engine/mocap/registry'
import { clearProjectCustomWeapons, registerCustomWeapon } from '@engine/weapons'
import type { FightWorkerReply, FightWorkerRequest } from './fight-offthread'

const ctx = self as unknown as { onmessage: ((e: MessageEvent<FightWorkerRequest>) => void) | null; postMessage(m: FightWorkerReply): void }

/** A registration that failed here: the registries no longer match the main thread's, so no solve is answered (the main thread solves it). */
let broken = ''

const message = (err: unknown): string => (err instanceof Error ? err.message : String(err))

ctx.onmessage = (e) => {
  const m = e.data
  if (m.kind !== 'solve' && m.kind !== 'cover') {
    if (broken) return
    try {
      if (m.kind === 'body') registerMocapBody(m.assetId, m.src, m.meta, m.scope)
      else if (m.kind === 'weapon') registerCustomWeapon(m.spec, m.meta, m.scope)
      else if (m.kind === 'clearProject') {
        clearProjectMocapBodies()
        clearProjectCustomWeapons()
        clearProjectMocapClips()
      } else registerMocapClip(m.id, m.src, m.scope)
    } catch (err) {
      const label = m.kind === 'body' ? m.assetId : m.kind === 'weapon' ? m.spec.assetId : m.kind === 'clearProject' ? 'project' : m.id
      broken = `registering ${m.kind} ${label}: ${message(err)}`
    }
    return
  }
  if (broken) {
    ctx.postMessage({ id: m.id, error: broken })
    return
  }
  try {
    ctx.postMessage(m.kind === 'solve' ? { id: m.id, sol: solveFight(...m.args) } : { id: m.id, cover: withViews(m.args, clearCoverage(...m.args)) })
  } catch (err) {
    ctx.postMessage({ id: m.id, error: message(err) })
  }
}
