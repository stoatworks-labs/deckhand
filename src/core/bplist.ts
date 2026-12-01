// Binary property lists (bplist00), read and written, for the keyed archives
// Millumin saves its projects as. JSON can't tell 1 from 1.0 or hold bytes, so
// values carry tags where a plist type has no JSON one:
//
//   {$uid: n}     a keyed-archive reference (UID)
//   {$real: x}    a real (a plain JSON number is an integer); "nan", "inf", "-inf"
//   {$data: b64}  bytes
//   {$date: s}    a date, seconds since 2001-01-01
//
// Strings, integers, booleans, arrays and dictionaries are themselves.

export type PValue =
  | string
  | number
  | boolean
  | PValue[]
  | { $uid: number }
  | { $real: number | 'nan' | 'inf' | '-inf' }
  | { $data: string }
  | { $date: number }
  | { [key: string]: PValue }

const isTag = (v: object, tag: string) => Object.keys(v).length === 1 && tag in v

function b64decode(s: string): Uint8Array {
  return Uint8Array.from(atob(s), (c) => c.charCodeAt(0))
}

function b64encode(b: Uint8Array): string {
  let s = ''
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000))
  return btoa(s)
}

class Out {
  private buf = new Uint8Array(1 << 16)
  length = 0
  private room(n: number) {
    if (this.length + n <= this.buf.length) return
    let size = this.buf.length * 2
    while (size < this.length + n) size *= 2
    const b = new Uint8Array(size)
    b.set(this.buf.subarray(0, this.length))
    this.buf = b
  }
  byte(x: number) {
    this.room(1)
    this.buf[this.length++] = x
  }
  bytes(b: Uint8Array) {
    this.room(b.length)
    this.buf.set(b, this.length)
    this.length += b.length
  }
  /** Big-endian unsigned integer in `size` bytes. */
  uint(x: number, size: number) {
    this.room(size)
    for (let i = size - 1; i >= 0; i--) {
      this.buf[this.length + i] = x % 256
      x = Math.floor(x / 256)
    }
    this.length += size
  }
  double(x: number) {
    const b = new Uint8Array(8)
    new DataView(b.buffer).setFloat64(0, x)
    this.bytes(b)
  }
  done() {
    return this.buf.slice(0, this.length)
  }
}

const sizeFor = (max: number) => (max < 0x100 ? 1 : max < 0x10000 ? 2 : max < 0x100000000 ? 4 : 8)

/** Encode a value as a binary plist. */
export function writeBplist(root: PValue): Uint8Array {
  // Flatten: every value gets an object number; containers refer to theirs.
  const flat: { v: PValue; refs?: number[]; keyRefs?: number[] }[] = []
  const add = (v: PValue): number => {
    const n = flat.length
    const entry: { v: PValue; refs?: number[]; keyRefs?: number[] } = { v }
    flat.push(entry)
    if (Array.isArray(v)) entry.refs = v.map(add)
    else if (v !== null && typeof v === 'object' && !['$uid', '$real', '$data', '$date'].some((t) => isTag(v, t))) {
      const keys = Object.keys(v)
      entry.keyRefs = keys.map((k) => add(k))
      entry.refs = keys.map((k) => add((v as Record<string, PValue>)[k]))
    }
    return n
  }
  add(root)
  const refSize = sizeFor(flat.length)
  const out = new Out()
  out.bytes(new TextEncoder().encode('bplist00'))
  const offsets: number[] = []

  const header = (type: number, count: number) => {
    if (count < 15) out.byte(type | count)
    else {
      out.byte(type | 0xf)
      intObject(count)
    }
  }
  const intObject = (x: number) => {
    if (x < 0) {
      out.byte(0x13)
      const b = new Uint8Array(8)
      new DataView(b.buffer).setBigInt64(0, BigInt(x))
      out.bytes(b)
    } else if (x < 0x100) {
      out.byte(0x10)
      out.uint(x, 1)
    } else if (x < 0x10000) {
      out.byte(0x11)
      out.uint(x, 2)
    } else if (x < 0x100000000) {
      out.byte(0x12)
      out.uint(x, 4)
    } else {
      out.byte(0x13)
      out.uint(x, 8)
    }
  }

  for (const e of flat) {
    offsets.push(out.length)
    const v = e.v
    if (typeof v === 'boolean') out.byte(v ? 0x09 : 0x08)
    else if (typeof v === 'number') {
      if (!Number.isInteger(v)) throw new Error(`bplist: ${v} is not an integer; tag reals as {$real}`)
      intObject(v)
    } else if (typeof v === 'string') {
      if (/^[\x00-\x7f]*$/.test(v)) {
        header(0x50, v.length)
        out.bytes(new TextEncoder().encode(v))
      } else {
        header(0x60, v.length)
        for (let i = 0; i < v.length; i++) out.uint(v.charCodeAt(i), 2)
      }
    } else if (Array.isArray(v)) {
      header(0xa0, v.length)
      for (const r of e.refs!) out.uint(r, refSize)
    } else if (isTag(v, '$uid')) {
      const u = (v as { $uid: number }).$uid
      const n = u < 0x100 ? 1 : u < 0x10000 ? 2 : 4
      out.byte(0x80 | (n - 1))
      out.uint(u, n)
    } else if (isTag(v, '$real')) {
      out.byte(0x23)
      const x = (v as { $real: number | string }).$real
      out.double(typeof x === 'number' ? x : x === 'nan' ? NaN : x === 'inf' ? Infinity : -Infinity)
    } else if (isTag(v, '$date')) {
      out.byte(0x33)
      out.double((v as { $date: number }).$date)
    } else if (isTag(v, '$data')) {
      const b = b64decode((v as { $data: string }).$data)
      header(0x40, b.length)
      out.bytes(b)
    } else {
      header(0xd0, e.keyRefs!.length)
      for (const r of e.keyRefs!) out.uint(r, refSize)
      for (const r of e.refs!) out.uint(r, refSize)
    }
  }

  const tableAt = out.length
  const offSize = sizeFor(tableAt)
  for (const o of offsets) out.uint(o, offSize)
  for (let i = 0; i < 6; i++) out.byte(0)
  out.byte(offSize)
  out.byte(refSize)
  out.uint(flat.length, 8)
  out.uint(0, 8)
  out.uint(tableAt, 8)
  return out.done()
}

