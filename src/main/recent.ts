// Fork addition (2026): the projects opened last, for the welcome screen; see MODIFICATIONS.md.
import { mkdir, readFile, stat } from 'fs/promises'
import { basename, dirname, join, resolve } from 'path'
import { atomicWrite } from './atomic-write'
import { isSamePath } from './security'

export interface RecentProject {
  folder: string
  name: string
  /** When it was opened last (ms). */
  openedAt: number
}

const KEEP = 12

/** The list in `file`, newest first; a missing or broken file is an empty list. */
export async function readRecent(file: string): Promise<RecentProject[]> {
  try {
    const raw: unknown = JSON.parse(await readFile(file, 'utf-8'))
    if (!Array.isArray(raw)) return []
    return raw.filter((r): r is RecentProject => !!r && typeof r.folder === 'string' && typeof r.name === 'string' && typeof r.openedAt === 'number').slice(0, KEEP)
  } catch {
    return []
  }
}

async function write(file: string, list: RecentProject[]): Promise<void> {
  await mkdir(dirname(file), { recursive: true })
  await atomicWrite(file, JSON.stringify(list, null, 2))
}

/** Put a project at the top of the list. */
export async function rememberRecent(file: string, folder: string, now = Date.now()): Promise<void> {
  const full = resolve(folder)
  const rest = (await readRecent(file)).filter((r) => !isSamePath(r.folder, full))
  await write(file, [{ folder: full, name: basename(full).replace(/\.blockout$/i, ''), openedAt: now }, ...rest].slice(0, KEEP))
}

export async function forgetRecent(file: string, folder: string): Promise<void> {
  await write(file, (await readRecent(file)).filter((r) => !isSamePath(r.folder, folder)))
}

/** The list without projects that are no longer there (they come back when, say, their drive does). */
export async function listRecent(file: string): Promise<RecentProject[]> {
  const list = await readRecent(file)
  const there = await Promise.all(list.map((r) => stat(join(r.folder, 'project.json')).then(() => true, () => false)))
  return list.filter((_, i) => there[i])
}
