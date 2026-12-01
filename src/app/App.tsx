// One window: pick a deck, see its cues, choose targets and settings, export.

import { open } from '@tauri-apps/plugin-dialog'
import { revealItemInDir } from '@tauri-apps/plugin-opener'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { DeckInfo } from '../core/deck.ts'
import { join } from '../core/host.ts'
import { exportShow, readDeck, type Progress, type Result } from '../core/pipeline.ts'
import { DEFAULTS, makePlan, type Codec, type Mode, type Options, type TransitionChoice } from '../core/plan.ts'
import { tauriHost } from './host.ts'

type Settings = Omit<Options, 'outDir'> & { outDir: string }

const KEY = 'deckhand.settings.v1'
const SIZES = ['1920x1080', '3840x2160', '1280x720', '1080x1920']

function loadSettings(): Settings {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? '{}')
    return { ...DEFAULTS, outDir: '', ...saved }
  } catch {
    return { ...DEFAULTS, outDir: '' }
  }
}

export function App() {
  const [s, setS] = useState<Settings>(loadSettings)
  const [deckPath, setDeckPath] = useState('')
  const [deck, setDeck] = useState<DeckInfo | null>(null)
  const [error, setError] = useState('')
  const [progress, setProgress] = useState<Progress | null>(null)
  const [log, setLog] = useState<string[]>([])
  const [result, setResult] = useState<Result | null>(null)
  const abort = useRef<AbortController | null>(null)
  const exportPanel = useRef<HTMLElement | null>(null)
  const busy = progress != null && progress.fraction < 1 && abort.current != null

  const set = <K extends keyof Settings>(k: K, v: Settings[K]) => setS((o) => ({ ...o, [k]: v }))

  useEffect(() => {
    try {
      localStorage.setItem(KEY, JSON.stringify(s))
    } catch {
      /* settings just aren't remembered */
    }
  }, [s])

  useEffect(() => {
    if (!s.outDir) tauriHost.home().then((h) => set('outDir', join(h, 'Movies/deckhand')))
  }, [s.outDir])

  const plan = useMemo(() => {
    if (!deck) return null
    try {
      return makePlan(deck, { ...s })
    } catch (e) {
      return e instanceof Error ? e.message : String(e)
    }
  }, [deck, s])

  async function pickDeck() {
    const path = await open({ multiple: false, directory: false, filters: [{ name: 'PowerPoint', extensions: ['pptx'] }] })
    if (typeof path !== 'string') return
    setError('')
    setResult(null)
    try {
      setDeck(await readDeck(tauriHost, path))
      setDeckPath(path)
    } catch (e) {
      setDeck(null)
      setError(`Couldn't read ${path}: ${e instanceof Error ? e.message : e}`)
    }
  }

  async function pickFolder(key: 'outDir' | 'showmotionLibrary') {
    const path = await open({ directory: true, multiple: false, defaultPath: s[key] || undefined })
    if (typeof path === 'string') set(key, path)
  }

  async function run() {
    if (!deck || typeof plan !== 'object' || !plan) return
    setError('')
    setResult(null)
    setLog([])
    const ctl = new AbortController()
    abort.current = ctl
    setProgress({ fraction: 0, message: 'Starting…' })
    exportPanel.current?.scrollIntoView({ behavior: 'smooth', block: 'end' })
    try {
      const r = await exportShow(tauriHost, deckPath, { ...s }, (p) => {
        setProgress(p)
        setLog((l) => (l[l.length - 1] === p.message ? l : [...l, p.message]))
      }, ctl.signal)
      setResult(r)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      setProgress(null)
    } finally {
      abort.current = null
    }
  }

  const targets = s.arena || s.mitti3 || s.millumin || s.mitti2 || s.qlab || s.showmotion

  return (
    <div className="app">
      <header className="sw-bar">
        <div className="sw-brand">
          <span className="sw-mark">
            <img src="./icon.svg" alt="" />
          </span>
          deckhand
        </div>
        <p className="sw-sub">PowerPoint decks to media-server shows · {__APP_VERSION__}</p>
      </header>

      <main>
        <section className="sw-card">
          <div className="row">
            <button className="sw-primary" onClick={pickDeck} disabled={busy}>
              Choose deck…
            </button>
            <span className="path">{deckPath || <span className="sw-muted">No deck chosen</span>}</span>
          </div>
          {deck && typeof plan === 'object' && plan && (
            <>
              <p className="sw-muted small">
                {deck.slides.length} slides · {plan.cues.filter((c) => c.kind === 'video').length} clips,{' '}
                {plan.cues.filter((c) => c.kind === 'still').length} stills
              </p>
              <div className="cues">
                <table>
                  <thead>
                    <tr>
                      <th>Cue</th>
                      <th>Slide</th>
                      <th>Title</th>
                      <th>Kind</th>
                      <th>Into it</th>
                    </tr>
                  </thead>
                  <tbody>
                    {plan.cues.map((c) => (
                      <tr key={c.n}>
                        <td>{c.n}</td>
                        <td>{c.slide.number}</td>
                        <td>{c.slide.title || <span className="sw-muted">untitled</span>}</td>
                        <td>
                          {c.kind === 'video' ? 'clip' : 'still'}
                          {c.autoAdvanceS != null ? `, on after ${c.autoAdvanceS} s` : ''}
                        </td>
                        <td>{c.transitionS ? `${c.transitionS} s dissolve` : 'cut'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {plan.notes.map((n) => (
                <p className="note" key={n}>
                  {n}
                </p>
              ))}
            </>
          )}
          {typeof plan === 'string' && <p className="bad">{plan}</p>}
        </section>

        <section className="sw-card grid">
          <fieldset>
            <legend>Make a show for</legend>
            <label>
              <input type="checkbox" checked={s.arena} onChange={(e) => set('arena', e.target.checked)} /> Resolume Arena (.avc)
            </label>
            <label>
              <input type="checkbox" checked={s.mitti3} onChange={(e) => set('mitti3', e.target.checked)} /> Mitti 3 (.mitti3)
            </label>
            <label>
              <input type="checkbox" checked={s.millumin} onChange={(e) => set('millumin', e.target.checked)} /> Millumin 5 (.millumin)
            </label>
            <label>
              <input type="checkbox" checked={s.mitti2} onChange={(e) => set('mitti2', e.target.checked)} /> Mitti 2 (.mitti2)
            </label>
            <label>
              <input type="checkbox" checked={s.qlab} onChange={(e) => set('qlab', e.target.checked)} /> QLab 5 (a script that builds it)
            </label>
            <label>
              <input type="checkbox" checked={s.showmotion} onChange={(e) => set('showmotion', e.target.checked)} /> Showmotion (grid in its library)
            </label>
          </fieldset>

          <fieldset>
            <legend>Media</legend>
            <label>
              Codec{' '}
              <select value={s.codec} onChange={(e) => set('codec', e.target.value as Codec)}>
                <option value="h264">H.264 (.mp4)</option>
                <option value="prores">ProRes 422 HQ (.mov)</option>
                <option value="dxv">DXV (.mov, Resolume)</option>
              </select>
            </label>
            <label>
              Size{' '}
              <select value={`${s.width}x${s.height}`} onChange={(e) => {
                const [w, h] = e.target.value.split('x').map(Number)
                setS((o) => ({ ...o, width: w, height: h }))
              }}>
                {SIZES.map((z) => (
                  <option key={z}>{z}</option>
                ))}
              </select>
            </label>
            <label>
              Frame rate{' '}
              <select value={s.fps} onChange={(e) => set('fps', Number(e.target.value))}>
                {[25, 30, 50, 60].map((f) => (
                  <option key={f}>{f}</option>
                ))}
              </select>
            </label>
          </fieldset>

          <fieldset>
            <legend>Slides</legend>
            <label>
              Each slide as{' '}
              <select value={s.mode} onChange={(e) => set('mode', e.target.value as Mode)}>
                <option value="auto">a clip if it moves, else a still</option>
                <option value="video">a clip</option>
                <option value="still">a still</option>
              </select>
            </label>
            <label>
              Clip length{' '}
              <input type="number" min={1} max={600} step={0.5} value={s.clipSeconds} onChange={(e) => set('clipSeconds', Math.max(1, Number(e.target.value) || 1))} /> s
            </label>
            <label>
              <input type="checkbox" checked={s.includeHidden} onChange={(e) => set('includeHidden', e.target.checked)} /> Include hidden slides
            </label>
          </fieldset>

          <fieldset>
            <legend>Transitions</legend>
            <label>
              <select value={s.transition} onChange={(e) => set('transition', e.target.value as TransitionChoice)}>
                <option value="deck">As in the deck (as dissolves)</option>
                <option value="fade">Dissolve every cue</option>
                <option value="cut">Cut every cue</option>
              </select>
            </label>
            {s.transition === 'fade' && (
              <label>
                Dissolve{' '}
                <input type="number" min={0.1} max={10} step={0.1} value={s.transitionSeconds} onChange={(e) => set('transitionSeconds', Math.max(0.1, Number(e.target.value) || 0.5))} /> s
              </label>
            )}
          </fieldset>
        </section>

        <section className="sw-card" ref={exportPanel}>
          <div className="row">
            <span className="label">Save to</span>
            <span className="path">{s.outDir}</span>
            <button onClick={() => pickFolder('outDir')} disabled={busy}>
              Change…
            </button>
          </div>
          {s.showmotion && (
            <div className="row">
              <span className="label">Showmotion library</span>
              <span className="path">{s.showmotionLibrary || '~/Documents/SHOWMOTION/media'}</span>
              <button onClick={() => pickFolder('showmotionLibrary')} disabled={busy}>
                Change…
              </button>
            </div>
          )}
          <div className="row">
            <button className="sw-primary" onClick={run} disabled={!deck || typeof plan !== 'object' || !targets || busy}>
              Export
            </button>
            {busy && <button onClick={() => abort.current?.abort()}>Stop</button>}
            {!targets && <span className="sw-muted">Choose at least one app.</span>}
            <span className="sw-muted small">PowerPoint opens a copy of the deck while it renders; your own copy isn't touched.</span>
          </div>
          {progress && (
            <div className="progress">
              <progress value={progress.fraction} max={1} />
              <span>{progress.message}</span>
            </div>
          )}
          {log.length > 1 && !result && (
            <ol className="log">
              {log.slice(-6).map((l, i) => (
                <li key={i}>{l}</li>
              ))}
            </ol>
          )}
          {error && <p className="bad">{error}</p>}
          {result && (
            <div className="done">
              <p>
                Written to <span className="path">{result.showDir}</span>{' '}
                <button onClick={() => revealItemInDir(result.showDir)}>Show in Finder</button>
              </p>
              {result.notes.map((n) => (
                <p className="note" key={n}>
                  {n}
                </p>
              ))}
            </div>
          )}
        </section>
      </main>
    </div>
  )
}
