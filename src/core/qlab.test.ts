import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { parseDeck } from './deck.ts'
import { DEFAULTS, makePlan } from './plan.ts'
import { asString, qlabScript, TOP_LAYER } from './writers/qlab.ts'

const deck = parseDeck(new Uint8Array(readFileSync(new URL('../../test/fixtures/sample.pptx', import.meta.url))), 'sample')

describe('QLab build script', () => {
  const plan = makePlan(deck, { ...DEFAULTS, outDir: '/out' })
  const { name, script, notes } = qlabScript({ plan, mediaDir: '/out/sample/media', showDir: '/out/sample', durations: new Map([[1, 5.03], [2, 5.03]]) })
  const blocks = script.split('make type "Video"').slice(1)

  it('escapes AppleScript strings', () => {
    expect(asString('a "b" \\ c\nd')).toBe('"a \\"b\\" \\\\ c\\nd"')
  })
  it('makes one Video cue per slide, numbered and named, with its file and notes', () => {
    expect(name).toBe('sample (build in QLab).applescript')
    expect(blocks).toHaveLength(plan.cues.length)
    plan.cues.forEach((c, i) => {
      expect(blocks[i]).toContain(`POSIX file "/out/sample/media/${c.file}"`)
      expect(blocks[i]).toContain(`set q number of q to "${c.n}"`)
      expect(blocks[i]).toContain(`set q name of q to ${asString(c.name)}`)
    })
    expect(script).toContain('set notes of q to "Speaker note for five"')
    expect(script).toContain('\\"now\\"')
  })
  it('steps each cue a layer down and fades out the one before over its transition', () => {
    plan.cues.forEach((c, i) => {
      expect(blocks[i]).toContain(`set layer of q to ${TOP_LAYER - i}`)
      expect(blocks[i]).toContain(`set fade and stop others of q to ${i === 0 ? 0 : 1}`)
      if (i > 0) expect(blocks[i]).toContain(`set fade and stop others time of q to ${c.transitionS}`)
    })
  })
  it('holds clips, and auto-continues only slides that move on by themselves', () => {
    plan.cues.forEach((c, i) => {
      expect(blocks[i].includes('hold at end of q to true')).toBe(c.kind === 'video')
      expect(blocks[i].includes('auto_continue')).toBe(c.autoAdvanceS != null)
    })
  })
  it('refuses a workspace with cues, saves beside itself, and tells the user how to run it', () => {
    expect(script).toMatch(/count of cues of current cue list\) > 0 then error/)
    expect(script).toContain('save in POSIX file "/out/sample/sample.qlab5"')
    expect(notes.join(' ')).toMatch(/New Workspace/)
  })
})
