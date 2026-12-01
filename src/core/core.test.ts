import { readFileSync } from 'node:fs'
import { DOMParser } from '@xmldom/xmldom'
import { describe, expect, it } from 'vitest'
import { parseDeck } from './deck.ts'
import { videoArgs, stillArgs } from './encode.ts'
import { csv } from './pipeline.ts'
import { DEFAULTS, makePlan, slugify, type Options } from './plan.ts'
import { arenaComposition, layerTransition } from './writers/arena.ts'
import { fileUri, mitti3Project, needsHold } from './writers/mitti3.ts'
import { columnLabel, MAX_COLUMNS, showmotionGrids } from './writers/showmotion.ts'

const deck = parseDeck(new Uint8Array(readFileSync(new URL('../../test/fixtures/sample.pptx', import.meta.url))), 'sample')
const opts = (o: Partial<Options> = {}): Options => ({ ...DEFAULTS, outDir: '/out', ...o })
const frame = { width: 1920, height: 1080, fps: 30 }
const mediaDir = '/out/sample/media'

describe('parseDeck', () => {
  it('reads slides in show order with their builds, transitions and flags', () => {
    expect([deck.width, deck.height]).toEqual([12192000, 6858000]) // EMU, 16:9
    expect(deck.slides.map((s) => s.number)).toEqual([1, 2, 3, 4, 5])
    expect(deck.slides.map((s) => s.animated)).toEqual([true, true, false, false, false])
    expect(deck.slides.map((s) => s.hidden)).toEqual([false, false, false, true, false])
    expect(deck.slides[0].transition).toEqual({ type: 'fade', durationMs: 1000 })
    expect(deck.slides[3].transition.type).toBe('none')
  })
  it('takes the title placeholder, notes and advance-after time', () => {
    const s5 = deck.slides[4]
    expect(s5.title).toBe('Q&A <live> "now"')
    expect(s5.notes).toBe('Speaker note for five')
    expect(s5.transition).toEqual({ type: 'push', durationMs: 750 })
    expect(s5.advanceAfterMs).toBe(3000)
  })
  it('falls back to the first text for a slide without a title', () => {
    expect(deck.slides[0].title).toBe('Static')
  })
})

describe('makePlan', () => {
  it('makes clips of moving slides and stills of the rest, leaving hidden slides out', () => {
    const p = makePlan(deck, opts())
    expect(p.cues.map((c) => [c.slide.number, c.kind])).toEqual([[1, 'video'], [2, 'video'], [3, 'still'], [5, 'still']])
    expect(p.cues.map((c) => c.file)).toEqual(['sample-01-Static.mp4', 'sample-02-Slide-2.mp4', 'sample-03-Slide-3-no-builds.png', 'sample-04-Q-A-live-now.png'])
    expect(p.cues[3].autoAdvanceS).toBe(3)
    expect(p.notes).toContain('1 hidden slide left out.')
  })
  it('follows the mode, codec and transition choices', () => {
    const p = makePlan(deck, opts({ mode: 'video', codec: 'prores', transition: 'fade', transitionSeconds: 0.4, includeHidden: true }))
    expect(p.cues).toHaveLength(5)
    expect(p.cues.every((c) => c.kind === 'video' && c.file.endsWith('.mov') && c.transitionS === 0.4)).toBe(true)
    expect(makePlan(deck, opts({ transition: 'cut' })).cues.every((c) => c.transitionS === 0)).toBe(true)
  })
  it('says when builds are flattened into a still', () => {
    expect(makePlan(deck, opts({ mode: 'still' })).notes.join(' ')).toMatch(/2 slides have builds/)
  })
  it('refuses a deck whose slides are all hidden', () => {
    const allHidden = { ...deck, slides: deck.slides.map((s) => ({ ...s, hidden: true })) }
    expect(() => makePlan(allHidden, opts())).toThrow(/hidden/)
  })
  it('slugifies to names every tool accepts', () => {
    expect(slugify('Café — Q&A: «Results»')).toBe('Cafe-Q-A-Results')
    expect(slugify('***')).toBe('')
  })
})

describe('encode', () => {
  it('scales into the frame with letterboxing and maps audio when there is some', () => {
    const a = videoArgs('/in.mov', '/out.mp4', 'h264', frame)
    expect(a.join(' ')).toMatch(/scale=1920:1080:force_original_aspect_ratio=decrease/)
    expect(a).toContain('0:a?')
    expect(a.at(-1)).toBe('/out.mp4')
    expect(stillArgs('/in.mov', '/s.png', frame)).toContain('-sseof')
  })
})

