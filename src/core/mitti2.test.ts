import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { readBplist, type PValue } from './bplist.ts'
import { parseDeck } from './deck.ts'
import { DEFAULTS, makePlan, type Cue } from './plan.ts'
import { cmtime, MAX_CUES, mitti2Projects } from './writers/mitti2.ts'

const deck = parseDeck(new Uint8Array(readFileSync(new URL('../../test/fixtures/sample.pptx', import.meta.url))), 'sample')
type Dict = Record<string, PValue>

/** Undo a keyed archive of plain values, as NSKeyedUnarchiver would. */
function unarchive(bytes: Uint8Array): { root: Dict; classes: string[] } {
  const top = readBplist(bytes) as Dict
  expect(top.$archiver).toBe('NSKeyedArchiver')
  const objs = top.$objects as PValue[]
  const classes: string[] = []
  const val = (ref: PValue): PValue => {
    const o = objs[(ref as { $uid: number }).$uid]
    if (o && typeof o === 'object' && '$class' in o) {
      const c = objs[((o as Dict).$class as { $uid: number }).$uid] as Dict
      classes.push(c.$classname as string)
      const vals = ((o as Dict)['NS.objects'] as PValue[]).map(val)
      if (!('NS.keys' in o)) return vals
      const keys = ((o as Dict)['NS.keys'] as PValue[]).map(val) as string[]
      return Object.fromEntries(keys.map((k, i) => [k, vals[i]]))
    }
    return o
  }
  return { root: val((top.$top as Dict).root) as Dict, classes }
}

const bytesOf = (v: PValue) => Uint8Array.from(atob((v as { $data: string }).$data), (c) => c.charCodeAt(0))

describe('Mitti 2 project', () => {
  const plan = makePlan(deck, { ...DEFAULTS, outDir: '/out' })
  let n = 0
  const { projects, notes } = mitti2Projects({ plan, mediaDir: '/out/sample/media', durations: new Map([[1, 5.03], [2, 5.03]]), uuid: () => `U${++n}` })
  const { root, classes } = unarchive(projects.get(plan.slug)!)
  const cues = root.playlistData as Record<string, Dict>

  it('is one project with the root a mutable dictionary', () => {
    expect([...projects.keys()]).toEqual([plan.slug])
    expect(classes[0]).toBe('NSMutableDictionary')
    expect(Object.keys(root).sort()).toEqual(['atemIntegrationSettings', 'ndiIntegrationSettings', 'playlistData', 'preferences', 'videoOutputSettings'])
  })
  it('has a cue per slide, in order, pointing at its file', () => {
    expect(Object.keys(cues)).toEqual(plan.cues.map((_, i) => String(i + 1)))
    plan.cues.forEach((c, i) => {
      const q = cues[String(i + 1)]
      expect(q.index).toBe(i + 1)
      expect(q.mediaPath).toBe(`/out/sample/media/${c.file}`)
      expect(q.displayTitle).toBe(c.name)
      expect(q.mediaType).toBe(c.kind === 'still' ? 4 : 0)
    })
    expect(new Set(Object.values(cues).map((q) => q.uid)).size).toBe(plan.cues.length)
  })
  it('holds a slide that waits for a click and plays through one that moves on by itself', () => {
    plan.cues.forEach((c: Cue, i) => {
      const q = cues[String(i + 1)]
      expect(q.isLooping).toBe(false)
      expect(q.stopatend).toBe(c.autoAdvanceS == null)
    })
    const timed = plan.cues.findIndex((c) => c.autoAdvanceS != null)
    expect(timed).toBeGreaterThanOrEqual(0)
    expect(cues[String(timed + 1)].duration).toEqual({ $real: plan.cues[timed].autoAdvanceS })
  })
  it('dissolves on GO project-wide, and never sets a cue\'s own transition on a hold', () => {
    const prefs = root.preferences as Dict
    expect(prefs.globalTransitionButton).toBe(true)
    expect(typeof prefs.defaultTransitionDurationPopup).toBe('string')
    plan.cues.forEach((_, i) => {
      const q = cues[String(i + 1)]
      if (q.stopatend) expect(q.transition).toBe(false)
      else expect(q.transition).toBe((plan.cues[i + 1]?.transitionS ?? 0) > 0)
    })
    expect(notes.join(' ')).toMatch(/Mitti 2/)
  })
  it('carries the speaker notes', () => {
    const i = plan.cues.findIndex((c) => c.slide.notes)
    expect(cues[String(i + 1)].cuenotes).toBe('Speaker note for five')
  })
  it('writes CMTime as Mitti does', () => {
    expect(bytesOf(cmtime(1))).toEqual(Uint8Array.from([88, 2, 0, 0, 0, 0, 0, 0, 88, 2, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]))
  })
  it('splits a long show into projects', () => {
    const many = { ...plan, cues: Array.from({ length: MAX_CUES + 1 }, (_, i) => ({ ...plan.cues[2], n: i + 1 })) }
    const r = mitti2Projects({ plan: many, mediaDir: '/m', durations: new Map() })
    expect([...r.projects.keys()]).toEqual([`${plan.slug} 1 of 2`, `${plan.slug} 2 of 2`])
  })
})
