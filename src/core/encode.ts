// ffmpeg turns PowerPoint's movie (H.264, variable frame rate, 1920 × 1080)
// into what the media server plays: a constant-rate clip in the chosen codec,
// or for a still, the slide's last frame as a PNG.

import type { Host } from './host.ts'
import type { Codec } from './plan.ts'

export interface Frame {
  width: number
  height: number
  fps: number
}

/** Scale to fit, centred on black: a 4:3 deck in a 16:9 show keeps its shape. */
function fit(f: Frame): string {
  return `scale=${f.width}:${f.height}:force_original_aspect_ratio=decrease:flags=lanczos,pad=${f.width}:${f.height}:(ow-iw)/2:(oh-ih)/2:black,setsar=1`
}

const CODEC_ARGS: Record<Codec, string[]> = {
  h264: ['-c:v', 'libx264', '-preset', 'medium', '-crf', '16', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-c:a', 'aac', '-b:a', '256k'],
  // ProRes 422 HQ, tagged as Apple's so every player takes it.
  prores: ['-c:v', 'prores_ks', '-profile:v', '3', '-pix_fmt', 'yuv422p10le', '-vendor', 'apl0', '-c:a', 'pcm_s16le'],
  // Resolume's own codec. ffmpeg writes DXV 3 with DXT1 only: no alpha, which
  // PowerPoint's movie hasn't got anyway.
  dxv: ['-c:v', 'dxv', '-pix_fmt', 'rgba', '-c:a', 'pcm_s16le'],
}

export function videoArgs(src: string, out: string, codec: Codec, f: Frame): string[] {
  return ['-v', 'error', '-y', '-i', src, '-map', '0:v:0', '-map', '0:a?', '-vf', `${fit(f)},fps=${f.fps}`, ...CODEC_ARGS[codec], out]
}

export function stillArgs(src: string, out: string, f: Frame): string[] {
  // The last frame: what the slide looks like when everything has come on.
  return ['-v', 'error', '-y', '-sseof', '-0.25', '-i', src, '-vf', fit(f), '-update', '1', '-frames:v', '1', out]
}

export async function ffmpeg(host: Host, args: string[]): Promise<void> {
  const r = await host.run('ffmpeg', args)
  if (r.code !== 0) throw new Error(`ffmpeg: ${r.stderr.trim().split('\n').slice(-3).join(' ') || `exited ${r.code}`}`)
}

/** Whether this ffmpeg can make the codec (DXV needs ffmpeg 7.1 or later). */
export async function canEncode(host: Host, codec: Codec): Promise<boolean> {
  const name = { h264: 'libx264', prores: 'prores_ks', dxv: 'dxv' }[codec]
  const r = await host.run('ffmpeg', ['-hide_banner', '-encoders'])
  return r.code === 0 && new RegExp(`^\\s*V\\S*\\s+${name}\\s`, 'm').test(r.stdout)
}
