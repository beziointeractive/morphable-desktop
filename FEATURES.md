# Features

> Complete feature reference for **Morphable** — the open-source desktop motion-design tool.

---

## Scene Objects

Morphable supports **9 object types** that can be composed, animated, and exported together on a shared canvas.

### Rectangles & Circles

- **Rectangles** — resizable boxes with per-corner radius, solid or gradient fills, stroke, shadow, and blur.
- **Circles** — diameter-based primitives with identical appearance controls.
- Both support skew (X/Y), rotation, opacity, blend modes, and all animation types.

### Groups

- **Groups** are first-class objects: multiple objects joined into one that can be selected, moved, transformed, animated, and nested (up to 8 levels deep) like any other object.
- Group transforms pivot on the extent of their members' resting state, and group membership survives copy/paste, reparenting, and undo.

### Text

Full-featured text objects with:

- **Font family** — bundled typefaces include TikTok Sans, Montserrat, Inter, and Roboto, available in weights from Thin (100) to Black (900).
- **Font weight** — fine-grained weight selection per font.
- **Font size** — pixel-precise sizing.
- **Text alignment** — left, center, right horizontal alignment; top, middle, bottom vertical alignment.
- **Letter spacing** — adjustable tracking.
- **Line height** — configurable leading.
- **Text transform** — uppercase, lowercase, capitalize, or none.
- **Auto-resize modes** — horizontal (width wraps content), vertical (height wraps content), both (fully auto-sized), or none (fixed dimensions with word wrap).
- **Text colour** — independent of fill colour, with full opacity control.

### Images

- Import raster images (PNG, JPEG, WebP, etc.) from the local filesystem.
- Supports **corner radius** clipping, shadow, blur, blend modes, and all transform properties.
- Images retain their original aspect ratio and can be freely scaled.

### Videos

- Import local video files as scene objects.
- Videos play inline on the canvas with full **transport controls**: delay, stop-at, start-offset, loop.
- **Volume control** with mute toggle and animated volume envelopes.
- **Video freeze** — freeze a video at a specific frame as an animation keyframe.
- Audio from video objects is mixed into exports.

### Audio

- Standalone audio objects for background music, voiceover, or sound effects.
- Full transport: **delay** (when playback starts on the timeline), **stop-at** (when to cut), **start-offset** (skip into the source), **loop**.
- **Volume** with mute and animated gain automation exported into the final mix.

### SVG

- Import SVG artwork from files — markup is **embedded** directly into the project so it remains fully portable.
- Rasterised to canvas via **canvg** for pixel-perfect rendering.
- **Paint overrides** — override the SVG's original fill, fill opacity, stroke, stroke opacity, and stroke width without editing the source markup.
- Corner radius, shadow, blur, and all standard transform/appearance properties.
- Conversion into editable vector shapes runs **off the UI thread** in a web worker.

### Vector Shapes

A complete **pen-tool shape system**:

- **Multi-path support** — each shape object can contain multiple named sub-paths.
- **Bézier control points** — each anchor point carries independent incoming (cp1) and outgoing (cp2) control handles for smooth curves.
- **Shape presets** — hexagon, star, triangle, and other built-in starting points.
- **Open & closed paths** — toggle whether the path forms a closed fill or remains an open stroke.
- **Direct point editing** — select, move, add, and delete individual anchor points and control handles on the canvas.
- **Shape drawing mode** — dedicated `draw-shape` tool for creating new shapes point-by-point.

---

## Animation System

### Animation Types

Morphable provides **22 animation types**, each with its own animation type:

| Animation         | Animates                                                   |
| ----------------- | ---------------------------------------------------------- |
| **Move**          | X/Y position — direct, waypoint, bézier path, or a shape's outline |
| **Scale**         | Uniform scale factor                                       |
| **Rotate**        | Rotation in degrees                                        |
| **Rotate 3D**     | Rotation around a chosen axis with per-axis controls       |
| **Opacity**       | Transparency (0–1)                                         |
| **Resize**        | Width and height independently                             |
| **Color**         | Fill colour with smooth RGB interpolation                  |
| **Stroke**        | Stroke colour, width, and opacity                          |
| **Shadow**        | Shadow colour, blur, offset X/Y                            |
| **Corner Radius** | Rounded corners (rectangles, images, SVGs, videos)         |
| **Skew**          | X and Y skew in degrees                                    |
| **Blur**          | Gaussian object blur                                       |
| **Background Blur** | Frosted-glass backdrop blur                              |
| **Backdrop Blur** | CSS-style backdrop blur                                    |
| **Visibility**    | Show/hide (boolean keyframe)                               |
| **Volume**        | Audio/video gain (0–1)                                     |
| **Morph**         | Shape morphing between vector paths                        |
| **Video Freeze**  | Freeze a video at a specific timestamp                     |

