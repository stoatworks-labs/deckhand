// What the pipeline needs from the machine it runs on. Two hosts implement it:
// the Tauri app (src/app/host.ts, over the Rust commands) and the CLI
// (cli/host.ts, over node). The core never touches a process or a file itself,
// so everything in src/core runs the same in both and under vitest.

export interface RunResult {
  code: number
  stdout: string
  stderr: string
}

export interface Host {
  /** The user's home folder, absolute, no trailing slash. */
  home(): Promise<string>
  /** Run one of the tools deckhand drives: osascript, ffmpeg or ffprobe. */
  run(program: 'osascript' | 'ffmpeg' | 'ffprobe', args: string[], stdin?: string): Promise<RunResult>
  readFile(path: string): Promise<Uint8Array>
  writeFile(path: string, data: Uint8Array | string): Promise<void>
  /** mkdir -p */
  mkdir(path: string): Promise<void>
  copyFile(from: string, to: string): Promise<void>
  /** Delete a folder and everything in it (deckhand's own work folders only). */
  removeDir(path: string): Promise<void>
  /** Size in bytes, or null when there is no such file. */
  size(path: string): Promise<number | null>
  exists(path: string): Promise<boolean>
  sleep(ms: number): Promise<void>
}

export function join(...parts: string[]): string {
  return parts
    .filter(Boolean)
    .map((p, i) => (i === 0 ? p.replace(/\/+$/, '') : p.replace(/^\/+|\/+$/g, '')))
    .join('/')
}

export function basename(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1)
}
