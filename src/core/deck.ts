// What deckhand needs to know about a deck, read from the .pptx package: the
// slides in show order, which are hidden, their titles and speaker notes, the
// transition into each and its timing, and whether anything on the slide moves.
//
// PowerPoint draws the pixels (see powerpoint.ts); this only decides how each
// slide becomes a cue.

import { unzipSync, strFromU8 } from 'fflate'
import { all, attr, first, kid, kids, paragraphsText, parseXml, relId, type El } from './xml.ts'

export interface Transition {
  /** The effect's element name (fade, push, wipe…), or 'none' for no effect. */
  type: string
  durationMs: number
}

export interface SlideInfo {
  /** 1-based position in the deck, hidden slides counted: PowerPoint's slide number. */
  number: number
  hidden: boolean
  title: string
  notes: string
  transition: Transition
  /** "After" timing on the slide: it moves on by itself after this long. */
  advanceAfterMs?: number
  /** Builds, emphasis or motion paths: the slide is a clip, not a still. */
  animated: boolean
  /** Video or sound on the slide itself. */
  media: boolean
}

export interface DeckInfo {
  /** The file name without .pptx. */
  name: string
  /** Slide size in EMU. */
  width: number
  height: number
  slides: SlideInfo[]
}

const SPEED_MS: Record<string, number> = { fast: 500, med: 750, slow: 1000 }

type Files = Record<string, Uint8Array>

function read(files: Files, path: string): El | undefined {
  const b = files[path]
  return b ? parseXml(strFromU8(b)) : undefined
}

/** A part's relationships, id → absolute part name (external targets left out). */
function rels(files: Files, part: string): Map<string, { type: string; target: string }> {
  const dir = part.slice(0, part.lastIndexOf('/'))
  const relsPath = `${dir}/_rels/${part.slice(part.lastIndexOf('/') + 1)}.rels`
  const out = new Map<string, { type: string; target: string }>()
  const root = read(files, relsPath)
  if (!root) return out
  for (const r of kids(root, 'Relationship')) {
    if (attr(r, 'TargetMode') === 'External') continue
    const id = attr(r, 'Id')
    const target = attr(r, 'Target')
    if (!id || !target) continue
    out.set(id, { type: attr(r, 'Type') ?? '', target: resolve(dir, target) })
  }
  return out
}

function resolve(dir: string, target: string): string {
  if (target.startsWith('/')) return target.slice(1)
  const parts = dir.split('/')
  for (const seg of target.split('/')) {
    if (seg === '..') parts.pop()
    else if (seg !== '.') parts.push(seg)
  }
  return parts.join('/')
}

function placeholderType(sp: El): string | undefined {
  const nvPr = first(sp, 'nvPr')
  const ph = nvPr && kid(nvPr, 'ph')
  if (!ph) return undefined
  return attr(ph, 'type') ?? 'obj'
}

function titleOf(slide: El): string {
  const shapes = all(slide, 'sp')
  const title = shapes.find((sp) => ['title', 'ctrTitle'].includes(placeholderType(sp) ?? ''))
  const text = (sp: El) => {
    const body = kid(sp, 'txBody')
    return body ? paragraphsText(body).replace(/\s+/g, ' ').trim() : ''
  }
  if (title && text(title)) return text(title)
  for (const sp of shapes) {
    const t = text(sp)
    if (t) return t
  }
  return ''
}

/** The slide's transition. PowerPoint writes newer effects inside
 * mc:AlternateContent with a p14 choice and a plain fallback: take the first
 * p:transition in document order, the choice, which has the real duration. */
function transitionOf(slide: El): { transition: Transition; advanceAfterMs?: number } {
  const t = all(slide, 'transition').find((e) => e.namespaceURI?.includes('presentationml'))
  if (!t) return { transition: { type: 'none', durationMs: 0 } }
  let effect: string | undefined
  for (let n = t.firstChild; n; n = n.nextSibling) {
    if (n.nodeType === 1 && (n as El).localName !== 'sndAc' && (n as El).localName !== 'extLst') {
      effect = (n as El).localName ?? undefined
      break
    }
  }
  const dur = attr(t, 'dur')
  const durationMs = dur ? Number(dur) : SPEED_MS[attr(t, 'spd') ?? 'fast'] ?? 500
  const adv = attr(t, 'advTm')
  return {
    transition: { type: effect ?? 'none', durationMs: effect ? durationMs : 0 },
    advanceAfterMs: adv != null ? Number(adv) : undefined,
  }
}

function animatedOf(slide: El): boolean {
  const timing = kid(slide, 'timing')
  if (!timing) return false
  return all(timing, 'cTn').some((c) => {
    const cls = attr(c, 'presetClass')
    return cls === 'entr' || cls === 'exit' || cls === 'emph' || cls === 'path'
  })
}

export function parseDeck(bytes: Uint8Array, name: string): DeckInfo {
  let files: Files
  try {
    files = unzipSync(bytes, { filter: (f) => f.name.endsWith('.xml') || f.name.endsWith('.rels') })
  } catch {
    throw new Error(`${name} isn't a PowerPoint file deckhand can read (.pptx).`)
  }
  const pres = read(files, 'ppt/presentation.xml')
  if (!pres) throw new Error(`${name} has no ppt/presentation.xml: is it a .pptx?`)
  const presRels = rels(files, 'ppt/presentation.xml')
  const size = kid(pres, 'sldSz')
  const width = Number(size && attr(size, 'cx')) || 12192000
  const height = Number(size && attr(size, 'cy')) || 6858000

  const list = kid(pres, 'sldIdLst')
  const slides: SlideInfo[] = []
  for (const sldId of list ? kids(list, 'sldId') : []) {
    const rel = presRels.get(relId(sldId) ?? '')
    if (!rel) continue
    const part = rel.target
    const slide = read(files, part)
    if (!slide) continue
    const slideRels = rels(files, part)
    let notes = ''
    for (const r of slideRels.values()) {
      if (!r.type.endsWith('/notesSlide')) continue
      const n = read(files, r.target)
      const body = n && all(n, 'sp').find((sp) => placeholderType(sp) === 'body')
      const txBody = body && kid(body, 'txBody')
      if (txBody) notes = paragraphsText(txBody)
    }
    const media = [...slideRels.values()].some((r) => /\/(video|audio|media)$/.test(r.type))
    slides.push({
      number: slides.length + 1,
      hidden: attr(slide, 'show') === '0',
      title: titleOf(slide),
      notes,
      ...transitionOf(slide),
      animated: animatedOf(slide),
      media,
    })
  }
  if (!slides.length) throw new Error(`${name} has no slides.`)
  return { name, width, height, slides }
}