### Path-Based Motion

Four motion-path interpolation modes for `move` animations:

- **Direct** — straight-line interpolation from A to B.
- **Waypoints** — pass through an ordered list of intermediate points with linear segments.
- **Bézier** — follow a cubic bézier curve defined by four control points. On-canvas path editing with draggable handles.
- **Shape outline** — ride the outline of any **vector shape object** in the scene. The guide is picked from a searchable list (or dropped straight onto the picker) and one of its sub-paths is chosen; the animation stores a *reference* to that path, not a copy, so reshaping the guide updates every animation riding it.

  Traversal controls: **speed** sets how much path the duration covers (1 = one walk, more laps a closed path, less covers a fraction), and **momentum** shapes the pace — the object is held back through tight bends and makes the time up on the straights (0 is an even walk). Orientation (keep the object's angle vs. face the direction of travel) is set on the move itself and applies to the other motion modes too. Animating the guide shape does not sway what rides it.

### Easing System

**25 built-in easing curves:**

- Linear
- Quad (In, Out, InOut)
- Cubic (In, Out, InOut)
- Quart (In, Out, InOut)
- Expo (In, Out, InOut)
- Circ (In, Out, InOut)
- Back (In, Out, InOut)
- Elastic (In, Out, InOut)
- Bounce (In, Out, InOut)

Plus a **custom cubic-bézier editor** — define any curve with four control parameters and a real-time visual graph. The solver uses Newton-Raphson iteration with bisection fallback for frame-accurate evaluation.

- **Saved presets** — custom curves can be named, saved, duplicated and deleted; they persist in the application data directory and appear in the easing picker alongside the built-ins.
- **Curve render cache** — the picker's curve thumbnails are rendered once and cached on disk keyed by the curve's control points.
- CSS easing keywords (`ease-in`, `ease-out`, `ease-in-out`) map onto equivalent bézier curves.

### Text Animations

Text animation is a **composable system** rather than a list of fixed presets. Timing — **delay** and **duration**, plus an easing curve — lives on the timeline like every other animation; everything below is authored per animation.

| Control | Options | What it does |
| ------- | ------- | ------------ |
| **Mode** | `In` / `Out` | `In` animates the text into frame; `Out` animates it out of frame. |
| **Type** | `Bounce` / `Typewriter` / `Snapping` / `Mix` | The motion style (below). |
| **Resolution** | `Character` / `Word` / `Line` / `All` | What one "unit" of the animation is (below). |
| **Direction** | `Up` / `Down` / `Left` / `Right` (arrow buttons) | The direction the animation comes from (In) or goes to (Out), per the mode. |
| **Offset** | % slider | The travel distance each unit covers to enter frame: `50%` parks the text offset from its final resting position by half the text's height (width for left/right). |
| **Order** | `Beginning` / `End` | Whether the progression runs first-to-last or last-to-first. |
| **Fade** | Toggle + intensity % slider | Whether units fade as they animate, applied per the resolution and mode, and how strongly. |
| **Motion Blur** | Toggle + intensity % slider | Whether units smear along their travel, applied per the resolution, and how strongly. |

**Types:**

- **Bounce** — the text bounces in with an extremely fluid, liquid spring, shaped by the properties below.
- **Typewriter** — the text writes on / appears progressively (travel and direction do not apply).
- **Snapping** — the text transforms and caps at a fixed ceiling, settling straight onto its target.
- **Mix** — a variation blending all three types.

**Resolutions:**

- **Character** — the animation is applied progressively, character by character.
- **Word** — progressively, word by word.
- **Line** — progressively, line by line.
- **All** — the animation is applied to the entire text object as one.

**Further shaping** (each appears when it applies):

- **Stagger** — from "all units move together" (0) to "each finishes before the next starts" (100).
- **Position X/Y** — extra travel beyond the direction offset, for diagonal arrivals.
- **Settle-from scale and rotation** — units start at a multiplier or angle and settle upright; **elasticity** decides how much they spring past their target.
- **Bounce shaping** — frequency, amplitude and decay for the spring (read by Bounce and Mix).
- **Settle-from colour and drop shadow** — units arrive in a colour or shadow of your choice and transition onto the object's own, each with its own transition timing.

Text animations can be **composed** — overlapping animations on the same object combine their effects.

### Shape Morphing

- **Morph** animation type interpolates between two sets of vector paths.
- Per-point bézier interpolation ensures smooth, organic transitions between any two shapes.
- Morph target editing with a dedicated on-canvas path editor.
- Morphs **chain** — consecutive morph animations automatically derive their starting shape from the previous morph's end state.

### Animation Chaining

Animations on the same object automatically chain: each animation's `from` values are derived from the end state of the preceding animation. This means consecutive scale animations, colour changes, or moves compose naturally without manual configuration.

### Motion Blur

- **Per-animation motion blur** — a moving object (or an individual text-animation unit) is smeared along its own travel, with a controllable intensity.
- Rendered as part of the canvas pipeline, so preview and export show the same streaks.

---

## Appearance & Styling

### Fills & Gradients

Three fill modes with full animation support:

- **Solid** — single colour with adjustable opacity.
- **Linear Gradient** — two-colour gradient with draggable direction overlay on the canvas, animatable start/end points.
- **Radial Gradient** — two-colour radial gradient with adjustable center and radius.

All gradient properties (colours, positions, radius) are fully animatable between keyframes.

### Stroke

- Toggle stroke on/off per object.
- **Stroke colour** with independent opacity.
- **Stroke width** in pixels.
- All stroke properties are animatable.

### Shadow

- Toggle shadow on/off.
- **Shadow colour** with configurable blur radius.
- **Shadow offset** (X/Y) in pixels.
- Animatable shadow parameters for dynamic lighting effects.
- Media objects (images, SVGs, videos) render shadows that follow the media's alpha channel.

### Blur Effects

Three independent blur systems:

- **Object Blur** — Gaussian blur applied to the object itself.
- **Backdrop Blur** — frosted-glass effect that blurs everything behind the object.
- **Background Blur** — legacy alias for backdrop blur, maintained for project compatibility.

All blur values are animatable for dynamic focus/defocus transitions.

### Blend Modes

12 compositing blend modes matching CSS/Photoshop:

`Normal` · `Multiply` · `Screen` · `Overlay` · `Darken` · `Lighten` · `Color Dodge` · `Color Burn` · `Hard Light` · `Soft Light` · `Difference` · `Exclusion`

### Corner Radius

- Adjustable border radius on rectangles, images, SVGs, and videos.
- Animatable for smooth rounding transitions.

---

## Scene Structure

### Stacking Order

There is no separate layer index. A scene's objects are an ordered list, and that order **is** the paint order — bottom of the list draws first, top draws last.

- Drag to reorder in the scene panel to change what sits in front of what.
- Raise, lower, bring-to-front and send-to-back act on the same list, from the context menu or the keyboard.
- Nesting is expressed by parentage: an object inside a group draws with its group, in the group's own position in the order.

An earlier build carried a numbered `layers` list alongside this, and every object a `layer` number. Neither ever reached the renderer — paint order was always the list order — so both were removed. Projects saved under the old scheme still open; the migration drops the unused fields.

### Visibility & Lock

Visibility and lock are properties of an **object**, not of a layer.

- **Eye** — hide an object without deleting it. Hidden objects are excluded from export.
- **Lock** — make an object unselectable and undraggable on the canvas, so a finished background stays put while you work in front of it.
- Both **inherit down the tree**: locking a group locks everything inside it, at any depth, and the scene panel shows a member of a locked group as locked.

### Object Grouping

- **Group** multiple objects (`Ctrl+G`). A group is a real object with its own transform, not a shared tag — it can be selected, moved, resized, rotated, tilted in 3D, animated, and nested inside another group up to 8 levels deep.
- **Ungroup** (`Ctrl+Shift+G`) dissolves a group and bakes its transform into its members, so nothing moves at the moment you ungroup. Where the group carried an *animated* transform, that contribution cannot be reproduced on the members' own animations, and Morphable warns before dropping it.
- Group transforms pivot on the extent of their members' resting state, and membership survives copy/paste, reparenting and undo.
- Every group operation is undoable.

---

## Timeline

### Playback Controls

- **Play / Pause** — spacebar toggle or toolbar button.
- **Stop** — reset to frame 0.
- **Seek** — click anywhere on the timeline ruler or scrub the playhead.
- **Frame Skip** — advance or rewind by exactly one frame (based on current FPS).
- **Loop** — toggle looping playback.

### Timeline Tracks

- Each scene object gets an automatic track in the timeline.
- **Animation bars** — visual blocks showing animation delay, duration, and type.
- **Media bars** — audio and video clips render a live **waveform** behind the clip: decoded once, reduced to ~50 min/max pairs per second in a worker, cached on disk by the host, and re-sampled to the zoom level actually on screen.
- Drag animation bars to adjust timing directly on the timeline.

### Time Configuration

- **FPS** — configurable from 1 to 120 frames per second.
- **Duration** — scene length in seconds, adjustable in project settings.
- **Zoom** — timeline zoom from 0.5× to 5×.

---

## Export

### Video Export

- **Formats** — MP4 (H.264/AVC), WebM (VP9), and MOV (remuxed by FFmpeg from the encoded H.264 stream — no re-encode).
- **Resolution** — arbitrary width and height, supporting up to **4K** (3840×2160) and beyond.
- **Frame rate** — 1 to **120 FPS**.
- **Codec support probing** — encoder level and dimension compatibility are checked before rendering starts, so an unsupported configuration fails fast instead of mid-export.
- **Quality** — adjustable bitrate via quality slider; encoding runs through the browser's WebCodecs hardware encoders (the device's GPU video blocks), and FFmpeg never re-encodes video.
- **Aspect ratio** — locks to project aspect ratio or overrides for export.
- **Cancellation** — exports can be cancelled at any point; an in-flight FFmpeg mux is killed with the process.

