// The Host over deckhand's Rust commands (src-tauri/src/lib.rs).

import { invoke } from '@tauri-apps/api/core'
import type { Host, RunResult } from '../core/host.ts'

const enc = new TextEncoder()

export const tauriHost: Host = {
  home: () => invoke<string>('home'),
  run: (program, args, stdin) => invoke<RunResult>('run_tool', { program, args, stdin: stdin ?? null }),
  async readFile(path) {
    return new Uint8Array(await invoke<ArrayBuffer>('read_file', { path }))
  },
  async writeFile(path, data) {
    const bytes = typeof data === 'string' ? enc.encode(data) : data
    await invoke('write_file', { path, data: Array.from(bytes) })
  },
  mkdir: (path) => invoke('mkdir', { path }),
  copyFile: (from, to) => invoke('copy_file', { from, to }),
  removeDir: (path) => invoke('remove_dir', { path }),
  size: (path) => invoke<number | null>('size', { path }),
  exists: (path) => invoke<boolean>('exists', { path }),
  sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
}
