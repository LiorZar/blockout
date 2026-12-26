// Modified in this fork (2026): held weapons are named with their holder's hand; the proxy map, action and camera sections (prompt-scene.ts) and the previs directive; see MODIFICATIONS.md.
/**
 * Prompt generation, v5: a SHORT, paste-ready prompt. The reference video
 * carries all the choreography — the prompt's job is only to say "use this
 * strictly as a motion reference" (character blocking + camera move/tracking),
 * name the subjects and setting in one breath, and get out of the user's way
 * so they can add their own style and world on top. No mark-by-mark
 * choreography, no timing tables — that detail lives in the video itself
 * (and in metadata.json for tools that want it).
 */

import { assetSpec } from './assets'
import { buildCubeMap, formatCubeMapPrompt, type CubeStandInEntry } from './cube-standins'
import type { GeneratorProfile } from './profiles'
import { composePrompt, describeShot } from './prompt-scene'
import type { LightingPresetId, Scene, Shot } from './types'
import { heldWeaponWords } from './weapons'

const LIGHTING_WORDS: Record<LightingPresetId, string> = {
  day: 'soft daylight',
  goldenHour: 'warm golden-hour light',
  night: 'night, cool moonlit ambience',
  interiorWarm: 'warm interior lighting',
  interiorCool: 'cool interior lighting',
  club: 'dark nightclub with colored moving lights',
  middaySky: 'bright midday sky, clear blue atmosphere',
  goldenHourSky: 'golden-hour sky, low warm sun',
  blueHourSky: 'blue-hour twilight sky, deep dusk tones'
}

export interface GeneratePromptOptions {
  cubeStandIns?: boolean
  cubeMap?: CubeStandInEntry[]
}

export function generatePrompt(
  scene: Scene,
  shot: Shot,
  profile: GeneratorProfile,
  opts?: GeneratePromptOptions
): string {
  const lines: string[] = []
  const cubeMode = opts?.cubeStandIns ?? Boolean(scene.cubeStandIns)
  // Fork: what each grey shape is, the action and the camera (prompt-scene.ts).
  const words = describeShot(scene, shot)
  if (profile.kind === 'image') {
    words.action = []
    words.camera = []
  }
  if (cubeMode) {
    // Cube stand-ins replace proxy shape sentences with the explicit colour-to-character Reference Key.
    words.proxies = []
  }
  const marks = [...shot.camera.marks].sort((a, b) => a.time - b.time)
  const lens = Math.round(marks[0]?.focalLength ?? 35)

  // One short look line.
  lines.push(
    `Cinematic shot, ${lens}mm lens, ${shot.aspect}, ${LIGHTING_WORDS[scene.environment.lighting]}.`
  )

  if (cubeMode) {
    const map = opts?.cubeMap ?? buildCubeMap(scene)
    const refKey = formatCubeMapPrompt(map)
    if (refKey) lines.push(refKey)
  }

  // Subjects in one breath — names/labels only, no movement narration (the
  // reference video shows the movement).
  const take = scene.blocking.find((b) => b.id === shot.blockingTakeId) ?? scene.blocking[0]
  const notable = scene.entities.filter((e) => {
    const cat = assetSpec(e.assetId).category
    const moves = take?.tracks.some((tr) => tr.entityId === e.id && tr.marks.length > 0)
    return (
      moves || e.label || e.heldBy || cat === 'people' || cat === 'vehicles' || cat === 'animals'
    )
  })
  if (!cubeMode && notable.length > 0 && words.proxies.length === 0) {
    const names = notable.map((e) => {
      const noun = assetSpec(e.assetId).promptNoun
      // Fork: "a sword (the green shape) in A's right hand".
      const held = heldWeaponWords(e, scene.entities)
      if (held) return held
      return e.label?.text ? `${noun} ("${e.label.text}")` : noun
    })
    lines.push(`Subjects: ${[...new Set(names)].join(', ')}.`)
  }

  const envEntities = scene.entities.filter((e) => assetSpec(e.assetId).category === 'environment')
  if (envEntities.length > 0) {
    const envWords = [...new Set(envEntities.map((e) => assetSpec(e.assetId).promptNoun))]
    lines.push(`Setting: ${envWords.join(', ')}.`)
  }

  // The core instruction. Video-reference generators get the simple
  // motion-reference directive; image-only profiles keep their own clause.
  if (profile.promptStyle === 'previs') {
    lines.push(profile.adherenceClause)
  } else if (profile.refModes.includes('referenceVideo')) {
    lines.push(
      'Use the attached video strictly as a motion reference: match the character blocking and movement, and the camera blocking, movement, and tracking, exactly as shown. ' +
        // Fork: labelled shapes are tinted, so "grey" is wrong once the proxy map names them.
        (cubeMode
          ? 'Replace every coloured cube stand-in completely with the character mapped above while keeping every position, size, facing direction, and camera move identical.'
          : words.proxies.length > 0
            ? 'The shapes are placeholders for the subjects named above — replace them with the real subjects and world while keeping every move the same.'
            : 'The grey figures are placeholders — replace them with the real subjects and world while keeping every move the same.')
    )
  } else {
    lines.push(profile.adherenceClause)
  }

  return composePrompt(lines, words, profile.maxPromptChars)
}