### Audio Export

- **Automatic audio mixing** — all non-muted audio and video objects are decoded, time-aligned (respecting delay, stop-at, start-offset, loop), and mixed down to stereo WAV.
- **Volume automation** — animated volume keyframes are sampled at 20 Hz and replayed as a gain envelope in the exported mix.
- **WAV encoding in a worker** — the mixed soundtrack is encoded off the UI thread.
- **FFmpeg muxing** — the final audio/video mux uses a bundled, digest-verified FFmpeg: video stream copied, audio encoded as AAC at 192 kbps (MP4/MOV) or Opus at 128 kbps (WebM).

### Export Pipeline

1. Playback paused for deterministic rendering.
2. Frame-by-frame: `seekAll()` → Konva render → `VideoEncoder.encode()`.
3. Backpressure management (30/10 queue watermarks, stall detection) prevents encoder queue overflow.
4. Audio mixed in parallel when present; WAV encoded in a worker.
5. The MP4/WebM container is finalised by a muxer running in a **web worker**.
6. FFmpeg remuxes when audio is present or the MOV container is requested — video stream always copied, never re-encoded.
7. The output is written atomically (`.part` + rename), so an interrupted export never leaves a file that looks complete.
8. Progress reported to the export window in real time, with a dedicated muxing stage.
9. Bundled FFmpeg binaries are **verified against pinned SHA-256 provenance** (per-platform manifest, checked at install and auditable in CI).

