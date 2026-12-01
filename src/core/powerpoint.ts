// PowerPoint draws every slide: its own movie export ("save as movie" over
// AppleScript) renders builds, animations and embedded video exactly as a
// slide show would. Measured on PowerPoint for Mac 16.112.3:
//
// - The export is asynchronous: the save returns at once and the file fills in
//   afterwards, so we wait for it to stop growing and for ffprobe to read it.
// - Hidden slides are left out of the movie. So the deck is opened once, and
//   for each slide every other slide is hidden, its transition taken off (the
//   media server does the transition) and its "advance after" set to the clip
//   length; the movie is then that one slide, from its first frame.
// - The frame is always 1920 × 1080: the movie settings' frame size can't be
//   set from a script (-10006). ffmpeg scales to the size asked for.
// - PowerPoint is sandboxed. It can open and write files in its own container
//   without asking, so the deck is copied in there and the movies come out
//   there too; the pipeline moves them on.

import { basename, join, type Host } from './host.ts'

export function workRoot(home: string): string {
  return join(home, 'Library/Containers/com.microsoft.Powerpoint/Data/Documents/deckhand')
}

const OPEN = `on run argv
	set deckPath to item 1 of argv
	tell application "Microsoft PowerPoint"
		open (POSIX file deckPath)
		return count of slides of presentation (item 2 of argv)
	end tell
end run`

const RENDER = `on run argv
	set deckName to item 1 of argv
	set keep to (item 2 of argv) as integer
	set outPath to item 3 of argv
	set holdSecs to (item 4 of argv) as real
	tell application "Microsoft PowerPoint"
		set p to presentation deckName
		set n to count of slides of p
		repeat with k from 1 to n
			set t to slide show transition of slide k of p
			if k is keep then
				set hidden of t to false
				set entry effect of t to entry effect none
				set advance on click of t to false
				set advance on time of t to true
				set advance time of t to holdSecs
			else
				set hidden of t to true
			end if
		end repeat
		save p in (POSIX file outPath) as save as movie
	end tell
end run`

const RUNNING = `return application id "com.microsoft.Powerpoint" is running`

// Quit only if deckhand started PowerPoint and nothing else is open in it.
const CLOSE = `on run argv
	tell application "Microsoft PowerPoint"
		close presentation (item 1 of argv) saving no
		if (item 2 of argv) is "quit" and (count of presentations) is 0 then quit
	end tell
end run`

async function osa(host: Host, script: string, args: string[]): Promise<string> {
  const r = await host.run('osascript', ['-', ...args], script)
  if (r.code !== 0) throw new Error(`PowerPoint: ${r.stderr.trim() || `osascript exited ${r.code}`}`)
  return r.stdout.trim()
}

/** Seconds of video ffprobe can read in the file, or null if it can't yet. */
export async function probeDuration(host: Host, path: string): Promise<number | null> {
  const r = await host.run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', path])
  const d = Number(r.stdout.trim())
  return r.code === 0 && Number.isFinite(d) && d > 0 ? d : null
}

/** An open copy of a deck in PowerPoint, ready to render slide by slide. */
export class Session {
  private host: Host
  readonly dir: string
  readonly name: string
  readonly slideCount: number
  private startedPowerPoint: boolean

  private constructor(host: Host, dir: string, name: string, slideCount: number, startedPowerPoint: boolean) {
    this.host = host
    this.dir = dir
    this.name = name
    this.slideCount = slideCount
    this.startedPowerPoint = startedPowerPoint
  }

  /** Copy the deck into PowerPoint's container and open it there. */
  static async open(host: Host, deckPath: string, job: string): Promise<Session> {
    const dir = join(workRoot(await host.home()), job)
    await host.mkdir(dir)
    // A name of its own, so it can't clash with a deck the user has open.
    const name = `deckhand-${job}.pptx`
    const copy = join(dir, name)
    await host.copyFile(deckPath, copy)
    const running = (await osa(host, RUNNING, [])) === 'true'
    const count = Number(await osa(host, OPEN, [copy, name]))
    return new Session(host, dir, name, count, !running)
  }

  /** Render one slide (1-based) to a movie in the work folder; resolves when the file is complete. */
  async render(slide: number, seconds: number, timeoutMs = 180_000): Promise<string> {
    const out = join(this.dir, `slide-${slide}.mov`)
    await osa(this.host, RENDER, [this.name, String(slide), out, seconds.toFixed(2)])
    const start = Date.now()
    let last = -1
    let steady = 0
    while (Date.now() - start < timeoutMs) {
      await this.host.sleep(400)
      const size = await this.host.size(out)
      if (size && size === last) {
        if (++steady >= 2 && (await probeDuration(this.host, out))) return out
      } else {
        steady = 0
      }
      last = size ?? -1
    }
    throw new Error(`PowerPoint didn't finish slide ${slide}'s movie in ${Math.round(timeoutMs / 1000)} s (${basename(out)}).`)
  }

  async close(): Promise<void> {
    try {
      await osa(this.host, CLOSE, [this.name, this.startedPowerPoint ? 'quit' : 'stay'])
    } finally {
      await this.host.removeDir(this.dir)
    }
  }
}
