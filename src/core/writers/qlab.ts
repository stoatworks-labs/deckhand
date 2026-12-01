// QLab 5: an AppleScript that builds the show in a new, empty workspace and
// saves it as <deck>.qlab5 beside itself.
//
// A .qlab5 is an NSKeyedArchiver of QLab's own classes, full of cycles, so it
// isn't written offline; and QLab's dictionary has no way to make a workspace
// (the standard `make` is commented out of its sdef). So the user makes one
// (File ▸ New Workspace) and runs the script, which refuses a workspace that
// already has cues in it.
//
// One Video cue per slide, in the main cue list (QLab 5.5):
// - hold at end: the last frame stays up until the next GO. A still holds anyway.
// - fade and stop others = peers (1) over the slide's transition: GO fades the
//   cue before out and stops it. Each cue is one layer BELOW the one before, so
//   the slide fading out is on top of the new one: that is the dissolve (a new
//   cue on top at full opacity would hide it: a cut). Layers run down from 999.
// - A slide that moves on by itself: auto-continue after its time.
// - Speaker notes become the cue's notes.

import type { Cue, Plan } from '../plan.ts'
import { join } from '../host.ts'

export const TOP_LAYER = 999
const PEERS = 1

export interface QlabInput {
  plan: Plan
  mediaDir: string
  /** Folder the .qlab5 is saved into. */
  showDir: string
  durations: Map<number, number>
}

/** An AppleScript string literal. */
export function asString(s: string): string {
  return '"' + s.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r\n?|\n/g, '\\n').replace(/\t/g, '\\t') + '"'
}

const num = (x: number) => String(Math.round(x * 1000) / 1000)

function cue(c: Cue, i: number, input: QlabInput): string {
  const auto = c.autoAdvanceS
  const lines = [
    `make type "Video"`,
    `set q to last item of (selected as list)`,
    `set file target of q to POSIX file ${asString(join(input.mediaDir, c.file))}`,
    `set q number of q to ${asString(String(c.n))}`,
    `set q name of q to ${asString(c.name)}`,
    `set notes of q to ${asString(c.slide.notes)}`,
    `set layer of q to ${TOP_LAYER - i}`,
    `set fade and stop others of q to ${i === 0 ? 0 : PEERS}`,
    `set fade and stop others time of q to ${num(i === 0 ? 0 : c.transitionS)}`,
  ]
  if (c.kind === 'video') lines.push('set hold at end of q to true')
  if (auto != null) {
    const wait = c.kind === 'video' ? Math.max(auto, input.durations.get(c.n) ?? auto) : auto
    lines.push(`set post wait of q to ${num(wait)}`, 'set continue mode of q to auto_continue')
  }
  return lines.map((l) => '      ' + l).join('\n')
}

/** Script file name → its text, and notes for the user. */
export function qlabScript(input: QlabInput): { name: string; script: string; notes: string[] } {
  const { plan } = input
  const notes: string[] = []
  if (plan.cues.length > TOP_LAYER) notes.push(`QLab has ${TOP_LAYER} layers to step down through; cues past that share the bottom layer and cut.`)
  notes.push(`QLab: make a new workspace (File ▸ New Workspace), then run "${plan.slug} (build in QLab).applescript". Patch the video stage to your output afterwards.`)
  const save = join(input.showDir, `${plan.slug}.qlab5`)
  const body = plan.cues.map((c, i) => cue(c, Math.min(i, TOP_LAYER), input)).join('\n\n')
  const script = `-- Made by deckhand from ${plan.deck.name}: ${plan.cues.length} cues.
-- Make a new, empty QLab 5 workspace (File > New Workspace), then run this:
--   osascript ${asString(`${plan.slug} (build in QLab).applescript`).replace(/^"|"$/g, "'")}
-- It builds the show and saves it as ${plan.slug}.qlab5 beside this file.

tell application id "com.figure53.QLab.5"
  if (count of workspaces) is 0 then error "Open a new, empty QLab 5 workspace first (File > New Workspace)."
  tell front workspace
    if (count of cues of current cue list) > 0 then error "The workspace in front already has cues. Make a new, empty one (File > New Workspace) and run this again."
    set q name of current cue list to ${asString(plan.deck.name)}

${body}

    set playback position of current cue list to first cue of current cue list
    save in POSIX file ${asString(save)}
  end tell
end tell
return ${plan.cues.length}
`
  return { name: `${plan.slug} (build in QLab).applescript`, script, notes }
}