---

## Editor Workflow

### Scenes

A project holds one or more **scenes**. Each is an independent canvas with its own name,
position on the shared workspace, duration, and aspect ratio, and owns its objects,
animations and paths outright — nothing done in one scene reaches another.

In the viewport the active scene is drawn with a header above it reading `Name · 4s`:

- **Drag the header** to move the scene around the workspace. The canvas and everything in it
  move together; one undo returns it to where the drag began.
- **Double-click the name** to rename it. Enter commits, Escape cancels.
- **Click the header** to select the scene, which clears any object selection.

Duration and aspect ratio are edited in Project Settings, which reads and writes the scene
currently being edited; the project-level values are the defaults new scenes start from.

Projects saved before scenes existed open as a single scene named "Scene 1", keeping the
duration and canvas size they had.

### Dockable Panels

Every editor panel — viewport, scene list, properties, animate, timeline — lives in a **dock system**:

- **Drag to rearrange** — grab a panel's tab and drop it anywhere: beside, above or below another panel, into a tab group, or against a window edge for a full-length sidebar. A 3×3 compass overlay previews the drop; `Escape` cancels the drag.
- **Tab groups** — panels can share a slot as tabs; per-panel actions render in the tab strip.
- **Resizable splits** — dividers between panels drag to resize; sizes persist.
- **Close & reopen** — panels can be closed from their tab or the View menu and reopened from where they sat.
- **Layout memory** — the whole arrangement is saved automatically to the application data directory and restored on the next launch.
- Panels keep their live state while moved (scroll position, focus, canvas context) — the panel body is never re-created during a drag.

### Viewport Modes

Picked from the mode dropdown in the toolbar, alongside the playback controls.

