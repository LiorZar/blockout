#!/usr/bin/env node
'use strict'
/**
 * Bundle every custom character (`person.mocap.<key>`) and custom held prop
 * (`prop.custom.<key>`) referenced by a `.blockout` project into its `cast/`
 * folder and record them in `project.json` (`doc.cast`).
 *
 * Usage:
 *   node scripts/pack-project-cast.cjs \
 *     --project /path/to/Project.blockout \
 *     --cast-dir /path/to/cast-glbs-or-cast-mannequins \
 *     [--manifest scripts/cast-manifest.json] \
 *     [--dry-run]
 */

const fs = require('node:fs')
const path = require('node:path')

function parseArgs(argv) {
  const out = {}
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i]
    if (!k.startsWith('--')) continue
    const key = k.slice(2)
    const val = argv[i + 1]
    if (!val || val.startsWith('--')) out[key] = 'true'
    else {
      out[key] = val
      i++
    }
  }
  return out
}

function indexFilesByBasename(rootDir) {
  const byName = new Map()
  if (!rootDir || !fs.existsSync(rootDir)) return byName
  const stack = [rootDir]
  while (stack.length > 0) {
    const dir = stack.pop()
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, ent.name)
      if (ent.isDirectory()) {
        // Skip hidden/temp verification folders when scanning cast-mannequins trees.
        if (ent.name === 'blockout-verify' || ent.name === 'blockout-check' || ent.name.startsWith('.')) continue
        stack.push(full)
      } else if (ent.isFile() && /\.(glb|gltf|fbx)$/i.test(ent.name)) {
        if (!byName.has(ent.name)) byName.set(ent.name, full)
      }
    }
  }
  return byName
}

function resolveSourceFile(castDir, entryFile, fileIndex) {
  const direct = path.join(castDir, entryFile)
  if (fs.existsSync(direct) && fs.statSync(direct).isFile()) return direct
  const base = path.basename(entryFile)
  const flat = path.join(castDir, base)
  if (fs.existsSync(flat) && fs.statSync(flat).isFile()) return flat
  return fileIndex.get(base) || null
}

function stable(value) {
  if (Array.isArray(value)) return value.map(stable)
  if (typeof value === 'object' && value !== null) {
    const out = {}
    for (const key of Object.keys(value).sort()) {
      const v = value[key]
      if (v !== undefined) out[key] = stable(v)
    }
    return out
  }
  return value
}

