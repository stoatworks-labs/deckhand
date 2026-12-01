// Mitti 2 project (.mitti2), one cue per slide.
//
// A .mitti2 is an NSKeyedArchiver of plain dictionaries, arrays and plist values
// (no classes of Mitti's own), so it is written from scratch here; the settings
// come from templates/mitti2.json (scripts/make-mitti2-template.py).
//
// Facts this rests on (Mitti 2.8.19, measured for the IHR ceremony and for deckhand):
// - Root keys: playlistData {"1": cue, …}, preferences, videoOutputSettings,
//   atemIntegrationSettings, ndiIntegrationSettings (QLData, the Quick Look
//   picture, can be left out).
// - mediaType 0 is a movie, 4 an image. stopatend is Pause at End, which holds
//   a clip's last frame or an image. A cue with neither loop nor pause at end
//   plays through into the next: a slide that moves on by itself.
// - Dissolves on GO are all or nothing: preferences.globalTransitionButton, of
//   length defaultTransitionDurationPopup (a string, seconds). A cue's own
//   `transition` is something else: dissolve into the NEXT cue when this one
//   ends. Mitti clears Pause at End on any cue that has it (measured: every
//   hold was lost and the show ran straight through), so only a cue that moves
//   on by itself into a slide that dissolves gets it.
// - _intime, _outtime, _thumbtime are CMTime structs, little-endian
//   {int64 value, int32 timescale, uint32 flags = 1, int64 epoch}; an _outtime
//   of 0 means the end.
// - Mitti isn't sandboxed: mediaPath alone finds the file, no bookmark needed.
// - Past ~400 cues Mitti starts playing cues with nothing on screen, so a long
//   show is split into projects of at most MAX_CUES.

import type { PValue } from '../bplist.ts'
import { writeBplist } from '../bplist.ts'
import { join } from '../host.ts'
import type { Cue, Plan } from '../plan.ts'
import { layerTransition } from './arena.ts'
import template from './templates/mitti2.json' with { type: 'json' }

export const MAX_CUES = 150
const MOVIE = 0
const IMAGE = 4
const INFINITE = 2147483647

export interface Mitti2Input {
  plan: Plan
  mediaDir: string
  durations: Map<number, number>
  uuid?: () => string
}

/** A CMTime struct as Mitti stores it. */
export function cmtime(seconds: number, scale = 600): PValue {
  const b = new Uint8Array(24)
  const dv = new DataView(b.buffer)
  dv.setBigInt64(0, BigInt(Math.round(seconds * scale)), true)
  dv.setInt32(8, scale, true)
  dv.setUint32(12, 1, true)
  dv.setBigInt64(16, 0n, true)
  let s = ''
  for (const x of b) s += String.fromCharCode(x)
  return { $data: btoa(s) }
}

const isTagged = (v: object) => ['$real', '$data', '$uid', '$date'].some((t) => t in v) && Object.keys(v).length === 1

/** An NSKeyedArchiver of plain values: dictionaries become NSDictionary (the root
 *  NSMutableDictionary), arrays NSArray, scalars are shared as Foundation shares them. */
export function keyedPlain(root: Record<string, PValue>): Uint8Array {
  const objs: PValue[] = ['$null']
  const memo = new Map<string, number>()
  const classes = new Map<string, number>()
  const cls = (name: string, chain: string[]) => {
    if (!classes.has(name)) {
      objs.push({ $classname: name, $classes: chain })
      classes.set(name, objs.length - 1)
    }
    return { $uid: classes.get(name)! }
  }
  const put = (x: PValue | null, top = false): PValue => {
    if (x === null) return { $uid: 0 }
    if (typeof x !== 'object' || isTagged(x)) {
      const key = typeof x + JSON.stringify(x)
      if (!memo.has(key)) {
        objs.push(x)
        memo.set(key, objs.length - 1)
      }
      return { $uid: memo.get(key)! }
    }
    const i = objs.length
    objs.push('$null')
    if (Array.isArray(x)) {
      objs[i] = { 'NS.objects': x.map((v) => put(v)), $class: cls('NSArray', ['NSArray', 'NSObject']) }
    } else {
      const keys = Object.keys(x)
      objs[i] = {
        'NS.keys': keys.map((k) => put(k)),
        'NS.objects': keys.map((k) => put((x as Record<string, PValue>)[k])),
        $class: top ? cls('NSMutableDictionary', ['NSMutableDictionary', 'NSDictionary', 'NSObject']) : cls('NSDictionary', ['NSDictionary', 'NSObject']),
      }
    }
    return { $uid: i }
  }
  const top = put(root, true)
  return writeBplist({ $version: 100000, $archiver: 'NSKeyedArchiver', $top: { root: top }, $objects: objs })
}

