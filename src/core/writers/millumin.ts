// Millumin 5 project (.millumin), one Dashboard column per slide on one layer.
//
// Millumin isn't scriptable and its project is an NSKeyedArchiver binary plist,
// so the project is made from templates/millumin.json: a project Millumin 5.14
// saved, cut down and scrubbed by scripts/make-millumin-template.py to one
// layer, a column holding a movie and a column holding an image. Those are
// copied for every slide.
//
// Facts this rests on (Millumin 5.14.j, measured for the IHR ceremony and
// again for deckhand):
// - Strings are objects of their own, by reference: written inline they read
//   back as nil, and a movie source with a nil path stops the whole project
//   loading, with no dialog (keyed.ts).
// - FCMovieMedia.loopMode 1 plays once and freezes on the last frame: the hold.
//   3 is "auto-follow": at the end it launches the next column.
// - A column's mainTransition.transitionTime (ms) is the dissolve into it.
// - Image media just hold; they have no loop mode or length.
// - The canvas's geometry is 1920 × 1080 in several places, so it stays that
//   size; other sizes are scaled into it by Millumin.

import { writeBplist, type PValue } from '../bplist.ts'
import type { Frame } from '../encode.ts'
import { join } from '../host.ts'
import { Archive, NULL, real, type Obj, type Uid } from '../keyed.ts'
import type { Cue, Plan } from '../plan.ts'
import template from './templates/millumin.json' with { type: 'json' }

const FREEZE = 1
const AUTO_FOLLOW = 3
/** NSDate's epoch, 2001-01-01, in Unix seconds. */
const APPLE_EPOCH = 978307200

export interface MilluminInput {
  plan: Plan
  mediaDir: string
  /** Folder the .millumin file is written into. */
  projectDir: string
  frame: Frame
  durations: Map<number, number>
  /** For tests: a fixed clock, Unix seconds. */
  now?: number
}

export function milluminProject(input: MilluminInput): { bytes: Uint8Array; notes: string[] } {
  const { plan } = input
  const a = new Archive(template as unknown as Obj)
  const project = a.get(a.root)
  const board = a.get(project.currentBoard as Uid)
  const topGroup = a.get(board.topGroup as Uid)
  const stack = a.items(topGroup.elements).find((u) => a.cls(u) === 'FCCanvasStack')
  if (!stack) throw new Error('Millumin template has no canvas stack')
  const layersRef = a.get(stack).layers
  const tLayer = a.items(layersRef)[0]
  const [movieColumn, imageColumn] = a.items(board.columns)
  const tMovie = a.mapPairs(a.get(movieColumn).mediasPerLayer)[0][1]
  const tImage = a.mapPairs(a.get(imageColumn).mediasPerLayer)[0][1]
  const lib = a.get(project.library as Uid)
  const staticGroup = a.items(lib.groups).find((u) => a.cls(u) === 'FCLibraryStaticGroup')!
  const now = (input.now ?? Date.now() / 1000) - APPLE_EPOCH
  const notes: string[] = []

  // A library folder for the show's files.
  const group = a.clone(staticGroup)
  a.get(group).name = a.string(plan.deck.name)
  a.get(group).importedTime = real(now)
  a.setItems(lib.groups, [...a.items(lib.groups), group])

  const layer = a.clone(tLayer, ['currentMedia'])
  a.get(layer).currentMedia = NULL
  a.get(layer).name = a.mstring('Slides')
  a.setItems(a.get(layer).activeConnectorsInputs, [])

  const sources: Uid[] = []
  const source = (tMedia: Uid, path: string): Uid => {
    const s = a.clone(a.get(tMedia).source as Uid, ['libraryGroup'])
    const o = a.get(s)
    o.identifier = a.string(path)
    o.name = a.string(path)
    o.libraryGroup = group
    o.premultiplied = 0
    o.importedTime = real(now)
    sources.push(s)
    return s
  }

  const media = (cue: Cue): Uid => {
    const path = join(input.mediaDir, cue.file)
    if (cue.kind === 'still') {
      const m = a.clone(tImage, ['source'])
      a.get(m).source = source(tImage, path)
      return m
    }
    const seconds = input.durations.get(cue.n) ?? 5
    const m = a.clone(tMovie, ['source'])
    const o = a.get(m)
    o.source = source(tMovie, path)
    o.name = a.mstring(cue.file.replace(/\.[^.]+$/, ''))
    o.loopMode = cue.autoAdvanceS != null ? AUTO_FOLLOW : FREEZE
    o.loopModeFollowTransition = 0
    o.speed = real(1)
    o.selectionStartPoint = real(0)
    o.selectionEndPoint = real(seconds * 1000)
    return m
  }

  const columns = plan.cues.map((cue) => {
    const c = a.clone(movieColumn, ['mediasPerLayer', 'statesPerConnector'])
    const o = a.get(c)
    o.mediasPerLayer = a.mapTable([[layer, media(cue)]])
    o.statesPerConnector = a.mapTable([])
    o.title = a.mstring(cue.name)
    o.notes = cue.slide.notes ? a.mstring(cue.slide.notes) : NULL
    const t = a.get(o.mainTransition as Uid)
    t.transitionTime = real(cue.transitionS * 1000)
    t.waitTime = real(0)
    return c
  })

  a.setItems(layersRef, [layer])
  a.setItems(board.columns, columns)
  a.setItems(lib.sources, sources)
  board.indexOfLaunchedColumn = -1
  project.basePath = a.string(input.projectDir)

  if (plan.cues.some((c) => c.kind === 'still' && c.autoAdvanceS != null)) {
    notes.push('Millumin: a still that moves on by itself in the deck waits for the next column (an image has no end to follow on from).')
  }
  if (input.frame.width !== 1920 || input.frame.height !== 1080) {
    notes.push(`Millumin: the canvas is 1920 × 1080; set it to ${input.frame.width} × ${input.frame.height} in Millumin if the output needs it.`)
  }
  notes.push('Millumin: the project has no output set up. Add yours in Millumin before the show.')
  return { bytes: writeBplist(a.save() as PValue), notes }
}
