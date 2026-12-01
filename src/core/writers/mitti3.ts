// Mitti 3 project (.mitti3, a folder of JSON), one cue per slide.
//
// Facts this rests on (Mitti 3.0.0 (4632), measured):
// - The package is State/Project.json ({playlist: {items}}), AppSettings.json,
//   KeyboardShortcutProfile.json and Manifest.json. Every key here is one Mitti
//   writes itself: a key it doesn't know opens the project behind an "Open this
//   project? … needs some adjustments" dialog.
// - A resource of {uri: file:///absolute} with no bookmark loads; a relative
//   uri doesn't.
// - A cue's transition is the dissolve INTO it on GO.
// - A cue with its own transition ignores "pause at end": it plays into the
//   next cue when it ends. So:
//     still                 loops (holds until GO), with its dissolve;
//     clip, no dissolve     pause at end;
//     clip with a dissolve  a Playback Group with that dissolve, holding the
//                           clip (pause at end) and a clear 3-hour still: a
//                           group lasts as long as its longest child (a
//                           looping child doesn't count).
//   A slide that moves on by itself in the deck plays its time and goes on.
// - AppSettings' jumpBehavior "trigger" makes ⌘↓ (and OSC jumpToNextCue) play
//   the next cue rather than load it paused.

import type { Frame } from '../encode.ts'
import { join } from '../host.ts'
import type { Cue, Plan } from '../plan.ts'
import appSettings from './templates/mitti3-AppSettings.json' with { type: 'json' }
import shortcuts from './templates/mitti3-KeyboardShortcutProfile.json' with { type: 'json' }

/** A 16 × 16 clear PNG: the still that keeps a group (and its held clip) up. */
export const HOLD_PNG = 'iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAACXBIWXMAAAABAAAAAQBPJcTWAAAAFklEQVR4nGNkoBCwjBowasCoAcPFAACCAAA+9+0PSwAAAABJRU5ErkJggg=='
const HOLD_SECONDS = 3 * 3600

export interface Mitti3Input {
  plan: Plan
  mediaDir: string
  /** File name, in mediaDir, of HOLD_PNG. */
  holdFile: string
  frame: Frame
  durations: Map<number, number>
  /** For tests: a fixed id source. */
  uuid?: () => string
}

const APPEARANCE = { brightness: 0, contrast: 0, hue: 0, opacity: 1, saturation: 0, vibrance: 0 }
const geometry = () => ({
  crop: { bottom: 0, left: 0, right: 0, top: 0 },
  flip: 'none',
  origin: 'center',
  rotationDegrees: 0,
  scale: { x: 0, y: 0 },
  scaleAxesLinked: true,
  sizingMode: 'fit',
  translation: { x: 0, y: 0 },
})

const ct = (seconds: number, scale = 600) => ({ timescale: scale, value: Math.round(seconds * scale) })

/** A file:// URI, each path segment percent-encoded. */
export function fileUri(path: string): string {
  return 'file://' + path.split('/').map((s) => encodeURIComponent(s)).join('/')
}

function playback(duration: number, loop: boolean, pauseAtEnd: boolean, transition: number) {
  return {
    endAlignment: 'off',
    fadeIn: { durationSeconds: 1, enabled: false },
    fadeOut: { durationSeconds: 1, enabled: false },
    lastKnownDurationSeconds: Number(duration.toFixed(6)),
    loop: { count: null, enabled: loop },
    pauseAtBeginning: false,
    pauseAtEnd,
    playbackRatePercent: 100,
    preservesAudioPitch: false,
    transition: { durationSeconds: transition > 0 ? transition : 1, enabled: transition > 0, style: 'dissolve' },
  }
}

function base(id: string, title: string, notes: string) {
  return { actions: { goToEnabled: false }, appearance: { ...APPEARANCE }, collapsed: false, color: 'none', geometry: geometry(), id, notes, title }
}

function movie(uri: string, id: string, title: string, notes: string, d: number, pauseAtEnd: boolean, transition: number) {
  return {
    ...base(id, title, notes),
    kind: 'movie',
    playback: playback(d, false, pauseAtEnd, transition),
    audio: { channelMapping: null, deviceChannelCount: null, enabled: true, gain: 1 },
    captions: { delaySeconds: 0, selectedTrack: -1, sidecars: [] },
    source: { resource: { uri } },
    timing: { generatedThumbnailTime: ct(Math.max(0, d - 0.1)), inTime: ct(0), outTime: ct(0, 1) },
  }
}

function still(uri: string, id: string, title: string, notes: string, d: number, loop: boolean, transition: number) {
  return { ...base(id, title, notes), kind: 'still', playback: playback(d, loop, false, transition), source: { pdfPage: null, resource: { uri } } }
}

function item(cue: Cue, input: Mitti3Input, uuid: () => string) {
  const uri = fileUri(join(input.mediaDir, cue.file))
  const auto = cue.autoAdvanceS
  const notes = cue.slide.notes
  if (cue.kind === 'still') return still(uri, uuid(), cue.name, notes, auto ?? 10, auto == null, cue.transitionS)
  const d = input.durations.get(cue.n) ?? 5
  // Moves on by itself, or holds with no dissolve: one movie cue does it.
  if (auto != null || cue.transitionS <= 0) return movie(uri, uuid(), cue.name, notes, d, auto == null, cue.transitionS)
  const kids = [
    movie(uri, uuid(), `${cue.n} clip`, '', d, true, 0),
    still(fileUri(join(input.mediaDir, input.holdFile)), uuid(), 'hold', '', HOLD_SECONDS, false, 0),
  ]
  return {
    ...base(uuid(), cue.name, notes),
    kind: 'group',
    playback: playback(HOLD_SECONDS, false, false, cue.transitionS),
    audioEnabled: true,
    audioGain: 1,
    children: kids,
    hasMosaicLayout: false,
    playbackMode: 'composited',
    timing: { inTime: ct(0, 1), outTime: ct(0, 1) },
  }
}

/** Whether the project needs HOLD_PNG beside the media. */
export function needsHold(plan: Plan): boolean {
  return plan.cues.some((c) => c.kind === 'video' && c.autoAdvanceS == null && c.transitionS > 0)
}

/** The files of a .mitti3 package, by path inside it. */
export function mitti3Project(input: Mitti3Input): Map<string, string> {
  const uuid = input.uuid ?? (() => crypto.randomUUID().toUpperCase())
  const items = input.plan.cues.map((c) => item(c, input, uuid))
  const settings = structuredClone(appSettings) as typeof appSettings
  settings.outputs.canvasSize = { width: input.frame.width, height: input.frame.height }
  const json = (v: unknown) => JSON.stringify(v, null, 2) + '\n'
  return new Map([
    ['State/Project.json', json({ playlist: { items } })],
    ['State/AppSettings.json', json(settings)],
    ['State/KeyboardShortcutProfile.json', json(shortcuts)],
    ['State/Manifest.json', json({ packageVersion: 1 })],
  ])
}
