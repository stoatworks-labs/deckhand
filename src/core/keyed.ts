// NSKeyedArchiver archives, as Millumin saves its projects: a flat $objects list
// in which objects refer to each other by UID (index), each object's $class
// pointing at a class description ({$classname, $classes}). The project is made
// by copying objects of a template Millumin saved (clone), adding new ones, and
// writing only what the root reaches, renumbered (save).
//
// Millumin's containers, as it archives them:
//   ThreadSafeArray     {$0: NSMutableArray}      NSMutableArray {NS.objects: [...]}
//   ThreadSafeMapTable  {$0: NSMapTable}          NSMapTable {$0: 0, $1: 0, $2: key1,
//                       $3: value1, …, then one more $n: $null, NS.count: n}
//
// Strings must be objects of their own, referred to by UID: a string written
// inline in an object reads back as nil (string()).

import type { PValue } from './bplist.ts'

export type Uid = { $uid: number }
export type Obj = Record<string, PValue>

export const NULL: Uid = { $uid: 0 }
export const uid = (n: number): Uid => ({ $uid: n })
export const isUid = (v: unknown): v is Uid => typeof v === 'object' && v !== null && !Array.isArray(v) && '$uid' in v && Object.keys(v).length === 1
export const real = (x: number): PValue => ({ $real: x })

export class Archive {
  plist: Obj
  objs: PValue[]
  root: number
  private nextUid = 0x5f0000000000
  private parents: Map<number, Set<number>> | null = null
  private plans = new Map<string, number[]>()

  constructor(plist: Obj) {
    this.plist = structuredClone(plist)
    this.objs = this.plist.$objects as PValue[]
    this.root = ((this.plist.$top as Obj).root as Uid).$uid
  }

  get(ref: Uid | number): Obj {
    return this.objs[typeof ref === 'number' ? ref : ref.$uid] as Obj
  }

  cls(ref: Uid | number): string | null {
    const o = this.objs[typeof ref === 'number' ? ref : ref.$uid]
    if (o && typeof o === 'object' && !Array.isArray(o) && '$class' in o) {
      return (this.get(o.$class as Uid).$classname as string) ?? null
    }
    return null
  }

  /** A string field's text (plain or NSMutableString), or null. */
  text(ref: PValue): string | null {
    if (!isUid(ref) || ref.$uid === 0) return null
    const o = this.objs[ref.$uid]
    if (typeof o === 'string') return o
    if (o && typeof o === 'object' && 'NS.string' in o) return (o as Obj)['NS.string'] as string
    return null
  }

  find(classname: string): number[] {
    return this.objs.flatMap((_, i) => (this.cls(i) === classname ? [i] : []))
  }

  classUid(classname: string): Uid {
    const i = this.objs.findIndex((o) => typeof o === 'object' && o !== null && !Array.isArray(o) && (o as Obj).$classname === classname)
    if (i < 0) throw new Error(`Millumin template has no class ${classname}`)
    return uid(i)
  }

  private array(ref: Uid): Obj {
    const o = this.get(ref)
    return '$0' in o && !('NS.objects' in o) ? this.get(o.$0 as Uid) : o
  }

  items(ref: PValue): Uid[] {
    return this.array(ref as Uid)['NS.objects'] as Uid[]
  }

  setItems(ref: PValue, uids: Uid[]): void {
    this.array(ref as Uid)['NS.objects'] = [...uids]
  }

  mapPairs(ref: PValue): [Uid, Uid][] {
    let o = this.get(ref as Uid)
    if (!('NS.count' in o)) o = this.get(o.$0 as Uid)
    return Array.from({ length: o['NS.count'] as number }, (_, k) => [o[`$${2 + 2 * k}`] as Uid, o[`$${3 + 2 * k}`] as Uid])
  }

  add(obj: PValue): Uid {
    this.objs.push(obj)
    this.parents = null
    return uid(this.objs.length - 1)
  }

  newUid(): number {
    return this.nextUid++
  }

  /** An NSString field. */
  string(s: string): Uid {
    return this.add(s)
  }

  mstring(s: string): Uid {
    return this.add({ $class: this.classUid('NSMutableString'), 'NS.string': s })
  }

  /** A new ThreadSafeMapTable holding [key, value] pairs, as Millumin writes one. */
  mapTable(pairs: [Uid, Uid][]): Uid {
    const m: Obj = { $class: this.classUid('NSMapTable'), $0: 0, $1: 0 }
    pairs.forEach(([k, v], i) => {
      m[`$${2 + 2 * i}`] = k
      m[`$${3 + 2 * i}`] = v
    })
    m[`$${2 + 2 * pairs.length}`] = NULL
    m['NS.count'] = pairs.length
    return this.add({ $class: this.classUid('ThreadSafeMapTable'), $0: this.add(m) })
  }