describe('Arena composition', () => {
  const plan = makePlan(deck, opts())
  const { xml, notes } = arenaComposition({ plan, mediaDir, frame, durations: new Map([[1, 5.03], [2, 5.03]]) }, 1000)
  const doc = new DOMParser().parseFromString(xml, 'text/xml')
  const ranges = (name: string) => Array.from(doc.getElementsByTagName('ParamRange')).filter((p) => p.getAttribute('name') === name)

  it('is well-formed XML with one column and one clip per cue', () => {
    expect(doc.getElementsByTagName('parsererror')).toHaveLength(0)
    expect(doc.getElementsByTagName('Column')).toHaveLength(4)
    expect(doc.documentElement?.getAttribute('numColumns')).toBe('4')
  })
  it('points every clip at its file by absolute path', () => {
    const files = Array.from(doc.getElementsByTagName('VideoFormatReaderSource')).map((e) => e.getAttribute('fileName'))
    expect(files).toEqual(plan.cues.map((c) => `${mediaDir}/${c.file}`))
  })
  it('escapes slide titles', () => {
    expect(xml).toContain('4 Q&amp;A &lt;live&gt; &quot;now&quot;')
  })
  it('uses the most common transition for the layer and says so', () => {
    expect(layerTransition(plan.cues)).toBe(1)
    expect(notes.join(' ')).toMatch(/one transition per layer/)
    expect(ranges('Opacity').map((p) => p.getAttribute('value'))).toContain('1')
  })
})

describe('Mitti 3 project', () => {
  const plan = makePlan(deck, opts())
  let n = 0
  const files = mitti3Project({ plan, mediaDir, holdFile: 'sample-hold.png', frame, durations: new Map([[1, 5], [2, 5]]), uuid: () => `ID-${++n}` })
  const items = JSON.parse(files.get('State/Project.json')!).playlist.items

  it('writes the four package files', () => {
    expect([...files.keys()].sort()).toEqual(['State/AppSettings.json', 'State/KeyboardShortcutProfile.json', 'State/Manifest.json', 'State/Project.json'])
    expect(JSON.parse(files.get('State/AppSettings.json')!).outputs.canvasSize).toEqual({ width: 1920, height: 1080 })
  })
  it('holds a dissolving clip with a group of clip + clear still', () => {
    expect(needsHold(plan)).toBe(true)
    const g = items[0]
    expect(g.kind).toBe('group')
    expect(g.playback.transition).toEqual({ durationSeconds: 1, enabled: true, style: 'dissolve' })
    expect(g.children.map((c: { kind: string }) => c.kind)).toEqual(['movie', 'still'])
    expect(g.children[0].playback.pauseAtEnd).toBe(true)
    expect(g.children[0].playback.transition.enabled).toBe(false)
    expect(g.children[1].source.resource.uri).toBe('file:///out/sample/media/sample-hold.png')
  })
  it('loops a still until GO, and lets a timed slide run out', () => {
    expect(items[2].kind).toBe('still')
    expect(items[2].playback.loop.enabled).toBe(true)
    expect(items[3].playback.loop.enabled).toBe(false)
    expect(items[3].playback.lastKnownDurationSeconds).toBe(3)
    expect(items[3].notes).toBe('Speaker note for five')
  })
  it('uses a plain movie cue with pause-at-end when there is no dissolve', () => {
    const cut = makePlan(deck, opts({ transition: 'cut' }))
    const its = JSON.parse(mitti3Project({ plan: cut, mediaDir, holdFile: 'h.png', frame, durations: new Map() }).get('State/Project.json')!).playlist.items
    expect(needsHold(cut)).toBe(false)
    expect(its[0].kind).toBe('movie')
    expect(its[0].playback.pauseAtEnd).toBe(true)
  })
  it('percent-encodes file URIs', () => {
    expect(fileUri('/a b/c#d.mp4')).toBe('file:///a%20b/c%23d.mp4')
  })
})

describe('Showmotion grid', () => {
  it('makes one column per cue with video cells that hold and image cells for stills', () => {
    const plan = makePlan(deck, opts())
    const { grids } = showmotionGrids({ plan, frame })
    const g = JSON.parse(grids.get('sample')!)
    expect(g.id).toBe('sample')
    expect(g.columns).toBe(4)
    expect(g.column_ids.every((id: string) => /^[A-Za-z0-9_-]+$/.test(id))).toBe(true)
    const slots = g.layers[0].slots
    expect(slots[0].source).toEqual({ type: 'video', video_id: 'sample-01-Static.mp4' })
    expect(slots[0].video_playback_mode).toBe('hold')
    expect(slots[2].source).toEqual({ type: 'image', image_id: 'sample-03-Slide-3-no-builds.png' })
  })
  it(`splits a show of more than ${MAX_COLUMNS} cues into several grids`, () => {
    const many = { ...deck, slides: Array.from({ length: 130 }, (_, i) => ({ ...deck.slides[2], number: i + 1 })) }
    const { grids, notes } = showmotionGrids({ plan: makePlan(many, opts()), frame })
    expect([...grids.keys()]).toEqual(['sample 1 of 3', 'sample 2 of 3', 'sample 3 of 3'])
    expect(notes[0]).toMatch(/3 grids/)
  })
  it('keeps column labels to the characters Showmotion allows', () => {
    expect(columnLabel('4 Q&A <live>')).toBe('4_Q_A_live')
  })
})

describe('cue list CSV', () => {
  it('quotes every field', () => {
    const text = csv(makePlan(deck, opts()))
    expect(text.split('\r\n')[4]).toBe('"4","5","Q&A <live> ""now""","sample-04-Q-A-live-now.png","still","0.75","3","Speaker note for five"')
  })
})
