// A tiny XML writer: elements with attributes and children, escaped, indented
// with tabs as Resolume writes its own files.

export interface Node {
  tag: string
  attrs: Record<string, string | number>
  children: Node[]
}

export function el(tag: string, attrs: Record<string, string | number> = {}, children: Node[] = []): Node {
  return { tag, attrs, children }
}

export function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
}

function write(n: Node, depth: number, out: string[]): void {
  const pad = '\t'.repeat(depth)
  const attrs = Object.entries(n.attrs)
    .map(([k, v]) => ` ${k}="${esc(String(v))}"`)
    .join('')
  if (!n.children.length) {
    out.push(`${pad}<${n.tag}${attrs}/>`)
    return
  }
  out.push(`${pad}<${n.tag}${attrs}>`)
  for (const c of n.children) write(c, depth + 1, out)
  out.push(`${pad}</${n.tag}>`)
}

export function serialise(root: Node): string {
  const out = ['<?xml version="1.0" encoding="utf-8"?>']
  write(root, 0, out)
  return out.join('\n') + '\n'
}