function main() {
  const args = parseArgs(process.argv.slice(2))
  const projectDir = path.resolve(args.project || '')
  const castDir = path.resolve(args['cast-dir'] || '')
  const manifestPath = path.resolve(args.manifest || path.join(__dirname, 'cast-manifest.json'))
  const dryRun = args['dry-run'] === 'true'

  const projectJsonPath = path.join(projectDir, 'project.json')
  if (!projectDir || !fs.existsSync(projectJsonPath)) {
    throw new Error(`Missing --project folder with project.json: ${projectDir}`)
  }
  if (!castDir || !fs.existsSync(castDir)) {
    throw new Error(`Missing --cast-dir folder: ${castDir}`)
  }
  if (!fs.existsSync(manifestPath)) {
    throw new Error(`Missing --manifest file: ${manifestPath}`)
  }

  const doc = JSON.parse(fs.readFileSync(projectJsonPath, 'utf8'))
  const spec = JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
  const fileIndex = indexFilesByBasename(castDir)

  const refChars = new Set()
  const refProps = new Set()
  const refClips = new Set()
  for (const scene of doc.scenes || []) {
    const mocapEnts = new Set()
    for (const e of scene.entities || []) {
      if (typeof e.assetId !== 'string') continue
      if (e.assetId.startsWith('person.mocap.')) refChars.add(e.assetId)
      else if (e.assetId.startsWith('prop.custom.')) refProps.add(e.assetId)
      if (e.assetId === 'person.mocapMale' || e.assetId === 'person.mocapFemale' || e.assetId.startsWith('person.mocap.')) {
        mocapEnts.add(e.id)
      }
    }
    for (const take of scene.blocking || []) {
      for (const track of take.tracks || []) {
        if (!mocapEnts.has(track.entityId)) continue
        for (const m of track.marks || []) {
          if (m.clip && typeof m.clip.id === 'string' && m.clip.id.trim()) refClips.add(m.clip.id.trim())
        }
      }
    }
  }

  const charSpecByAsset = new Map()
  for (const c of spec.characters || []) {
    const assetId = c.assetId && c.assetId.startsWith('person.mocap.') ? c.assetId : `person.mocap.${c.key}`
    charSpecByAsset.set(assetId, c)
  }
  const propSpecByAsset = new Map()
  for (const p of spec.props || []) {
    const assetId = p.assetId && p.assetId.startsWith('prop.custom.') ? p.assetId : `prop.custom.${p.key}`
    propSpecByAsset.set(assetId, p)
  }
  const clipSpecByKey = new Map()
  for (const cl of spec.clips || []) {
    if (cl && typeof cl.key === 'string' && cl.key.trim()) clipSpecByKey.set(cl.key.trim(), cl)
  }

  const castOutDir = path.join(projectDir, 'cast')
  const packedChars = []
  const packedProps = []
  const packedClips = []
  const unresolved = []

  for (const assetId of [...refChars].sort()) {
    const c = charSpecByAsset.get(assetId)
    if (!c) {
      unresolved.push(assetId)
      continue
    }
    const src = resolveSourceFile(castDir, c.file, fileIndex)
    if (!src) {
      unresolved.push(`${assetId} (file ${c.file} not found in ${castDir})`)
      continue
    }
    const base = path.basename(src)
    const rel = `cast/${base}`
    if (!dryRun) {
      fs.mkdirSync(castOutDir, { recursive: true })
      const dst = path.join(castOutDir, base)
      if (path.resolve(src) !== path.resolve(dst)) fs.copyFileSync(src, dst)
    }
    packedChars.push({ ...c, file: rel })
  }

  for (const assetId of [...refProps].sort()) {
    const p = propSpecByAsset.get(assetId)
    if (!p) {
      unresolved.push(assetId)
      continue
    }
    const src = resolveSourceFile(castDir, p.file, fileIndex)
    if (!src) {
      unresolved.push(`${assetId} (file ${p.file} not found in ${castDir})`)
      continue
    }
    const base = path.basename(src)
    const rel = `cast/${base}`
    if (!dryRun) {
      fs.mkdirSync(castOutDir, { recursive: true })
      const dst = path.join(castOutDir, base)
      if (path.resolve(src) !== path.resolve(dst)) fs.copyFileSync(src, dst)
    }
    packedProps.push({ ...p, file: rel })
  }

  // Pack any referenced clips listed in the manifest (never touches stock Mixamo library clips).
  for (const clipKey of [...refClips].sort()) {
    const cl = clipSpecByKey.get(clipKey)
    if (!cl) continue
    const src = resolveSourceFile(castDir, cl.file, fileIndex)
    if (!src) {
      unresolved.push(`clip:${clipKey} (file ${cl.file} not found in ${castDir})`)
      continue
    }
    const base = path.basename(src)
    const rel = `cast/${base}`
    if (!dryRun) {
      fs.mkdirSync(castOutDir, { recursive: true })
      const dst = path.join(castOutDir, base)
      if (path.resolve(src) !== path.resolve(dst)) fs.copyFileSync(src, dst)
    }
    packedClips.push({ ...cl, file: rel })
  }

  if (unresolved.length > 0) {
    throw new Error(`Unresolved custom cast assets: ${unresolved.join(', ')}`)
  }

  if (packedChars.length > 0 || packedProps.length > 0 || packedClips.length > 0) {
    doc.cast = {
      ...(packedChars.length > 0 ? { characters: packedChars } : {}),
      ...(packedProps.length > 0 ? { props: packedProps } : {}),
      ...(packedClips.length > 0 ? { clips: packedClips } : {})
    }
  } else {
    delete doc.cast
  }

  if (!dryRun) {
    const tmp = `${projectJsonPath}.tmp-${process.pid}`
    fs.writeFileSync(tmp, JSON.stringify(stable(doc), null, 2) + '\n', 'utf8')
    fs.renameSync(tmp, projectJsonPath)
  }

  console.log(
    `[pack-cast] ${dryRun ? '(dry-run) ' : ''}bundled ${packedChars.length} characters, ${packedProps.length} props, ${packedClips.length} clips into ${projectDir}`
  )
  for (const c of packedChars) console.log(`  char: person.mocap.${c.key} -> ${c.file}`)
  for (const p of packedProps) console.log(`  prop: prop.custom.${p.key} -> ${p.file}`)
  for (const cl of packedClips) console.log(`  clip: ${cl.key} -> ${cl.file}`)
}

main()
