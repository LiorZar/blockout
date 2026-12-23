// Fork addition (2026): Mixamo clip files parsed and sampled off the main thread; see MODIFICATIONS.md.
/**
 * The library's clips are over a hundred FBX files; parsed where the editor
 * runs, they made its first quarter of a minute stutter. `library.ts` sends a
 * file and gets back its plain sampled data (`readClipTake`), or an error (it
 * then parses that file itself).
 */
import type * as THREE from 'three'
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js'
import type { MocapClipSource } from '@engine/mocap/clip'
import { readClipTake } from './clips'

export interface ClipJob {
  id: number
  file: ArrayBuffer
  opts: { unit: number; fps: number; source: string; loop?: boolean; inPlace?: boolean }
}

export type ClipReply = { id: number; src: MocapClipSource } | { id: number; error: string }

self.onmessage = (e: MessageEvent<ClipJob>): void => {
  const { id, file, opts } = e.data
  try {
    const root: THREE.Group = new FBXLoader().parse(file, '')
    const take = root.animations[0]
    if (!take) throw new Error('no take in the file')
    self.postMessage({ id, src: readClipTake(root, take, opts) } satisfies ClipReply)
  } catch (err) {
    self.postMessage({ id, error: err instanceof Error ? err.message : String(err) } satisfies ClipReply)
  }
}