| Mode        | Shows                                        | For                                             |
| ----------- | -------------------------------------------- | ----------------------------------------------- |
| **Design**  | Every object at its authored base state       | Composing artwork before any animation applies   |
| **Edit**    | The scene at the playhead, animations applied | Creating and tuning animations                   |
| **Preview** | The scene as the exported video will show it  | Watching it back, with no editor chrome          |

**Design mode** suppresses animation evaluation in the engine: no animation is applied at
any playhead position, so text is fully revealed, moved objects sit at their start
positions, and nothing on the timeline changes what is on screen. Editing works exactly as
in edit mode — selection, transform handles, snapping, the grid, shape editing and the
scene panel's eye all behave the same — and an edit made here writes the object's baseline,
which is what its animations start from. Playback is unavailable, since there is nothing to
play. Export is unaffected: it renders the finished animation whatever mode the viewport is in.

### Keyboard Shortcuts

Shortcuts follow the platform convention — `Ctrl` on Windows/Linux, `⌘` on macOS.

| Shortcut                   | Action                              |
| -------------------------- | ----------------------------------- |
| `Space`                    | Play / Pause                        |
| `Ctrl+Z`                   | Undo                                |
| `Ctrl+Y` / `Ctrl+Shift+Z`  | Redo                                |
| `Ctrl+S`                   | Save                                |
| `Ctrl+Shift+S`             | Save As                             |
| `Ctrl+E`                   | Open export                         |
| `Ctrl+Shift+P`             | Project settings                    |
| `Ctrl+C`                   | Copy selection                      |
| `Ctrl+V`                   | Paste                               |
| `Ctrl+D`                   | Duplicate selection                 |
| `Ctrl+G`                   | Group selection                     |
| `Ctrl+Shift+G`             | Ungroup                             |
| `Ctrl+Shift+H`             | Toggle visibility                   |
| `Ctrl+Shift+L`             | Toggle lock                         |
| `Ctrl+M`                   | Toggle mask                         |
| `[` / `]`                  | Send backward / bring forward       |
| `Shift+[` / `Shift+]`      | Send to back / bring to front       |
| `Alt+/` · `Shift+/` · `Alt+Shift+/` | Toggle fill / stroke / shadow |
| `Delete` / `Backspace`     | Delete selection                    |

### Anchor Points

Every transform animation pivots about a point you choose, set per animation from the
**Anchor Point** dropdown: `Center, Top-Left, Top, Top-Right, Right, Bottom-Right, Bottom,
Bottom-Left, Left`.

Offered for the animation types a pivot can affect — **scale**, **rotate**, **skew**,
**resize**, and the compound types (**direct**, **waypoints**, **bezier**) whose target can
carry any of those alongside a path. A `move` is pure translation and an opacity or colour
change has no geometry, so neither shows the control.

So a bar can rotate about its left edge, a panel can grow downward from its top edge rather
than from its middle, and a compound animation can follow a path while spinning about its
corner. The chosen point is marked on the canvas while you edit the animation, and the ghost
preview pivots where the finished animation will.

Anchors are per animation, so two animations on one object can pivot differently. Where they
overlap in time, each is compensated across its own span, so the object never jumps as one
takes over from another. Objects with no anchor set behave exactly as before.

Editing an object on the canvas carries its animation along. Dragging, rotating or resizing
applies the same change to the object's stored values and to every animation target that names
the same property — positions, waypoints and bezier handles by distance, sizes by ratio — so the
object follows the pointer at any point on the timeline and its motion keeps its shape instead
of stretching. One undo puts all of it back.

This is why a gesture is recorded as a *change* rather than as a destination: while an
animation is running, where an object is drawn and where it is stored are different things, and
a position read off the canvas is a frame of animation rather than a property of the object.

**Groups** anchor on the extent of what they contain, measured from their members' resting
state — so a member animating inside a group does not drag the group's pivot around. A group
already turns about its own pivot point, and the two compose: an anchor sitting on that pivot
changes nothing, which is the case for a newly created group, whose pivot is already the
centre of its members.

### Undo / Redo

- Full **command-pattern undo/redo** stack.
- Every destructive action (add, delete, move, resize, property edit, animation change) is undoable.
- Rapid-fire edits (slider drags, continuous moves) are **coalesced** into single undo steps.
- Batch operations (multi-select delete, paste with animations) undo as one step.

### Smart Snapping

- **Edge-to-edge** and **center-to-center** snapping between objects.
- Real-time **snap guide lines** appear during drag operations.
- 8-pixel snapping threshold.
- Optional **grid snapping** and snap guides, set per project.

