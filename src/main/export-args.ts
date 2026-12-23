// Fork addition (2026): pure FFmpeg encode argument builder with BT.709 color conversion and VUI tags; see MODIFICATIONS.md.

export interface EncodeArgsOptions {
  fps: number
  width: number
  height: number
  maxKbps?: number
}

/** Build deterministic raw-RGBA → H.264 (yuv420p, BT.709) FFmpeg arguments. */
export function buildFfmpegEncodeArgs(outPath: string, opts: EncodeArgsOptions): string[] {
  return [
    '-y',
    '-f', 'rawvideo',
    '-pix_fmt', 'rgba',
    '-s', `${opts.width}x${opts.height}`,
    '-framerate', String(opts.fps),
    '-i', '-',
    // WebGL readPixels is bottom-up, hence vflip; convert RGB→YUV with BT.709 matrix (HD standard)
    // and stamp frame + H.264 VUI metadata so players and AI models match viewport colors.
    '-vf', 'vflip,scale=out_color_matrix=bt709:out_range=tv,setparams=range=tv:color_primaries=bt709:color_trc=bt709:colorspace=bt709',
    '-c:v', 'libx264',
    '-preset', 'medium',
    '-crf', '18',
    '-x264-params', 'colorprim=bt709:transfer=bt709:colormatrix=bt709:fullrange=off',
    // Fork: capped CRF keeps a clip under the profile's file-size cap (profile-limits.ts).
    ...(opts.maxKbps ? ['-maxrate', `${opts.maxKbps}k`, '-bufsize', `${2 * opts.maxKbps}k`] : []),
    '-pix_fmt', 'yuv420p',
    '-color_range', 'tv',
    '-colorspace', 'bt709',
    '-color_primaries', 'bt709',
    '-color_trc', 'bt709',
    '-movflags', '+faststart',
    outPath
  ]
}
