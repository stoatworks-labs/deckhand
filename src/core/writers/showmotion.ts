// Showmotion grids (JSON in its library folder), one column per slide.
//
// Facts this rests on (Showmotion 1.20, measured for the IHR ceremony):
// - Showmotion reads its library folder (~/Documents/SHOWMOTION/media by
//   default): media by bare file name, subfolders allowed, symlinks NOT
//   followed. So the media are written into a folder in the library, and their
//   names carry the show's name to stay unique there.
// - Grids are Grids/*.grid; a grid's id is its file name's stem.
// - A grid keeps at most 64 columns, labelled [A-Za-z0-9_-] only: longer shows
//   are split into parts.
// - A layer's transition_duration is its dissolve; an empty cell fades it out.
// - Stills are image sources ({type:'image', image_id}) — the same shape the
//   app's own source list builds for an image in the library. Checked in
//   Showmotion 1.20 with deckhand's test deck: image and video (hold) cells
//   both play. Column autopilot for a slide that moves on by itself is written
//   from the template's shape but hasn't been seen to fire.

import type { Frame } from '../encode.ts'
import type { Cue, Plan } from '../plan.ts'
import { layerTransition } from './arena.ts'
import template from './templates/showmotion.json' with { type: 'json' }

export const MAX_COLUMNS = 64

export interface ShowmotionInput {
  plan: Plan
  frame: Frame
}

export function columnLabel(text: string): string {
  return text.replace(/[^A-Za-z0-9_-]/g, '_').replace(/_+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40) || 'cue'
}

export function gridName(plan: Plan, part: number, parts: number): string {
  return parts > 1 ? `${plan.deck.name} ${part} of ${parts}` : plan.deck.name
}

function slot(cue: Cue, col: number) {
  const s = structuredClone(template.slot) as Record<string, unknown>
  Object.assign(s, {
    id: `slides_c${String(col + 1).padStart(2, '0')}`,
    name: cue.name,
    column: col,
    opacity: 1,
    restart_on_take: true,
    trigger_on_grid_load: false,
    video_playback_mode: cue.kind === 'video' ? 'hold' : 'loop',
    source: cue.kind === 'video' ? { type: 'video', video_id: cue.file } : { type: 'image', image_id: cue.file },
  })
  return s
}

/** Grid file name (without .grid) → grid JSON. */
export function showmotionGrids(input: ShowmotionInput): { grids: Map<string, string>; notes: string[] } {
  const { plan, frame } = input
  const parts: Cue[][] = []
  for (let i = 0; i < plan.cues.length; i += MAX_COLUMNS) parts.push(plan.cues.slice(i, i + MAX_COLUMNS))
  const transition = layerTransition(plan.cues)
  const notes: string[] = []
  if (parts.length > 1) notes.push(`A Showmotion grid holds ${MAX_COLUMNS} columns: the show is ${parts.length} grids.`)
  if (plan.cues.some((c) => c.transitionS !== transition)) notes.push(`Showmotion has one transition per layer: every slide dissolves in ${transition} s.`)

  const grids = new Map<string, string>()
  parts.forEach((cues, p) => {
    const name = gridName(plan, p + 1, parts.length)
    const layer = { ...structuredClone(template.layer), id: 'slides', name: 'Slides', transition_duration: transition, ignore_column_header_trigger: false, slots: cues.map((c, i) => slot(c, i)) }
    const columnSettings = cues.map((c) => {
      const s = structuredClone(template.column)
      if (c.autoAdvanceS != null) {
        s.autopilot = { ...s.autopilot, enabled: true, target_mode: 'next', duration_mode: 'fixed', duration_seconds: c.autoAdvanceS }
      }
      return s
    })
    const grid = {
      ...structuredClone(template.grid),
      id: name,
      name,
      width: frame.width,
      height: frame.height,
      columns: cues.length,
      column_ids: cues.map((c) => columnLabel(`${c.n}_${c.slide.title || `Slide_${c.slide.number}`}`)),
      column_settings: columnSettings,
      layers: [layer],
      stack_order: ['layer:slides'],
      groups: [],
    }
    grids.set(name, JSON.stringify(grid, null, 2))
  })
  return { grids, notes }
}
