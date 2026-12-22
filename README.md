# deckhand

> **AI-assisted project.** This codebase was created with [Claude](https://claude.com/claude-code)
> (Anthropic), directed and reviewed by a human author. Tested on one Mac (PowerPoint for Mac
> 16.112.3, Resolume Arena 7.29, Mitti 3.0.0, Mitti 2.8.19, Millumin 5.14, QLab 5.5.10,
> Showmotion 1.20) with a small test deck; not yet
> run on a real show.

Turn a PowerPoint deck into a ready-to-run show for **Resolume Arena**, **Mitti 3**, **Mitti 2**,
**Millumin**, **QLab 5** and **Showmotion**: one cue per slide, with the slide's builds and animations, its dissolve, its
notes, and the clip holding on its last frame until you go on.

PowerPoint itself draws every slide (its own movie export, driven over AppleScript), so builds,
animations, fonts and embedded video come out exactly as they do in a slide show. deckhand reads
the .pptx to know what each slide is (title, notes, hidden, transition, whether it moves),
ffmpeg encodes, and deckhand writes the show file.

## What you get

For `My Deck.pptx`, in the folder you choose:

```
My-Deck/
  media/              one file per cue: a clip for a slide that moves, a PNG for one that doesn't
  My-Deck.avc         Resolume Arena composition: one layer, one column per slide
  My-Deck.mitti3      Mitti 3 project: one cue per slide, notes included
  My-Deck.millumin    Millumin 5 project: one Dashboard column per slide, notes included
  My-Deck.mitti2      Mitti 2 project: one cue per slide, notes included
  My-Deck (build in QLab).applescript
                      builds the QLab 5 workspace: make a new workspace, run it, and it saves
                      My-Deck.qlab5 beside itself
  CUES.csv            cue, slide, title, file, kind, transition, notes
```

Showmotion only reads media from its own library, so for Showmotion the media are copied to
`~/Documents/SHOWMOTION/media/My-Deck/` and the grid written to its `Grids` folder (one column per
slide; a show of more than 64 slides is split into several grids).

How each app plays a slide:

| | Arena | Mitti 3 | Mitti 2 | Millumin | QLab 5 | Showmotion |
|---|---|---|---|---|---|---|
| Clip | Play Once & Hold | holds its last frame until GO | pause at end | plays once, freezes on its last frame | hold at end | video cell, hold |
| Still | PNG clip | looping still until GO | image cue, pause at end | image media | Video cue on the PNG | image cell |
| Dissolve | the layer's transition (one per layer) | per cue | on every GO or none (one length) | per column | per cue (fade and stop others) | the layer's (one per layer) |
| Slide that moves on by itself | waits for the next column | plays its time and goes on | plays through into the next cue | a clip auto-follows to the next column; a still waits | auto-continue | column autopilot (not yet checked in Showmotion) |

## Install and run

Mac only for now. You need PowerPoint for Mac, Node 22.18 or later, Rust (for the app) and ffmpeg (`brew install ffmpeg`; DXV needs
ffmpeg 7.1 or later).

The app:

```bash
npm install
```

```bash
npm run app
```

Or from a terminal, the same pipeline:

```bash
node cli/deckhand.ts "My Deck.pptx" ~/Movies/deckhand --arena --mitti3 --mitti2 --millumin --qlab --showmotion
```

```bash
node cli/deckhand.ts --list "My Deck.pptx"
```

Options: `--codec h264|prores|dxv`, `--size 1920x1080`, `--fps 30`, `--mode auto|video|still`,
`--clip 5` (seconds a clip runs before it holds), `--hidden` (include hidden slides),
`--transition deck|fade|cut`, `--showmotion-library DIR`. With no target flag it writes Arena and
Mitti 3.

deckhand asks to control PowerPoint the first time both are open (System Settings › Privacy &
Security › Automation); it can't export without that. PowerPoint opens a copy of the deck in its own sandbox folder; your file
isn't touched. If deckhand had to start PowerPoint, it quits it again afterwards.

## Limits

- **1920 × 1080 renders.** PowerPoint's movie export won't take a frame size from a script, so
  every slide is rendered at 1080p and ffmpeg scales it to the size you ask for. A 4K export is
  an upscale.
- **One transition per layer** in Arena and Showmotion: every slide dissolves in the deck's most
  common transition time, and deckhand says so. Mitti 3, Millumin and QLab keep each slide's own. Every PowerPoint
  transition becomes a dissolve of the same length.
- **Mitti 2 dissolves on every GO or on none**, all at one length: if any slide dissolves, every
  slide does (`playCueAtIndexForceCut` still cuts). A show of more than 150 slides is split into
  projects (`My-Deck 1 of 2.mitti2`…), because Mitti 2 goes wrong past a few hundred cues.
- **QLab can't make a workspace from a script**, so the QLab target is a script you run in a new,
  empty workspace (File ▸ New Workspace; it refuses one that has cues). Patch the video stage to
  your output afterwards. Dissolves work by putting each cue a layer below the last, so past 999
  slides the rest share the bottom layer and cut.
- **Millumin projects have no output set up** (the project is made from a template, and a show
  shouldn't take over a screen when it opens), and their canvas is 1920 × 1080: add your output
  and change the canvas in Millumin if you need to.
- **No HAP**: ffmpeg's HAP encoder isn't in Homebrew's build. H.264, ProRes 422 HQ and DXV are.
- **Click builds play straight through.** A slide's clip is the slide with every build run in
  order; there's no stop at each click (yet).
- Mac only, and it needs PowerPoint for Mac. Not tested on Windows.

## Develop

```bash
npm test
```

```bash
npm run typecheck
```

`src/core` is the whole pipeline in TypeScript; it runs in the app's web view and under node for
the CLI and tests, and touches the machine only through a `Host` (`src/core/host.ts`). The Tauri
side (`src-tauri/src/lib.rs`) only runs osascript, ffmpeg and ffprobe and reads and writes files.
`test/fixtures/sample.pptx` is made by `scripts/make-test-deck.py`. See [AGENTS.md](AGENTS.md) for
the facts each writer rests on.

## Licence

MIT
