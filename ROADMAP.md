<p align="center">
  <picture>
    <img alt="Morphable Banner" src="assets/banner.jpg" width="100%" style="border-radius: 8px;" />
  </picture>
</p>

<div align="center">
  <strong>
  <h2>The Morphable Roadmap</h2><br />
  <a href="https://github.com/beziointeractive/morphable-desktop">Morphable</a> is an open-source alternative to motion design tools.<br />
  </strong>
</div>

## How to read this

Morphable ships one major version a year, numbered by the year. 26 is the 2026 release, 27 is 2027. Point releases add features; the major number is where the licence boundary sits.

Every release has two halves. Community is what everybody gets, free, under the GPL. Pro is what a paid licence gets first — and *first* is the word that matters, because Pro features are staged to move into Community later rather than to sit behind the boundary forever.

Nothing here carries a date. Items move between releases, and anything that turns out to be wrong for the product gets dropped, not shipped to clear a list. The direction is what holds: the free edition gets better every year, partly by absorbing what Pro paid to build.

## Why a Pro version?

Someone has to be able to afford to keep writing this. Every other way of arranging that is worse for the people it is meant to serve.

Here is the reasoning, if you are deciding whether to trust the project.

**A tool with no money behind it stops.** Most open-source projects are kept alive by one or two people. The usual ending is not a dramatic collapse — it is a maintainer who runs out of time and gradually stops replying. Morphable has no servers and no licensed inputs, so it costs almost nothing to run. Development time is not free, though, and pretending otherwise is how a project ends up abandoned with an apology in its README.

**Pro is a perpetual licence for one major version.** Buy 26 and it is yours. It keeps working. Your projects keep opening. Never buy again and you lose nothing you already had; you just do not get 27.

Payment buys the next version. It does not rent the last one.

That is the whole difference, and it shows up at exactly one moment: the day you stop paying. Under a subscription, that is the day the software stops — and because the format is usually proprietary, the day your own back catalogue becomes unreadable. A student whose funding ends. A freelancer having a thin month. An organisation between grants. All of them lose work they already finished.

Morphable's format is documented and readable without the application. The community edition stays free regardless. A lapsed Pro licence takes nothing away from you.

**Why yearly instead of one payment forever?** A lifetime licence funds the work once and then asks for maintenance indefinitely, for nothing. That is a well-travelled road to abandonment. Annual versions tie the money to what actually gets delivered: a release that adds nothing worth having is a release nobody buys. The obligation points at me, not at you.

**Pro features do not stay in Pro.** This is where the model departs from ordinary open-core, on purpose.

Under conventional open-core the free edition has to stay deficient, because the paid tier's value depends on the gap. The vendor ends up with a standing reason not to improve the free product. Morphable runs it the other way. Each release's Pro features are staged to migrate into Community, so Pro sells early access, not permanent exclusivity — and Pro cannot coast on last year's features, because last year's features are on their way to being free.

Migration depends on whether a feature has matured, which means real defect reports and real use, and on whether the funding position allows it. It is a cadence, not a contract, and this document is where it gets recorded when it happens.

**What copyleft is doing here.** The community edition is GPLv3, which is stronger than a promise. The foundation cannot be closed later — not by a future owner, not by an acquirer, not by me. If this project is ever sold or abandoned, the code stays free and forkable.

The licence is the part you do not have to take on trust.

## 26.1 — the first release

The full reference is in [FEATURES.md](FEATURES.md).

### Objects you can put on a canvas

Nine types: rectangles, circles, text, images, video, audio, SVG, vector shapes, and groups. Groups are real objects, not a tag, so they select, move, animate and nest like anything else, up to eight levels deep.

Text carries the controls you would expect from a design tool — family, weight, size, alignment, tracking, leading, case, and four auto-resize modes — with bundled typefaces from Thin to Black so it works offline.

Vector shapes get a full pen tool. Multiple sub-paths per object, independent bézier handles on every anchor, presets to start from, and direct point editing on the canvas.

### Animation

22 animation types covering position, scale, rotation in two dimensions and three, opacity, size, colour, gradients, stroke, shadow, corner radius, skew, three kinds of blur, visibility, volume, shape morphing and video freeze.

Movement takes four path modes. Straight lines, waypoints, a bézier you drag on the canvas, or the outline of any vector shape in the scene. That last one stores a reference, not a copy, so reshaping the guide updates everything riding it. Speed decides how much of the path a duration covers; momentum holds an object back through tight bends and makes the time up on the straights.

25 easing curves, plus a cubic-bézier editor with a live graph. Save a curve you like, name it, and reuse it in any project.

Text animation is built, not picked from a menu. Choose whether units enter or leave, what a unit is (character, word, line, or all of it), which direction it travels, which end goes first, and the motion style. Then shape it: offset distance, a scale or angle to settle from, elasticity for how far it springs past, stagger from all-together to one-at-a-time, and a colour it arrives in before fading to its own.

Animations on the same object chain automatically — each one starts where the last finished, so consecutive moves and colour changes compose without being wired up by hand.

Motion blur smears a moving object along its own travel, in preview and in the export alike.

### Three dimensions

Any object tilts on all three axes with real perspective, from an orbit gizmo on the canvas or from the Transform panel. A square tilted about its horizontal axis draws as a trapezoid with its near edge longer, which is what separates a perspective from a squash.

Fills, gradients, strokes, corner radii, images, video, text and shadows all foreshorten correctly, because the projection happens after the object is drawn rather than being implemented per type.

