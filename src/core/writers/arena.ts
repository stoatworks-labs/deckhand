// Resolume Arena composition (.avc, plain XML), written from scratch.
//
// One deck, one layer, one column per cue: trigger the next column to go to
// the next slide. Facts this rests on (Arena 7.29, measured):
// - Clip media paths must be absolute: a relative fileName doesn't load, even
//   with compositionIsRelative="1".
// - PNG stills are ordinary clips (VideoFormatReaderSource), alpha and all.
// - Layer Opacity must be written: left out, a second layer opens at 0.5.
// - PlayMode 4 is Play Once & Hold: a slide's clip plays its builds once and
//   holds the finished slide until the next column.
// - Blend Mode 67464115 is Alpha (the default 67464114 is Add).
// - Every uniqueId must be unique in the file.

import type { Frame } from '../encode.ts'
import { join } from '../host.ts'
import type { Cue, Plan } from '../plan.ts'
import { el, serialise, type Node } from './xmlw.ts'

const PLAY_LOOP = 0
const PLAY_ONCE_HOLD = 4
const ALPHA_BLEND = '67464115'
const TRANSFORM_TYPE = '17122039101699797593'

export interface ArenaInput {
  plan: Plan
  /** Absolute folder the media files are in. */
  mediaDir: string
  frame: Frame
  /** Seconds of each cue's media (stills: anything; Arena holds them). */
  durations: Map<number, number>
}

class Ids {
  private next: number
  constructor(next: number) {
    this.next = next
  }
  get(): string {
    return String(++this.next)
  }
}

function num(x: number): string {
  return String(Number(x.toFixed(6)))
}

function range(name: string, def: number | string, value: number | string): Node {
  return el('ParamRange', { name, T: 'DOUBLE', default: def, value }, [el('PhaseSourceStatic', { name: 'PhaseSourceStatic' })])
}

function sizeParams(f: Frame, opacity?: number): Node {
  const kids: Node[] = []
  if (opacity != null) kids.push(range('Opacity', 0.5, opacity))
  kids.push(range('Width', f.width, f.width), range('Height', f.height, f.height))
  return el('Params', { name: 'Params' }, kids)
}

function transformChain(ids: Ids): Node {
  return el('RenderPass', { name: 'RenderPassChain' }, [
    el('RenderPass', { storage: 0, name: 'Transform', type: 'TransformEffect', uniqueTypeId: TRANSFORM_TYPE, uniqueId: ids.get(), baseType: 'Effect' }, [
      el('View', { name: 'View', bCanBeDisabled: 0, bCanBeRemoved: 0 }),
    ]),
  ])
}

function alphaMixer(ids: Ids, name: string, withParam: boolean): Node {
  const kids: Node[] = []
  if (withParam) {
    kids.push(el('Params', { name: 'Params' }, [el('ParamChoice', { name: 'Blend Mode', T: 'UINT64', default: '67464114', value: ALPHA_BLEND, storeChoices: 0 })]))
  }
  kids.push(el('VideoMixerStateID', { uniqueId: ids.get() }))
  kids.push(el('RenderPass', { name: 'Alpha', type: 'Alpha', uniqueTypeId: 'A006', uniqueId: ids.get(), baseType: 'Mixer' }))
  return el('ChoosableMixer', { name }, kids)
}

function layer(ids: Ids, index: number, name: string, transition: number, f: Frame): Node {
  return el('Layer', { name: 'Layer', uniqueId: ids.get(), layerIndex: index, layerGroup: 0 }, [
    el('Params', { name: 'Params' }, [el('Param', { name: 'Name', T: 'STRING', default: 'Layer #', value: name })]),
    el('ClipTransition', { name: 'ClipTransition' }, transition > 0 ? [el('Params', { name: 'Params' }, [range('Duration', 0, num(transition))])] : []),
    el('LayerView', { name: 'LayerView', foldedControl: 0 }, [el('FoldParams', { name: 'FoldParams' })]),
    el('AudioTrack', { name: 'AudioTrack' }, [el('AudioEffectChain', { name: 'AudioEffectChain' })]),
    el('VideoTrack', { name: 'VideoTrack' }, [sizeParams(f, 1), transformChain(ids), alphaMixer(ids, 'Blend', true), alphaMixer(ids, 'Transition', false)]),
  ])
}