### Multi-Select

- Hold `Ctrl/Cmd` to add/remove objects from selection.
- Multi-select enables batch property edits, batch animations, grouping, and batch delete.
- Transform controls wrap all selected objects in a shared bounding box.

### Context Menu

- Right-click context menu with relevant actions for the current selection.

---

## Project Management

### File Format

- Native `.mrp` project file — a **compressed container** (`MRPK1`: DEFLATE + base64, with an uncompressed fallback), holding the full scene state, project settings and viewport.
- **Fully self-contained** — SVG markup is embedded directly in the project file; media references are stored relative to the project where possible so projects move with their folders.
- **Version-stamped** — every save records the app version; a project written by a *newer* build is refused with a clear message rather than misread.
- **Atomic saves** — files are written to a `.part` file and renamed into place; a crash can never leave a half-written project that looks complete.
- **Forward-compatible** — data blocks an older build does not recognise are carried through saves untouched.

### Recent Projects

- The launcher tracks recently opened projects with timestamps.
- Rename and delete projects directly from the launcher.
- The folders of remembered projects are re-opened to the app on launch, so media resolves immediately; stale entries (file gone) prune themselves instead of erroring.

### Project Settings

- **Aspect ratio presets:** YouTube (1920×1080), TikTok (1080×1920), Instagram Post (1080×1080), Instagram Portrait (1080×1440).
- **Canvas background** and **workspace background** colours.
- **Default FPS** for new scenes (15 / 25 / 30 / 60 / 120).
- **Default duration** in seconds.
- **Grid snapping** toggle and **snap guides** toggle.

### Application Settings

- **Theme** — light and dark mode.
- **Auto-save** toggle with a configurable interval in minutes.

### Desktop Integration

- **`.mrp` file association** — double-clicking a project opens it straight into the editor, bypassing the launcher. The association is registered per-user on Windows (self-healing, no elevation), declared in the bundle on macOS, and installed via the shared MIME database on Linux.
- **Single instance** — opening a second project routes to the running application.
- **Auto-updates** — signed updates delivered through the built-in updater from the project's GitHub releases.
- **Native dialogs** — file open/save and questions use the operating system's dialog machinery; confirmations are queued so they can never be lost or silently answered.
- **Offline first** — no feature requires a network connection; updates and documentation links are the only outbound traffic.

---

## Media Import

### Supported Imports

- **Images** — PNG, JPEG, WebP, and other browser-supported raster formats.
- **Videos** — MP4, WebM, and other formats supported by HTML5 `<video>`.
- **Audio** — MP3, WAV, OGG, AAC, and other Web Audio-decodable formats.
- **SVG** — vector artwork imported and embedded as raw markup.

### Content Verification

- Imports are identified by **magic-byte signature**, not by extension — a renamed file is what it is, and a mismatched one is refused with a real reason.
- The same check covers drag-and-dropped files, whose headers are inspected natively rather than trusted from the browser.

### Asset Management

- Drag-and-drop import via the asset panel.
- File dialog import with format filters.
- Media files a project refers to are granted to the renderer individually on load — clips kept anywhere on disk resolve without exposing anything the user did not choose.
- Missing asset detection with graceful fallback rendering.

---

## Rendering Features

### Canvas Rendering

- **Hardware-accelerated** HTML5 Canvas via Konva.
- **Resolution-independent** — the internal scene graph works in logical units; rendering scales to any output resolution.
- **60 FPS preview** — the animation loop runs at native refresh rate during playback.
- **Clip-to-canvas** — objects outside the stage bounds are clipped during export.

### Video Handling

- **Frame-accurate seeking** — export captures exact frames using `requestVideoFrameCallback` for sub-frame precision.
- **Seek synchronisation** — videos are paused and seeked to the target time before each frame capture, with timeout fallbacks and health tracking that writes off a source rather than hanging the export.
- **Video registry** — a global registry tracks all active `<video>` elements for coordinated export seeking.

### SVG Rendering

- SVG artwork is rasterised via **canvg** into offscreen canvases.
- Paint overrides (fill, stroke) are applied at rasterisation time without modifying the source markup.
- SVG-to-shape conversion enables imported SVGs to be edited as native vector paths — computed in a worker with the markup sanitised on load.

### Font Rendering

- **On-demand font loading** — fonts are requested via the Font Loading API when first used.
- **Cache invalidation** — when a font finishes loading, all text measurements are refreshed and the canvas redraws.
- Bundled fonts work fully offline without network access.
