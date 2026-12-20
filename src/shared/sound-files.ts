// Fork addition (2026): the sound file types the picker, the drop and the import accept; see MODIFICATIONS.md.
export const SOUND_EXTENSIONS = ['mp3', 'wav', 'ogg', 'm4a', 'aac', 'flac']

export function isSoundFileName(name: string): boolean {
  const dot = name.lastIndexOf('.')
  return dot >= 0 && SOUND_EXTENSIONS.includes(name.slice(dot + 1).toLowerCase())
}
