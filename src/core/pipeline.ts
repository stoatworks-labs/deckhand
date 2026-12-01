// The whole job: read the deck, have PowerPoint render each slide, encode,
// write the show files. Everything goes through the Host, so the app and the
// CLI run exactly this.
//
// Output, in <outDir>/<deck name>/:
//   media/                 one file per cue (stills as PNG, clips in the codec)
//   <deck>.avc             Resolume Arena composition
//   <deck>.mitti3/         Mitti 3 project
//   <deck>.millumin        Millumin 5 project
//   <deck>.mitti2          Mitti 2 project (several, "1 of n", for long shows)
//   <deck> (build in QLab).applescript   builds the QLab 5 workspace
//   CUES.csv               the cue list: number, slide, title, file, transition, notes
// Showmotion's grids and a copy of the media go into its library instead,
// because it only reads media from there.

import { parseDeck, type DeckInfo } from './deck.ts'
import { canEncode, ffmpeg, stillArgs, videoArgs, type Frame } from './encode.ts'
import { basename, join, type Host } from './host.ts'
import { makePlan, type Options, type Plan } from './plan.ts'
import { probeDuration, Session } from './powerpoint.ts'
import { arenaComposition } from './writers/arena.ts'
import { milluminProject } from './writers/millumin.ts'
import { mitti2Projects } from './writers/mitti2.ts'
import { qlabScript } from './writers/qlab.ts'
import { HOLD_PNG, mitti3Project, needsHold } from './writers/mitti3.ts'
import { showmotionGrids } from './writers/showmotion.ts'

export interface Progress {
  /** 0..1 over the whole job. */
  fraction: number
  message: string
}

export interface Result {
  showDir: string
  files: string[]
  notes: string[]
}

export async function readDeck(host: Host, path: string): Promise<DeckInfo> {
  const name = basename(path).replace(/\.pptx$/i, '')
  return parseDeck(await host.readFile(path), name)
}

export function csv(plan: Plan): string {
  const q = (s: string | number) => `"${String(s).replace(/"/g, '""')}"`
  const rows = [['Cue', 'Slide', 'Title', 'File', 'Kind', 'Transition (s)', 'Moves on after (s)', 'Notes']]
  for (const c of plan.cues) {
    rows.push([String(c.n), String(c.slide.number), c.slide.title, c.file, c.kind, String(c.transitionS), c.autoAdvanceS != null ? String(c.autoAdvanceS) : '', c.slide.notes])
  }
  return rows.map((r) => r.map(q).join(',')).join('\r\n') + '\r\n'
}

export async function exportShow(
  host: Host,
  deckPath: string,
  options: Options,
  onProgress: (p: Progress) => void = () => {},
  signal?: AbortSignal,
): Promise<Result> {
  const deck = await readDeck(host, deckPath)
  const plan = makePlan(deck, options)
  const frame: Frame = { width: options.width, height: options.height, fps: options.fps }
  const notes = [...plan.notes]
  const files: string[] = []

  if (plan.cues.some((c) => c.kind === 'video') && !(await canEncode(host, options.codec))) {
    throw new Error(`This ffmpeg can't encode ${options.codec === 'dxv' ? 'DXV (it needs ffmpeg 7.1 or later)' : options.codec}.`)
  }

  const showDir = join(options.outDir, plan.slug)
  const mediaDir = join(showDir, 'media')
  await host.mkdir(mediaDir)

  const job = `${Date.now().toString(36)}`
  const total = plan.cues.length
  const step = (i: number, part: number, message: string) => onProgress({ fraction: Math.min(0.95, (i + part) / total * 0.95), message })
  const durations = new Map<number, number>()

  step(0, 0, 'Opening the deck in PowerPoint…')
  const session = await Session.open(host, deckPath, job)
  try {
    if (session.slideCount !== deck.slides.length) {
      throw new Error(`PowerPoint sees ${session.slideCount} slides and the file has ${deck.slides.length}. Save the deck and try again.`)
    }
    for (const [i, cue] of plan.cues.entries()) {
      if (signal?.aborted) throw new Error('Cancelled.')
      step(i, 0, `Slide ${cue.slide.number}: PowerPoint is rendering it`)
      // A slide that moves on by itself runs for its own time; a still only needs a moment.
      const seconds = cue.kind === 'still' ? 1 : cue.autoAdvanceS ?? options.clipSeconds
      const movie = await session.render(cue.slide.number, seconds)
      step(i, 0.5, `Slide ${cue.slide.number}: encoding`)
      const out = join(mediaDir, cue.file)
      await ffmpeg(host, cue.kind === 'still' ? stillArgs(movie, out, frame) : videoArgs(movie, out, options.codec, frame))
      if (cue.kind === 'video') durations.set(cue.n, (await probeDuration(host, out)) ?? seconds)
      files.push(out)
    }
  } finally {
    await session.close().catch(() => {})
  }

  onProgress({ fraction: 0.96, message: 'Writing the show files…' })
  await write(host, join(showDir, 'CUES.csv'), csv(plan), files)
  if (options.arena) {
    const { xml, notes: n } = arenaComposition({ plan, mediaDir, frame, durations })
    await write(host, join(showDir, `${plan.slug}.avc`), xml, files)
    notes.push(...n)
  }
  if (options.mitti3) {
    const pkg = join(showDir, `${plan.slug}.mitti3`)
    const holdFile = `${plan.slug}-hold.png`
    if (needsHold(plan)) {
      const path = join(mediaDir, holdFile)
      await host.writeFile(path, Uint8Array.from(atob(HOLD_PNG), (c) => c.charCodeAt(0)))
      files.push(path)
    }
    for (const [rel, text] of mitti3Project({ plan, mediaDir, holdFile, frame, durations })) await write(host, join(pkg, rel), text, files)
  }
  if (options.millumin) {
    const { bytes, notes: n } = milluminProject({ plan, mediaDir, projectDir: showDir, frame, durations })
    const path = join(showDir, `${plan.slug}.millumin`)
    await host.writeFile(path, bytes)
    files.push(path)
    notes.push(...n)
  }
  if (options.mitti2) {
    const { projects, notes: n } = mitti2Projects({ plan, mediaDir, durations })
    for (const [name, bytes] of projects) {
      const path = join(showDir, `${name}.mitti2`)
      await host.writeFile(path, bytes)
      files.push(path)
    }
    notes.push(...n)
  }
  if (options.qlab) {
    const { name, script, notes: n } = qlabScript({ plan, mediaDir, showDir, durations })
    await write(host, join(showDir, name), script, files)
    notes.push(...n)
  }
  if (options.showmotion) {
    const lib = options.showmotionLibrary || join(await host.home(), 'Documents/SHOWMOTION/media')
    const smMedia = join(lib, plan.slug)
    await host.mkdir(smMedia)
    for (const c of plan.cues) {
      await host.copyFile(join(mediaDir, c.file), join(smMedia, c.file))
    }
    const { grids, notes: n } = showmotionGrids({ plan, frame })
    for (const [name, text] of grids) await write(host, join(lib, 'Grids', `${name}.grid`), text, files)
    notes.push(...n, `Showmotion: the media are in ${smMedia} and the grid${grids.size > 1 ? 's' : ''} in ${join(lib, 'Grids')}.`)
  }
  onProgress({ fraction: 1, message: 'Done.' })
  return { showDir, files, notes }
}

async function write(host: Host, path: string, text: string, files: string[]): Promise<void> {
  await host.mkdir(path.slice(0, path.lastIndexOf('/')))
  await host.writeFile(path, text)
  files.push(path)
}