  private isClassDesc(i: number): boolean {
    const o = this.objs[i]
    return typeof o === 'object' && o !== null && !Array.isArray(o) && '$classname' in o
  }

  /** [field, child index] for every reference an object holds (not its class, not $null). */
  private kids(i: number): [string, number][] {
    const o = this.objs[i]
    if (typeof o !== 'object' || o === null || Array.isArray(o) || this.isClassDesc(i)) return []
    const out: [string, number][] = []
    for (const [k, v] of Object.entries(o)) {
      if (k === '$class') continue
      const vs = Array.isArray(v) ? v : [v]
      for (const x of vs) if (isUid(x) && x.$uid !== 0 && !this.isClassDesc(x.$uid)) out.push([k, x.$uid])
    }
    return out
  }

  /** What a copy of root copies: what it reaches (not through skip fields on root) that nothing
   *  outside it refers to. Anything shared with the rest (a transition effect) stays shared. */
  private plan(root: number, skip: string[]): number[] {
    const key = `${root}|${[...skip].sort().join(',')}`
    const known = this.plans.get(key)
    if (known) return known
    if (!this.parents) {
      this.parents = new Map()
      for (let i = 0; i < this.objs.length; i++) {
        for (const [, c] of this.kids(i)) {
          if (!this.parents.has(c)) this.parents.set(c, new Set())
          this.parents.get(c)!.add(i)
        }
      }
    }
    const shared = new Set<number>()
    let reach: Set<number>
    for (;;) {
      reach = new Set([root])
      const todo = [root]
      while (todo.length) {
        const i = todo.pop()!
        for (const [k, c] of this.kids(i)) {
          if ((i === root && skip.includes(k)) || shared.has(c) || reach.has(c)) continue
          reach.add(c)
          todo.push(c)
        }
      }
      const parents = this.parents
      const more = [...reach].filter((x) => x !== root && [...(parents.get(x) ?? [])].some((p) => !reach.has(p)))
      if (!more.length) break
      for (const x of more) shared.add(x)
    }
    const plan = [...reach].sort((a, b) => a - b)
    this.plans.set(key, plan)
    return plan
  }

  /** A copy of the object at ref, with copies of everything only it owns and fresh `uid`s.
   *  Fields named in skip are kept pointing at the originals. */
  clone(ref: Uid | number, skip: string[] = []): Uid {
    const root = typeof ref === 'number' ? ref : ref.$uid
    const plan = this.plan(root, skip)
    const base = this.objs.length
    const remap = new Map(plan.map((old, n) => [old, base + n]))
    const fix = (v: PValue): PValue => {
      if (isUid(v) && remap.has(v.$uid)) return uid(remap.get(v.$uid)!)
      if (Array.isArray(v)) return v.map(fix)
      return v
    }
    for (const old of plan) {
      const o = structuredClone(this.objs[old])
      if (typeof o === 'object' && o !== null && !Array.isArray(o) && !isUid(o)) {
        for (const k of Object.keys(o)) {
          if (k !== '$class' && !(old === root && skip.includes(k))) (o as Obj)[k] = fix((o as Obj)[k])
        }
        if ('uid' in o) (o as Obj).uid = this.newUid()
      }
      this.objs.push(o)
    }
    this.parents = null
    return uid(remap.get(root)!)
  }

  /** The archive with only what the root reaches, renumbered in the order reached, $null first. */
  save(): Obj {
    const order = [0]
    const seen = new Set([0])
    const todo = [this.root]
    while (todo.length) {
      const i = todo.shift()!
      if (seen.has(i)) continue
      seen.add(i)
      order.push(i)
      const o = this.objs[i]
      if (typeof o === 'object' && o !== null && !Array.isArray(o) && !isUid(o)) {
        for (const v of Object.values(o)) for (const x of Array.isArray(v) ? v : [v]) if (isUid(x) && !seen.has(x.$uid)) todo.push(x.$uid)
      }
    }
    const renum = new Map(order.map((old, n) => [old, n]))
    const fix = (v: PValue): PValue => (isUid(v) ? uid(renum.get(v.$uid)!) : Array.isArray(v) ? v.map(fix) : v)
    const objs = order.map((old) => {
      const o = this.objs[old]
      if (typeof o !== 'object' || o === null || Array.isArray(o) || isUid(o) || '$real' in o || '$data' in o || '$date' in o) return o
      return Object.fromEntries(Object.entries(o).map(([k, v]) => [k, fix(v)]))
    })
    return { ...this.plist, $objects: objs, $top: { root: uid(renum.get(this.root)!) } }
  }
}
