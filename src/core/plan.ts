// From a deck and the user's choices to a list of cues: which slides go in,
// which become clips and which stills, what each file is called, and how each
// cue moves on. Every show writer works from this list and nothing else.

import type { DeckInfo, SlideInfo } from './deck.ts'

export type Codec = 'h264' | 'prores' | 'dxv'
export type Mode = 'auto' | 'video' | 'still'
export type TransitionChoice = 'deck' | 'fade' | 'cut'

export interface Options {
  /** Absolute folder the show is written into (a subfolder per deck is made in it). */
  outDir: string
  arena: boolean
  mitti3: boolean
  millumin: boolean
  mitti2: boolean
  qlab: boolean
  showmotion: boolean
  /** Showmotion's library folder (absolute). Empty: ~/Documents/SHOWMOTION/media. */
  showmotionLibrary: string
  codec: Codec
  width: number
  height: number
  fps: number
  /** auto: a clip where the slide moves, a still where it doesn't. */
  mode: Mode
  /** How long a slide's clip runs, at least, before it holds its last frame. */
  clipSeconds: number
  includeHidden: boolean
  transition: TransitionChoice
  /** Used when transition is 'fade', and as the layer transition where the deck has none. */
  transitionSeconds: number
}

export const DEFAULTS: Omit<Options, 'outDir'> = {
  arena: true,
  mitti3: true,
  millumin: false,
  mitti2: false,
  qlab: false,
  showmotion: false,
  showmotionLibrary: '',
  codec: 'h264',
  width: 1920,
  height: 1080,
  fps: 30,
  mode: 'auto',
  clipSeconds: 5,
  includeHidden: false,
  transition: 'deck',
  transitionSeconds: 0.5,
}

export interface Cue {
  /** 1-based position in the show. */
  n: number
  slide: SlideInfo
  kind: 'video' | 'still'
  /** File name in the media folder. */
  file: string
  /** Cue name: "3 Results" — the number, then the slide's title. */
  name: string
  /** The dissolve into this cue, seconds; 0 is a cut. */
  transitionS: number
  /** The deck moves on from this slide by itself after this long, seconds. */
  autoAdvanceS?: number
}

export interface Plan {
  deck: DeckInfo
  /** Folder-safe name for this show's files. */
  slug: string
  cues: Cue[]
  /** Things the user should know about the result. */
  notes: string[]
}

export const EXT: Record<Codec, string> = { h264: 'mp4', prores: 'mov', dxv: 'mov' }

/** Letters, digits, dashes: names that every app, file system and zip tool accepts. */
export function slugify(s: string, max = 40): string {
  return s
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^A-Za-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, max)
    .replace(/-+$/, '')
}

function transitionFor(s: SlideInfo, o: Options): number {
  if (o.transition === 'cut') return 0
  if (o.transition === 'fade') return o.transitionSeconds
  return s.transition.type === 'none' || s.transition.type === 'cut' ? 0 : s.transition.durationMs / 1000
}

export function makePlan(deck: DeckInfo, o: Options): Plan {
  const slug = slugify(deck.name) || 'deck'
  const notes: string[] = []
  const slides = deck.slides.filter((s) => o.includeHidden || !s.hidden)
  if (!slides.length) throw new Error('Every slide is hidden. Turn on "Hidden slides" to export them.')
  const skipped = deck.slides.length - slides.length
  if (skipped) notes.push(`${skipped} hidden slide${skipped > 1 ? 's' : ''} left out.`)

  const width = String(slides.length).length < 2 ? 2 : String(slides.length).length
  const cues = slides.map((slide, i): Cue => {
    const n = i + 1
    const kind = o.mode === 'video' ? 'video' : o.mode === 'still' ? 'still' : slide.animated || slide.media ? 'video' : 'still'
    const title = slugify(slide.title, 32)
    const ext = kind === 'still' ? 'png' : EXT[o.codec]
    const file = `${slug}-${String(n).padStart(width, '0')}${title ? `-${title}` : ''}.${ext}`
    return {
      n,
      slide,
      kind,
      file,
      name: `${n} ${slide.title || `Slide ${slide.number}`}`.slice(0, 80),
      transitionS: transitionFor(slide, o),
      autoAdvanceS: slide.advanceAfterMs != null ? Math.max(0.5, slide.advanceAfterMs / 1000) : undefined,
    }
  })

  const moving = cues.filter((c) => c.slide.animated && c.kind === 'still')
  if (moving.length) notes.push(`${moving.length} slide${moving.length > 1 ? 's have' : ' has'} builds but ${moving.length > 1 ? 'are' : 'is'} exported as a still of the finished slide.`)
  const types = new Set(cues.map((c) => c.slide.transition.type).filter((t) => t !== 'none' && t !== 'fade' && t !== 'cut'))
  if (o.transition === 'deck' && types.size) notes.push(`The deck's ${[...types].join(', ')} transitions become dissolves of the same length.`)
  return { deck, slug, cues, notes }
}