function cue(c: Cue, next: Cue | undefined, index: number, input: Mitti2Input, uuid: () => string): Record<string, PValue> {
  const still = c.kind === 'still'
  const auto = c.autoAdvanceS
  const duration = still ? (auto ?? 2) : (input.durations.get(c.n) ?? 5)
  return {
    ...(structuredClone(template.cue) as Record<string, PValue>),
    index,
    uid: uuid(),
    cueid: String(c.n),
    mediaPath: join(input.mediaDir, c.file),
    mediaType: still ? IMAGE : MOVIE,
    duration: { $real: duration },
    displayTitle: c.name,
    usesCustomTitleKey: true,
    cuenotes: c.slide.notes,
    isLooping: false,
    loopcount: INFINITE,
    stopatend: auto == null,
    stopatbeginning: false,
    transition: auto != null && (next?.transitionS ?? 0) > 0,
    transitiontype: 10,
    fadein: false,
    fadeout: false,
    _intime: cmtime(0),
    _outtime: cmtime(still && auto != null ? auto : 0),
    _thumbtime: cmtime(still ? 0 : Math.max(0, duration - 0.1)),
  }
}

/** Project file name (without .mitti2) → its bytes. */
export function mitti2Projects(input: Mitti2Input): { projects: Map<string, Uint8Array>; notes: string[] } {
  const { plan } = input
  const uuid = input.uuid ?? (() => crypto.randomUUID().toUpperCase())
  const notes: string[] = []
  const transition = layerTransition(plan.cues)
  const dissolves = plan.cues.some((c) => c.transitionS > 0)
  if (dissolves && plan.cues.some((c, i) => i > 0 && c.transitionS === 0)) {
    notes.push(`Mitti 2 dissolves on every GO or on none: every slide dissolves, in ${transition} s (playCueAtIndexForceCut cuts).`)
  } else if (plan.cues.some((c) => c.transitionS > 0 && c.transitionS !== transition)) {
    notes.push(`Mitti 2 has one dissolve length per project: every slide dissolves in ${transition} s.`)
  }
  const parts: Cue[][] = []
  for (let i = 0; i < plan.cues.length; i += MAX_CUES) parts.push(plan.cues.slice(i, i + MAX_CUES))
  if (parts.length > 1) notes.push(`Mitti 2 goes wrong past a few hundred cues, so the show is ${parts.length} projects of up to ${MAX_CUES}.`)

  const projects = new Map<string, Uint8Array>()
  parts.forEach((cues, p) => {
    const prefs = structuredClone(template.preferences) as Record<string, PValue>
    prefs.globalTransitionButton = dissolves
    prefs.defaultTransition = 'Dissolve'
    prefs.defaultTransitionDurationPopup = String(transition || 1)
    prefs.defaultTogglePauseAtEnd = true
    const playlist: Record<string, PValue> = {}
    cues.forEach((c, i) => (playlist[String(i + 1)] = cue(c, plan.cues[plan.cues.indexOf(c) + 1], i + 1, input, uuid)))
    const name = parts.length > 1 ? `${plan.slug} ${p + 1} of ${parts.length}` : plan.slug
    projects.set(
      name,
      keyedPlain({
        playlistData: playlist,
        preferences: prefs,
        videoOutputSettings: structuredClone(template.videoOutputSettings) as PValue,
        atemIntegrationSettings: structuredClone(template.atemIntegrationSettings) as PValue,
        ndiIntegrationSettings: structuredClone(template.ndiIntegrationSettings) as PValue,
      }),
    )
  })
  return { projects, notes }
}
