// Fork addition (2026): main-process path confinement and navigation guards; see MODIFICATIONS.md.

import { resolve, sep } from 'path'

function normalizeForCompare(path: string, platform: NodeJS.Platform = process.platform): string {
  const resolved = resolve(path)
  return platform === 'win32' ? resolved.toLowerCase() : resolved
}

export function isSamePath(a: string, b: string, platform: NodeJS.Platform = process.platform): boolean {
  return normalizeForCompare(a, platform) === normalizeForCompare(b, platform)
}

export function isPathInsideOrEqual(
  candidate: string,
  base: string,
  platform: NodeJS.Platform = process.platform
): boolean {
  const c = normalizeForCompare(candidate, platform)
  const b = normalizeForCompare(base, platform)
  return c === b || c.startsWith(b.endsWith(sep) ? b : b + sep)
}

export function isNavigationAllowed(url: string, devOrigin: string | null): boolean {
  if (!devOrigin) return false
  try {
    return new URL(url).origin === devOrigin
  } catch {
    return false
  }
}

export function isAllowedExternalUrl(url: string, allowlist: Set<string>): boolean {
  try {
    const parsed = new URL(url)
    const host = parsed.hostname.replace(/^www\./, '')
    return parsed.protocol === 'https:' && allowlist.has(host)
  } catch {
    return false
  }
}

export function requireStringArg(value: unknown, name: string): string {
  if (typeof value !== 'string' || value.length === 0) {
    throw new Error(`Invalid ${name}: expected non-empty string`)
  }
  return value
}
