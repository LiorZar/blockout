// Fork addition (2026): copies a sound file into the project's sounds/ folder; see MODIFICATIONS.md.
import { randomUUID } from 'node:crypto'
import { copyFile, mkdir, readdir, readFile, stat } from 'node:fs/promises'
import { basename, extname, join, relative, resolve, sep } from 'node:path'
import { sanitizeName } from '../engine/strings'
import { SOUND_EXTENSIONS } from '../shared/sound-files'

export { SOUND_EXTENSIONS }

// Fork (sound): a copy already in sounds/ (same name and bytes) is reused, a file already there is kept as it is.
export async function importSoundFile(
  folder: string,
  sourcePath: string
): Promise<{ relativePath: string; name: string }> {
  const ext = extname(sourcePath).slice(1).toLowerCase()
  if (!SOUND_EXTENSIONS.includes(ext)) throw new Error(`not a sound file: ${basename(sourcePath)}`)
  const soundsDir = join(folder, 'sounds')
  const name = sanitizeName(basename(sourcePath, extname(sourcePath)))
  const rel = relative(resolve(soundsDir), resolve(sourcePath))
  if (rel !== '' && !rel.startsWith('..') && !rel.includes(sep) && !/^[A-Za-z]:/.test(rel)) {
    return { relativePath: `sounds/${rel}`, name }
  }
  await mkdir(soundsDir, { recursive: true })
  const sourceName = sanitizeName(basename(sourcePath))
  const size = (await stat(sourcePath)).size
  let bytes: Buffer | undefined
  for (const file of await readdir(soundsDir)) {
    if (file !== sourceName && !file.endsWith(`-${sourceName}`)) continue
    const existing = join(soundsDir, file)
    if ((await stat(existing)).size !== size) continue
    bytes ??= await readFile(sourcePath)
    if (bytes.equals(await readFile(existing))) return { relativePath: `sounds/${file}`, name }
  }
  const unique = sanitizeName(`${randomUUID().slice(0, 8)}-${sourceName}`)
  await copyFile(sourcePath, join(soundsDir, unique))
  return { relativePath: `sounds/${unique}`, name }
}
