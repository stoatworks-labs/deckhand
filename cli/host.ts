// The Host over node, for the CLI.

import { spawn } from 'node:child_process'
import { copyFile, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import type { Host, RunResult } from '../src/core/host.ts'

export const nodeHost: Host = {
  async home() {
    return homedir()
  },
  run(program, args, stdin) {
    return new Promise<RunResult>((resolve, reject) => {
      const p = spawn(program, args, { stdio: ['pipe', 'pipe', 'pipe'] })
      let stdout = ''
      let stderr = ''
      p.stdout.on('data', (d) => (stdout += d))
      p.stderr.on('data', (d) => (stderr += d))
      p.on('error', reject)
      p.on('close', (code) => resolve({ code: code ?? -1, stdout, stderr }))
      p.stdin.end(stdin ?? '')
    })
  },
  async readFile(path) {
    return new Uint8Array(await readFile(path))
  },
  async writeFile(path, data) {
    await writeFile(path, data)
  },
  async mkdir(path) {
    await mkdir(path, { recursive: true })
  },
  async copyFile(from, to) {
    await copyFile(from, to)
  },
  async removeDir(path) {
    if (!path.includes('/deckhand/')) throw new Error(`Refusing to remove ${path}: not a deckhand work folder.`)
    await rm(path, { recursive: true, force: true })
  },
  async size(path) {
    try {
      return (await stat(path)).size
    } catch {
      return null
    }
  },
  async exists(path) {
    try {
      await stat(path)
      return true
    } catch {
      return false
    }
  },
  sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
}