function clip(ids: Ids, cue: Cue, path: string, dur: number, f: Frame): Node {
  const playMode = cue.kind === 'video' ? PLAY_ONCE_HOLD : PLAY_LOOP
  const beats = Math.max(1, 2 ** Math.round(Math.log2(Math.max(dur * 2, 1))))
  const tlParams: Node[] = [
    el('ParamRange', { name: 'Max Distance', altName: 'Distance', T: 'DOUBLE', default: num(dur), value: 2 }, [
      el('PhaseSourceStatic', { name: 'PhaseSourceStatic' }),
      el('ValueRange', { name: 'minMax', min: 0, max: num(dur) }),
    ]),
  ]
  if (playMode !== PLAY_LOOP) tlParams.push(el('ParamChoice', { name: 'PlayMode', T: 'INT32', default: 0, value: playMode, storeChoices: 0 }))
  tlParams.push(range('BPM', 120, 120))
  const position = el('ParamRange', { name: 'Position', T: 'DOUBLE', default: 0, value: 0 }, [
    el('DurationSource', { defaultDuration: `${num(dur)}s` }),
    el('PhaseSourceTransportTimeline', { name: 'PhaseSourceTransportTimeline', phase: 0, defaultMillisecondsDuration: num(dur * 1000), defaultBeatsDuration: beats }, [
      el('Params', { name: 'Params' }, tlParams),
      el('Beats_d', { name: 'Beats_d', numManualBeats: beats, detectedTempo: -1 }),
    ]),
    el('ValueRange', { name: 'minMax', min: 0, max: num(dur * 1000) }),
  ])
  const vp = sizeParams(f)
  for (const [ch, v] of [['RScale', 1], ['GScale', 1], ['BScale', 1], ['AScale', 0]] as const) {
    vp.children.push(el('Param', { name: ch, T: 'BOOL', default: v, value: v }))
  }
  return el('Clip', { name: 'Clip', uniqueId: ids.get(), layerIndex: 0, columnIndex: cue.n - 1 }, [
    el('PreloadData', {}, [el('VideoFile', { value: path })]),
    el('Params', { name: 'Params' }, [
      el('Param', { name: 'Name', T: 'STRING', default: '', value: cue.name }),
      el('ParamChoice', { name: 'TransportType', default: 0, value: 0, storeChoices: 0 }),
    ]),
    el('Transport', { name: 'Transport' }, [el('Params', { name: 'Params' }, [position])]),
    el('ChoosableMixer', { name: 'Transition' }, [el('VideoMixerStateID', { uniqueId: ids.get() })]),
    el('ClipView', { name: 'ClipView' }, [el('FoldParams', { name: 'FoldParams' })]),
    el('VideoTrack', { name: 'VideoTrack' }, [
      vp,
      transformChain(ids),
      el('ChoosableMixer', { name: 'Blend' }, [el('VideoMixerStateID', { uniqueId: ids.get() })]),
      el('PrimarySource', {}, [
        el('VideoSource', { name: 'VideoSource', width: f.width, height: f.height, type: 'VideoFormatReaderSource' }, [
          el('VideoFormatReaderSource', { fileName: path }),
        ]),
      ]),
    ]),
  ])
}

/** The layer's transition: Arena has one per layer, so the deck's most common. */
export function layerTransition(cues: Cue[]): number {
  const counts = new Map<number, number>()
  for (const c of cues) counts.set(c.transitionS, (counts.get(c.transitionS) ?? 0) + 1)
  let best = 0
  let most = -1
  for (const [t, n] of counts) if (n > most || (n === most && t > best)) [best, most] = [t, n]
  return best
}

