// Small helpers over @xmldom/xmldom, which runs the same in the app's web view,
// in node (the CLI) and under vitest. Elements are matched on localName, never
// on prefix: a deck may bind p: or a: to any prefix it likes.

import { DOMParser, type Element as XElement } from '@xmldom/xmldom'

export type El = XElement

export function parseXml(text: string): El {
  const doc = new DOMParser().parseFromString(text, 'text/xml')
  const root = doc.documentElement
  if (!root) throw new Error('Not XML')
  return root
}

/** Direct children with this local name. */
export function kids(el: El, name: string): El[] {
  const out: El[] = []
  for (let n = el.firstChild; n; n = n.nextSibling) {
    if (n.nodeType === 1 && (n as El).localName === name) out.push(n as El)
  }
  return out
}

export function kid(el: El, name: string): El | undefined {
  return kids(el, name)[0]
}

/** Every descendant with this local name, in document order. */
export function all(el: El, name: string): El[] {
  const out: El[] = []
  const walk = (e: El) => {
    for (let n = e.firstChild; n; n = n.nextSibling) {
      if (n.nodeType !== 1) continue
      if ((n as El).localName === name) out.push(n as El)
      walk(n as El)
    }
  }
  walk(el)
  return out
}

export function first(el: El, name: string): El | undefined {
  return all(el, name)[0]
}

/** An attribute by local name, whatever its prefix (r:id, p14:dur). */
export function attr(el: El, name: string): string | undefined {
  const attrs = el.attributes
  for (let i = 0; i < attrs.length; i++) {
    const a = attrs.item(i)!
    if ((a.localName || a.name) === name) return a.value
  }
  return undefined
}

/** The relationship id (r:id) of an element: matched on namespace, because
 * p:sldId also has a plain id attribute. */
export function relId(el: El): string | undefined {
  const attrs = el.attributes
  for (let i = 0; i < attrs.length; i++) {
    const a = attrs.item(i)!
    if (a.localName === 'id' && a.namespaceURI?.includes('relationships')) return a.value
  }
  return undefined
}

/** The text of every a:t under this element, one line per a:p. */
export function paragraphsText(el: El): string {
  return all(el, 'p')
    .filter((p) => p.namespaceURI?.includes('drawingml'))
    .map((p) => all(p, 't').map((t) => t.textContent ?? '').join(''))
    .join('\n')
    .trim()
}
