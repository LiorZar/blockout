// Fork addition (2026): structural sharing between two versions of a document; see MODIFICATIONS.md.
/**
 * `shareUnchanged(prev, next)` is `next` with every part that equals `prev`'s
 * replaced by `prev`'s own object. An edit clones the whole document
 * (`store.mutate`), so without it every entity, track and shot is a new object
 * after any edit, and everything keyed on identity (a bot's visual, an
 * evaluator, a memoised panel) is made again. PURE; `next` is changed in place
 * and must be the caller's own copy; `prev` is never written.
 */

const isPlain = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/** A list's elements by id; null when one has none. */
function byId(list: unknown[]): Map<unknown, unknown> | null {
  const out = new Map<unknown, unknown>()
  for (const v of list) {
    if (!isPlain(v) || typeof v.id !== 'string') return null
    out.set(v.id, v)
  }
  return out
}

function shareArray(prev: unknown[], next: unknown[]): unknown[] {
  let same = prev.length === next.length
  // Elements with ids keep theirs through an insert, a delete or a reorder.
  const known = same ? null : byId(prev)
  for (let i = 0; i < next.length; i++) {
    const v = next[i]
    let was = prev[i]
    if (known && isPlain(v)) {
      was = known.get(v.id)
      known.delete(v.id) // one old object is never used twice
    }
    next[i] = shareUnchanged(was, v)
    if (same && !Object.is(next[i], prev[i])) same = false
  }
  return same ? prev : next
}

export function shareUnchanged<T>(prev: unknown, next: T): T {
  if (Object.is(prev, next)) return next
  if (Array.isArray(next)) return (Array.isArray(prev) ? shareArray(prev, next) : next) as T
  if (!isPlain(next) || !isPlain(prev)) return next
  const keys = Object.keys(next)
  let same = keys.length === Object.keys(prev).length
  for (const key of keys) {
    const shared = shareUnchanged(prev[key], next[key])
    if (shared !== next[key]) (next as Record<string, unknown>)[key] = shared
    if (same && !(key in prev && Object.is(shared, prev[key]))) same = false
  }
  return same ? (prev as T) : next
}
