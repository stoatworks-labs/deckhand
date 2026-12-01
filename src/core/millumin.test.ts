import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { readBplist, writeBplist, type PValue } from './bplist.ts'
import { parseDeck } from './deck.ts'
import { Archive, type Obj, type Uid } from './keyed.ts'
import { DEFAULTS, makePlan } from './plan.ts'
import { milluminProject } from './writers/millumin.ts'
import template from './writers/templates/millumin.json' with { type: 'json' }

const deck = parseDeck(new Uint8Array(readFileSync(new URL('../../test/fixtures/sample.pptx', import.meta.url))), 'sample')
const frame = { width: 1920, height: 1080, fps: 30 }

describe('binary plist', () => {
  it('round-trips every type, including non-ASCII text, big integers and NaN', () => {
    const v: PValue = {
      s: 'plain',
      u: 'Café ✓',
      long: 'x'.repeat(300),
      i: [0, 255, 256, 65536, 2 ** 40, -1],
      r: [{ $real: 0.5 }, { $real: 1 }, { $real: 'nan' }, { $real: '-inf' }],
      b: [true, false],
      ref: { $uid: 300 },
      d: { $data: 'AAEC' },
      t: { $date: 12.5 },
      nested: { a: [] as PValue[] },
    }
    expect(readBplist(writeBplist(v))).toEqual(v)
  })
  it('writes the template back as it read it', () => {
    const t = template as unknown as PValue
    expect(readBplist(writeBplist(t))).toEqual(t)
  })
})

describe('Millumin project', () => {
  const plan = makePlan(deck, { ...DEFAULTS, outDir: '/out' })
  const { bytes, notes } = milluminProject({ plan, mediaDir: '/out/sample/media', projectDir: '/out/sample', frame, durations: new Map([[1, 5.03], [2, 5.03]]), now: 1_800_000_000 })
  const a = new Archive(readBplist(bytes) as Obj)
  const board = a.get(a.get(a.root).currentBoard as Uid)
  const columns = a.items(board.columns)
  const cell = (c: Uid) => a.mapPairs(a.get(c).mediasPerLayer)[0][1]

  it('has one titled column per cue, on one layer', () => {
    expect(columns.map((c) => a.text(a.get(c).title))).toEqual(plan.cues.map((c) => c.name))
    const layers = new Set(columns.map((c) => a.mapPairs(a.get(c).mediasPerLayer)[0][0].$uid))
    expect(layers.size).toBe(1)
  })
  it('freezes clips on their last frame and holds stills', () => {
    expect(columns.map((c) => a.cls(cell(c)))).toEqual(['FCMovieMedia', 'FCMovieMedia', 'FCImageMedia', 'FCImageMedia'])
    expect(a.get(cell(columns[0])).loopMode).toBe(1)
    expect(a.get(cell(columns[0])).selectionEndPoint).toEqual({ $real: 5030 })
  })
  it('points every media at its file by absolute path, held as a string object', () => {
    const paths = columns.map((c) => a.text(a.get(a.get(cell(c)).source as Uid).identifier))
    expect(paths).toEqual(plan.cues.map((c) => `/out/sample/media/${c.file}`))
  })
  it('dissolves into each column for the cue transition and keeps the notes', () => {
    expect(columns.map((c) => (a.get(a.get(c).mainTransition as Uid).transitionTime as { $real: number }).$real)).toEqual([1000, 1000, 1000, 750])
    expect(a.text(a.get(columns[3]).notes)).toBe('Speaker note for five')
  })
  it('auto-follows a clip the deck moves on from by itself', () => {
    const timed = structuredClone(deck)
    timed.slides[0].advanceAfterMs = 4000
    const p = makePlan(timed, { ...DEFAULTS, outDir: '/out' })
    const b = new Archive(readBplist(milluminProject({ plan: p, mediaDir: '/m', projectDir: '/', frame, durations: new Map() }).bytes) as Obj)
    const first = b.items(b.get(b.get(b.root).currentBoard as Uid).columns)[0]
    expect(b.get(b.mapPairs(b.get(first).mediasPerLayer)[0][1]).loopMode).toBe(3)
  })
  it('says what Millumin leaves to the user', () => {
    expect(notes.join(' ')).toMatch(/no output set up/)
    expect(notes.join(' ')).toMatch(/still that moves on by itself/)
  })
  it('carries nothing of the Mac the template came from', () => {
    const strings = a.objs.filter((o): o is string => typeof o === 'string')
    expect(strings.filter((s) => /\/Users\/|\.local\b/i.test(s))).toEqual([])
  })
})