export function arenaComposition(input: ArenaInput, firstId = Date.now()): { xml: string; notes: string[] } {
  const { plan, frame: f } = input
  const ids = new Ids(firstId)
  const name = plan.deck.name
  const ncols = plan.cues.length
  const transition = layerTransition(plan.cues)
  const notes: string[] = []
  if (plan.cues.some((c) => c.transitionS !== transition)) {
    notes.push(`Arena has one transition per layer: every slide dissolves in ${num(transition)} s.`)
  }
  if (plan.cues.some((c) => c.autoAdvanceS != null)) {
    notes.push('Slides that move on by themselves in the deck wait for the next column in Arena.')
  }

  const deckId = ids.get()
  const columns = plan.cues.map((c) =>
    el('Column', { uniqueId: ids.get(), columnIndex: c.n - 1 }, [
      el('Params', { name: 'Params' }, [el('Param', { name: 'Name', T: 'STRING', default: 'Column #', value: c.name })]),
    ]),
  )
  const clips = plan.cues.map((c) => clip(ids, c, join(input.mediaDir, c.file), input.durations.get(c.n) ?? 5, f))

  const root = el('Composition', { name: 'Composition', uniqueId: ids.get(), numDecks: 1, currentDeckIndex: 0, numLayers: 1, numColumns: ncols, compositionIsRelative: 0 }, [
    el('versionInfo', { name: 'Resolume Arena', majorVersion: 7, minorVersion: 29, microVersion: 0, revision: 33052 }),
    el('CompositionInfo', { name, description: 'Made by deckhand', width: f.width, height: f.height }, [el('DeckInfo', { name: 'Slides', id: deckId, closed: 0 })]),
    el('Params', { name: 'Params' }, [
      el('Param', { name: 'Name', T: 'STRING', default: '', value: name }),
      range('Speed', 1, 1),
      el('Param', { name: 'KeyboardShortcutPreset', T: 'STRING', default: '', value: 'Default' }),
      el('Param', { name: 'MidiShortcutPreset', T: 'STRING', default: '', value: 'Default' }),
      el('Param', { name: 'OscShortcutPreset', T: 'STRING', default: '', value: 'Default' }),
      el('Param', { name: 'DmxShortcutPreset', T: 'STRING', default: '', value: 'Default' }),
    ]),
    el('CompositionView', { name: 'CompositionView' }, [el('FoldParams', { name: 'FoldParams' })]),
    el('AudioTrack', { name: 'AudioTrack' }, [el('AudioEffectChain', { name: 'AudioEffectChain' })]),
    el('VideoTrack', { name: 'VideoTrack' }, [sizeParams(f), transformChain(ids)]),
    layer(ids, 0, 'Slides', transition, f),
    el('CrossFader', { name: 'CrossFader' }, [
      el('AudioTrack', { name: 'AudioTrack' }, [el('AudioEffectChain', { name: 'AudioEffectChain' })]),
      el('VideoTrack', { name: 'VideoTrack' }, [sizeParams(f), el('RenderPass', { name: 'RenderPassChain' }), alphaMixer(ids, 'Blend mode', false)]),
    ]),
    el('TempoController', { name: 'TempoController' }, [el('Params', { name: 'Params' }, [range('Tempo', 120, 120)])]),
    el('Deck', { name: 'Deck', uniqueId: deckId, closed: 0, numLayersWithContent: 1, numColumnsWithContent: ncols, numLayers: 1, numColumns: ncols, deckIndex: 0 }, [
      el('Params', { name: 'Params' }, [el('Param', { name: 'Name', T: 'STRING', default: 'empty', value: 'Slides' })]),
      ...columns,
      ...clips,
    ]),
    el('Notes', { name: 'Notes' }, [el('Note', { text_size_multiplier: 2, text_color_index: 3, text: '' })]),
  ])
  return { xml: serialise(root), notes }
}
