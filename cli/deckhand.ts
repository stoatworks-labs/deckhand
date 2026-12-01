// deckhand from a terminal: the same pipeline as the app.
//
//   node cli/deckhand.ts DECK.pptx OUTDIR [--arena] [--mitti3] [--millumin] [--mitti2] [--qlab] [--showmotion]
//        [--codec h264|prores|dxv] [--size 1920x1080] [--fps 30]
//        [--mode auto|video|still] [--clip 5] [--hidden] [--transition deck|fade|cut]
//        [--showmotion-library DIR]
//   node cli/deckhand.ts --list DECK.pptx
//
// With none of --arena/--mitti3/--millumin/--mitti2/--qlab/--showmotion, it writes Arena and Mitti 3.

import { resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { exportShow, readDeck } from '../src/core/pipeline.ts'
import { DEFAULTS, makePlan, type Codec, type Mode, type Options, type TransitionChoice } from '../src/core/plan.ts'
import { nodeHost } from './host.ts'

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    list: { type: 'boolean' },
    arena: { type: 'boolean' },
    mitti3: { type: 'boolean' },
    millumin: { type: 'boolean' },
    mitti2: { type: 'boolean' },
    qlab: { type: 'boolean' },
    showmotion: { type: 'boolean' },
    'showmotion-library': { type: 'string' },
    codec: { type: 'string' },
    size: { type: 'string' },
    fps: { type: 'string' },
    mode: { type: 'string' },
    clip: { type: 'string' },
    hidden: { type: 'boolean' },
    transition: { type: 'string' },
  },
})

const deckPath = positionals[0] && resolve(positionals[0])
if (!deckPath) {
  console.error('usage: node cli/deckhand.ts DECK.pptx OUTDIR [options]  (see the top of cli/deckhand.ts)')
  process.exit(2)
}

const [w, h] = (values.size ?? `${DEFAULTS.width}x${DEFAULTS.height}`).split('x').map(Number)
const anyTarget = values.arena || values.mitti3 || values.millumin || values.mitti2 || values.qlab || values.showmotion
const options: Options = {
  ...DEFAULTS,
  outDir: resolve(positionals[1] ?? '.'),
  arena: anyTarget ? !!values.arena : true,
  mitti3: anyTarget ? !!values.mitti3 : true,
  millumin: !!values.millumin,
  mitti2: !!values.mitti2,
  qlab: !!values.qlab,
  showmotion: !!values.showmotion,
  showmotionLibrary: values['showmotion-library'] ? resolve(values['showmotion-library']) : '',
  codec: (values.codec as Codec) ?? DEFAULTS.codec,
  width: w,
  height: h,
  fps: Number(values.fps ?? DEFAULTS.fps),
  mode: (values.mode as Mode) ?? DEFAULTS.mode,
  clipSeconds: Number(values.clip ?? DEFAULTS.clipSeconds),
  includeHidden: !!values.hidden,
  transition: (values.transition as TransitionChoice) ?? DEFAULTS.transition,
}

if (values.list) {
  const plan = makePlan(await readDeck(nodeHost, deckPath), options)
  for (const c of plan.cues) console.log(`${String(c.n).padStart(3)}  slide ${c.slide.number}  ${c.kind.padEnd(5)}  ${c.transitionS}s  ${c.file}`)
  for (const n of plan.notes) console.log(`note: ${n}`)
  process.exit(0)
}

const result = await exportShow(nodeHost, deckPath, options, (p) => console.error(`[${Math.round(p.fraction * 100)}%] ${p.message}`))
console.log(result.showDir)
for (const n of result.notes) console.log(`note: ${n}`)
