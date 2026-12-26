// Fork addition (2026): import filename sanitization, extension allowlists, and collision-free naming; see MODIFICATIONS.md.

import { randomUUID } from 'crypto'
import { basename, extname } from 'path'
import { sanitizeName } from '../engine/strings'

export const SCAN_EXTENSIONS = new Set(['.ply', '.splat', '.spz', '.ksplat'])
export const REFERENCE_VIDEO_EXTENSIONS = new Set(['.mp4', '.mov', '.webm', '.m4v', '.avi', '.mkv'])
export const CAST_EXTENSIONS = new Set(['.glb', '.gltf', '.fbx'])

export function assertAllowedExtension(sourcePath: string, allowed: Set<string>, kind: string): void {
  const ext = extname(sourcePath).toLowerCase()
  if (!allowed.has(ext)) {
    const list = [...allowed].join(', ')
    throw new Error(`Unsupported ${kind} format "${ext || '(none)'}" (supported: ${list}).`)
  }
}

export function uniqueImportFilename(sourcePath: string): string {
  const sourceName = sanitizeName(basename(sourcePath))
  return sanitizeName(`${randomUUID().slice(0, 8)}-${sourceName}`)
}

export function uniqueImportDisplayName(sourcePath: string): string {
  return sanitizeName(basename(sourcePath, extname(sourcePath)))
}