/** Decode a binary plist (for tests and for checking what was written). */
export function readBplist(bytes: Uint8Array): PValue {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (new TextDecoder().decode(bytes.subarray(0, 8)) !== 'bplist00') throw new Error('not a binary plist')
  const t = bytes.length - 32
  const offSize = bytes[t + 6]
  const refSize = bytes[t + 7]
  const uint = (at: number, size: number) => {
    let x = 0
    for (let i = 0; i < size; i++) x = x * 256 + bytes[at + i]
    return x
  }
  const count = uint(t + 8, 8)
  const top = uint(t + 16, 8)
  const table = uint(t + 24, 8)
  const offset = (n: number) => uint(table + n * offSize, offSize)

  const length = (at: number): [number, number] => {
    const low = bytes[at] & 0xf
    if (low !== 0xf) return [low, at + 1]
    const size = 1 << (bytes[at + 1] & 0xf)
    return [uint(at + 2, size), at + 2 + size]
  }
  const obj = (n: number): PValue => {
    if (n >= count) throw new Error(`bplist: bad reference ${n}`)
    const at = offset(n)
    const m = bytes[at]
    switch (m >> 4) {
      case 0x0:
        if (m === 0x08 || m === 0x09) return m === 0x09
        throw new Error(`bplist: marker ${m.toString(16)}`)
      case 0x1: {
        const size = 1 << (m & 0xf)
        return size === 8 ? Number(dv.getBigInt64(at + 1)) : uint(at + 1, size)
      }
      case 0x2: {
        const x = (m & 0xf) === 2 ? dv.getFloat32(at + 1) : dv.getFloat64(at + 1)
        return { $real: Number.isFinite(x) ? x : Number.isNaN(x) ? 'nan' : x > 0 ? 'inf' : '-inf' }
      }
      case 0x3:
        return { $date: dv.getFloat64(at + 1) }
      case 0x4: {
        const [n2, s] = length(at)
        return { $data: b64encode(bytes.subarray(s, s + n2)) }
      }
      case 0x5: {
        const [n2, s] = length(at)
        return new TextDecoder('latin1').decode(bytes.subarray(s, s + n2))
      }
      case 0x6: {
        const [n2, s] = length(at)
        let str = ''
        for (let i = 0; i < n2; i++) str += String.fromCharCode(uint(s + i * 2, 2))
        return str
      }
      case 0x8:
        return { $uid: uint(at + 1, (m & 0xf) + 1) }
      case 0xa: {
        const [n2, s] = length(at)
        return Array.from({ length: n2 }, (_, i) => obj(uint(s + i * refSize, refSize)))
      }
      case 0xd: {
        const [n2, s] = length(at)
        const d: Record<string, PValue> = {}
        for (let i = 0; i < n2; i++) d[obj(uint(s + i * refSize, refSize)) as string] = obj(uint(s + (n2 + i) * refSize, refSize))
        return d
      }
    }
    throw new Error(`bplist: marker ${m.toString(16)}`)
  }
  return obj(top)
}
