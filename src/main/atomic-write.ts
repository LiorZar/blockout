// Fork addition (2026): atomic file writes (sibling temp file, fsync, rename); see MODIFICATIONS.md.

import { open, rename, rm } from 'fs/promises'
import { basename, dirname, join } from 'path'
import { randomUUID } from 'crypto'

/** Write to a sibling temp file, flush to disk, close, and rename into place. */
export async function atomicWrite(
  targetPath: string,
  data: string | Uint8Array,
  options?: { mode?: number }
): Promise<void> {
  const tmp = join(dirname(targetPath), `.${basename(targetPath)}.tmp.${process.pid}.${randomUUID().slice(0, 8)}`)
  let handle: Awaited<ReturnType<typeof open>> | null = null
  try {
    handle = await open(tmp, 'w', options?.mode)
    if (typeof data === 'string') {
      await handle.writeFile(data, 'utf-8')
    } else {
      await handle.writeFile(data)
    }
    await handle.sync()
    await handle.close()
    handle = null
    await rename(tmp, targetPath)
  } catch (err) {
    if (handle) {
      try {
        await handle.close()
      } catch {
        // Ignore close errors while unwinding a failed write.
      }
    }
    try {
      await rm(tmp, { force: true })
    } catch {
      // Ignore cleanup errors while rethrowing the write failure.
    }
    throw err
  }
}
