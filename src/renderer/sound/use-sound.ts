// Fork addition (2026): creates the sound player and keeps it in step with the store; see MODIFICATIONS.md.
import { useEffect } from 'react'
import { shotSounds, type PlayedSound } from '@engine/sound'
import { useStore } from '../store'
import { SoundPlayer, setSoundPlayer, type AudioContextLike } from './player'

/** One player for the app: it follows the store's play state, playhead, shot and sounds. */
export function useSoundPlayer(): void {
  useEffect(() => {
    const player = new SoundPlayer({
      context: () => new AudioContext() as unknown as AudioContextLike,
      decoder: () => new OfflineAudioContext(1, 1, 44100) as unknown as Pick<AudioContextLike, 'decodeAudioData'>,
      read: (path) => {
        const folder = useStore.getState().projectFolder
        if (!folder) return Promise.reject(new Error('no project folder'))
        return window.blockout.readProjectFile(folder, path)
      }
    })
    setSoundPlayer(player)
    let clips: PlayedSound[] = []
    let key = ''
    const push = (): void => {
      const s = useStore.getState()
      player.sync({
        shotKey: `${s.sceneId}:${s.shotId}`,
        clips,
        playing: s.playing,
        time: s.time,
        duration: s.shot()?.duration ?? 0,
        muted: s.muted,
        folder: s.projectFolder ?? undefined
      })
    }
    const refresh = (): void => {
      const s = useStore.getState()
      const scene = s.scene()
      const shot = s.shot()
      clips = scene && shot ? shotSounds(scene, shot) : []
      key = `${s.sceneId}:${s.shotId}`
      player.prepare(
        clips.map((c) => c.path),
        s.projectFolder ?? undefined
      )
    }
    refresh()
    push()
    const unsubscribe = useStore.subscribe((s, prev) => {
      if (s.doc !== prev.doc || s.shotId !== prev.shotId || s.sceneId !== prev.sceneId || `${s.sceneId}:${s.shotId}` !== key) refresh()
      push()
    })
    return () => {
      unsubscribe()
      player.dispose()
      setSoundPlayer(undefined)
    }
  }, [])
}