### Appearance

Solid fills, linear gradients with a direction handle on the canvas, and radial gradients. Stroke with independent opacity. Shadows that follow the alpha channel on media objects. Object blur, backdrop blur, and background blur. Twelve blend modes. Corner radius on the types that can take it.

Every one of those is animatable.

### Scenes and the workspace

A project holds many canvases, each with its own name, duration and aspect ratio. Drag a scene's header to place it in the shared workspace; double-click the name to rename it. Older projects open as a single scene and keep the size they had.

Three viewport modes. Design shows every object at its authored state and ignores animation entirely, for the times you want to work on how something looks before deciding how it moves. Edit shows the scene at the playhead. Preview shows it the way the export will.

Every panel docks. Drag a tab anywhere — beside, above, below, into a tab group, or against a window edge for a full-height sidebar — and the arrangement is saved and restored next launch. Panels keep their scroll position and canvas context while you move them.

### Timeline

Every object gets a track. Animation bars show delay, duration and type, and drag to retime. Audio and video clips draw a real waveform behind them, decoded once in a worker, cached on disk, and resampled to whatever zoom you are at.

Playback, stop, scrub, single-frame stepping, and loop. Frame rate from 1 to 120.

### Export

MP4, WebM, and MOV. Any resolution you like, including 4K and past it.

Vectors rasterise at output resolution instead of being upscaled, so a composition authored at 1080p is genuinely sharp at 4K. Encoder support is probed before rendering starts, so an unsupported configuration fails immediately instead of halfway through.

Audio is mixed automatically. Every unmuted audio and video object is decoded, time-aligned against its delay, stop-at, start-offset and loop settings, and mixed to stereo. Animated volume becomes a gain envelope in the finished mix. FFmpeg muxes the result with the video stream copied, never re-encoded, so the picture that comes out is the picture that went in.

Exports cancel cleanly, including the FFmpeg process. Output is written to a partial file and renamed into place, so an interrupted export never leaves something that looks finished.

The bundled FFmpeg binaries are checked against pinned SHA-256 hashes at install, and the check is auditable in CI.

### Editing

Undo covers everything, with rapid edits like slider drags coalesced into one step and batch operations reversing as one. Snapping works edge-to-edge and centre-to-centre with live guides, plus optional grid snap. Multi-select for batch edits, batch animation, grouping and deletion. Right-click menus that match what you have selected. Anchor points you set on the object rather than per animation, so you place a pivot once.

### Projects and the desktop

`.mrp` files are a compressed container holding scene state, settings and viewport. Saves are atomic. A project written by a newer build is refused with a real message instead of being misread, and blocks an older build does not recognise are carried through untouched.

Double-clicking a project opens it straight into the editor. The association registers per-user on Windows without elevation and repairs itself, is declared in the bundle on macOS, and installs through the shared MIME database on Linux.

Imports are identified by their magic bytes rather than their extension, so a renamed file is what it actually is and a mismatched one is refused with a reason. Media a project references is granted to the renderer file by file, so clips kept anywhere on disk resolve without exposing anything you did not choose. Media that has gone missing draws a placeholder and tells you which files, instead of leaving a hole.

## 26.2 Community

- [ ] Reusable components: design part of an animation once, import it into any scene
- [ ] Transition animations
- [ ] Animation presets
- [ ] Spline objects and draw-on animations
- [ ] Glow effect, the illusion of objects lit from within
- [ ] Simplify SVG objects
- [ ] Image sequence animations
- [ ] Chromakey for videos
- [ ] Local font and Google Fonts support
- [ ] Figma import and export
- [ ] More text animations (counter, text replace, and others)
- [ ] macOS and Linux verified on the platforms themselves rather than by declaration

## 26.3 Community

The release that opens the project to outside contribution. Most of it is about making that possible rather than about features.

- [ ] Public contributions open, see [CONTRIBUTING.md](CONTRIBUTING.md)
- [ ] Contributor licence agreement in effect
- [ ] Multi-canvas editing and per-scene export, built on the scene model 26.1 laid down
- [ ] Independent security review

## 26.3 Pro

- [ ] Transparent video export, `.mov` and `.webm` with an alpha channel
- [ ] Template import and export
- [ ] Scene graph composer
- [ ] MCP connection, for programmatic and agent-driven scene construction
- [ ] Plugin system
- [ ] 3D model support
- [ ] Camera animations: move the scene camera, zoom, pan
- [ ] Single frame capture with a dedicated interface
- [ ] Effects and filters system
- [ ] Renderer rewrite to support effects, filters and 3D models

## Beyond 26

Not scheduled. Listed so the direction is legible, not so a date can be held against it.

**The 26 Pro set becomes free.** Transparent export, templates, the scene graph composer and the MCP connection are first in line to migrate into Community.

**Plugins carry the capability ceiling.** Morphable stays deliberately simple. A plugin system moves the ceiling from the product to the ecosystem, so the default install stays approachable while a project that needs more can opt in.

## What Morphable will not do

Saying no in public is part of a roadmap. These are excluded by design, not queued.

**Real-time collaborative editing.** It needs a server, and the offline-first, no-account, nothing-leaves-your-machine guarantee is worth more than the feature.

**Node-based procedural animation.** It is a more capable model, and the wrong one for people who find motion design hard to start.

**Telemetry, accounts, or a cloud tier for the community edition.**
